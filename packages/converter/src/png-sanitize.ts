/**
 * Strip *broken* PNG ancillary chunks that make Chromium spam
 * `libpng warning: extreme cHRM…` / `zero area` while decoding.
 *
 * Valid cHRM / iCCP colour profiles are left alone so a normal open-edit-save
 * of a calibrated image does not silently lose colour management. Only
 * chunks that fail structural / geometric checks are dropped; the raster
 * (IHDR/IDAT) is never touched.
 */

const PNG_SIG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const u32 = (b: Uint8Array, i: number) => ((b[i]! << 24) | (b[i + 1]! << 16) | (b[i + 2]! << 8) | b[i + 3]!) >>> 0;

const isPngAt = (bytes: Uint8Array, offset: number): boolean => {
  if (offset + 8 > bytes.length) return false;
  for (let i = 0; i < 8; i++) if (bytes[offset + i] !== PNG_SIG[i]) return false;
  return true;
};

/**
 * cHRM is eight 1/100000 fixed-point CIE xy values. libpng warns on an
 * extreme / zero-area chromaticity triangle — drop those, keep sane ones
 * (e.g. sRGB).
 */
export function isBrokenChrmChunk(data: Uint8Array): boolean {
  if (data.length !== 32) return true;
  const vals: number[] = [];
  for (let i = 0; i < 8; i++) vals.push(u32(data, i * 4) / 100_000);
  // CIE xy for display primaries / white should sit in a loose unit square.
  for (const v of vals) {
    if (!(v > 0) || v > 1.1) return true;
  }
  const [, , rx, ry, gx, gy, bx, by] = vals as [number, number, number, number, number, number, number, number];
  // Twice the signed area of the RGB chromaticity triangle.
  const area2 = (gx - rx) * (by - ry) - (bx - rx) * (gy - ry);
  if (Math.abs(area2) < 1e-8) return true;
  return false;
}

/**
 * iCCP: `keyword\0` + compression method + zlib profile. Drop empty /
 * truncated / non-zlib payloads; keep profiles that at least look like a
 * compressed ICC blob (we do not inflate here — that belongs to libpng).
 */
export function isBrokenIccpChunk(data: Uint8Array): boolean {
  if (data.length < 4) return true;
  let nul = -1;
  for (let i = 0; i < Math.min(data.length, 80); i++) {
    if (data[i] === 0) {
      nul = i;
      break;
    }
  }
  // PNG requires a non-empty Latin-1 keyword then a NUL.
  if (nul < 1) return true;
  if (nul + 2 >= data.length) return true;
  const method = data[nul + 1]!;
  if (method !== 0) return true; // only deflate is defined
  const compressed = data.length - (nul + 2);
  // ICC header alone is 128 bytes; a zlib wrapper is at least a few bytes.
  // Anything under ~32 compressed bytes cannot hold a real profile and is
  // what the POI fixtures use to trip libpng.
  if (compressed < 32) return true;
  // zlib header: CMF must be deflate (CM=8) and CMF*256+FLG ≡ 0 (mod 31).
  const cmf = data[nul + 2]!;
  const flg = data[nul + 3]!;
  if ((cmf & 0x0f) !== 8) return true;
  if (((cmf << 8) + flg) % 31 !== 0) return true;
  return false;
}

const CHRM_TYPE = 0x6348524d; // 'cHRM'
const ICCP_TYPE = 0x69434350; // 'iCCP'
const IEND_TYPE = 0x49454e44; // 'IEND'

const shouldDrop = (typeCode: number, data: Uint8Array): boolean => {
  if (typeCode === CHRM_TYPE) return isBrokenChrmChunk(data);
  if (typeCode === ICCP_TYPE) return isBrokenIccpChunk(data);
  return false;
};

/**
 * Rewrite one PNG buffer; returns null when nothing was dropped.
 * Fast path: scans chunk headers without allocating any buffer when all chunks
 * are valid.
 */
export function sanitizePngChunks(png: Uint8Array): Uint8Array | null {
  if (!isPngAt(png, 0)) return null;

  // Pass 1 (zero allocations): determine whether any chunk must be dropped and
  // compute the exact output size.
  let i = 8;
  let dropped = false;
  let keptBytes = 0;
  while (i + 12 <= png.length) {
    const length = u32(png, i);
    const typeCode = u32(png, i + 4);
    const total = 12 + length;
    if (i + total > png.length) break;
    if (shouldDrop(typeCode, png.subarray(i + 8, i + 8 + length))) {
      dropped = true;
    } else {
      keptBytes += total;
    }
    i += total;
    if (typeCode === IEND_TYPE) break;
  }
  if (!dropped) return null;

  // Pass 2: copy kept chunks directly into a single exact-sized Uint8Array.
  const out = new Uint8Array(8 + keptBytes);
  out.set(PNG_SIG, 0);
  let pos = 8;
  i = 8;
  while (i + 12 <= png.length) {
    const length = u32(png, i);
    const typeCode = u32(png, i + 4);
    const total = 12 + length;
    if (i + total > png.length) break;
    if (!shouldDrop(typeCode, png.subarray(i + 8, i + 8 + length))) {
      out.set(png.subarray(i, i + total), pos);
      pos += total;
    }
    i += total;
    if (typeCode === IEND_TYPE) break;
  }
  return out;
}

/**
 * Scan an arbitrary binary blob for embedded PNG signatures and strip bad
 * chunks in place (length may shrink; trailing slack is left as zeros so OLE
 * stream sizes stay valid when the caller keeps the outer size).
 */
export function sanitizeEmbeddedPngs(input: Uint8Array): Uint8Array {
  let bytes: Uint8Array | null = null;
  let offset = 0;
  while (offset + 8 < input.length) {
    if (!isPngAt(input, offset)) {
      offset += 1;
      continue;
    }
    let i = offset + 8;
    let end = -1;
    while (i + 12 <= input.length) {
      const length = u32(input, i);
      const typeCode = u32(input, i + 4);
      const total = 12 + length;
      if (i + total > input.length) break;
      i += total;
      if (typeCode === IEND_TYPE) {
        end = i;
        break;
      }
    }
    if (end < 0) {
      offset += 1;
      continue;
    }
    const slice = input.subarray(offset, end);
    const cleaned = sanitizePngChunks(slice);
    if (cleaned && cleaned.length <= slice.length) {
      if (!bytes) bytes = input.slice();
      bytes.set(cleaned, offset);
      bytes.fill(0, offset + cleaned.length, end);
    }
    offset = end;
  }
  return bytes ?? input;
}
