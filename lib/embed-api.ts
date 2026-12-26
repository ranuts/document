import { base64ToBytes, isInIframe, queryFlag } from 'ranuts/utils';
import { clearActiveSource } from './active-document-source';
import { markSaveRequestAnswered, setSaveRequestedListener } from './embed-save-request';
import { clearDocumentSession } from './history/autosave';
import { beginDocumentOpen, commitDocumentOpen, isMountedDocumentOpen } from './document-open';
import { t } from '@ranuts/shared/i18n';
import { getDocmentObj, setDocmentObj } from '@ranuts/shared/store';
import { handleDocumentOperation, loadEditorApi } from './converter';
import { openDocumentFromUrl } from './document';
import { getReadonlyMode, requestSaveDocument, setReadonlyMode } from './onlyoffice-editor';
import { getDocumentLifetimeSignal } from './onlyoffice/open-state';
import { captureSavePoint, commitSavePoint, discardSavePoint } from './onlyoffice/save-point';
import { hasUnsavedChanges, markDocumentDirty, markDocumentSaved, onUnsavedChangesChange } from './unsaved-guard';

type EmbedMessageType =
  | 'document:open'
  | 'document:open-url'
  | 'document:open-file'
  | 'document:open-buffer'
  | 'document:set-readonly'
  | 'document:save'
  | 'document:save-status'
  | 'document:get-state';

type EmbedMessage = {
  id?: string;
  type?: EmbedMessageType;
  payload?: Record<string, any>;
};

type EmbedResponsePayload = Record<string, any>;

const EMBED_QUERY_KEYS = ['embed', 'embedded'];

let initialized = false;
let parentOrigin = '*';
let acceptedParentOrigin: string | null = null;
let isEmbedMode = false;
// The document whose bytes the host received last; a late failure must not mark another document as unsaved.
let lastSavedDocument: AbortSignal | null = null;

function getQueryValue(key: string): string | null {
  return new URLSearchParams(window.location.search).get(key);
}

function detectEmbedMode(): boolean {
  return isInIframe() || EMBED_QUERY_KEYS.some((key) => queryFlag(key));
}

function normalizeTargetOrigin(origin: string): string {
  return origin && origin !== 'null' ? origin : '*';
}

function shouldAcceptMessage(event: MessageEvent): boolean {
  if (event.source !== window.parent) return false;
  const allowedOrigin = getQueryValue('embedOrigin');
  if (allowedOrigin && event.origin !== allowedOrigin) return false;
  return acceptedParentOrigin === null || event.origin === acceptedParentOrigin;
}

function postToParent(type: string, payload: EmbedResponsePayload = {}, id?: string): void {
  if (!isEmbedMode) {
    return;
  }

  window.parent.postMessage(
    {
      id,
      type,
      payload,
    },
    parentOrigin,
  );
}

function makeFileFromPayload(payload: Record<string, any>): File {
  const fileName = payload.fileName || payload.name || 'document.xlsx';

  if (payload.file instanceof File) {
    return payload.file;
  }

  if (payload.blob instanceof Blob) {
    return new File([payload.blob], fileName, {
      type: payload.blob.type || payload.mimeType || 'application/octet-stream',
    });
  }

  const buffer = payload.buffer || payload.arrayBuffer || payload.bytes || payload.data || payload.base64;
  if (buffer instanceof ArrayBuffer) {
    return new File([buffer], fileName, {
      type: payload.mimeType || 'application/octet-stream',
    });
  }

  if (buffer instanceof Uint8Array) {
    const arrayBuffer = buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer;
    return new File([arrayBuffer], fileName, {
      type: payload.mimeType || 'application/octet-stream',
    });
  }

  if (typeof buffer === 'string') {
    const bytes = base64ToBytes(buffer);
    return new File([bytes.buffer as ArrayBuffer], fileName, {
      type: payload.mimeType || 'application/octet-stream',
    });
  }

  throw new Error('document:open requires url, file, blob, buffer, arrayBuffer, bytes, data, or base64');
}

async function openFile(file: File, readonly = false): Promise<void> {
  const opening = beginDocumentOpen();
  await loadEditorApi();
  opening.assertCurrent();
  await handleDocumentOperation({
    fileName: file.name,
    file,
    isNew: false,
    readonly,
    signal: opening.signal,
    isCurrent: opening.isCurrent,
  });
  if (!commitDocumentOpen(opening.id)) throw new DOMException('Document open superseded', 'AbortError');
  setDocmentObj({ fileName: file.name, file });
  clearDocumentSession();
  await clearActiveSource();
  if (!isMountedDocumentOpen(opening.id)) throw new DOMException('Document open superseded', 'AbortError');
}

async function handleOpen(payload: Record<string, any>): Promise<void> {
  const readonly = Boolean(payload.readonly);

  if (payload.url) {
    await openDocumentFromUrl(String(payload.url), payload.fileName, {
      readonly,
      fetchOptions: payload.fetchOptions,
    });
    return;
  }

  await openFile(makeFileFromPayload(payload), readonly);
}

