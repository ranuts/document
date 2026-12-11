/**
 * WebMCP adapter: expose the editor's operations as browser-agent tools.
 *
 * WebMCP (W3C Web Machine Learning CG; Chrome origin trial) lets a page
 * register structured tools that an in-browser AI agent can call directly
 * instead of scraping the UI. This site is a "verb" site -- open / convert /
 * export / preview -- and embed-api.ts already defines those verbs as a
 * message protocol, so this file is a thin mapping onto the same internal
 * functions. Everything WebMCP-specific stays in this one file: the API is
 * still moving (it migrated from navigator.modelContext to
 * document.modelContext in 2026-07), so both locations are probed and the
 * shape can be fixed in one place. Where the API is absent this is a no-op.
 *
 * Constraints (see docs/superpowers/plans/2026-08-15-next-phase-roadmap.md,
 * "WebMCP 评估与接入方案"):
 * - registered only in a top-level window (cross-origin iframes need the
 *   parent's `allow`, which collides with the embed use case);
 * - tool results must be JSON-serialisable: save_document returns a blob URL
 *   (+ optional data URL for small files) instead of a File;
 * - agent-plugin/tools.ts is loaded lazily on first read/selection call so the
 *   editor startup payload stays minimal.
 */
import { getDocmentObj } from '@ranuts/shared/store';
import { getPdfMeasureSession } from './pdf-measure/store';
import { DOCUMENT_TYPE_MAP, getDocumentType } from '@ranuts/shared/document-utils';
import { getEditorApi } from './agent-plugin/editor-bridge';
import { getReadonlyMode, requestSaveDocument, setReadonlyMode } from './onlyoffice-editor';
import { onCreateNew, openDocumentFromUrl, openLocalFile } from './document';

/** Minimal shape of the WebMCP surface this adapter uses. */
export interface ModelContextLike {
  registerTool?: (tool: WebMcpTool) => unknown;
  unregisterTool?: (name: string) => unknown;
  provideContext?: (ctx: { tools: WebMcpTool[] }) => unknown;
}

export interface WebMcpToolAnnotations {
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
}

export interface WebMcpTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: WebMcpToolAnnotations;
  execute: (input: Record<string, unknown>) => Promise<WebMcpResult>;
}

/** MCP-style tool result: content parts, JSON as text. */
export interface WebMcpResult {
  content: Array<{ type: 'text'; text: string }>;
  isError?: boolean;
}

/** Below this size save_document also inlines a data URL (agents cannot always read blob: URLs). */
export const INLINE_DATA_URL_MAX_BYTES = 2 * 1024 * 1024;

/**
 * The formats the engine can open, derived from DOCUMENT_TYPE_MAP rather than
 * spelled out again. The hand-written list here said "docx, doc, xlsx, xls,
 * pptx, ppt, csv, pdf" and had already fallen behind the map, which has carried
 * odt/ods/odp/rtf/txt all along -- so an agent was told a file it could open was
 * unsupported. Deriving it means the next format the engine gains is advertised
 * the day it is mapped.
 */
export const OPENABLE_EXTENSIONS: string[] = Object.keys(DOCUMENT_TYPE_MAP).sort();

/** Formats save_document can convert to. */
export const SAVE_EXTENSIONS = ['DOCX', 'XLSX', 'PPTX', 'PDF', 'CSV', 'TXT', 'ODT', 'ODS', 'ODP', 'RTF'] as const;

/** New-document kinds `create_document` accepts, and the extension each maps to. */
export const NEW_DOCUMENT_KINDS: Record<string, string> = {
  document: '.docx',
  spreadsheet: '.xlsx',
  presentation: '.pptx',
};

const EXPORT_FORMATS_BY_KIND: Record<string, readonly string[]> = {
  word: ['DOCX', 'PDF', 'TXT', 'ODT', 'RTF'],
  cell: ['XLSX', 'CSV', 'PDF', 'ODS'],
  slide: ['PPTX', 'PDF', 'ODP'],
  pdf: ['PDF'],
};

const READ_TOOL_BY_KIND: Record<string, string> = {
  word: 'get_document_text',
  cell: 'get_range',
  slide: 'get_presentation_text',
  pdf: 'get_pdf_text',
};

const ok = (data: unknown): WebMcpResult => ({ content: [{ type: 'text', text: JSON.stringify(data) }] });
const fail = (message: string, code?: string, suggestedAction?: string): WebMcpResult => ({
  content: [
    {
      type: 'text',
      text: JSON.stringify({
        ok: false,
        error: message,
        ...(code ? { code } : {}),
        ...(suggestedAction ? { suggestedAction } : {}),
      }),
    },
  ],
  isError: true,
});

