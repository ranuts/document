import { markDocumentDirty } from '../unsaved-guard';
import { getReadonlyMode } from '../onlyoffice/readonly';
import {
  MEASURE_UNITS,
  type MeasureScale,
  type MeasureUnit,
  type PagePoint,
  angleDegreesPt,
  convertScaleUnit,
  createScaleFromRatio,
  formatAngleDeg,
  formatAreaPt2,
  formatDistancePt,
  polygonAreaPt2,
  polygonPerimeterPt,
  polylineLengthPt,
  pt2ToSquareUnits,
  ptToUnits,
} from './geometry';
import {
  type CompletedMeasurement,
  getPdfMeasureSession,
  readCurrentPdfSourceBytes,
  updatePdfMeasureSession,
} from './store';

export interface FormattedPdfMeasurement {
  index: number;
  kind: CompletedMeasurement['kind'];
  /** 1-based PDF page number. */
  page: number;
  points: Array<{ xPt: number; yPt: number }>;
  formatted: string;
  length?: number;
  area?: number;
  perimeter?: number;
  angleDeg?: number;
  unit?: MeasureUnit;
}

function formatMeasurementEntry(
  item: CompletedMeasurement,
  index: number,
  scale: MeasureScale,
): FormattedPdfMeasurement {
  const page = (item.points[0]?.pageIndex ?? 0) + 1;
  const points = item.points.map((p) => ({
    xPt: Number(p.xPt.toFixed(3)),
    yPt: Number(p.yPt.toFixed(3)),
  }));
  if (item.kind === 'area') {
    const areaPt2 = polygonAreaPt2(item.points);
    const perimPt = polygonPerimeterPt(item.points);
    return {
      index,
      kind: 'area',
      page,
      points,
      area: Number(pt2ToSquareUnits(areaPt2, scale).toFixed(4)),
      perimeter: Number(ptToUnits(perimPt, scale).toFixed(4)),
      unit: scale.unit,
      formatted: `${formatAreaPt2(areaPt2, scale)} (P: ${formatDistancePt(perimPt, scale)})`,
    };
  }
  if (item.kind === 'angle' && item.points.length >= 3) {
    const deg = angleDegreesPt(item.points[0], item.points[1], item.points[2]) ?? 0;
    return {
      index,
      kind: 'angle',
      page,
      points,
      angleDeg: Number(deg.toFixed(2)),
      formatted: formatAngleDeg(deg),
    };
  }
  const lenPt = polylineLengthPt(item.points);
  return {
    index,
    kind: 'distance',
    page,
    points,
    length: Number(ptToUnits(lenPt, scale).toFixed(4)),
    unit: scale.unit,
    formatted: formatDistancePt(lenPt, scale),
  };
}

/**
 * Ensure any persisted ISO 32000-1 measurement annotations on the open PDF
 * have been hydrated into the session store before returning them to an agent.
 */
async function ensureHydrated(): Promise<void> {
  const sess = getPdfMeasureSession();
  if (sess.loadedFromPdf) return;
  const targetSessionId = sess.sessionId;
  const bytes = await readCurrentPdfSourceBytes();
  if (!bytes || getPdfMeasureSession().sessionId !== targetSessionId) return;
  updatePdfMeasureSession({ loadedFromPdf: true });
  try {
    const { extractMeasurementsFromPdf } = await import('./pdf-persist');
    if (getPdfMeasureSession().sessionId !== targetSessionId) return;
    const extracted = await extractMeasurementsFromPdf(bytes);
    if (getPdfMeasureSession().sessionId !== targetSessionId) return;
    const current = getPdfMeasureSession();
    const nextScale = extracted.scale && !current.scale.calibrated ? extracted.scale : current.scale;
    if (extracted.measurements.length > 0 && current.measurements.length === 0) {
      updatePdfMeasureSession({
        measurements: extracted.measurements,
        scale: nextScale,
        hadPersistedAnnotations: true,
      });
    } else if (nextScale !== current.scale) {
      updatePdfMeasureSession({ scale: nextScale });
    }
  } catch {
    /* Ignore unreadable PDFs; empty measurements still return cleanly. */
  }
}

export async function readPdfMeasurementsForAgent(): Promise<{
  scale: MeasureScale;
  count: number;
  measurements: FormattedPdfMeasurement[];
}> {
  await ensureHydrated();
  const { measurements, scale } = getPdfMeasureSession();
  return {
    scale,
    count: measurements.length,
    measurements: measurements.map((m, idx) => formatMeasurementEntry(m, idx, scale)),
  };
}

