# 2026-12-11: Slim SW core precache (-69 files / -558 KB), extract PDF measure styles, and add coverage floors

## Context

After landing the PDF measurement tool (`lib/pdf-measure/*` + `pdf-lib`) and `ranui@1.0.0` ESM migration on `main` (`d10d418c`), a build and offline-precache audit surfaced three immediate improvements:

1. `APP_ASSETS_TO_CACHE` in `dist/sw.js` had grown to **143 files / 1,992.1 KB** because `bin/offline-assets.mjs` only partitioned `pdfjs-dist` into the optional `pdf` capability — leaving `pdf-lib` (`pdf-persist-*.js`, 415.3 KB), `lib/pdf-measure/{overlay,snap,mcp-bridge}`, and ~69 unused `ranui` dynamic icon/spinner chunks (`pacman`, `solar`, `add-user`, etc.) inside the mandatory first-install precache.
2. `vitest.config.ts` had per-directory coverage floors for `agent-plugin`, `history`, and `packages/*`, but none for the newly added `lib/pdf-measure/**/*.ts` (~112 KB).
3. `lib/pdf-measure/overlay.ts` (55.5 KB / 1,665 lines) embedded ~355 lines of inline CSS and SVG icon markup alongside the pointer/SVG/drag controller.

## Thinking and evaluation

| Option                                                                                                                                   | Status   | Reason                                                                                                                                                                                                                                                                       |
| ---------------------------------------------------------------------------------------------------------------------------------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Partition `pdf-lib` and `lib/pdf-measure/{overlay,pdf-persist,snap,mcp-bridge}.ts` into the `pdf` capability in `bin/offline-assets.mjs` | Chosen   | Keeps PDF-only measurement/persistence assets out of first-install SW precache for non-PDF visitors (-456.3 KB) while preserving full offline support when PDF capability is prepared or cached on demand.                                                                   |
| Allowlist only the `ranui` dynamic icon/spinner chunks the app can display offline                                                       | Chosen   | Cuts 69 unused icon/spinner HTTP requests (~102 KB) from SW install without touching any statically imported `ranui` component or offline-visible spinner (`circle-spin`, `loading`, `chevron-down`, `close`, `search`, `check`, `warning-circle-fill`, `info-circle-fill`). |
| Switch Vitest globally to `pool: 'vmThreads'`                                                                                            | Rejected | Benchmarked on the full 271-file suite: although much faster, Node `vm.Context` breaks cross-realm `Uint8Array instanceof Uint8Array` checks in ZIP/stream tests (`docx-zip`, `DecompressionStream`, `Buffer`). Reverted to the safe default `forks` pool.                   |
| Add `lib/pdf-measure` coverage floors in `vitest.config.ts`                                                                              | Chosen   | Guards pure-logic modules (`geometry.ts` 98% lines, `pdf-persist.ts` 99.5% lines) at 90% and the directory overall at 45% without blocking CI.                                                                                                                               |
| Extract inline CSS and SVG icons from `lib/pdf-measure/overlay.ts` to `lib/pdf-measure/styles.ts`                                        | Chosen   | Clean 355-line separation (1,665 → 1,311 lines) with zero behavior change.                                                                                                                                                                                                   |

## Approach

- **`bin/offline-assets.mjs`**:
  - Extended `capabilityFor()` to map `pdf-lib` and `lib/pdf-measure/{overlay,pdf-persist,snap,mcp-bridge}.ts` into `'pdf'`.
  - Added `isUnusedRanuiDynamicAsset()` to skip `ranui/dist/(chunks|pure)/` dynamic chunks outside the app's used icon/spinner allowlist.
- **`test/unit/offline-assets-build.test.ts`**: Added assertions verifying `pdf-persist.ts` / `overlay.ts` land in `capabilities.pdf` (not `core`) and unused `ranui` dynamic chunks (`pacman`) are excluded while used ones (`circle-spin`) remain in `core`.
- **`vitest.config.ts`**: Added coverage thresholds for `lib/pdf-measure/geometry.ts`, `lib/pdf-measure/pdf-persist.ts`, and `lib/pdf-measure/**/*.ts`.
- **`lib/pdf-measure/styles.ts` & `lib/pdf-measure/overlay.ts`**: Moved `STYLE_ID`, `ICONS`, `OVERLAY_CSS`, and `ensureStyles()` verbatim into `styles.ts` and imported them in `overlay.ts`.

## Problems and fixes

- **`pool: 'vmThreads'` cross-realm `Uint8Array` failures**: Testing `pool: 'vmThreads'` in `vitest.config.ts` caused failures across ZIP/stream unit tests (`docx-zip`, `document-reference-readers`, `save-stream-lifecycle`) because `Uint8Array` instances created inside a VM realm fail `instanceof Uint8Array` against Node built-ins. Reverted `pool: 'vmThreads'` immediately and documented per-file `@vitest-environment node` as the safe future path.

## Verification

- `pnpm run build` (`vite 8.4.2`): succeeded; `APP_ASSETS_TO_CACHE` dropped from **143 files / 1,992.1 KB** → **74 files / 1,434.0 KB** (**-69 files / -558.1 KB**).
- `prettier --check`, `oxlint --deny-warnings`, `pnpm run tsc`: 0 warnings, 0 errors.
- `vitest run` on all 15 affected unit test suites (`offline-assets-build`, `assistant-offline`, `pdf-measure-*`, `sw-*`): **15/15 files, 235/235 tests passed**.
- Not verified locally: full Playwright E2E, Cloudflare Pages semantics, and Docker E2E — delegated to GitHub Actions CI.

## Leftovers

- Safe Vitest speedup: guard `window` in `test/setup/vitest.ts` and opt pure-Node unit tests (~167/271 files) into `@vitest-environment node` instead of `vmThreads`.
- Continue modularizing large UI files (`lib/agent-plugin/ui/panel.ts` 134 KB, `packages/chat-ui/src/chat-view.ts` 60 KB, remaining `lib/pdf-measure/overlay.ts`).
- Evaluate removing `public/web-apps/vendor/monaco/monaco` (14 MB) and deduplicating `packages/agent-core/vendor/wllama-count` (19.5 MB) in dedicated follow-up PRs.
