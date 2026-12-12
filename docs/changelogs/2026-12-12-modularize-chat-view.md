# Modularize `packages/chat-ui/src/chat-view.ts`

## Context

`packages/chat-ui/src/chat-view.ts` had grown to 1,393 lines (~60 KB), combining SVG icon strings, message action bar construction and state updates, tool activity grouping, viewport presentation probing, navigation snapshot capture/restoration, streaming markdown coordination, and scroll/composer management in a single file. It also still contained 9 imperative `document.createElement(...)` calls for tool activity `<details>`/`<summary>`/`<ul>`/`<li>` rows and history window fragments.

## Thinking and evaluation

| Option                                                                                               | Status   | Reason                                                                                                                                                               |
| ---------------------------------------------------------------------------------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Extract cohesive internal modules (`icons.ts`, `navigation.ts`, `message-renderer.ts`) inside `src/` | Chosen   | Cuts `chat-view.ts` by ~350 lines with zero public API changes, preserves `@ranuts/chat-ui` bundle boundaries, and migrates remaining DOM calls to `@alixex/ranview` |
| Split `ChatView` into multiple Web Components / classes                                              | Rejected | Unnecessary runtime overhead and breaks existing unit test expectations around `ChatView` internal DOM layout and synchronous `ResizeObserver` wiring                |

## Approach

- [`packages/chat-ui/src/icons.ts`](../../packages/chat-ui/src/icons.ts): Extracted all 7 inline SVG icon constants (`ICON_SEND`, `ICON_STOP`, `ICON_DOWN`, `ICON_COPY`, `ICON_COPIED`, `ICON_COPY_ERROR`, `ICON_DRAFT`).
- [`packages/chat-ui/src/navigation.ts`](../../packages/chat-ui/src/navigation.ts): Extracted `navigationFingerprint`, `captureChatNavigation`, `restoreChatNavigation`, and the bounded viewport presentation probe `isElementPresentedInViewport`.
- [`packages/chat-ui/src/message-renderer.ts`](../../packages/chat-ui/src/message-renderer.ts): Extracted `appendToolActivityRow`, `buildMessageActions`, `updateCopyButton`, `updateSaveButton`, and `updateResultPresentation`, migrating all remaining `document.createElement` calls in `chat-view.ts` to `@alixex/ranview` (`Div`, `Li`, `Span`, `Ul`, `View`, `ButtonBuilder`).
- [`packages/chat-ui/src/chat-view.ts`](../../packages/chat-ui/src/chat-view.ts): Delegated icon constants, message rendering/actions, and navigation capture/restore/presentation checks to the extracted modules, shrinking `chat-view.ts` from 1,393 lines to ~1,040 lines with zero `document.createElement` calls.

## Problems and fixes

- None; all 13 `chat-view` unit test suites (220 tests) passed on the first run after rebuilding `@ranuts/chat-ui`.

## Verification

- `./node_modules/.bin/tsc -p packages/chat-ui/tsconfig.json && ./node_modules/.bin/tsc --noEmit`: 0 errors.
- `./node_modules/.bin/oxlint packages/chat-ui/src/`: 0 warnings, 0 errors.
- `./node_modules/.bin/prettier --check` (v3.10.2) on all modified/added files: passed.
- `./node_modules/.bin/vitest run test/unit/chat-*.test.ts test/unit/changelog-index.test.ts`: 14 files / 222 tests passed.

## Leftovers

- Modularize `lib/agent-plugin/ui/panel.ts` (134 KB) in a dedicated follow-up PR.
