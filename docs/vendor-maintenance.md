# Engine and Vendor Self-Maintenance Workflow

All first-party code in `ranuts/document` (`lib/`, `packages/`, `test/`, `index.ts`) is TypeScript. The minified JavaScript under `public/sdkjs/` and `public/web-apps/` is precompiled output of the underlying editor engines — **never edit minified vendor bundles directly**, and do not attempt to decompile them into TypeScript.

To avoid relying on opaque third-party offline bundles or slow upstream merge cycles, the three core engine repositories are maintained under the `ranuts` organization using a **thin-fork** workflow with automated GitHub Actions builds and releases.

## 1. Self-maintained repositories

| Repository                                                                  | Default maintenance branch | CI workflow                                    | Build time | Release artifacts                                                     | Target path in `document`                                            |
| --------------------------------------------------------------------------- | -------------------------- | ---------------------------------------------- | ---------- | --------------------------------------------------------------------- | -------------------------------------------------------------------- |
| [ranuts/sdkjs](https://github.com/ranuts/sdkjs)                             | `ranuts-v9.3.0.133`        | `.github/workflows/build-offline.yml`          | ~3 min     | `sdkjs-offline.tar.gz` + `sdkjs-sourcemaps.tar.gz` + `SHA256SUMS.txt` | `public/sdkjs/` (`cell`, `word`, `slide`, etc.)                      |
| [ranuts/web-apps](https://github.com/ranuts/web-apps)                       | `ranuts-v9.3.0.133`        | `.github/workflows/build-offline.yml`          | ~2 min     | `web-apps-offline.tar.gz` + `SHA256SUMS.txt`                          | `public/web-apps/`                                                   |
| [ranuts/onlyoffice-x2t-wasm](https://github.com/ranuts/onlyoffice-x2t-wasm) | `main`                     | `.github/workflows/github-actions-release.yml` | ~35 min    | `x2t.zip` + `x2t.zip.sha512`                                          | `public/sdkjs/common/wasm/x2t/` (brotli-compressed as `x2t.wasm.br`) |

> **Thin-fork discipline:** Keep only minimal, atomic patch commits in these three repositories (offline adaptation + targeted bug fixes). Avoid repo-wide formatting, refactors, or large TypeScript rewrites so future upstream version upgrades (e.g., v10.x) can cleanly `git rebase`.

## 2. Decision tree for engine issues

1. **Prefer runtime guards in `lib/onlyoffice/guards/*.ts`**
   - Whenever an issue can be intercepted at the iframe, public API, or prototype boundary, write a TypeScript runtime guard in `ranuts/document` instead of touching the vendor repositories.
2. **Engine-internal bugs that cannot be intercepted from outside (e.g., closure or parser loop logic)**
   - Edit the **readable source files** on the corresponding maintenance branch in `ranuts/sdkjs` or `ranuts/web-apps` (never edit `sdk-all.js` or `app.js` directly in `ranuts/document`).
   - Push the branch and verify that CI passes (both `ranuts/sdkjs` and `ranuts/web-apps` CI workflows include built-in contract checks).
   - Tag with the `ranuts-v*` format (e.g., `ranuts-v9.3.0.133-2`) and push; CI automatically publishes a GitHub Release with checksums.
   - Open an upstream PR for general fixes when appropriate, without blocking our own release.
3. **Sync artifacts back into `ranuts/document`**
   - Download the release artifacts from the corresponding GitHub Release and verify `SHA256SUMS.txt` or `x2t.zip.sha512`.
   - Replace the matching files under `public/`, preserving repo-local patched files documented in `NOTICE` (`x2t_helper.js`, `x2t.worker.js`, `AllFonts.js`, custom font thumbnails, and neutral entry HTML shells).
   - Run verification:
     ```bash
     pnpm test test/unit/vendor-contract.test.ts
     pnpm run lint:ts
     pnpm run test:e2e
     ```
   - Update `NOTICE` (when version or modification details change) and `docs/changelogs/`.

## 3. Other third-party static assets

These do not need source forks and are managed as regular dependencies:

- **SheetJS (`public/libs/sheetjs/xlsx.full.min.js`)**: Required. `x2t.wasm` cannot open raw `.csv` files or HTML-table `.xls` exports; `packages/converter/src/spreadsheet.ts` and `public/libs/sheetjs/convert.worker.js` rely on SheetJS for `csv-to-xlsx`, `html-to-xlsx`, and `xlsx-to-csv`. Note that SheetJS Community Edition does not export cell styles, and `raw: false` infers types on long numbers and leading zeros.
- **wllama (`packages/agent-core/vendor/wllama-count/`)**: Optional local AI runtime (MIT), managed via upstream releases and pnpm patches.
- **Fonts (`public/fonts/`) and `ranui` (`public/ranui/`)**: Managed via `docs/font-licenses.md` and the `ranui` package dependency respectively.
