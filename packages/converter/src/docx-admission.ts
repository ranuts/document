import { isOleCompound, readZipEntry, validateZipSafety } from 'ranuts/utils';
import type { ZipSafetyLimits } from 'ranuts/utils';

/** Machine-readable reason why a DOCX file failed pre-open admission checks. */
export type DocxAdmissionViolationCode =
  | 'encrypted-container'
  | 'malformed-xml'
  | 'dtd-forbidden'
  | 'external-reference'
  | 'element-budget'
  | 'attribute-budget'
  | 'table-row-budget'
  | 'section-budget'
  | 'comment-ref-budget'
  | 'page-geometry'
  | 'nested-archive'
  | 'image-dimensions'
  | 'xml-total-size';

/**
 * Error thrown when a DOCX fails pre-open safety or structural admission checks.
 * Always carries a concrete `code` and diagnostic message naming the limit or
 * malformed construct that tripped.
 */
export class DocxAdmissionError extends Error {
  readonly code: DocxAdmissionViolationCode;

  constructor(code: DocxAdmissionViolationCode, message: string) {
    super(message);
    this.name = 'DocxAdmissionError';
    this.code = code;
  }
}

export interface DocxAdmissionLimits extends ZipSafetyLimits {
  /** Hard decompressed byte cap for any single XML/RELS/SVG part. */
  maxXmlEntryBytes?: number;
  /** Cumulative decompressed byte cap across all XML/RELS/SVG parts. */
  maxTotalXmlBytes?: number;
  /** Maximum total XML elements across word XML parts. */
  maxElements?: number;
  /** Maximum attributes on any single XML element. */
  maxAttributesPerElement?: number;
  /** Maximum `<w:tr>` table rows across word XML parts. */
  maxTableRows?: number;
  /** Maximum `<w:sectPr>` sections across word XML parts. */
  maxSections?: number;
  /** Maximum `<w:commentReference>` markers across word XML parts. */
  maxCommentRefs?: number;
  /** Maximum width or height (pixels) of an embedded PNG image. */
  maxImageDimension?: number;
  /** Maximum pixel count (`width * height`) of an embedded PNG image. */
  maxImagePixels?: number;
  /** Maximum decompressed byte size when inspecting an embedded PNG/nested archive entry. */
  maxMediaEntryBytes?: number;
  /** Maximum nesting depth of embedded ZIP/DOCX archives (e.g. altChunk). */
  maxNestedArchiveDepth?: number;
  /**
   * Reject `TargetMode="External"` relationships in `.rels` parts other than
   * ordinary hyperlinks (blocks external templates, linked images, subdocuments,
   * and external OLE/frame fetches). Default: `true`.
   */
  rejectExternalResources?: boolean;
}

/**
 * Default admission limits calibrated to allow large real-world Word documents
 * while rejecting hostile ZIP bombs, XML floods, DTD/XXE payloads, extreme page
 * geometry, and image decompression bombs before they reach x2t WASM.
 */
export const DOCX_ADMISSION_DEFAULTS: Required<
  Pick<
    DocxAdmissionLimits,
    | 'maxEntries'
    | 'maxEntryUncompressedSize'
    | 'maxTotalUncompressedSize'
    | 'maxCompressionRatio'
    | 'minCompressionRatioSize'
    | 'maxXmlEntryBytes'
    | 'maxTotalXmlBytes'
    | 'maxElements'
    | 'maxAttributesPerElement'
    | 'maxTableRows'
    | 'maxSections'
    | 'maxCommentRefs'
    | 'maxImageDimension'
    | 'maxImagePixels'
    | 'maxMediaEntryBytes'
    | 'maxNestedArchiveDepth'
  >
> = {
  maxEntries: 10_000,
  maxEntryUncompressedSize: 50 * 1024 * 1024,
  maxTotalUncompressedSize: 200 * 1024 * 1024,
  maxCompressionRatio: 200,
  minCompressionRatioSize: 2 * 1024 * 1024,
  maxXmlEntryBytes: 20 * 1024 * 1024,
  maxTotalXmlBytes: 64 * 1024 * 1024,
  maxElements: 500_000,
  maxAttributesPerElement: 1_000,
  maxTableRows: 50_000,
  maxSections: 2_000,
  maxCommentRefs: 50_000,
  maxImageDimension: 16_384,
  maxImagePixels: 64_000_000,
  maxMediaEntryBytes: 50 * 1024 * 1024,
  maxNestedArchiveDepth: 1,
};

