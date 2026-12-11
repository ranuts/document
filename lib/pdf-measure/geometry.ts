export type MeasureUnit = 'mm' | 'cm' | 'm' | 'in' | 'ft';

export interface MeasurePoint {
  x: number;
  y: number;
}

export interface MeasureScale {
  /** Real-world units per 1 CSS pixel at 100% zoom. */
  unitsPerPxAt100: number;
  unit: MeasureUnit;
  calibrated: boolean;
}

export const MEASURE_UNITS: readonly MeasureUnit[] = ['mm', 'cm', 'm', 'in', 'ft'] as const;

/**
 * Default physical scale assuming standard CSS/PDF density:
 * 1 inch = 72 PDF points = 96 CSS pixels at 100% zoom.
 */
const DEFAULT_UNITS_PER_INCH: Record<MeasureUnit, number> = {
  mm: 25.4,
  cm: 2.54,
  m: 0.0254,
  in: 1,
  ft: 1 / 12,
};

export function createDefaultScale(unit: MeasureUnit = 'mm'): MeasureScale {
  return {
    unitsPerPxAt100: DEFAULT_UNITS_PER_INCH[unit] / 96,
    unit,
    calibrated: false,
  };
}

export function convertScaleUnit(scale: MeasureScale, nextUnit: MeasureUnit): MeasureScale {
  if (scale.unit === nextUnit) return scale;
  const factor = DEFAULT_UNITS_PER_INCH[nextUnit] / DEFAULT_UNITS_PER_INCH[scale.unit];
  return {
    unitsPerPxAt100: scale.unitsPerPxAt100 * factor,
    unit: nextUnit,
    calibrated: scale.calibrated,
  };
}

export function distancePx(a: MeasurePoint, b: MeasurePoint): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

export function polylineLengthPx(points: readonly MeasurePoint[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    total += distancePx(points[i - 1], points[i]);
  }
  return total;
}

/** Shoelace formula for simple polygon area in square CSS pixels. */
export function polygonAreaPx2(points: readonly MeasurePoint[]): number {
  if (points.length < 3) return 0;
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const curr = points[i];
    const next = points[(i + 1) % points.length];
    sum += curr.x * next.y - next.x * curr.y;
  }
  return Math.abs(sum) / 2;
}

export function polygonPerimeterPx(points: readonly MeasurePoint[]): number {
  if (points.length < 2) return 0;
  let total = polylineLengthPx(points);
  if (points.length >= 3) {
    total += distancePx(points[points.length - 1], points[0]);
  }
  return total;
}

/**
 * Calibrate real-world scale from two clicked points on screen at `zoomPercent` (e.g. 100 = 100%).
 * Returns null if the reference segment or length is invalid.
 */
export function calibrateScale(
  a: MeasurePoint,
  b: MeasurePoint,
  knownLength: number,
  unit: MeasureUnit,
  zoomPercent = 100,
): MeasureScale | null {
  const px = distancePx(a, b);
  const zoom = normalizeZoom(zoomPercent);
  if (!Number.isFinite(knownLength) || knownLength <= 0 || px < 1e-6) return null;
  // At 200% zoom, 1 real unit spans 2x as many CSS pixels -> multiply by (zoom / 100) to normalize to 100%.
  return {
    unitsPerPxAt100: (knownLength / px) * (zoom / 100),
    unit,
    calibrated: true,
  };
}

export function normalizeZoom(zoomPercent: number): number {
  return Number.isFinite(zoomPercent) && zoomPercent > 0 ? zoomPercent : 100;
}

export function pxToUnits(px: number, scale: MeasureScale, zoomPercent = 100): number {
  const zoom = normalizeZoom(zoomPercent);
  return px * (scale.unitsPerPxAt100 / (zoom / 100));
}

export function px2ToSquareUnits(px2: number, scale: MeasureScale, zoomPercent = 100): number {
  const linear = pxToUnits(1, scale, zoomPercent);
  return px2 * linear * linear;
}

export function formatMeasureNumber(value: number): string {
  if (!Number.isFinite(value)) return '0';
  const abs = Math.abs(value);
  if (abs >= 1000) return value.toFixed(1);
  if (abs >= 10) return value.toFixed(2);
  return value.toFixed(3).replace(/0+$/, '').replace(/\.$/, '');
}

export function formatDistance(px: number, scale: MeasureScale, zoomPercent = 100): string {
  const val = pxToUnits(px, scale, zoomPercent);
  return `${formatMeasureNumber(val)} ${scale.unit}`;
}

export function formatArea(px2: number, scale: MeasureScale, zoomPercent = 100): string {
  const val = px2ToSquareUnits(px2, scale, zoomPercent);
  return `${formatMeasureNumber(val)} ${scale.unit}²`;
}
