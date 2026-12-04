import { describe, expect, it } from 'vitest';
import { canonicalizeOleStreamNames, isOleCompound } from '@ranuts/converter';

/**
 * Minimal OLE / CFB builder (512-byte sectors), same shape as
 * test/e2e/lib/cfb.ts. Enough directory to exercise case folding of
 * WordDocument / 1Table without pulling the e2e helper into unit tests.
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

/** Two-stream Word-shaped compound file with caller-chosen stream names. */
function buildWordOle(streamNames: { document: string; table: string }): Uint8Array {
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
  view.setUint32(0x38, 4096, true);
  view.setUint32(0x3c, ENDOFCHAIN, true);
  view.setUint32(0x44, ENDOFCHAIN, true);
  view.setUint32(0x4c, 0, true);
  for (let i = 1; i < 109; i++) view.setUint32(0x4c + i * 4, FREESECT, true);

  const fat = SECTOR;
  const chain = [FATSECT, ENDOFCHAIN, ENDOFCHAIN, ENDOFCHAIN];
  for (let i = 0; i < SECTOR / 4; i++) view.setUint32(fat + i * 4, chain[i] ?? FREESECT, true);

  const dir = SECTOR * 2;
  out.set(dirEntry('Root Entry', 5, { child: 1 }), dir);
  out.set(dirEntry(streamNames.document, 2, { right: 2, start: 2, size: SECTOR }), dir + 128);
  out.set(dirEntry(streamNames.table, 2, { start: 3, size: SECTOR }), dir + 256);
  out.fill(0, dir + 384, dir + 512);

  out.fill(0x11, SECTOR * 3, SECTOR * 4);
  out.fill(0x22, SECTOR * 4, SECTOR * 5);
  return out;
}

function readDirName(bytes: Uint8Array, entryIndex: number): string {
  const entryOffset = SECTOR * 2 + entryIndex * 128;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const nameByteLen = view.getUint16(entryOffset + 64, true);
  const chars = (nameByteLen - 2) / 2;
  let name = '';
  for (let i = 0; i < chars; i++) {
    name += String.fromCharCode(view.getUint16(entryOffset + i * 2, true));
  }
  return name;
}

describe('ole-canonicalize', () => {
  it('detects the OLE compound magic and rejects non-OLE bytes', () => {
    const ole = buildWordOle({ document: 'WordDocument', table: '1Table' });
    expect(isOleCompound(ole)).toBe(true);
    expect(isOleCompound(new Uint8Array([0x50, 0x4b, 0x03, 0x04]))).toBe(false);
    expect(isOleCompound(new Uint8Array(4))).toBe(false);
  });

  it('rewrites lowercase worddocument to WordDocument', () => {
    const input = buildWordOle({ document: 'worddocument', table: '1Table' });
    const out = canonicalizeOleStreamNames(input);
    expect(out).not.toBe(input);
    expect(readDirName(out, 1)).toBe('WordDocument');
    expect(readDirName(out, 2)).toBe('1Table');
    // Stream payload bytes are untouched.
    expect(out.subarray(SECTOR * 3, SECTOR * 4)).toEqual(input.subarray(SECTOR * 3, SECTOR * 4));
  });

  it('rewrites UPPER 1TABLE to 1Table', () => {
    const input = buildWordOle({ document: 'WordDocument', table: '1TABLE' });
    const out = canonicalizeOleStreamNames(input);
    expect(out).not.toBe(input);
    expect(readDirName(out, 1)).toBe('WordDocument');
    expect(readDirName(out, 2)).toBe('1Table');
  });

  it('returns the same reference when names are already canonical', () => {
    const input = buildWordOle({ document: 'WordDocument', table: '1Table' });
    const out = canonicalizeOleStreamNames(input);
    expect(out).toBe(input);
  });

  it('leaves non-OLE input untouched (same reference)', () => {
    const zipish = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x00, 0x00, 0x00, 0x00]);
    expect(canonicalizeOleStreamNames(zipish)).toBe(zipish);
  });
});
