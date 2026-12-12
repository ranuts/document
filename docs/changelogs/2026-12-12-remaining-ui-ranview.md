# Migrate remaining host UI and chat-ui markdown DOM builders to `@alixex/ranview`

## Context

Following the prior `@alixex/ranview` migrations ([#354](./2026-12-11-adopt-ranview-dom-builder.md), [#357](./2026-12-12-pdf-measure-ranview-and-tokens.md), [#358](./2026-12-12-modularize-chat-view.md), [#359](./2026-12-12-modularize-agent-panel-chrome.md), and [#360](./2026-12-12-agent-ui-ranview-complete.md)), only 4 host UI / `chat-ui` modules still constructed DOM elements imperatively via `document.createElement` (52 total call sites):

- `lib/agent-entry.ts` (12 calls)
- `lib/agent-plugin/ui/artifact-presentation.ts` (14 calls)
- `lib/agent-plugin/ui/action-preview.ts` (17 calls)
- `packages/chat-ui/src/markdown.ts` (9 calls)

Completing this final batch unifies all host UI and `@ranuts/chat-ui` DOM construction under `@alixex/ranview`.

## Thinking and evaluation

| Option                                                                                                                                                | Status   | Reason                                                                                                                                                                                                                       |
| ----------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Migrate all 4 remaining UI files (`agent-entry`, `artifact-presentation`, `action-preview`, `chat-ui/markdown`) to `@alixex/ranview` in one atomic PR | Chosen   | Eliminates all 52 remaining UI `document.createElement` calls while preserving exact DOM structure, attributes, and event bindings                                                                                           |
| Leave `packages/chat-ui/src/markdown.ts` on raw `document.createElement` for micro-benchmark speed                                                    | Rejected | `View(tag).build()` is a thin wrapper over `document.createElement`; `chat-view-performance.test.ts` (33 tests) and `chat-view-streaming-markdown.test.ts` (35 tests) verify streaming performance stays well within budgets |
| Replace `document.createTextNode` calls with `ranview`                                                                                                | Deferred | Text nodes are leaf primitives appended directly to parents; keeping `document.createTextNode` avoids unnecessary wrapper elements and preserves text-only diff/markdown semantics                                           |

## Approach

- `lib/agent-entry.ts`: Replaced all 12 `document.createElement` calls (`aside`, `header`, `strong`, `button`, `div`, `h2`, `p`, `label`) with `ButtonBuilder`, `Div`, `Header`, `Label`, and `View` from `@alixex/ranview`.
- `lib/agent-plugin/ui/artifact-presentation.ts`: Replaced all 14 `document.createElement` calls (`div`, `table`, `tr`, `th`, `td`, `textarea`, `button`, `details`, `summary`, `p`, `a`) with `ButtonBuilder`, `Div`, and `View`.
- `lib/agent-plugin/ui/action-preview.ts`: Replaced the remaining 17 `document.createElement` calls (`textarea`, `details`, `table`, `caption`, `th`, `code`, `br`, `p`, `pre`, `del`/`ins`, `summary`) with `View` alongside existing `Div`/`Span` usage.
- `packages/chat-ui/src/markdown.ts`: Replaced all 9 `document.createElement` calls (`ol`/`ul`, `li`, `div`, `table`, `th`, `pre`, `code`, `a`, and dynamic inline/heading tags) with `Div`, `Li`, and `View`.

## Problems and fixes

- No regressions or type issues encountered. Because `View('table').build()`, `View('textarea').build()`, and `View('details').build()` return `HTMLElement` in `@alixex/ranview@0.2.6` typings, narrow casts (`as HTMLTableElement`, `as HTMLTextAreaElement`, `as HTMLDetailsElement`) were applied where table/textarea/details-specific DOM properties (`createTHead`, `rows`, `open`) are accessed.

## Verification

- `grep -n "createElement"` across all 4 migrated files: **0 matches** (`ZERO_MATCHES`).
- `./node_modules/.bin/tsc -p packages/chat-ui/tsconfig.json && ./node_modules/.bin/tsc --noEmit`: **0 errors**.
- `./node_modules/.bin/oxlint` on all 4 files: **0 warnings, 0 errors**.
- `./node_modules/.bin/vitest run test/unit/agent-action-preview.test.ts test/unit/agent-artifact-presentation.test.ts test/unit/agent-artifacts-view.test.ts test/unit/agent-entry*.test.ts test/unit/chat-*.test.ts`: **17 test files, 320 / 320 tests passed (3.73s)**, including `chat-view-performance.test.ts` (33 tests) and `chat-view-streaming-markdown.test.ts` (35 tests).
- `./node_modules/.bin/vitest run test/unit/changelog-index.test.ts`: verified index and changelog format.
- Did not run full E2E locally (covered by CI).

## Leftovers

- Non-UI utility sites (such as offscreen `<canvas>` / `<a>` download helpers outside UI views, if any) remain intentionally minimal; all host UI and `@ranuts/chat-ui` view construction now uses `@alixex/ranview`.
- Next planned step: continue modularizing `lib/agent-plugin/ui/panel.ts` (extract endpoint connection lifecycle, runtime/model loader, and `submit()` execution pipeline).
