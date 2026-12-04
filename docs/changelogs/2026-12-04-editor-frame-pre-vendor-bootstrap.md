# Pre-vendor editor frame bootstrap

Previously, all editor iframe guards (`installOpenFailureGuard`, `shadowSharedWorker`,
`installUnloadPagehide`, `injectLocalChromeCss`, and the SDK-specific hooks) were
installed from the host page via `prepareEditorIframe()` starting at `onAppReady` and
re-polled on a timer. Any guard that needed to claim a `window`-level hook before
OnlyOffice's own scripts executed raced the iframe boot sequence: under CI or slow-device
load, `sdk-all-min.js` could register its `onunhandledrejection` handler first and emit a
spurious `asc_onError(-82)` before our guard's `stopImmediatePropagation()` ran (because
WHATWG DOM dispatches `unhandledrejection` at `AT_TARGET` in registration order regardless
of `capture`).

## Changes

- Added a minimal synchronous pre-vendor bootstrap script
  `public/web-apps/apps/common/editor-frame-bootstrap.js` loaded as the very first
  `<script>` in `<head>` of all four editor entry pages (`documenteditor`,
  `spreadsheeteditor`, `presentationeditor`, `pdfeditor`).
- Exported `bootstrapEditorFrame(win)` and `registerEditorFrameBootstrapHost()` from
  `lib/onlyoffice/iframe-guards.ts`, registering the host bridge in
  `lib/onlyoffice-editor.ts` before constructing `DocsAPI.DocEditor`.
- Window-level guards (`installOpenFailureGuard`, `shadowSharedWorker`,
  `installUnloadPagehide`, `injectLocalChromeCss`) now execute synchronously inside the
  editor iframe before any vendor script parses or runs, eliminating the registration-order
  race for both `onunhandledrejection` and `addEventListener('unhandledrejection')`.
- `prepareEditorIframe()` remains idempotent for post-SDK hooks (`AscCommon.x2t`,
  `DrawingDocument`, save semantics, font loading) and as a fallback.
- Pinned the `<head>` script-order contract in `test/unit/vendor-contract.test.ts` and
  added `test/unit/editor-frame-bootstrap.test.ts`.
