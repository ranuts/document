/**
 * Minimal shared MS-CFB (OLE2 Compound File Binary) reader for open-path
 * preprocessors. Supports both regular FAT streams and Mini Streams with
 * on-demand stream-offset to file-offset mapping (no per-byte offset tables).
 */

const OLE_MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1] as const;

export const FREESECT = 0xffffffff;
export const ENDOFCHAIN = 0xfffffffe;
export const DIFSECT = 0xfffffffc;
export const DIR_ENTRY_SIZE = 128;

export const readU16 = (view: DataView, offset: number): number => view.getUint16(offset, true);
export const readU32 = (view: DataView, offset: number): number => view.getUint32(offset, true);

export const sectorByteOffset = (sector: number, sectorSize: number, headerSize: number): number =>
  headerSize + sector * sectorSize;

export function isOleCompound(bytes: Uint8Array): boolean {
  if (bytes.length < 8) return false;
  for (let i = 0; i < OLE_MAGIC.length; i++) {
    if (bytes[i] !== OLE_MAGIC[i]) return false;
  }
  return true;
}

export interface CfbDirectoryEntry {
  entryOffset: number;
  objectType: number;
  name: string;
  startSector: number;
  size: number;
}

export interface CfbLayout {
  input: Uint8Array;
  view: DataView;
  sectorSize: number;
  headerSize: number;
  miniCutoff: number;
  miniSectorSize: number;
  fat: Uint32Array;
  maxSectors: number;
  dirSectors: number[];
  rootStart: number;
  rootSize: number;
}

export interface MappedCfbStream {
  bytes: Uint8Array;
  /** Resolve a byte offset within `bytes` to its absolute byte offset in `input`, or -1 if out of bounds. */
  mapOffset: (streamOffset: number) => number;
}

function collectFatSectors(
  view: DataView,
  bytesLength: number,
  sectorSize: number,
  headerSize: number,
): number[] | null {
  const fatSectorCount = readU32(view, 0x2c);
  const firstDifatSector = readU32(view, 0x44);
  const difatSectorCount = readU32(view, 0x48);
  const fatSectors: number[] = [];

  for (let i = 0; i < 109 && fatSectors.length < fatSectorCount; i++) {
    const id = readU32(view, 0x4c + i * 4);
    if (id === FREESECT) break;
    fatSectors.push(id);
  }

  let difatSector = firstDifatSector;
  let remainingDifat = difatSectorCount;
  const entriesPerDifat = sectorSize / 4 - 1;
  const seen = new Set<number>();

  while (difatSector !== ENDOFCHAIN && remainingDifat > 0 && fatSectors.length < fatSectorCount) {
    if (seen.has(difatSector)) return null;
    seen.add(difatSector);
    const offset = sectorByteOffset(difatSector, sectorSize, headerSize);
    if (offset + sectorSize > bytesLength) return null;
    for (let i = 0; i < entriesPerDifat && fatSectors.length < fatSectorCount; i++) {
      const id = readU32(view, offset + i * 4);
      if (id === FREESECT) continue;
      fatSectors.push(id);
    }
    difatSector = readU32(view, offset + entriesPerDifat * 4);
    remainingDifat -= 1;
  }

  if (fatSectors.length < fatSectorCount) return null;
  return fatSectors;
}

function buildFat(
  view: DataView,
  bytesLength: number,
  sectorSize: number,
  headerSize: number,
  fatSectors: number[],
): Uint32Array | null {
  const entriesPerFat = sectorSize / 4;
  const fat = new Uint32Array(fatSectors.length * entriesPerFat);
  for (let i = 0; i < fatSectors.length; i++) {
    const offset = sectorByteOffset(fatSectors[i]!, sectorSize, headerSize);
    if (offset + sectorSize > bytesLength) return null;
    for (let j = 0; j < entriesPerFat; j++) {
      fat[i * entriesPerFat + j] = readU32(view, offset + j * 4);
    }
  }
  return fat;
}

