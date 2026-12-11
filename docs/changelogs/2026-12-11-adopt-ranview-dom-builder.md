# 2026-12-11: Adopt `@alixex/ranview` for unified DOM construction across app and `chat-ui`

## Context

The codebase previously split DOM construction between 20 files importing `ranui/builder` (`View`, `Div`, `Span`, `ButtonBuilder`, `Style`, `Label`, `signal`, `createEffect`) and hand-written `document.createElement` boilerplate across `lib/agent-plugin/ui/*`. Separating UI web components (`ranui`, `<r-*>`) + design tokens (`--ran-*`) from the standalone DOM builder (`@alixex/ranview`) clarifies layer boundaries and eliminates imperative DOM assembly boilerplate.

## Thinking and evaluation

| Option                                                                                                                        | Status   | Reason                                                                                                                                                                                                                                     |
| ----------------------------------------------------------------------------------------------------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Install `@alixex/ranview@^0.2.6` in root and `@ranuts/chat-ui`, migrate all 20 `ranui/builder` imports                        | Chosen   | Drop-in API parity (`View`, `Div`, `Span`, `Section`, `ButtonBuilder`, `InputBuilder`, `Style`, `Label`, `Ul`, `Li`, `signal`, `createEffect`) with zero breaking changes; cleanly decouples DOM construction from `ranui` web components. |
| Refactor imperative `document.createElement` in `view-header.ts`, `result-actions.ts`, `task-receipt.ts`, `source-preview.ts` | Chosen   | High-signal UI helpers with full unit test coverage and zero conflict with concurrent PR #353 (`lib/pdf-measure/overlay.ts`).                                                                                                              |
| Refactor `lib/pdf-measure/overlay.ts` (26 `createElement` calls) in this same PR                                              | Deferred | PR #353 concurrently extracts `lib/pdf-measure/styles.ts` from `overlay.ts`; deferring `overlay.ts` migration to a follow-up PR avoids merge conflicts.                                                                                    |

## Approach

- Added `@alixex/ranview@^0.2.6` to root `package.json` and `packages/chat-ui/package.json`.
- Migrated all 20 `from 'ranui/builder'` imports in `index.ts`, `lib/**`, and `packages/chat-ui/src/**` to `from '@alixex/ranview'`.
- Replaced raw `document.createElement` DOM assembly with `@alixex/ranview` builders (`Div`, `Section`, `ButtonBuilder`, `Ul`, `Li`, `View`) in:
  - `lib/agent-plugin/ui/view-header.ts`
  - `lib/agent-plugin/ui/result-actions.ts`
  - `lib/agent-plugin/ui/task-receipt.ts`
  - `lib/agent-plugin/ui/source-preview.ts`

## Problems and fixes

- No regressions encountered; `@alixex/ranview@0.2.6` shares `ranuts@0.5.8` with the workspace and passed `tsc`, `oxlint --deny-warnings`, Vite production build, and Vitest UI suites on the first pass.

## Verification

- `oxlint --deny-warnings` on `index.ts`, `lib/`, `packages/chat-ui/src/`: 0 warnings, 0 errors.
- `pnpm run tsc` & `pnpm run build`: green across all 4 workspace packages and root app.
- `vitest run` on affected UI suites (`agent-view-header`, `agent-task-receipt`, `history-page-rendering`, `agent-panel`): 4/4 files, 49/49 tests passed.
- Not verified locally: full Playwright E2E, Cloudflare Pages semantics, and Docker E2E — delegated to GitHub Actions CI.

## Leftovers

- Migrate `lib/pdf-measure/overlay.ts` DOM construction to `@alixex/ranview` (and unify any remaining non-token styles onto `--ran-*` tokens) after PR #353 merges.
- Audit remaining `document.createElement` call sites in `lib/agent-plugin/ui/panel.ts` and `speech-input.ts` for gradual migration to `@alixex/ranview` + `ranui` components.
