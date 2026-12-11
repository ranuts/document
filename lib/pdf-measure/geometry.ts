export type MeasureUnit = 'mm' | 'cm' | 'm' | 'in' | 'ft';

export interface MeasurePoint {
  x: number;
  y: number;
}

/** Point anchored to a specific PDF page in PDF points (72 pt = 1 inch, origin top-left of page). */
export interface PagePoint {
  pageIndex: number;
  xPt: number;
  yPt: number;
}

export interface MeasureScale {
  /** Real-world units per 1 PDF point (1 pt = 1/72 inch). */
  unitsPerPt: number;
  unit: MeasureUnit;
  calibrated: boolean;
  /** Optional architectural ratio denominator (e.g. 100 for 1:100). */
  ratio?: number;
}

export const MEASURE_UNITS: readonly MeasureUnit[] = ['mm', 'cm', 'm', 'in', 'ft'] as const;

export const SCALE_RATIOS: readonly number[] = [1, 20, 50, 100, 200, 500] as const;

/** Real-world units per inch (72 PDF points). */
const UNITS_PER_INCH: Record<MeasureUnit, number> = {
  mm: 25.4,
  cm: 2.54,
  m: 0.0254,
  in: 1,
  ft: 1 / 12,
};

export function createScaleFromRatio(ratio = 1, unit: MeasureUnit = 'mm'): MeasureScale {
  const safeRatio = Number.isFinite(ratio) && ratio > 0 ? ratio : 1;
  return {
    unitsPerPt: (UNITS_PER_INCH[unit] / 72) * safeRatio,
    unit,
    calibrated: safeRatio !== 1,
    ratio: safeRatio,
  };
}

export function createDefaultScale(unit: MeasureUnit = 'mm'): MeasureScale {
  return createScaleFromRatio(1, unit);
}

export function convertScaleUnit(scale: MeasureScale, nextUnit: MeasureUnit): MeasureScale {
  if (scale.unit === nextUnit) return scale;
  const factor = UNITS_PER_INCH[nextUnit] / UNITS_PER_INCH[scale.unit];
  return {
    unitsPerPt: scale.unitsPerPt * factor,
    unit: nextUnit,
    calibrated: scale.calibrated,
    ratio: scale.ratio,
  };
}

export function distance2D(a: MeasurePoint, b: MeasurePoint): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

export function distancePt(a: PagePoint, b: PagePoint): number {
  return Math.hypot(b.xPt - a.xPt, b.yPt - a.yPt);
}

export function polylineLengthPt(points: readonly PagePoint[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    total += distancePt(points[i - 1], points[i]);
  }
  return total;
}

/** Shoelace formula for simple polygon area in square PDF points. */
export function polygonAreaPt2(points: readonly PagePoint[]): number {
  if (points.length < 3) return 0;
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const curr = points[i];
    const next = points[(i + 1) % points.length];
    sum += curr.xPt * next.yPt - next.xPt * curr.yPt;
  }
  return Math.abs(sum) / 2;
}

export function polygonPerimeterPt(points: readonly PagePoint[]): number {
  if (points.length < 2) return 0;
  let total = polylineLengthPt(points);
  if (points.length >= 3) {
    total += distancePt(points[points.length - 1], points[0]);
  }
  return total;
}

/**
 * Interior angle in degrees at `vertex` formed by rays `vertex -> a` and `vertex -> b` (0..180°).
 */
export function angleDegreesPt(a: PagePoint, vertex: PagePoint, b: PagePoint): number | null {
  const v1x = a.xPt - vertex.xPt;
  const v1y = a.yPt - vertex.yPt;
  const v2x = b.xPt - vertex.xPt;
  const v2y = b.yPt - vertex.yPt;
  const len1 = Math.hypot(v1x, v1y);
  const len2 = Math.hypot(v2x, v2y);
  if (len1 < 1e-6 || len2 < 1e-6) return null;
  const cos = Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / (len1 * len2)));
  return (Math.acos(cos) * 180) / Math.PI;
}

/**
 * Snap `target` relative to `origin` to the nearest multiple of `stepDeg` (default 45°: 0/45/90/135/180).
 */
export function snapAnglePoint(origin: MeasurePoint, target: MeasurePoint, stepDeg = 45): MeasurePoint {
  const dx = target.x - origin.x;
  const dy = target.y - origin.y;
  const r = Math.hypot(dx, dy);
  if (r < 1e-6) return target;
  const stepRad = (stepDeg * Math.PI) / 180;
  const snapped = Math.round(Math.atan2(dy, dx) / stepRad) * stepRad;
  return {
    x: origin.x + Math.cos(snapped) * r,
    y: origin.y + Math.sin(snapped) * r,
  };
}

/**
 * Calibrate real-world scale from two PDF-point coordinates on a known reference dimension.
 */
export function calibrateScalePt(
  a: PagePoint,
  b: PagePoint,
  knownLength: number,
  unit: MeasureUnit,
): MeasureScale | null {
  const pts = distancePt(a, b);
  if (!Number.isFinite(knownLength) || knownLength <= 0 || pts < 1e-6) return null;
  return {
    unitsPerPt: knownLength / pts,
    unit,
    calibrated: true,
  };
}

export function ptToUnits(pts: number, scale: MeasureScale): number {
  return pts * scale.unitsPerPt;
}

export function pt2ToSquareUnits(pt2: number, scale: MeasureScale): number {
  return pt2 * scale.unitsPerPt * scale.unitsPerPt;
}

export function formatMeasureNumber(value: number): string {
  if (!Number.isFinite(value)) return '0';
  const abs = Math.abs(value);
  if (abs >= 1000) return value.toFixed(1);
  if (abs >= 10) return value.toFixed(2);
  return value.toFixed(3).replace(/0+$/, '').replace(/\.$/, '');
}

export function formatDistancePt(pts: number, scale: MeasureScale): string {
  return `${formatMeasureNumber(ptToUnits(pts, scale))} ${scale.unit}`;
}

export function formatAreaPt2(pt2: number, scale: MeasureScale): string {
  return `${formatMeasureNumber(pt2ToSquareUnits(pt2, scale))} ${scale.unit}²`;
}

export function formatAngleDeg(deg: number): string {
  return `${deg.toFixed(1)}°`;
}
