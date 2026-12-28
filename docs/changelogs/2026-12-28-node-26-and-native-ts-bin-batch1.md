# 2026-12-28: Upgrade Node pins to 26 LTS, enable native `.ts` scripts, and migrate `bin/lib/*` (Batch 1)

## Context

Node 26 LTS (`v26.15.1`, Lithium) natively runs `.ts` files via built-in type stripping without `tsx`, `ts-node`, or Bun, removing the need to maintain `.mjs` + `.d.mts` pairs under `bin/`. While `.github/actions/setup/action.yml` already tracks `lts/*` and `@types/node` is `^26.6.11`, three files still pinned Node 24 (`package.json`, `Dockerfile`, `.github/workflows/indexnow.yml`) and root `tsconfig.json` did not enable `allowImportingTsExtensions` or `erasableSyntaxOnly`.

## Thinking and evaluation

| Option                                                                                           | Status   | Reason                                                                                                                     |
| ------------------------------------------------------------------------------------------------ | -------- | -------------------------------------------------------------------------------------------------------------------------- |
| Stay on Node 26 LTS + pnpm and migrate `bin/` `.mjs` + `.d.mts` to native `.ts` in small batches | Chosen   | Eliminates `.mjs`/`.d.mts` boilerplate with zero runtime/toolchain switch risk for Playwright, Vitest, Vite, and Wrangler. |
| Migrate the entire repo from Node + pnpm to Bun                                                  | Rejected | High risk across Wrangler, Playwright Docker, Vitest V8 coverage, and `node:vm` tests with zero end-user benefit.          |
| Migrate all 60 `bin/` files in one PR                                                            | Rejected | Oversized diff; proving Node 26 Docker + CI + `tsconfig.json` on `bin/lib/*` first keeps blast radius minimal.             |

## Approach

- Upgraded Node version pins to 26 LTS (`package.json` `>=26.0.0`, `Dockerfile` `ARG NODE_VERSION=26`, `.github/workflows/indexnow.yml` `node-version: "lts/*"`).
- Updated root `tsconfig.json` to set `"noEmit": true`, `"allowImportingTsExtensions": true`, and `"erasableSyntaxOnly": true` (verified no workspace package `tsconfig.json` extends the root config).
- Migrated `bin/lib/{png,selection-bin,sfnt}.{mjs,d.mts}` into pure TypeScript `bin/lib/{png,selection-bin,sfnt}.ts` and updated all 4 callers (`bin/font-license-sweep.mjs`, `bin/font-thumbnails.mjs`, `test/unit/font-catalog-licensing.test.ts`, `test/unit/font-selection-bin.test.ts`).
- Left all 8 browser-executed static scripts under `public/` untouched as `.js`.

## Problems and fixes

- `decodeAlphaPng` in `bin/lib/png.ts` now normalizes `Uint8Array` inputs to `Buffer` cleanly under strict TypeScript without `any` casts.

## Verification

- Native Node 26.15.1 import smoke test on `bin/lib/{png,selection-bin,sfnt}.ts`.
- `vitest run test/unit/font-catalog-licensing.test.ts test/unit/font-selection-bin.test.ts`.
- `oxlint`, Prettier, and full GitHub Actions CI (including `E2E (Docker image)` building with `node:26`).

## Leftovers

- Migrate remaining `bin/*.mjs` + `bin/*.d.mts` + `bin/bundle_single_html.js` to native `.ts` in follow-up batches once Batch 1 lands green.
