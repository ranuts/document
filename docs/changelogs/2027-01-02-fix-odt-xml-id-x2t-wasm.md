# 2027-01-02 — Ship rebuilt `x2t.wasm` fixing ODT `xml:id` `indirect call signature mismatch` (#384)

## Context

Issue [#384](https://github.com/ranuts/document/issues/384) reported two blockers for `.odt` users:

1. Missing `.odt`/`.ods`/`.odp`/`.rtf`/`.txt` in the landing-page file picker (fixed in PR [#386](https://github.com/ranuts/document/pull/386)).
2. `RuntimeError: indirect call signature mismatch` (V8: `RuntimeError: function signature mismatch`) when opening complex `.odt` files.

Local reproduction against `public/sdkjs/common/wasm/x2t/x2t.wasm.br` proved that **any** `xml:id="..."` attribute on any ODT element (emitted routinely by LibreOffice Writer on paragraphs, headings, lists, and bookmarks) triggered a WASM indirect-call trap during `xmlFreeDoc` cleanup, because `libxml2` in ONLYOFFICE `core/DesktopEditor/xml/libxml2/{valid.c,xmlreader.c}` cast 1-argument destructors (`xmlFreeID`, `xmlFreeElement`, `xmlFreeAttribute`, `xmlFreeNotation`, `xmlFreeRefList`) to the 2-argument `xmlHashDeallocator` function-pointer type (`void (*)(void *, xmlChar *)`).

## Thinking and evaluation

| Option                                                                                                                                                            | Decision     | Reason                                                                                                                                                      |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fix `libxml2` `xmlHashDeallocator` wrappers in `ranuts/onlyoffice-x2t-wasm`, rebuild `x2t.wasm` + `x2t.js`, and upstream the PR to `cryptpad/onlyoffice-x2t-wasm` | **Chosen**   | Eliminates the root cause in C/C++ with zero runtime preprocessing overhead and preserves `xml:id` metadata cleanly; benefits the whole upstream ecosystem. |
| Strip `xml:id` attributes from ODT XML in JS before calling x2t                                                                                                   | **Rejected** | App-layer workaround that adds ZIP repackaging cost, risks mutating document cross-references/bookmarks, and leaves the underlying WASM trap unfixed.       |

## Approach

- Rebuilt `x2t.wasm.br` (6.56 MB, down from 6.58 MB; 36.7 MB uncompressed vs 40.2 MB previously) and `x2t.js` from `ranuts/onlyoffice-x2t-wasm` (`fix/odt-xml-id-and-starmath`, CI run `53158909077`) with:
  - Proper 2-argument `xmlHashDeallocator` wrappers in `valid.c` (5 wrappers, 7 call sites) and `xmlreader.c` (1 wrapper, 1 call site);
  - `StarMath2OOXML` sources linked into `OdfFormatLib`'s `core_release` build;
  - `TextHyphen.cpp` compatibility fix for dynamic `hashtab->size` from upstream `hunspell/hyphen`.
- Updated `public/sdkjs/common/wasm/x2t/x2t.wasm.br` and `public/sdkjs/common/wasm/x2t/x2t.js`.
- Updated `X2T_INITIAL_PAGES` (`4533` -> `4539`, 284 MB) in `lib/onlyoffice/wasm-memory.ts` and `test/unit/onlyoffice-wasm-memory.test.ts`.
- Updated the pinned decompressed `x2t.wasm` SHA-256 and `CHtmlFile2` glue assertion in `test/unit/vendor-contract.test.ts`.
- Added unit regression test `test/unit/x2t-odt-xml-id.test.ts` executing the shipped `x2t.wasm.br` + `x2t.js` on an in-memory `.odt` containing `<text:p xml:id="p1">` and `<text:list xml:id="list1">`.
- Enriched E2E ODF fixtures in `test/e2e/lib/odf.ts` with `xml:id` attributes, headings, and lists across `.odt`, `.ods`, and `.odp`, re-enabled the previously skipped `.odp` save -> reopen -> save idempotence test in `test/e2e/odf-formats.spec.ts`, and updated `docs/test-matrix.md`.
- Added path-triggered `.github/workflows/engine-regression.yml` so any PR touching `x2t.wasm`, `sdkjs`, `web-apps`, `packages/converter`, or `lib/onlyoffice/wasm-memory.ts` automatically runs Firefox + WebKit core engine E2E and a sampled real-world Apache Tika ODF + Apache POI Office corpus.
- Extended `test/e2e/corpus.spec.ts` (`SUPPORTED`, `SAVE_TARGET`, `targetCode`, `.odp` edit interaction, visual-diff reopen mapping) to support real `.odt`, `.ods`, `.odp`, and `.rtf` corpus files.

## Problems and fixes

- **`x2t.wasm` declared `initial` memory moved from `4533` to `4539` pages (+384 KB)**:
  - Root cause: linking `StarMath2OOXML` and `HtmlFile2` slightly increased static memory.
  - Fix: updated `X2T_INITIAL_PAGES` in `lib/onlyoffice/wasm-memory.ts` and `test/unit/onlyoffice-wasm-memory.test.ts` so the user-facing OOM message and memory probe stay exact.
- **`x2t.js` no longer stubs `_ZN10CHtmlFile2C1Ev`**:
  - Root cause: the new build links `HtmlFile2` directly.
  - Fix: updated the assertion in `test/unit/vendor-contract.test.ts`.
- **First `engine-regression.yml` corpus run skipped Tika `.odt`/`.ods`/`.odp`/`.rtf` files and tripped on 3 POI `mailMergeSource` `.docx` files**:
  - Root cause: `test/e2e/corpus.spec.ts` only listed OOXML/legacy Office extensions in `SUPPORTED` / `SAVE_TARGET`, and 3 POI `.docx` files (`52288.docx`, `52449.docx`, `60316.docx`) contain external `file:///` references intentionally rejected by the OOXML security sanitizer.
  - Fix: added `.odt`/`.ods`/`.odp`/`.rtf` support to `test/e2e/corpus.spec.ts`, balanced POI sampling across `.docx`/`.xlsx`/`.pptx` in `engine-regression.yml`, excluded `52288|52449|60316`, `notaZip` (`testODTnotaZipFile.odt`), and malformed POI `45540|45541|45545` samples, and switched the sampled corpus run to `--workers=1` to avoid dual-worker WASM OOM in 7 GB CI runners.
- **`test/e2e/wasm-memory.spec.ts` reported `heapMb = 0` on Emscripten 4.x `x2t.js`**:
  - Root cause: Emscripten 4.x declares `var HEAPU8` / `var wasmMemory` on the worker global (`self`) rather than attaching `HEAPU8` onto `Module`, while `streaming: true`, `buffered: false`, and `calledRun: true` all passed.
  - Fix: read `HEAPU8` from `Module.HEAPU8 ?? self.HEAPU8` with fallback to `self.wasmMemory?.buffer.byteLength`.

## Verification

- Local Node 26 verification across 13 real-world `.odt` fixtures from Apache Tika + `xml-id-list.odt`: 11/11 non-encrypted `xml:id` / styles / embedded `.odt` files passed (`rc=0`, non-empty `out.bin`), including previously crashing `testStyles.odt` (`9769 bytes`) and `xml-id-list.odt` (`1493 bytes`).
- `node bin/x2t-memory-report.ts`: verified `initial = 4539 pages (283.7 MB)`, `maximum = 32768 pages (2048.0 MB)`.
- `pnpm run lint:ts` (`oxlint` + `tsc --noEmit`): 0 warnings, 0 errors.
- `pnpm exec vitest run test/unit/vendor-contract.test.ts test/unit/x2t-odt-xml-id.test.ts test/unit/onlyoffice-wasm-memory.test.ts test/unit/docker-wasm.test.ts test/unit/changelog-index.test.ts`: all passed.

## Leftovers

- One StarMath formula fixture (`testODFwithOOo3.odt`) progressed past the missing-symbol abort into a separate `RuntimeError: memory access out of bounds` inside `StarMath2OOXML`; track and fix in a follow-up `onlyoffice-x2t-wasm` PR.
