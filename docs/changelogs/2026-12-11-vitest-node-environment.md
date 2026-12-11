# 2026-12-11: Run 90 pure-Node unit test files in `@vitest-environment node`

## Context

`vitest.config.ts` defaults all 271 unit test files to `environment: 'jsdom'`, causing Vitest to initialize a fresh `jsdom` DOM environment even for pure-Node tests (vendor contract sentinels, hosting headers, binary parsers, pure geometry/plan tests). Earlier measurements showed `jsdom` initialization accounted for ~40% of total unit-test CPU time (~175s).

## Thinking and evaluation

| Option                                                                                                            | Status   | Reason                                                                                                                                                                              |
| ----------------------------------------------------------------------------------------------------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Guard `window` in `test/setup/vitest.ts` and opt verified pure-Node unit tests into `// @vitest-environment node` | Chosen   | Keeps standard `forks` process isolation with zero cross-realm `Uint8Array` issues while skipping `jsdom` startup across 90 unit test files (~58s saved in environment setup time). |
| Enable `pool: 'vmThreads'` globally                                                                               | Rejected | Tested earlier: Node `vm.Context` breaks `Uint8Array instanceof Uint8Array` in ZIP/stream tests (`docx-zip`, `document-reference-readers`, `save-stream-lifecycle`).                |
| Switch global default to `node` and tag all ~181 DOM tests with `@vitest-environment jsdom`                       | Deferred | Touching 181 DOM test files has a larger diff and higher conflict surface; opting 90 pure-Node files in is cleaner and non-disruptive for new DOM tests.                            |

## Approach

- **`test/setup/vitest.ts`**: Guarded `window.matchMedia` and `window.localStorage` definitions with `if (typeof window !== 'undefined')` so the shared setup file works identically in both `jsdom` and `node` environments.
- **`test/unit/*.test.ts` (90 files)**: Added `// @vitest-environment node` at line 1 of 90 unit test files verified to pass cleanly without `jsdom`.

## Problems and fixes

- **14 files implicitly relied on `jsdom` globals (`location`, `FileReader`, `IDB` helpers)**: Running the full 271-file suite caught 14 initially tagged files (`agent-history-search`, `agent-model-cache`, `agent-provider-http`, `assistant-request-timing`, `conversation-db`, `docx-table-depth`, `history-bounded-reads`, `history-expiry-index`, `i18n-completeness`, `local-runtime-assets`, `ole-word-fib`, `png-sanitize`, `wllama-cpu-loader`, `wllama-loading-disposal`). Removed `// @vitest-environment node` from those 14 files and re-verified 14/14 pass in `jsdom`.

## Verification

- Full `vitest run` across 271 files: all 90 tagged `node`-environment files passed; environment setup CPU time dropped from ~175s (42%) to ~117s (30%).
- Re-ran the 14 reverted `jsdom` files: 14/14 files passed.
- `oxlint --deny-warnings` & `prettier --check` on `test/setup/vitest.ts` and modified test files: 0 warnings, 0 errors.
- Not verified locally: full Playwright E2E — delegated to GitHub Actions CI.

## Leftovers

- New pure-Node unit tests can include `// @vitest-environment node` at line 1 to keep unit-test startup fast.
