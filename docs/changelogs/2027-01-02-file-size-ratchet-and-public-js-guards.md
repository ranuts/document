# Add File-Size Ratchet Gate and First-Party `public/*.js` Contract Guards

## Context

Several authored source files (`styles/assistant.css`, `lib/agent-plugin/ui/panel.ts`, `packages/chat-ui/src/chat-view.ts`, `lib/pdf-measure/overlay.ts`, `packages/converter/src/document-converter.ts`) had grown past 800–2,800 lines without an automated ceiling, and hand-written deploy scripts in `public/*.js` sit outside Vite's TypeScript compilation pipeline.

## Thinking and evaluation

| Option                                                                                                                                               | Status   | Reason                                                                                                                                                                  |
| ---------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Hard-fail all existing > 500-line files immediately                                                                                                  | Rejected | Would block unrelated PRs before every oversized file is split                                                                                                          |
| Add a ratchet gate (`bin/verify-file-size.ts` + `bin/file-size-baseline.json`) plus syntax/lint contract guards for `public/*.js`, wired into Vitest | Chosen   | Blocks any new file > 500 lines and stops grandfathered files from growing, while allowing splits to tighten the baseline incrementally without breaking concurrent PRs |

## Approach

- Added `bin/verify-file-size.ts` scanning `lib/`, `packages/`, `styles/`, and `bin/` (`.ts` and `.css`, excluding `.d.ts`, `.test.ts`, `dist/`, `node_modules/`).
- Generated `bin/file-size-baseline.json` via `node bin/verify-file-size.ts --write` recording current grandfathered files > 500 lines.
- Added `test/unit/file-size-ratchet.test.ts` enforcing:
  1. Zero file-size ratchet violations on every `pnpm test` / CI run.
  2. All 7 first-party authored `public/*.js` scripts exist, pass `node --check`, and are not ignored in `.oxlintrc.json`.
- Added `.gitattributes` with `docs/changelogs/README.md merge=union` so concurrent PRs adding changelog index rows merge cleanly without repeated rebase/CI reruns.
- Hardened `.github/workflows/nightly-corpus.yml` (`--workers=1` to avoid dual-worker WASM OOM crashes in 7 GB runners, and synced `CORPUS_EXCLUDE` with `engine-regression.yml` to exclude known non-zip / external-`file:///` / malformed POI 4554x fixtures).

## Problems and fixes

- None; baseline generated cleanly and all contract assertions passed on the first run.

## Verification

- `node bin/verify-file-size.ts --write && node bin/verify-file-size.ts`: passed.
- `pnpm run lint:ts`: 0 warnings, 0 errors.
- `pnpm exec vitest run test/unit/file-size-ratchet.test.ts test/unit/changelog-index.test.ts`: all passed.

## Leftovers

- Re-run `node bin/verify-file-size.ts --write` after each oversized-file split PR merges to ratchet down `bin/file-size-baseline.json`.
