import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const editor = vi.hoisted(() => ({
  readonly: false,
  requestSaveDocument: vi.fn(),
  setReadonlyMode: vi.fn((v: boolean) => {
    editor.readonly = v;
  }),
  getReadonlyMode: vi.fn(() => editor.readonly),
}));
const bridge = vi.hoisted(() => ({
  api: null as { isDocumentLoadComplete?: boolean; isLoadFullApi?: boolean } | null,
}));
const documentApi = vi.hoisted(() => ({
  openDocumentFromUrl: vi.fn(async (_url: string, _name?: string, _opts?: { readonly?: boolean }) => {}),
  openLocalFile: vi.fn(async (_file: File) => {}),
  onCreateNew: vi.fn(async (_ext: string) => {}),
}));
const agentTools = vi.hoisted(() => ({
  text: '' as string,
  truncated: false,
  error: false,
  rangeText: 'A1: "Name"\nB1: "Amount"',
  rangeError: '' as string,
  presentationText: 'Slide 1:\nQuarterly Review',
  pdfResult: {
    page: 1,
    pages: 3,
    text: 'Page 1 content',
    truncated: false,
    scope: 'pdf-page',
  } as Record<string, unknown>,
  selection: { type: 'text', text: 'selected phrase' },
}));
const store = vi.hoisted(() => ({ doc: { fileName: '' } as { fileName: string } }));

vi.mock('../../lib/onlyoffice-editor', () => ({
  requestSaveDocument: editor.requestSaveDocument,
  setReadonlyMode: editor.setReadonlyMode,
  getReadonlyMode: editor.getReadonlyMode,
}));
vi.mock('../../lib/agent-plugin/editor-bridge', () => ({
  getEditorApi: () => bridge.api,
}));
vi.mock('../../lib/document', () => documentApi);
vi.mock('@ranuts/shared/store', () => ({ getDocmentObj: () => store.doc }));
vi.mock('../../lib/agent-plugin/tools', () => ({
  getDocumentTextTool: {
    name: 'get_document_text',
    execute: async () => {
      if (agentTools.error) throw new Error('Current document text is unavailable without changing selection');
      return { text: agentTools.text, truncated: agentTools.truncated };
    },
  },
  getPresentationTextTool: {
    name: 'get_presentation_text',
    execute: async () => ({
      text: agentTools.presentationText,
      truncated: false,
      slidesRead: 1,
      totalSlides: 1,
    }),
  },
  getSelectionTool: {
    name: 'get_selection',
    execute: async () => agentTools.selection,
  },
}));
vi.mock('../../lib/agent-plugin/office-tools', () => ({
  getRangeTool: {
    name: 'get_range',
    execute: async ({ range }: { range: string }) => {
      if (agentTools.rangeError) throw new Error(agentTools.rangeError);
      return { range: range.toUpperCase(), text: agentTools.rangeText };
    },
  },
}));
vi.mock('../../lib/agent-plugin/pdf-tools', () => ({
  getPdfTextTool: {
    name: 'get_pdf_text',
    execute: async () => agentTools.pdfResult,
  },
}));

import {
  buildTools,
  disposeWebMcp,
  findModelContext,
  initWebMcp,
  NEW_DOCUMENT_KINDS,
  OPENABLE_EXTENSIONS,
  SAVE_EXTENSIONS,
} from '../../lib/web-mcp';
import { DOCUMENT_TYPE_MAP } from '@ranuts/shared/document-utils';

type Surface = {
  tools: Map<string, any>;
  registerTool: ReturnType<typeof vi.fn>;
  unregisterTool: ReturnType<typeof vi.fn>;
};

function fakeSurface(): Surface {
  const tools = new Map<string, any>();
  return {
    tools,
    registerTool: vi.fn((t: any) => tools.set(t.name, t)),
    unregisterTool: vi.fn((n: string) => tools.delete(n)),
  };
}

const parse = (r: { content: Array<{ text: string }> }) => JSON.parse(r.content[0].text);

