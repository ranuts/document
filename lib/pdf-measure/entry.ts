import { t } from '@ranuts/shared/i18n';
import { isEmbedMode } from '../embed-mode';
import { COMPACT_VIEWPORT_MAX_WIDTH } from '../onlyoffice/viewport';
import type { PdfMeasureOverlayController } from './overlay';

const BUTTON_CLASS = 'pdf-measure-sidebar-entry';
const RULER_ICON =
  '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21.3 8.7 8.7 21.3a1 1 0 0 1-1.4 0l-4.6-4.6a1 1 0 0 1 0-1.4L15.3 2.7a1 1 0 0 1 1.4 0l4.6 4.6a1 1 0 0 1 0 1.4Z"/><path d="m7.5 10.5 2 2M10.5 7.5l2 2M13.5 4.5l2 2"/></svg>';

function isPdfEditorActive(): boolean {
  const frame = document.querySelector<HTMLIFrameElement>('#app iframe');
  if (!frame) return false;
  try {
    const win = frame.contentWindow as (Window & { Asc?: { editor?: { isPdfEditor?: () => boolean } } }) | null;
    if (typeof win?.Asc?.editor?.isPdfEditor === 'function') {
      return Boolean(win.Asc.editor.isPdfEditor());
    }
    return frame.src.includes('/pdfeditor/');
  } catch {
    return false;
  }
}

/**
 * PDF-only sidebar entry for distance/area measurement (#217).
 * Stays hidden for Word/Excel/PPT and lazy-loads the SVG overlay only when clicked.
 */
export function createPdfMeasureEntry() {
  let button: HTMLButtonElement | null = null;
  let overlay: PdfMeasureOverlayController | null = null;
  let loading = false;
  let disposed = false;

  const removeButton = () => {
    button?.remove();
    button = null;
  };

  const syncButtonLabel = () => {
    if (!button) return;
    const label = t('pdfMeasureSidebarEntry');
    button.title = label;
    button.setAttribute('aria-label', label);
  };

  const syncButtonState = (active: boolean) => {
    if (!button) return;
    button.setAttribute('aria-pressed', String(active));
    button.classList.toggle('active', active);
  };

  const toggle = async () => {
    if (disposed || loading || !isPdfEditorActive()) return;
    if (overlay) {
      if (overlay.isOpen()) overlay.close();
      else overlay.open();
      return;
    }
    loading = true;
    try {
      const mod = await import('./overlay');
      if (disposed) return;
      overlay = mod.createPdfMeasureOverlay((open) => syncButtonState(open));
      overlay.open();
    } finally {
      loading = false;
    }
  };

  const syncMount = () => {
    if (disposed || isEmbedMode() || !isPdfEditorActive()) {
      overlay?.close();
      removeButton();
      return;
    }
    const frame = document.querySelector<HTMLIFrameElement>('#app iframe');
    let doc: Document | null = null;
    let compact = false;
    try {
      doc = frame?.contentDocument ?? null;
      compact =
        frame?.contentWindow?.matchMedia?.(
          `(max-width: ${COMPACT_VIEWPORT_MAX_WIDTH}px), (pointer: coarse) and (max-height: ${COMPACT_VIEWPORT_MAX_WIDTH}px)`,
        ).matches ?? false;
    } catch {
      return;
    }
    const rail =
      doc?.querySelector(compact ? '#left-menu .tool-menu-btns' : '#right-menu .tool-menu-btns') ??
      doc?.querySelector('#left-menu .tool-menu-btns') ??
      null;
    if (!rail || !doc) {
      removeButton();
      return;
    }
    if (!button || button.ownerDocument !== doc) {
      removeButton();
      button = doc.createElement('button');
      button.type = 'button';
      button.className = `btn btn-category canfocused ${BUTTON_CLASS}`;
      button.innerHTML = RULER_ICON;
      syncButtonLabel();
      button.style.cssText =
        'display:flex;align-items:center;justify-content:center;padding:0;color:inherit;cursor:pointer;';
      button.addEventListener('mousedown', (ev) => ev.stopPropagation());
      button.addEventListener('click', (ev) => {
        ev.stopPropagation();
        void toggle();
      });
    }
    if (button.parentElement !== rail) {
      rail.append(button);
    }
    syncButtonState(overlay?.isOpen() ?? false);
  };

  const onReady = () => {
    syncMount();
    window.setTimeout(syncMount, 400);
  };
  const onResize = () => syncMount();
  const onLanguageChange = () => syncButtonLabel();

  const dispose = () => {
    disposed = true;
    window.removeEventListener('document:content-ready', onReady);
    window.removeEventListener('resize', onResize);
    window.removeEventListener('languagechange', onLanguageChange);
    window.removeEventListener('pagehide', dispose);
    overlay?.dispose();
    overlay = null;
    removeButton();
  };

  window.addEventListener('document:content-ready', onReady);
  window.addEventListener('resize', onResize);
  window.addEventListener('languagechange', onLanguageChange);
  window.addEventListener('pagehide', dispose);

  return {
    toggle: () => void toggle(),
    sync: syncMount,
    dispose,
  };
}
