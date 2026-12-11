import {
  MEASURE_UNITS,
  type MeasurePoint,
  type MeasureScale,
  type MeasureUnit,
  calibrateScale,
  convertScaleUnit,
  createDefaultScale,
  distancePx,
  formatArea,
  formatDistance,
  polygonAreaPx2,
  polygonPerimeterPx,
  polylineLengthPx,
} from './geometry';

export type MeasureToolMode = 'distance' | 'area' | 'calibrate';

interface CompletedMeasurement {
  kind: 'distance' | 'area';
  points: MeasurePoint[];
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
  padding: 4px 9px;
  font-size: 12px;
  line-height: 1.3;
  cursor: pointer;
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
  width: 74px;
}
.pdf-measure-sep {
  width: 1px;
  height: 18px;
  background: rgba(255, 255, 255, 0.16);
  margin: 0 2px;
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
}
`;

function ensureStyles(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = OVERLAY_CSS;
  document.head.append(style);
}

function readEditorZoomPercent(): number {
  const frame = document.querySelector<HTMLIFrameElement>('#app iframe');
  try {
    const win = frame?.contentWindow as
      | (Window & {
          Asc?: { editor?: { asc_getZoom?: () => number; DocumentRenderer?: { zoom?: number } } };
        })
      | undefined;
    const api = win?.Asc?.editor;
    if (typeof api?.asc_getZoom === 'function') {
      const z = Number(api.asc_getZoom());
      if (Number.isFinite(z) && z > 0) return z;
    }
    const rZoom = Number(api?.DocumentRenderer?.zoom);
    if (Number.isFinite(rZoom) && rZoom > 0) return rZoom <= 10 ? rZoom * 100 : rZoom;
  } catch {
    /* Fall back to 100% if iframe is inaccessible. */
  }
  return 100;
}

function getStageRect(): DOMRect {
  const frame = document.querySelector<HTMLIFrameElement>('#app iframe');
  if (frame) {
    const rect = frame.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) return rect;
  }
  return new DOMRect(0, 0, window.innerWidth, window.innerHeight);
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
  let scale: MeasureScale = createDefaultScale('mm');
  let activePoints: MeasurePoint[] = [];
  let cursorPoint: MeasurePoint | null = null;
  let completed: CompletedMeasurement[] = [];
  let pendingCalibration: [MeasurePoint, MeasurePoint] | null = null;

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
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', 'PDF measurement tools');

  const btnDistance = document.createElement('button');
  btnDistance.type = 'button';
  btnDistance.className = 'pdf-measure-btn';
  btnDistance.textContent = 'Distance';

  const btnArea = document.createElement('button');
  btnArea.type = 'button';
  btnArea.className = 'pdf-measure-btn';
  btnArea.textContent = 'Area';

  const btnCalibrate = document.createElement('button');
  btnCalibrate.type = 'button';
  btnCalibrate.className = 'pdf-measure-btn';
  btnCalibrate.textContent = 'Calibrate';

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
  const calApply = document.createElement('button');
  calApply.type = 'button';
  calApply.className = 'pdf-measure-btn';
  calApply.textContent = 'Apply';
  calWrap.append(calInput, calApply);

  const readout = document.createElement('span');
  readout.className = 'pdf-measure-readout';

  const btnUndo = document.createElement('button');
  btnUndo.type = 'button';
  btnUndo.className = 'pdf-measure-btn';
  btnUndo.textContent = 'Undo';

  const btnClear = document.createElement('button');
  btnClear.type = 'button';
  btnClear.className = 'pdf-measure-btn';
  btnClear.textContent = 'Clear';

  const btnCopy = document.createElement('button');
  btnCopy.type = 'button';
  btnCopy.className = 'pdf-measure-btn';
  btnCopy.textContent = 'Copy';

  const btnClose = document.createElement('button');
  btnClose.type = 'button';
  btnClose.className = 'pdf-measure-btn';
  btnClose.textContent = 'Done';

  const sep1 = document.createElement('span');
  sep1.className = 'pdf-measure-sep';
  const sep2 = document.createElement('span');
  sep2.className = 'pdf-measure-sep';

  bar.append(
    btnDistance,
    btnArea,
    btnCalibrate,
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

  const hint = document.createElement('div');
  hint.className = 'pdf-measure-hint';

  root.append(stage, bar, hint);

  const syncStageBounds = () => {
    const rect = getStageRect();
    stage.style.left = `${rect.left}px`;
    stage.style.top = `${rect.top}px`;
    stage.style.width = `${rect.width}px`;
    stage.style.height = `${rect.height}px`;
    svg.setAttribute('viewBox', `0 0 ${Math.max(1, rect.width)} ${Math.max(1, rect.height)}`);
  };

  const drawLabel = (x: number, y: number, text: string, accent = '#2563eb') => {
    const padX = 6;
    const width = Math.max(40, text.length * 6.8 + padX * 2);
    const height = 20;
    const g = svgEl('g', {});
    g.append(
      svgEl('rect', {
        x: x - width / 2,
        y: y - height / 2,
        width,
        height,
        rx: 4,
        fill: accent,
        opacity: 0.92,
      }),
      svgEl(
        'text',
        {
          x,
          y: y + 4,
          'text-anchor': 'middle',
          fill: '#ffffff',
          'font-size': 11,
          'font-family': 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
        },
        text,
      ),
    );
    svg.append(g);
  };

  const drawShape = (
    kind: 'distance' | 'area' | 'calibrate',
    pts: readonly MeasurePoint[],
    zoom: number,
    isDraft: boolean,
  ) => {
    if (pts.length === 0) return;
    const color = kind === 'calibrate' ? '#f59e0b' : kind === 'area' ? '#10b981' : '#3b82f6';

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
      drawLabel(cx, cy, formatArea(polygonAreaPx2(pts), scale, zoom), '#059669');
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
      const last = pts[pts.length - 1];
      const prev = pts[pts.length - 2];
      const label =
        kind === 'calibrate'
          ? `${distancePx(pts[0], pts[1]).toFixed(1)} px`
          : formatDistance(polylineLengthPx(pts), scale, zoom);
      drawLabel((prev.x + last.x) / 2, (prev.y + last.y) / 2 - 14, label, kind === 'calibrate' ? '#d97706' : '#2563eb');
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
    const zoom = readEditorZoomPercent();
    svg.innerHTML = '';

    for (const item of completed) {
      drawShape(item.kind, item.points, zoom, false);
    }

    if (pendingCalibration) {
      drawShape('calibrate', pendingCalibration, zoom, false);
    }

    const previewPts = cursorPoint && activePoints.length > 0 ? [...activePoints, cursorPoint] : activePoints;
    if (previewPts.length > 0) {
      drawShape(mode, previewPts, zoom, true);
    }

    btnDistance.setAttribute('aria-pressed', String(mode === 'distance'));
    btnArea.setAttribute('aria-pressed', String(mode === 'area'));
    btnCalibrate.setAttribute('aria-pressed', String(mode === 'calibrate'));
    calWrap.style.display = pendingCalibration ? 'inline-flex' : 'none';

    const scaleTag = scale.calibrated ? `Calibrated (${scale.unit})` : `Default (${scale.unit})`;
    if (previewPts.length >= 2 && mode === 'distance') {
      readout.textContent = `${formatDistance(polylineLengthPx(previewPts), scale, zoom)} · ${scaleTag}`;
    } else if (previewPts.length >= 3 && mode === 'area') {
      readout.textContent = `${formatArea(polygonAreaPx2(previewPts), scale, zoom)} · P: ${formatDistance(
        polygonPerimeterPx(previewPts),
        scale,
        zoom,
      )}`;
    } else if (completed.length > 0) {
      const last = completed[completed.length - 1];
      const summary =
        last.kind === 'area'
          ? formatArea(polygonAreaPx2(last.points), scale, zoom)
          : formatDistance(polylineLengthPx(last.points), scale, zoom);
      readout.textContent = `${summary} · ${scaleTag}`;
    } else {
      readout.textContent = `${scaleTag} · ${Math.round(zoom)}%`;
    }

    hint.textContent =
      mode === 'calibrate'
        ? pendingCalibration
          ? 'Enter the known length above and click Apply'
          : 'Click 2 points along a known reference dimension'
        : mode === 'area'
          ? 'Click 3+ vertices · Double-click or press Enter to close polygon · Esc to exit'
          : 'Click 2+ points to measure distance · Double-click or press Enter to finish · Esc to exit';
  };

  const finishActive = () => {
    if (mode === 'distance' && activePoints.length >= 2) {
      completed.push({ kind: 'distance', points: [...activePoints] });
      activePoints = [];
      render();
    } else if (mode === 'area' && activePoints.length >= 3) {
      completed.push({ kind: 'area', points: [...activePoints] });
      activePoints = [];
      render();
    }
  };

  const setMode = (next: MeasureToolMode) => {
    finishActive();
    mode = next;
    activePoints = [];
    if (next !== 'calibrate') pendingCalibration = null;
    render();
  };

  const toLocalPoint = (ev: PointerEvent | MouseEvent): MeasurePoint => {
    const rect = stage.getBoundingClientRect();
    return { x: ev.clientX - rect.left, y: ev.clientY - rect.top };
  };

  stage.addEventListener('pointerdown', (ev) => {
    if (ev.button !== 0) return;
    ev.preventDefault();
    const pt = toLocalPoint(ev);

    if (mode === 'calibrate') {
      pendingCalibration = null;
      activePoints.push(pt);
      if (activePoints.length >= 2) {
        pendingCalibration = [activePoints[0], activePoints[1]];
        activePoints = [];
        render();
        calInput.focus();
        calInput.select();
        return;
      }
      render();
      return;
    }

    // In area mode, clicking near the starting vertex closes the polygon.
    if (mode === 'area' && activePoints.length >= 3 && distancePx(pt, activePoints[0]) < 12) {
      finishActive();
      return;
    }

    activePoints.push(pt);
    render();
  });

  stage.addEventListener('pointermove', (ev) => {
    if (activePoints.length === 0) return;
    cursorPoint = toLocalPoint(ev);
    render();
  });

  stage.addEventListener('dblclick', (ev) => {
    ev.preventDefault();
    // Double-click already fired two pointerdowns; drop the duplicate trailing point.
    if (activePoints.length > 1) {
      const n = activePoints.length;
      if (distancePx(activePoints[n - 1], activePoints[n - 2]) < 4) {
        activePoints.pop();
      }
    }
    finishActive();
  });

  btnDistance.addEventListener('click', () => setMode('distance'));
  btnArea.addEventListener('click', () => setMode('area'));
  btnCalibrate.addEventListener('click', () => setMode('calibrate'));

  unitSelect.addEventListener('change', () => {
    const nextUnit = unitSelect.value as MeasureUnit;
    scale = convertScaleUnit(scale, nextUnit);
    render();
  });

  const applyCalibration = () => {
    if (!pendingCalibration) return;
    const known = Number(calInput.value);
    const next = calibrateScale(
      pendingCalibration[0],
      pendingCalibration[1],
      known,
      unitSelect.value as MeasureUnit,
      readEditorZoomPercent(),
    );
    if (!next) {
      calInput.focus();
      return;
    }
    scale = next;
    pendingCalibration = null;
    mode = 'distance';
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
    }
    render();
  };

  btnUndo.addEventListener('click', undo);
  btnClear.addEventListener('click', () => {
    activePoints = [];
    completed = [];
    pendingCalibration = null;
    render();
  });

  btnCopy.addEventListener('click', () => {
    const zoom = readEditorZoomPercent();
    const lines = completed.map((item, idx) =>
      item.kind === 'area'
        ? `#${idx + 1} Area: ${formatArea(polygonAreaPx2(item.points), scale, zoom)} (Perimeter: ${formatDistance(
            polygonPerimeterPx(item.points),
            scale,
            zoom,
          )})`
        : `#${idx + 1} Distance: ${formatDistance(polylineLengthPx(item.points), scale, zoom)}`,
    );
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

  const onResize = () => {
    if (opened) {
      syncStageBounds();
      render();
    }
  };

  const open = () => {
    if (disposed || opened) return;
    opened = true;
    if (!root.isConnected) document.body.append(root);
    root.hidden = false;
    syncStageBounds();
    render();
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', onResize);
    onVisibilityChange?.(true);
  };

  const close = () => {
    if (!opened) return;
    opened = false;
    activePoints = [];
    cursorPoint = null;
    pendingCalibration = null;
    root.hidden = true;
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('resize', onResize);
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
      root.remove();
    },
  };
}
