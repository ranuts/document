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
}

type StateListener = (state: PdfMeasureSessionState) => void;

let sessionId = 0;
let state: PdfMeasureSessionState = {
  sessionId: 0,
  measurements: [],
  scale: createDefaultScale('mm'),
  loadedFromPdf: false,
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
  };
  emit();
}

export function getPdfMeasureSession(): PdfMeasureSessionState {
  return state;
}

export function updatePdfMeasureSession(
  patch: Partial<Pick<PdfMeasureSessionState, 'measurements' | 'scale' | 'loadedFromPdf'>>,
): void {
  state = {
    ...state,
    ...patch,
  };
  emit();
}

export function subscribePdfMeasureSession(listener: StateListener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function hasActivePdfMeasurements(): boolean {
  return state.measurements.length > 0;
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
