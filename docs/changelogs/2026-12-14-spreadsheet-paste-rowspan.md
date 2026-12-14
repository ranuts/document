# Preserve adjacent merged cells on HTML paste

## Context

Paste two groups of three adjacent cells, each spanning three columns and two
rows, into a spreadsheet. The exported XLSX should have six 3-by-2 merges.
With whitespace in the first continuation row and an empty second one, only
A1:C2 kept its full height.

## Thinking and evaluation

| Option                              | Decision | Scope                                                                     |
| ----------------------------------- | -------- | ------------------------------------------------------------------------- |
| Correct the cell SDK table importer | Chosen   | The importer has both the original span and the active row continuations. |
| Reconstruct merges after paste      | Rejected | The original spans are already lost at this point.                        |
| Rewrite clipboard markup globally   | Rejected | Would also affect other editors and unrelated paste formats.              |

## Approach

In `public/sdkjs/cell/sdk-all.js`, keep the original HTML rowspan during
the width scan. In the row builder, process a childless row when the first
column has a pending vertical merge. The existing row handler adds the
continuation cells. The change is recorded in `NOTICE`.

## Problems and fixes

The width scan subtracted the smallest rowspan from its siblings when every
cell spanned multiple rows. This changed equal spans from two to zero.
Separately, the row builder skipped an empty tr even when the preceding cells
covered the whole row. The fixture in `test/e2e/embed-regression.spec.ts`
exercises both cases using a synthetic HTML clipboard event.

Chrome also blocked script execution inside the SDK's sandboxed clipboard
iframe. The regression allows that specific diagnostic only for this test.
The iframe sandbox and the shared console checks are unchanged.

## Verification

The Chrome regression failed on main with five incorrect merge ranges.
The patched editor exported all six expected merge ranges and numeric values.
The multi-sheet XLSX and CSV round trips also passed in Chrome. The four
focused unit suites passed 54 tests. TypeScript and scoped lint checks passed.

## Leftovers

A vendor upgrade should rerun the paste regression. Native desktop clipboard
integration and other browsers were not exercised.
