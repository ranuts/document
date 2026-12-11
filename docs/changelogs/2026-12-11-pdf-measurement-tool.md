# PDF Measurement Tool: Calibration, Geometry, ISO 32000-1 Persistence & Vector Snapping

## Context

GitHub issue [#217](https://github.com/ranuts/document/issues/217) requested PDF distance and area measurement (commonly used for architectural floor plans, CAD exports, and engineering drawings). The vendored OnlyOffice PDF editor supports viewing, comments, and free-text annotations, but has no native ruler, scale calibration, polyline/polygon measurement, vector snapping, or ISO 32000-1 §12.9 measurement annotation writer.

Goals:

- Keep the tool **on-demand and PDF-only**: zero startup payload impact on Word/Excel/PowerPoint or embed mode, and no modifications to vendored `public/sdkjs/` or `x2t` binaries.
- Deliver full measurement parity across four phases: (1) on-demand ruler entry + distance/polyline/area/calibration; (2) PDF page-coordinate anchoring across scroll/zoom, architectural scale presets, 3-point angle, orthogonal `Shift` snap, wheel forwarding + `Space` pan; (3) standard ISO 32000-1 §12.9 PDF persistence through the existing PDF export stream + auto-restore on reopen; (4) vector endpoint/midpoint snapping + 4× Canvas Loupe magnifier.
- Land cleanly via PRs [#341](https://github.com/ranuts/document/pull/341) (Phases 1–2) and [#342](https://github.com/ranuts/document/pull/342) (Phases 3–4).

## Thinking and evaluation

| Option                                                                      | Status             | Rationale                                                                                                                                                                                        |
| --------------------------------------------------------------------------- | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Patch vendored `public/sdkjs/` PDF editor UI directly                       | Rejected           | High maintenance burden across OnlyOffice upgrades; breaks vendor-contract discipline.                                                                                                           |
| Lazy-loaded host-side SVG overlay anchored to `Asc.editor.DocumentRenderer` | Chosen             | Zero impact on non-PDF editors (`~7 kB` gzip lazy chunk), survives vendor upgrades, full control over SVG labels, snap reticles, and 4× canvas loupe.                                            |
| Store measurements in screen pixels only                                    | Rejected           | Measurements drift on scroll or zoom; unusable on multi-page or zoomed drawings.                                                                                                                 |
| Anchor measurements in PDF page points `{ pageIndex, xPt, yPt }`            | Chosen             | Exact alignment via `DocumentRenderer.drawingPages` + `file.pages`, immune to zoom/scroll, directly convertible to PDF user space for persistence.                                               |
| Separate "Save PDF" button inside the measurement toolbar                   | Rejected           | Duplicates existing editor save/export UX (`save-stream.ts`). Hooking the existing PDF export stream keeps one unified save mental model and preserves concurrent OnlyOffice edits.              |
| Hand-rolled PDF incremental writer vs. lazy-loaded `pdf-lib`                | Chosen (`pdf-lib`) | Handles classic xref tables and PDF 1.5+ compressed `/XRef` & `/ObjStm` streams reliably; lazy-loaded only when ruler is opened or when exporting a PDF with measurements (`0 kB` initial cost). |
| Reuse existing `pdfjs-dist` dependency for vector path extraction           | Chosen             | Already in `package.json`; zero new dependencies for vector endpoint/midpoint snapping.                                                                                                          |

## Approach

- **Entry & lazy loading**: `lib/pdf-measure/entry.ts` mounts `.pdf-measure-sidebar-entry` into the PDF editor sidebar rail only when `isPdfEditor()` is active (hidden on Word/Excel/PPT and embed mode) and disposes cleanly on `pagehide`. Wired in `index.ts`.
- **Geometry & viewport projection**:
  - `lib/pdf-measure/geometry.ts`: PDF-point distance, polyline length, Shoelace polygon area & perimeter, 3-point angle (`0–180°`), 45° `Shift` snap, architectural ratio presets (`1:1` – `1:500`), and two-point calibration across `mm / cm / m / in / ft`.
  - `lib/pdf-measure/viewport.ts`: reads `Asc.editor.DocumentRenderer` (`width`, `documentWidth`, `scrollX/Y`, `zoom`, `drawingPages`, `file.pages`) and `#id_viewer` bounds; projects between stage CSS pixels and PDF points; forwards wheel events directly to `dr.scrollVertical` / `dr.scrollHorizontal`; exposes `#id_viewer` `<canvas>` safely across iframe realms.
- **Session store & ISO 32000-1 §12.9 persistence**:
  - `lib/pdf-measure/store.ts`: lightweight in-memory session state tracking `measurements`, `scale`, `hadPersistedAnnotations`, and monotonic `revision` / `savedRevision` without retaining duplicate PDF `ArrayBuffer` copies (reads from `getDocmentObj().file` on demand).
  - `lib/pdf-measure/pdf-persist.ts`: embeds standard `/Line` (`/IT /LineDimension`), `/PolyLine` (`/IT /PolyLineDimension`), and `/Polygon` (`/IT /PolygonDimension`) annotations with `/Measure` scale dictionaries and Form XObject `/AP` appearance streams so Chrome, Preview, Acrobat, and Bluebeam render them natively. Accounts for `/Rotate` (0/90/180/270) and `/CropBox` origin offsets bidirectionally; strips prior `ranuts-measure-*` annotations on re-save (including when cleared to empty); enforces finite-number checks and vertex/annotation caps on untrusted PDFs.
  - `lib/onlyoffice/save-stream.ts` & `lib/onlyoffice-editor.ts`: intercepts PDF export streams when `needsPdfMeasurementSync()` is true, resets measurement session on document switch, and keeps `unsaved-guard` synchronized with `hasUnsavedPdfMeasurements()`.
- **Vector snapping & 4× Canvas Loupe**:
  - `lib/pdf-measure/snap.ts`: lazily parses page operator lists via `pdfjs-dist` worker, decodes both legacy path ops and PDF.js v5/v6 compact `DrawOPS` `Float32Array` `constructPath` buffers with CTM + `viewport.transform` (handling `/Rotate` and `/CropBox`), and builds an LRU-bounded (10-page) 2D spatial grid prioritizing endpoints (`END`) over midpoints (`MID`).
  - `lib/pdf-measure/overlay.ts`: single-row floating toolbar (`Distance`, `Area`, `Angle`, `Calibrate`, `Snap`, scale preset, unit, `Undo`, `Clear`, `Copy`, `Done`), outward-normal polygon edge labels, cyan/amber snap reticles, and a 4× circular Canvas Loupe with live crosshair.

## Problems and fixes

1. **Synthetic `WheelEvent` on `#id_overlay` did not scroll OnlyOffice PDF viewer**
   - Root cause: OnlyOffice handles scroll internally via `DocumentRenderer` rather than bubbling synthetic wheel events from overlay elements.
   - Fix: `forwardWheelToEditor()` in `lib/pdf-measure/viewport.ts` invokes `dr.scrollVertical` / `dr.scrollHorizontal` directly (verified `scrollDeltaY: 140` in Chrome).
2. **4× Loupe canvas check failed across iframe realms**
   - Root cause: `#id_viewer` lives in the editor iframe's `Window`, so `el instanceof HTMLCanvasElement` evaluated against the parent window returned `false`.
   - Fix: `getPdfViewerCanvas()` in `lib/pdf-measure/viewport.ts` checks `el.tagName === 'CANVAS'`.
3. **PDF.js v6 `constructPath` used compact `DrawOPS` opcodes (`0..4`), not `pdfjs.OPS`**
   - Root cause: Live inspection of `page.getOperatorList()` under `pdfjs-dist@6.5.438` showed `constructPath` stores `0=moveTo, 1=lineTo, 2=curveTo, 3=quadraticCurveTo, 4=closePath` in its `Float32Array`.
   - Fix: Updated `extractSnapPointsFromOps()` in `lib/pdf-measure/snap.ts` to decode `DrawOPS` directly (verified exact `105.83 mm` snap on a 300 pt vector rectangle in Chrome).
4. **Double-click completion failed on SVG re-render**
   - Root cause: `ev.preventDefault()` on `pointerdown` suppressed `dblclick` synthesis, and `PointerEvent.detail` is always `0` per spec.
   - Fix: Removed `ev.preventDefault()` on `pointerdown` (using `user-select: none` on `.pdf-measure-stage`) and added timestamp + distance (`< 380 ms`, `< 6 px`) double-click detection in `lib/pdf-measure/overlay.ts`.
5. **Independent code review findings (3 P0 + 6 P1)**
   - Fixed rotated (`/Rotate` 90/180/270) and cropped (`/CropBox`) coordinate transforms in `pdf-persist.ts` and `snap.ts`; ensured clearing all measurements strips previously persisted annotations on save; eliminated `PDFWorker` leaks on parse failure or rapid document switch; added untrusted PDF finite/count caps, indirect `PDFRef` dereferencing, `readonly` / `unsaved-guard` synchronization, LRU snap cache cap, off-page skip, and window-blur cleanup.
6. **CI `format:check` failed on 2 files in PR #342**
   - Fix: Ran Prettier on `lib/pdf-measure/overlay.ts` and `lib/pdf-measure/pdf-persist.ts` (`e08f79e`), verified `pnpm run format:check` passed across the repo.

## Verification

- **Unit tests**: `pnpm test test/unit/pdf-measure-geometry.test.ts test/unit/pdf-measure-persist.test.ts test/unit/pdf-measure-snap.test.ts` — **13/13 passed** (covering geometry, calibration, ISO 32000-1 round-trip, rotated/cropped pages, clear-on-save stripping, and `DrawOPS` + viewport-transformed vector snap).
- **Static & formatting checks**: `pnpm run lint:ts` (`oxlint` 778 files + workspace `tsc --noEmit`: 0 warnings, 0 errors) and `pnpm run format:check` (all matched files formatted).
- **Real Chrome E2E**: Verified on `vite preview dist` with `channel: 'chrome'` — calibration (`100 px = 10 m`), distance, area with outward edge pills, 90° angle, wheel scroll anchoring (`scrollDeltaY: 140`), vector corner snap (`105.83 mm` on 300 pt rect), 4× Canvas Loupe rendering, PDF export via existing save stream containing `/LineDimension` + `/Measure` + `/AP`, and fresh-tab reopen auto-restoring the measurement with 0 `pageerror`s.
- **CI**: Both PR [#341](https://github.com/ranuts/document/pull/341) and PR [#342](https://github.com/ranuts/document/pull/342) passed all required checks (Lint, E2E shards, CF Pages semantics, Docker E2E, Preview smoke) and merged to `main`.

## Leftovers

- **i18n**: Measurement toolbar labels and hints are currently English-only; wire them into `packages/shared/src/i18n/messages/*` across all 7 locales in a follow-up.
- **Landing page / SEO visibility**: Update `content/*/home.json` and `content/*/open/pdf.md` so users and search engines can discover the PDF measurement capability.
- **Vector intersection snapping**: Current snap supports endpoints and midpoints; segment-segment intersection snapping can be added to `lib/pdf-measure/snap.ts` if architectural users request it.
