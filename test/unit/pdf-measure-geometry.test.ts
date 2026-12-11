// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  angleDegreesPt,
  calibrateScalePt,
  convertScaleUnit,
  createDefaultScale,
  createScaleFromRatio,
  distancePt,
  formatAngleDeg,
  formatAreaPt2,
  formatDistancePt,
  polygonAreaPt2,
  polygonPerimeterPt,
  polylineLengthPt,
  pt2ToSquareUnits,
  ptToUnits,
  snapAnglePoint,
} from '../../lib/pdf-measure/geometry';
import { type PdfViewportSnapshot, pagePtToStage, stageToPagePt } from '../../lib/pdf-measure/viewport';

describe('pdf-measure geometry (PDF points)', () => {
  it('computes Euclidean distance and polyline length in PDF points', () => {
    expect(distancePt({ pageIndex: 0, xPt: 0, yPt: 0 }, { pageIndex: 0, xPt: 3, yPt: 4 })).toBe(5);
    expect(
      polylineLengthPt([
        { pageIndex: 0, xPt: 0, yPt: 0 },
        { pageIndex: 0, xPt: 3, yPt: 4 },
        { pageIndex: 0, xPt: 3, yPt: 14 },
      ]),
    ).toBe(15);
  });

  it('computes polygon area and closed perimeter via Shoelace formula', () => {
    const rect = [
      { pageIndex: 0, xPt: 0, yPt: 0 },
      { pageIndex: 0, xPt: 10, yPt: 0 },
      { pageIndex: 0, xPt: 10, yPt: 20 },
      { pageIndex: 0, xPt: 0, yPt: 20 },
    ];
    expect(polygonAreaPt2(rect)).toBe(200);
    expect(polygonPerimeterPt(rect)).toBe(60);
    expect(polygonAreaPt2([...rect].reverse())).toBe(200);
  });

  it('defaults to physical PDF scale (72 pt = 1 in = 25.4 mm) and supports architectural ratios', () => {
    const mmScale = createDefaultScale('mm');
    expect(ptToUnits(72, mmScale)).toBeCloseTo(25.4, 5);
    expect(ptToUnits(72, convertScaleUnit(mmScale, 'in'))).toBeCloseTo(1, 5);

    // 1:100 architectural scale -> 1 inch on paper = 100 inches = 2.54 meters
    const scale100 = createScaleFromRatio(100, 'm');
    expect(ptToUnits(72, scale100)).toBeCloseTo(2.54, 5);
  });

  it('calibrates scale from two PDF points and computes distances/areas', () => {
    const scale = calibrateScalePt({ pageIndex: 0, xPt: 0, yPt: 0 }, { pageIndex: 0, xPt: 200, yPt: 0 }, 4, 'm');
    expect(scale).not.toBeNull();
    expect(scale!.calibrated).toBe(true);
    expect(ptToUnits(100, scale!)).toBeCloseTo(2, 5);
    expect(pt2ToSquareUnits(100 * 50, scale!)).toBeCloseTo(2, 5);
    expect(formatDistancePt(100, scale!)).toBe('2 m');
    expect(formatAreaPt2(100 * 50, scale!)).toBe('2 m²');
  });

  it('computes 3-point angles and 45-degree orthogonal snapping', () => {
    const deg90 = angleDegreesPt(
      { pageIndex: 0, xPt: 10, yPt: 0 },
      { pageIndex: 0, xPt: 0, yPt: 0 },
      { pageIndex: 0, xPt: 0, yPt: 10 },
    );
    expect(deg90).toBeCloseTo(90, 5);
    expect(formatAngleDeg(deg90!)).toBe('90.0°');

    const snappedH = snapAnglePoint({ x: 100, y: 100 }, { x: 200, y: 108 }, 45);
    expect(snappedH.y).toBeCloseTo(100, 5);
    expect(snappedH.x).toBeGreaterThan(200);

    const snapped45 = snapAnglePoint({ x: 0, y: 0 }, { x: 100, y: 95 }, 45);
    expect(snapped45.x).toBeCloseTo(snapped45.y, 5);
  });

  it('projects stage CSS pixels to PDF page points and back accurately across zoom and scroll', () => {
    const snap100: PdfViewportSnapshot = {
      stageRect: { left: 40, top: 122, width: 1226, height: 753 },
      scrollX: 0,
      scrollY: 0,
      zoom: 1,
      pages: [{ pageIndex: 0, widthPt: 595, heightPt: 842, stageX: 216.5, stageY: 20, stageW: 793, stageH: 1122 }],
      signature: 's1',
    };
    const pt = stageToPagePt({ x: 316.5, y: 120 }, snap100);
    expect(pt.pageIndex).toBe(0);
    expect(pt.xPt).toBeCloseTo((100 * 595) / 793, 4);

    // Same PDF point re-projected at 200% zoom and scrolled down 100 px
    const snap200: PdfViewportSnapshot = {
      stageRect: { left: 40, top: 122, width: 1226, height: 753 },
      scrollX: 50,
      scrollY: 100,
      zoom: 2,
      pages: [{ pageIndex: 0, widthPt: 595, heightPt: 842, stageX: -46, stageY: -80, stageW: 1586, stageH: 2244 }],
      signature: 's2',
    };
    const projected = pagePtToStage(pt, snap200);
    expect(projected.x).toBeCloseTo(-46 + 200, 3);
    expect(projected.y).toBeCloseTo(-80 + 200, 3);
  });

  it('rejects invalid calibration inputs', () => {
    const p = { pageIndex: 0, xPt: 5, yPt: 5 };
    expect(calibrateScalePt(p, p, 10, 'm')).toBeNull();
    expect(calibrateScalePt(p, { pageIndex: 0, xPt: 105, yPt: 5 }, 0, 'm')).toBeNull();
    expect(calibrateScalePt(p, { pageIndex: 0, xPt: 105, yPt: 5 }, -5, 'cm')).toBeNull();
  });
});
