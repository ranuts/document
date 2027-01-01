# 2027-01-01 — Node 26 native TypeScript migration for `bin/` (Batch 2)

## Context

Following PR [#382](https://github.com/ranuts/document/pull/382) (which upgraded Node pins to 26 LTS, enabled `noEmit` + `allowImportingTsExtensions`, and migrated `bin/lib/*` from `.mjs` + `.d.mts` to pure `.ts`), eleven top-level `bin/` modules still carried hand-maintained `.d.mts` declaration files alongside untyped `.mjs` implementations (`ci-artifacts`, `ci-shards`, `design-tokens`, `editor-csp`, `evaluation-archive`, `llms-full`, `locale-fill`, `offline-assets`, `sync-ranui-esm`, `sync-vendor`, and `workspace-aliases`).

Because Node 26 runs erasable TypeScript natively, merging each `.mjs` + `.d.mts` pair into a single `.ts` file removes 11 duplicate declaration files and puts the implementations themselves under `tsc --noEmit` checking without altering any browser-runtime code.

## Thinking and evaluation

| Option                                                                                                                                                          | Decision     | Reason                                                                                                                                                                                                                                                                       |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Migrate the 11 paired `.mjs` + `.d.mts` modules in one focused PR (Batch 2), leaving `build-pages` + `bin/pages/*` and standalone CLI scripts for later batches | **Chosen**   | Every file in this batch already had an explicit `.d.mts` contract and dedicated unit tests; keeps diff reviewable and zero-risk to production pages.                                                                                                                        |
| Migrate all remaining `bin/*.mjs` + `bin/pages/*.mjs` + `bin/bundle_single_html.js` in one huge PR                                                              | **Rejected** | Too broad to audit cleanly in one pass; `bin/pages/*` is a self-contained 10-file subsystem better handled as Batch 3.                                                                                                                                                       |
| Keep `bin/sync-ranui-esm.mjs` banner text pointing at `.mjs` to avoid touching `public/ranui/*.js`                                                              | **Rejected** | Leaving a stale `.mjs` filename in the provenance banner would mislead future maintainers once `bin/sync-ranui-esm.mjs` is deleted; updating only comment line 1 in `public/ranui/*.js` keeps runtime JS bytes identical while keeping `ranui-vendor-sync.test.ts` truthful. |

## Approach

- **Merged 11 `.mjs` + `.d.mts` pairs into pure `.ts`** (using strictly Node 26 erasable TypeScript syntax and `import type`):
  - `bin/ci-artifacts.ts`
  - `bin/ci-shards.ts`
  - `bin/design-tokens.ts`
  - `bin/editor-csp.ts`
  - `bin/evaluation-archive.ts`
  - `bin/llms-full.ts`
  - `bin/locale-fill.ts`
  - `bin/offline-assets.ts`
  - `bin/sync-ranui-esm.ts`
  - `bin/sync-vendor.ts`
  - `bin/workspace-aliases.ts`
- **Deleted** the corresponding 11 `.mjs` and 11 `.d.mts` files.
- **Updated callers and tooling**:
  - `package.json` (`test:archive`, `sync:vendor`), `bin/build.sh`, `bin/archive-quality.mjs`
  - `vite.config.ts`, `vitest.config.ts`, `playwright.config.ts`, `playwright.pages.config.ts`, `playwright.docker.config.ts`, `playwright.browsers.config.ts`
  - `test/unit/{ci-artifacts,ci-shards,editor-csp,evaluation-archive,offline-assets-build,ranui-vendor-sync,site-token-consistency,sync-vendor,vendor-locale,workspace-aliases}.test.ts` and `test/e2e/sw-silent-update.spec.ts`
  - Comment line 1 in `public/ranui/{button,card,checkbox,content,input,popover,theme-switch}.js` to match `computeProvenanceBanner()` (`bin/sync-ranui-esm.ts`)
  - Documentation references in `AGENTS.md`, `NOTICE`, `.gitignore`, `docs/vendor-maintenance.md`, and `lib/onlyoffice/guards/hint-fallback.ts`.

## Problems and fixes

- **Isolated Playwright temp-dir test hit `ERR_REQUIRE_CYCLE_MODULE` in `test/unit/ci-shards.test.ts`**:
  - Root cause: the test copied `bin/ci-shards.ts` into a temp directory with no `package.json` (`"type": "module"`) and imported it from `playwright.config.mjs`. Without `"type": "module"`, Node treated `.ts` as CJS-first, detected ESM syntax, and re-entered ESM via `require(esm)` inside the ESM loader.
  - Fix: updated the temp fixture in `test/unit/ci-shards.test.ts` to mirror the real repo (`package.json` with `{"type": "module"}`, `playwright.config.ts`, and ESM `import pw from ...` in the temp spec). Also verified all four real repo `playwright*.config.ts` files with `playwright test --list`.

## Verification

- `pnpm run lint:ts` (`node bin/archive-quality.mjs lint && pnpm run tsc`): 0 warnings, 0 errors across all 5 workspace packages.
- `pnpm test`: 270/270 test files passed (including `test/unit/ci-shards.test.ts` 5/5, `test/unit/ci-artifacts.test.ts` 2/2, `test/unit/ranui-vendor-sync.test.ts`, `test/unit/sync-vendor.test.ts`).
- Real Playwright CLI config smoke checks: `playwright.config.ts`, `playwright.pages.config.ts`, `playwright.docker.config.ts`, and `playwright.browsers.config.ts` all passed `--list` under Node 26.
- Direct native Node 26 CLI runs: `node bin/evaluation-archive.ts`, `node bin/locale-fill.ts --check`, `node bin/sync-vendor.ts --help` all exited 0.
- `pnpm run format:check`: passed after Prettier formatting.

## Leftovers

- Batch 3: migrate `bin/build-pages.{mjs,d.mts}` and `bin/pages/*.mjs` (10 files) to `.ts`.
- Batch 4: migrate remaining standalone `bin/*.mjs` scripts and `bin/bundle_single_html.js` to `.ts`.