describe('WebMCP adapter', () => {
  beforeEach(() => {
    editor.readonly = false;
    bridge.api = null;
    store.doc = { fileName: '' };
    agentTools.text = '';
    agentTools.truncated = false;
    agentTools.error = false;
    agentTools.rangeError = '';
    delete (document as any).modelContext;
    delete (navigator as any).modelContext;
  });
  afterEach(() => {
    disposeWebMcp();
    vi.clearAllMocks();
  });

  it('is a no-op without a modelContext surface', () => {
    expect(findModelContext()).toBeNull();
    expect(initWebMcp()).toEqual([]);
  });

  it('prefers document.modelContext over the legacy navigator location', () => {
    const onDoc = fakeSurface();
    const onNav = fakeSurface();
    (document as any).modelContext = onDoc;
    (navigator as any).modelContext = onNav;
    expect(findModelContext()).toBe(onDoc);
  });

  it('registers the tool set with schemas and annotations, once', () => {
    const s = fakeSurface();
    (document as any).modelContext = s;
    const names = initWebMcp();
    expect(names).toEqual([
      'open_document_url',
      'open_document_buffer',
      'create_document',
      'save_document',
      'get_document_text',
      'get_range',
      'get_presentation_text',
      'get_pdf_text',
      'get_pdf_measurements',
      'manage_pdf_measurements',
      'get_selection',
      'set_readonly',
      'get_document_state',
    ]);
    expect(s.registerTool).toHaveBeenCalledTimes(names.length);
    expect(initWebMcp()).toEqual(names);
    expect(s.registerTool).toHaveBeenCalledTimes(names.length);
    for (const t of s.tools.values()) {
      expect(t.inputSchema.type).toBe('object');
      expect(typeof t.description).toBe('string');
    }
    for (const ro of [
      'get_document_text',
      'get_range',
      'get_presentation_text',
      'get_pdf_text',
      'get_pdf_measurements',
      'get_selection',
      'get_document_state',
    ]) {
      expect(s.tools.get(ro).annotations?.readOnlyHint).toBe(true);
    }
    expect(s.tools.get('create_document').annotations?.destructiveHint).toBe(true);
    expect(s.tools.get('set_readonly').annotations?.idempotentHint).toBe(true);
    disposeWebMcp();
    expect(s.unregisterTool).toHaveBeenCalledTimes(names.length);
  });

  it('falls back to provideContext when registerTool is absent', () => {
    const provideContext = vi.fn();
    (navigator as any).modelContext = { provideContext };
    expect(initWebMcp()).toHaveLength(13);
    expect(provideContext).toHaveBeenCalledWith({ tools: expect.any(Array) });
  });

  it('does not register inside a frame', () => {
    (document as any).modelContext = fakeSurface();
    const fakeWin = { parent: {}, document, navigator } as unknown as Window;
    expect(initWebMcp(fakeWin)).toEqual([]);
  });

  it('get_document_state / set_readonly mirror the editor state and expose doc metadata', async () => {
    const tools = Object.fromEntries(buildTools().map((t) => [t.name, t]));
    store.doc = { fileName: 'a.docx' };
    bridge.api = { isDocumentLoadComplete: true, isLoadFullApi: true };
    expect(parse(await tools.get_document_state.execute({}))).toEqual({
      hasDocument: true,
      engineReady: true,
      fileName: 'a.docx',
      docType: 'word',
      readonly: false,
      supportedExportFormats: ['DOCX', 'PDF', 'TXT', 'ODT', 'RTF'],
      recommendedReadTool: 'get_document_text',
    });

    store.doc = { fileName: 'budget.xlsx' };
    expect(parse(await tools.get_document_state.execute({}))).toMatchObject({
      docType: 'cell',
      recommendedReadTool: 'get_range',
      supportedExportFormats: ['XLSX', 'CSV', 'PDF', 'ODS'],
    });

    store.doc = { fileName: '' };
    bridge.api = null;
    expect(parse(await tools.get_document_state.execute({}))).toEqual({
      hasDocument: false,
      engineReady: false,
      fileName: null,
      docType: null,
      readonly: false,
      supportedExportFormats: [...SAVE_EXTENSIONS],
      recommendedReadTool: null,
    });

    expect(parse(await tools.set_readonly.execute({ readonly: true }))).toEqual({ ok: true, readonly: true });
    expect(editor.setReadonlyMode).toHaveBeenCalledWith(true);
  });

  it('open_document_url validates the URL and forwards readonly', async () => {
    const tools = Object.fromEntries(buildTools().map((t) => [t.name, t]));
    const bad = await tools.open_document_url.execute({ url: 'file:///etc/passwd' });
    expect(bad.isError).toBe(true);
    expect(parse(bad)).toMatchObject({ ok: false, code: 'INVALID_URL' });
    store.doc = { fileName: 'x.xlsx' };
    const good = await tools.open_document_url.execute({ url: 'https://example.com/x.xlsx', readonly: true });
    expect(documentApi.openDocumentFromUrl).toHaveBeenCalledWith('https://example.com/x.xlsx', undefined, {
      readonly: true,
    });
    expect(parse(good)).toMatchObject({ ok: true, fileName: 'x.xlsx' });
  });

  it('open_document_buffer decodes base64 into a File', async () => {
    const tools = Object.fromEntries(buildTools().map((t) => [t.name, t]));
    const r = await tools.open_document_buffer.execute({ fileName: 'n.csv', base64: btoa('a,b\n1,2') });
    expect(parse(r)).toMatchObject({ ok: true, fileName: 'n.csv', size: 7 });
    const file = documentApi.openLocalFile.mock.calls[0][0] as File;
    expect(file.name).toBe('n.csv');
    expect(await file.text()).toBe('a,b\n1,2');
    const bad = parse(await tools.open_document_buffer.execute({ fileName: 'noext', base64: 'QQ==' }));
    expect(bad).toMatchObject({ ok: false, code: 'INVALID_FILE_NAME' });
  });

  it('save_document returns JSON-serialisable handles, defaulting to the open format', async () => {
    const tools = Object.fromEntries(buildTools().map((t) => [t.name, t]));
    bridge.api = { isDocumentLoadComplete: true, isLoadFullApi: true };
    store.doc = { fileName: 'legacy.doc' };
    editor.requestSaveDocument.mockResolvedValue(new File(['hello'], 'legacy.docx', { type: 'application/x' }));
    const r = parse(await tools.save_document.execute({}));
    expect(editor.requestSaveDocument).toHaveBeenCalledWith('DOCX');
    expect(r).toMatchObject({ ok: true, fileName: 'legacy.docx', size: 5, mimeType: 'application/x' });
    expect(r.blobUrl).toMatch(/^blob:/);
    expect(r.dataUrl).toBe(`data:application/x;base64,${btoa('hello')}`);
    await tools.save_document.execute({ targetExt: 'pdf' });
    expect(editor.requestSaveDocument).toHaveBeenLastCalledWith('PDF');
  });

  it('surfaces explicit readiness and format errors without guessing from error strings', async () => {
    const s = fakeSurface();
    (document as any).modelContext = s;
    initWebMcp();

    // Engine not ready yet -> EDITOR_NOT_READY across save and read tools.
    bridge.api = { isDocumentLoadComplete: true, isLoadFullApi: false };
    store.doc = { fileName: 'manual.pdf' };
    const loadingSave = await s.tools.get('save_document').execute({});
    expect(loadingSave.isError).toBe(true);
    expect(parse(loadingSave)).toMatchObject({
      ok: false,
      code: 'EDITOR_NOT_READY',
      suggestedAction: expect.stringContaining('engineReady'),
    });

    const loadingSel = await s.tools.get('get_selection').execute({});
    expect(loadingSel.isError).toBe(true);
    expect(parse(loadingSel)).toMatchObject({ ok: false, code: 'EDITOR_NOT_READY' });

    // Engine ready, wrong document kind -> UNSUPPORTED_DOC_TYPE (including get_pdf_text on a Word doc).
    bridge.api = { isDocumentLoadComplete: true, isLoadFullApi: true };
    store.doc = { fileName: 'report.docx' };
    const wrongPdf = await s.tools.get('get_pdf_text').execute({ page: 1 });
    expect(wrongPdf.isError).toBe(true);
    expect(parse(wrongPdf)).toMatchObject({
      ok: false,
      code: 'UNSUPPORTED_DOC_TYPE',
      suggestedAction: expect.stringContaining('recommendedReadTool'),
    });

    const wrongRange = await s.tools.get('get_range').execute({ range: 'A1:B2' });
    expect(wrongRange.isError).toBe(true);
    expect(parse(wrongRange)).toMatchObject({ ok: false, code: 'UNSUPPORTED_DOC_TYPE' });

    // Unexpected underlying tool failure -> TOOL_ERROR.
    store.doc = { fileName: 'sheet.xlsx' };
    agentTools.rangeError = 'unexpected range failure';
    const badRange = await s.tools.get('get_range').execute({ range: 'bad' });
    expect(badRange.isError).toBe(true);
    expect(parse(badRange)).toMatchObject({ ok: false, code: 'TOOL_ERROR', error: 'unexpected range failure' });
  });

  it('exposes get_range, get_presentation_text, get_pdf_text and get_selection', async () => {
    const tools = Object.fromEntries(buildTools().map((t) => [t.name, t]));
    bridge.api = { isDocumentLoadComplete: true, isLoadFullApi: true };

    store.doc = { fileName: 'budget.xlsx' };
    const range = parse(await tools.get_range.execute({ range: 'a1:b1' }));
    expect(range).toMatchObject({ ok: true, range: 'A1:B1', text: agentTools.rangeText });

    store.doc = { fileName: 'deck.pptx' };
    const ppt = parse(await tools.get_presentation_text.execute({}));
    expect(ppt).toMatchObject({ ok: true, text: 'Slide 1:\nQuarterly Review', slidesRead: 1, totalSlides: 1 });

    store.doc = { fileName: 'manual.pdf' };
    const pdf = parse(await tools.get_pdf_text.execute({ page: 1 }));
    expect(pdf).toMatchObject({ ok: true, page: 1, pages: 3, text: 'Page 1 content', scope: 'pdf-page' });

    const sel = parse(await tools.get_selection.execute({}));
    expect(sel).toMatchObject({ ok: true, type: 'text', text: 'selected phrase' });
  });

  /**
   * The advertised format list used to be hand-written and had already fallen
   * behind DOCUMENT_TYPE_MAP: an agent was told odt/ods/odp/rtf/txt were not
   * supported while the engine read them. Derived now, and pinned here.
   */
  it('advertises exactly the formats the engine maps, ODF included', () => {
    expect(OPENABLE_EXTENSIONS).toEqual(Object.keys(DOCUMENT_TYPE_MAP).sort());
    for (const ext of ['odt', 'ods', 'odp', 'rtf', 'txt', 'docx', 'pdf']) {
      expect(OPENABLE_EXTENSIONS).toContain(ext);
    }
    const open = buildTools().find((t) => t.name === 'open_document_url')!;
    for (const ext of ['odt', 'ods', 'odp']) expect(open.description).toContain(ext);
  });

  it('create_document maps each kind to an extension and rejects anything else', async () => {
    const create = buildTools().find((t) => t.name === 'create_document')!;
    for (const [kind, ext] of Object.entries(NEW_DOCUMENT_KINDS)) {
      documentApi.onCreateNew.mockClear();
      const r = parse(await create.execute({ kind }));
      expect(r.ok).toBe(true);
      expect(documentApi.onCreateNew).toHaveBeenCalledWith(ext);
    }
    const bad = await create.execute({ kind: 'novel' });
    expect(bad.isError).toBe(true);
    expect(parse(bad)).toMatchObject({ ok: false, code: 'INVALID_KIND' });
    expect(parse(bad).error).toMatch(/kind must be one of/);
  });

  /**
   * An empty answer is ambiguous: an empty document and an editor with no
   * full-text read look identical to a caller. Only the word editor implements
   * get_document_text, so the non-word case points to the right read tool
   * rather than letting an agent conclude the file is empty.
   */
  it('get_document_text distinguishes an empty document from an unsupported one', async () => {
    const tool = buildTools().find((t) => t.name === 'get_document_text')!;
    bridge.api = { isDocumentLoadComplete: true, isLoadFullApi: true };

    store.doc = { fileName: 'report.docx' };
    agentTools.text = 'hello from the document';
    const word = parse(await tool.execute({}));
    expect(word).toMatchObject({ ok: true, text: 'hello from the document', supported: true });

    // Word document that really is empty: still "supported", no misleading note.
    agentTools.text = '';
    const emptyWord = parse(await tool.execute({}));
    expect(emptyWord).toMatchObject({ ok: true, text: '', supported: true });
    expect(emptyWord.note).toBeUndefined();

    // Non-word formats point to their dedicated read tool and save_document.
    agentTools.error = true;
    for (const [fileName, expectedTool] of [
      ['budget.xlsx', 'get_range'],
      ['slides.pptx', 'get_presentation_text'],
      ['manual.pdf', 'get_pdf_text'],
    ] as const) {
      store.doc = { fileName };
      const unsupported = parse(await tool.execute({}));
      expect(unsupported).toMatchObject({
        ok: true,
        text: '',
        supported: false,
        recommendedReadTool: expectedTool,
      });
      expect(unsupported.note).toContain(expectedTool);
      expect(unsupported.note).toMatch(/save_document/);
    }
    store.doc = { fileName: 'report.docx' };
    await expect(tool.execute({})).rejects.toThrow('Current document text is unavailable');
  });

  it('get_pdf_measurements and manage_pdf_measurements manage scale and shapes on PDFs', async () => {
    const tools = Object.fromEntries(buildTools().map((t) => [t.name, t]));
    store.doc = { fileName: 'floorplan.pdf' };
    bridge.api = { isDocumentLoadComplete: true, isLoadFullApi: true };

    const scaleRes = parse(await tools.manage_pdf_measurements.execute({ action: 'set_scale', ratio: 100, unit: 'm' }));
    expect(scaleRes.ok).toBe(true);
    expect(scaleRes.scale.unit).toBe('m');
    expect(scaleRes.scale.ratio).toBe(100);

    const addRes = parse(
      await tools.manage_pdf_measurements.execute({
        action: 'add',
        kind: 'distance',
        page: 1,
        points: [
          { xPt: 0, yPt: 0 },
          { xPt: 72, yPt: 0 },
        ],
      }),
    );
    expect(addRes.ok).toBe(true);
    expect(addRes.count).toBe(1);
    expect(addRes.measurement.length).toBeCloseTo(2.54, 2);

    const stateRes = parse(await tools.get_document_state.execute({}));
    expect(stateRes.docType).toBe('pdf');
    expect(stateRes.measurementCount).toBe(1);

    const readRes = parse(await tools.get_pdf_measurements.execute({}));
    expect(readRes.ok).toBe(true);
    expect(readRes.count).toBe(1);
    expect(readRes.measurements[0].formatted).toContain('2.54 m');

    const clearRes = parse(await tools.manage_pdf_measurements.execute({ action: 'clear' }));
    expect(clearRes.ok).toBe(true);
    expect(clearRes.count).toBe(0);
  });
});

describe('URL open failure contract', () => {
  it('returns an error result with FETCH_FAILED from the registered tool when URL opening rejects', async () => {
    disposeWebMcp();
    const surface = fakeSurface();
    (document as any).modelContext = surface;
    documentApi.openDocumentFromUrl.mockRejectedValueOnce(new Error('download failed'));
    initWebMcp();
    const result = await surface.tools.get('open_document_url').execute({ url: 'https://example.com/bad.docx' });
    expect(result.isError).toBe(true);
    expect(parse(result)).toMatchObject({
      ok: false,
      error: 'download failed',
      code: 'FETCH_FAILED',
    });
    disposeWebMcp();
    delete (document as any).modelContext;
  });
});
