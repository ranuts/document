# 2026-12-11: Localize PDF measurement toolbar and sidebar entry across all 7 UI languages

## Context

When opening the PDF measurement tool in a non-English shell locale (e.g. Simplified Chinese), the OnlyOffice editor chrome rendered in Chinese while the PDF measurement sidebar button tooltip, floating toolbar controls (`Distance`, `Area`, `Angle`, `Calibrate`, `Snap`, `Custom`, `Done`), calibration popover, clipboard feedback, and hint bar remained hardcoded in English.

## Thinking and evaluation

| Option                                                                                                                                    | Status   | Reason                                                                                                                                                                |
| ----------------------------------------------------------------------------------------------------------------------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Add a local `zh`/`en` dictionary inside `lib/pdf-measure/`                                                                                | Rejected | Drops the other 5 shipped shell locales (`ja`, `ko`, `de`, `es`, `pt`) and bypasses `test/unit/i18n-completeness.test.ts`.                                            |
| Add `pdfMeasure*` keys to `@ranuts/shared/i18n` across all 7 locale tables and subscribe to `languagechange` in `overlay.ts` / `entry.ts` | Chosen   | Single source of truth for all 7 shipped locales, enforced automatically by `test/unit/i18n-completeness.test.ts`, and updates live when the user switches languages. |

## Approach

- `packages/shared/src/i18n/types.ts` & `packages/shared/src/i18n/messages/{en,zh-CN,ja,ko,de,es,pt}.ts`: added 35 `pdfMeasure*` keys covering sidebar entry, toolbar mode buttons, snap toggle, scale/unit aria-labels, `Custom` scale option, action tooltips, `Done`, drag grip, calibration popover, readout/clipboard feedback, and all 6 hint bar states.
- `lib/pdf-measure/entry.ts`: wired `t('pdfMeasureSidebarEntry')` and a `languagechange` listener (cleaned up on `dispose()`).
- `lib/pdf-measure/overlay.ts`: added `syncLabels()`, replaced all hardcoded English strings with `t(...)`, added `data-measure-mode` attributes for locale-independent selectors, and subscribed to `languagechange` while open.
- `test/unit/pdf-measure-toolbar-drag.test.ts`: added a test verifying live EN → ZH toolbar localization.

## Problems and fixes

- **Async locale chunk loading on `setLanguage(LanguageCode.ZH)`**: In `@ranuts/shared/i18n`, switching to an unloaded locale triggers an async `loadLocale(lang)` and re-dispatches `languagechange` once the chunk arrives. Wiring `syncLabels()` + `render()` to `window`'s `languagechange` event ensures labels refresh automatically as soon as the locale chunk resolves.

## Verification

- `pnpm --filter @ranuts/shared build` + `pnpm test test/unit/i18n-completeness.test.ts test/unit/i18n-locales.test.ts test/unit/i18n.test.ts test/unit/pdf-measure-*.test.ts test/unit/changelog-index.test.ts`: passed.
- `pnpm run lint:ts` & Prettier formatting: 0 warnings, 0 errors.
- Not verified locally: full Playwright E2E suite — delegated to GitHub Actions CI.

## Leftovers

- None.
