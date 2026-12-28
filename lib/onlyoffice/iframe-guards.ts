import { installOpenFailureGuard } from './open-failure';
import { injectLocalChromeCss } from './guards/chrome';
import { shadowSharedWorker } from './guards/shared-worker';
import { installFetchFontsGuard } from './guards/fetch-fonts';
import { installServerlessImagePipeline } from './guards/image-pipeline';
import { installServerlessSaveSemantics } from './guards/serverless-save';
import { installLongActionLeakGuard } from './guards/long-action';
import { installStdevaGuard } from './guards/stdeva';
import { installSeriesSettingsGuard } from './guards/series-settings';
import { installFontLoadAcceleration, watchFontLoadAcceleration } from './guards/font-loading';
import { installCommentSelectionGuard } from './guards/comment-selection';
import { installCanvasLossGuard } from './guards/canvas-loss';
import { releaseWasmBinary } from './guards/wasm-binary-release';
import { installSingleUnloadPrompt } from './guards/unload-prompt';
import { installUnloadPagehide } from './guards/unload-pagehide';
import { installHintFallbackGuard } from './guards/hint-fallback';
import { installAboutSourceNotice } from './guards/about-source';
import { installBadImageUrlGuard } from './guards/bad-image-url';
import { installX2tWorkerProxy } from './guards/x2t-worker';
import { installAssistantFocusGuard } from './guards/assistant-focus';

/**
 * Same-origin preparation of the editor iframe, applied from onAppReady and
 * onDocumentReady. Every treatment is idempotent and independent: each one
 * patches the vendor build by name, flags the frame it patched, and reports
 * whether it is in place. They are re-applied on a timer because the SDK
 * pieces they hook land at different points of the editor boot.
 *
 * Each guard lives in its own file under ./guards with the defect it exists
 * for written down next to it. None of them is optional -- every one is a
 * production bug that reached users.
 *
 * Returns true once every guard whose absence would still be felt later has
 * landed on some frame, so the caller can stop re-applying: the guards required
 * before a document can be opened and saved, focus ownership, and the wasm binary
 * release, which reports "in place" once it is watching for x2t rather than
 * once it has released -- x2t can load long after this timer is gone (see
 * ./guards/wasm-binary-release).
 */
/**
 * Pre-vendor synchronous bootstrap invoked from `<head>` of each editor iframe
 * (`public/web-apps/apps/common/editor-frame-bootstrap.js`) before any
 * OnlyOffice script executes. Installing window-level guards here guarantees
 * our listeners and property hooks sit ahead of vendor code without racing a
 * parent-frame polling timer.
 */
export function bootstrapEditorFrame(win: Window): void {
  installOpenFailureGuard(win);
  shadowSharedWorker(win);
  installUnloadPagehide(win);
  watchFontLoadAcceleration(win);
  if (win.document) injectLocalChromeCss(win.document);
}

/** Expose the pre-vendor bootstrap bridge on the host window before mounting an editor iframe. */
export function registerEditorFrameBootstrapHost(host: Window = window): void {
  (host as Window & { __ooBootstrapEditorFrame?: (frame: Window) => void }).__ooBootstrapEditorFrame =
    bootstrapEditorFrame;
}

export function prepareEditorIframe(): boolean {
  let fullyApplied = false;
  for (let i = 0; i < window.frames.length; i++) {
    try {
      const win = window.frames[i];
      const doc = win.document;
      if (!doc) continue;

      installOpenFailureGuard(win);
      injectLocalChromeCss(doc);
      const assistantFocusGuarded = installAssistantFocusGuard(win);

      const sharedWorkerShadowed = shadowSharedWorker(win);
      const fetchFontsGuarded = installFetchFontsGuard(win);
      const imagePipelineInstalled = installServerlessImagePipeline(win);
      const longActionGuarded = installLongActionLeakGuard(win);

      installSeriesSettingsGuard(win);
      installStdevaGuard(win);
      const fontLoadAccelerated = installFontLoadAcceleration(win);
      installCommentSelectionGuard(win);
      installCanvasLossGuard(win, doc);
      installSingleUnloadPrompt(win);
      installUnloadPagehide(win);
      installHintFallbackGuard(win);
      installBadImageUrlGuard(win);
      const x2tWorkerProxied = installX2tWorkerProxy(win);
      // Save tracking wraps the final converter, including the worker proxy.
      const saveSemanticsInstalled = installServerlessSaveSemantics(win);
      installAboutSourceNotice(doc);
      const wasmBinaryHandled = releaseWasmBinary(win);

      if (
        sharedWorkerShadowed &&
        fetchFontsGuarded &&
        imagePipelineInstalled &&
        saveSemanticsInstalled &&
        longActionGuarded &&
        x2tWorkerProxied &&
        wasmBinaryHandled &&
        assistantFocusGuarded &&
        // Font acceleration also attaches the NeedStyles clamp once
        // DrawingDocument exists; stopping the poll before that leaves open
        // on the unclamped path (NeedStyles 15 forever).
        fontLoadAccelerated
      ) {
        fullyApplied = true;
      }
    } catch {
      // cross-origin frame -- not the editor, skip
    }
  }
  return fullyApplied;
}
