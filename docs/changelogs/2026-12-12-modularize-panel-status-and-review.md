# Extract `panel-status.ts` and `panel-review.ts` from `lib/agent-plugin/ui/panel.ts`

## Context

Following PR #359 (`panel-chrome.ts` + `chatViewLabels` extraction), `lib/agent-plugin/ui/panel.ts` was still 3,082 lines (~130 KB). Four cohesive UI/runtime routines inside `createAgentPanel` (`syncWriteDestination`, `syncRuntimeStatus`, `waitForToolReview`, and `applyReply`) accounted for ~255 lines of self-contained DOM status computation and review/apply lifecycle logic.

## Thinking and evaluation

| Option                                                                                                                                               | Status   | Reason                                                                                                                    |
| ---------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------- |
| Extract `panel-status.ts` (`syncWriteDestinationBanner`, `syncPanelRuntimeStatus`) & `panel-review.ts` (`waitForPanelToolReview`, `applyPanelReply`) | Chosen   | Reduces `panel.ts` by ~170 net lines with explicit typed host/context interfaces and zero closure coupling or API changes |
| Extract the 940-line `submit()` pipeline in the same PR                                                                                              | Deferred | Keeping each extraction atomic makes regressions trivial to isolate and review                                            |

## Approach

- [`lib/agent-plugin/ui/panel-status.ts`](../../lib/agent-plugin/ui/panel-status.ts): Extracted `syncWriteDestinationBanner` and `syncPanelRuntimeStatus` with explicit `WriteDestinationStatusContext` and `PanelRuntimeStatusContext` interfaces.
- [`lib/agent-plugin/ui/panel-review.ts`](../../lib/agent-plugin/ui/panel-review.ts): Extracted `waitForPanelToolReview` and `applyPanelReply` with explicit `ToolReviewHost` and `ApplyReplyHost` interfaces.
- [`lib/agent-plugin/ui/panel.ts`](../../lib/agent-plugin/ui/panel.ts): Delegated `syncWriteDestination`, `syncRuntimeStatus`, `waitForToolReview`, and `applyReply` to the extracted modules, shrinking `panel.ts` from 3,082 lines to 2,917 lines.

## Problems and fixes

- None; all 6 `agent-panel` unit test suites (293 tests) passed in 22.02s on the first run after fixing 3 import paths.

## Verification

- `./node_modules/.bin/tsc --noEmit`: 0 errors.
- `./node_modules/.bin/oxlint lib/agent-plugin/ui/{panel,panel-status,panel-review}.ts`: 0 warnings, 0 errors.
- `./node_modules/.bin/prettier --check` (v3.10.2): passed.
- `./node_modules/.bin/vitest run test/unit/agent-panel*.test.ts test/unit/changelog-index.test.ts`: 7 files / 295 tests passed in 22s.

## Leftovers

- Continue modularizing `lib/agent-plugin/ui/panel.ts` (`buildController` / `loadModel` and the `submit()` pipeline) in follow-up PRs.