export function followChain(fat: Uint32Array, start: number, maxSectors: number): number[] | null {
  const chain: number[] = [];
  const seen = new Set<number>();
  let sector = start;
  while (sector !== ENDOFCHAIN) {
    if (sector >= fat.length || sector === FREESECT || sector === DIFSECT) return null;
    if (seen.has(sector)) return null;
    seen.add(sector);
    chain.push(sector);
    if (chain.length > maxSectors) return null;
    sector = fat[sector]!;
  }
  return chain;
}

export function readEntryName(view: DataView, entryOffset: number): string | null {
  const nameByteLen = readU16(view, entryOffset + 64);
  if (nameByteLen < 2 || nameByteLen > 64 || nameByteLen % 2 !== 0) return null;
  const chars = (nameByteLen - 2) / 2;
  let name = '';
  for (let i = 0; i < chars; i++) {
    name += String.fromCharCode(readU16(view, entryOffset + i * 2));
  }
  return name;
}

export function writeEntryName(view: DataView, entryOffset: number, name: string): void {
  for (let i = 0; i < name.length; i++) {
    view.setUint16(entryOffset + i * 2, name.charCodeAt(i), true);
  }
}

export function openCfb(input: Uint8Array): CfbLayout | null {
  if (!isOleCompound(input) || input.length < 512) return null;

  const view = new DataView(input.buffer, input.byteOffset, input.byteLength);
  const sectorShift = readU16(view, 0x1e);
  if (sectorShift < 9 || sectorShift > 12) return null;

  const sectorSize = 1 << sectorShift;
  const headerSize = sectorSize >= 4096 ? sectorSize : 512;
  if (input.length < headerSize) return null;

  const fatSectors = collectFatSectors(view, input.byteLength, sectorSize, headerSize);
  if (!fatSectors || fatSectors.length === 0) return null;

  const fat = buildFat(view, input.byteLength, sectorSize, headerSize, fatSectors);
  if (!fat) return null;

  const miniSectorShift = readU16(view, 0x20);
  if (miniSectorShift < 2 || miniSectorShift > 12) return null;

  const firstDirSector = readU32(view, 0x30);
  const maxSectors = Math.ceil(input.byteLength / sectorSize) + 1;
  const dirSectors = followChain(fat, firstDirSector, maxSectors);
  if (!dirSectors || dirSectors.length === 0) return null;

  const layout: CfbLayout = {
    input,
    view,
    sectorSize,
    headerSize,
    miniCutoff: readU32(view, 0x38),
    miniSectorSize: 1 << miniSectorShift,
    fat,
    maxSectors,
    dirSectors,
    rootStart: ENDOFCHAIN,
    rootSize: 0,
  };

  // Validate directory sectors up front and locate root storage for Mini Stream reads.
  for (const sector of dirSectors) {
    const sectorOffset = sectorByteOffset(sector, sectorSize, headerSize);
    if (sectorOffset + sectorSize > input.byteLength) return null;
    const entriesPerSector = sectorSize / DIR_ENTRY_SIZE;
    for (let e = 0; e < entriesPerSector; e++) {
      const entryOffset = sectorOffset + e * DIR_ENTRY_SIZE;
      if (input[entryOffset + 66] === 5) {
        layout.rootStart = readU32(view, entryOffset + 116);
        layout.rootSize = readU32(view, entryOffset + 120);
      }
    }
  }

  return layout;
}

export function listDirectoryEntries(layout: CfbLayout): CfbDirectoryEntry[] {
  const { input, view, sectorSize, headerSize, dirSectors } = layout;
  const entries: CfbDirectoryEntry[] = [];
  const entriesPerSector = sectorSize / DIR_ENTRY_SIZE;

  for (const sector of dirSectors) {
    const sectorOffset = sectorByteOffset(sector, sectorSize, headerSize);
    for (let e = 0; e < entriesPerSector; e++) {
      const entryOffset = sectorOffset + e * DIR_ENTRY_SIZE;
      const objectType = input[entryOffset + 66]!;
      if (objectType === 0) continue;
      const name = readEntryName(view, entryOffset);
      if (name === null) continue;
      entries.push({
        entryOffset,
        objectType,
        name,
        startSector: readU32(view, entryOffset + 116),
        size: readU32(view, entryOffset + 120),
      });
    }
  }
  return entries;
}

