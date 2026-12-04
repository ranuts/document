import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { isBrokenChrmChunk, isBrokenIccpChunk, sanitizeEmbeddedPngs, sanitizePngChunks } from '@ranuts/converter';

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const crcTable = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c >>> 0;
  }
  return table;
})();

const crc32 = (data: Uint8Array): number => {
  let c = 0xffffffff;
  for (const byte of data) c = crcTable[(c ^ byte) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

const u32be = (n: number): number[] => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];

/** Minimal PNG: IHDR + optional ancillary chunks + empty IDAT + IEND. */
function buildPng(chunks: Array<{ type: string; data: number[] }>): Uint8Array {
  const parts: number[] = [...PNG_SIG];
  const pushChunk = (type: string, data: number[]) => {
    parts.push(...u32be(data.length));
    const typeBytes = [type.charCodeAt(0), type.charCodeAt(1), type.charCodeAt(2), type.charCodeAt(3)];
    parts.push(...typeBytes, ...data);
    const crcInput = Uint8Array.from([...typeBytes, ...data]);
    parts.push(...u32be(crc32(crcInput)));
  };
  pushChunk('IHDR', [...u32be(1), ...u32be(1), 8, 2, 0, 0, 0]);
  for (const chunk of chunks) pushChunk(chunk.type, chunk.data);
  pushChunk('IDAT', []);
  pushChunk('IEND', []);
  return Uint8Array.from(parts);
}

/** sRGB-ish cHRM (libpng's default / common display primaries), 1/100000 fixed. */
const SRGB_CHRM = [
  ...u32be(31270),
  ...u32be(32900),
  ...u32be(64000),
  ...u32be(33000),
  ...u32be(30000),
  ...u32be(60000),
  ...u32be(15000),
  ...u32be(6000),
];

const chunkTypes = (png: Uint8Array): string[] => {
  const types: string[] = [];
  let i = 8;
  while (i + 12 <= png.length) {
    const length = ((png[i]! << 24) | (png[i + 1]! << 16) | (png[i + 2]! << 8) | png[i + 3]!) >>> 0;
    const type = String.fromCharCode(png[i + 4]!, png[i + 5]!, png[i + 6]!, png[i + 7]!);
    types.push(type);
    i += 12 + length;
    if (type === 'IEND') break;
  }
  return types;
};

describe('png-sanitize', () => {
  it('flags all-zero / degenerate cHRM as broken and keeps sRGB-like cHRM', () => {
    expect(isBrokenChrmChunk(new Uint8Array(32))).toBe(true);
    expect(isBrokenChrmChunk(Uint8Array.from(SRGB_CHRM))).toBe(false);
  });

  it('flags tiny / non-zlib iCCP as broken', () => {
    expect(isBrokenIccpChunk(Uint8Array.from([0x41, 0x00, 0x00, 0x00, 0x00]))).toBe(true);
    // keyword + NUL + method 0 + plausible zlib CMF/FLG + padding
    const ok = Uint8Array.from([
      0x49,
      0x43,
      0x43,
      0x00, // "ICC\0"
      0x00, // deflate
      0x78,
      0x9c, // zlib header (CMF/FLG, 0x789c % 31 === 0)
      ...Array.from({ length: 40 }, () => 1),
    ]);
    expect(isBrokenIccpChunk(ok)).toBe(false);
  });

  it('drops broken cHRM/iCCP but keeps a valid cHRM', () => {
    const dirty = buildPng([
      { type: 'cHRM', data: Array.from({ length: 32 }, () => 0) },
      { type: 'iCCP', data: [0x41, 0x00, 0x00, 0x00, 0x00] },
      { type: 'tEXt', data: [0x41, 0x00, 0x42] },
    ]);
    const cleaned = sanitizePngChunks(dirty);
    expect(cleaned).not.toBeNull();
    expect(chunkTypes(cleaned!)).toEqual(['IHDR', 'tEXt', 'IDAT', 'IEND']);

    const calibrated = buildPng([
      { type: 'cHRM', data: SRGB_CHRM },
      { type: 'tEXt', data: [0x41, 0x00, 0x42] },
    ]);
    expect(sanitizePngChunks(calibrated)).toBeNull();
    expect(chunkTypes(calibrated)).toEqual(expect.arrayContaining(['cHRM', 'tEXt']));
  });

  it('returns null when the PNG has no droppable chunks', () => {
    const clean = buildPng([{ type: 'tEXt', data: [0x41, 0x00, 0x42] }]);
    expect(sanitizePngChunks(clean)).toBeNull();
  });

  it('returns null for non-PNG input', () => {
    expect(sanitizePngChunks(new Uint8Array([0, 1, 2, 3]))).toBeNull();
  });

  it('rewrites embedded PNGs inside a larger blob and zero-pads the slack', () => {
    const dirty = buildPng([
      { type: 'cHRM', data: Array.from({ length: 32 }, () => 0) },
      { type: 'tEXt', data: [0x58, 0x00, 0x59] },
    ]);
    const prefix = new Uint8Array([0xaa, 0xbb, 0xcc]);
    const suffix = new Uint8Array([0x11, 0x22]);
    const blob = new Uint8Array(prefix.length + dirty.length + suffix.length);
    blob.set(prefix, 0);
    blob.set(dirty, prefix.length);
    blob.set(suffix, prefix.length + dirty.length);

    const out = sanitizeEmbeddedPngs(blob);
    expect(out).not.toBe(blob);
    expect(out.length).toBe(blob.length);
    expect(out.subarray(0, 3)).toEqual(prefix);
    expect(out.subarray(out.length - 2)).toEqual(suffix);

    const pngStart = prefix.length;
    const cleanedSlice = sanitizePngChunks(dirty)!;
    expect(out.subarray(pngStart, pngStart + cleanedSlice.length)).toEqual(cleanedSlice);
    expect(out.subarray(pngStart + cleanedSlice.length, pngStart + dirty.length).every((b) => b === 0)).toBe(true);
  });

  it('returns the same reference when no embedded PNG needs cleaning', () => {
    const clean = buildPng([{ type: 'cHRM', data: SRGB_CHRM }]);
    const blob = new Uint8Array(10 + clean.length);
    blob.set(clean, 5);
    expect(sanitizeEmbeddedPngs(blob)).toBe(blob);
  });

  const poiPpt = '/tmp/poi-samples/slideshow/56260.ppt';
  it.skipIf(!existsSync(poiPpt))('sanitizes broken PNGs inside the POI 56260.ppt fixture when present', () => {
    const raw = new Uint8Array(readFileSync(poiPpt));
    const out = sanitizeEmbeddedPngs(raw);
    expect(out).not.toBe(raw);
    expect(out.length).toBe(raw.length);
  });
});
