import { Svg } from '@alixex/ranview';
import {
  type MeasurePoint,
  type MeasureScale,
  type PagePoint,
  angleDegreesPt,
  distance2D,
  distancePt,
  formatAngleDeg,
  formatAreaPt2,
  formatDistancePt,
  polygonAreaPt2,
  polylineLengthPt,
} from './geometry';
import { type PdfViewportSnapshot, pagePtToStage } from './viewport';
import type { SnapPoint } from './snap';

export type RenderableMeasureKind = 'distance' | 'area' | 'angle' | 'calibrate';

export function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number>,
  text?: string,
): SVGElementTagNameMap[K] {
  const builder = Svg(tag);
  for (const [k, v] of Object.entries(attrs)) builder.attr(k, String(v));
  if (text !== undefined) builder.text(text);
  return builder.build() as unknown as SVGElementTagNameMap[K];
}

export function drawPill(svg: SVGSVGElement, x: number, y: number, text: string, bg = '#2563eb', fontSize = 11): void {
  const padX = fontSize <= 10 ? 4 : 6;
  const width = Math.max(34, text.length * (fontSize * 0.62) + padX * 2);
  const height = fontSize <= 10 ? 17 : 20;
  const g = svgEl('g', {});
  g.append(
    svgEl('rect', {
      x: x - width / 2,
      y: y - height / 2,
      width,
      height,
      rx: 5,
      fill: bg,
      opacity: 0.94,
    }),
    svgEl(
      'text',
      {
        x,
        y: y + (fontSize <= 10 ? 3.5 : 4),
        'text-anchor': 'middle',
        fill: '#ffffff',
        'font-size': fontSize,
        'font-family': 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
      },
      text,
    ),
  );
  svg.append(g);
}

export function drawSegmentLengths(
  svg: SVGSVGElement,
  pagePts: readonly PagePoint[],
  screenPts: readonly MeasurePoint[],
  closed: boolean,
  color: string,
  scale: MeasureScale,
  centroid?: MeasurePoint,
): void {
  const count = closed ? pagePts.length : pagePts.length - 1;
  for (let i = 0; i < count; i++) {
    const next = (i + 1) % pagePts.length;
    const sA = screenPts[i];
    const sB = screenPts[next];
    const segScreenLen = distance2D(sA, sB);
    if (segScreenLen < 64) continue;
    const mx = (sA.x + sB.x) / 2;
    const my = (sA.y + sB.y) / 2;
    let nx = -(sB.y - sA.y) / segScreenLen;
    let ny = (sB.x - sA.x) / segScreenLen;
    if (centroid && (mx - centroid.x) * nx + (my - centroid.y) * ny < 0) {
      nx = -nx;
      ny = -ny;
    }
    drawPill(
      svg,
      mx + nx * 16,
      my + ny * 16,
      formatDistancePt(distancePt(pagePts[i], pagePts[next]), scale),
      color,
      10,
    );
  }
}

