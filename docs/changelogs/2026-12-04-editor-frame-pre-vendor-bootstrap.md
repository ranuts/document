# Pre-vendor editor frame bootstrap

Date: 2026-12-04 · PR: [#323](https://github.com/ranuts/document/pull/323) · Commit: `69c1fc3c`

## 1. Context

All 18 editor iframe guards in `lib/onlyoffice/iframe-guards.ts` were previously applied
from the host page via `prepareEditorIframe()`, which only started running at `onAppReady`
and re-polled on a 200 ms interval. Any guard that needed to claim a `window`-level hook
before OnlyOffice's own scripts executed (`unhandledrejection`, `error`, `SharedWorker`,
`onunload`) inherently raced the iframe's synchronous `<script>` boot sequence.

Related prior entries:

- [2026-10-17-open-retry-reporting.md](./2026-10-17-open-retry-reporting.md)
- [2026-12-04-ranuts-0.5.7-dedup-and-hardening.md](./2026-12-04-ranuts-0.5.7-dedup-and-hardening.md) (`#322`)

## 2. Thinking and evaluation

| Option                                                                                                                                                      | Decision                                | Reason                                                                                                                                                                                                               |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rely solely on `#322` (`re-seat win.onunhandledrejection` during `onAppReady` poll)                                                                         | **Deferred (kept as defense-in-depth)** | Fixes current `onunhandledrejection` race, but would miss early boot errors before `onAppReady` or a future OnlyOffice switch to `addEventListener('unhandledrejection')`                                            |
| Patch vendor `sdk-all-min.js` directly                                                                                                                      | **Rejected**                            | High maintenance cost on OnlyOffice upgrades                                                                                                                                                                         |
| Inject an inline `<script>` into the 4 editor `index.html` files                                                                                            | **Rejected**                            | Requires updating CSP SHA-256 hashes whenever the snippet changes                                                                                                                                                    |
| Load an external same-origin `<script src="../../common/editor-frame-bootstrap.js">` as the first `<script>` in `<head>` of all 4 editor `index.html` files | **Chosen**                              | Works under both `/` and GitHub Pages `/document/`, satisfies `script-src 'self'` without CSP hash churn, cached by `sw.js` under `/web-apps/`, and guarantees HTML parser execution order before all vendor scripts |

## 3. Approach

- Created `public/web-apps/apps/common/editor-frame-bootstrap.js`: synchronous 10-line IIFE
  that calls `window.parent.__ooBootstrapEditorFrame(window)` inside a `try/catch`
  (cross-origin safe).
- Added `<script src="../../common/editor-frame-bootstrap.js"></script>` immediately after
  `<title>` (strictly before all vendor `<script>` tags) in:
  - `public/web-apps/apps/documenteditor/main/index.html`
  - `public/web-apps/apps/spreadsheeteditor/main/index.html`
  - `public/web-apps/apps/presentationeditor/main/index.html`
  - `public/web-apps/apps/pdfeditor/main/index.html`
- `lib/onlyoffice/iframe-guards.ts`: exported `bootstrapEditorFrame(win)` (runs
  `installOpenFailureGuard`, `shadowSharedWorker`, `installUnloadPagehide`,
  `injectLocalChromeCss` synchronously) and `registerEditorFrameBootstrapHost()`.
- `lib/onlyoffice-editor.ts`: calls `registerEditorFrameBootstrapHost()` immediately
  before constructing `DocsAPI.DocEditor`.
- `test/unit/vendor-contract.test.ts`: pinned that `editor-frame-bootstrap.js` exists and
  is the first `<script` tag in all 4 editor entry HTML files.
- `test/unit/editor-frame-bootstrap.test.ts`: executes the real bootstrap script against a
  standard WHATWG `EventTarget` frame to verify pre-vendor guard installation and
  `AT_TARGET` precedence even over `addEventListener('unhandledrejection')`.

## 4. Problems and fixes

1. **Multi-app coverage**: initially considered only Word/Cell/Slide (`documenteditor`,
   `spreadsheeteditor`, `presentationeditor`); checking `vendor-contract.test.ts` revealed
   `pdfeditor/main/index.html` uses the same layout. **Fix**: wired all 4 apps and pinned
   all 4 in `vendor-contract.test.ts`.
2. **Base-path portability**: hardcoded `/editor-frame-bootstrap.js` would 404 on GitHub
   Pages `/document/`. **Fix**: placed under `public/web-apps/apps/common/` and referenced
   via relative `../../common/editor-frame-bootstrap.js`.

## 5. Verification

- Local: `vitest run test/unit/editor-frame-bootstrap.test.ts test/unit/vendor-contract.test.ts test/unit/onlyoffice-editor.test.ts test/unit/onlyoffice-open-failure.test.ts`
  — 4/4 files, 127/127 passed; `oxlint --deny-warnings` 0 warnings/errors; `prettier --check`
  passed.
- Remote CI: all checks passed and auto-rebased onto `main`.

## 6. Leftovers

- SDK-dependent guards (`AscCommon.x2t`, `DrawingDocument`, `fetchFonts`, save semantics)
  intentionally remain on `prepareEditorIframe()` because those vendor globals do not
  exist at `<head>` parse time.
