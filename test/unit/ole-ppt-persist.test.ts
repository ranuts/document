import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { canonicalizeOleStreamNames, repairPptSlidePersistIds } from '@ranuts/converter';

const POI_PPT = '/tmp/poi-samples/slideshow/2100a8d44da546f97ab7795c500a58bed6cb655d.ppt';
const POI_PNG_PPT = '/tmp/poi-samples/slideshow/ppt_with_png.ppt';

const FREESECT = 0xffffffff;
const ENDOFCHAIN = 0xfffffffe;
const DIFSECT = 0xfffffffc;
const DIR_ENTRY_SIZE = 128;
const RT_SLIDE_PERSIST_ATOM = 0x03f3;

/** Read the first SlidePersistAtom persistIdRef from a PPT OLE compound. */
function firstSlidePersistId(input: Uint8Array): number | null {
  if (input.length < 512) return null;
  const view = new DataView(input.buffer, input.byteOffset, input.byteLength);
  const readU16 = (o: number) => view.getUint16(o, true);
  const readU32 = (o: number) => view.getUint32(o, true);
  const sectorShift = readU16(0x1e);
  const sectorSize = 1 << sectorShift;
  const headerSize = sectorSize >= 4096 ? sectorSize : 512;
  const miniCutoff = readU32(0x38);

  const fatSectorCount = readU32(0x2c);
  const fatSectors: number[] = [];
  for (let i = 0; i < 109 && fatSectors.length < fatSectorCount; i++) {
    const id = readU32(0x4c + i * 4);
    if (id === FREESECT) break;
    fatSectors.push(id);
  }
  const entriesPerFat = sectorSize / 4;
  const fat = new Uint32Array(fatSectors.length * entriesPerFat);
  for (let i = 0; i < fatSectors.length; i++) {
    const offset = headerSize + fatSectors[i]! * sectorSize;
    for (let j = 0; j < entriesPerFat; j++) fat[i * entriesPerFat + j] = readU32(offset + j * 4);
  }

  const follow = (start: number): number[] | null => {
    const chain: number[] = [];
    const seen = new Set<number>();
    let sector = start;
    while (sector !== ENDOFCHAIN) {
      if (sector >= fat.length || sector === FREESECT || sector === DIFSECT) return null;
      if (seen.has(sector)) return null;
      seen.add(sector);
      chain.push(sector);
      if (chain.length > 256) return null;
      sector = fat[sector]!;
    }
    return chain;
  };

  const dirSectors = follow(readU32(0x30));
  if (!dirSectors) return null;
  let startSector = -1;
  let size = 0;
  for (const sector of dirSectors) {
    const sectorOffset = headerSize + sector * sectorSize;
    for (let e = 0; e < sectorSize / DIR_ENTRY_SIZE; e++) {
      const entryOffset = sectorOffset + e * DIR_ENTRY_SIZE;
      if (input[entryOffset + 66] !== 2) continue;
      const nameByteLen = readU16(entryOffset + 64);
      if (nameByteLen < 2 || nameByteLen > 64) continue;
      let name = '';
      for (let i = 0; i < (nameByteLen - 2) / 2; i++) {
        name += String.fromCharCode(readU16(entryOffset + i * 2));
      }
      if (name.toLowerCase() !== 'powerpoint document') continue;
      startSector = readU32(entryOffset + 116);
      size = readU32(entryOffset + 120);
    }
  }
  if (startSector < 0 || size < 8 || size < miniCutoff) return null;

  const chain = follow(startSector);
  if (!chain) return null;
  const stream = new Uint8Array(size);
  let written = 0;
  for (const sec of chain) {
    if (written >= size) break;
    const take = Math.min(sectorSize, size - written);
    stream.set(input.subarray(headerSize + sec * sectorSize, headerSize + sec * sectorSize + take), written);
    written += take;
  }

  const sview = new DataView(stream.buffer, stream.byteOffset, stream.byteLength);
  const walk = (start: number, end: number): number | null => {
    let offset = start;
    while (offset + 8 <= end) {
      const verInst = sview.getUint16(offset, true);
      const type = sview.getUint16(offset + 2, true);
      const len = sview.getUint32(offset + 4, true);
      const body = offset + 8;
      const recEnd = body + len;
      if (recEnd > end) break;
      if (type === RT_SLIDE_PERSIST_ATOM && len >= 4) {
        return sview.getUint32(body, true);
      }
      if ((verInst & 0xf) === 0xf) {
        const nested = walk(body, recEnd);
        if (nested !== null) return nested;
      }
      offset = recEnd;
    }
    return null;
  };
  return walk(0, stream.byteLength);
}

