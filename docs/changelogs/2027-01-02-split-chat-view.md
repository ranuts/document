# Split Label Application & History Window Helpers Out of `packages/chat-ui/src/chat-view.ts`

## Context

`packages/chat-ui/src/chat-view.ts` had grown to 1,094 lines, combining message rendering, streaming, live locale label updates, history pagination/expansion, and scroll management in one class file.

## Thinking and evaluation

| Option                                                                                                                        | Status   | Reason                                                                                                                      |
| ----------------------------------------------------------------------------------------------------------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------- |
| Keep all label updates and history helpers inline in `chat-view.ts`                                                           | Rejected | Keeps `chat-view.ts` over 1,000 lines and mixes DOM label syncing with streaming state                                      |
| Extract stateless/focused `chat-labels.ts` and `chat-history.ts` modules while keeping `ChatView`'s public API 100% unchanged | Chosen   | Cuts `chat-view.ts` below 1,000 lines (~980 lines) with zero API or behavior changes and clean unit-testable helper modules |

## Approach

- Extracted `packages/chat-ui/src/chat-labels.ts` (`applyChatViewLabels`).
- Extracted `packages/chat-ui/src/chat-history.ts` (`findRestoredAnswer`, `findPriorHistoryRequest`, `attachHistoryExpansion`, `mergeAdjacentActivityDetails`, `findHistoryScrollAnchor`).
- Updated `packages/chat-ui/src/chat-view.ts` to delegate to both modules with zero changes to external exports or DOM contracts.

## Problems and fixes

- None during extraction; `oxlint`, `@ranuts/*` package builds, `tsc --noEmit`, and all `chat-ui` unit tests passed on the first run.

## Verification

- `pnpm run lint:ts` (`oxlint --deny-warnings` + `@ranuts/*` build + `tsc --noEmit`): 0 warnings, 0 errors.
- `pnpm run format:check`: passed.
- `pnpm exec vitest run test/unit/chat-view*.test.ts test/unit/changelog-index.test.ts`: all passed.

## Leftovers

- Further splits (`lib/pdf-measure/overlay.ts`, `lib/agent-plugin/ui/panel.ts`) and baseline ratcheting follow in subsequent PRs.
