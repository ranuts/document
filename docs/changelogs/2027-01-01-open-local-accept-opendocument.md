# 2027-01-01: Include `.odt`, `.ods`, `.odp`, `.rtf`, and `.txt` in the landing-page file picker (#384)

## Context

In [#384](https://github.com/ranuts/document/issues/384), a user reported that clicking "Open a file" on the landing page did not list `.odt`, `.ods`, or `.odp` under supported file types, forcing them to switch the OS dialog to "All files".

`lib/document.ts` already included `.odt,.ods,.odp,.rtf,.txt` in the in-editor picker, but `public/open-local.js` (which drives the landing-page `[data-open-local]` file picker) had drifted and still listed only `.docx,.xlsx,.pptx,.doc,.xls,.ppt,.csv,.pdf`.

## Thinking and evaluation

| Option                                                                                        | Status   | Reason                                                                                       |
| --------------------------------------------------------------------------------------------- | -------- | -------------------------------------------------------------------------------------------- |
| Sync `public/open-local.js` `input.accept` with `lib/document.ts` and pin both in a unit test | Chosen   | One-line fix with zero runtime risk and a regression test preventing future drift.           |
| Share a module between `public/open-local.js` and `lib/document.ts`                           | Rejected | `public/open-local.js` is a zero-bundler static script loaded directly by static HTML pages. |

## Approach

- Updated `public/open-local.js` `input.accept` to `.docx,.xlsx,.pptx,.doc,.xls,.ppt,.csv,.pdf,.odt,.ods,.odp,.rtf,.txt`.
- Added a unit test in `test/unit/pending-open-handoff.test.ts` verifying that `public/open-local.js` and `lib/document.ts` stay identical and include `.odt`, `.ods`, `.odp`, `.rtf`, and `.txt`.

## Problems and fixes

- None.

## Verification

- `vitest run test/unit/pending-open-handoff.test.ts`
- `oxlint --deny-warnings` & Prettier

## Leftovers

- The second part of #384 (`RuntimeError: indirect call signature mismatch` on complex `.odt` files in `x2t.wasm`) is tracked separately once a minimal reproducing `.odt` is obtained.
