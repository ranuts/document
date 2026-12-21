# Establish self-maintained vendor workflow for sdkjs, web-apps, and x2t-wasm

## Context

An audit of `ranuts/document` showed 80.17 MB of minified JS (338 files, 0 source maps), of which 96.8% (`public/sdkjs/` 50.22 MB and `public/web-apps/` 27.39 MB) are third-party precompiled ONLYOFFICE `9.3.0.133` vendor artifacts. All first-party code (`lib/`, `packages/`, `test/`, `index.ts`; 693 files / 5.44 MB) is already TypeScript. Recent engine bug fixes (`#369`) required editing 15.7 MB minified `sdk-all.js` directly, while upstream `ONLYOFFICE/sdkjs` merged 0 external PRs out of its last 300 merged PRs.

## Thinking and evaluation

| Option                                                                                                               | Decision | Reason                                                                                                                                                                                            |
| -------------------------------------------------------------------------------------------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Decompile minified vendor JS into TypeScript                                                                         | Rejected | 80 MB Closure-compiled JS with no source maps; decompilation cannot recover maintainable architecture and permanently severs upstream upgrades.                                                   |
| Rely on upstream `ONLYOFFICE/sdkjs` PR turnaround                                                                    | Rejected | 0/300 recent merged PRs were external; median open external PR age is 57 days. Upstream PR `ONLYOFFICE/sdkjs#4928` was filed for visibility, not as a dependency.                                 |
| Thin forks under `ranuts` (`sdkjs`, `web-apps`, `onlyoffice-x2t-wasm`) + automated CI releases + documented workflow | Chosen   | Enables readable source edits, fast parallel CI with V3 source maps, 90.9% smaller `web-apps` bundles, and clean future upstream rebases while keeping `ranuts/document` styles/themes untouched. |
| Remove `public/libs/sheetjs/xlsx.full.min.js`                                                                        | Rejected | Required at runtime: `x2t.wasm` cannot import raw CSV or HTML-table `.xls` exports (`lib/converter.ts:71-80,108-119`).                                                                            |

## Approach

- Created three thin forks under `ranuts`:
  - `ranuts/sdkjs` (`ranuts-v9.3.0.133`): applied PR `#369` rowspan fix in `common/wordcopypaste.js`, extracted the 11 KB offline patch + 16-symbol contract check, added 4-way parallel CI with `--level=SIMPLE --map` (separate `sdkjs-sourcemaps.tar.gz`), and published `ranuts-v9.3.0.133-2`.
  - `ranuts/web-apps` (`ranuts-v9.3.0.133`): extracted offline controllers, refactored shared logic into `OfflineBase.js` (removing the hardcoded Chinese `errorBadImageUrl` string), applied the Safari CSP `onmousewheel` fix, added 5-way parallel CI trimming `resources/help`, and published `ranuts-v9.3.0.133-2`.
  - `ranuts/onlyoffice-x2t-wasm` (`main`): extended `.github/workflows/github-actions-release.yml` for `ranuts-v*` tags and `workflow_dispatch`.
- Documented the full vendor maintenance workflow and decision tree in `docs/vendor-maintenance.md` (with Chinese translation in `docs/vendor-maintenance.zh.md`), linked it from `AGENTS.md`, `readme.md`, and `readme.zh.md`, and mirrored the `docs/changelogs/` convention across all three vendor repos.

## Problems and fixes

- **Closure Compiler `ADVANCED` mangling**: Default `Gruntfile.js` settings in `ranuts/sdkjs` mangled `AscCommon.sendImgUrls`; switching to `--level=SIMPLE` matched the offline contract and passed all 16 symbol checks.
- **Inherited upstream CI noise**: Upstream workflows (`Build and upload helps`, `CodeQL`, `ReBuild macros tips`, `Check sdkjs`) failed in the forks due to missing internal secrets; disabled them via `gh workflow disable`.
- **Oversized `web-apps` tarball**: Unpruned multilingual `resources/help` directories inflated `web-apps-offline.tar.gz` to 427 MB; trimming them in CI reduced the bundle to 39 MB (-90.9%).

## Verification

- `ranuts/sdkjs` CI run `49455722582`: passed in 2m50s (down from 6m32s); `sdkjs-offline.tar.gz` = 31 MB, `sdkjs-sourcemaps.tar.gz` = 42 MB; 16/16 contract symbols verified per editor; Release `ranuts-v9.3.0.133-2` published.
- `ranuts/web-apps` CI runs `49455706479` (1m54s, 39 MB) and `49456574022` (2m12s, `OfflineBase` refactor): passed all offline/CSP/no-Chinese-hardcode assertions; Release `ranuts-v9.3.0.133-2` published.
- Not verified yet: consuming the new `ranuts` Release tarballs inside `ranuts/document` via an automated sync script (deferred until whitelist-protected sync + full E2E verification).

## Leftovers

- Build a whitelist-protected vendor sync script in `ranuts/document` that preserves `NOTICE`-documented local files (`x2t_helper.js`, `x2t.worker.js`, `AllFonts.js`, custom font sprites, neutral entry HTMLs) and runs `vendor-contract.test.ts` + E2E.
- Continue Phase 2B cleanups in `ranuts/web-apps` (e.g. evaluating `hint-fallback` / `assistant-focus` guards) while keeping existing UI styles and themes unchanged.
