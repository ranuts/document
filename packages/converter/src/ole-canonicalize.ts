/**
 * Rewrite OLE2 / CFB directory entry names to the canonical Office spellings
 * x2t looks up by exact match (WordDocument, 1Table, …). Some corpus fixtures
 * (POI 47950_lower / 47950_upper) store those streams under the wrong case,
 * which surfaces as open conversion failure -82.
 *
 * Only the directory names are touched; stream bytes are left alone. Non-OLE
 * input and well-formed files with already-canonical names return the same
 * Uint8Array reference.
 */

import { isOleCompound, listDirectoryEntries, openCfb, writeEntryName } from './ole-cfb';

export { isOleCompound };

/**
 * Stream / storage names Office compound files use. Matched case-insensitively
 * and rewritten to this exact spelling. Control-char prefixes (\x01 / \x05)
 * are part of the real names on disk.
 */
const CANONICAL_NAMES = [
  'WordDocument',
  '1Table',
  '0Table',
  'PowerPoint Document',
  'Current User',
  'Workbook',
  'Book',
  'Data',
  'Root Entry',
  'EncryptionInfo',
  'EncryptedPackage',
  'ObjectPool',
  '\x05SummaryInformation',
  '\x05DocumentSummaryInformation',
  '\x01CompObj',
  '\x01Ole',
  '\x01Ole10Native',
  'Pictures',
] as const;

const CANONICAL_BY_LOWER = new Map<string, string>(CANONICAL_NAMES.map((name) => [name.toLowerCase(), name]));

/**
 * If `input` is an OLE compound file whose directory uses non-canonical
 * spellings of known Office streams, return a copy with those names fixed.
 * Otherwise return `input` unchanged (same reference).
 */
export function canonicalizeOleStreamNames(input: Uint8Array): Uint8Array {
  const layout = openCfb(input);
  if (!layout) return input;

  const rewrites: Array<{ absoluteOffset: number; canonical: string }> = [];
  for (const entry of listDirectoryEntries(layout)) {
    const canonical = CANONICAL_BY_LOWER.get(entry.name.toLowerCase());
    if (!canonical || canonical === entry.name) continue;
    // Only rewrite when lengths match (pure case fold); never resize entries.
    if (canonical.length !== entry.name.length) continue;
    rewrites.push({ absoluteOffset: entry.entryOffset, canonical });
  }

  if (rewrites.length === 0) return input;

  const output = input.slice();
  const outView = new DataView(output.buffer);
  for (const { absoluteOffset, canonical } of rewrites) {
    writeEntryName(outView, absoluteOffset, canonical);
  }
  return output;
}