// ECMA-376 twips bounds: 1 inch = 1440 twips; Word supports 0.1" (144) to 22" (31680).
// Allow up to 100,000 twips (~69 in) for wide banners while rejecting zero/negative/int32 extremes.
const MIN_PAGE_TWIPS = 144;
const MAX_PAGE_TWIPS = 100_000;
const MAX_ABS_MARGIN_TWIPS = 31_680;

const DTD_OR_ENTITY_RE = /<!(?:DOCTYPE|ENTITY)\b/i;
const XML_PART_RE = /\.(?:xml|rels|svg)$/i;
const NESTED_ARCHIVE_NAME_RE = /\.(?:docx|xlsx|pptx|zip)$/i;
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const hasZipMagic = (bytes: Uint8Array): boolean =>
  bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;

const hasPngSignature = (bytes: Uint8Array): boolean => {
  if (bytes.length < 24) return false;
  for (let i = 0; i < PNG_SIGNATURE.length; i++) {
    if (bytes[i] !== PNG_SIGNATURE[i]) return false;
  }
  // IHDR chunk type at bytes 12..15
  return bytes[12] === 0x49 && bytes[13] === 0x48 && bytes[14] === 0x44 && bytes[15] === 0x52;
};

interface XmlBudgetState {
  elements: number;
  tableRows: number;
  sections: number;
  commentRefs: number;
}

/**
 * Single linear pass over an XML string to enforce element count, per-element
 * attribute count, table row, section, and comment-reference budgets without
 * building a DOM tree.
 */
function scanXmlBudgets(
  xml: string,
  partName: string,
  state: XmlBudgetState,
  limits: {
    maxElements: number;
    maxAttributesPerElement: number;
    maxTableRows: number;
    maxSections: number;
    maxCommentRefs: number;
  },
): void {
  const len = xml.length;
  let i = 0;

  while (i < len) {
    const lt = xml.indexOf('<', i);
    if (lt === -1) break;

    const next = xml.charCodeAt(lt + 1);
    // Skip closing tags </...>, comments <!--...-->, CDATA <![CDATA[...]]>, and processing instructions <?...?>
    if (next === 0x2f /* / */) {
      const gt = xml.indexOf('>', lt + 2);
      i = gt === -1 ? len : gt + 1;
      continue;
    }
    if (next === 0x21 /* ! */) {
      if (xml.startsWith('<!--', lt)) {
        const end = xml.indexOf('-->', lt + 4);
        i = end === -1 ? len : end + 3;
        continue;
      }
      if (xml.startsWith('<![CDATA[', lt)) {
        const end = xml.indexOf(']]>', lt + 9);
        i = end === -1 ? len : end + 3;
        continue;
      }
      const gt = xml.indexOf('>', lt + 2);
      i = gt === -1 ? len : gt + 1;
      continue;
    }
    if (next === 0x3f /* ? */) {
      const end = xml.indexOf('?>', lt + 2);
      i = end === -1 ? len : end + 2;
      continue;
    }

    // Opening or self-closing element tag.
    state.elements += 1;
    if (state.elements > limits.maxElements) {
      throw new DocxAdmissionError(
        'element-budget',
        `DOCX XML element count exceeds limit of ${limits.maxElements} (in "${partName}")`,
      );
    }

    // Read tag name.
    let nameEnd = lt + 1;
    while (nameEnd < len) {
      const ch = xml.charCodeAt(nameEnd);
      if (ch === 0x20 || ch === 0x09 || ch === 0x0a || ch === 0x0d || ch === 0x3e /* > */ || ch === 0x2f /* / */) {
        break;
      }
      nameEnd += 1;
    }
    const tagName = xml.slice(lt + 1, nameEnd);
    if (tagName === 'w:tr') {
      state.tableRows += 1;
      if (state.tableRows > limits.maxTableRows) {
        throw new DocxAdmissionError(
          'table-row-budget',
          `DOCX table row count exceeds limit of ${limits.maxTableRows} (in "${partName}")`,
        );
      }
    } else if (tagName === 'w:sectPr') {
      state.sections += 1;
      if (state.sections > limits.maxSections) {
        throw new DocxAdmissionError(
          'section-budget',
          `DOCX section count exceeds limit of ${limits.maxSections} (in "${partName}")`,
        );
      }
    } else if (tagName === 'w:commentReference') {
      state.commentRefs += 1;
      if (state.commentRefs > limits.maxCommentRefs) {
        throw new DocxAdmissionError(
          'comment-ref-budget',
          `DOCX comment reference count exceeds limit of ${limits.maxCommentRefs} (in "${partName}")`,
        );
      }
    }

    // Scan to tag end while counting attributes (= outside quotes).
    let attrs = 0;
    let quote = 0;
    let p = nameEnd;
    while (p < len) {
      const ch = xml.charCodeAt(p);
      if (quote !== 0) {
        if (ch === quote) quote = 0;
      } else if (ch === 0x22 /* " */ || ch === 0x27 /* ' */) {
        quote = ch;
      } else if (ch === 0x3d /* = */) {
        attrs += 1;
        if (attrs > limits.maxAttributesPerElement) {
          throw new DocxAdmissionError(
            'attribute-budget',
            `DOCX element <${tagName}> attribute count exceeds limit of ${limits.maxAttributesPerElement} (in "${partName}")`,
          );
        }
      } else if (ch === 0x3e /* > */) {
        p += 1;
        break;
      }
      p += 1;
    }
    i = p;
  }
}

