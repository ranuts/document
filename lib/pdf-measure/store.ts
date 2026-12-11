import { getDocmentObj } from '@ranuts/shared/store';
import { type MeasureScale, type PagePoint, createDefaultScale } from './geometry';

export interface CompletedMeasurement {
  kind: 'distance' | 'area' | 'angle';
  points: PagePoint[];
}

export interface PdfMeasureSessionState {
  sessionId: number;
  measurements: CompletedMeasurement[];
  scale: MeasureScale;
  loadedFromPdf: boolean;
  /** True if the opened PDF had persisted measurements (so clearing them still writes removal on save). */
  hadPersistedAnnotations: boolean;
  /** Monotonic revision incremented on user edits to persisted measurement state. */
  revision: number;
  savedRevision: number;
}

type StateListener = (state: PdfMeasureSessionState) => void;

let sessionId = 0;
let state: PdfMeasureSessionState = {
  sessionId: 0,
  measurements: [],
  scale: createDefaultScale('mm'),
  loadedFromPdf: false,
  hadPersistedAnnotations: false,
  revision: 0,
  savedRevision: 0,
};
const listeners = new Set<StateListener>();

function emit(): void {
  for (const fn of listeners) fn(state);
}

/** Reset measurement state whenever a new document is opened or closed. */
export function resetPdfMeasureSession(): void {
  sessionId += 1;
  state = {
    sessionId,
    measurements: [],
    scale: createDefaultScale('mm'),
    loadedFromPdf: false,
    hadPersistedAnnotations: false,
    revision: 0,
    savedRevision: 0,
  };
  emit();
}

export function getPdfMeasureSession(): PdfMeasureSessionState {
  return state;
}

export function updatePdfMeasureSession(
  patch: Partial<Pick<PdfMeasureSessionState, 'measurements' | 'scale' | 'loadedFromPdf' | 'hadPersistedAnnotations'>>,
  markDirtyRevision = false,
): void {
  state = {
    ...state,
    ...patch,
    ...(markDirtyRevision ? { revision: state.revision + 1 } : {}),
  };
  emit();
}

export function markPdfMeasurementsSaved(savedRev: number): void {
  if (savedRev <= state.savedRevision) return;
  state = {
    ...state,
    savedRevision: savedRev,
    hadPersistedAnnotations: state.measurements.length > 0,
  };
}

export function subscribePdfMeasureSession(listener: StateListener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** True when PDF export should run the ISO 32000-1 measurement sync (adding, updating, or removing). */
export function needsPdfMeasurementSync(): boolean {
  return state.measurements.length > 0 || state.hadPersistedAnnotations;
}

/** True when user has measurement edits not yet written to disk. */
export function hasUnsavedPdfMeasurements(): boolean {
  return state.revision !== state.savedRevision;
}

/**
 * Lazily read the currently opened PDF's raw bytes from the active document File
 * without retaining a duplicate ArrayBuffer copy in memory across the session.
 */
export async function readCurrentPdfSourceBytes(): Promise<Uint8Array | null> {
  const doc = getDocmentObj();
  if (!doc?.file) return null;
  const name = (doc.fileName || doc.file.name || '').toLowerCase();
  if (!name.endsWith('.pdf') && doc.file.type !== 'application/pdf') return null;
  try {
    return new Uint8Array(await doc.file.arrayBuffer());
  } catch {
    return null;
  }
}
