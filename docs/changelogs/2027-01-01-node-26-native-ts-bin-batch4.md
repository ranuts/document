# 2027-01-01 — Node 26 native TypeScript migration for remaining `bin/` scripts (Batch 4)

## Context

Following Batches 1–3 ([#382](https://github.com/ranuts/document/pull/382), [#388](https://github.com/ranuts/document/pull/388), [#389](https://github.com/ranuts/document/pull/389)), 20 standalone `bin/*.mjs` scripts and `bin/bundle_single_html.js` remained untyped JavaScript files. Migrating them completes the Node 26 native `.ts` migration across the entire `bin/` directory (zero `.mjs`, `.d.mts`, or `.js` files left in `bin/`).

## Thinking and evaluation

| Option                                                                                                                                  | Decision     | Reason                                                                                                                                                                                                 |
| --------------------------------------------------------------------------------------------------------------------------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Migrate all 21 remaining standalone `bin/*.mjs` + `bin/bundle_single_html.js` scripts to pure `.ts` with strict `tsc --noEmit` checking | **Chosen**   | Every script runs under Node 26 (CI workflows, Dockerfile, local dev, and evaluation tools); unifying on `.ts` puts all build/ops scripts under strict type checking with zero runtime browser impact. |
| Leave low-frequency evaluation/font scripts as `.mjs`                                                                                   | **Rejected** | Leaving mixed `.mjs`/`.ts` scripts in `bin/` defeats the single-language convention and lets helper scripts drift silently from typed workspace modules.                                               |

## Approach

- Migrated all 21 remaining scripts in `bin/` to pure native Node 26 `.ts` (erasable syntax, `import type`):
  - `bin/archive-quality.ts`, `bin/build-app-icons.ts`, `bin/build-identity.ts`, `bin/build-social-image.ts`, `bin/bundle_single_html.ts`, `bin/corpus-report.ts`, `bin/design-audit.ts`, `bin/evaluate-local-writing.ts`, `bin/export-benchmark.ts`, `bin/fetch-agent-legacy-fixtures.ts`, `bin/font-catalog.ts`, `bin/font-license-sweep.ts`, `bin/font-thumbnails.ts`, `bin/indexnow-ping.ts`, `bin/prepare-docker-wasm.ts`, `bin/prepare-local-model.ts`, `bin/run-direct-writing-cases.ts`, `bin/run-model-capabilities.ts`, `bin/sitemap-lastmod.ts`, `bin/wait-for-deploy.ts`, `bin/x2t-memory-report.ts`.
- Updated all callers in `.github/workflows/{indexnow,nightly-corpus,preview-smoke,prod-smoke,release}.yml`, `Dockerfile`, `package.json`, `bin/build.sh`, `test/unit/{build-identity,design-contract,docker-wasm,workflow-contract}.test.ts`, and `AGENTS.md`.

## Problems and fixes

- **`@mlc-ai/web-llm` optional root resolution in `bin/run-model-capabilities.ts`**:
  - Root cause: `@mlc-ai/web-llm` is declared under `packages/agent-core`, not root `package.json`, so a static literal `import('@mlc-ai/web-llm')` failed `tsc` resolution at the repo root.
  - Fix: preserved the dynamic browser-side import via a typed string specifier variable so `tsc --noEmit` stays strict without adding a root dependency.

## Verification

- `pnpm run lint:ts` (`node bin/archive-quality.ts lint && pnpm run tsc`): 0 warnings, 0 errors across all 5 workspace packages.
- `pnpm exec vitest run test/unit/workflow-contract.test.ts test/unit/docker-wasm.test.ts test/unit/build-identity.test.ts test/unit/design-contract.test.ts test/unit/changelog-index.test.ts`: 276/276 passed.
- Direct native Node 26 CLI smoke runs: `node bin/font-license-sweep.ts --check`, `node bin/font-thumbnails.ts --check`, `node bin/x2t-memory-report.ts` all exited 0.
- Prettier formatting verified on all modified/created files.

## Leftovers

- `bin/` is now 100% TypeScript (plus 3 POSIX shell wrappers: `build.sh`, `serve-pages-dev.sh`, `test-e2e-docker.sh`).
