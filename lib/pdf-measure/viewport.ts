import type { MeasurePoint, PagePoint } from './geometry';

export interface PdfPageProjection {
  pageIndex: number;
  /** Page width/height in PDF points (72 pt = 1 in). */
  widthPt: number;
  heightPt: number;
  /** Rendered page top-left & dimensions inside the #id_viewer stage in CSS pixels. */
  stageX: number;
  stageY: number;
  stageW: number;
  stageH: number;
}

export interface PdfViewportSnapshot {
  /** Stage bounding rect in top-window client coordinates (aligned to #id_viewer canvas). */
  stageRect: { left: number; top: number; width: number; height: number };
  scrollX: number;
  scrollY: number;
  zoom: number;
  pages: PdfPageProjection[];
  /** Compact signature for cheap rAF dirty checking. */
  signature: string;
}

interface OnlyOfficeDocumentRenderer {
  width?: number;
  height?: number;
  documentWidth?: number;
  scrollX?: number;
  scrollY?: number;
  scrollMaxX?: number;
  scrollMaxY?: number;
  zoom?: number;
  scrollVertical?: (y: number) => void;
  scrollHorizontal?: (x: number) => void;
  drawingPages?: Array<{ X: number; Y: number; W: number; H: number }>;
  file?: { pages?: Array<{ W: number; H: number }> };
}

function getEditorFrame(): HTMLIFrameElement | null {
  return document.querySelector<HTMLIFrameElement>('#app iframe');
}

/**
 * Snapshot the OnlyOffice PDF viewer's exact page rectangles and viewport transform.
 * Returns null if the PDF editor iframe or renderer is not ready.
 */
export function readPdfViewportSnapshot(): PdfViewportSnapshot | null {
  const frame = getEditorFrame();
  if (!frame) return null;
  try {
    const win = frame.contentWindow as
      (Window & { Asc?: { editor?: { DocumentRenderer?: OnlyOfficeDocumentRenderer } } }) | null;
    const doc = frame.contentDocument;
    const dr = win?.Asc?.editor?.DocumentRenderer;
    const viewer = doc?.getElementById('id_viewer');
    if (!dr || !viewer) return null;

    const frameRect = frame.getBoundingClientRect();
    const viewerRect = viewer.getBoundingClientRect();
    const stageRect = {
      left: frameRect.left + viewerRect.left,
      top: frameRect.top + viewerRect.top,
      width: viewerRect.width,
      height: viewerRect.height,
    };

    const viewW = Number(dr.width) || viewerRect.width;
    const docW = Number(dr.documentWidth) || 0;
    const scrollX = Number(dr.scrollX) || 0;
    const scrollY = Number(dr.scrollY) || 0;
    const zoom = Number(dr.zoom) > 0 ? Number(dr.zoom) : 1;
    const centerOffsetX = docW > 0 && docW < viewW ? (viewW - docW) / 2 : 0;

    const rawPages = dr.file?.pages ?? [];
    const drawingPages = dr.drawingPages ?? [];
    const pages: PdfPageProjection[] = [];
    const count = Math.min(rawPages.length, drawingPages.length);
    for (let i = 0; i < count; i++) {
      const p = rawPages[i];
      const dp = drawingPages[i];
      if (!p || !dp || p.W <= 0 || p.H <= 0 || dp.W <= 0 || dp.H <= 0) continue;
      pages.push({
        pageIndex: i,
        widthPt: p.W,
        heightPt: p.H,
        stageX: centerOffsetX + dp.X - scrollX,
        stageY: dp.Y - scrollY,
        stageW: dp.W,
        stageH: dp.H,
      });
    }

    const signature = `${Math.round(stageRect.left)},${Math.round(stageRect.top)},${Math.round(
      stageRect.width,
    )},${Math.round(stageRect.height)}|${Math.round(scrollX)},${Math.round(scrollY)}|${zoom.toFixed(4)}|${pages.length}`;

    return { stageRect, scrollX, scrollY, zoom, pages, signature };
  } catch {
    return null;
  }
}

