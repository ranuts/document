// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LanguageCode, setLanguage } from '@ranuts/shared/i18n';
import { createPdfMeasureOverlay } from '../../lib/pdf-measure/overlay';

function pointerEvent(type: string, init: Partial<PointerEventInit> & { pointerId?: number } = {}): Event {
  const ev = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    button: init.button ?? 0,
    clientX: init.clientX ?? 0,
    clientY: init.clientY ?? 0,
  });
  Object.defineProperty(ev, 'pointerId', { value: init.pointerId ?? 1 });
  return ev;
}

describe('PDF measurement toolbar docking and dragging', () => {
  afterEach(() => {
    setLanguage(LanguageCode.EN);
    document.body.innerHTML = '';
    document.head.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('docks at bottom-center by default and does not cover the top OnlyOffice ribbon', () => {
    const ctrl = createPdfMeasureOverlay();
    ctrl.open();

    const styleText = readFileSync(resolve(__dirname, '../../styles/pdf-measure.css'), 'utf8');
    expect(styleText).toMatch(/\.pdf-measure-bar\s*\{[^}]*bottom:\s*46px/);
    expect(styleText).not.toMatch(/\.pdf-measure-bar\s*\{[^}]*top:\s*64px/);

    const bar = document.querySelector<HTMLElement>('.pdf-measure-bar');
    const grip = bar?.querySelector<HTMLElement>('.pdf-measure-grip');
    expect(bar).not.toBeNull();
    expect(grip).not.toBeNull();

    ctrl.dispose();
  });

  it('drags via the grip handle, clamps within the viewport, and resets on double-click', () => {
    Object.defineProperty(window, 'innerWidth', { value: 1200, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 800, configurable: true });

    const ctrl = createPdfMeasureOverlay();
    ctrl.open();

    const bar = document.querySelector<HTMLElement>('.pdf-measure-bar')!;
    const grip = bar.querySelector<HTMLElement>('.pdf-measure-grip')!;

    vi.spyOn(bar, 'getBoundingClientRect').mockReturnValue({
      left: 300,
      top: 710,
      right: 900,
      bottom: 754,
      width: 600,
      height: 44,
      x: 300,
      y: 710,
      toJSON: () => ({}),
    });

    // Drag to a valid location inside viewport
    grip.dispatchEvent(pointerEvent('pointerdown', { clientX: 310, clientY: 730, pointerId: 7 }));
    expect(bar.classList.contains('is-dragging')).toBe(true);

    bar.dispatchEvent(pointerEvent('pointermove', { clientX: 160, clientY: 230, pointerId: 7 }));
    expect(bar.style.left).toBe('150px');
    expect(bar.style.top).toBe('210px');
    expect(bar.style.bottom).toBe('auto');
    expect(bar.style.transform).toBe('none');

    // Drag beyond top-left and bottom-right edges: must clamp to 8px margin
    bar.dispatchEvent(pointerEvent('pointermove', { clientX: -500, clientY: -200, pointerId: 7 }));
    expect(bar.style.left).toBe('8px');
    expect(bar.style.top).toBe('8px');

    bar.dispatchEvent(pointerEvent('pointermove', { clientX: 2000, clientY: 2000, pointerId: 7 }));
    expect(bar.style.left).toBe('592px'); // 1200 - 600 - 8
    expect(bar.style.top).toBe('748px'); // 800 - 44 - 8

    bar.dispatchEvent(pointerEvent('pointerup', { clientX: 2000, clientY: 2000, pointerId: 7 }));
    expect(bar.classList.contains('is-dragging')).toBe(false);

    // Double-click grip resets back to default bottom-center docking
    grip.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
    expect(bar.style.left).toBe('');
    expect(bar.style.top).toBe('');
    expect(bar.style.bottom).toBe('');
    expect(bar.style.transform).toBe('');

    ctrl.dispose();
  });

  it('does not start dragging when pressing interactive toolbar buttons', () => {
    const ctrl = createPdfMeasureOverlay();
    ctrl.open();

    const bar = document.querySelector<HTMLElement>('.pdf-measure-bar')!;
    const areaBtn = bar.querySelector<HTMLButtonElement>('button[aria-label="Area"]')!;

    areaBtn.dispatchEvent(pointerEvent('pointerdown', { clientX: 400, clientY: 730, pointerId: 3 }));
    expect(bar.classList.contains('is-dragging')).toBe(false);

    ctrl.dispose();
  });

  it('references only --ran-* CSS custom properties defined in public/ran-tokens.css', () => {
    const ctrl = createPdfMeasureOverlay();
    ctrl.open();

    const styleText = readFileSync(resolve(__dirname, '../../styles/pdf-measure.css'), 'utf8');
    const tokensCss = readFileSync(resolve(__dirname, '../../public/ran-tokens.css'), 'utf8');
    const defined = new Set(Array.from(tokensCss.matchAll(/(--ran-[a-z0-9-]+)\s*:/g), (m) => m[1]));
    const referenced = new Set(Array.from(styleText.matchAll(/var\(\s*(--ran-[a-z0-9-]+)/g), (m) => m[1]));

    expect(referenced.size).toBeGreaterThan(0);
    for (const token of referenced) {
      expect(defined.has(token), `Undefined ranui token in PDF measurement overlay: ${token}`).toBe(true);
    }
    expect(styleText).toMatch(/\.pdf-measure-cal-apply\s*\{[^}]*color:\s*var\(--ran-color-primary-text/);

    ctrl.dispose();
  });

  it('localizes toolbar labels and reacts to live language switches', async () => {
    setLanguage(LanguageCode.EN);
    const ctrl = createPdfMeasureOverlay();
    ctrl.open();

    const distBtn = document.querySelector<HTMLButtonElement>('button[data-measure-mode="distance"]')!;
    const doneBtn = document.querySelector<HTMLButtonElement>('.pdf-measure-done')!;
    expect(distBtn.textContent).toBe('Distance');
    expect(doneBtn.textContent).toBe('Done');

    setLanguage(LanguageCode.ZH);
    await vi.waitFor(() => {
      expect(distBtn.textContent).toBe('测距');
      expect(doneBtn.textContent).toBe('完成');
    });

    ctrl.dispose();
  });
});