function isEngineReady(): boolean {
  const api = getEditorApi();
  return Boolean(api?.isDocumentLoadComplete && api?.isLoadFullApi);
}

function checkReady(expectedKind?: 'word' | 'cell' | 'slide' | 'pdf'): WebMcpResult | null {
  if (!isEngineReady()) {
    return fail(
      'Editor is not ready',
      'EDITOR_NOT_READY',
      'Call get_document_state and wait until engineReady is true before retrying.',
    );
  }
  if (expectedKind) {
    const kind = currentDocKind();
    if (kind !== expectedKind) {
      return fail(
        `This tool requires a ${expectedKind} document, but the open document is ${kind || 'none'}`,
        'UNSUPPORTED_DOC_TYPE',
        'Call get_document_state to check docType and recommendedReadTool.',
      );
    }
  }
  return null;
}

function isHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/** Locate the WebMCP surface (new location first), or null. */
export function findModelContext(win: Window = window): ModelContextLike | null {
  const doc = win.document as Document & { modelContext?: ModelContextLike };
  const nav = win.navigator as Navigator & { modelContext?: ModelContextLike };
  const mc = doc.modelContext ?? nav.modelContext ?? null;
  if (!mc) return null;
  if (typeof mc.registerTool !== 'function' && typeof mc.provideContext !== 'function') return null;
  return mc;
}

function decodeBase64(base64: string): Uint8Array<ArrayBuffer> {
  const clean = base64.replace(/^data:[^,]*,/, '').replace(/\s+/g, '');
  const bin = atob(clean);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const LEGACY_TARGET: Record<string, string> = { XLS: 'XLSX', DOC: 'DOCX', PPT: 'PPTX' };

function currentDocKind(): string | null {
  const fileName = getDocmentObj()?.fileName || '';
  const ext = fileName.includes('.') ? fileName.split('.').pop()?.toLowerCase() || '' : '';
  if (!ext) return null;
  return getDocumentType(ext) || null;
}

function defaultSaveExt(): string {
  const currentExt = (getDocmentObj()?.fileName || '').split('.').pop()?.toUpperCase() || '';
  return LEGACY_TARGET[currentExt] || currentExt || 'XLSX';
}

async function fileToDataUrl(file: File): Promise<string> {
  const buf = new Uint8Array(await file.arrayBuffer());
  let bin = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < buf.length; i += CHUNK) bin += String.fromCharCode(...buf.subarray(i, i + CHUNK));
  return `data:${file.type || 'application/octet-stream'};base64,${btoa(bin)}`;
}

