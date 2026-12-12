# Pin `wrangler` as a `devDependency` to Eliminate `e2e-pages` Cold-Download Timeouts

## Context

In PR #358, `E2E (Cloudflare Pages semantics) shard 3` failed with `Error: Timed out waiting 300000ms from config.webServer` before a single test executed. Inspection of the job log revealed that `bin/serve-pages-dev.sh` invoked `pnpm dlx wrangler@latest pages dev`, which cold-downloaded 82 packages and a 42.65 MB native `workerd` binary from npm on every shard startup (and on every mid-run restart), saturating runner bandwidth and exceeding the 300s `webServer` startup timeout.

## Thinking and evaluation

| Option                                                                                  | Status   | Reason                                                                                                                                  |
| --------------------------------------------------------------------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Add `wrangler` to `devDependencies` (`pnpm-lock.yaml`) + `pnpm exec wrangler` in script | Chosen   | Cached by GitHub Actions `pnpm` store across all 5 `e2e-pages` shards, eliminates runtime npm downloads, and pins reproducible versions |
| Raise `config.webServer.timeout` past 300s while keeping `pnpm dlx wrangler@latest`     | Rejected | Still wastes 30s–5m per shard on cold downloads and keeps a floating `@latest` dependency                                               |

## Approach

- [`package.json`](../../package.json) & [`pnpm-lock.yaml`](../../pnpm-lock.yaml): Added `wrangler@^4.173.1` to `devDependencies`.
- [`pnpm-workspace.yaml`](../../pnpm-workspace.yaml): Enabled `allowBuilds` for `esbuild` and `workerd` so `pnpm install` runs their required native binary postinstall scripts.
- [`bin/serve-pages-dev.sh`](../../bin/serve-pages-dev.sh): Replaced `pnpm dlx wrangler@latest pages dev` with `pnpm exec wrangler pages dev`.
- [`test/unit/workflow-contract.test.ts`](../../test/unit/workflow-contract.test.ts): Added assertions ensuring `bin/serve-pages-dev.sh` uses `pnpm exec wrangler pages dev` and never regresses to `pnpm dlx wrangler`.

## Problems and fixes

- **`[ERR_PNPM_IGNORED_BUILDS]` for `esbuild` and `workerd`**: pnpm 11 blocks native postinstall scripts until explicitly approved in `pnpm-workspace.yaml`. Set `allowBuilds: { esbuild: true, workerd: true }` and verified `pnpm install` + `./node_modules/.bin/wrangler --version` (`4.173.1`).

## Verification

- `pnpm install` + `./node_modules/.bin/wrangler --version`: `wrangler 4.173.1` ready in 3.9s.
- `./node_modules/.bin/tsc --noEmit`: 0 errors.
- `./node_modules/.bin/prettier --check` (v3.10.2) on all modified/added files: passed.
- `./node_modules/.bin/vitest run test/unit/workflow-contract.test.ts test/unit/changelog-index.test.ts`: 2 files / 77 tests passed.

## Leftovers

- Proceed with migrating the final 3 host UI files (`action-preview.ts`, `artifact-presentation.ts`, `agent-entry.ts`) + `packages/chat-ui/src/markdown.ts` to `@alixex/ranview`, then continue modularizing `lib/agent-plugin/ui/panel.ts`.
