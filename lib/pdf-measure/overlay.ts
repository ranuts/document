import { markDocumentDirty } from '../unsaved-guard';
import { getReadonlyMode } from '../onlyoffice/readonly';
import {
  MEASURE_UNITS,
  type MeasurePoint,
  type MeasureScale,
  type MeasureUnit,
  type PagePoint,
  SCALE_RATIOS,
  angleDegreesPt,
  calibrateScalePt,
  convertScaleUnit,
  createScaleFromRatio,
  distance2D,
  distancePt,
  formatAngleDeg,
  formatAreaPt2,
  formatDistancePt,
  polygonAreaPt2,
  polygonPerimeterPt,
  polylineLengthPt,
  snapAnglePoint,
} from './geometry';
import {
  type PdfViewportSnapshot,
  forwardWheelToEditor,
  getPdfViewerCanvas,
  pagePtToStage,
  readPdfViewportSnapshot,
  stageToPagePt,
} from './viewport';
import {
  type CompletedMeasurement,
  getPdfMeasureSession,
  readCurrentPdfSourceBytes,
  subscribePdfMeasureSession,
  updatePdfMeasureSession,
} from './store';
import type { SnapPoint } from './snap';

export type MeasureToolMode = 'distance' | 'area' | 'angle' | 'calibrate';

interface VectorSnapProvider {
  findSnap(pageIndex: number, xPt: number, yPt: number, radiusPt: number): SnapPoint | null;
  ensurePage(pageIndex: number): void;
  dispose(): void;
}

export interface PdfMeasureOverlayController {
  open(): void;
  close(): void;
  isOpen(): boolean;
  dispose(): void;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const STYLE_ID = 'pdf-measure-overlay-styles';

const OVERLAY_CSS = `
.pdf-measure-root {
  position: fixed;
  inset: 0;
  z-index: 9500;
  pointer-events: none;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
}
.pdf-measure-stage {
  position: fixed;
  pointer-events: auto;
  cursor: crosshair;
  touch-action: none;
  user-select: none;
  overflow: hidden;
}
.pdf-measure-stage.is-panning {
  pointer-events: none;
  cursor: grab;
}
.pdf-measure-svg {
  width: 100%;
  height: 100%;
  display: block;
}
.pdf-measure-bar {
  position: fixed;
  top: 64px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 9510;
  pointer-events: auto;
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  gap: 5px;
  padding: 5px 8px;
  border-radius: 10px;
  background: rgba(17, 17, 19, 0.92);
  color: #f4f4f5;
  border: 1px solid rgba(255, 255, 255, 0.14);
  box-shadow: 0 8px 28px rgba(0, 0, 0, 0.28);
  backdrop-filter: blur(10px);
  font-size: 12px;
  max-width: calc(100vw - 24px);
  overflow-x: auto;
}
.pdf-measure-btn {
  appearance: none;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(255, 255, 255, 0.06);
  color: #e4e4e7;
  border-radius: 6px;
  padding: 4px 8px;
  font-size: 12px;
  line-height: 1.3;
  cursor: pointer;
  white-space: nowrap;
}
.pdf-measure-btn:hover {
  background: rgba(255, 255, 255, 0.14);
}
.pdf-measure-btn[aria-pressed="true"] {
  background: #2563eb;
  border-color: #3b82f6;
  color: #ffffff;
}
.pdf-measure-select,
.pdf-measure-input {
  background: rgba(255, 255, 255, 0.08);
  color: #f4f4f5;
  border: 1px solid rgba(255, 255, 255, 0.18);
  border-radius: 6px;
  padding: 4px 6px;
  font-size: 12px;
}
.pdf-measure-input {
  width: 70px;
}
.pdf-measure-sep {
  width: 1px;
  height: 18px;
  background: rgba(255, 255, 255, 0.16);
  margin: 0 2px;
  flex-shrink: 0;
}
.pdf-measure-readout {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
  color: #93c5fd;
  padding: 0 4px;
  white-space: nowrap;
}
.pdf-measure-hint {
  position: fixed;
  bottom: 14px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 9510;
  pointer-events: none;
  padding: 5px 12px;
  border-radius: 999px;
  background: rgba(17, 17, 19, 0.86);
  color: #d4d4d8;
  font-size: 12px;
  white-space: nowrap;
  max-width: calc(100vw - 24px);
  overflow: hidden;
  text-overflow: ellipsis;
}
.pdf-measure-loupe {
  position: fixed;
  z-index: 9505;
  pointer-events: none;
  width: 112px;
  height: 112px;
  border-radius: 50%;
  border: 2px solid #2563eb;
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.32), inset 0 0 0 1px rgba(255, 255, 255, 0.25);
  background: #ffffff;
  display: none;
}
`;

function ensureStyles(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = OVERLAY_CSS;
  document.head.append(style);
}

function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number>,
  text?: string,
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  if (text !== undefined) el.textContent = text;
  return el;
}

