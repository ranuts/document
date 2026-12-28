# 2026-12-28: Synchronously hook font-load guard in `bootstrapEditorFrame` to fix offline reload race

## Context

In Docker E2E CI (`test/e2e/agent-document-references.spec.ts`), offline reloads after `context.setOffline(true); page.reload()` intermittently timed out at 180s waiting for `window.__ooFrames.readyEditor()`.

Inspecting the Playwright `trace.zip` from run `52311561067` (job `161783186245`) revealed a real production race condition:

- During the online boot, `prepareEditorIframe()`'s polling timer installed `installFontLoadAcceleration(win)` in time, disabling `IsNeedDefaultFonts()` and clamping `NeedStyles` so only the 8 font faces used by the document were downloaded and cached by the Service Worker.
- During the fast offline reload from SW cache, OnlyOffice created `Asc.editor` and called `IsNeedDefaultFonts()` / `LoadDocumentFonts()` **before** the parent frame's polling timer ticked. OnlyOffice then requested 7 default/unclamped font faces (`/fonts/060, 061, 067, 068, 069, 070, 268`) that were never cached online, failed with `net::ERR_INTERNET_DISCONNECTED`, emitted `[OO] editor error`, and stalled editor startup.

## Thinking and evaluation

| Option                                                                                            | Status   | Reason                                                                                                                                                                                                                                                                                              |
| ------------------------------------------------------------------------------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Synchronously watch `Asc`/`Asc.editor`/`AscCommon.g_font_loader` from `bootstrapEditorFrame(win)` | Chosen   | Follows the existing pre-vendor bootstrap pattern (`lib/onlyoffice/iframe-guards.ts` and `wasm-binary-release.ts`); guarantees `IsNeedDefaultFonts`, `LoadDocumentFonts`, and `CheckFontNeeds` are patched before OnlyOffice's first font request, fixing both real offline reloads and Docker E2E. |
| Warm SW on `/` in `agent-document-references.spec.ts` only                                        | Rejected | Tested in PR #380 run `52311561067` and still failed at the same line; warming SW made offline reload even faster, exposing the polling race in `font-loading.ts`.                                                                                                                                  |
| Precache all default font faces in `sw.js`                                                        | Rejected | Re-introduces 3.2 MB of unnecessary font downloads that Guard 15a was explicitly built to eliminate.                                                                                                                                                                                                |

## Approach

- **`lib/onlyoffice/guards/font-loading.ts`**: Set `fontApi.IsNeedDefaultFonts = () => false` immediately when `Asc.editor` exists, and added `watchFontLoadAcceleration(win)` using configurable property watchers on `Asc`, `Asc.editor`, `FontLoader`, `WordControl`, `m_oDrawingDocument`, and `AscCommon.g_font_loader`.
- **`lib/onlyoffice/iframe-guards.ts`**: Invoked `watchFontLoadAcceleration(win)` synchronously inside `bootstrapEditorFrame(win)` before vendor scripts execute (`prepareEditorIframe()` remains as an idempotent fallback).
- **`test/unit/editor-frame-bootstrap.test.ts`**: Added a unit test verifying synchronous `IsNeedDefaultFonts`, `LoadDocumentFonts`, and `CheckFontNeeds` hooking without any polling timer.

## Problems and fixes

- Disproved the initial SW-cold-boot hypothesis by inspecting `1-trace.network` and `1-trace.trace` from the failed Docker artifact instead of guessing.

## Verification

- `vitest run test/unit/editor-frame-bootstrap.test.ts test/unit/font-need-styles.test.ts`
- `oxlint --deny-warnings` & Prettier
- Full GitHub Actions CI across local E2E, Cloudflare Pages semantics E2E, and Docker image E2E.

## Leftovers

- None.
