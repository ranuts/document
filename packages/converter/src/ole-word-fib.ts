/**
 * Repair legacy Word 6/95 FIB identity bytes before x2t sees the compound file.
 *
 * MS-DOC FibBase.wIdent must be 0xA5DC. A few East-Asian Word 95 fixtures
 * (POI Bug51944.doc) store 0xA699 instead while nFib is still in the 101–104
 * range; x2t then rejects the open with -82. Rewriting only the identity keeps
 * the rest of the stream intact.
 */

import { listDirectoryEntries, openCfb, readCfbStream, readU16 } from './ole-cfb';

/** Documented Word FIB magic (FibBase.wIdent). */
const WORD_FIB_IDENT = 0xa5dc;

/** Word 6 / 95 nFib range (inclusive). */
const LEGACY_NFIB_MIN = 101;
const LEGACY_NFIB_MAX = 104;

/**
 * If `input` is a Word 6/95 OLE compound whose FibBase.wIdent is nonstandard,
 * return a copy with wIdent rewritten to 0xA5DC. Otherwise return `input`
 * unchanged (same reference).
 */
export function repairLegacyWordFib(input: Uint8Array): Uint8Array {
  const layout = openCfb(input);
  if (!layout) return input;

  const entry = listDirectoryEntries(layout).find((e) => e.objectType === 2 && e.name.toLowerCase() === 'worddocument');
  if (!entry || entry.size < 4) return input;

  // Read via readCfbStream so both regular FAT streams and Mini Streams
  // (size < miniCutoff) resolve to the exact file byte offsets without ever
  // indexing a mini-sector number into the regular FAT.
  const stream = readCfbStream(layout, entry.startSector, entry.size);
  if (!stream) return input;

  const streamView = new DataView(stream.bytes.buffer, stream.bytes.byteOffset, stream.bytes.byteLength);
  const wIdent = readU16(streamView, 0);
  const nFib = readU16(streamView, 2);
  if (nFib < LEGACY_NFIB_MIN || nFib > LEGACY_NFIB_MAX) return input;
  if (wIdent === WORD_FIB_IDENT) return input;

  const off0 = stream.mapOffset(0);
  const off1 = stream.mapOffset(1);
  if (off0 < 0 || off1 < 0 || off0 >= input.byteLength || off1 >= input.byteLength) return input;

  const output = input.slice();
  output[off0] = WORD_FIB_IDENT & 0xff;
  output[off1] = (WORD_FIB_IDENT >>> 8) & 0xff;
  return output;
}
