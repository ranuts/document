import { describe, expect, it } from 'vitest';
import {
  calibrateScale,
  convertScaleUnit,
  createDefaultScale,
  distancePx,
  formatArea,
  formatDistance,
  polygonAreaPx2,
  polygonPerimeterPx,
  polylineLengthPx,
  px2ToSquareUnits,
  pxToUnits,
} from '../../lib/pdf-measure/geometry';

describe('pdf-measure geometry', () => {
  it('computes Euclidean distance and polyline length', () => {
    expect(distancePx({ x: 0, y: 0 }, { x: 3, y: 4 })).toBe(5);
    expect(
      polylineLengthPx([
        { x: 0, y: 0 },
        { x: 3, y: 4 },
        { x: 3, y: 14 },
      ]),
    ).toBe(15);
  });

  it('computes polygon area and closed perimeter via Shoelace formula', () => {
    const rect = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 20 },
      { x: 0, y: 20 },
    ];
    expect(polygonAreaPx2(rect)).toBe(200);
    expect(polygonPerimeterPx(rect)).toBe(60);
    // Winding order invariance
    expect(polygonAreaPx2([...rect].reverse())).toBe(200);
  });

  it('defaults to physical PDF scale (96 CSS px = 1 in = 25.4 mm at 100% zoom)', () => {
    const mmScale = createDefaultScale('mm');
    expect(pxToUnits(96, mmScale, 100)).toBeCloseTo(25.4, 5);
    expect(pxToUnits(192, mmScale, 200)).toBeCloseTo(25.4, 5);

    const inScale = convertScaleUnit(mmScale, 'in');
    expect(pxToUnits(96, inScale, 100)).toBeCloseTo(1, 5);
  });

  it('calibrates scale from a known reference segment and preserves accuracy across zoom levels', () => {
    // 200 px on screen at 100% zoom equals 4.0 meters
    const scale = calibrateScale({ x: 0, y: 0 }, { x: 200, y: 0 }, 4, 'm', 100);
    expect(scale).not.toBeNull();
    expect(scale!.calibrated).toBe(true);
    expect(pxToUnits(100, scale!, 100)).toBeCloseTo(2, 5);
    // At 200% zoom, 200 px represents the same 2.0 meters
    expect(pxToUnits(200, scale!, 200)).toBeCloseTo(2, 5);
    // 100x50 px rectangle at 100% zoom -> 2m x 1m = 2 m^2
    expect(px2ToSquareUnits(100 * 50, scale!, 100)).toBeCloseTo(2, 5);
    expect(formatDistance(100, scale!, 100)).toBe('2 m');
    expect(formatArea(100 * 50, scale!, 100)).toBe('2 m²');
  });

  it('rejects invalid calibration inputs', () => {
    expect(calibrateScale({ x: 5, y: 5 }, { x: 5, y: 5 }, 10, 'm')).toBeNull();
    expect(calibrateScale({ x: 0, y: 0 }, { x: 100, y: 0 }, 0, 'm')).toBeNull();
    expect(calibrateScale({ x: 0, y: 0 }, { x: 100, y: 0 }, -5, 'cm')).toBeNull();
    expect(calibrateScale({ x: 0, y: 0 }, { x: 100, y: 0 }, Number.NaN, 'mm')).toBeNull();
  });
});
