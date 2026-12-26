/**
 * Lets an embedding host page handle "Save" itself.
 *
 * In embed mode the user's Save (Ctrl+S, the toolbar icon, File > Save) downloads a copy of the file, and the host
 * is never told. A host that keeps its documents on a server wants to save them there instead. With
 * `?embedSave=1` in the editor address the editor sends `document:save-requested` to the host, downloads nothing,
 * and the host answers with the existing `document:save` command and receives the file in `document:saved`.
 *
 * A host that does not answer within SAVE_ANSWER_TIMEOUT_MS gets the old behavior back: the user is told and a copy is
 * downloaded, so Save never does nothing. A host that needs longer first answers `document:save-status` `pending`.
 *
 * Opt-in on purpose: existing embeds keep downloading as before. "Download as" and the File tab exports are not
 * Save and stay unchanged.
 *
 * The listener is injected (see `initEmbedApi`) instead of importing the embed API here: the guard that replaces
 * `asc_Save` calls this module, and importing the embed API back would close an import cycle.
 */
import { t } from '@ranuts/shared/i18n';
import { isEmbedMode } from './embed-mode';
import { getDocumentLifetimeSignal } from './onlyoffice/open-state';

const EMBED_SAVE_QUERY_KEY = 'embedSave';
// Answering takes one message, so this only has to outlast a busy host page. It also stays under the five seconds for
// which Chrome lets a key press open the native file picker.
export const SAVE_ANSWER_TIMEOUT_MS = 3_000;

let saveRequestedListener: (() => void) | null = null;

export function setSaveRequestedListener(listener: (() => void) | null): void {
  saveRequestedListener = listener;
}

/** True in embed mode when the address carries `embedSave` as `1`, `true` or empty (the same rule as `embed`). */
export function isEmbedSaveEnabled(): boolean {
  if (!isEmbedMode()) return false;
  const params = new URLSearchParams(window.location.search);
  if (!params.has(EMBED_SAVE_QUERY_KEY)) return false;
  const value = params.get(EMBED_SAVE_QUERY_KEY);
  return value === '' || value === '1' || value === 'true';
}

let answerTimer: ReturnType<typeof setTimeout> | null = null;

/** The host reacted to the user's Save (or the document is gone), so the fallback download is no longer needed. */
export function markSaveRequestAnswered(): void {
  if (answerTimer !== null) clearTimeout(answerTimer);
  answerTimer = null;
}

/**
 * Tells the host that the user asked to save. Returns true if the host was told, so that the caller skips the
 * download; false if the host did not opt in or nobody is listening, in which case Save works as before.
 * `downloadCopy` runs if the host does not answer in time and the document is still open.
 */
export function notifySaveRequested(downloadCopy: () => void): boolean {
  if (!isEmbedSaveEnabled() || !saveRequestedListener) return false;
  // Pressing Save again must not postpone the fallback.
  if (answerTimer === null) {
    // A replaced document must not download, nor keep the next document's Save waiting on its timer.
    getDocumentLifetimeSignal().addEventListener('abort', markSaveRequestAnswered, { once: true });
    answerTimer = setTimeout(() => {
      answerTimer = null;
      (window as unknown as { message?: { warning?: (msg: string) => void } }).message?.warning?.(
        t('hostSaveUnanswered'),
      );
      downloadCopy();
    }, SAVE_ANSWER_TIMEOUT_MS);
  }
  saveRequestedListener();
  return true;
}
