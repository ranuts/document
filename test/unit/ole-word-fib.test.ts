import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { canonicalizeOleStreamNames, repairLegacyWordFib } from '@ranuts/converter';

/**
 * Minimal OLE / CFB builder (512-byte sectors). Mirrors ole-canonicalize.test.ts
 * so WordDocument stream bytes can carry a synthetic FIB.
 */

const SECTOR = 512;
const FREESECT = 0xffffffff;
const ENDOFCHAIN = 0xfffffffe;
const FATSECT = 0xfffffffd;

const dirEntry = (
  name: string,
  type: 1 | 2 | 5,
  opts: { child?: number; right?: number; start?: number; size?: number } = {},
): Uint8Array => {
  const entry = new Uint8Array(128);
  const view = new DataView(entry.buffer);
  for (let i = 0; i < name.length; i++) view.setUint16(i * 2, name.charCodeAt(i), true);
  view.setUint16(64, name.length * 2 + 2, true);
  entry[66] = type;
  entry[67] = 1;
  view.setUint32(68, FREESECT, true);
  view.setUint32(72, opts.right ?? FREESECT, true);
  view.setUint32(76, opts.child ?? FREESECT, true);
  view.setUint32(116, opts.start ?? ENDOFCHAIN, true);
  view.setUint32(120, opts.size ?? 0, true);
  return entry;
};

function buildWordOle(fib: { wIdent: number; nFib: number }, miniCutoff = 512): Uint8Array {
  const out = new Uint8Array(SECTOR * 5);
  const view = new DataView(out.buffer);

  out.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], 0);
  view.setUint16(0x18, 0x003e, true);
  view.setUint16(0x1a, 0x0003, true);
  view.setUint16(0x1c, 0xfffe, true);
  view.setUint16(0x1e, 9, true);
  view.setUint16(0x20, 6, true);
  view.setUint32(0x2c, 1, true);
  view.setUint32(0x30, 1, true);
  view.setUint32(0x38, miniCutoff, true);
  view.setUint32(0x3c, ENDOFCHAIN, true);
  view.setUint32(0x44, ENDOFCHAIN, true);
  view.setUint32(0x4c, 0, true);
  for (let i = 1; i < 109; i++) view.setUint32(0x4c + i * 4, FREESECT, true);

  const fat = SECTOR;
  const chain = [FATSECT, ENDOFCHAIN, ENDOFCHAIN, ENDOFCHAIN];
  for (let i = 0; i < SECTOR / 4; i++) view.setUint32(fat + i * 4, chain[i] ?? FREESECT, true);

  const dir = SECTOR * 2;
  out.set(dirEntry('Root Entry', 5, { child: 1 }), dir);
  out.set(dirEntry('WordDocument', 2, { right: 2, start: 2, size: SECTOR }), dir + 128);
  out.set(dirEntry('1Table', 2, { start: 3, size: SECTOR }), dir + 256);
  out.fill(0, dir + 384, dir + 512);

  // FIB at the start of the WordDocument stream (sector 2).
  const stream = SECTOR * 3;
  view.setUint16(stream, fib.wIdent, true);
  view.setUint16(stream + 2, fib.nFib, true);
  out.fill(0x11, stream + 4, SECTOR * 4);
  out.fill(0x22, SECTOR * 4, SECTOR * 5);
  return out;
}

const readFib = (bytes: Uint8Array): { wIdent: number; nFib: number } => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const stream = SECTOR * 3;
  return {
    wIdent: view.getUint16(stream, true),
    nFib: view.getUint16(stream + 2, true),
  };
};

describe('ole-word-fib', () => {
  it('rewrites nonstandard Word95 wIdent to 0xA5DC', () => {
    const input = buildWordOle({ wIdent: 0xa699, nFib: 104 });
    const out = repairLegacyWordFib(input);
    expect(out).not.toBe(input);
    expect(readFib(out)).toEqual({ wIdent: 0xa5dc, nFib: 104 });
    // Rest of the WordDocument stream stays put.
    expect(out.subarray(SECTOR * 3 + 4, SECTOR * 4)).toEqual(input.subarray(SECTOR * 3 + 4, SECTOR * 4));
  });

  it('returns the same reference when wIdent is already 0xA5DC', () => {
    const input = buildWordOle({ wIdent: 0xa5dc, nFib: 104 });
    expect(repairLegacyWordFib(input)).toBe(input);
  });

  it('leaves non-legacy nFib untouched even with a weird wIdent', () => {
    const input = buildWordOle({ wIdent: 0xa699, nFib: 193 });
    expect(repairLegacyWordFib(input)).toBe(input);
  });

  it('leaves non-OLE input untouched', () => {
    const zipish = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x00, 0x00]);
    expect(repairLegacyWordFib(zipish)).toBe(zipish);
  });

  it('still finds the stream after OLE name canonicalization', () => {
    // Build with lowercase name, canonicalize, then repair.
    const raw = buildWordOle({ wIdent: 0xa699, nFib: 101 });
    // Overwrite directory name to lowercase (same length).
    const view = new DataView(raw.buffer);
    const entryOffset = SECTOR * 2 + 128;
    const lower = 'worddocument';
    for (let i = 0; i < lower.length; i++) view.setUint16(entryOffset + i * 2, lower.charCodeAt(i), true);
    const canonical = canonicalizeOleStreamNames(raw);
    const repaired = repairLegacyWordFib(canonical);
    expect(readFib(repaired).wIdent).toBe(0xa5dc);
    expect(readFib(repaired).nFib).toBe(101);
  });

  it('does not treat a mini-stream WordDocument startSector as a regular FAT sector', () => {
    // size (512) < miniCutoff (4096) with no mini-FAT must bail out safely instead
    // of indexing startSector into regular FAT sectors.
    const input = buildWordOle({ wIdent: 0xa699, nFib: 104 }, 4096);
    expect(repairLegacyWordFib(input)).toBe(input);
  });

  const poiDoc = '/tmp/poi-samples/Bug51944.doc';
  it.skipIf(!existsSync(poiDoc))('repairs the POI Bug51944.doc fixture when present', () => {
    const raw = new Uint8Array(readFileSync(poiDoc));
    const out = repairLegacyWordFib(canonicalizeOleStreamNames(raw));
    expect(out).not.toBe(raw);
  });
});
