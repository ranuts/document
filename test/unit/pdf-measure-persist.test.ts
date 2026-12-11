// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { PDFDict, PDFDocument, PDFName, degrees } from 'pdf-lib';
import { embedMeasurementsInPdf, extractMeasurementsFromPdf } from '../../lib/pdf-measure/pdf-persist';
import type { MeasureScale } from '../../lib/pdf-measure/geometry';
import type { CompletedMeasurement } from '../../lib/pdf-measure/store';

async function createBlankA4Pdf(pageCount = 1): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pageCount; i++) {
    doc.addPage([595, 842]);
  }
  return doc.save();
}

describe('pdf-measure ISO 32000-1 §12.9 persistence', () => {
  it('embeds Line, PolyLine, Polygon, Angle with /Measure & /AP and round-trips cleanly', async () => {
    const basePdf = await createBlankA4Pdf(2);
    const scale: MeasureScale = { unitsPerPt: 0.1, unit: 'm', calibrated: true };
    const items: CompletedMeasurement[] = [
      {
        kind: 'distance',
        points: [
          { pageIndex: 0, xPt: 100, yPt: 120 },
          { pageIndex: 0, xPt: 200, yPt: 120 },
        ],
      },
      {
        kind: 'distance',
        points: [
          { pageIndex: 0, xPt: 50, yPt: 200 },
          { pageIndex: 0, xPt: 100, yPt: 200 },
          { pageIndex: 0, xPt: 100, yPt: 260 },
        ],
      },
      {
        kind: 'area',
        points: [
          { pageIndex: 0, xPt: 100, yPt: 300 },
          { pageIndex: 0, xPt: 200, yPt: 300 },
          { pageIndex: 0, xPt: 200, yPt: 350 },
          { pageIndex: 0, xPt: 100, yPt: 350 },
        ],
      },
      {
        kind: 'angle',
        points: [
          { pageIndex: 1, xPt: 100, yPt: 200 },
          { pageIndex: 1, xPt: 100, yPt: 100 },
          { pageIndex: 1, xPt: 200, yPt: 100 },
        ],
      },
    ];

    const annotatedBytes = await embedMeasurementsInPdf(basePdf, items, scale);

    // Inspect raw PDF annotation dictionaries
    const reloadedDoc = await PDFDocument.load(annotatedBytes);
    const p0Annots = reloadedDoc.getPage(0).node.Annots();
    const p1Annots = reloadedDoc.getPage(1).node.Annots();
    expect(p0Annots?.size()).toBe(3);
    expect(p1Annots?.size()).toBe(1);

    const firstAnnot = reloadedDoc.context.lookup(p0Annots!.get(0), PDFDict);
    expect(firstAnnot.get(PDFName.of('Subtype'))).toEqual(PDFName.of('Line'));
    expect(firstAnnot.get(PDFName.of('IT'))).toEqual(PDFName.of('LineDimension'));
    expect(firstAnnot.get(PDFName.of('Measure'))).toBeDefined();
    expect(firstAnnot.get(PDFName.of('AP'))).toBeDefined();

    // Round-trip extract
    const restored = await extractMeasurementsFromPdf(annotatedBytes);
    expect(restored.scale).not.toBeNull();
    expect(restored.scale?.unit).toBe('m');
    expect(restored.scale?.unitsPerPt).toBeCloseTo(0.1, 5);
    expect(restored.measurements).toHaveLength(4);
    expect(restored.measurements.map((m) => m.kind)).toEqual(['distance', 'distance', 'area', 'angle']);
    expect(restored.measurements[0].points[0]).toEqual({ pageIndex: 0, xPt: 100, yPt: 120 });
    expect(restored.measurements[2].points).toHaveLength(4);
    expect(restored.measurements[3].points[1]).toEqual({ pageIndex: 1, xPt: 100, yPt: 100 });
  });

  it('replaces prior Ranuts annotations on re-save without duplicating', async () => {
    const basePdf = await createBlankA4Pdf(1);
    const scale: MeasureScale = { unitsPerPt: 0.352778, unit: 'mm', calibrated: true, ratio: 1 };
    const first: CompletedMeasurement[] = [
      {
        kind: 'distance',
        points: [
          { pageIndex: 0, xPt: 10, yPt: 10 },
          { pageIndex: 0, xPt: 110, yPt: 10 },
        ],
      },
    ];
    const savedOnce = await embedMeasurementsInPdf(basePdf, first, scale);
    const second: CompletedMeasurement[] = [
      {
        kind: 'distance',
        points: [
          { pageIndex: 0, xPt: 20, yPt: 20 },
          { pageIndex: 0, xPt: 220, yPt: 20 },
        ],
      },
    ];
    const savedTwice = await embedMeasurementsInPdf(savedOnce, second, scale);
    const restored = await extractMeasurementsFromPdf(savedTwice);
    expect(restored.measurements).toHaveLength(1);
    expect(restored.measurements[0].points[0].xPt).toBeCloseTo(20, 3);
    expect(restored.measurements[0].points[1].xPt).toBeCloseTo(220, 3);

    // Clearing all measurements must strip previously persisted Ranuts annotations on save.
    const cleared = await embedMeasurementsInPdf(savedTwice, [], scale);
    const restoredCleared = await extractMeasurementsFromPdf(cleared);
    expect(restoredCleared.measurements).toHaveLength(0);
  });

  it('round-trips accurately across rotated pages (90/180/270) and non-zero CropBox origins', async () => {
    const doc = await PDFDocument.create();
    const rotations = [0, 90, 180, 270];
    for (const angle of rotations) {
      const p = doc.addPage([600, 800]);
      p.setCropBox(50, 40, 500, 700);
      p.setRotation(degrees(angle));
    }
    const basePdf = await doc.save();
    const scale: MeasureScale = { unitsPerPt: 0.25, unit: 'm', calibrated: true };
    const items: CompletedMeasurement[] = rotations.map((_, pageIndex) => ({
      kind: 'distance',
      points: [
        { pageIndex, xPt: 120, yPt: 180 },
        { pageIndex, xPt: 320, yPt: 260 },
      ],
    }));

    const saved = await embedMeasurementsInPdf(basePdf, items, scale);
    const restored = await extractMeasurementsFromPdf(saved);
    expect(restored.measurements).toHaveLength(4);
    for (let i = 0; i < rotations.length; i++) {
      expect(restored.measurements[i].points[0].xPt).toBeCloseTo(120, 3);
      expect(restored.measurements[i].points[0].yPt).toBeCloseTo(180, 3);
      expect(restored.measurements[i].points[1].xPt).toBeCloseTo(320, 3);
      expect(restored.measurements[i].points[1].yPt).toBeCloseTo(260, 3);
    }
  });
});
