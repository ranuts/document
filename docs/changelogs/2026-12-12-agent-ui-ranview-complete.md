# Complete `@alixex/ranview` Migration Across Remaining `lib/agent-plugin/ui/` Modules

## Context

Following PR #354 (initial `@alixex/ranview` adoption), PR #357 (`pdf-measure` + `composer-selection` + `history-controls`), and PR #359 (`panel.ts`), 5 UI modules under `lib/agent-plugin/ui/` still contained 40 imperative `document.createElement(...)` calls: `speech-input.ts` (11), `artifact-workflow.ts` (11), `artifacts-view.ts` (8), `model-configuration-form.ts` (8), and `panel-resize.ts` (2). Migrating these completes uniform `@alixex/ranview` DOM construction across the agent plugin UI layer.

## Thinking and evaluation

| Option                                                                                                                | Status | Reason                                                                                                                  |
| --------------------------------------------------------------------------------------------------------------------- | ------ | ----------------------------------------------------------------------------------------------------------------------- |
| Migrate all 40 `document.createElement(...)` calls across the 5 remaining `lib/agent-plugin/ui/` modules to `ranview` | Chosen | Eliminates mixed imperative/builder DOM styles across the entire `lib/agent-plugin/ui/` directory with zero API changes |

## Approach

- [`lib/agent-plugin/ui/panel-resize.ts`](../../lib/agent-plugin/ui/panel-resize.ts): Migrated resize handle and drag shield creation to `Div()`.
- [`lib/agent-plugin/ui/speech-input.ts`](../../lib/agent-plugin/ui/speech-input.ts): Migrated mic/cancel/privacy buttons, `r-select`/`r-option`, `r-popover`/`r-content`, status, hint, feedback, and root container to `ButtonBuilder`, `Div`, `Span`, and `View`.
- [`lib/agent-plugin/ui/model-configuration-form.ts`](../../lib/agent-plugin/ui/model-configuration-form.ts): Migrated GGUF file/checkbox inputs, labels, filename status, memory hint, and local-writing consent checkbox/label to `InputBuilder`, `Label`, `Span`, and `View`.
- [`lib/agent-plugin/ui/artifacts-view.ts`](../../lib/agent-plugin/ui/artifacts-view.ts): Migrated version `<select>`/`<option>`, `<details>`/`<summary>`, presentation host, and import form inputs/textarea/hint to `Div`, `InputBuilder`, and `View`.
- [`lib/agent-plugin/ui/artifact-workflow.ts`](../../lib/agent-plugin/ui/artifact-workflow.ts): Migrated workflow container, action buttons, `<form>`, `<input>`, status/diff/partial `<p>`, and `<del>`/`<ins>` diff nodes to `ButtonBuilder`, `Div`, `InputBuilder`, and `View`.

## Problems and fixes

- None; all 5 targeted unit test suites (111 tests) passed on the first run.

## Verification

- `grep -n "createElement"` on all 5 files: 0 matches.
- `./node_modules/.bin/tsc --noEmit`: 0 errors.
- `./node_modules/.bin/oxlint` on all 5 files: 0 warnings, 0 errors.
- `./node_modules/.bin/prettier --check` (v3.10.2) on all modified/added files: passed.
- `./node_modules/.bin/vitest run test/unit/agent-artifact-workflow.test.ts test/unit/agent-artifacts-view.test.ts test/unit/agent-speech-input.test.ts test/unit/panel-resize.test.ts test/unit/agent-panel.test.ts test/unit/changelog-index.test.ts`: 6 files / 113 tests passed.

## Leftovers

- Proceed with splitting `test/unit/agent-panel-loading.test.ts` (247 tests / ~120s) for parallel CI speedup, splitting `lib/pdf-measure/overlay.ts` into `renderer.ts` + `loupe.ts`, and further modularizing `lib/agent-plugin/ui/panel.ts`.
