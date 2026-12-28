import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { registerEditorFrameBootstrapHost } from '../../lib/onlyoffice/iframe-guards';
import { isOpenRetryInFlight, registerOpenAttempt, setOpenRunner } from '../../lib/onlyoffice/open-failure';
import { resetOpenState } from '../../lib/onlyoffice/open-state';

const BOOTSTRAP_SRC = readFileSync(
  resolve(__dirname, '../../public/web-apps/apps/common/editor-frame-bootstrap.js'),
  'utf8',
);

describe('pre-vendor editor frame bootstrap', () => {
  beforeEach(() => {
    resetOpenState();
    setOpenRunner(() => Promise.resolve());
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    delete (window as Window & { __ooBootstrapEditorFrame?: unknown }).__ooBootstrapEditorFrame;
  });

  it('installs window-level guards synchronously before vendor scripts execute', () => {
    registerEditorFrameBootstrapHost(window);
    registerOpenAttempt({ fileName: 'boot.xlsx', fileType: 'xlsx' });

    const doc = document.implementation.createHTMLDocument('Document Editor - ONLYOFFICE');
    const target = new EventTarget();
    const sendEvent = vi.fn();
    let vendorOnUnloadCalled = false;
    const frame = Object.assign(target, {
      parent: window,
      document: doc,
      SharedWorker: class FakeSharedWorker {},
      onunload: null as ((event: Event) => void) | null,
      Asc: { editor: { sendEvent } },
    }) as unknown as Window;

    // 1. Pre-vendor bootstrap runs first in <head>.
    new Function('window', BOOTSTRAP_SRC)(frame);

    // 2. Vendor scripts execute afterward: they see SharedWorker shadowed,
    //    local chrome CSS injected, and unload redirected to pagehide.
    expect((frame as unknown as { SharedWorker?: unknown }).SharedWorker).toBeUndefined();
    expect(doc.getElementById('oo-local-chrome-css')).not.toBeNull();
    expect(doc.title).toBe('Document Editor');

    frame.onunload = () => {
      vendorOnUnloadCalled = true;
    };
    target.dispatchEvent(new Event('pagehide'));
    expect(vendorOnUnloadCalled).toBe(true);

    // 3. Even if vendor registers via addEventListener('unhandledrejection'),
    //    our pre-vendor guard sits first in AT_TARGET order and suppresses -82.
    const vendorListener = vi.fn(() => sendEvent('asc_onError', -82, -1));
    target.addEventListener('unhandledrejection', vendorListener);

    const event = new Event('unhandledrejection', { cancelable: true });
    Object.defineProperty(event, 'reason', {
      value: new Error("Document conversion failed: Cannot read properties of undefined (reading 'Id')"),
    });
    target.dispatchEvent(event);

    expect(isOpenRetryInFlight()).toBe(true);
    expect(vendorListener).not.toHaveBeenCalled();
    expect(sendEvent).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(true);
  });

  it('synchronously hooks font-load acceleration before vendor scripts can request default fonts', () => {
    registerEditorFrameBootstrapHost(window);
    const doc = document.implementation.createHTMLDocument('Document Editor - ONLYOFFICE');
    const frame = Object.assign(new EventTarget(), {
      parent: window,
      document: doc,
      location: { pathname: '/web-apps/apps/documenteditor/main/index.html' },
    }) as unknown as Window & {
      Asc?: {
        editor?: {
          IsNeedDefaultFonts?: () => boolean;
          WordControl?: { m_oDrawingDocument?: { CheckFontNeeds?: () => void } };
        };
      };
      AscCommon?: { g_font_loader?: { LoadDocumentFonts?: () => void } };
      __ooFontLoadAccelerated?: boolean;
      __ooFontNeedStylesHooked?: boolean;
    };

    // Pre-vendor bootstrap runs before Asc / AscCommon exist.
    new Function('window', BOOTSTRAP_SRC)(frame);

    const origLoad = vi.fn();
    const origCheck = vi.fn();
    frame.Asc = {};
    frame.Asc.editor = { IsNeedDefaultFonts: () => true };
    expect(frame.Asc.editor.IsNeedDefaultFonts?.()).toBe(false);

    frame.AscCommon = {};
    frame.AscCommon.g_font_loader = { LoadDocumentFonts: origLoad };
    expect(frame.__ooFontLoadAccelerated).toBe(true);
    expect(frame.AscCommon.g_font_loader.LoadDocumentFonts).not.toBe(origLoad);

    frame.Asc.editor.WordControl = { m_oDrawingDocument: { CheckFontNeeds: origCheck } };
    expect(frame.__ooFontNeedStylesHooked).toBe(true);
    expect(frame.Asc.editor.WordControl.m_oDrawingDocument?.CheckFontNeeds).not.toBe(origCheck);
  });

  it('ignores cross-origin parent access errors without throwing', () => {
    const crossOriginFrame = {
      get parent() {
        throw new DOMException('Blocked a frame with origin', 'SecurityError');
      },
    };
    expect(() => new Function('window', BOOTSTRAP_SRC)(crossOriginFrame)).not.toThrow();
  });
});
