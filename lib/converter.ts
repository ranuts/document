import { t } from '@ranuts/shared/i18n';
import {
  X2TConverter,
  canonicalizeOleStreamNames,
  isHtmlDocument,
  preprocessDocx,
  repairLegacyWordFib,
  repairPptSlidePersistIds,
  sanitizeEmbeddedPngs,
  validateDocxAdmission,
} from '@ranuts/converter';
import { isEmbedMode } from './embed-mode';
import { createEditorInstance, loadEditorApi } from './onlyoffice-editor';
import { getDocumentExtension, getDocumentType } from '@ranuts/shared/document-utils';

// Export types
export type {
  ConversionResult,
  BinConversionResult,
  EmscriptenModule,
  DocumentType,
} from '@ranuts/shared/document-types';

// Export constants
export { oAscFileType, c_oAscFileType2 } from './file-types';

// Export utilities
export { getDocumentType, getBasePath, BASE_PATH, DOCUMENT_TYPE_MAP } from '@ranuts/shared/document-utils';

// SheetJS-only converter used for the CSV open path below; the page never
// loads the x2t WASM itself -- all document conversion happens inside the
// editor iframe via its bundled x2t_helper.
const x2tConverter = new X2TConverter();

// Export editor functions
export { createEditorInstance, loadEditorApi };

// Merged file operation method
export async function handleDocumentOperation(options: {
  isNew: boolean;
  fileName: string;
  file?: File;
  readonly?: boolean;
  isCurrent?: () => boolean;
  signal?: AbortSignal;
}): Promise<void> {
  try {
    options.signal?.throwIfAborted();
    // The DocsAPI loader is no longer a render-blocking <script> in
    // index.html (it cost ~0.5 s of homepage LCP for visitors who never open
    // a document); every open path funnels through here, so load it on
    // demand. Idempotent once window.DocsAPI exists.
    await loadEditorApi();
    if (options.isCurrent && !options.isCurrent()) throw new DOMException('Document open superseded', 'AbortError');
    const { isNew, fileName, file, readonly = false } = options;
    const fileType = fileName.split('.').pop() || getDocumentExtension(file?.type || '');
    const _docType = getDocumentType(fileType);
    // The type the editor is asked to open as; differs from the file's own
    // extension only for the CSV case below.
    let openFileType = fileType;

    // New documents pass no binData: the SDK creates a blank one when
    // document.url is undefined (no empty-template blob needed).
    let binData: ArrayBuffer | undefined;

    if (!isNew) {
      // The editor opens documents through its own internal converter (the
      // page hands it a blob URL, see createPersonalEditorInstance).
      if (!file) throw new Error(t('invalidFileObject'));
      const lowerType = fileType.toLowerCase();
      if (lowerType === 'xls' || lowerType === 'xlsx') {
        // Web-system "Excel" exports are often an HTML <table> under a
        // spreadsheet extension. The vendor x2t.wasm aborts on those (its
        // HTML importer is stubbed out), so parse the table with SheetJS
        // and open the resulting real XLSX; saves come back as .xlsx.
        const raw = new Uint8Array(await file.arrayBuffer());
        if (isHtmlDocument(raw)) {
          const xlsxFile = await x2tConverter.convertHtmlTableToXlsx(raw, fileName, options.signal);
          binData = await xlsxFile.arrayBuffer();
          openFileType = 'xlsx';
        } else {
          // Legacy .xls is an OLE compound file; x2t looks up Workbook/Book
          // by exact case (POI fixtures sometimes store the wrong case).
          binData =
            lowerType === 'xls' ? (canonicalizeOleStreamNames(raw).buffer as ArrayBuffer) : (raw.buffer as ArrayBuffer);
        }
      } else if (lowerType === 'doc' || lowerType === 'ppt') {
        // Same OLE directory-name case fold as .xls: WordDocument / 1Table /
        // PowerPoint Document must match exactly or x2t returns -82. Word 95
        // East-Asian fixtures may need FibBase.wIdent repaired; some PPT
        // fixtures store absurd SlidePersistAtom persistIdRef values; strip
        // broken PNG cHRM/iCCP so Chromium libpng stays quiet (L0).
        let raw = canonicalizeOleStreamNames(new Uint8Array(await file.arrayBuffer()));
        if (lowerType === 'doc') raw = repairLegacyWordFib(raw);
        if (lowerType === 'ppt') raw = repairPptSlidePersistIds(raw);
        binData = sanitizeEmbeddedPngs(raw).buffer as ArrayBuffer;
      } else if (lowerType === 'docx') {
        // Reject hostile ZIP bombs, XML floods, DTD/XXE payloads, invalid page
        // geometry, and image decompression bombs before preprocessing or x2t
        // WASM touch the bytes (see packages/converter docx-admission.ts).
        const raw = new Uint8Array(await file.arrayBuffer());
        await validateDocxAdmission(raw);
        // Phonetic guides (<w:ruby>) are dropped whole by the vendor importer,
        // base word included; unwrap them to their base text first. Pathological
        // nested tables (POI deep-table-cell) are capped so Chromium layout
        // does not take down the tab (see packages/converter docx-zip.ts).
        binData = (await preprocessDocx(raw)).buffer as ArrayBuffer;
      } else if (lowerType === 'csv') {
        // The vendor editor's internal x2t cannot ingest raw CSV (its import
        // needs delimiter/encoding parameters the bundled helper never
        // passes; opening one fails with a generic error dialog). Convert to
        // XLSX with SheetJS and open that instead; saves are converted back
        // to CSV in handleFileStreamMessage so the user still gets a .csv
        // out (GitHub #13/#33).
        const csvData = new Uint8Array(await file.arrayBuffer());
        const xlsxFile = await x2tConverter.convertCsvToXlsx(csvData, fileName, options.signal);
        binData = await xlsxFile.arrayBuffer();
        openFileType = 'xlsx';
      } else {
        binData = await file.arrayBuffer();
      }
    }

    if (options.isCurrent && !options.isCurrent()) throw new DOMException('Document open superseded', 'AbortError');

    // Create editor instance (returns a Promise, uses queue internally)
    await createEditorInstance({
      fileName,
      fileType: openFileType,
      binData,
      readonly,
      isCurrent: options.isCurrent,
    });
  } catch (error: any) {
    if (error?.name === 'AbortError') throw error;
    console.error(`${t('documentOperationFailed')}`, error);
    if (!isEmbedMode()) {
      alert(`${t('documentOperationFailed')}${error.message}`);
    }
    throw error;
  }
}
