import { View } from '@alixex/ranview';
import { type PdfViewportSnapshot, getPdfViewerCanvas, pagePtToStage } from './viewport';
import type { SnapPoint } from './snap';

export interface MeasureLoupe {
  readonly el: HTMLCanvasElement;
  hide(): void;
  update(ev: PointerEvent, snapped: SnapPoint | null, snapshot: PdfViewportSnapshot | null, stageRect: DOMRect): void;
}

export function createMeasureLoupe(): MeasureLoupe {
  const el = View('canvas')
    .class('pdf-measure-loupe')
    .attr('width', '112')
    .attr('height', '112')
    .build() as HTMLCanvasElement;
  const ctx = el.getContext('2d');

  const hide = () => {
    el.style.display = 'none';
  };

  const update = (ev: PointerEvent, snapped: SnapPoint | null, snapshot: PdfViewportSnapshot | null, rect: DOMRect) => {
    if (!ctx || !snapshot || rect.width <= 0 || rect.height <= 0) {
      hide();
      return;
    }
    const viewerCanvas = getPdfViewerCanvas();
    if (!viewerCanvas || viewerCanvas.width === 0 || viewerCanvas.height === 0) {
      hide();
      return;
    }

    const localPt = snapped
      ? pagePtToStage(snapped, snapshot)
      : { x: ev.clientX - rect.left, y: ev.clientY - rect.top };
    const scaleX = viewerCanvas.width / rect.width;
    const scaleY = viewerCanvas.height / rect.height;
    const zoomFactor = 4;
    const size = el.width;
    const srcW = (size / zoomFactor) * scaleX;
    const srcH = (size / zoomFactor) * scaleY;
    const srcX = localPt.x * scaleX - srcW / 2;
    const srcY = localPt.y * scaleY - srcH / 2;

    ctx.clearRect(0, 0, size, size);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, size, size);
    try {
      ctx.drawImage(viewerCanvas, srcX, srcY, srcW, srcH, 0, 0, size, size);
    } catch {
      hide();
      return;
    }

    const mid = size / 2;
    ctx.strokeStyle = snapped ? (snapped.kind === 'endpoint' ? '#06b6d4' : '#f59e0b') : '#2563eb';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(mid, 6);
    ctx.lineTo(mid, mid - 6);
    ctx.moveTo(mid, mid + 6);
    ctx.lineTo(mid, size - 6);
    ctx.moveTo(6, mid);
    ctx.lineTo(mid - 6, mid);
    ctx.moveTo(mid + 6, mid);
    ctx.lineTo(size - 6, mid);
    ctx.stroke();

    if (snapped) {
      const tag = snapped.kind === 'endpoint' ? 'END' : 'MID';
      ctx.fillStyle = snapped.kind === 'endpoint' ? '#0891b2' : '#d97706';
      ctx.fillRect(mid - 16, size - 20, 32, 14);
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 9px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'center';
      ctx.fillText(tag, mid, size - 10);
    }

    const offset = 22;
    const left = ev.clientX + offset + size > window.innerWidth - 8 ? ev.clientX - offset - size : ev.clientX + offset;
    const top = ev.clientY - offset - size < 8 ? ev.clientY + offset : ev.clientY - offset - size;
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
    el.style.borderColor = snapped ? (snapped.kind === 'endpoint' ? '#06b6d4' : '#f59e0b') : '#2563eb';
    el.style.display = 'block';
  };

  return { el, hide, update };
}