export interface ManagePdfMeasurementsInput {
  action: 'add' | 'remove' | 'clear' | 'set_scale';
  kind?: 'distance' | 'area' | 'angle';
  page?: number;
  points?: Array<{ xPt: number; yPt: number }>;
  index?: number;
  ratio?: number;
  unit?: string;
  unitsPerPt?: number;
}

export async function managePdfMeasurementsForAgent(input: ManagePdfMeasurementsInput): Promise<{
  action: ManagePdfMeasurementsInput['action'];
  scale: MeasureScale;
  count: number;
  measurement?: FormattedPdfMeasurement;
}> {
  await ensureHydrated();
  const sess = getPdfMeasureSession();
  const shouldDirty = !getReadonlyMode();

  if (input.action === 'clear') {
    const hadAny = sess.measurements.length > 0;
    updatePdfMeasureSession({ measurements: [] }, shouldDirty && hadAny);
    if (shouldDirty && hadAny) markDocumentDirty();
    const next = getPdfMeasureSession();
    return { action: 'clear', scale: next.scale, count: 0 };
  }

  if (input.action === 'remove') {
    const idx = typeof input.index === 'number' ? Math.trunc(input.index) : -1;
    if (idx < 0 || idx >= sess.measurements.length) {
      throw new Error(`Invalid measurement index ${input.index} (count: ${sess.measurements.length})`);
    }
    const nextList = sess.measurements.filter((_, i) => i !== idx);
    updatePdfMeasureSession({ measurements: nextList }, shouldDirty);
    if (shouldDirty) markDocumentDirty();
    const next = getPdfMeasureSession();
    return { action: 'remove', scale: next.scale, count: next.measurements.length };
  }

  if (input.action === 'set_scale') {
    let nextScale = sess.scale;
    const requestedUnit =
      typeof input.unit === 'string' && (MEASURE_UNITS as readonly string[]).includes(input.unit)
        ? (input.unit as MeasureUnit)
        : nextScale.unit;

    if (typeof input.unitsPerPt === 'number' && Number.isFinite(input.unitsPerPt) && input.unitsPerPt > 0) {
      nextScale = { unitsPerPt: input.unitsPerPt, unit: requestedUnit, calibrated: true };
    } else if (typeof input.ratio === 'number' && Number.isFinite(input.ratio) && input.ratio > 0) {
      nextScale = createScaleFromRatio(input.ratio, requestedUnit);
    } else if (requestedUnit !== nextScale.unit) {
      nextScale = convertScaleUnit(nextScale, requestedUnit);
    } else {
      throw new Error('set_scale requires a positive ratio, positive unitsPerPt, or a valid unit (mm/cm/m/in/ft)');
    }
    const dirty = shouldDirty && sess.measurements.length > 0;
    updatePdfMeasureSession({ scale: nextScale }, dirty);
    if (dirty) markDocumentDirty();
    const next = getPdfMeasureSession();
    return { action: 'set_scale', scale: next.scale, count: next.measurements.length };
  }

  if (input.action === 'add') {
    const kind = input.kind;
    if (kind !== 'distance' && kind !== 'area' && kind !== 'angle') {
      throw new Error('add requires kind: "distance" | "area" | "angle"');
    }
    const pageNum = typeof input.page === 'number' && Number.isInteger(input.page) && input.page >= 1 ? input.page : 1;
    const rawPoints = Array.isArray(input.points) ? input.points : [];
    const minPts = kind === 'distance' ? 2 : 3;
    if (rawPoints.length < minPts || (kind === 'angle' && rawPoints.length !== 3)) {
      throw new Error(
        kind === 'angle'
          ? 'angle measurement requires exactly 3 points'
          : `${kind} measurement requires at least ${minPts} points`,
      );
    }
    const pageIndex = pageNum - 1;
    const points: PagePoint[] = rawPoints.map((p) => {
      if (!p || !Number.isFinite(p.xPt) || !Number.isFinite(p.yPt)) {
        throw new Error('Each point must have finite numeric xPt and yPt');
      }
      return { pageIndex, xPt: p.xPt, yPt: p.yPt };
    });
    const nextItem: CompletedMeasurement = { kind, points };
    const nextList = [...sess.measurements, nextItem];
    updatePdfMeasureSession({ measurements: nextList }, shouldDirty);
    if (shouldDirty) markDocumentDirty();
    const next = getPdfMeasureSession();
    return {
      action: 'add',
      scale: next.scale,
      count: next.measurements.length,
      measurement: formatMeasurementEntry(nextItem, next.measurements.length - 1, next.scale),
    };
  }

  throw new Error(`Unknown action: ${String(input.action)}`);
}