/** The tool set. Same verbs as embed-api.ts + read/selection tools from agent-plugin. */
export function buildTools(): WebMcpTool[] {
  return [
    {
      name: 'open_document_url',
      description:
        `Open a document (${OPENABLE_EXTENSIONS.join(', ')}) from a URL in the on-device editor. ` +
        'Nothing is uploaded: the file is fetched by the browser and rendered locally.',
      inputSchema: {
        type: 'object',
        properties: {
          url: { type: 'string', description: 'Absolute URL of the document; the host must allow CORS.' },
          fileName: { type: 'string', description: 'Optional file name (with extension) when the URL has none.' },
          readonly: { type: 'boolean', description: 'Open as a read-only preview.' },
        },
        required: ['url'],
        additionalProperties: false,
      },
      async execute(input) {
        const url = String(input.url || '');
        if (!isHttpUrl(url)) {
          return fail(
            'url must be an absolute http(s) URL',
            'INVALID_URL',
            'Provide an absolute http:// or https:// URL.',
          );
        }
        try {
          await openDocumentFromUrl(url, typeof input.fileName === 'string' ? input.fileName : undefined, {
            readonly: Boolean(input.readonly),
          });
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          return fail(
            message,
            'FETCH_FAILED',
            'Ensure the URL allows CORS or load the file bytes with open_document_buffer.',
          );
        }
        return ok({ ok: true, fileName: getDocmentObj()?.fileName || null, readonly: getReadonlyMode() });
      },
    },
    {
      name: 'open_document_buffer',
      description: `Open a document from base64-encoded bytes in the on-device editor (${OPENABLE_EXTENSIONS.join(', ')}).`,
      inputSchema: {
        type: 'object',
        properties: {
          fileName: { type: 'string', description: 'File name with extension, e.g. report.xlsx' },
          base64: { type: 'string', description: 'The file bytes, base64 (a data: URL prefix is tolerated).' },
          readonly: { type: 'boolean' },
        },
        required: ['fileName', 'base64'],
        additionalProperties: false,
      },
      async execute(input) {
        const fileName = String(input.fileName || '');
        if (!fileName.includes('.')) {
          return fail(
            'fileName must include an extension',
            'INVALID_FILE_NAME',
            'Include a supported extension such as report.docx or data.xlsx.',
          );
        }
        const bytes = decodeBase64(String(input.base64 || ''));
        if (!bytes.byteLength) {
          return fail('base64 decoded to zero bytes', 'EMPTY_BUFFER', 'Provide non-empty base64-encoded file bytes.');
        }
        await openLocalFile(new File([bytes], fileName), { readonly: Boolean(input.readonly) });
        return ok({ ok: true, fileName, size: bytes.byteLength, readonly: getReadonlyMode() });
      },
    },
    {
      name: 'create_document',
      description:
        'Create a new empty document, spreadsheet or presentation in the on-device editor. ' +
        'Replaces whatever is currently open.',
      annotations: { destructiveHint: true },
      inputSchema: {
        type: 'object',
        properties: {
          kind: {
            type: 'string',
            enum: Object.keys(NEW_DOCUMENT_KINDS),
            description: 'What to create: document (Word), spreadsheet (Excel) or presentation (PowerPoint).',
          },
        },
        required: ['kind'],
        additionalProperties: false,
      },
      async execute(input) {
        const kind = String(input.kind || '');
        const ext = NEW_DOCUMENT_KINDS[kind];
        if (!ext) {
          return fail(
            `kind must be one of: ${Object.keys(NEW_DOCUMENT_KINDS).join(', ')}`,
            'INVALID_KIND',
            'Use document, spreadsheet, or presentation.',
          );
        }
        await onCreateNew(ext);
        return ok({ ok: true, kind, fileName: getDocmentObj()?.fileName || null });
      },
    },
    {
      name: 'save_document',
      description:
        `Export the open document, optionally converting it (targetExt: ${SAVE_EXTENSIONS.join(', ')}). ` +
        'Returns a blob URL and, for small files, a data URL; the conversion runs on the device.',
      inputSchema: {
        type: 'object',
        properties: {
          targetExt: {
            type: 'string',
            enum: [...SAVE_EXTENSIONS],
            description: 'Target format; defaults to the format of the open document.',
          },
        },
        additionalProperties: false,
      },
      async execute(input) {
        const notReady = checkReady();
        if (notReady) return notReady;
        const targetExt = typeof input.targetExt === 'string' && input.targetExt ? input.targetExt : defaultSaveExt();
        const file = await requestSaveDocument(targetExt.toUpperCase());
        const result: Record<string, unknown> = {
          ok: true,
          fileName: file.name,
          mimeType: file.type,
          size: file.size,
          blobUrl: URL.createObjectURL(file),
        };
        if (file.size <= INLINE_DATA_URL_MAX_BYTES) result.dataUrl = await fileToDataUrl(file);
        return ok(result);
      },
    },
    {
      name: 'get_document_text',
      description:
        'Read the plain text of the open Word document without exporting it. ' +
        'For spreadsheets use get_range, for presentations use get_presentation_text, ' +
        'and for PDFs use get_pdf_text. Reading does not move the caret or selection.',
      annotations: { readOnlyHint: true },
      inputSchema: {
        type: 'object',
        properties: {
          maxChars: {
            type: 'integer',
            minimum: 1,
            maximum: 32000,
            description: 'Maximum characters to return (default 8000, max 32000).',
          },
        },
        additionalProperties: false,
      },
      async execute(input) {
        const maxChars = typeof input.maxChars === 'number' && input.maxChars > 0 ? input.maxChars : undefined;
        const kind = currentDocKind();
        // An empty answer is ambiguous -- an empty document and an editor that
        // has no full-text read look identical from here. Only the word editor
        // implements get_document_text, so point to the dedicated read tool (or
        // save_document) for other formats instead of letting an agent assume empty.
        if (kind !== 'word') {
          const readTool = kind ? READ_TOOL_BY_KIND[kind] : undefined;
          const hint = readTool
            ? `Use ${readTool} for this ${kind} document, or save_document (targetExt TXT, CSV or PDF) to export.`
            : 'Use save_document (targetExt TXT, CSV or PDF) and read the exported file instead.';
          return ok({
            ok: true,
            text: '',
            truncated: false,
            supported: false,
            ...(readTool ? { recommendedReadTool: readTool } : {}),
            note:
              `get_document_text is only available for word-processing documents; ` +
              `this is a ${kind || 'non-word'} document. ${hint}`,
          });
        }
        const notReady = checkReady();
        if (notReady) return notReady;
        // Reuse the panel's transport-agnostic tool so the two cannot drift, but
        // load it here: tools.ts pulls the whole agent tool layer (and marked),
        // which a static import put on every editor load for one optional call.
        const { getDocumentTextTool } = await import('./agent-plugin/tools');
        const { text, truncated } = await getDocumentTextTool.execute(maxChars ? { maxChars } : {});
        return ok({ ok: true, text, truncated, supported: true });
      },
    },
    {
      name: 'get_range',
      description:
        'Spreadsheet (Excel / CSV / ODS) only. Read cells in an explicit A1 range (e.g. "A1:D20", max 5000 cells) ' +
        'without changing the selection or modifying cells.',
      annotations: { readOnlyHint: true },
      inputSchema: {
        type: 'object',
        properties: {
          range: { type: 'string', description: 'A1 range to read, e.g. "A1:D20" or "B2".' },
        },
        required: ['range'],
        additionalProperties: false,
      },
      async execute(input) {
        const range = String(input.range || '').trim();
        if (!range) {
          return fail('range is required', 'INVALID_RANGE', 'Pass an A1-style range such as "A1:D20".');
        }
        const notReady = checkReady('cell');
        if (notReady) return notReady;
        const { getRangeTool } = await import('./agent-plugin/office-tools');
        const result = (await getRangeTool.execute({ range })) as Record<string, unknown>;
        return ok({ ok: true, ...result });
      },
    },
    {
      name: 'get_presentation_text',
      description:
        'Presentation (PPTX / PPT / ODP) only. Read plain text from slide shapes and groups without moving ' +
        'the selection. Does not read images, charts, or speaker notes.',
      annotations: { readOnlyHint: true },
      inputSchema: {
        type: 'object',
        properties: {
          maxChars: {
            type: 'integer',
            minimum: 1,
            maximum: 32000,
            description: 'Maximum characters to return (default 8000, max 32000).',
          },
        },
        additionalProperties: false,
      },
      async execute(input) {
        const notReady = checkReady('slide');
        if (notReady) return notReady;
        const maxChars = typeof input.maxChars === 'number' && input.maxChars > 0 ? input.maxChars : undefined;
        const { getPresentationTextTool } = await import('./agent-plugin/tools');
        const result = (await getPresentationTextTool.execute(maxChars ? { maxChars } : {})) as Record<string, unknown>;
        return ok({ ok: true, ...result });
      },
    },
    {
      name: 'get_pdf_text',
      description:
        'PDF only. Read selectable text on one loaded PDF page (defaults to the current page) without changing ' +
        'selection. Does not OCR scanned images.',
      annotations: { readOnlyHint: true },
      inputSchema: {
        type: 'object',
        properties: {
          page: { type: 'integer', minimum: 1, description: '1-based page number; defaults to the current page.' },
          maxChars: {
            type: 'integer',
            minimum: 1,
            maximum: 8000,
            description: 'Maximum characters to return (default 8000).',
          },
        },
        additionalProperties: false,
      },
      async execute(input) {
        const notReady = checkReady('pdf');
        if (notReady) return notReady;
        const { getPdfTextTool } = await import('./agent-plugin/pdf-tools');
        const args: Record<string, unknown> = {};
        if (input.page !== undefined) args.page = input.page;
        if (input.maxChars !== undefined) args.maxChars = input.maxChars;
        const result = (await getPdfTextTool.execute(args)) as Record<string, unknown>;
        return ok({ ok: true, ...result });
      },
    },
    {
      name: 'get_pdf_measurements',
      description:
        'PDF only. Read the active calibration scale and all distance, area, and angle measurements on the open PDF ' +
        '(hydrating any persisted ISO 32000-1 measurement annotations automatically).',
      annotations: { readOnlyHint: true },
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      async execute() {
        const notReady = checkReady('pdf');
        if (notReady) return notReady;
        const { readPdfMeasurementsForAgent } = await import('./pdf-measure/mcp-bridge');
        const result = await readPdfMeasurementsForAgent();
        return ok({ ok: true, ...result });
      },
    },
    {
      name: 'manage_pdf_measurements',
      description:
        'PDF only. Add, remove, or clear distance/area/angle measurements (in top-left PDF points, 72 pt = 1 in) ' +
        'or update the measurement scale/unit. Changes sync to the overlay and embed as ISO 32000-1 annotations on save_document.',
      inputSchema: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['add', 'remove', 'clear', 'set_scale'] },
          kind: { type: 'string', enum: ['distance', 'area', 'angle'] },
          page: { type: 'integer', minimum: 1, description: '1-based PDF page number (default 1).' },
          points: {
            type: 'array',
            items: {
              type: 'object',
              properties: { xPt: { type: 'number' }, yPt: { type: 'number' } },
              required: ['xPt', 'yPt'],
              additionalProperties: false,
            },
          },
          index: { type: 'integer', minimum: 0, description: '0-based index for action="remove".' },
          ratio: { type: 'number', description: 'Architectural scale denominator (e.g. 100 for 1:100).' },
          unit: { type: 'string', enum: ['mm', 'cm', 'm', 'in', 'ft'] },
          unitsPerPt: { type: 'number', description: 'Custom calibrated real-world units per 1 PDF point.' },
        },
        required: ['action'],
        additionalProperties: false,
      },
      async execute(input) {
        const notReady = checkReady('pdf');
        if (notReady) return notReady;
        const { managePdfMeasurementsForAgent } = await import('./pdf-measure/mcp-bridge');
        const result = await managePdfMeasurementsForAgent(
          input as unknown as Parameters<typeof managePdfMeasurementsForAgent>[0],
        );
        return ok({ ok: true, ...result });
      },
    },
    {
      name: 'get_selection',
      description:
        'Read the current user selection in the open document. Returns the selection type ("none" when nothing ' +
        'is selected) and the selected plain text.',
      annotations: { readOnlyHint: true },
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      async execute() {
        const notReady = checkReady();
        if (notReady) return notReady;
        const { getSelectionTool } = await import('./agent-plugin/tools');
        const result = (await getSelectionTool.execute({})) as Record<string, unknown>;
        return ok({ ok: true, ...result });
      },
    },
    {
      name: 'set_readonly',
      description: 'Switch the open document between read-only preview and editing without reloading it.',
      annotations: { idempotentHint: true },
      inputSchema: {
        type: 'object',
        properties: { readonly: { type: 'boolean' } },
        required: ['readonly'],
        additionalProperties: false,
      },
      async execute(input) {
        setReadonlyMode(Boolean(input.readonly));
        return ok({ ok: true, readonly: getReadonlyMode() });
      },
    },
    {
      name: 'get_document_state',
      description:
        'Report whether a document is open, its file name, document type, engine readiness, read-only status, ' +
        'supported export formats, and recommended read tool.',
      annotations: { readOnlyHint: true },
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      async execute() {
        const fileName = getDocmentObj()?.fileName || null;
        const docType = currentDocKind();
        const api = getEditorApi();
        const hasDocument = Boolean(api || (typeof window !== 'undefined' && (window as { editor?: unknown }).editor));
        const engineReady = Boolean(api?.isDocumentLoadComplete && api?.isLoadFullApi);
        return ok({
          hasDocument,
          engineReady,
          fileName,
          docType,
          readonly: getReadonlyMode(),
          supportedExportFormats: docType
            ? (EXPORT_FORMATS_BY_KIND[docType] ?? [...SAVE_EXTENSIONS])
            : [...SAVE_EXTENSIONS],
          recommendedReadTool: docType ? (READ_TOOL_BY_KIND[docType] ?? null) : null,
          ...(docType === 'pdf' ? { measurementCount: getPdfMeasureSession().measurements.length } : {}),
        });
      },
    },
  ];
}