const SECTOR = 512;
const FATSECT = 0xfffffffd;
const RT_PERSIST_DIRECTORY_ATOM = 0x1772;

function pptRecord(verInst: number, type: number, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(8 + body.length);
  const view = new DataView(out.buffer);
  view.setUint16(0, verInst, true);
  view.setUint16(2, type, true);
  view.setUint32(4, body.length, true);
  out.set(body, 8);
  return out;
}

function buildSyntheticPptOle(persistIds: number[], slidePersistRef: number, claimedSize?: number): Uint8Array {
  const dirBody = new Uint8Array(4 + persistIds.length * 4);
  const dirView = new DataView(dirBody.buffer);
  dirView.setUint32(0, ((persistIds.length << 20) | (persistIds[0] ?? 1)) >>> 0, true);
  for (let i = 0; i < persistIds.length; i++) dirView.setUint32(4 + i * 4, 0, true);

  const slideBody = new Uint8Array(20);
  new DataView(slideBody.buffer).setUint32(0, slidePersistRef >>> 0, true);

  const rec1 = pptRecord(0x0000, RT_PERSIST_DIRECTORY_ATOM, dirBody);
  const rec2 = pptRecord(0x0000, RT_SLIDE_PERSIST_ATOM, slideBody);
  const streamBytes = new Uint8Array(rec1.length + rec2.length);
  streamBytes.set(rec1, 0);
  streamBytes.set(rec2, rec1.length);

  const streamSectors = Math.max(1, Math.ceil(streamBytes.length / SECTOR));
  const out = new Uint8Array(SECTOR * (3 + streamSectors));
  const view = new DataView(out.buffer);
  out.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], 0);
  view.setUint16(0x18, 0x003e, true);
  view.setUint16(0x1a, 0x0003, true);
  view.setUint16(0x1c, 0xfffe, true);
  view.setUint16(0x1e, 9, true);
  view.setUint16(0x20, 6, true);
  view.setUint32(0x2c, 1, true);
  view.setUint32(0x30, 1, true);
  view.setUint32(0x38, 0, true); // regular FAT stream
  view.setUint32(0x3c, ENDOFCHAIN, true);
  view.setUint32(0x44, ENDOFCHAIN, true);
  view.setUint32(0x4c, 0, true);
  for (let i = 1; i < 109; i++) view.setUint32(0x4c + i * 4, FREESECT, true);

  const fat = SECTOR;
  const chain: number[] = [FATSECT, ENDOFCHAIN];
  for (let s = 0; s < streamSectors; s++) {
    chain.push(s + 1 < streamSectors ? 2 + s + 1 : ENDOFCHAIN);
  }
  for (let i = 0; i < SECTOR / 4; i++) view.setUint32(fat + i * 4, chain[i] ?? FREESECT, true);

  const writeDir = (slot: number, name: string, type: number, start: number, size: number) => {
    const base = SECTOR * 2 + slot * DIR_ENTRY_SIZE;
    for (let i = 0; i < name.length; i++) view.setUint16(base + i * 2, name.charCodeAt(i), true);
    view.setUint16(base + 64, name.length * 2 + 2, true);
    out[base + 66] = type;
    out[base + 67] = 1;
    view.setUint32(base + 68, FREESECT, true);
    view.setUint32(base + 72, FREESECT, true);
    view.setUint32(base + 76, slot === 0 ? 1 : FREESECT, true);
    view.setUint32(base + 116, start, true);
    view.setUint32(base + 120, size, true);
  };
  writeDir(0, 'Root Entry', 5, ENDOFCHAIN, 0);
  writeDir(1, 'PowerPoint Document', 2, 2, claimedSize ?? streamBytes.length);

  out.set(streamBytes, SECTOR * 3);
  return out;
}

