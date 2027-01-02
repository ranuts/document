# Archive `docs/evaluations/` to `ranuts/document-evaluations`

## Context

`docs/evaluations/` had accumulated 2,957 historical AI evaluation files (~44 MB, nearly half the file count of the entire repository), including 1,511 immutable JSON/markdown/MJS probe artifacts verified on every `format` and `lint:ts` invocation via `bin/archive-quality.ts` and `bin/evaluation-archive.ts`. Keeping this append-only archive inside the main editor repository inflated clone size, IDE indexing, and CI lint setup without being imported by any runtime or test code.

## Thinking and evaluation

| Option                                                                                                                                                                              | Status   | Reason                                                                                                                                                                                                                            |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Keep `docs/evaluations/` in `ranuts/document`                                                                                                                                       | Rejected | Accounts for ~45% of repository file count and 44 MB of non-runtime historical logs/screenshots/legacy `.mjs` scripts                                                                                                             |
| Delete `docs/evaluations/` outright                                                                                                                                                 | Rejected | Historical benchmark evidence and SHA-256 integrity records would be harder to browse without git archaeology                                                                                                                     |
| Move `docs/evaluations/` + `bin/evaluation-archive.ts` verbatim into a dedicated public archive repo `ranuts/document-evaluations` and leave a pointer `docs/evaluations/README.md` | Chosen   | Preserves all 1,511 SHA-256 verified files byte-for-byte, cuts ~2,950 files / ~44 MB from `ranuts/document`, removes the last legacy `.mjs` scripts, and simplifies `lint:ts` / `format` to call `oxlint` and `prettier` directly |

## Approach

- Created public archive repository `ranuts/document-evaluations` and pushed all 2,957 files from `ranuts/document@ab50021c` plus `bin/evaluation-archive.ts` (verified `Verified 1511 archived files (SHA-256, JSON and script syntax)` at commit `a674e1f34e955dc7321c3c2fb2b621c58080ab00`).
- Replaced `docs/evaluations/*` in `ranuts/document` with `docs/evaluations/README.md` linking to the archive repo and commit SHA.
- Removed `bin/archive-quality.ts`, `bin/evaluation-archive.ts`, and `test/unit/evaluation-archive.test.ts` from `ranuts/document`.
- Simplified `package.json` scripts: `format` -> `prettier --write .`, `format:check` -> `prettier --check .`, `lint:ts` -> `oxlint --deny-warnings && pnpm run tsc`, and removed `test:archive`.
- Updated `test/unit/workflow-contract.test.ts` to assert the direct `oxlint --deny-warnings && pnpm run tsc` script and the `docs/evaluations/README.md` archive pointer.

## Problems and fixes

- **`test/unit/workflow-contract.test.ts` pinned `node bin/archive-quality.ts lint`**:
  - Root cause: the contract test checked `bin/archive-quality.ts` to ensure `--deny-warnings` was never dropped.
  - Fix: updated the assertion to pin `oxlint --deny-warnings && pnpm run tsc` directly in `package.json` and check that `docs/evaluations/README.md` references `ranuts/document-evaluations`.

## Verification

- Verified `node bin/evaluation-archive.ts` inside `ranuts/document-evaluations` before pushing: `Verified 1511 archived files (SHA-256, JSON and script syntax)`.
- Ran `pnpm run lint:ts`, `pnpm run format:check`, and `pnpm test` in the `ranuts/document` worktree.

## Leftovers

- Historical `docs/superpowers/plans/` and `docs/superpowers/specs/` notes still mention `docs/evaluations/` paths for context; those historical notes intentionally remain untouched and resolve via `docs/evaluations/README.md`.
