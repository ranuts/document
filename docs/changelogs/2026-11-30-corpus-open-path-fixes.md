# Corpus open-path fixes + PDF export (Nightly POI)

Date: 2026-11-30 · PR: [#313](https://github.com/ranuts/document/pull/313) · Branch: `cursor/corpus-ole-case-dc38`

## Intro

Nightly Apache POI corpus runs were red for a mix of real open failures (`-82`), Chromium renderer crashes, libpng console noise that L0 treated as fatal, and canvas Save-as-PDF that blew past the flat 180 s product/corpus wall. This branch is a thorough open-path repair pass: every fixture that could be opened by rewriting bytes _before_ x2t / Chromium saw them was fixed in `@ranuts/converter` and wired through `lib/converter.ts`. Quarantine is empty again. Product-side PDF export speedups (PDFA off for ordinary `.pdf`, warm-worker font reuse, longer idle, size-scaled timeout) live in the companion note [2026-11-30-pdf-export-perf.md](./2026-11-30-pdf-export-perf.md).

## Commits (oldest → newest)

| SHA           | Summary                                                                                                |
| ------------- | ------------------------------------------------------------------------------------------------------ |
| `3f81f7a`     | OLE directory stream-name canonicalize + libpng L0 allowlist + early quarantine / deep-PDF size skip   |
| `33db2fa`     | Pathological DOCX deep-table flatten on open                                                           |
| `0a18c73`     | Strip broken PNG `cHRM` / `iCCP` chunks before OLE open                                                |
| `a2c2fcc`     | Word 95 East-Asian FIB `wIdent` repair (Bug51944)                                                      |
| `570de94`     | PPT `SlidePersistAtom` persistId repair (`2100a8…ppt`)                                                 |
| `32b658d`     | Corpus deep-PDF size-scaled timeout (raise OOM skip ceiling)                                           |
| `4d2e2e2`     | Product PDF: no unconditional PDFA, warm-worker fonts, 90 s idle, size-scaled timeout                  |
| _(follow-up)_ | Narrow false positives: PNG drops only broken `cHRM`/`iCCP`; nuclear table flatten needs extreme depth |

## False-positive tightenings

### PNG colour profiles

- **Risk.** The first PNG pass dropped _every_ `cHRM` / `iCCP`, so a calibrated image opened and re-saved would silently lose colour management.
- **Tighten.** `isBrokenChrmChunk` / `isBrokenIccpChunk` keep sRGB-like chromaticity and zlib-shaped ICC payloads; only extreme / zero-area / truncated chunks are stripped.

### DOCX table nuclear flatten

- **Risk.** Nuclear flatten fired on `opens > 256` alone, so a report with hundreds of independent shallow tables would lose all table structure.
- **Tighten.** Soft path still returns null when nesting ≤ `DOCX_MAX_TABLE_DEPTH` (32). Nuclear (`DOCX_NUCLEAR_TABLE_DEPTH = 256`) only runs after depth already exceeds the soft cap, and only when depth or opens is extreme; mid-range over-cap nesting uses careful unwrap and keeps outer tables.

## Per-fixture

### 47950 (OLE stream case) — `47950_lower` / `47950_upper` and kin

- **Cause.** POI case fixtures store OLE2 / CFB directory entry names under the wrong case (`worddocument`, `1table`, …). x2t looks up `WordDocument` / `1Table` / `PowerPoint Document` / `Workbook` by exact match and returns open conversion failure `-82`.
- **Fix.** `canonicalizeOleStreamNames` (`packages/converter/src/ole-canonicalize.ts`) rewrites only directory names to the canonical Office spellings; stream bytes are untouched. Non-OLE input and already-canonical files return the same `Uint8Array` reference.
- **Status.** Opens. Wired for `.doc` / `.ppt` / `.xls` in `lib/converter.ts`.

### deep-table-cell.docx

- **Cause.** POI `deep-table-cell.docx` nests on the order of ~20k `<w:tbl>` levels. Chromium dies during layout (renderer crash takes the Playwright worker with it).
- **Fix.** `preprocessDocx` now caps nesting (`DOCX_MAX_TABLE_DEPTH = 32` in `docx-zip.ts`): tables beyond the cap are carefully unwrapped; only extreme nesting (`DOCX_NUCLEAR_TABLE_DEPTH = 256`, or over-cap depth with opens > 256) falls back to a paragraph-only nuclear flatten. Many shallow sibling tables are left alone. Ruby unwrap still runs first.
- **Status.** Opens (content simplified at extreme depth). Removed from quarantine.

### PNG / libpng noise (POI slideshows)

- **Cause.** Some POI slideshow / compound fixtures embed PNGs whose ancillary `cHRM` / `iCCP` chunks make Chromium's bundled libpng emit `libpng warning: extreme cHRM…` / `zero area` as `console.error`. L0 treats those as fatal even when the raster still decodes.
- **Fix.** Two layers: (1) L0 allowlist `/libpng warning/i` in `test/e2e/lib/l0.ts`; (2) `sanitizeEmbeddedPngs` / `sanitizePngChunks` (`png-sanitize.ts`) drop only _broken_ `cHRM` / `iCCP` (extreme / zero-area / truncated) from embedded PNGs on `.doc` / `.ppt` open — valid colour profiles are kept.
- **Status.** Quiet under L0; sanitizer preferred over allowlist-only.

### Bug51944.doc

- **Cause.** Word 95 East-Asian fixture (`nFib` in 101–104) stores `FibBase.wIdent` as `0xA699` instead of the documented `0xA5DC`. x2t rejects the open with `-82`.
- **Fix.** `repairLegacyWordFib` (`ole-word-fib.ts`) rewrites only the identity when the legacy `nFib` range matches; rest of the stream intact.
- **Status.** Opens. Dropped from quarantine.

### 2100a8…ppt (`2100a8d44da546f97ab7795c500a58bed6cb655d.ppt`)

- **Cause.** Master `SlidePersistAtom` stores `persistIdRef` as `0x00020000` instead of PersistDirectory id `2`. LibreOffice / Impress refuse the file; our x2t open returns `-82`.
- **Fix.** `repairPptSlidePersistIds` (`ole-ppt-persist.ts`) rewrites absurd leaf `persistIdRef` values when exactly one well-known rewrite (high-half / byte-swap / low-16) lands on a real directory id.
- **Status.** Opens. Dropped from quarantine.

### Bug61268.doc (deep PDF)

- **Cause.** ~6 MB `.doc` opens and ordinary-saves fine, but canvas Save-as-PDF exceeded the flat 180 s corpus / product timeout. Early branch also skipped deep PDF above 2048 KB, so this fixture never exercised export.
- **Fix.** Corpus: size-scaled PDF timeout (`~50 ms/KB`, clamp `[180s, 900s]`) and raise `DEEP_PDF_MAX_KB` default to 16 384. Product: see companion PDF perf note (no unconditional PDFA, warm fonts, 90 s worker idle, `saveRequestTimeoutMs` size scale for PDF/PDFA).
- **Status.** Open/save green; deep PDF no longer skipped by the 2 MB ceiling. Remaining wall is still CDocumentRenderer layout inside x2t (not a harness skip).

## Wiring in `lib/converter.ts`

Open path (non-new) preprocessing, in order:

| Extension             | Pipeline                                                                           |
| --------------------- | ---------------------------------------------------------------------------------- |
| `.xls` (OLE)          | `canonicalizeOleStreamNames`                                                       |
| `.xlsx` / HTML-as-xls | SheetJS HTML→XLSX (unchanged)                                                      |
| `.doc`                | `canonicalizeOleStreamNames` → `repairLegacyWordFib` → `sanitizeEmbeddedPngs`      |
| `.ppt`                | `canonicalizeOleStreamNames` → `repairPptSlidePersistIds` → `sanitizeEmbeddedPngs` |
| `.docx`               | `preprocessDocx` (ruby unwrap + table-depth flatten)                               |
| `.csv`                | SheetJS CSV→XLSX (unchanged)                                                       |

All new helpers are exported from `@ranuts/converter` (`packages/converter/src/index.ts`). Unit tests live next to each module (`ole-canonicalize`, `docx-table-depth`, `png-sanitize`, `ole-word-fib`, `ole-ppt-persist`, `pdf-export-perf`).

## Quarantine empty

`QUARANTINE` in `test/e2e/corpus.spec.ts` is `{}`. Soft-exit / crash-skip machinery remains so a future permanent crasher can be listed without reinventing the harness. Comment notes that `2100a8…ppt` was cleared by the SlidePersistAtom repair.

## Intentionally not forever

- **Canvas PDF wall.** Layout cost inside x2t's `CDocumentRenderer` still dominates huge documents; product changes only remove avoidable overhead around it. A multi-hundred-MB export can still lose a race against the scaled ceiling.
- **No direct doc→PDF in wasm for corpus.** Deep PDF still goes through the editor canvas Save-as-PDF path (the only place real `.doc` / `.ppt` export is exercised). There is no separate “x2t convert this OLE file straight to PDF” shortcut on the corpus harness.
- **PR body may be stale.** The GitHub PR description still reflects the first commit (canonicalize + early quarantine + 2048 KB skip). Later commits emptied quarantine and raised the PDF path. `gh pr edit` may 403 from this agent environment — treat this changelog + the PDF perf note as the source of truth.

## Key paths

- `lib/converter.ts` — open-path wiring
- `packages/converter/src/ole-canonicalize.ts`
- `packages/converter/src/ole-word-fib.ts`
- `packages/converter/src/ole-ppt-persist.ts`
- `packages/converter/src/png-sanitize.ts`
- `packages/converter/src/docx-zip.ts` (`flattenDocxTablesBeyondDepth` / `preprocessDocx`)
- `packages/converter/src/index.ts`
- `test/e2e/corpus.spec.ts` (`QUARANTINE`, `DEEP_PDF_MAX_KB`, `pdfSaveTimeoutMs`)
- `test/e2e/lib/l0.ts` (libpng allowlist)
- `lib/onlyoffice/save-stream.ts` / `lib/onlyoffice/guards/x2t-worker.ts` / `public/sdkjs/common/wasm/x2t/x2t_helper.js` (PDF product side)
- `docs/changelogs/2026-11-30-pdf-export-perf.md`
