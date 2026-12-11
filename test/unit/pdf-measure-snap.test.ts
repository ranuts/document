// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { PageSnapIndex, type PdfOpCodes, extractSnapPointsFromOps } from '../../lib/pdf-measure/snap';

const OPS: PdfOpCodes = {
  save: 10,
  restore: 11,
  transform: 12,
  moveTo: 13,
  lineTo: 14,
  curveTo: 15,
  curveTo2: 16,
  curveTo3: 17,
  closePath: 18,
  rectangle: 19,
  constructPath: 91,
};

describe('pdf-measure vector snap index', () => {
  it('extracts endpoints and midpoints with CTM transform and PDF-to-top-left Y flip', () => {
    const pageH = 842;
    const fnArray = [OPS.save, OPS.transform, OPS.moveTo, OPS.lineTo, OPS.restore];
    const argsArray = [
      [],
      [1, 0, 0, 1, 50, 100], // translate +50, +100
      [10, 20], // -> PDF (60, 120) -> top-left (60, 722)
      [110, 20], // -> PDF (160, 120) -> top-left (160, 722), midpoint (110, 722)
      [],
    ];

    const pts = extractSnapPointsFromOps(fnArray, argsArray, OPS, 0, pageH);
    const index = new PageSnapIndex(pts);

    const ep = index.findNearest(62, 720, 8);
    expect(ep).toMatchObject({ kind: 'endpoint', xPt: 60, yPt: 722 });

    const mp = index.findNearest(111, 721, 8);
    expect(mp).toMatchObject({ kind: 'midpoint', xPt: 110, yPt: 722 });

    expect(index.findNearest(300, 300, 8)).toBeNull();
  });

  it('supports PDF.js v5/v6 compact DrawOPS Float32Array constructPath encoding and prefers endpoints over midpoints', () => {
    const pageH = 500;
    // DrawOPS: 0=moveTo, 1=lineTo, 4=closePath
    // Segment from PDF (100, 100) to (110, 100) -> top-left (100, 400) to (110, 400), midpoint (105, 400)
    // Querying at (103, 400) within radius 8 should prefer endpoint (100, 400) over midpoint (105, 400)!
    const compactBuf = new Float32Array([0, 100, 100, 1, 110, 100, 1, 110, 110, 1, 100, 110, 4]);
    const pts = extractSnapPointsFromOps([OPS.constructPath], [[20, [compactBuf], null]], OPS, 0, pageH);
    const index = new PageSnapIndex(pts);

    const hit = index.findNearest(103, 400, 8);
    expect(hit).toMatchObject({ kind: 'endpoint', xPt: 100, yPt: 400 });

    const midHit = index.findNearest(105, 400, 3);
    expect(midHit).toMatchObject({ kind: 'midpoint', xPt: 105, yPt: 400 });
  });

  it('applies viewportTransform for rotated and cropped pages', () => {
    // Simulated 90° CW rotated page with CropBox (50, 40, 500, 700):
    // visual x = pdfY - 40, visual y = pdfX - 50 -> matrix [0, 1, 1, 0, -40, -50]
    const pts = extractSnapPointsFromOps(
      [OPS.moveTo, OPS.lineTo],
      [
        [150, 240], // visual (200, 100)
        [150, 440], // visual (400, 100), midpoint (300, 100)
      ],
      OPS,
      0,
      700,
      [0, 1, 1, 0, -40, -50],
    );
    const index = new PageSnapIndex(pts);
    expect(index.findNearest(201, 99, 5)).toMatchObject({ kind: 'endpoint', xPt: 200, yPt: 100 });
    expect(index.findNearest(300, 101, 5)).toMatchObject({ kind: 'midpoint', xPt: 300, yPt: 100 });
  });
});
