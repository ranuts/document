# CI, Analytics Isolation, and Production Smoke Hardening

Date: 2026-12-04 · PRs: [#316](https://github.com/ranuts/document/pull/316), [#319](https://github.com/ranuts/document/pull/319) · Upstream: [chaxus/ran#567](https://github.com/chaxus/ran/pull/567)

## 1. Context

1. Cloudflare Web Analytics showed a recurring ~2.51k request spike at 04:00 CST with no
   corresponding organic user surge. Investigation traced it to
   `.github/workflows/prod-smoke.yml`, which ran on a daily cron schedule against live
   production while firing GA4 and Cloudflare analytics requests.
2. After `#316` intercepted analytics requests with HTTP `204`, `Production smoke` turned
   red on `main` (run `#47254625679`) due to Chromium SRI verification failing on the
   empty Cloudflare beacon script.
3. `.github/workflows/semantic-pull-request.yml` in both `ranuts/document` and
   `chaxus/ran` was failing with `startup_failure` on every PR.

## 2. Thinking and evaluation

| Option                                                                                                                    | Decision     | Reason                                                                                                                                |
| ------------------------------------------------------------------------------------------------------------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| Keep daily `prod-smoke.yml` cron and filter analytics only in Cloudflare dashboard                                        | **Rejected** | Still wastes CI minutes and pollutes edge request counts every morning                                                                |
| Remove daily `schedule` from `prod-smoke.yml` (keep push-to-main + `workflow_dispatch`) and block analytics in Playwright | **Chosen**   | Eliminates recurring fake traffic while preserving post-deploy verification                                                           |
| Fulfill `cloudflareinsights.com` with HTTP `204`                                                                          | **Rejected** | Cloudflare injects `<script integrity="sha512-...">` for `beacon.min.js`; empty `204` fails Chromium SRI and trips L0 `console.error` |
| Abort `cloudflareinsights.com` with `route.abort('blockedbyclient')` and keep HTTP `204` for GA4                          | **Chosen**   | Cleanly prevents SRI check without tripping L0 console error assertions                                                               |
| Keep `pull_request_target` on `semantic-pull-request.yml`                                                                 | **Rejected** | Caused `startup_failure` on PRs in both repos; title linting does not need base-branch secrets                                        |
| Switch `semantic-pull-request.yml` trigger to `pull_request`                                                              | **Chosen**   | Standard read-only trigger; works reliably on all PRs                                                                                 |

## 3. Approach

- `.github/workflows/prod-smoke.yml` (`3966698c`): removed daily `schedule` trigger.
- `test/e2e/lib/l0.ts` (`3966698c`, `af1d815b`):
  - Tagged smoke browser `userAgent` with `RanutsProdSmoke/1.0`.
  - Fulfilled `googletagmanager.com` and `google-analytics.com` with HTTP `204`.
  - Aborted `cloudflareinsights.com` with `route.abort('blockedbyclient')`.
- `.github/workflows/semantic-pull-request.yml` (`af1d815b`): switched `on: pull_request_target`
  to `on: pull_request`.

## 4. Problems and fixes

1. **Cloudflare beacon SRI failure after `#316`**: fulfilling `cloudflareinsights.com`
   with HTTP `204` triggered `Failed to find a valid digest in the 'integrity' attribute`
   in Chromium, failing L0 on `Production smoke`. **Fix (`#319`, `test/e2e/lib/l0.ts`)**:
   switched `cloudflareinsights.com` to `route.abort('blockedbyclient')`.
2. **Workflow contract test in `chaxus/ran`** (`bin/test/workflows.test.ts`): removing the
   last `pull_request_target` workflow tripped `assert.ok(targets.length > 0)`. **Fix
   (`chaxus/ran#567`)**: asserted `workflows.length > 0` while preserving the concurrency
   guard for any future `pull_request_target` workflow.

## 5. Verification

- Local: `vitest run test/unit/workflow-contract.test.ts` (71/71 passed),
  `oxlint --deny-warnings`, `prettier --check`.
- Remote CI: `#316` (18/18) and `#319` (19/19) passed and rebased onto `main`.
- Post-merge: `Production smoke` on `main` succeeded consecutively after `#319`;
  `Semantic Pull Request` passed on `#319` and all subsequent PRs.

## 6. Leftovers

- None.
