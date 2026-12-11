// Extracted styles and inline SVG icons for the PDF measurement overlay.
const STYLE_ID = 'pdf-measure-overlay-styles';

export const ICONS = {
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

export function ensureStyles(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = OVERLAY_CSS;
  document.head.append(style);
}
