# 2026-12-06: Upgrade cross-major dependencies (Batch 2: Anthropic SDK 1.x, pdfjs-dist 6.x, marked 18.x, jsdom 31.x)

## Context

Batch 2 of the dependency upgrade plan covers cross-major updates that were intentionally separated from Batch 1 (PR #329) so breaking API changes could be isolated and verified independently against the full 265-file unit test suite and production Vite build.

## Thinking and evaluation

| Option                                                                                                                                                  | Status                      | Reason                                                                                                                                                                                                                                                                                        |
| ------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Upgrade `@anthropic-ai/sdk` (`0.106.0` → `1.17.0`), `pdfjs-dist` (`5.4.624` → `6.5.438`), `marked` (`16.4.2` → `18.4.0`), `jsdom` (`30.1.2` → `31.0.1`) | Chosen                      | All four build cleanly and pass the full unit suite after removing the deprecated `isEvalSupported` option in PDF.js v6.                                                                                                                                                                      |
| Upgrade `ranui` (`0.5.7` → `1.0.0`)                                                                                                                     | Rejected (blocked upstream) | `ranui@1.0.0` no longer ships `dist/iife/*.iife.js`, which static landing pages under `public/` load via `<script src="/ranui-iife/...">` and `test/unit/ranui-vendor-sync.test.ts` pins byte-for-byte. Must stay on `0.5.7` until `ranui` restores IIFE builds or static pages migrate.      |
| Upgrade `@mlc-ai/web-llm` (`0.2.85` → `0.2.89`) and `@wllama/wllama` (`3.6.1` → `4.0.0`)                                                                | Deferred (Batch 3)          | Both carry local pnpm patches (`patches/@mlc-ai__web-llm@0.2.85.patch` for Chromium's 133 MB IDB ArrayBuffer limit; 572-line `patches/@wllama__wllama@3.6.1.patch` for memory64 validation, worker crash handling, and download cancellation) and require dedicated browser-level evaluation. |

## Approach

- `package.json`: upgraded `jsdom` (`^31.0.1`), `marked` (`18.4.0`), and `pdfjs-dist` (`6.5.438`).
- `packages/agent-core/package.json`: upgraded `@anthropic-ai/sdk` (`^1.17.0`).
- `packages/chat-ui/package.json`: upgraded `marked` (`18.4.0`) to stay aligned with the root.
- `lib/agent-plugin/references/pdf-reference-reader.ts`: removed `isEvalSupported: false` from `pdfjs.getDocument(...)` because PDF.js v6 removed `eval` support and dropped the parameter from `DocumentInitParameters`.

## Problems and fixes

- **`ranui@1.0.0` missing `dist/iife/`**: Running `pnpm run build` emitted `Warning: node_modules/ranui/dist/iife not found, using existing public/ranui-iife/.`, which would fail `test/unit/ranui-vendor-sync.test.ts`. Fix: reverted `ranui` to `0.5.7` across root, `packages/chat-ui`, and `packages/converter`, and restored `public/ran-tokens.css` / `public/ran-fonts/`.
- **`pdfjs-dist@6.5.438` TypeScript error `TS2353`**: `lib/agent-plugin/references/pdf-reference-reader.ts:18` passed `isEvalSupported: false`, which no longer exists on PDF.js v6's `DocumentInitParameters`. Fix: removed `isEvalSupported: false` from `pdfjs.getDocument(...)`.

## Verification

- `pnpm install` + `pnpm run build`: succeeded cleanly.
- `pnpm run tsc`: passed across all 4 workspace packages and root app.
- `oxlint --deny-warnings` & `prettier --check`: 0 warnings, 0 errors.
- `vitest run`: full 265-file unit suite passed with `jsdom@31.0.1`, `marked@18.4.0`, `@anthropic-ai/sdk@1.17.0`, and `pdfjs-dist@6.5.438`.
- Not verified locally: Playwright E2E, Cloudflare Pages semantics, and Docker E2E — delegated to GitHub Actions CI.

## Leftovers

- Revisit `ranui@1.0.0` once upstream ships `dist/iife/` bundles (or migrate static pages off `ranui-iife`).
- Batch 3: rebase and browser-verify `@mlc-ai/web-llm@0.2.89` and `@wllama/wllama@4.0.0` patches.
