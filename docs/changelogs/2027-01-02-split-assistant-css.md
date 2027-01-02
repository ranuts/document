# Split `styles/assistant.css` into Modular Feature Stylesheets

## Context

`styles/assistant.css` had grown to 2,891 lines as a single monolithic stylesheet covering the dock shell, surface layouts, product views, settings forms, voice/dictation toolbar, history/queue lists, sources, artifacts, and responsive/touch overrides. Editing or reviewing CSS changes required navigating nearly 3,000 lines in one file.

## Thinking and evaluation

| Option                                                                                                                                             | Status   | Reason                                                                                             |
| -------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | -------------------------------------------------------------------------------------------------- |
| Keep `styles/assistant.css` as one 2,891-line file                                                                                                 | Rejected | Too large to review safely; encourages accidental cascade overrides                                |
| Rewrite and deduplicate rules while splitting                                                                                                      | Rejected | High risk of subtle visual regressions across desktop, mobile, and dark/light themes               |
| Split byte-for-byte at top-level section boundaries into 8 modules under `styles/assistant/` imported in identical order by `styles/assistant.css` | Chosen   | Zero cascade reordering, zero visual change, every module strictly under 500 lines (297–486 lines) |

## Approach

- Split `styles/assistant.css` into 8 ordered modules under `styles/assistant/`:
  - `shell.css` (486 lines), `surfaces.css` (370 lines), `views.css` (373 lines), `settings.css` (301 lines), `voice-and-composer.css` (297 lines), `history-and-queue.css` (416 lines), `sources-and-chrome.css` (344 lines), `artifacts-and-toolbar.css` (305 lines).
- Replaced `styles/assistant.css` with 8 ordered `@import './assistant/<module>.css';` statements.
- Updated `bin/design-tokens.ts` so `styles/assistant/*.css` modules share the same `chat-ui` + `--agent-panel-width` + sibling assistant CSS token context as `styles/assistant.css`.
- Updated the 4 CSS contract unit tests (`test/unit/agent-design-tokens.test.ts`, `test/unit/composer-selection.test.ts`, `test/unit/site-token-consistency.test.ts`, `test/unit/styles-contract.test.ts`) to expand relative `@import` directives when reading `styles/assistant.css` / `styles/base.css`.

## Problems and fixes

- **Direct `readFileSync('styles/assistant.css')` calls in unit tests**:
  - Root cause: 4 contract tests read `styles/assistant.css` as raw text without resolving CSS `@import`.
  - Fix: added a recursive relative `@import` expander helper (`readCss`) in those 4 tests so every selector and design-token assertion continues to inspect the full composed assistant stylesheet.

## Verification

- Verified byte-for-byte concatenation of the 8 split files matches the original 2,891-line `styles/assistant.css`.
- Ran `pnpm run lint:ts`, `pnpm run format:check`, and `vitest run` on `agent-design-tokens.test.ts`, `composer-selection.test.ts`, `site-token-consistency.test.ts`, `styles-contract.test.ts`, `changelog-index.test.ts`.

## Leftovers

- Remaining oversized source files (`lib/agent-plugin/ui/panel.ts`, `packages/chat-ui/src/chat-view.ts`, `lib/pdf-measure/overlay.ts`, `packages/converter/src/document-converter.ts`) will be split in follow-up PRs, followed by a file-size ratchet gate.
