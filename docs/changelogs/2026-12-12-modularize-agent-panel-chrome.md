# Modularize `lib/agent-plugin/ui/panel.ts` Chrome & Labels and Eliminate Imperative `document.createElement`

## Context

`lib/agent-plugin/ui/panel.ts` (3,160 lines / 134 KB) is the largest file in the repository and still contained 13 imperative `document.createElement(...)` calls alongside inline `chatLabels()`, `compactSelect()`, `modelName()`, disable-switch chrome, and history view chrome. Extracting self-contained chrome and label helpers reduces `panel.ts` complexity and brings `panel.ts` to 100% `@alixex/ranview` DOM construction.

## Thinking and evaluation

| Option                                                                                                              | Status   | Reason                                                                                                                                             |
| ------------------------------------------------------------------------------------------------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Extract `panel-chrome.ts` + move `chatViewLabels` into `workspace-labels.ts` + replace all 13 `createElement` calls | Chosen   | Zero behavior change, clean boundaries, eliminates all `document.createElement` in `panel.ts`, and uses `@alixex/ranview` (`Svg`, `Section`, etc.) |
| Rewrite the 940-line `submit()` pipeline in the same PR                                                             | Deferred | Keep each PR focused and easy to review; `submit()` extraction belongs in a dedicated follow-up PR                                                 |

## Approach

- [`lib/agent-plugin/ui/panel-chrome.ts`](../../lib/agent-plugin/ui/panel-chrome.ts):
  - Extracted `compactSelect`, `extractModelName`, `createPanelDisableControl`, and `createPanelHistoryChrome`, built with `@alixex/ranview` (`ButtonBuilder`, `Div`, `Section`, `Span`, `Svg`, `View`).
- [`lib/agent-plugin/ui/workspace-labels.ts`](../../lib/agent-plugin/ui/workspace-labels.ts):
  - Added `chatViewLabels(useWritingHint)` alongside `sourcesLabels`, `artifactLabels`, `artifactWorkflowLabels`, and `resultActionLabels`.
- [`lib/agent-plugin/ui/panel.ts`](../../lib/agent-plugin/ui/panel.ts):
  - Delegated to `panel-chrome.ts` and `chatViewLabels`, and migrated the remaining 4 `document.createElement` calls (`readiness`, `welcomeHint`, `stagedGuidance`, `settingsBack`) to `@alixex/ranview` (0 `document.createElement` remaining in `panel.ts`).

## Problems and fixes

- None; all 293 `agent-panel` unit tests passed on the first run.

## Verification

- `grep -n "createElement" lib/agent-plugin/ui/panel.ts`: 0 matches.
- `./node_modules/.bin/tsc --noEmit`: 0 errors.
- `./node_modules/.bin/oxlint lib/agent-plugin/ui/panel.ts lib/agent-plugin/ui/panel-chrome.ts lib/agent-plugin/ui/workspace-labels.ts`: 0 warnings, 0 errors.
- `./node_modules/.bin/prettier --check` (v3.10.2): passed.
- `./node_modules/.bin/vitest run test/unit/agent-panel*.test.ts test/unit/changelog-index.test.ts`: 4 files / 295 tests passed.

## Leftovers

- Migrate the remaining 5 UI files in `lib/agent-plugin/ui/` (`speech-input.ts`, `artifact-workflow.ts`, `artifacts-view.ts`, `model-configuration-form.ts`, `panel-resize.ts`) to `@alixex/ranview`.
- Extract `submit()` / `buildController()` / `syncRuntimeStatus()` from `lib/agent-plugin/ui/panel.ts` and split `test/unit/agent-panel-loading.test.ts` (247 tests / ~120s single-worker wall time) into parallel files.