/** Convert a point in #id_viewer stage CSS pixels to PDF page coordinates (points). */
export function stageToPagePt(pt: MeasurePoint, snap: PdfViewportSnapshot, preferredPageIndex?: number): PagePoint {
  if (snap.pages.length === 0) {
    // Fallback if pages aren't populated yet: assume 96 CSS px = 72 pt at current zoom.
    const factor = 72 / (96 * snap.zoom);
    return { pageIndex: 0, xPt: pt.x * factor, yPt: pt.y * factor };
  }

  let target =
    preferredPageIndex !== undefined ? snap.pages.find((p) => p.pageIndex === preferredPageIndex) : undefined;
  if (!target) {
    target = snap.pages.find(
      (p) => pt.x >= p.stageX && pt.x <= p.stageX + p.stageW && pt.y >= p.stageY && pt.y <= p.stageY + p.stageH,
    );
  }
  if (!target) {
    // Pick vertically nearest page when clicking slightly outside page margins.
    let best = snap.pages[0];
    let bestDist = Infinity;
    for (const p of snap.pages) {
      const cy = p.stageY + p.stageH / 2;
      const d = Math.abs(pt.y - cy);
      if (d < bestDist) {
        bestDist = d;
        best = p;
      }
    }
    target = best;
  }

  return {
    pageIndex: target.pageIndex,
    xPt: ((pt.x - target.stageX) * target.widthPt) / target.stageW,
    yPt: ((pt.y - target.stageY) * target.heightPt) / target.stageH,
  };
}

/** Project a PDF page-anchored point back to #id_viewer stage CSS pixels. */
export function pagePtToStage(pt: PagePoint, snap: PdfViewportSnapshot): MeasurePoint {
  const page = snap.pages.find((p) => p.pageIndex === pt.pageIndex);
  if (!page) {
    const factor = (96 * snap.zoom) / 72;
    return { x: pt.xPt * factor, y: pt.yPt * factor };
  }
  return {
    x: page.stageX + (pt.xPt * page.stageW) / page.widthPt,
    y: page.stageY + (pt.yPt * page.stageH) / page.heightPt,
  };
}

/** Return the OnlyOffice PDF viewer's main <canvas> (#id_viewer) for the 4× magnifier loupe. */
export function getPdfViewerCanvas(): HTMLCanvasElement | null {
  const frame = getEditorFrame();
  if (!frame) return null;
  try {
    const el = frame.contentDocument?.getElementById('id_viewer');
    // Use tagName check because #id_viewer lives in the iframe's Window realm (instanceof HTMLCanvasElement is false cross-frame).
    return el && el.tagName === 'CANVAS' ? (el as HTMLCanvasElement) : null;
  } catch {
    return null;
  }
}

/** Forward wheel events from our overlay stage to the OnlyOffice PDF renderer so scrolling works seamlessly. */
export function forwardWheelToEditor(ev: WheelEvent): void {
  const frame = getEditorFrame();
  if (!frame) return;
  try {
    const win = frame.contentWindow as
      (Window & { Asc?: { editor?: { DocumentRenderer?: OnlyOfficeDocumentRenderer } } }) | null;
    const dr = win?.Asc?.editor?.DocumentRenderer;
    if (!dr) return;
    if (ev.deltaY !== 0 && typeof dr.scrollVertical === 'function') {
      const nextY = Math.max(0, Math.min(dr.scrollMaxY ?? Infinity, (dr.scrollY ?? 0) + ev.deltaY));
      dr.scrollVertical(nextY);
    }
    if (ev.deltaX !== 0 && typeof dr.scrollHorizontal === 'function') {
      const nextX = Math.max(0, Math.min(dr.scrollMaxX ?? Infinity, (dr.scrollX ?? 0) + ev.deltaX));
      dr.scrollHorizontal(nextX);
    }
  } catch {
    /* Ignore cross-origin or detached frames. */
  }
}
