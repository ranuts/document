# 2027-01-01: Override transitive `ws` to `>=8.23.4` for Dependabot alerts #67 and #68

## Context

GitHub Dependabot reported two high-severity advisories on `ws@8.23.1` (pulled in transitively by `wrangler@4.173.1` -> `miniflare@5.20261208.1` for local Cloudflare Pages dev/E2E):

- **Alert #68** (`CVE-2026-162251` / `GHSA-25qv-j4h4-x525`): DoS via event loop blocking when parsing WebSocket frames (fixed in `ws@8.23.4`).
- **Alert #67** (`CVE-2026-162252` / `GHSA-w7p6-25gg-jppr`): DoS via uncaught `TypeError` when parsing WebSocket frames (fixed in `ws@8.23.2`).

## Thinking and evaluation

| Option                                                                                 | Status   | Reason                                                                                                                                                                                            |
| -------------------------------------------------------------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Add `ws: '>=8.23.4'` to `pnpm-workspace.yaml` `overrides` and refresh `pnpm-lock.yaml` | Chosen   | Matches the existing security override pattern (`katex`, `source-map-js`, `undici`), resolves both advisories cleanly with a patch-only bump (`8.23.1 -> 8.23.4`), and touches zero runtime code. |
| Remove `ws` / `wrangler`                                                               | Rejected | `wrangler` (`miniflare`) is required by `E2E (Cloudflare Pages semantics)` in CI.                                                                                                                 |

## Approach

- Added `ws: '>=8.23.4'` under `overrides:` in `pnpm-workspace.yaml`.
- Ran `pnpm install --lockfile-only`, updating `ws@8.23.1` to `ws@8.23.4` in `pnpm-lock.yaml`.

## Problems and fixes

- None.

## Verification

- Verified `git diff pnpm-lock.yaml` changes only `ws` (`8.23.1 -> 8.23.4`) and the `overrides` header.
- Full CI (`Lint and Validate`, `E2E`, `E2E (Cloudflare Pages semantics)`, `E2E (Docker image)`) verified on PR.

## Leftovers

- Remove the `ws` override once `wrangler`/`miniflare` ships a range selecting `ws >= 8.23.4`.