/** Validate `<w:pgSz>` and `<w:pgMar>` twips attributes in `word/document.xml`. */
function validatePageGeometry(xml: string, partName: string): void {
  const pgSzRe = /<w:pgSz\b([^>]*?)\/?\s*>/g;
  for (const match of xml.matchAll(pgSzRe)) {
    const attrs = match[1] ?? '';
    for (const dim of ['w', 'h'] as const) {
      const m = new RegExp(`\\bw:${dim}=["']([^"']+)["']`).exec(attrs);
      if (!m) continue;
      const val = Number(m[1]);
      if (!Number.isFinite(val) || val < MIN_PAGE_TWIPS || val > MAX_PAGE_TWIPS) {
        throw new DocxAdmissionError(
          'page-geometry',
          `DOCX has invalid page size w:${dim}="${m[1]}" in "${partName}" (expected ${MIN_PAGE_TWIPS}..${MAX_PAGE_TWIPS} twips)`,
        );
      }
    }
  }

  const pgMarRe = /<w:pgMar\b([^>]*?)\/?\s*>/g;
  for (const match of xml.matchAll(pgMarRe)) {
    const attrs = match[1] ?? '';
    for (const side of ['top', 'bottom', 'left', 'right', 'header', 'footer', 'gutter'] as const) {
      const m = new RegExp(`\\bw:${side}=["']([^"']+)["']`).exec(attrs);
      if (!m) continue;
      const val = Number(m[1]);
      if (!Number.isFinite(val) || Math.abs(val) > MAX_ABS_MARGIN_TWIPS) {
        throw new DocxAdmissionError(
          'page-geometry',
          `DOCX has invalid page margin w:${side}="${m[1]}" in "${partName}" (exceeds ±${MAX_ABS_MARGIN_TWIPS} twips)`,
        );
      }
    }
  }
}

/**
 * Reject `TargetMode="External"` relationships in `.rels` parts that would cause
 * a renderer to fetch remote or local-network resources (attached templates,
 * linked pictures, subdocuments, OLE objects, frames). Ordinary clickable
 * hyperlinks (`.../relationships/hyperlink`) are allowed.
 */
