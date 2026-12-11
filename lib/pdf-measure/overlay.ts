import 'ranui/select';
import { markDocumentDirty } from '../unsaved-guard';
import { getReadonlyMode } from '../onlyoffice/readonly';
import { t } from '@ranuts/shared/i18n';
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

type RanSelectEl = HTMLElement & { value: string };

export interface PdfMeasureOverlayController {
  open(): void;
  close(): void;
  isOpen(): boolean;
  dispose(): void;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const STYLE_ID = 'pdf-measure-overlay-styles';

const ICONS = {
  distance:
    '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 13.5 13.5 2.5"/><path d="M9.5 2.5h4v4"/><path d="M6.5 13.5h-4v-4"/></svg>',
  area: '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="3,4 12,2.5 13.5,12 4.5,13.5" fill="currentColor" fill-opacity="0.14"/></svg>',
  angle:
    '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13.5 12.5H3.5l7-8.5"/><path d="M7.5 12.5a4 4 0 0 0-1.4-3.1"/></svg>',
  calibrate:
    '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 6h12v4H2z"/><path d="M5 6v2M8 6v2.5M11 6v2"/></svg>',
  snap: '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 3v5a4 4 0 0 0 8 0V3"/><path d="M4 5.5h2.5M9.5 5.5H12"/></svg>',
  undo: '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.5 6.5 2 9l2.5 2.5"/><path d="M2.5 9H10a3.5 3.5 0 0 0 0-7H7"/></svg>',
  clear:
    '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 4.5h10"/><path d="M6 4.5V3h4v1.5"/><path d="M4.5 4.5 5 13h6l.5-8.5"/></svg>',
  copy: '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="1.5"/><path d="M10.5 5.5V3.8A1.3 1.3 0 0 0 9.2 2.5H3.8A1.3 1.3 0 0 0 2.5 3.8v5.4a1.3 1.3 0 0 0 1.3 1.3h1.7"/></svg>',
  grip: '<svg viewBox="0 0 10 16" width="10" height="14" fill="currentColor" aria-hidden="true"><circle cx="3" cy="3.5" r="1.15"/><circle cx="7" cy="3.5" r="1.15"/><circle cx="3" cy="8" r="1.15"/><circle cx="7" cy="8" r="1.15"/><circle cx="3" cy="12.5" r="1.15"/><circle cx="7" cy="12.5" r="1.15"/></svg>',
};

const OVERLAY_CSS = `
.pdf-measure-root {
  position: fixed;
  inset: 0;
  z-index: 9500;
  pointer-events: none;
  user-select: none;
  -webkit-user-select: none;
  font-family: var(--ran-font-family, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif);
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
  bottom: 46px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 9510;
  pointer-events: auto;
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  gap: 6px;
  padding: 5px 7px;
  border-radius: 12px;
  background: color-mix(in srgb, var(--ran-color-bg-elevated, #ffffff) 94%, transparent);
  color: var(--ran-color-text, #18181b);
  border: 1px solid var(--ran-color-border, rgba(0, 0, 0, 0.1));
  box-shadow: 0 8px 28px rgba(0, 0, 0, 0.12), 0 1px 3px rgba(0, 0, 0, 0.06);
  backdrop-filter: blur(16px);
  -webkit-backdrop-filter: blur(16px);
  font-size: 12px;
  max-width: calc(100vw - 24px);
  outline: none;
}
.pdf-measure-bar.is-dragging {
  cursor: grabbing;
  user-select: none;
  -webkit-user-select: none;
}
.pdf-measure-grip {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 28px;
  margin-left: -1px;
  margin-right: -2px;
  border-radius: 6px;
  color: var(--ran-color-text-secondary, #52525b);
  opacity: 0.55;
  cursor: grab;
  touch-action: none;
  flex-shrink: 0;
  transition: opacity 120ms ease, background 120ms ease;
}
.pdf-measure-grip:hover {
  opacity: 1;
  background: var(--ran-color-bg-subtle, rgba(0, 0, 0, 0.05));
}
.pdf-measure-bar.is-dragging .pdf-measure-grip {
  opacity: 1;
  cursor: grabbing;
}
.pdf-measure-seg {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 2px;
  border-radius: 9px;
  background: var(--ran-color-bg-subtle, rgba(0, 0, 0, 0.05));
}
.pdf-measure-seg-btn {
  appearance: none;
  border: none;
  background: transparent;
  color: var(--ran-color-text-secondary, #52525b);
  border-radius: 7px;
  height: 28px;
  padding: 0 9px;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  font-weight: 500;
  line-height: 1;
  cursor: pointer;
  white-space: nowrap;
  transition: background 120ms ease, color 120ms ease, box-shadow 120ms ease;
}
.pdf-measure-seg-btn:hover {
  color: var(--ran-color-text, #18181b);
  background: color-mix(in srgb, var(--ran-color-bg-elevated, #ffffff) 65%, transparent);
}
.pdf-measure-seg-btn[aria-pressed="true"] {
  background: var(--ran-color-bg-elevated, #ffffff);
  color: var(--ran-color-text, #18181b);
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.14), 0 0 0 1px var(--ran-color-border, rgba(0, 0, 0, 0.06));
}
.pdf-measure-seg-btn:focus-visible,
.pdf-measure-ghost:focus-visible,
.pdf-measure-snap:focus-visible,
.pdf-measure-done:focus-visible,
.pdf-measure-readout:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--ran-color-primary, #2563eb) 55%, transparent);
  outline-offset: 1px;
}
.pdf-measure-snap {
  appearance: none;
  border: 1px solid transparent;
  background: transparent;
  color: var(--ran-color-text-secondary, #52525b);
  border-radius: 8px;
  height: 32px;
  padding: 0 9px;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: background 120ms ease, color 120ms ease, border-color 120ms ease;
}
.pdf-measure-snap:hover {
  background: var(--ran-color-bg-subtle, rgba(0, 0, 0, 0.05));
  color: var(--ran-color-text, #18181b);
}
.pdf-measure-snap[aria-pressed="true"] {
  background: rgba(6, 182, 212, 0.12);
  border-color: rgba(6, 182, 212, 0.32);
  color: #0891b2;
}
.pdf-measure-selects {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.pdf-measure-rselect {
  height: 32px;
  font-size: 12px;
}
.pdf-measure-rselect.is-ratio {
  width: 78px;
}
.pdf-measure-rselect.is-unit {
  width: 66px;
}
.pdf-measure-sep {
  width: 1px;
  height: 18px;
  background: var(--ran-color-border, rgba(0, 0, 0, 0.1));
  margin: 0 1px;
  flex-shrink: 0;
}
.pdf-measure-readout {
  appearance: none;
  border: none;
  background: var(--ran-color-bg-subtle, rgba(0, 0, 0, 0.04));
  color: var(--ran-color-text, #18181b);
  font-family: var(--ran-font-mono, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace);
  font-variant-numeric: tabular-nums;
  font-size: 12px;
  font-weight: 500;
  height: 32px;
  min-width: 132px;
  padding: 0 10px;
  border-radius: 8px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  white-space: nowrap;
  cursor: pointer;
  transition: background 120ms ease;
}
.pdf-measure-readout:hover {
  background: color-mix(in srgb, var(--ran-color-primary, #2563eb) 10%, var(--ran-color-bg-subtle, rgba(0, 0, 0, 0.04)));
}
.pdf-measure-actions {
  display: inline-flex;
  align-items: center;
  gap: 2px;
}
.pdf-measure-ghost {
  appearance: none;
  border: none;
  background: transparent;
  color: var(--ran-color-text-secondary, #52525b);
  border-radius: 8px;
  width: 32px;
  height: 32px;
  padding: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: background 120ms ease, color 120ms ease;
}
.pdf-measure-ghost:hover {
  background: var(--ran-color-bg-subtle, rgba(0, 0, 0, 0.06));
  color: var(--ran-color-text, #18181b);
}
.pdf-measure-done {
  appearance: none;
  border: none;
  background: var(--ran-color-primary, #18181b);
  color: var(--ran-color-primary-text, #ffffff);
  border-radius: 8px;
  height: 32px;
  padding: 0 12px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  margin-left: 2px;
  transition: opacity 120ms ease;
}
.pdf-measure-done:hover {
  opacity: 0.88;
}
.pdf-measure-cal-pop {
  position: fixed;
  z-index: 9512;
  pointer-events: auto;
  display: none;
  align-items: center;
  gap: 6px;
  padding: 6px 8px 6px 12px;
  border-radius: 10px;
  background: color-mix(in srgb, var(--ran-color-bg-elevated, #ffffff) 96%, transparent);
  color: var(--ran-color-text, #18181b);
  border: 1px solid var(--ran-color-border, rgba(0, 0, 0, 0.12));
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.14);
  backdrop-filter: blur(14px);
  font-size: 12px;
}
.pdf-measure-cal-label {
  color: var(--ran-color-text-secondary, #52525b);
  font-weight: 500;
  white-space: nowrap;
}
.pdf-measure-input {
  width: 82px;
  height: 28px;
  padding: 0 8px;
  border-radius: 7px;
  border: 1px solid var(--ran-color-border, rgba(0, 0, 0, 0.16));
  background: var(--ran-color-bg, #ffffff);
  color: var(--ran-color-text, #18181b);
  font-family: var(--ran-font-mono, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace);
  font-variant-numeric: tabular-nums;
  font-size: 12px;
  user-select: text;
  -webkit-user-select: text;
}
.pdf-measure-input:focus {
  outline: 2px solid color-mix(in srgb, var(--ran-color-primary, #2563eb) 45%, transparent);
  border-color: var(--ran-color-primary, #2563eb);
}
.pdf-measure-cal-apply {
  appearance: none;
  border: none;
  background: var(--ran-color-primary, #2563eb);
  color: #ffffff;
  border-radius: 7px;
  height: 28px;
  padding: 0 10px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}
.pdf-measure-hint {
  position: fixed;
  bottom: 98px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 9510;
  pointer-events: none;
  padding: 5px 12px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--ran-color-bg-elevated, #ffffff) 94%, transparent);
  color: var(--ran-color-text-secondary, #52525b);
  border: 1px solid var(--ran-color-border, rgba(0, 0, 0, 0.1));
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.08);
  backdrop-filter: blur(12px);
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
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.24), inset 0 0 0 1px rgba(255, 255, 255, 0.35);
  background: #ffffff;
  display: none;
}
@media (max-width: 960px) {
  .pdf-measure-bar {
    overflow-x: auto;
  }
  .pdf-measure-seg-btn span,
  .pdf-measure-snap span {
    display: none;
  }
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

function createRanSelect(
  className: string,
  ariaLabel: string,
  options: Array<{ value: string; label: string }>,
  initialValue: string,
): RanSelectEl {
  const sel = document.createElement('r-select') as RanSelectEl;
  sel.className = `pdf-measure-rselect ${className}`;
  sel.setAttribute('aria-label', ariaLabel);
  sel.setAttribute('value', initialValue);
  for (const opt of options) {
    const o = document.createElement('r-option');
    o.setAttribute('value', opt.value);
    o.textContent = opt.label;
    sel.append(o);
  }
  return sel;
}

function distancePointToSegment(p: MeasurePoint, a: MeasurePoint, b: MeasurePoint): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) return distance2D(p, a);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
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
  let selectedIndex: number | null = null;
  let pendingCalibration: [PagePoint, PagePoint] | null = null;
  let snapshot: PdfViewportSnapshot | null = null;
  let rafId = 0;
  let snapEnabled = true;
  let activeSnap: SnapPoint | null = null;
  let snapProvider: VectorSnapProvider | null = null;
  let snapSessionId = -1;
  let snapInitRequestId = 0;
  let copiedFeedbackTimer = 0;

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

  const setRanSelectValue = (sel: RanSelectEl, val: string) => {
    if (sel.getAttribute('value') !== val) sel.setAttribute('value', val);
    if (sel.value !== val) sel.value = val;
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
            setRanSelectValue(unitSelect, scale.unit);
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
      selectedIndex = null;
      setRanSelectValue(unitSelect, scale.unit);
      activePoints = [];
      cursorPoint = null;
      pendingCalibration = null;
      activeSnap = null;
      disposeSnapProvider();
      if (opened) close();
      return;
    }
    // Live-sync changes made programmatically (e.g. via WebMCP manage_pdf_measurements).
    if (sess.measurements.length !== completed.length || sess.scale !== scale) {
      completed = [...sess.measurements];
      scale = sess.scale;
      if (selectedIndex !== null && selectedIndex >= completed.length) selectedIndex = null;
      setRanSelectValue(unitSelect, scale.unit);
      if (opened) render();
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

  const segGroup = document.createElement('div');
  segGroup.className = 'pdf-measure-seg';

  const mkSegBtn = (modeKey: MeasureToolMode, icon: string) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'pdf-measure-seg-btn';
    b.dataset.measureMode = modeKey;
    b.innerHTML = `${icon}<span></span>`;
    return b;
  };

  const btnDistance = mkSegBtn('distance', ICONS.distance);
  const btnArea = mkSegBtn('area', ICONS.area);
  const btnAngle = mkSegBtn('angle', ICONS.angle);
  const btnCalibrate = mkSegBtn('calibrate', ICONS.calibrate);
  segGroup.append(btnDistance, btnArea, btnAngle, btnCalibrate);

  const btnSnap = document.createElement('button');
  btnSnap.type = 'button';
  btnSnap.className = 'pdf-measure-snap';
  btnSnap.setAttribute('aria-pressed', 'true');
  btnSnap.innerHTML = `${ICONS.snap}<span></span>`;

  const selectsWrap = document.createElement('div');
  selectsWrap.className = 'pdf-measure-selects';

  const ratioSelect = createRanSelect(
    'is-ratio',
    t('pdfMeasureScaleLabel'),
    [
      ...SCALE_RATIOS.map((r) => ({ value: String(r), label: `1:${r}` })),
      { value: 'custom', label: t('pdfMeasureScaleCustom') },
    ],
    String(scale.ratio ?? 1),
  );

  const unitSelect = createRanSelect(
    'is-unit',
    t('pdfMeasureUnitLabel'),
    MEASURE_UNITS.map((u) => ({ value: u, label: u })),
    scale.unit,
  );
  selectsWrap.append(ratioSelect, unitSelect);

  const readout = document.createElement('button');
  readout.type = 'button';
  readout.className = 'pdf-measure-readout';

  const actionsWrap = document.createElement('div');
  actionsWrap.className = 'pdf-measure-actions';

  const mkGhostIcon = (icon: string) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'pdf-measure-ghost';
    b.innerHTML = icon;
    return b;
  };

  const btnUndo = mkGhostIcon(ICONS.undo);
  const btnClear = mkGhostIcon(ICONS.clear);
  const btnCopy = mkGhostIcon(ICONS.copy);
  actionsWrap.append(btnUndo, btnClear, btnCopy);

  const btnClose = document.createElement('button');
  btnClose.type = 'button';
  btnClose.className = 'pdf-measure-done';

  const sep1 = document.createElement('span');
  sep1.className = 'pdf-measure-sep';
  const sep2 = document.createElement('span');
  sep2.className = 'pdf-measure-sep';

  const grip = document.createElement('div');
  grip.className = 'pdf-measure-grip';
  grip.setAttribute('role', 'presentation');
  grip.innerHTML = ICONS.grip;

  bar.append(grip, segGroup, btnSnap, selectsWrap, sep1, readout, sep2, actionsWrap, btnClose);

  const BAR_EDGE_MARGIN = 8;
  let barCustomPos: { left: number; top: number } | null = null;
  let barDragState: { pointerId: number; offsetX: number; offsetY: number } | null = null;

  const clampBarPos = (left: number, top: number) => {
    const rect = bar.getBoundingClientRect();
    const maxLeft = Math.max(BAR_EDGE_MARGIN, window.innerWidth - rect.width - BAR_EDGE_MARGIN);
    const maxTop = Math.max(BAR_EDGE_MARGIN, window.innerHeight - rect.height - BAR_EDGE_MARGIN);
    return {
      left: Math.min(maxLeft, Math.max(BAR_EDGE_MARGIN, left)),
      top: Math.min(maxTop, Math.max(BAR_EDGE_MARGIN, top)),
    };
  };

  const positionCalPop = () => {
    if (calPop.style.display === 'none') return;
    const barRect = bar.getBoundingClientRect();
    const popRect = calPop.getBoundingClientRect();
    const popWidth = popRect.width || 240;
    const popHeight = popRect.height || 40;
    const gap = 8;
    const openAbove = barRect.top > window.innerHeight / 2;
    const rawTop = openAbove ? barRect.top - popHeight - gap : barRect.bottom + gap;
    const rawLeft = barRect.left + (barRect.width - popWidth) / 2;
    const clampedTop = Math.min(
      Math.max(BAR_EDGE_MARGIN, rawTop),
      Math.max(BAR_EDGE_MARGIN, window.innerHeight - popHeight - BAR_EDGE_MARGIN),
    );
    const clampedLeft = Math.min(
      Math.max(BAR_EDGE_MARGIN, rawLeft),
      Math.max(BAR_EDGE_MARGIN, window.innerWidth - popWidth - BAR_EDGE_MARGIN),
    );
    calPop.style.left = `${Math.round(clampedLeft)}px`;
    calPop.style.top = `${Math.round(clampedTop)}px`;
  };

  const applyBarPosition = (left: number, top: number) => {
    const clamped = clampBarPos(left, top);
    barCustomPos = clamped;
    bar.style.left = `${Math.round(clamped.left)}px`;
    bar.style.top = `${Math.round(clamped.top)}px`;
    bar.style.bottom = 'auto';
    bar.style.transform = 'none';
    positionCalPop();
  };

  const resetBarPosition = () => {
    barCustomPos = null;
    bar.style.left = '';
    bar.style.top = '';
    bar.style.bottom = '';
    bar.style.transform = '';
    positionCalPop();
  };

  const onBarPointerDown = (ev: PointerEvent) => {
    if (ev.button !== 0) return;
    const target = ev.target as HTMLElement | null;
    if (!target) return;
    const fromGrip = target.closest('.pdf-measure-grip') !== null;
    const fromInteractive = target.closest('button, r-select, input, select, textarea, a') !== null;
    if (!fromGrip && fromInteractive) return;
    ev.preventDefault();
    const rect = bar.getBoundingClientRect();
    barDragState = {
      pointerId: ev.pointerId,
      offsetX: ev.clientX - rect.left,
      offsetY: ev.clientY - rect.top,
    };
    bar.classList.add('is-dragging');
    try {
      bar.setPointerCapture(ev.pointerId);
    } catch {
      // jsdom / synthetic PointerEvents may not support pointer capture
    }
  };

  const onBarPointerMove = (ev: PointerEvent) => {
    if (!barDragState || ev.pointerId !== barDragState.pointerId) return;
    applyBarPosition(ev.clientX - barDragState.offsetX, ev.clientY - barDragState.offsetY);
  };

  const endBarDrag = (ev?: PointerEvent) => {
    if (!barDragState) return;
    if (ev && ev.pointerId !== barDragState.pointerId) return;
    const pid = barDragState.pointerId;
    barDragState = null;
    bar.classList.remove('is-dragging');
    try {
      if (bar.hasPointerCapture?.(pid)) bar.releasePointerCapture(pid);
    } catch {
      // ignore
    }
  };

  const onWindowResize = () => {
    if (barCustomPos) {
      applyBarPosition(barCustomPos.left, barCustomPos.top);
    } else {
      positionCalPop();
    }
  };

  bar.addEventListener('pointerdown', onBarPointerDown);
  bar.addEventListener('pointermove', onBarPointerMove);
  bar.addEventListener('pointerup', endBarDrag);
  bar.addEventListener('pointercancel', endBarDrag);
  grip.addEventListener('dblclick', (ev) => {
    ev.preventDefault();
    resetBarPosition();
  });

  // Floating calibration popover positioned below toolbar so the toolbar never jumps in width.
  const calPop = document.createElement('div');
  calPop.className = 'pdf-measure-cal-pop';
  const calLabel = document.createElement('span');
  calLabel.className = 'pdf-measure-cal-label';
  const calInput = document.createElement('input');
  calInput.type = 'number';
  calInput.min = '0.0001';
  calInput.step = 'any';
  calInput.className = 'pdf-measure-input';
  const calUnitTag = document.createElement('span');
  calUnitTag.className = 'pdf-measure-cal-label';
  const calApply = document.createElement('button');
  calApply.type = 'button';
  calApply.className = 'pdf-measure-cal-apply';
  calPop.append(calLabel, calInput, calUnitTag, calApply);

  const syncLabels = () => {
    bar.setAttribute('aria-label', t('pdfMeasureToolbarLabel'));
    const setSeg = (btn: HTMLButtonElement, label: string, shortcut: string) => {
      btn.title = `${label} (${shortcut})`;
      btn.setAttribute('aria-label', label);
      const span = btn.querySelector('span');
      if (span) span.textContent = label;
    };
    setSeg(btnDistance, t('pdfMeasureDistance'), 'D');
    setSeg(btnArea, t('pdfMeasureArea'), 'A');
    setSeg(btnAngle, t('pdfMeasureAngle'), 'G');
    setSeg(btnCalibrate, t('pdfMeasureCalibrate'), 'C');

    const snapLabel = t('pdfMeasureSnap');
    btnSnap.title = t('pdfMeasureSnapTitle');
    btnSnap.setAttribute('aria-label', snapLabel);
    const snapSpan = btnSnap.querySelector('span');
    if (snapSpan) snapSpan.textContent = snapLabel;

    ratioSelect.setAttribute('aria-label', t('pdfMeasureScaleLabel'));
    const customOpt = ratioSelect.querySelector('r-option[value="custom"]');
    if (customOpt) customOpt.textContent = t('pdfMeasureScaleCustom');
    unitSelect.setAttribute('aria-label', t('pdfMeasureUnitLabel'));

    readout.title = t('pdfMeasureReadoutTitle');

    btnUndo.setAttribute('aria-label', t('pdfMeasureUndo'));
    btnUndo.title = t('pdfMeasureUndoTitle');
    btnClear.setAttribute('aria-label', t('pdfMeasureClear'));
    btnClear.title = t('pdfMeasureClearTitle');
    btnCopy.setAttribute('aria-label', t('pdfMeasureCopy'));
    btnCopy.title = t('pdfMeasureCopyTitle');

    btnClose.textContent = t('pdfMeasureDone');
    btnClose.title = t('pdfMeasureDoneTitle');

    grip.setAttribute('aria-label', t('pdfMeasureDragLabel'));
    grip.title = t('pdfMeasureDragTitle');

    calLabel.textContent = t('pdfMeasureKnownLength');
    calInput.placeholder = t('pdfMeasureKnownLengthPlaceholder');
    calInput.setAttribute('aria-label', t('pdfMeasureKnownLengthLabel'));
    calApply.textContent = t('pdfMeasureApply');
  };
  syncLabels();

  const loupe = document.createElement('canvas');
  loupe.className = 'pdf-measure-loupe';
  loupe.width = 112;
  loupe.height = 112;
  const loupeCtx = loupe.getContext('2d');

  const hint = document.createElement('div');
  hint.className = 'pdf-measure-hint';

  root.append(stage, loupe, bar, calPop, hint);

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
    isSelected = false,
  ) => {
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
      drawSegmentLengths(pagePts, pts, true, 'rgba(17, 17, 19, 0.82)', { x: cx, y: cy });
      drawPill(cx, cy, formatAreaPt2(polygonAreaPt2(pagePts), scale), '#059669');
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
          'stroke-width': strokeW,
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
          r: isSelected ? 5 : 4,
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

    for (let i = 0; i < completed.length; i++) {
      const item = completed[i];
      drawShape(item.kind, item.points, snap, false, selectedIndex === i);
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
    calPop.style.display = pendingCalibration ? 'inline-flex' : 'none';
    if (pendingCalibration) positionCalPop();
    calUnitTag.textContent = scale.unit;
    setRanSelectValue(ratioSelect, scale.ratio ? String(scale.ratio) : 'custom');
    setRanSelectValue(unitSelect, scale.unit);

    const scaleTag = scale.ratio
      ? `${scale.ratio === 1 ? '1:1' : `1:${scale.ratio}`} (${scale.unit})`
      : t('pdfMeasureCalibrated', { unit: scale.unit });

    if (!copiedFeedbackTimer) {
      if (previewPts.length >= 2 && mode === 'distance') {
        readout.textContent = `${formatDistancePt(polylineLengthPt(previewPts), scale)} · ${scaleTag}`;
      } else if (previewPts.length >= 3 && mode === 'area') {
        readout.textContent = `${formatAreaPt2(polygonAreaPt2(previewPts), scale)} · ${t('pdfMeasurePerimeter')}: ${formatDistancePt(
          polygonPerimeterPt(previewPts),
          scale,
        )}`;
      } else if (previewPts.length >= 3 && mode === 'angle') {
        const deg = angleDegreesPt(previewPts[0], previewPts[1], previewPts[2]);
        readout.textContent = `${deg !== null ? formatAngleDeg(deg) : '0°'} · ${scaleTag}`;
      } else if (completed.length > 0) {
        const target =
          selectedIndex !== null && completed[selectedIndex]
            ? completed[selectedIndex]
            : completed[completed.length - 1];
        let summary = '';
        if (target.kind === 'area') {
          summary = formatAreaPt2(polygonAreaPt2(target.points), scale);
        } else if (target.kind === 'angle') {
          const deg = angleDegreesPt(target.points[0], target.points[1], target.points[2]);
          summary = deg !== null ? formatAngleDeg(deg) : '0°';
        } else {
          summary = formatDistancePt(polylineLengthPt(target.points), scale);
        }
        readout.textContent = `${summary} · ${scaleTag}`;
      } else {
        readout.textContent = `${scaleTag} · ${Math.round(snap.zoom * 100)}%`;
      }
    }

    hint.textContent =
      selectedIndex !== null
        ? t('pdfMeasureHintSelected')
        : mode === 'calibrate'
          ? pendingCalibration
            ? t('pdfMeasureHintCalibrateInput')
            : t('pdfMeasureHintCalibratePick')
          : mode === 'angle'
            ? t('pdfMeasureHintAngle')
            : mode === 'area'
              ? t('pdfMeasureHintArea')
              : t('pdfMeasureHintDistance');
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
      selectedIndex = null;
      activePoints = [];
      cursorPoint = null;
      syncToSession();
      render();
    } else if (mode === 'area' && activePoints.length >= 3) {
      completed.push({ kind: 'area', points: [...activePoints] });
      selectedIndex = null;
      activePoints = [];
      cursorPoint = null;
      syncToSession();
      render();
    } else if (mode === 'angle' && activePoints.length >= 3) {
      completed.push({ kind: 'angle', points: activePoints.slice(0, 3) });
      selectedIndex = null;
      activePoints = [];
      cursorPoint = null;
      syncToSession();
      render();
    }
  };

  const setMode = (next: MeasureToolMode) => {
    finishActive();
    mode = next;
    selectedIndex = null;
    activePoints = [];
    cursorPoint = null;
    if (next !== 'calibrate') pendingCalibration = null;
    render();
  };

  const hitTestCompleted = (local: MeasurePoint, snap: PdfViewportSnapshot): number | null => {
    for (let i = completed.length - 1; i >= 0; i--) {
      const item = completed[i];
      const pts = item.points.map((p) => pagePtToStage(p, snap));
      const segCount = item.kind === 'area' ? pts.length : pts.length - 1;
      for (let s = 0; s < segCount; s++) {
        const a = pts[s];
        const b = pts[(s + 1) % pts.length];
        if (distancePointToSegment(local, a, b) <= 8) return i;
      }
    }
    return null;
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

    // Alt/Option-click or clicking a completed shape when idle selects it for deletion.
    if (activePoints.length === 0 && !pendingCalibration && mode !== 'calibrate' && ev.altKey) {
      const hit = hitTestCompleted(screenPt, snapshot);
      selectedIndex = hit;
      render();
      return;
    }
    selectedIndex = null;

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

    if (isDoubleClick && (mode === 'distance' || mode === 'area')) {
      lastClickTime = 0;
      lastClickScreen = null;
      finishActive();
      return;
    }

    if (mode === 'area' && activePoints.length >= 3) {
      const firstScreen = pagePtToStage(activePoints[0], snapshot);
      if (distance2D(screenPt, firstScreen) < 12) {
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

  const handleRatioChange = (rawVal: string) => {
    const val = Number(rawVal);
    if (Number.isFinite(val) && val > 0) {
      scale = createScaleFromRatio(val, scale.unit);
      syncToSession(completed.length > 0);
      render();
    }
  };
  ratioSelect.addEventListener('change', (ev) => {
    const detailVal = (ev as CustomEvent<{ value?: string }>).detail?.value;
    handleRatioChange(detailVal ?? ratioSelect.value ?? ratioSelect.getAttribute('value') ?? '');
  });

  const handleUnitChange = (rawUnit: string) => {
    if ((MEASURE_UNITS as readonly string[]).includes(rawUnit)) {
      scale = convertScaleUnit(scale, rawUnit as MeasureUnit);
      syncToSession(completed.length > 0);
      render();
    }
  };
  unitSelect.addEventListener('change', (ev) => {
    const detailVal = (ev as CustomEvent<{ value?: string }>).detail?.value;
    handleUnitChange(detailVal ?? unitSelect.value ?? unitSelect.getAttribute('value') ?? '');
  });

  const applyCalibration = () => {
    if (!pendingCalibration) return;
    const known = Number(calInput.value);
    const next = calibrateScalePt(pendingCalibration[0], pendingCalibration[1], known, scale.unit);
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
    } else if (selectedIndex !== null && completed[selectedIndex]) {
      completed.splice(selectedIndex, 1);
      selectedIndex = null;
      syncToSession(true);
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
    selectedIndex = null;
    pendingCalibration = null;
    syncToSession(hadAny);
    render();
  });

  const copyMeasurements = () => {
    const lines = completed.map((item, idx) => {
      if (item.kind === 'area') {
        return `#${idx + 1} ${t('pdfMeasureArea')}: ${formatAreaPt2(polygonAreaPt2(item.points), scale)} (${t('pdfMeasurePerimeter')}: ${formatDistancePt(
          polygonPerimeterPt(item.points),
          scale,
        )})`;
      }
      if (item.kind === 'angle') {
        const deg = angleDegreesPt(item.points[0], item.points[1], item.points[2]);
        return `#${idx + 1} ${t('pdfMeasureAngle')}: ${deg !== null ? formatAngleDeg(deg) : '0°'}`;
      }
      return `#${idx + 1} ${t('pdfMeasureDistance')}: ${formatDistancePt(polylineLengthPt(item.points), scale)}`;
    });
    const text = lines.length > 0 ? lines.join('\n') : readout.textContent || '';
    void navigator.clipboard?.writeText(text).then(() => {
      window.clearTimeout(copiedFeedbackTimer);
      readout.textContent = t('pdfMeasureCopied');
      copiedFeedbackTimer = window.setTimeout(() => {
        copiedFeedbackTimer = 0;
        render();
      }, 1100);
    });
  };

  btnCopy.addEventListener('click', copyMeasurements);
  readout.addEventListener('click', copyMeasurements);

  const onKeyDown = (ev: KeyboardEvent) => {
    if (!opened) return;
    const typingInInput = document.activeElement === calInput;
    if (ev.code === 'Space' && !typingInInput) {
      stage.classList.add('is-panning');
      return;
    }
    if (ev.key === 'Escape') {
      ev.preventDefault();
      // Two-stage Esc: first cancel in-progress draft/calibration/selection; second Esc closes overlay.
      if (activePoints.length > 0 || pendingCalibration || selectedIndex !== null) {
        activePoints = [];
        cursorPoint = null;
        pendingCalibration = null;
        selectedIndex = null;
        render();
      } else {
        close();
      }
      return;
    }
    if (typingInInput) return;

    if (ev.key === 'Enter') {
      ev.preventDefault();
      finishActive();
    } else if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === 'z') {
      ev.preventDefault();
      undo();
    } else if ((ev.key === 'Delete' || ev.key === 'Backspace') && selectedIndex !== null && completed[selectedIndex]) {
      ev.preventDefault();
      completed.splice(selectedIndex, 1);
      selectedIndex = null;
      syncToSession(true);
      render();
    } else if (!ev.metaKey && !ev.ctrlKey && !ev.altKey) {
      const k = ev.key.toLowerCase();
      if (k === 'd') setMode('distance');
      else if (k === 'a') setMode('area');
      else if (k === 'g') setMode('angle');
      else if (k === 'c') setMode('calibrate');
      else if (k === 's') {
        snapEnabled = !snapEnabled;
        if (!snapEnabled) activeSnap = null;
        else ensurePdfAssetsLoaded();
        render();
      }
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

  const onLanguageChange = () => {
    syncLabels();
    if (opened) render();
  };

  const open = () => {
    if (disposed || opened) return;
    opened = true;
    if (!root.isConnected) document.body.append(root);
    root.hidden = false;
    syncLabels();
    snapshot = readPdfViewportSnapshot();
    syncStageBounds(snapshot);
    render();
    ensurePdfAssetsLoaded();
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onWindowBlur);
    window.addEventListener('resize', onWindowResize);
    window.addEventListener('languagechange', onLanguageChange);
    bar.focus({ preventScroll: true });
    rafId = window.requestAnimationFrame(watchViewport);
    onVisibilityChange?.(true);
  };

  const close = () => {
    if (!opened) return;
    opened = false;
    window.cancelAnimationFrame(rafId);
    window.clearTimeout(copiedFeedbackTimer);
    copiedFeedbackTimer = 0;
    activePoints = [];
    cursorPoint = null;
    pendingCalibration = null;
    selectedIndex = null;
    activeSnap = null;
    endBarDrag();
    hideLoupe();
    stage.classList.remove('is-panning');
    root.hidden = true;
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('keyup', onKeyUp);
    window.removeEventListener('blur', onWindowBlur);
    window.removeEventListener('resize', onWindowResize);
    window.removeEventListener('languagechange', onLanguageChange);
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
