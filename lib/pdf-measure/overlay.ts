import 'ranui/select';
import '../../styles/pdf-measure.css';
import { ButtonBuilder, Div, InputBuilder, Span, Svg, View } from '@alixex/ranview';
import { ICONS } from './styles';
import { drawShape, drawSnapMarker } from './renderer';
import { createMeasureLoupe } from './loupe';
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

function createRanSelect(
  className: string,
  ariaLabel: string,
  options: Array<{ value: string; label: string }>,
  initialValue: string,
): RanSelectEl {
  return View('r-select')
    .class(`pdf-measure-rselect ${className}`)
    .attr('aria-label', ariaLabel)
    .attr('value', initialValue)
    .children(...options.map((opt) => View('r-option').attr('value', opt.value).text(opt.label).build()))
    .build() as RanSelectEl;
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

  const root = Div().class('pdf-measure-root').build();
  root.hidden = true;

  const svg = Svg('svg').attr('class', 'pdf-measure-svg').build() as unknown as SVGSVGElement;
  const stage = Div().class('pdf-measure-stage').build();
  stage.append(svg);

  const mkSegBtn = (modeKey: MeasureToolMode, icon: string) => {
    const b = ButtonBuilder()
      .attr('type', 'button')
      .class('pdf-measure-seg-btn')
      .attr('data-measure-mode', modeKey)
      .build();
    b.innerHTML = `${icon}<span></span>`;
    return b;
  };

  const btnDistance = mkSegBtn('distance', ICONS.distance);
  const btnArea = mkSegBtn('area', ICONS.area);
  const btnAngle = mkSegBtn('angle', ICONS.angle);
  const btnCalibrate = mkSegBtn('calibrate', ICONS.calibrate);
  const segGroup = Div().class('pdf-measure-seg').children(btnDistance, btnArea, btnAngle, btnCalibrate).build();

  const btnSnap = ButtonBuilder().attr('type', 'button').class('pdf-measure-snap').attr('aria-pressed', 'true').build();
  btnSnap.innerHTML = `${ICONS.snap}<span></span>`;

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
  const selectsWrap = Div().class('pdf-measure-selects').children(ratioSelect, unitSelect).build();

  const readout = ButtonBuilder().attr('type', 'button').class('pdf-measure-readout').build();

  const mkGhostIcon = (icon: string) => {
    const b = ButtonBuilder().attr('type', 'button').class('pdf-measure-ghost').build();
    b.innerHTML = icon;
    return b;
  };

  const btnUndo = mkGhostIcon(ICONS.undo);
  const btnClear = mkGhostIcon(ICONS.clear);
  const btnCopy = mkGhostIcon(ICONS.copy);
  const actionsWrap = Div().class('pdf-measure-actions').children(btnUndo, btnClear, btnCopy).build();

  const btnClose = ButtonBuilder().attr('type', 'button').class('pdf-measure-done').build();

  const sep1 = Span().class('pdf-measure-sep').build();
  const sep2 = Span().class('pdf-measure-sep').build();

  const grip = Div().class('pdf-measure-grip').attr('role', 'presentation').build();
  grip.innerHTML = ICONS.grip;

  const bar = Div()
    .class('pdf-measure-bar')
    .attr('tabindex', '-1')
    .attr('role', 'toolbar')
    .children(grip, segGroup, btnSnap, selectsWrap, sep1, readout, sep2, actionsWrap, btnClose)
    .build();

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
  const calLabel = Span().class('pdf-measure-cal-label').build();
  const calInput = InputBuilder()
    .attr('type', 'number')
    .attr('min', '0.0001')
    .attr('step', 'any')
    .class('pdf-measure-input')
    .build();
  const calUnitTag = Span().class('pdf-measure-cal-label').build();
  const calApply = ButtonBuilder().attr('type', 'button').class('pdf-measure-cal-apply').build();
  const calPop = Div().class('pdf-measure-cal-pop').children(calLabel, calInput, calUnitTag, calApply).build();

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

  const loupe = createMeasureLoupe();

  const hint = Div().class('pdf-measure-hint').build();

  root.append(stage, loupe.el, bar, calPop, hint);

  const syncStageBounds = (snap: PdfViewportSnapshot | null) => {
    const rect = snap?.stageRect ?? { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
    stage.style.left = `${rect.left}px`;
    stage.style.top = `${rect.top}px`;
    stage.style.width = `${rect.width}px`;
    stage.style.height = `${rect.height}px`;
    svg.setAttribute('viewBox', `0 0 ${Math.max(1, rect.width)} ${Math.max(1, rect.height)}`);
  };

  const render = () => {
    const snap = snapshot ?? readPdfViewportSnapshot();
    if (!snap) return;
    snapshot = snap;
    svg.innerHTML = '';

    for (let i = 0; i < completed.length; i++) {
      const item = completed[i];
      drawShape(svg, item.kind, item.points, snap, scale, false, selectedIndex === i);
    }

    if (pendingCalibration) {
      drawShape(svg, 'calibrate', pendingCalibration, snap, scale, false);
    }

    const previewPts = cursorPoint && activePoints.length > 0 ? [...activePoints, cursorPoint] : activePoints;
    if (previewPts.length > 0) {
      drawShape(svg, mode, previewPts, snap, scale, true);
    }

    if (activeSnap) {
      drawSnapMarker(svg, activeSnap, snap);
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

  const hideLoupe = () => loupe.hide();

  const updateLoupe = (ev: PointerEvent, snapped: SnapPoint | null) => {
    if (!opened || stage.classList.contains('is-panning')) {
      loupe.hide();
      return;
    }
    loupe.update(ev, snapped, snapshot, stage.getBoundingClientRect());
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