describe('ole-ppt-persist', () => {
  it('rewrites high-half 0x00020000 -> 2 on synthetic CFB', () => {
    const raw = buildSyntheticPptOle([1, 2, 3], 0x00020000);
    expect(firstSlidePersistId(raw)).toBe(0x00020000);
    const out = repairPptSlidePersistIds(raw);
    expect(out).not.toBe(raw);
    expect(firstSlidePersistId(out)).toBe(2);
  });

  it('leaves valid persistIdRef untouched (same reference)', () => {
    const raw = buildSyntheticPptOle([1, 2, 3], 2);
    expect(repairPptSlidePersistIds(raw)).toBe(raw);
  });

  it('does not rewrite when multiple candidates match ambiguously', () => {
    // 0x00020000 yields both high-half=2 and byte-swap=0x00000200 (512); when both
    // exist in PersistDirectory, the patch is ambiguous and must not be applied.
    const raw = buildSyntheticPptOle(
      Array.from({ length: 520 }, (_, i) => i + 1),
      0x00020000,
    );
    expect(repairPptSlidePersistIds(raw)).toBe(raw);
  });

  it('bails out safely on an oversized claimed stream size without OOM', () => {
    const raw = buildSyntheticPptOle([1, 2], 0x00020000, 0x40000000);
    expect(repairPptSlidePersistIds(raw)).toBe(raw);
  });

  it('rewrites POI fixture 0x20000 → 2 when present', () => {
    if (!existsSync(POI_PPT)) return;
    const raw = new Uint8Array(readFileSync(POI_PPT));
    expect(firstSlidePersistId(raw)).toBe(0x20000);
    const out = repairPptSlidePersistIds(canonicalizeOleStreamNames(raw));
    expect(out).not.toBe(raw);
    expect(firstSlidePersistId(out)).toBe(2);
  });

  it('leaves ppt_with_png untouched', () => {
    if (!existsSync(POI_PNG_PPT)) return;
    const raw = new Uint8Array(readFileSync(POI_PNG_PPT));
    const out = repairPptSlidePersistIds(canonicalizeOleStreamNames(raw));
    expect(out).toBe(raw);
  });

  it('leaves non-OLE input untouched', () => {
    const zipish = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x00, 0x00]);
    expect(repairPptSlidePersistIds(zipish)).toBe(zipish);
  });

  it('optional soffice convert succeeds after repair when tools exist', () => {
    if (!existsSync(POI_PPT)) return;
    let soffice: string | null = null;
    for (const bin of ['soffice', 'libreoffice']) {
      try {
        execFileSync('which', [bin], { stdio: 'ignore' });
        soffice = bin;
        break;
      } catch {
        // keep looking
      }
    }
    if (!soffice) return;

    const raw = new Uint8Array(readFileSync(POI_PPT));
    const repaired = repairPptSlidePersistIds(canonicalizeOleStreamNames(raw));
    const outDir = join(tmpdir(), `ole-ppt-persist-${process.pid}`);
    const inPath = join(outDir, 'in.ppt');
    mkdirSync(outDir, { recursive: true });
    writeFileSync(inPath, repaired);
    expect(() =>
      execFileSync(soffice, ['--headless', '--convert-to', 'odp', '--outdir', outDir, inPath], {
        timeout: 60_000,
        stdio: 'pipe',
      }),
    ).not.toThrow();
  });
});
