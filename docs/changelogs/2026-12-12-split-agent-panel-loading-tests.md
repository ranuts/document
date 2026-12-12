# Split `test/unit/agent-panel-loading.test.ts` into 4 Parallel Vitest Files (-97.6s Wall Time)

## Context

`test/unit/agent-panel-loading.test.ts` had grown to 5,534 lines / 247 tests running sequentially in a single Vitest worker (~120s wall time), making it the single longest straggler in CI `Lint and Validate` unit test runs. Splitting the file into 4 parallel test files sharing a common harness allows Vitest to execute all 247 tests concurrently across workers.

## Thinking and evaluation

| Option                                                                                                           | Status   | Reason                                                                                                                               |
| ---------------------------------------------------------------------------------------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Extract shared mocks & helpers to `test/unit/helpers/agent-panel-loading-harness.ts` and split into 4 test files | Chosen   | Cuts wall-clock time from 119.99s to 22.42s (5.35× faster) with zero test deletions, zero behavior changes, and clean `tsc`/`oxlint` |
| Set `pool: 'vmThreads'` or `isolate: false` globally                                                             | Rejected | Previously proved unsafe for ZIP/stream `Uint8Array` realm checks and shared module state                                            |

## Approach

- [`test/unit/helpers/agent-panel-loading-harness.ts`](../../test/unit/helpers/agent-panel-loading-harness.ts):
  - Extracted the shared `vi.hoisted(...)` state, `vi.mock(...)` registrations, `afterEach` reset hook, and fixture helpers (`createPreparedPanel`, `activeSession`, `openSession`, `allowBrowserLocalWriting`, `enterQueueDraft`, `delayedConversationRepository`).
- Split the 179 top-level `it` / `it.each` blocks (247 tests total) into 4 parallel files:
  - [`test/unit/agent-panel-loading.test.ts`](../../test/unit/agent-panel-loading.test.ts) (55 tests)
  - [`test/unit/agent-panel-loading-routing.test.ts`](../../test/unit/agent-panel-loading-routing.test.ts) (62 tests)
  - [`test/unit/agent-panel-loading-queue.test.ts`](../../test/unit/agent-panel-loading-queue.test.ts) (62 tests)
  - [`test/unit/agent-panel-loading-concurrency.test.ts`](../../test/unit/agent-panel-loading-concurrency.test.ts) (68 tests)

## Problems and fixes

- **`SyntaxError: Cannot export hoisted variable` & `TS2883`**: Vitest disallows inline `export const state = vi.hoisted(...)` and `tsc` requires portable mock types on exported `vi.fn()` fields. Fixed by declaring `const state = vi.hoisted(...)` with explicit `as Mock` annotations on `vi.fn()` fields and re-exporting via `export { state, ... }` at the bottom of `agent-panel-loading-harness.ts`.

## Verification

- `./node_modules/.bin/tsc --noEmit`: 0 errors.
- `./node_modules/.bin/oxlint test/unit/helpers/agent-panel-loading-harness.ts test/unit/agent-panel-loading*.test.ts`: 0 warnings, 0 errors.
- `./node_modules/.bin/prettier --check` (v3.10.2): passed.
- `./node_modules/.bin/vitest run test/unit/agent-panel-loading*.test.ts`: **4 files / 247 tests passed in 22.42s** (down from 119.99s single-file sequential run, **-97.6s**).
- `./node_modules/.bin/vitest run test/unit/changelog-index.test.ts`: 2/2 tests passed.

## Leftovers

- Proceed with splitting `lib/pdf-measure/overlay.ts` into `renderer.ts` + `loupe.ts` once PR #357 merges, and extracting `submit()` / `buildController()` from `lib/agent-plugin/ui/panel.ts`.