/** The host reports what became of a save: it needs time (`pending`), stored the file (`saved`) or could not (`failed`). */
function handleSaveStatus(payload: Record<string, any>): void {
  const { status } = payload;
  if (status !== 'pending' && status !== 'saved' && status !== 'failed') {
    throw new Error('document:save-status requires status "pending", "saved" or "failed"');
  }
  markSaveRequestAnswered();
  const toast = (window as unknown as { message?: Record<'success' | 'error', (msg: string) => void> }).message;
  if (status === 'saved') toast?.success(t('hostSaveSucceeded'));
  if (status === 'failed') {
    // document:saved already cleared the unsaved state. Bring it back so that the user can save again.
    if (lastSavedDocument && !lastSavedDocument.aborted) {
      discardSavePoint();
      markDocumentDirty();
    }
    toast?.error([t('hostSaveFailed'), payload.message].filter(Boolean).join(' '));
  }
}

async function handleMessage(event: MessageEvent): Promise<void> {
  const message = event.data as EmbedMessage;
  if (
    !message ||
    typeof message !== 'object' ||
    typeof message.type !== 'string' ||
    !message.type.startsWith('document:')
  ) {
    return;
  }

  if (!shouldAcceptMessage(event)) {
    return;
  }

  acceptedParentOrigin ??= event.origin;
  parentOrigin = normalizeTargetOrigin(acceptedParentOrigin);
  const payload = message.payload || {};

  try {
    switch (message.type) {
      case 'document:open':
      case 'document:open-url':
      case 'document:open-file':
      case 'document:open-buffer':
        await handleOpen(payload);
        postToParent('document:opened', { readonly: getReadonlyMode() }, message.id);
        break;

      case 'document:set-readonly':
        setReadonlyMode(Boolean(payload.readonly));
        postToParent('document:readonly-changed', { readonly: getReadonlyMode() }, message.id);
        break;

      case 'document:save-status':
        handleSaveStatus(payload);
        break;

      case 'document:save': {
        markSaveRequestAnswered();
        // Default to the open document's own format: a bare document:save on
        // a docx/pptx used to ask x2t for XLSX, which fails (code 88) and
        // only surfaced as a save timeout.
        // Legacy binary formats (and HTML-as-xls, opened as XLSX) cannot be
        // written back by x2t; their natural target is the OOXML sibling.
        const currentExt = (getDocmentObj()?.fileName || '').split('.').pop()?.toUpperCase() || '';
        const LEGACY_TARGET: Record<string, string> = { XLS: 'XLSX', DOC: 'DOCX', PPT: 'PPTX' };
        const defaultExt = LEGACY_TARGET[currentExt] || currentExt || 'XLSX';
        const returnOriginalOnTimeout = Boolean(payload.returnOriginalOnTimeout);
        // Taken before the export starts: edits made while it runs are not in
        // the bytes the host receives, so they must keep the document dirty.
        const savePoint = captureSavePoint();
        const savedDocument = getDocumentLifetimeSignal();
        const file = await requestSaveDocument(payload.targetExt || defaultExt, {
          returnOriginalOnTimeout,
        });
        // The host now holds the edited bytes. A timeout fallback may have
        // handed it the original file instead, which saves nothing -- the
        // request cannot tell the two apart, so that mode never clears the flag.
        if (!returnOriginalOnTimeout && commitSavePoint(savePoint)) {
          markDocumentSaved();
        }
        lastSavedDocument = savedDocument;
        postToParent(
          'document:saved',
          {
            file,
            fileName: file.name,
            mimeType: file.type,
            size: file.size,
            dirty: hasUnsavedChanges(),
          },
          message.id,
        );
        break;
      }

      case 'document:get-state':
        postToParent(
          'document:state',
          { readonly: getReadonlyMode(), hasDocument: Boolean(window.editor), dirty: hasUnsavedChanges() },
          message.id,
        );
        break;

      default:
        break;
    }
  } catch (error) {
    postToParent(
      'document:error',
      {
        message: error instanceof Error ? error.message : String(error),
      },
      message.id,
    );
  }
}

export function initEmbedApi(): void {
  if (initialized) {
    return;
  }

  initialized = true;
  isEmbedMode = detectEmbedMode();
  acceptedParentOrigin = getQueryValue('embedOrigin');
  if (acceptedParentOrigin) parentOrigin = normalizeTargetOrigin(acceptedParentOrigin);

  if (!isEmbedMode) {
    return;
  }

  document.body.classList.add('embed-mode');
  // Pushed, not polled: the host needs it to decide when to save (a tab
  // switch, an idle timer) without exporting documents nobody touched.
  onUnsavedChangesChange((dirty) => {
    postToParent('document:dirty-changed', { dirty });
  });
  // The user pressed Save and the host asked to handle it (?embedSave=1): it answers with document:save.
  setSaveRequestedListener(() => {
    postToParent('document:save-requested');
  });
  window.addEventListener('message', (event) => {
    void handleMessage(event);
  });

  window.addEventListener('load', () => {
    postToParent('document:ready');
  });
}