function validateExternalRelationships(xml: string, partName: string): void {
  const relRe = /<Relationship\b([^>]*?)\/?\s*>/gi;
  for (const match of xml.matchAll(relRe)) {
    const attrs = match[1] ?? '';
    if (!/\bTargetMode\s*=\s*["']External["']/i.test(attrs)) continue;
    const typeMatch = /\bType\s*=\s*["']([^"']+)["']/i.exec(attrs);
    const relType = typeMatch?.[1] ?? '';
    if (/\/relationships\/hyperlink$/i.test(relType)) continue;
    const targetMatch = /\bTarget\s*=\s*["']([^"']*)["']/i.exec(attrs);
    const target = targetMatch?.[1] ?? '';
    throw new DocxAdmissionError(
      'external-reference',
      `DOCX relationship part "${partName}" contains forbidden external resource reference (Type="${relType || 'unknown'}", Target="${target.slice(0, 120)}")`,
    );
  }
}

/**
 * Validate a DOCX package against container, XML, geometry, nested-archive, and
 * embedded-image safety limits before preprocessing or handing it to x2t WASM.
 */
export async function validateDocxAdmission(
  docxBytes: Uint8Array,
  limits: DocxAdmissionLimits = {},
  depth = 0,
): Promise<void> {
  const cfg = { ...DOCX_ADMISSION_DEFAULTS, ...limits };

  if (depth > cfg.maxNestedArchiveDepth) {
    throw new DocxAdmissionError(
      'nested-archive',
      `DOCX nested archive depth (${depth}) exceeds limit of ${cfg.maxNestedArchiveDepth}`,
    );
  }

  // Password-protected / encrypted OOXML packages are OLE Compound File Binary containers.
  if (isOleCompound(docxBytes)) {
    throw new DocxAdmissionError(
      'encrypted-container',
      'Encrypted or password-protected DOCX container is not supported',
    );
  }

  // Container-level preflight in O(n log n) without decompressing entries.
  const entries = validateZipSafety(docxBytes, {
    maxEntries: cfg.maxEntries,
    maxEntryUncompressedSize: cfg.maxEntryUncompressedSize,
    maxTotalUncompressedSize: cfg.maxTotalUncompressedSize,
    maxCompressionRatio: cfg.maxCompressionRatio,
    minCompressionRatioSize: cfg.minCompressionRatioSize,
    rejectOverlappingEntries: cfg.rejectOverlappingEntries ?? true,
    rejectPathTraversal: cfg.rejectPathTraversal ?? true,
    rejectDuplicateNames: cfg.rejectDuplicateNames ?? true,
    rejectTruncated: cfg.rejectTruncated ?? true,
  });

  const decoder = new TextDecoder('utf-8', { fatal: true });
  const budgetState: XmlBudgetState = { elements: 0, tableRows: 0, sections: 0, commentRefs: 0 };
  let totalXmlBytes = 0;

  for (const entry of entries) {
    if (entry.directory) continue;
    const lowerName = entry.name.toLowerCase();

    if (XML_PART_RE.test(lowerName)) {
      const partBytes = await readZipEntry(docxBytes, entry, { maxBytes: cfg.maxXmlEntryBytes });
      if (!partBytes) continue;

      totalXmlBytes += partBytes.length;
      if (totalXmlBytes > cfg.maxTotalXmlBytes) {
        throw new DocxAdmissionError(
          'xml-total-size',
          `DOCX total XML size (${totalXmlBytes} bytes) exceeds limit of ${cfg.maxTotalXmlBytes} bytes`,
        );
      }

      let xml: string;
      try {
        xml = decoder.decode(partBytes);
      } catch {
        throw new DocxAdmissionError('malformed-xml', `DOCX XML part "${entry.name}" contains invalid UTF-8`);
      }

      if (DTD_OR_ENTITY_RE.test(xml)) {
        throw new DocxAdmissionError(
          'dtd-forbidden',
          `DOCX XML part "${entry.name}" contains forbidden DTD or ENTITY declaration`,
        );
      }

      if ((cfg.rejectExternalResources ?? true) && lowerName.endsWith('.rels')) {
        validateExternalRelationships(xml, entry.name);
      }

      if (lowerName.startsWith('word/') && lowerName.endsWith('.xml')) {
        scanXmlBudgets(xml, entry.name, budgetState, cfg);
        if (lowerName === 'word/document.xml') {
          validatePageGeometry(xml, entry.name);
        }
      }
      continue;
    }

    if (lowerName.endsWith('.png') && lowerName.startsWith('word/media/')) {
      const imgBytes = await readZipEntry(docxBytes, entry, { maxBytes: cfg.maxMediaEntryBytes });
      if (imgBytes && hasPngSignature(imgBytes)) {
        const view = new DataView(imgBytes.buffer, imgBytes.byteOffset, imgBytes.byteLength);
        const width = view.getUint32(16, false);
        const height = view.getUint32(20, false);
        if (
          width === 0 ||
          height === 0 ||
          width > cfg.maxImageDimension ||
          height > cfg.maxImageDimension ||
          width * height > cfg.maxImagePixels
        ) {
          throw new DocxAdmissionError(
            'image-dimensions',
            `DOCX embedded PNG "${entry.name}" dimensions (${width}x${height}) exceed safety limits`,
          );
        }
      }
      continue;
    }

    if (NESTED_ARCHIVE_NAME_RE.test(lowerName) || lowerName.includes('afchunk')) {
      const nestedBytes = await readZipEntry(docxBytes, entry, { maxBytes: cfg.maxMediaEntryBytes });
      if (nestedBytes && hasZipMagic(nestedBytes)) {
        await validateDocxAdmission(nestedBytes, limits, depth + 1);
      }
    }
  }
}
