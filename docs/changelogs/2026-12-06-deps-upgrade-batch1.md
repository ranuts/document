# 2026-12-06: Upgrade low-risk toolchain & runtime dependencies (Batch 1)

## Context

Following the performance/bundle audit, workspace dependencies were grouped into three risk tiers: safe patch/minor updates, cross-major upgrades, and pnpm-patched inference packages. Batch 1 upgrades all safe patch/minor dependencies and aligns the four workspace packages' `typescript` devDependency (`^6.0.3` → `^7.0.2`) with the root so the monorepo builds on a single TypeScript 7 toolchain.

## Thinking and evaluation

| Option                                                                                                               | Status   | Reason                                                                                                                                                          |
| -------------------------------------------------------------------------------------------------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Upgrade patch/minor toolchain & runtime deps + align workspace `typescript` to `^7.0.2` in one PR                    | Chosen   | Low blast radius, single lockfile diff, eliminates duplicate TS 6/7 installs (~2x faster workspace `tsc`).                                                      |
| Bundle major upgrades (`ranui@1.0.0`, `pdfjs-dist@6`, `marked@18`, `@anthropic-ai/sdk@1`, `jsdom@31`) in the same PR | Rejected | Major upgrades have breaking changes (e.g., `ranui@1.0.0` dropped `dist/iife/`, `pdfjs-dist@6` removed `isEvalSupported`) and belong in a dedicated Batch 2 PR. |
| Upgrade pnpm-patched `@mlc-ai/web-llm` / `@wllama/wllama`                                                            | Deferred | Requires patch rebasing and browser-level inference regression verification.                                                                                    |

## Approach

- Root `package.json`: upgraded `@playwright/test` (`1.65.2`), `@types/node` (`26.6.11`), `@vitest/coverage-v8` (`5.1.2`), `fake-indexeddb` (`6.2.9`), `oxlint` (`1.96.0`), `prettier` (`3.10.2`), `vite` (`8.4.1`), `vitest` (`5.1.2`), and `@khmyznikov/pwa-install` (`0.7.0`).
- `packages/agent-core/package.json`: upgraded `@cfworker/json-schema` (`4.1.8`), `@streamparser/json` (`0.0.26`), and `typescript` (`^7.0.2`).
- `packages/{chat-ui,converter,shared}/package.json`: aligned `typescript` to `^7.0.2`.
- `test/unit/frame-watchdog.test.ts`: changed arrow setter `set: (value: string) => assigned.push(value)` to a block body to satisfy `oxlint@1.96.0`'s `no-setter-return` rule.

## Problems and fixes

- **`oxlint@1.96.0` new `eslint(no-setter-return)` warning**: `test/unit/frame-watchdog.test.ts:33` used an expression-bodied arrow function as a property setter (`assigned.push(value)` implicitly returned the array length), which failed `--deny-warnings`. Fixed by converting the setter to a block body `{ assigned.push(value); }`.

## Verification

- `pnpm install` + `pnpm run build`: succeeded (`vite 8.4.1`).
- `pnpm run tsc`: passed across all 4 workspace packages and root app (workspace `tsc` dropped to 175–259ms per package on TS 7.0.2).
- `oxlint --deny-warnings` (`1.96.0`): 0 warnings, 0 errors across 692 files.
- `prettier --check` (`3.10.2`): all matched files conform.
- `vitest run` (`5.1.2`): **265/265 test files passed** (7,276 passed, 2 skipped, 0 failed).
- Not verified locally: Playwright E2E, Cloudflare Pages semantics, and Docker E2E — delegated to GitHub Actions CI.

## Leftovers

- Batch 2 PR for cross-major upgrades (`@anthropic-ai/sdk@1.17.0`, `pdfjs-dist@6.5.438`, `marked@18.4.0`, `jsdom@31.0.1`).
- Follow up on `ranui@1.0.0` missing `dist/iife/` upstream before upgrading `ranui`.
- Batch 3 (separate): rebase pnpm patches for `@mlc-ai/web-llm@0.2.89` and `@wllama/wllama@4.0.0`.
