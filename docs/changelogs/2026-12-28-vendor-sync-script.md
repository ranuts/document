# 2026-12-28: Add whitelist-protected vendor sync script (`bin/sync-vendor.mjs`)

## Context

`docs/changelogs/2026-12-15-vendor-self-maintenance-workflow.md` established thin-fork CI releases for `ranuts/sdkjs` and `ranuts/web-apps`, but left syncing those release tarballs back into `ranuts/document` as a manual copy step. Manual replacement risks overwriting `NOTICE`-documented local customizations (`x2t_helper.js`, `x2t.worker.js`, `x2t.wasm.br`, `AllFonts.js`, custom font thumbnails, neutral entry HTML shells) or accidentally re-introducing uncompressed `x2t.wasm`, source maps, or trimmed help bundles.

## Thinking and evaluation

| Option                                                                                                                                | Status   | Reason                                                                                                                                                 |
| ------------------------------------------------------------------------------------------------------------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Build `bin/sync-vendor.mjs` with native `fetch`, SHA-256 verification, and explicit `PROTECTED_VENDOR_PATHS` / `BLOCKED_VENDOR_PATHS` | Chosen   | Zero new npm dependencies, works offline via `--from-dir` for unit tests, and pins every `NOTICE` Section 5(a) protection rule in code and unit tests. |
| Shell script wrapping `gh release download` + `rsync --exclude`                                                                       | Rejected | Requires `gh` CLI and `rsync` flags that differ across macOS/Linux, and is harder to unit test deterministically.                                      |
| Parse `NOTICE` prose dynamically for protected paths                                                                                  | Rejected | Fragile against wording edits in legal documentation.                                                                                                  |

## Approach

- **`bin/sync-vendor.mjs`** + **`bin/sync-vendor.d.mts`**: Downloads `SHA256SUMS.txt` and `sdkjs-offline.tar.gz` / `web-apps-offline.tar.gz` from `ranuts/sdkjs` and `ranuts/web-apps` GitHub Releases, verifies SHA-256 before extracting, skips all `NOTICE`-protected paths, blocks uncompressed `x2t.wasm` / `*.map` / `resources/help`, supports `--dry-run` and `--from-dir`, and runs `bin/locale-fill.mjs` when `web-apps` files change.
- **`test/unit/sync-vendor.test.ts`**: Unit tests covering SHA-256 parsing & mismatch rejection, every protected/blocked path rule, `--dry-run` zero-write guarantee, actual tree sync, and CLI argument validation.
- **`package.json`**, **`docs/vendor-maintenance.md`**, **`docs/vendor-maintenance.zh.md`**: Exposed `pnpm run sync:vendor` and documented the command.
- **No `public/` files modified**: Pure tooling addition with zero runtime impact.

## Problems and fixes

- Ensured `syncVendorTree` compares file bytes before counting a file as `written`, so repeated syncs report accurate `updated` vs `unchanged` counts.

## Verification

- `pnpm test test/unit/sync-vendor.test.ts`
- `pnpm run lint:ts` & `pnpm run format:check`
- `node bin/sync-vendor.mjs --component all --tag ranuts-v9.3.0.133-2 --dry-run` against live GitHub Releases (confirmed SHA-256 verification and zero working-tree edits under `public/`).

## Leftovers

- Next phase: evaluate syncing `ranuts-v9.3.0.133-2` bytes into `public/` in a separate PR with full E2E verification once ready.