function buildMiniFat(layout: CfbLayout): Uint32Array | null {
  const { view, input, fat, sectorSize, headerSize, maxSectors } = layout;
  const firstMiniFat = readU32(view, 0x3c);
  const miniFatCount = readU32(view, 0x40);
  if (miniFatCount === 0 || firstMiniFat === ENDOFCHAIN) return null;
  const chain = followChain(fat, firstMiniFat, maxSectors);
  if (!chain || chain.length === 0) return null;
  const entriesPer = sectorSize / 4;
  const miniFat = new Uint32Array(chain.length * entriesPer);
  for (let i = 0; i < chain.length; i++) {
    const offset = sectorByteOffset(chain[i]!, sectorSize, headerSize);
    if (offset + sectorSize > input.byteLength) return null;
    for (let j = 0; j < entriesPer; j++) {
      miniFat[i * entriesPer + j] = readU32(view, offset + j * 4);
    }
  }
  return miniFat;
}

/**
 * Read a CFB stream into a contiguous Uint8Array and provide an O(1) mapper
 * from stream byte offsets back to absolute offsets in `layout.input`.
 * Returns null when the stream is truncated, malformed, or claims a size
 * larger than the outer compound file.
 */
export function readCfbStream(layout: CfbLayout, startSector: number, size: number): MappedCfbStream | null {
  const { input, fat, sectorSize, headerSize, miniCutoff, miniSectorSize, maxSectors } = layout;
  if (size <= 0 || size > input.byteLength) return null;
  if (startSector === ENDOFCHAIN || startSector === FREESECT) return null;

  if (size < miniCutoff) {
    const miniFat = buildMiniFat(layout);
    if (!miniFat) return null;
    if (layout.rootStart === ENDOFCHAIN || layout.rootStart === FREESECT) return null;
    const rootChain = followChain(fat, layout.rootStart, maxSectors);
    if (!rootChain || rootChain.length === 0) return null;

    const maxMiniSectors = Math.ceil(size / miniSectorSize) + 1;
    const miniChain = followChain(miniFat, startSector, maxMiniSectors);
    if (!miniChain || miniChain.length * miniSectorSize < size) return null;

    const bytes = new Uint8Array(size);
    const chunkBases = new Uint32Array(miniChain.length);
    let written = 0;
    for (let idx = 0; idx < miniChain.length && written < size; idx++) {
      const miniOff = miniChain[idx]! * miniSectorSize;
      const rootSectorIndex = Math.floor(miniOff / sectorSize);
      const within = miniOff % sectorSize;
      if (rootSectorIndex >= rootChain.length) return null;
      const take = Math.min(miniSectorSize, size - written);
      const fileBase = sectorByteOffset(rootChain[rootSectorIndex]!, sectorSize, headerSize) + within;
      if (fileBase + take > input.byteLength) return null;
      chunkBases[idx] = fileBase;
      bytes.set(input.subarray(fileBase, fileBase + take), written);
      written += take;
    }
    if (written < size) return null;
    return {
      bytes,
      mapOffset: (streamOffset: number) => {
        if (streamOffset < 0 || streamOffset >= size) return -1;
        const idx = Math.floor(streamOffset / miniSectorSize);
        return chunkBases[idx]! + (streamOffset % miniSectorSize);
      },
    };
  }

  const chain = followChain(fat, startSector, maxSectors);
  if (!chain || chain.length * sectorSize < size) return null;

  const bytes = new Uint8Array(size);
  const chunkBases = new Uint32Array(chain.length);
  let written = 0;
  for (let idx = 0; idx < chain.length && written < size; idx++) {
    const take = Math.min(sectorSize, size - written);
    const fileBase = sectorByteOffset(chain[idx]!, sectorSize, headerSize);
    if (fileBase + take > input.byteLength) return null;
    chunkBases[idx] = fileBase;
    bytes.set(input.subarray(fileBase, fileBase + take), written);
    written += take;
  }
  if (written < size) return null;
  return {
    bytes,
    mapOffset: (streamOffset: number) => {
      if (streamOffset < 0 || streamOffset >= size) return -1;
      const idx = Math.floor(streamOffset / sectorSize);
      return chunkBases[idx]! + (streamOffset % sectorSize);
    },
  };
}
