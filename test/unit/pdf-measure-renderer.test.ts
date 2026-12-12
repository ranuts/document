// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { Svg } from '@alixex/ranview';
import { createScaleFromRatio, type PagePoint } from '../../lib/pdf-measure/geometry';
import { drawShape, drawSnapMarker } from '../../lib/pdf-measure/renderer';
import { createMeasureLoupe } from '../../lib/pdf-measure/loupe';
import type { PdfViewportSnapshot } from '../../lib/pdf-measure/viewport';

const SNAP: PdfViewportSnapshot = {
  stageRect: { left: 0, top: 0, width: 800, height: 1000 },
  zoom: 1,
  scrollX: 0,
  scrollY: 0,
  signature: 'test-snap',
  pages: [
    {
      pageIndex: 0,
      stageX: 0,
      stageY: 0,
      stageW: 600,
      stageH: 800,
      widthPt: 600,
      heightPt: 800,
    },
  ],
};

function makeSvg(): SVGSVGElement {
  return Svg('svg').build() as unknown as SVGSVGElement;
}

describe('lib/pdf-measure/renderer & loupe', () => {
  const scale = createScaleFromRatio(1, 'mm');

  it('draws distance polyline, vertices, and label pill', () => {
    const svg = makeSvg();
    const pts: PagePoint[] = [
      { pageIndex: 0, xPt: 0, yPt: 0 },
      { pageIndex: 0, xPt: 72, yPt: 0 },
    ];
    drawShape(svg, 'distance', pts, SNAP, scale, false);
    expect(svg.querySelectorAll('polyline')).toHaveLength(1);
    expect(svg.querySelectorAll('circle')).toHaveLength(2);
    expect(svg.querySelector('text')?.textContent).toBe('25.40 mm');
  });

  it('draws multi-segment distance with per-segment labels and Total pill', () => {
    const svg = makeSvg();
    const pts: PagePoint[] = [
      { pageIndex: 0, xPt: 0, yPt: 0 },
      { pageIndex: 0, xPt: 100, yPt: 0 },
      { pageIndex: 0, xPt: 100, yPt: 100 },
    ];
    drawShape(svg, 'distance', pts, SNAP, scale, false);
    const labels = Array.from(svg.querySelectorAll('text')).map((el) => el.textContent);
    expect(labels.some((t) => t?.startsWith('Total '))).toBe(true);
    expect(labels.length).toBeGreaterThanOrEqual(3);
  });

  it('draws area polygon with centroid area pill and segment labels', () => {
    const svg = makeSvg();
    const pts: PagePoint[] = [
      { pageIndex: 0, xPt: 0, yPt: 0 },
      { pageIndex: 0, xPt: 100, yPt: 0 },
      { pageIndex: 0, xPt: 100, yPt: 100 },
      { pageIndex: 0, xPt: 0, yPt: 100 },
    ];
    drawShape(svg, 'area', pts, SNAP, scale, false, true);
    const poly = svg.querySelector('polygon');
    expect(poly).not.toBeNull();
    expect(poly?.getAttribute('stroke-width')).toBe('3');
    expect(svg.querySelectorAll('circle')).toHaveLength(4);
  });

  it('draws angle polyline, arc path, and degree pill', () => {
    const svg = makeSvg();
    const pts: PagePoint[] = [
      { pageIndex: 0, xPt: 100, yPt: 0 },
      { pageIndex: 0, xPt: 0, yPt: 0 },
      { pageIndex: 0, xPt: 0, yPt: 100 },
    ];
    drawShape(svg, 'angle', pts, SNAP, scale, false);
    expect(svg.querySelectorAll('polyline')).toHaveLength(1);
    expect(svg.querySelectorAll('path')).toHaveLength(1);
    expect(svg.querySelector('text')?.textContent).toBe('90.0°');
  });

  it('draws calibrate segment with pixel length pill', () => {
    const svg = makeSvg();
    const pts: PagePoint[] = [
      { pageIndex: 0, xPt: 0, yPt: 0 },
      { pageIndex: 0, xPt: 100, yPt: 0 },
    ];
    drawShape(svg, 'calibrate', pts, SNAP, scale, false);
    expect(svg.querySelector('text')?.textContent).toBe('100.0 px');
  });

  it('draws endpoint rect and midpoint diamond snap markers', () => {
    const svg = makeSvg();
    drawSnapMarker(svg, { kind: 'endpoint', pageIndex: 0, xPt: 50, yPt: 50 }, SNAP);
    drawSnapMarker(svg, { kind: 'midpoint', pageIndex: 0, xPt: 100, yPt: 100 }, SNAP);
    expect(svg.querySelectorAll('rect')).toHaveLength(1);
    expect(svg.querySelectorAll('polygon')).toHaveLength(1);
  });

  it('creates a loupe canvas that hides cleanly when no viewer canvas is available', () => {
    const loupe = createMeasureLoupe();
    expect(loupe.el.className).toBe('pdf-measure-loupe');
    expect(loupe.el.width).toBe(112);
    loupe.update({ clientX: 50, clientY: 50 } as PointerEvent, null, SNAP, {
      left: 0,
      top: 0,
      width: 800,
      height: 1000,
      right: 800,
      bottom: 1000,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    expect(loupe.el.style.display).toBe('none');
    loupe.hide();
    expect(loupe.el.style.display).toBe('none');
  });
});