/** Wrap execute so a thrown error becomes a structured isError result instead of an unhandled rejection. */
function guarded(tool: WebMcpTool): WebMcpTool {
  return {
    ...tool,
    async execute(input) {
      try {
        return await tool.execute(input || {});
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return fail(message, 'TOOL_ERROR');
      }
    },
  };
}

let registered: string[] = [];

/**
 * Register the tools when a WebMCP surface exists and this is a top-level
 * window. Returns the registered tool names ([] when skipped). Idempotent.
 */
export function initWebMcp(win: Window = window): string[] {
  if (registered.length) return registered;
  let top = true;
  try {
    top = win.parent === win;
  } catch {
    top = false;
  }
  if (!top) return [];
  const mc = findModelContext(win);
  if (!mc) return [];
  const tools = buildTools().map(guarded);
  try {
    if (typeof mc.registerTool === 'function') {
      for (const tool of tools) mc.registerTool(tool);
    } else {
      mc.provideContext?.({ tools });
    }
    registered = tools.map((t) => t.name);
  } catch (error) {
    console.warn('[web-mcp] registration failed:', error);
    registered = [];
  }
  return registered;
}

/** Test hook / teardown. */
export function disposeWebMcp(win: Window = window): void {
  const mc = findModelContext(win);
  if (mc && typeof mc.unregisterTool === 'function') {
    for (const name of registered) {
      try {
        mc.unregisterTool(name);
      } catch {
        // ignore
      }
    }
  }
  registered = [];
}
