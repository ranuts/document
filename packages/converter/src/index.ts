/**
 * @ranuts/converter — in-browser Office conversion via OnlyOffice x2t (WASM).
 *
 * The x2t WASM module is expected on `window.Module` (loaded by the host); this
 * package wraps it with a typed converter plus DOCX/PPTX media + line-break
 * preprocessing. Depends on @ranuts/shared for types / file-type utils / i18n.
 */
export {
  X2TConverter,
  canStreamWasm,
  decodeCatalogFont,
  PDF_FONT_MANIFEST,
  fetchWasmResponse,
  hasEditorBinSignature,
  isHtmlDocument,
  isZipContainer,
  saveFileToDisk,
  x2tInstantiateError,
  CANVAS_PDF_INPUT_FORMAT,
  PDF_OUTPUT_FORMAT,
} from './document-converter';
export {
  DOCX_ADMISSION_DEFAULTS,
  DocxAdmissionError,
  validateDocxAdmission,
  type DocxAdmissionLimits,
  type DocxAdmissionViolationCode,
} from './docx-admission';
export {
  DOCX_MAX_TABLE_DEPTH,
  DOCX_NUCLEAR_TABLE_DEPTH,
  countDocxTableOpens,
  extractDocxMediaUrls,
  flattenDocxTablesBeyondDepth,
  measureDocxTableDepth,
  preprocessDocx,
  preprocessDocxRuby,
  preprocessPptx,
  preprocessXlsxLineBreaks,
  unwrapRubyXml,
} from './docx-zip';
export { canonicalizeOleStreamNames, isOleCompound } from './ole-canonicalize';
export { repairPptSlidePersistIds } from './ole-ppt-persist';
export { repairLegacyWordFib } from './ole-word-fib';
export { isBrokenChrmChunk, isBrokenIccpChunk, sanitizeEmbeddedPngs, sanitizePngChunks } from 'ranuts/utils';
