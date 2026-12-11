# 2026-12-11: Bottom-docked, draggable PDF measurement toolbar with smart popover anchoring

## Context

After shipping the redesigned floating PDF measurement toolbar ([#344](https://github.com/ranuts/document/pull/344)), real-world usage showed that its fixed `top: 64px` placement sat directly over OnlyOffice's secondary ribbon (Zoom, Fit to Width, and hand/select buttons), blocking those controls while measuring, and users could not drag the toolbar out of the way.

## Thinking and evaluation

| Option                                                                                                                           | Status   | Reason                                                                                                                                                                                                                                                                   |
| -------------------------------------------------------------------------------------------------------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Move default position down to `top: 118px` (fixed)                                                                               | Rejected | OnlyOffice's top ribbon height changes when collapsed vs expanded (~70px vs ~112px), and a non-draggable bar can still obscure drawings near the top of a page.                                                                                                          |
| Default to bottom-center (`bottom: 46px`) + free pointer dragging via a left grip handle + dynamic calibration popover anchoring | Chosen   | Matches Figma/Miro/Acrobat floating toolbar ergonomics: completely clears the top OnlyOffice ribbon regardless of ribbon state and clears the ~28px bottom status bar, while letting users drag the bar anywhere inside the viewport and double-click the grip to reset. |

## Approach

- `lib/pdf-measure/overlay.ts`:
  - Changed `.pdf-measure-bar` default docking from `top: 64px` to `bottom: 46px` and moved `.pdf-measure-hint` to `bottom: 98px`.
  - Added a 6-dot `.pdf-measure-grip` handle (`ICONS.grip`) at the left edge of the toolbar (`cursor: grab` / `is-dragging` `cursor: grabbing`, `touch-action: none`).
  - Wired Pointer Events (`pointerdown` + `setPointerCapture`, `pointermove`, `pointerup`, `pointercancel`) on the bar (starting from the grip or non-interactive empty space, ignoring buttons/selects/inputs), clamping `(left, top)` within `8px` viewport margins and re-clamping on `window.resize`.
  - Added `dblclick` on the grip to reset to default bottom-center docking.
  - Replaced hardcoded `.pdf-measure-cal-pop` `top: 112px` with `positionCalPop()`, opening 8px above the bar when in the lower half of the viewport or 8px below when in the upper half, clamped inside viewport bounds.
- `test/unit/pdf-measure-toolbar-drag.test.ts`: added unit tests covering default bottom docking, grip drag + viewport clamping, interactive button guard, and double-click reset.

## Problems and fixes

- **Dragging over the OnlyOffice `<iframe>`**: Without `setPointerCapture`, moving the pointer quickly off the toolbar onto the cross-frame editor surface drops `pointermove` events. Fix: call `bar.setPointerCapture(ev.pointerId)` on `pointerdown` (guarded with `try/catch` for jsdom/synthetic events) and release on `pointerup`/`pointercancel`/`close()`.
- **Calibration popover detaching from dragged toolbar**: Previously `.pdf-measure-cal-pop` was hardcoded at `top: 112px; left: 50%`. Fix: dynamically anchor it to `bar.getBoundingClientRect()` on open, drag, and resize.

## Verification

- `pnpm test test/unit/pdf-measure-toolbar-drag.test.ts test/unit/pdf-measure-geometry.test.ts test/unit/pdf-measure-persist.test.ts test/unit/pdf-measure-snap.test.ts test/unit/changelog-index.test.ts`: passed.
- `pnpm run lint:ts` & `pnpm run format:check`: 0 warnings, 0 errors.
- Not verified locally: full Playwright E2E suite — delegated to GitHub Actions CI.

## Leftovers

- Optional future enhancement: persist user's preferred toolbar position across reloads in `localStorage` if users request it.
