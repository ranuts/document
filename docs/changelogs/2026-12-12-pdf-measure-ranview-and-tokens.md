# PDF Measurement Overlay & Repo-Wide SVG: Adopt `@alixex/ranview` (`Svg`), Extract `styles/pdf-measure.css`, and Complete `--ran-*` Token Alignment

## Context

In PR #353 (`lib/pdf-measure/styles.ts` extraction) and PR #354 (project-wide migration from `ranui/builder` to `@alixex/ranview`), `lib/pdf-measure/overlay.ts` was intentionally deferred until both landed because:

1. It still contained 24 imperative HTML `document.createElement(...)` calls and 2 SVG `document.createElementNS(...)` calls (alongside 2 remaining `createElementNS` calls in `lib/agent-plugin/ui/composer-selection.ts` and `lib/agent-plugin/ui/history-controls.ts`).
2. `lib/pdf-measure/styles.ts` was the only host-document module still injecting CSS via a runtime JS string (`<style>`), whereas every other host UI module uses Vite-bundled CSS files under `styles/`.
3. `lib/pdf-measure/styles.ts` still had hardcoded radii, sizes, shadows, typography, hover backgrounds, and a dark-mode contrast bug on `.pdf-measure-cal-apply` (`background: var(--ran-color-primary)` paired with hardcoded `color: #ffffff`, which becomes white-on-light-gray in dark mode).

## Thinking and evaluation

| Option                                                                                                                                 | Status   | Reason                                                                                                                                                                                                                 |
| -------------------------------------------------------------------------------------------------------------------------------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Migrate all HTML + SVG DOM creation in `lib/pdf-measure/overlay.ts` and remaining `createElementNS` sites to `@alixex/ranview` (`Svg`) | Chosen   | `@alixex/ranview@0.2.6` exports `Svg(tag)` (using `http://www.w3.org/2000/svg` internally), eliminating all 4 remaining `createElementNS` calls and 35+ imperative `createElement` calls across `lib/`                 |
| Move `OVERLAY_CSS` from `lib/pdf-measure/styles.ts` into a real `styles/pdf-measure.css` imported by `overlay.ts`                      | Chosen   | Aligns with `styles/{base,assistant,confirm-dialog,history}.css`; Vite minifies and emits `/assets/overlay-*.css` directly into the lazy `pdf` capability in `sw.js` with zero `APP_ASSETS_TO_CACHE` bloat             |
| Replace toolbar `<button>` controls with `<r-button>`                                                                                  | Rejected | `r-button` uses a closed shadow root without an imperative focus API; existing unit/E2E selectors (`button[aria-label="Area"]`, `getByRole('button', { name: 'Apply' })`) and keyboard focus require native `<button>` |
| Align remaining hardcoded CSS values in `styles/pdf-measure.css` to `ranui` `--ran-*` tokens and fix `.pdf-measure-cal-apply`          | Chosen   | Replaces hardcoded colors, radii, sizes, shadows, font sizes/weights, and motion durations with tokens verified against `public/ran-tokens.css`, and fixes dark-mode contrast on the Apply button                      |

## Approach

- [`styles/pdf-measure.css`](../../styles/pdf-measure.css):
  - Extracted `OVERLAY_CSS` from `lib/pdf-measure/styles.ts` into a real stylesheet imported by `lib/pdf-measure/overlay.ts`.
  - Aligned hardcoded values to defined `--ran-*` tokens (`--ran-radius-sm/md/full`, `--ran-size-5/7`, `--ran-shadow-elevated/menu`, `--ran-text-label-3`, `--ran-text-label-weight`, `--ran-text-heading-weight`, `--ran-text-mono-weight-medium`, `--ran-motion-duration-fast`, `--ran-color-focus`, `--ran-color-link`, `--ran-color-bg-hover`, `--ran-color-border-control`, `--ran-color-primary-hover`, `--ran-color-primary-text`).
  - Fixed `.pdf-measure-cal-apply` dark-mode contrast by replacing hardcoded `color: #ffffff` with `color: var(--ran-color-primary-text, #ffffff)` and adding `:focus-visible` and `:hover` rules.
