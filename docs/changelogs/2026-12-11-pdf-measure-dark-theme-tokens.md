# 2026-12-11: Fix PDF measurement toolbar dark-mode tokens (`--ran-color-surface` → `--ran-color-bg-elevated`)

## Context

In dark mode, the PDF measurement floating toolbar and hint pill rendered with a white background while inner controls (segmented track, `<r-select>`, and readout) rendered dark, leaving the active `Distance` button and `Done` button nearly illegible (light text on white background).

## Thinking and evaluation

| Option                                                                                                                                                                                                          | Status   | Reason                                                                                                                                                                               |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Add a local `@media (prefers-color-scheme: dark)` / `[data-theme="dark"]` override in `lib/pdf-measure/overlay.ts`                                                                                              | Rejected | Duplicates theme logic already owned by `ranui`'s token sheet (`public/ran-tokens.css`) and risks drifting from the rest of the editor.                                              |
| Replace undefined `--ran-color-surface` with real `ranui` semantic tokens (`--ran-color-bg-elevated`, `--ran-color-bg`, `--ran-color-primary`, `--ran-color-primary-text`) and pin token validity in unit tests | Chosen   | Single source of truth via `public/ran-tokens.css`; automatically follows light and dark themes with guaranteed contrast, and a unit test prevents future undefined `--ran-*` typos. |

## Approach

- `lib/pdf-measure/overlay.ts`:
  - Replaced all 7 references to the non-existent `--ran-color-surface` with `--ran-color-bg-elevated` (toolbar, hint pill, calibration popover, active segment pill), `--ran-color-bg` (calibration input), and `--ran-color-primary` / `--ran-color-primary-text` (`Done` button).
  - Updated `.pdf-measure-seg-btn[aria-pressed="true"]` to use `var(--ran-color-bg-elevated)` + `var(--ran-color-text)` + `var(--ran-color-border)` ring so active mode buttons maintain crisp contrast in both themes.
- `test/unit/pdf-measure-toolbar-drag.test.ts`:
  - Added a regression test verifying every `--ran-*` custom property referenced in `lib/pdf-measure/overlay.ts` is defined in `public/ran-tokens.css`.

## Problems and fixes

- **Undefined `--ran-color-surface` fallback**: `ranui` defines `--ran-color-bg` and `--ran-color-bg-elevated`, not `--ran-color-surface`. Every `var(--ran-color-surface, #ffffff)` silently fell back to `#ffffff` in dark mode. Fix: migrated all 7 references to real `ranui` tokens and added the `public/ran-tokens.css` existence assertion in `test/unit/pdf-measure-toolbar-drag.test.ts`.

## Verification

- `pnpm test test/unit/pdf-measure-*.test.ts test/unit/changelog-index.test.ts`: passed (including the new token-existence regression test).
- `pnpm run lint:ts` and Prettier formatting: 0 warnings, 0 errors.
- Verified visually in real Chrome (`channel: 'chrome'`) in both dark mode (`data-theme="dark"`) and light mode: toolbar shell, active segment button, `<r-select>`, readout, ghost icons, `Done` button, and hint pill all render with clean theme-consistent contrast.

## Leftovers

- None.