export function drawShape(
  svg: SVGSVGElement,
  kind: RenderableMeasureKind,
  pagePts: readonly PagePoint[],
  snap: PdfViewportSnapshot,
  scale: MeasureScale,
  isDraft: boolean,
  isSelected = false,
): void {
  if (pagePts.length === 0) return;
  if (snap.pages.length > 0 && !snap.pages.some((p) => p.pageIndex === pagePts[0].pageIndex)) return;
  const pts = pagePts.map((p) => pagePtToStage(p, snap));
  const color =
    kind === 'calibrate' ? '#f59e0b' : kind === 'area' ? '#10b981' : kind === 'angle' ? '#a855f7' : '#3b82f6';
  const strokeW = isSelected ? 3 : 2;

  if (kind === 'area' && pts.length >= 3) {
    svg.append(
      svgEl('polygon', {
        points: pts.map((p) => `${p.x},${p.y}`).join(' '),
        fill: color,
        'fill-opacity': isSelected ? 0.28 : isDraft ? 0.14 : 0.2,
        stroke: color,
        'stroke-width': strokeW,
        'stroke-dasharray': isDraft ? '5 4' : 'none',
      }),
    );
    const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
    const cy = pts.reduce((s, p) => s + p.y, 0) / pts.length;
    drawSegmentLengths(svg, pagePts, pts, true, 'rgba(17, 17, 19, 0.82)', scale, { x: cx, y: cy });
    drawPill(svg, cx, cy, formatAreaPt2(polygonAreaPt2(pagePts), scale), '#059669');
  } else if (kind === 'angle' && pts.length >= 2) {
    svg.append(
      svgEl('polyline', {
        points: pts.map((p) => `${p.x},${p.y}`).join(' '),
        fill: 'none',
        stroke: color,
        'stroke-width': strokeW,
        'stroke-dasharray': isDraft ? '5 4' : 'none',
      }),
    );
    if (pts.length >= 3) {
      const deg = angleDegreesPt(pagePts[0], pagePts[1], pagePts[2]);
      if (deg !== null) {
        const v = pts[1];
        const a1 = Math.atan2(pts[0].y - v.y, pts[0].x - v.x);
        const a2 = Math.atan2(pts[2].y - v.y, pts[2].x - v.x);
        const r = Math.min(26, distance2D(v, pts[0]) * 0.4, distance2D(v, pts[2]) * 0.4);
        if (r > 6) {
          let diff = a2 - a1;
          while (diff > Math.PI) diff -= Math.PI * 2;
          while (diff < -Math.PI) diff += Math.PI * 2;
          const sweep = diff >= 0 ? 1 : 0;
          const sx = v.x + Math.cos(a1) * r;
          const sy = v.y + Math.sin(a1) * r;
          const ex = v.x + Math.cos(a2) * r;
          const ey = v.y + Math.sin(a2) * r;
          svg.append(
            svgEl('path', {
              d: `M ${sx} ${sy} A ${r} ${r} 0 0 ${sweep} ${ex} ${ey}`,
              fill: 'none',
              stroke: color,
              'stroke-width': 1.5,
            }),
          );
          const mid = a1 + diff / 2;
          drawPill(svg, v.x + Math.cos(mid) * (r + 22), v.y + Math.sin(mid) * (r + 22), formatAngleDeg(deg), '#7e22ce');
        } else {
          drawPill(svg, v.x, v.y - 18, formatAngleDeg(deg), '#7e22ce');
        }
      }
    }
  } else if (pts.length >= 2) {
    svg.append(
      svgEl('polyline', {
        points: pts.map((p) => `${p.x},${p.y}`).join(' '),
        fill: 'none',
        stroke: color,
        'stroke-width': strokeW,
        'stroke-dasharray': isDraft ? '5 4' : 'none',
      }),
    );
    if (kind === 'calibrate') {
      const midX = (pts[0].x + pts[1].x) / 2;
      const midY = (pts[0].y + pts[1].y) / 2 - 14;
      drawPill(svg, midX, midY, `${distance2D(pts[0], pts[1]).toFixed(1)} px`, '#d97706');
    } else {
      if (pts.length > 2) {
        drawSegmentLengths(svg, pagePts, pts, false, 'rgba(17, 17, 19, 0.82)', scale);
      }
      const last = pts[pts.length - 1];
      const prev = pts[pts.length - 2];
      const total = formatDistancePt(polylineLengthPt(pagePts), scale);
      drawPill(
        svg,
        pts.length > 2 ? last.x : (prev.x + last.x) / 2,
        (pts.length > 2 ? last.y : (prev.y + last.y) / 2) - 16,
        pts.length > 2 ? `Total ${total}` : total,
        '#2563eb',
      );
    }
  }

  for (const p of pts) {
    svg.append(
      svgEl('circle', {
        cx: p.x,
        cy: p.y,
        r: isSelected ? 5 : 4,
        fill: '#ffffff',
        stroke: color,
        'stroke-width': 2,
      }),
    );
  }
}

export function drawSnapMarker(svg: SVGSVGElement, activeSnap: SnapPoint, snap: PdfViewportSnapshot): void {
  const sp = pagePtToStage(activeSnap, snap);
  if (activeSnap.kind === 'endpoint') {
    svg.append(
      svgEl('rect', {
        x: sp.x - 5,
        y: sp.y - 5,
        width: 10,
        height: 10,
        fill: 'rgba(6, 182, 212, 0.22)',
        stroke: '#06b6d4',
        'stroke-width': 2,
      }),
    );
  } else {
    svg.append(
      svgEl('polygon', {
        points: `${sp.x},${sp.y - 6} ${sp.x + 6},${sp.y} ${sp.x},${sp.y + 6} ${sp.x - 6},${sp.y}`,
        fill: 'rgba(245, 158, 11, 0.22)',
        stroke: '#f59e0b',
        'stroke-width': 2,
      }),
    );
  }
}