export function createPdfMeasureOverlay(onVisibilityChange?: (open: boolean) => void): PdfMeasureOverlayController {
  ensureStyles();

  let opened = false;
  let disposed = false;
  let mode: MeasureToolMode = 'distance';
  const initialSession = getPdfMeasureSession();
  let lastSessionId = initialSession.sessionId;
  let scale: MeasureScale = initialSession.scale;
  let activePoints: PagePoint[] = [];
  let cursorPoint: PagePoint | null = null;
  let completed: CompletedMeasurement[] = [...initialSession.measurements];
  let pendingCalibration: [PagePoint, PagePoint] | null = null;
  let snapshot: PdfViewportSnapshot | null = null;
  let rafId = 0;
  let snapEnabled = true;
  let activeSnap: SnapPoint | null = null;
  let snapProvider: VectorSnapProvider | null = null;
  let snapSessionId = -1;
  let snapInitRequestId = 0;

  const syncToSession = (dirty = true) => {
    const shouldDirty = dirty && !getReadonlyMode();
    updatePdfMeasureSession({ measurements: [...completed], scale }, shouldDirty);
    if (shouldDirty) markDocumentDirty();
  };

  const disposeSnapProvider = () => {
    snapInitRequestId += 1;
    snapProvider?.dispose();
    snapProvider = null;
    snapSessionId = -1;
  };

  const ensurePdfAssetsLoaded = () => {
    const sess = getPdfMeasureSession();
    const targetSessionId = sess.sessionId;
    const needsLoadMeasures = !sess.loadedFromPdf;
    const needsSnap = snapEnabled && snapSessionId !== targetSessionId;
    if (!needsLoadMeasures && !needsSnap) return;

    const reqId = needsSnap ? ++snapInitRequestId : snapInitRequestId;
    void (async () => {
      try {
        const bytes = await readCurrentPdfSourceBytes();
        if (!bytes || disposed || getPdfMeasureSession().sessionId !== targetSessionId) return;

        if (needsLoadMeasures) {
          updatePdfMeasureSession({ loadedFromPdf: true });
          const { extractMeasurementsFromPdf } = await import('./pdf-persist');
          if (disposed || getPdfMeasureSession().sessionId !== targetSessionId) return;
          const extracted = await extractMeasurementsFromPdf(bytes);
          if (disposed || getPdfMeasureSession().sessionId !== targetSessionId) return;
          if (extracted.scale && !scale.calibrated) {
            scale = extracted.scale;
            unitSelect.value = scale.unit;
          }
          if (extracted.measurements.length > 0 && completed.length === 0) {
            completed = extracted.measurements;
            updatePdfMeasureSession({
              measurements: [...completed],
              scale,
              hadPersistedAnnotations: true,
            });
            if (opened) render();
          }
        }

        if (needsSnap && snapEnabled && reqId === snapInitRequestId) {
          const { createPdfVectorSnapProvider } = await import('./snap');
          if (
            disposed ||
            !snapEnabled ||
            reqId !== snapInitRequestId ||
            getPdfMeasureSession().sessionId !== targetSessionId
          ) {
            return;
          }
          const provider = await createPdfVectorSnapProvider(bytes);
          if (
            disposed ||
            !snapEnabled ||
            reqId !== snapInitRequestId ||
            getPdfMeasureSession().sessionId !== targetSessionId
          ) {
            provider.dispose();
            return;
          }
          snapProvider?.dispose();
          snapProvider = provider;
          snapSessionId = targetSessionId;
          if (snapshot?.pages.length) {
            snapProvider.ensurePage(snapshot.pages[0].pageIndex);
          }
        }
      } catch {
        /* Ignore unreadable PDFs; manual measurement still works normally. */
      }
    })();
  };

  const unsubscribeSession = subscribePdfMeasureSession((sess) => {
    if (sess.sessionId !== lastSessionId) {
      lastSessionId = sess.sessionId;
      completed = [...sess.measurements];
      scale = sess.scale;
      unitSelect.value = scale.unit;
      activePoints = [];
      cursorPoint = null;
      pendingCalibration = null;
      activeSnap = null;
      disposeSnapProvider();
      if (opened) close();
    }
  });

  const root = document.createElement('div');
  root.className = 'pdf-measure-root';
  root.hidden = true;

  const stage = document.createElement('div');
  stage.className = 'pdf-measure-stage';
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'pdf-measure-svg');
  stage.append(svg);

  const bar = document.createElement('div');
  bar.className = 'pdf-measure-bar';
  bar.tabIndex = -1;
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', 'PDF measurement tools');

  const mkBtn = (label: string) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'pdf-measure-btn';
    b.textContent = label;
    return b;
  };

  const btnDistance = mkBtn('Distance');
  const btnArea = mkBtn('Area');
  const btnAngle = mkBtn('Angle');
  const btnCalibrate = mkBtn('Calibrate');
  const btnSnap = mkBtn('Snap');
  btnSnap.title = 'Snap to PDF vector endpoints & midpoints';
  btnSnap.setAttribute('aria-pressed', 'true');

  const ratioSelect = document.createElement('select');
  ratioSelect.className = 'pdf-measure-select pdf-measure-ratio';
  ratioSelect.setAttribute('aria-label', 'Drawing scale preset');
  for (const r of SCALE_RATIOS) {
    const opt = document.createElement('option');
    opt.value = String(r);
    opt.textContent = r === 1 ? '1:1' : `1:${r}`;
    ratioSelect.append(opt);
  }
  const customOpt = document.createElement('option');
  customOpt.value = 'custom';
  customOpt.textContent = 'Custom';
  customOpt.disabled = true;
  ratioSelect.append(customOpt);
  ratioSelect.value = '1';

  const unitSelect = document.createElement('select');
  unitSelect.className = 'pdf-measure-select';
  unitSelect.setAttribute('aria-label', 'Measurement unit');
  for (const u of MEASURE_UNITS) {
    const opt = document.createElement('option');
    opt.value = u;
    opt.textContent = u;
    unitSelect.append(opt);
  }
  unitSelect.value = scale.unit;

  const calWrap = document.createElement('span');
  calWrap.style.cssText = 'display:none;align-items:center;gap:4px;';
  const calInput = document.createElement('input');
  calInput.type = 'number';
  calInput.min = '0.0001';
  calInput.step = 'any';
  calInput.placeholder = 'Length';
  calInput.className = 'pdf-measure-input';
  calInput.setAttribute('aria-label', 'Known reference length');
  const calApply = mkBtn('Apply');
  calWrap.append(calInput, calApply);

  const readout = document.createElement('span');
  readout.className = 'pdf-measure-readout';

  const btnUndo = mkBtn('Undo');
  const btnClear = mkBtn('Clear');
  const btnCopy = mkBtn('Copy');
  const btnClose = mkBtn('Done');

  const sep1 = document.createElement('span');
  sep1.className = 'pdf-measure-sep';
  const sep2 = document.createElement('span');
  sep2.className = 'pdf-measure-sep';

  bar.append(
    btnDistance,
    btnArea,
    btnAngle,
    btnCalibrate,
    btnSnap,
    ratioSelect,
    unitSelect,
    calWrap,
    sep1,
    readout,
    sep2,
    btnUndo,
    btnClear,
    btnCopy,
    btnClose,
  );

  const loupe = document.createElement('canvas');
  loupe.className = 'pdf-measure-loupe';
  loupe.width = 112;
  loupe.height = 112;
  const loupeCtx = loupe.getContext('2d');

  const hint = document.createElement('div');
  hint.className = 'pdf-measure-hint';

  root.append(stage, loupe, bar, hint);

  const syncStageBounds = (snap: PdfViewportSnapshot | null) => {
    const rect = snap?.stageRect ?? { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
    stage.style.left = `${rect.left}px`;
    stage.style.top = `${rect.top}px`;
    stage.style.width = `${rect.width}px`;
    stage.style.height = `${rect.height}px`;
    svg.setAttribute('viewBox', `0 0 ${Math.max(1, rect.width)} ${Math.max(1, rect.height)}`);
  };

  const drawPill = (x: number, y: number, text: string, bg = '#2563eb', fontSize = 11) => {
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
        rx: 4,
        fill: bg,
        opacity: 0.92,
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
  };

  const drawSegmentLengths = (
    pagePts: readonly PagePoint[],
    screenPts: readonly MeasurePoint[],
    closed: boolean,
    color: string,
    centroid?: MeasurePoint,
  ) => {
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
      // Push polygon edge labels outward away from the centroid so they never collide with the center area pill.
      if (centroid && (mx - centroid.x) * nx + (my - centroid.y) * ny < 0) {
        nx = -nx;
        ny = -ny;
      }
      drawPill(mx + nx * 16, my + ny * 16, formatDistancePt(distancePt(pagePts[i], pagePts[next]), scale), color, 10);
    }
  };

  const drawShape = (
    kind: 'distance' | 'area' | 'angle' | 'calibrate',
    pagePts: readonly PagePoint[],
    snap: PdfViewportSnapshot,
    isDraft: boolean,
  ) => {
    if (pagePts.length === 0) return;
    if (snap.pages.length > 0 && !snap.pages.some((p) => p.pageIndex === pagePts[0].pageIndex)) return;
    const pts = pagePts.map((p) => pagePtToStage(p, snap));
    const color =
      kind === 'calibrate' ? '#f59e0b' : kind === 'area' ? '#10b981' : kind === 'angle' ? '#a855f7' : '#3b82f6';

    if (kind === 'area' && pts.length >= 3) {
      svg.append(
        svgEl('polygon', {
          points: pts.map((p) => `${p.x},${p.y}`).join(' '),
          fill: color,
          'fill-opacity': isDraft ? 0.14 : 0.2,
          stroke: color,
          'stroke-width': 2,
          'stroke-dasharray': isDraft ? '5 4' : 'none',
        }),
      );
      const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
      const cy = pts.reduce((s, p) => s + p.y, 0) / pts.length;
      drawSegmentLengths(pagePts, pts, true, 'rgba(17, 17, 19, 0.82)', { x: cx, y: cy });
      drawPill(cx, cy, formatAreaPt2(polygonAreaPt2(pagePts), scale), '#059669');
    } else if (kind === 'angle' && pts.length >= 2) {
      svg.append(
        svgEl('polyline', {
          points: pts.map((p) => `${p.x},${p.y}`).join(' '),
          fill: 'none',
          stroke: color,
          'stroke-width': 2,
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
            drawPill(v.x + Math.cos(mid) * (r + 22), v.y + Math.sin(mid) * (r + 22), formatAngleDeg(deg), '#7e22ce');
          } else {
            drawPill(v.x, v.y - 18, formatAngleDeg(deg), '#7e22ce');
          }
        }
      }
    } else if (pts.length >= 2) {
      svg.append(
        svgEl('polyline', {
          points: pts.map((p) => `${p.x},${p.y}`).join(' '),
          fill: 'none',
          stroke: color,
          'stroke-width': 2,
          'stroke-dasharray': isDraft ? '5 4' : 'none',
        }),
      );
      if (kind === 'calibrate') {
        const midX = (pts[0].x + pts[1].x) / 2;
        const midY = (pts[0].y + pts[1].y) / 2 - 14;
        drawPill(midX, midY, `${distance2D(pts[0], pts[1]).toFixed(1)} px`, '#d97706');
      } else {
        if (pts.length > 2) {
          drawSegmentLengths(pagePts, pts, false, 'rgba(17, 17, 19, 0.82)');
        }
        const last = pts[pts.length - 1];
        const prev = pts[pts.length - 2];
        const total = formatDistancePt(polylineLengthPt(pagePts), scale);
        drawPill(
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
          r: 4,
          fill: '#ffffff',
          stroke: color,
          'stroke-width': 2,
        }),
      );
    }
  };

  const render = () => {
    const snap = snapshot ?? readPdfViewportSnapshot();
    if (!snap) return;
    snapshot = snap;
    svg.innerHTML = '';

    for (const item of completed) {
      drawShape(item.kind, item.points, snap, false);
    }

    if (pendingCalibration) {
      drawShape('calibrate', pendingCalibration, snap, false);
    }

    const previewPts = cursorPoint && activePoints.length > 0 ? [...activePoints, cursorPoint] : activePoints;
    if (previewPts.length > 0) {
      drawShape(mode, previewPts, snap, true);
    }

    if (activeSnap) {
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

    btnDistance.setAttribute('aria-pressed', String(mode === 'distance'));
    btnArea.setAttribute('aria-pressed', String(mode === 'area'));
    btnAngle.setAttribute('aria-pressed', String(mode === 'angle'));
    btnCalibrate.setAttribute('aria-pressed', String(mode === 'calibrate'));
    btnSnap.setAttribute('aria-pressed', String(snapEnabled));
    calWrap.style.display = pendingCalibration ? 'inline-flex' : 'none';
    ratioSelect.value = scale.ratio ? String(scale.ratio) : 'custom';

    const scaleTag = scale.ratio
      ? `${scale.ratio === 1 ? '1:1' : `1:${scale.ratio}`} (${scale.unit})`
      : `Calibrated (${scale.unit})`;

    if (previewPts.length >= 2 && mode === 'distance') {
      readout.textContent = `${formatDistancePt(polylineLengthPt(previewPts), scale)} · ${scaleTag}`;
    } else if (previewPts.length >= 3 && mode === 'area') {
      readout.textContent = `${formatAreaPt2(polygonAreaPt2(previewPts), scale)} · P: ${formatDistancePt(
        polygonPerimeterPt(previewPts),
        scale,
      )}`;
    } else if (previewPts.length >= 3 && mode === 'angle') {
      const deg = angleDegreesPt(previewPts[0], previewPts[1], previewPts[2]);
      readout.textContent = `${deg !== null ? formatAngleDeg(deg) : '0°'} · ${scaleTag}`;
    } else if (completed.length > 0) {
      const last = completed[completed.length - 1];
      let summary = '';
      if (last.kind === 'area') {
        summary = formatAreaPt2(polygonAreaPt2(last.points), scale);
      } else if (last.kind === 'angle') {
        const deg = angleDegreesPt(last.points[0], last.points[1], last.points[2]);
        summary = deg !== null ? formatAngleDeg(deg) : '0°';
      } else {
        summary = formatDistancePt(polylineLengthPt(last.points), scale);
      }
      readout.textContent = `${summary} · ${scaleTag}`;
    } else {
      readout.textContent = `${scaleTag} · ${Math.round(snap.zoom * 100)}%`;
    }

    hint.textContent =
      mode === 'calibrate'
        ? pendingCalibration
          ? 'Enter the known length above and click Apply'
          : 'Click 2 points along a known reference dimension · Hold Shift to snap 45°'
        : mode === 'angle'
          ? 'Click 3 points (ray A → vertex → ray B) · Hold Shift to snap 45° · Esc to exit'
          : mode === 'area'
            ? 'Click 3+ vertices · Double-click or Enter to close · Shift snaps 45° · Scroll or hold Space to pan'
            : 'Click 2+ points · Double-click or Enter to finish · Shift snaps 45° · Scroll or hold Space to pan';
  };

  const watchViewport = () => {
    if (!opened) return;
    const next = readPdfViewportSnapshot();
    if (next && next.signature !== snapshot?.signature) {
      snapshot = next;
      syncStageBounds(next);
      render();
    }
    rafId = window.requestAnimationFrame(watchViewport);
  };

  const finishActive = () => {
    if (mode === 'distance' && activePoints.length >= 2) {
      completed.push({ kind: 'distance', points: [...activePoints] });
      activePoints = [];
      cursorPoint = null;
      syncToSession();
      render();
    } else if (mode === 'area' && activePoints.length >= 3) {
      completed.push({ kind: 'area', points: [...activePoints] });
      activePoints = [];
      cursorPoint = null;
      syncToSession();
      render();
    } else if (mode === 'angle' && activePoints.length >= 3) {
      completed.push({ kind: 'angle', points: activePoints.slice(0, 3) });
      activePoints = [];
      cursorPoint = null;
      syncToSession();
      render();
    }
  };

  const setMode = (next: MeasureToolMode) => {
    finishActive();
    mode = next;
    activePoints = [];
    cursorPoint = null;
    if (next !== 'calibrate') pendingCalibration = null;
    render();
  };

  const hideLoupe = () => {
    loupe.style.display = 'none';
  };

  const updateLoupe = (ev: PointerEvent, snapped: SnapPoint | null) => {
    if (!loupeCtx || !snapshot || !opened || stage.classList.contains('is-panning')) {
      hideLoupe();
      return;
    }
    const viewerCanvas = getPdfViewerCanvas();
    if (!viewerCanvas || viewerCanvas.width === 0 || viewerCanvas.height === 0) {
      hideLoupe();
      return;
    }
    const rect = stage.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      hideLoupe();
      return;
    }
    const localPt = snapped
      ? pagePtToStage(snapped, snapshot)
      : { x: ev.clientX - rect.left, y: ev.clientY - rect.top };
    const scaleX = viewerCanvas.width / rect.width;
    const scaleY = viewerCanvas.height / rect.height;
    const zoomFactor = 4;
    const size = loupe.width;
    const srcW = (size / zoomFactor) * scaleX;
    const srcH = (size / zoomFactor) * scaleY;
    const srcX = localPt.x * scaleX - srcW / 2;
    const srcY = localPt.y * scaleY - srcH / 2;

    loupeCtx.clearRect(0, 0, size, size);
    loupeCtx.fillStyle = '#ffffff';
    loupeCtx.fillRect(0, 0, size, size);
    try {
      loupeCtx.drawImage(viewerCanvas, srcX, srcY, srcW, srcH, 0, 0, size, size);
    } catch {
      hideLoupe();
      return;
    }

    // Center crosshair
    const mid = size / 2;
    loupeCtx.strokeStyle = snapped ? (snapped.kind === 'endpoint' ? '#06b6d4' : '#f59e0b') : '#2563eb';
    loupeCtx.lineWidth = 1;
    loupeCtx.beginPath();
    loupeCtx.moveTo(mid, 6);
    loupeCtx.lineTo(mid, mid - 6);
    loupeCtx.moveTo(mid, mid + 6);
    loupeCtx.lineTo(mid, size - 6);
    loupeCtx.moveTo(6, mid);
    loupeCtx.lineTo(mid - 6, mid);
    loupeCtx.moveTo(mid + 6, mid);
    loupeCtx.lineTo(size - 6, mid);
    loupeCtx.stroke();

    if (snapped) {
      const tag = snapped.kind === 'endpoint' ? 'END' : 'MID';
      loupeCtx.fillStyle = snapped.kind === 'endpoint' ? '#0891b2' : '#d97706';
      loupeCtx.fillRect(mid - 16, size - 20, 32, 14);
      loupeCtx.fillStyle = '#ffffff';
      loupeCtx.font = 'bold 9px ui-monospace, SFMono-Regular, Menlo, monospace';
      loupeCtx.textAlign = 'center';
      loupeCtx.fillText(tag, mid, size - 10);
    }

    const offset = 22;
    const left = ev.clientX + offset + size > window.innerWidth - 8 ? ev.clientX - offset - size : ev.clientX + offset;
    const top = ev.clientY - offset - size < 8 ? ev.clientY + offset : ev.clientY - offset - size;
    loupe.style.left = `${left}px`;
    loupe.style.top = `${top}px`;
    loupe.style.borderColor = snapped ? (snapped.kind === 'endpoint' ? '#06b6d4' : '#f59e0b') : '#2563eb';
    loupe.style.display = 'block';
  };

  const eventToPagePoint = (ev: PointerEvent | MouseEvent): PagePoint | null => {
    const snap = readPdfViewportSnapshot();
    if (!snap) return null;
    snapshot = snap;
    const rect = stage.getBoundingClientRect();
    let local: MeasurePoint = { x: ev.clientX - rect.left, y: ev.clientY - rect.top };
    const shiftOrthogonal = ev.shiftKey && activePoints.length > 0;
    if (shiftOrthogonal) {
      const anchor = pagePtToStage(activePoints[activePoints.length - 1], snap);
      local = snapAnglePoint(anchor, local, 45);
    }
    const preferredPage = activePoints.length > 0 ? activePoints[0].pageIndex : undefined;
    const rawPt = stageToPagePt(local, snap, preferredPage);

    activeSnap = null;
    if (snapEnabled && !shiftOrthogonal && snapProvider) {
      const pageProj = snap.pages.find((p) => p.pageIndex === rawPt.pageIndex);
      const ptPerPx = pageProj && pageProj.stageW > 0 ? pageProj.widthPt / pageProj.stageW : 72 / (96 * snap.zoom);
      const hit = snapProvider.findSnap(rawPt.pageIndex, rawPt.xPt, rawPt.yPt, 10 * ptPerPx);
      if (hit) {
        activeSnap = hit;
        return { pageIndex: hit.pageIndex, xPt: hit.xPt, yPt: hit.yPt };
      }
    }
    return rawPt;
  };

  let lastClickTime = 0;
  let lastClickScreen: MeasurePoint | null = null;

  stage.addEventListener('pointerdown', (ev) => {
    if (ev.button !== 0) return;
    const pt = eventToPagePoint(ev);
    if (!pt || !snapshot) return;

    const now = performance.now();
    const screenPt = pagePtToStage(pt, snapshot);
    const isDoubleClick =
      lastClickScreen !== null && now - lastClickTime < 380 && distance2D(screenPt, lastClickScreen) < 6;
    lastClickTime = now;
    lastClickScreen = screenPt;

    if (mode === 'calibrate') {
      pendingCalibration = null;
      activePoints.push(pt);
      if (activePoints.length >= 2) {
        pendingCalibration = [activePoints[0], activePoints[1]];
        activePoints = [];
        cursorPoint = null;
        render();
        calInput.focus();
        calInput.select();
        return;
      }
      render();
      return;
    }

    if (mode === 'angle') {
      activePoints.push(pt);
      if (activePoints.length >= 3) {
        finishActive();
        return;
      }
      render();
      return;
    }

    // Second click of a double-click finishes distance/area shapes reliably even after SVG re-render.
    if (isDoubleClick && (mode === 'distance' || mode === 'area')) {
      lastClickTime = 0;
      lastClickScreen = null;
      finishActive();
      return;
    }

    // In area mode, clicking near the starting vertex closes the polygon.
    if (mode === 'area' && activePoints.length >= 3) {
      const firstScreen = pagePtToStage(activePoints[0], snapshot);
      const currScreen = pagePtToStage(pt, snapshot);
      if (distance2D(currScreen, firstScreen) < 12) {
        finishActive();
        return;
      }
    }

    activePoints.push(pt);
    render();
  });

  stage.addEventListener('pointermove', (ev) => {
    const prevSnap = activeSnap;
    const pt = eventToPagePoint(ev);
    updateLoupe(ev, activeSnap);
    if (!pt) return;
    if (activePoints.length > 0) {
      cursorPoint = pt;
      render();
    } else if (activeSnap !== prevSnap) {
      render();
    }
  });

  stage.addEventListener('pointerleave', () => {
    hideLoupe();
    if (activeSnap) {
      activeSnap = null;
      render();
    }
  });

  stage.addEventListener('dblclick', (ev) => {
    ev.preventDefault();
    if (activePoints.length > 1 && snapshot) {
      const n = activePoints.length;
      const a = pagePtToStage(activePoints[n - 1], snapshot);
      const b = pagePtToStage(activePoints[n - 2], snapshot);
      if (distance2D(a, b) < 4) activePoints.pop();
    }
    finishActive();
  });

  stage.addEventListener(
    'wheel',
    (ev) => {
      ev.preventDefault();
      forwardWheelToEditor(ev);
    },
    { passive: false },
  );

  btnDistance.addEventListener('click', () => setMode('distance'));
  btnArea.addEventListener('click', () => setMode('area'));
  btnAngle.addEventListener('click', () => setMode('angle'));
  btnCalibrate.addEventListener('click', () => setMode('calibrate'));
  btnSnap.addEventListener('click', () => {
    snapEnabled = !snapEnabled;
    if (!snapEnabled) activeSnap = null;
    else ensurePdfAssetsLoaded();
    render();
  });

  ratioSelect.addEventListener('change', () => {
    const val = Number(ratioSelect.value);
    if (Number.isFinite(val) && val > 0) {
      scale = createScaleFromRatio(val, unitSelect.value as MeasureUnit);
      syncToSession(completed.length > 0);
      render();
    }
  });

  unitSelect.addEventListener('change', () => {
    const nextUnit = unitSelect.value as MeasureUnit;
    scale = convertScaleUnit(scale, nextUnit);
    syncToSession(completed.length > 0);
    render();
  });

  const applyCalibration = () => {
    if (!pendingCalibration) return;
    const known = Number(calInput.value);
    const next = calibrateScalePt(pendingCalibration[0], pendingCalibration[1], known, unitSelect.value as MeasureUnit);
    if (!next) {
      calInput.focus();
      return;
    }
    scale = next;
    pendingCalibration = null;
    mode = 'distance';
    syncToSession(completed.length > 0);
    render();
  };

  calApply.addEventListener('click', applyCalibration);
  calInput.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') {
      ev.preventDefault();
      applyCalibration();
    }
  });

  const undo = () => {
    if (activePoints.length > 0) {
      activePoints.pop();
    } else if (pendingCalibration) {
      pendingCalibration = null;
    } else if (completed.length > 0) {
      completed.pop();
      syncToSession(true);
    }
    render();
  };

  btnUndo.addEventListener('click', undo);
  btnClear.addEventListener('click', () => {
    const hadAny = completed.length > 0;
    activePoints = [];
    cursorPoint = null;
    completed = [];
    pendingCalibration = null;
    syncToSession(hadAny);
    render();
  });

  btnCopy.addEventListener('click', () => {
    const lines = completed.map((item, idx) => {
      if (item.kind === 'area') {
        return `#${idx + 1} Area: ${formatAreaPt2(polygonAreaPt2(item.points), scale)} (Perimeter: ${formatDistancePt(
          polygonPerimeterPt(item.points),
          scale,
        )})`;
      }
      if (item.kind === 'angle') {
        const deg = angleDegreesPt(item.points[0], item.points[1], item.points[2]);
        return `#${idx + 1} Angle: ${deg !== null ? formatAngleDeg(deg) : '0°'}`;
      }
      return `#${idx + 1} Distance: ${formatDistancePt(polylineLengthPt(item.points), scale)}`;
    });
    const text = lines.length > 0 ? lines.join('\n') : readout.textContent || '';
    void navigator.clipboard?.writeText(text).then(() => {
      btnCopy.textContent = 'Copied';
      window.setTimeout(() => {
        btnCopy.textContent = 'Copy';
      }, 1200);
    });
  });

  const onKeyDown = (ev: KeyboardEvent) => {
    if (!opened) return;
    if (ev.code === 'Space' && document.activeElement !== calInput) {
      stage.classList.add('is-panning');
      return;
    }
    if (ev.key === 'Escape') {
      ev.preventDefault();
      close();
    } else if (ev.key === 'Enter' && document.activeElement !== calInput) {
      ev.preventDefault();
      finishActive();
    } else if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === 'z') {
      ev.preventDefault();
      undo();
    }
  };

  const onKeyUp = (ev: KeyboardEvent) => {
    if (ev.code === 'Space') {
      stage.classList.remove('is-panning');
    }
  };

  const onWindowBlur = () => {
    stage.classList.remove('is-panning');
    hideLoupe();
  };

  const open = () => {
    if (disposed || opened) return;
    opened = true;
    if (!root.isConnected) document.body.append(root);
    root.hidden = false;
    snapshot = readPdfViewportSnapshot();
    syncStageBounds(snapshot);
    render();
    ensurePdfAssetsLoaded();
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onWindowBlur);
    bar.focus({ preventScroll: true });
    rafId = window.requestAnimationFrame(watchViewport);
    onVisibilityChange?.(true);
  };

  const close = () => {
    if (!opened) return;
    opened = false;
    window.cancelAnimationFrame(rafId);
    activePoints = [];
    cursorPoint = null;
    pendingCalibration = null;
    activeSnap = null;
    hideLoupe();
    stage.classList.remove('is-panning');
    root.hidden = true;
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('keyup', onKeyUp);
    window.removeEventListener('blur', onWindowBlur);
    onVisibilityChange?.(false);
  };

  btnClose.addEventListener('click', close);

  return {
    open,
    close,
    isOpen: () => opened,
    dispose: () => {
      close();
      disposed = true;
      unsubscribeSession();
      disposeSnapProvider();
      root.remove();
    },
  };
}
