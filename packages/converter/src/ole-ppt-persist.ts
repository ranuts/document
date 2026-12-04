/**
 * Repair absurd SlidePersistAtom persistIdRef values before x2t / Impress see
 * the compound file.
 *
 * POI 2100a8…ppt stores the master SlidePersistAtom as 0x00020000 instead of
 * the PersistDirectory id 2. LibreOffice refuses the file and our x2t open
 * returns -82. When a leaf persistIdRef is missing from the directory and
 * exactly one well-known rewrite (high-half / byte-swap / low-16) lands on a
 * real id, rewrite that uint32 in place and leave every other byte alone.
 */

import { listCfbEntries, openCfb, readCfbStream } from 'ranuts/utils';

const readU16 = (view: DataView, offset: number): number => view.getUint16(offset, true);
const readU32 = (view: DataView, offset: number): number => view.getUint32(offset, true);

/** MS-PPT PersistDirectoryAtom. */
const RT_PERSIST_DIRECTORY_ATOM = 0x1772;
/** MS-PPT SlidePersistAtom (first body dword = persistIdRef). */
const RT_SLIDE_PERSIST_ATOM = 0x03f3;
/** Guard against malformed deeply nested container chains blowing the call stack. */
const MAX_PPT_CONTAINER_DEPTH = 64;

/** Collect every persist id advertised by PersistDirectoryAtom records. */
function collectPersistIds(stream: Uint8Array): Set<number> {
  const ids = new Set<number>();
  const view = new DataView(stream.buffer, stream.byteOffset, stream.byteLength);

  const walk = (start: number, end: number, depth: number): void => {
    if (depth > MAX_PPT_CONTAINER_DEPTH) return;
    let offset = start;
    while (offset + 8 <= end) {
      const verInst = readU16(view, offset);
      const type = readU16(view, offset + 2);
      const len = readU32(view, offset + 4);
      const body = offset + 8;
      if (len > end - body) break;
      const recEnd = body + len;

      if (type === RT_PERSIST_DIRECTORY_ATOM) {
        let p = body;
        while (p + 4 <= recEnd) {
          const entry = readU32(view, p);
          const persistId = entry & 0xfffff;
          const cPersist = entry >>> 20;
          p += 4;
          for (let i = 0; i < cPersist; i++) {
            if (p + 4 > recEnd) break;
            ids.add(persistId + i);
            p += 4;
          }
        }
      }

      if ((verInst & 0xf) === 0xf) walk(body, recEnd, depth + 1);
      offset = recEnd;
    }
  };

  walk(0, stream.byteLength, 0);
  return ids;
}

type Patch = { streamOffset: number; value: number };

/**
 * Candidate rewrites for an absurd persistIdRef. Only applied when exactly one
 * lands in the PersistDirectory set.
 */
function candidateIds(raw: number): number[] {
  const out: number[] = [];
  // High half used as the id (POI 2100a8…: 0x00020000 → 2).
  if ((raw & 0xffff) === 0 && raw >>> 16 !== 0) out.push(raw >>> 16);
  // Full little-endian byte swap of the dword.
  const swapped = ((raw & 0xff) << 24) | ((raw & 0xff00) << 8) | ((raw >>> 8) & 0xff00) | ((raw >>> 24) & 0xff);
  if (swapped !== raw) out.push(swapped >>> 0);
  // Low 16 bits alone.
  const low = raw & 0xffff;
  if (low !== 0 && low !== raw) out.push(low);
  return out;
}

function findSlidePersistPatches(stream: Uint8Array, valid: Set<number>): Patch[] {
  const patches: Patch[] = [];
  const view = new DataView(stream.buffer, stream.byteOffset, stream.byteLength);

  const walk = (start: number, end: number, depth: number): void => {
    if (depth > MAX_PPT_CONTAINER_DEPTH) return;
    let offset = start;
    while (offset + 8 <= end) {
      const verInst = readU16(view, offset);
      const type = readU16(view, offset + 2);
      const len = readU32(view, offset + 4);
      const body = offset + 8;
      if (len > end - body) break;
      const recEnd = body + len;

      if (type === RT_SLIDE_PERSIST_ATOM && len >= 4) {
        const raw = readU32(view, body);
        if (!valid.has(raw)) {
          const hits = candidateIds(raw).filter((id) => valid.has(id));
          const unique: number[] = [];
          for (const id of hits) if (!unique.includes(id)) unique.push(id);
          if (unique.length === 1) {
            patches.push({ streamOffset: body, value: unique[0]! });
          }
        }
      }

      if ((verInst & 0xf) === 0xf) walk(body, recEnd, depth + 1);
      offset = recEnd;
    }
  };

  walk(0, stream.byteLength, 0);
  return patches;
}

/**
 * If `input` is a PPT OLE compound whose SlidePersistAtom persistIdRef values
 * do not match PersistDirectory, rewrite the absurd ones when a unique
 * candidate matches. Otherwise return `input` unchanged (same reference).
 */
export function repairPptSlidePersistIds(input: Uint8Array): Uint8Array {
  const layout = openCfb(input);
  if (!layout) return input;

  const entry = listCfbEntries(layout).find(
    (e) => e.objectType === 2 && e.name.toLowerCase() === 'powerpoint document',
  );
  if (!entry || entry.size < 8) return input;

  const mapped = readCfbStream(layout, entry.startSector, entry.size);
  if (!mapped) return input;

  const valid = collectPersistIds(mapped.bytes);
  if (valid.size === 0) return input;

  const patches = findSlidePersistPatches(mapped.bytes, valid);
  if (patches.length === 0) return input;

  // Validate all 4 byte offsets per patch before copying the buffer.
  const byteWrites: Array<{ fileOffset: number; byte: number }> = [];
  for (const { streamOffset, value } of patches) {
    for (let i = 0; i < 4; i++) {
      const fileOffset = mapped.mapOffset(streamOffset + i);
      if (fileOffset < 0 || fileOffset >= input.byteLength) return input;
      byteWrites.push({ fileOffset, byte: (value >>> (i * 8)) & 0xff });
    }
  }

  const output = input.slice();
  for (const { fileOffset, byte } of byteWrites) {
    output[fileOffset] = byte;
  }
  return output;
}
