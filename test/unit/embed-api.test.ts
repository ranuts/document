import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockOpenDocumentFromUrl = vi.fn().mockResolvedValue(undefined);
const mockLoadEditorApi = vi.fn().mockResolvedValue(undefined);
const mockHandleDocumentOperation = vi.fn().mockResolvedValue(undefined);
const mockSetDocmentObj = vi.fn();
const mockGetReadonlyMode = vi.fn().mockReturnValue(false);
const mockSetReadonlyMode = vi.fn();
const mockRequestSaveDocument = vi.fn();

vi.mock('../../lib/document', () => ({ openDocumentFromUrl: mockOpenDocumentFromUrl }));
vi.mock('../../lib/converter', () => ({
  loadEditorApi: mockLoadEditorApi,
  handleDocumentOperation: mockHandleDocumentOperation,
}));
vi.mock('../../store', () => ({ setDocmentObj: mockSetDocmentObj }));
vi.mock('../../lib/onlyoffice-editor', () => ({
  getReadonlyMode: mockGetReadonlyMode,
  setReadonlyMode: mockSetReadonlyMode,
  requestSaveDocument: mockRequestSaveDocument,
}));

async function dispatchMessage(
  data: unknown,
  origin = 'https://parent.example.com',
  source: MessageEventSource | null = window.parent,
) {
  window.dispatchEvent(new MessageEvent('message', { data, origin, source }));
  await new Promise((r) => setTimeout(r, 0));
}

// Verify a specific message type + id was posted (content-based, not count-based).
// Using unique IDs per test prevents false positives from accumulated old listeners.
function expectMessagePosted(
  spy: ReturnType<typeof vi.spyOn>,
  type: string,
  id: string,
  payloadMatch?: Record<string, unknown>,
) {
  const found = spy.mock.calls.find((call: unknown[]) => {
    const msg = call[0] as { type?: string; id?: string };
    return msg?.type === type && msg?.id === id;
  });
  expect(found, `Expected message type="${type}" id="${id}" to have been posted`).toBeDefined();
  if (payloadMatch) {
    const msg = found![0] as { payload?: Record<string, unknown> };
    expect(msg.payload).toMatchObject(payloadMatch);
  }
}

// Stale listeners from earlier module instances answer the same id with their
// own state, so look for the current instance's answer among all of them.
type PostedMessage = { type?: string; id?: string; payload?: Record<string, unknown> };

function postedMessages(spy: ReturnType<typeof vi.spyOn>): PostedMessage[] {
  return (spy.mock.calls as unknown[][]).map((call) => call[0] as PostedMessage);
}

function postedPayloads(spy: ReturnType<typeof vi.spyOn>, type: string, id: string) {
  return postedMessages(spy)
    .filter((msg) => msg?.type === type && msg?.id === id)
    .map((msg) => msg.payload);
}

function expectMessageNotPosted(spy: ReturnType<typeof vi.spyOn>, id: string) {
  const found = spy.mock.calls.find((call: unknown[]) => {
    const msg = call[0] as { id?: string };
    return msg?.id === id;
  });
  expect(found, `Expected no message with id="${id}" to be posted`).toBeUndefined();
}