- [`lib/pdf-measure/styles.ts`](../../lib/pdf-measure/styles.ts):
  - Removed `OVERLAY_CSS` and `ensureStyles()`; now exports only `ICONS`.
- [`lib/pdf-measure/overlay.ts`](../../lib/pdf-measure/overlay.ts):
  - Imported `'../../styles/pdf-measure.css'` and `{ ButtonBuilder, Div, InputBuilder, Span, Svg, View }` from `@alixex/ranview`.
  - Replaced all 24 HTML `document.createElement(...)` calls and both `document.createElementNS(...)` SVG calls (`svgEl` and `svg`) with `@alixex/ranview` builders.
- [`lib/agent-plugin/ui/composer-selection.ts`](../../lib/agent-plugin/ui/composer-selection.ts) & [`lib/agent-plugin/ui/history-controls.ts`](../../lib/agent-plugin/ui/history-controls.ts):
  - Migrated the last 2 `document.createElementNS('http://www.w3.org/2000/svg', 'svg')` sites (and imperative DOM creation in `history-controls.ts`) to `Svg('svg')` + `Svg('path')` + `@alixex/ranview` builders.
- [`test/unit/pdf-measure-toolbar-drag.test.ts`](../../test/unit/pdf-measure-toolbar-drag.test.ts):
  - Updated style assertions to read `styles/pdf-measure.css` directly and added a regression assertion ensuring `.pdf-measure-cal-apply` uses `var(--ran-color-primary-text)`.

## Problems and fixes

- **Dark-mode contrast bug on `.pdf-measure-cal-apply`**: `lib/pdf-measure/styles.ts` previously set `background: var(--ran-color-primary, #2563eb); color: #ffffff;`. Because `--ran-color-primary` switches to `#ededef` in dark mode, white text on `#ededef` was nearly unreadable. Fixed by switching to `var(--ran-color-primary-text, #ffffff)` and `var(--ran-color-primary-hover, #2a2a2e)` on hover, matching `.pdf-measure-done`.
- **Iframe-targeted elements**: `lib/pdf-measure/entry.ts` (`doc.createElement('button')`) and `lib/onlyoffice/guards/chrome.ts` / `readonly.ts` (`doc.createElement('style')`) target the OnlyOffice iframe's `contentDocument`. Because `@alixex/ranview` creates nodes in the host `document`, iframe-targeted DOM creation was intentionally left untouched.

## Verification

- `grep -rn "createElementNS" lib/ packages/`: 0 matches (all SVG creation now uses `@alixex/ranview` `Svg()`).
- `./node_modules/.bin/tsc --noEmit`: 0 errors.
- `./node_modules/.bin/oxlint lib/pdf-measure/ lib/agent-plugin/ui/composer-selection.ts lib/agent-plugin/ui/history-controls.ts test/unit/pdf-measure-toolbar-drag.test.ts`: 0 warnings, 0 errors.
- `./node_modules/.bin/prettier --check` (v3.10.2) on all modified/added files: passed.
- `./node_modules/.bin/vitest run test/unit/pdf-measure-*.test.ts test/unit/agent-history-controls.test.ts test/unit/offline-assets-build.test.ts test/unit/changelog-index.test.ts`: 7 files / 45 tests passed.
- `./node_modules/.bin/vite build --mode production && node bin/offline-assets.mjs`: confirmed `/assets/overlay-*.css` is partitioned into the lazy `pdf` capability in `dist/sw.js` (not added to `APP_ASSETS_TO_CACHE`).
- Full Playwright E2E suite (including `test/e2e/pdf-measure.spec.ts`) will run in CI.

## Leftovers

- Modularize large UI files (`lib/agent-plugin/ui/panel.ts` 134 KB, `packages/chat-ui/src/chat-view.ts` 60 KB) in dedicated follow-up PRs.
- Keep `packages/agent-core/vendor/wllama-count` (19.5 MB, carries 3 custom CPU patches + manifest checksums, lazy-loaded) and `public/web-apps/vendor/monaco/monaco` (14 MB, lazy-loaded by OnlyOffice View → Macros) unless product explicitly drops Macros or upstream `@wllama/wllama` absorbs all 3 CPU patches.
