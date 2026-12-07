# Fix cross-browser E2E failures from missing CORP header on GA4 route stub

## Context

Nightly cross-browser run `47727802331` failed across all four Firefox jobs (369 failed tests: `serial` 2, `shard 1/3` 136, `shard 2/3` 100, `shard 3/3` 131) and two WebKit shards (`shard 1/3` `mobile-overflow.spec.ts` and `shard 2/3` `agent-imported-formats.spec.ts`).

Root cause: commit `3966698c` (PR #316) added a Playwright `context.route(...)` stub in `test/e2e/lib/l0.ts` that fulfilled `googletagmanager.com` and `google-analytics.com` requests with `{ status: 204, body: '' }` without a `Cross-Origin-Resource-Policy` header. Because every route in `ranuts/document` sends `Cross-Origin-Embedder-Policy: require-corp` (`vite.config.ts`, `sws.toml`, `public/_headers`), Firefox and WebKit reject any cross-origin subresource response lacking `Cross-Origin-Resource-Policy: cross-origin` (even though the real `https://www.googletagmanager.com/gtag/js` endpoint does send `cross-origin-resource-policy: cross-origin`). That browser rejection logged a `console.error` on every page load, tripping L0's zero-console-error assertion.

Related prior entry:

- `2026-12-04-ci-analytics-and-smoke-hardening.md`

## Thinking and evaluation

| Option                                                                                                                                                                                              | Decision     | Reason                                                                                                                                                                                                          |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Add `Cross-Origin-Resource-Policy: cross-origin` + `Access-Control-Allow-Origin: *` to the `l0.ts` route stub, returning `200` `application/javascript` for `script` requests and `204` for beacons | **Chosen**   | Directly mirrors the real `googletagmanager.com/gtag/js` response headers, satisfies COEP `require-corp` on Firefox, WebKit, and Chromium, and keeps E2E isolated from GA4 without weakening L0's console gate. |
| Add `googletagmanager.com` CORP errors to `CONSOLE_ALLOWLIST` in `l0.ts`                                                                                                                            | **Rejected** | Masks a real defect in our own test stub instead of fixing the stub's headers.                                                                                                                                  |
| Abort `googletagmanager.com` with `route.abort('blockedbyclient')`                                                                                                                                  | **Rejected** | Aborting `<script>` tags causes Firefox/WebKit to emit `console.error` load failures that would also trip L0.                                                                                                   |

## Approach

- `test/e2e/lib/l0.ts`: Updated the `googletagmanager.com|google-analytics.com` route handler in the `l0` auto-fixture to include `Cross-Origin-Resource-Policy: cross-origin` and `Access-Control-Allow-Origin: *`, fulfilling `script` requests with `200` (`application/javascript; charset=utf-8`, empty body) and other beacon/pixel requests with `204`.

## Problems and fixes

- Verified via `curl -sI "https://www.googletagmanager.com/gtag/js?id=G-0MPS5WH1C0"` that the live endpoint returns `HTTP/2 200`, `content-type: application/javascript; charset=UTF-8`, and `cross-origin-resource-policy: cross-origin` — confirming the issue was strictly in the synthetic Playwright stub rather than production headers.

## Verification

- `pnpm run format:check` — verified formatting compliance.
- `pnpm run lint:ts` — verified oxlint + TypeScript typecheck pass.
- Full PR CI checks (lint, unit tests, Chromium E2E, preview smoke) will run on the PR; Firefox + WebKit matrix runs on Nightly.

## Leftovers

- One unrelated WebKit-only failure in `webkit, shard 3/3` (`test/e2e/app-smoke.spec.ts:72` — `sw.js?isolation=1 due to access control checks` during immediate `/editor` → `/` redirect) and one flaky WebKit test in `webkit, shard 2/3` (`agent-document-references.spec.ts`) are separate from the GA4 CORP stub and out of scope for this fix.