describe('embed-api', () => {
  let postMessageSpy: ReturnType<typeof vi.spyOn>;
  let listenerSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    postMessageSpy = vi.spyOn(window, 'postMessage');
    listenerSpy = vi.spyOn(window, 'addEventListener');
    document.body.classList.remove('embed-mode');
    window.history.pushState({}, '', '/');
  });

  afterEach(() => {
    for (const [type, listener, options] of listenerSpy.mock.calls) window.removeEventListener(type, listener, options);
    listenerSpy.mockRestore();
    postMessageSpy.mockRestore();
    delete (window as any).editor;
  });

  it('preserves the mounted metadata when an embedded file fails before replacement', async () => {
    const store = await import('@ranuts/shared/store');
    store.setDocmentObj({ fileName: 'Original.docx', file: new File(['original'], 'Original.docx') });
    const original = store.getDocmentObj();
    window.history.replaceState(null, '', '/editor?embed=1');
    const { initEmbedApi } = await import('../../lib/embed-api');
    initEmbedApi();
    mockHandleDocumentOperation.mockRejectedValueOnce(new DOMException('Unreadable file', 'NotReadableError'));
    await dispatchMessage({
      id: 'failed-metadata',
      type: 'document:open-file',
      payload: { file: new File(['bad'], 'Bad.xlsx') },
    });
    expectMessagePosted(postMessageSpy, 'document:error', 'failed-metadata');
    expect(store.getDocmentObj()).toBe(original);
  });

  it('publishes embedded metadata after a successful mount', async () => {
    const store = await import('@ranuts/shared/store');
    store.setDocmentObj({ fileName: 'Original.docx', file: new File(['original'], 'Original.docx') });
    const original = store.getDocmentObj();
    window.history.replaceState(null, '', '/editor?embed=1');
    const { initEmbedApi } = await import('../../lib/embed-api');
    initEmbedApi();
    let finish!: () => void;
    mockHandleDocumentOperation.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    const file = new File(['replacement'], 'Replacement.xlsx');
    await dispatchMessage({ id: 'pending-metadata', type: 'document:open-file', payload: { file } });
    try {
      expect(store.getDocmentObj()).toBe(original);
    } finally {
      finish();
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    expectMessagePosted(postMessageSpy, 'document:opened', 'pending-metadata');
    expect(store.getDocmentObj()).toEqual({ fileName: 'Replacement.xlsx', file });
  });

  describe('detectEmbedMode via URL params', () => {
    it.each([
      ['?embed=', true],
      ['?embed=1', true],
      ['?embed=true', true],
      ['?embedded=true', true],
      ['?embedded=1', true],
      ['', false],
      ['?other=1', false],
    ])('URL "%s" → embed mode = %s', async (search, expected) => {
      window.history.pushState({}, '', `/${search}`);
      const { initEmbedApi } = await import('../../lib/embed-api');
      initEmbedApi();
      expect(document.body.classList.contains('embed-mode')).toBe(expected);
    });
  });

  describe('initEmbedApi', () => {
    it('is idempotent - second call does not throw', async () => {
      window.history.pushState({}, '', '/?embed=1');
      const { initEmbedApi } = await import('../../lib/embed-api');
      expect(() => initEmbedApi()).not.toThrow();
      expect(() => initEmbedApi()).not.toThrow();
      expect(document.body.classList.contains('embed-mode')).toBe(true);
    });

    it('posts document:ready when the load event fires', async () => {
      window.history.pushState({}, '', '/?embed=1');
      const { initEmbedApi } = await import('../../lib/embed-api');
      initEmbedApi();

      window.dispatchEvent(new Event('load'));

      expect(postMessageSpy).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'document:ready' }),
        expect.any(String),
      );
    });
  });

  describe('message handling', () => {
    it('ignores commands from a sibling frame even when its origin matches', async () => {
      window.history.pushState({}, '', '/?embed=1');
      const frame = document.createElement('iframe');
      document.body.appendChild(frame);
      try {
        const { initEmbedApi } = await import('../../lib/embed-api');
        initEmbedApi();
        await dispatchMessage(
          { type: 'document:get-state', id: 'sibling-forgery' },
          'https://parent.example.com',
          frame.contentWindow,
        );
        expectMessageNotPosted(postMessageSpy, 'sibling-forgery');
      } finally {
        frame.remove();
      }
    });

    it('keeps replies bound to the first parent origin', async () => {
      window.history.pushState({}, '', '/?embed=1');
      const { initEmbedApi } = await import('../../lib/embed-api');
      initEmbedApi();
      await dispatchMessage({ type: 'document:get-state', id: 'bind-parent' });
      await dispatchMessage({ type: 'document:get-state', id: 'parent-origin-changed' }, 'https://other.example.com');
      expectMessagePosted(postMessageSpy, 'document:state', 'bind-parent');
      expectMessageNotPosted(postMessageSpy, 'parent-origin-changed');
    });

    it('ignores malformed message types without an unhandled rejection', async () => {
      window.history.pushState({}, '', '/?embed=1');
      const { initEmbedApi } = await import('../../lib/embed-api');
      initEmbedApi();
      await dispatchMessage({ type: 123, id: 'malformed-type' });
      expectMessageNotPosted(postMessageSpy, 'malformed-type');
    });

    it('ignores messages that lack a document: prefix', async () => {
      window.history.pushState({}, '', '/?embed=1');
      const { initEmbedApi } = await import('../../lib/embed-api');
      initEmbedApi();

      await dispatchMessage({ type: 'other:ping', id: 'ignore-1' });
      await dispatchMessage(null);
      await dispatchMessage('plain string');

      expectMessageNotPosted(postMessageSpy, 'ignore-1');
    });

    it('ignores messages from disallowed origins when embedOrigin is set', async () => {
      window.history.pushState({}, '', '/?embed=1&embedOrigin=https://allowed.example.com');
      const { initEmbedApi } = await import('../../lib/embed-api');
      initEmbedApi();

      // The explicit origin allowlist rejects the command before it is handled.
      await dispatchMessage({ type: 'document:get-state', id: 'origin-block-1' }, 'https://evil.example.com');

      expectMessageNotPosted(postMessageSpy, 'origin-block-1');
    });

    it('accepts messages from a matching embedOrigin', async () => {
      window.history.pushState({}, '', '/?embed=1&embedOrigin=https://allowed.example.com');
      const { initEmbedApi } = await import('../../lib/embed-api');
      initEmbedApi();

      await dispatchMessage({ type: 'document:get-state', id: 'origin-allow-1' }, 'https://allowed.example.com');

      expectMessagePosted(postMessageSpy, 'document:state', 'origin-allow-1');
    });

    it('responds to document:get-state with readonly and hasDocument flags', async () => {
      window.history.pushState({}, '', '/?embed=1');
      mockGetReadonlyMode.mockReturnValue(false);
      const { initEmbedApi } = await import('../../lib/embed-api');
      initEmbedApi();

      await dispatchMessage({ type: 'document:get-state', id: 'state-1' });

      expectMessagePosted(postMessageSpy, 'document:state', 'state-1', {
        readonly: false,
        hasDocument: false,
      });
    });

    it('reports the unsaved-changes flag in document:state', async () => {
      window.history.pushState({}, '', '/?embed=1');
      const { initEmbedApi } = await import('../../lib/embed-api');
      const { markDocumentDirty } = await import('../../lib/unsaved-guard');
      initEmbedApi();

      markDocumentDirty();
      await dispatchMessage({ type: 'document:get-state', id: 'state-dirty-1' });

      expect(postedPayloads(postMessageSpy, 'document:state', 'state-dirty-1')).toContainEqual(
        expect.objectContaining({ dirty: true }),
      );
    });

    it('pushes document:dirty-changed when the flag flips', async () => {
      window.history.pushState({}, '', '/?embed=1');
      const { initEmbedApi } = await import('../../lib/embed-api');
      const { markDocumentDirty, markDocumentSaved } = await import('../../lib/unsaved-guard');
      initEmbedApi();

      markDocumentDirty();
      markDocumentDirty();
      markDocumentSaved();

      const dirtyMessages = postedMessages(postMessageSpy)
        .filter((msg) => msg?.type === 'document:dirty-changed')
        .map((msg) => msg.payload?.dirty);
      expect(dirtyMessages).toEqual([true, false]);
    });

    it('keeps the document dirty after a save it cannot pin to a history point', async () => {
      // No editor frame in jsdom: the save point cannot be captured, so the
      // host must not be told its copy is current.
      window.history.pushState({}, '', '/?embed=1');
      mockRequestSaveDocument.mockResolvedValue(new File(['x'], 'a.docx'));
      const { initEmbedApi } = await import('../../lib/embed-api');
      const { markDocumentDirty } = await import('../../lib/unsaved-guard');
      initEmbedApi();

      markDocumentDirty();
      await dispatchMessage({ type: 'document:save', id: 'save-dirty-1', payload: {} });
      mockRequestSaveDocument.mockReset();

      expect(postedPayloads(postMessageSpy, 'document:saved', 'save-dirty-1')).toContainEqual(
        expect.objectContaining({ dirty: true }),
      );
    });

    describe('document:save-status', () => {
      const toast = { success: vi.fn(), error: vi.fn() };

      beforeEach(() => {
        window.history.pushState({}, '', '/?embed=1');
        (window as any).message = toast;
      });

      afterEach(() => {
        delete (window as any).message;
      });

      async function saveThenReport(payload: Record<string, unknown>, beforeReport?: () => Promise<void>) {
        mockRequestSaveDocument.mockResolvedValueOnce(new File(['bytes'], 'a.docx'));
        const { initEmbedApi } = await import('../../lib/embed-api');
        const { hasUnsavedChanges } = await import('../../lib/unsaved-guard');
        initEmbedApi();
        await dispatchMessage({ type: 'document:save', id: 'status-save', payload: {} });
        await beforeReport?.();
        await dispatchMessage({ type: 'document:save-status', id: 'status', payload });
        return hasUnsavedChanges();
      }

      it('marks the document unsaved again and shows the reason when the host could not store it', async () => {
        expect(await saveThenReport({ status: 'failed', message: 'Quota exceeded' })).toBe(true);
        expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('Quota exceeded'));
      });

      it('confirms a stored file and leaves the document saved', async () => {
        expect(await saveThenReport({ status: 'saved' })).toBe(false);
        expect(toast.success).toHaveBeenCalledOnce();
      });

      it('shows nothing for pending', async () => {
        await saveThenReport({ status: 'pending' });
        expect(toast.success).not.toHaveBeenCalled();
        expect(toast.error).not.toHaveBeenCalled();
      });

      it('does not mark another document unsaved when the failure arrives late', async () => {
        const dirty = await saveThenReport({ status: 'failed' }, async () => {
          const { invalidateDocumentLifetime, resetOpenState } = await import('../../lib/onlyoffice/open-state');
          invalidateDocumentLifetime('replaced');
          resetOpenState();
        });
        expect(dirty).toBe(false);
        expect(toast.error).toHaveBeenCalledOnce();
      });

      it('rejects an unknown status', async () => {
        await saveThenReport({ status: 'done' });
        expectMessagePosted(postMessageSpy, 'document:error', 'status');
      });
    });

    it('responds to document:set-readonly and updates readonly mode', async () => {
      window.history.pushState({}, '', '/?embed=1');
      const { initEmbedApi } = await import('../../lib/embed-api');
      initEmbedApi();

      await dispatchMessage({ type: 'document:set-readonly', id: 'ro-1', payload: { readonly: true } });

      expect(mockSetReadonlyMode).toHaveBeenCalledWith(true);
      expectMessagePosted(postMessageSpy, 'document:readonly-changed', 'ro-1');
    });

    it('posts document:error when a handler throws', async () => {
      window.history.pushState({}, '', '/?embed=1');
      mockRequestSaveDocument.mockRejectedValueOnce(new Error('Save failed'));
      const { initEmbedApi } = await import('../../lib/embed-api');
      initEmbedApi();

      await dispatchMessage({ type: 'document:save', id: 'err-1', payload: {} });

      expectMessagePosted(postMessageSpy, 'document:error', 'err-1', { message: 'Save failed' });
    });

    // GitHub #4 "save to remote server": the parent page's documented recovery path
    // is listening for this success payload and uploading `file` itself.
    it('posts document:saved with the saved File and its metadata (#4)', async () => {
      window.history.pushState({}, '', '/?embed=1');
      const savedFile = new File(['xlsx bytes'], 'report.xlsx', {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
      mockRequestSaveDocument.mockResolvedValueOnce(savedFile);
      const { initEmbedApi } = await import('../../lib/embed-api');
      initEmbedApi();

      await dispatchMessage({ type: 'document:save', id: 'save-1', payload: { targetExt: 'xlsx' } });

      expect(mockRequestSaveDocument).toHaveBeenCalledWith(
        'xlsx',
        expect.objectContaining({ returnOriginalOnTimeout: false }),
      );
      expectMessagePosted(postMessageSpy, 'document:saved', 'save-1', {
        file: savedFile,
        fileName: 'report.xlsx',
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        size: savedFile.size,
      });
    });

    it('opens a document from url payload', async () => {
      window.history.pushState({}, '', '/?embed=1');
      const { initEmbedApi } = await import('../../lib/embed-api');
      initEmbedApi();

      await dispatchMessage({
        type: 'document:open-url',
        id: 'open-1',
        payload: { url: 'https://example.com/test.xlsx' },
      });

      expect(mockOpenDocumentFromUrl).toHaveBeenCalledWith(
        'https://example.com/test.xlsx',
        undefined,
        expect.objectContaining({ readonly: false }),
      );
      expectMessagePosted(postMessageSpy, 'document:opened', 'open-1');
    });
  });

  describe('makeFileFromPayload branches', () => {
    // makeFileFromPayload is internal; we exercise it via document:open-buffer messages.
    // mockHandleDocumentOperation lets us inspect the File that was constructed.

    async function openWithPayload(payload: Record<string, unknown>, id: string) {
      window.history.pushState({}, '', '/?embed=1');
      const { initEmbedApi } = await import('../../lib/embed-api');
      initEmbedApi();
      await dispatchMessage({ type: 'document:open-buffer', id, payload });
    }

    it('passes a File payload through unchanged', async () => {
      const file = new File([new Uint8Array([1, 2, 3])], 'original.xlsx', {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });

      await openWithPayload({ file }, 'file-1');

      const [callArg] = mockHandleDocumentOperation.mock.calls.at(-1)!;
      expect(callArg.fileName).toBe('original.xlsx');
      expectMessagePosted(postMessageSpy, 'document:opened', 'file-1');
    });

    it('wraps a Blob payload into a File', async () => {
      const blob = new Blob([new Uint8Array([10, 20])], { type: 'text/csv' });

      await openWithPayload({ blob, fileName: 'data.csv' }, 'blob-1');

      const [callArg] = mockHandleDocumentOperation.mock.calls.at(-1)!;
      expect(callArg.fileName).toBe('data.csv');
      expectMessagePosted(postMessageSpy, 'document:opened', 'blob-1');
    });

    it('wraps an ArrayBuffer payload into a File', async () => {
      const buffer = new Uint8Array([7, 8, 9]).buffer;

      await openWithPayload({ buffer, fileName: 'report.docx' }, 'arraybuffer-1');

      const [callArg] = mockHandleDocumentOperation.mock.calls.at(-1)!;
      expect(callArg.fileName).toBe('report.docx');
      expectMessagePosted(postMessageSpy, 'document:opened', 'arraybuffer-1');
    });

    it('wraps a Uint8Array payload (via "bytes" key) into a File', async () => {
      const bytes = new Uint8Array([0xff, 0xfe]);

      await openWithPayload({ bytes, fileName: 'slide.pptx' }, 'uint8-1');

      const [callArg] = mockHandleDocumentOperation.mock.calls.at(-1)!;
      expect(callArg.fileName).toBe('slide.pptx');
      expectMessagePosted(postMessageSpy, 'document:opened', 'uint8-1');
    });

    it('decodes a base64 string payload (via "data" key) into a File', async () => {
      const original = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3]);
      const base64 = btoa(String.fromCharCode(...original));

      await openWithPayload({ data: base64, fileName: 'from-base64.docx' }, 'base64-1');

      const [callArg] = mockHandleDocumentOperation.mock.calls.at(-1)!;
      expect(callArg.fileName).toBe('from-base64.docx');
      const bytes = new Uint8Array(await callArg.file.arrayBuffer());
      expect(Array.from(bytes)).toEqual(Array.from(original));
      expectMessagePosted(postMessageSpy, 'document:opened', 'base64-1');
    });

    it('strips a data-URL prefix before decoding a base64 payload', async () => {
      const original = new Uint8Array([1, 2, 3, 4]);
      const base64 = btoa(String.fromCharCode(...original));

      await openWithPayload({ data: `data:application/octet-stream;base64,${base64}`, fileName: 'x.docx' }, 'base64-2');

      const [callArg] = mockHandleDocumentOperation.mock.calls.at(-1)!;
      const bytes = new Uint8Array(await callArg.file.arrayBuffer());
      expect(Array.from(bytes)).toEqual(Array.from(original));
    });

    it('uses default filename "document.xlsx" when no name is supplied', async () => {
      const buffer = new Uint8Array([1]).buffer;

      await openWithPayload({ buffer }, 'default-name-1');

      const [callArg] = mockHandleDocumentOperation.mock.calls.at(-1)!;
      expect(callArg.fileName).toBe('document.xlsx');
    });

    it('posts document:error for an empty payload (no file/blob/buffer/url)', async () => {
      await openWithPayload({}, 'invalid-1');

      expectMessagePosted(postMessageSpy, 'document:error', 'invalid-1', {
        message: expect.stringContaining('document:open requires'),
      });
    });
  });
});
