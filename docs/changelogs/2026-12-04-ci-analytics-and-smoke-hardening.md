# CI, Analytics Isolation, and Production Smoke Hardening

Date: 2026-12-04 · PRs: [#316](https://github.com/ranuts/document/pull/316), [#319](https://github.com/ranuts/document/pull/319) · Upstream: [chaxus/ran#567](https://github.com/chaxus/ran/pull/567)

## Background

1. **Analytics spike**: Cloudflare analytics showed a recurring ~2.51k request spike at
   04:00 CST caused by `Production smoke` running daily on a cron schedule against the live
   site while executing real browser loads that fired GA4 and Cloudflare Web Analytics.
2. **Beacon SRI failure**: Fulfilling `cloudflareinsights.com` with an empty HTTP `204`
   inside Playwright caused Chromium's Subresource Integrity check on `beacon.min.js` to
   log `Failed to find a valid digest in the 'integrity' attribute`, turning
   `Production smoke` red under L0 console checks.
3. **Semantic Pull Request `startup_failure`**: `.github/workflows/semantic-pull-request.yml`
   triggered on `pull_request_target`, which failed before job startup on PRs in both
   `ranuts/document` and `chaxus/ran`.

## Commits

| SHA        | PR   | Summary                                                                           |
| ---------- | ---- | --------------------------------------------------------------------------------- |
| `3966698c` | #316 | Remove daily `prod-smoke` schedule and exclude E2E traffic from analytics         |
| `af1d815b` | #319 | Abort Cloudflare beacon before SRI check and switch Semantic PR to `pull_request` |

## Key Changes

- **`.github/workflows/prod-smoke.yml`**: removed the daily `schedule` trigger (smoke now
  runs on push to `main` and manual dispatch only).
- **`test/e2e/lib/l0.ts`**:
  - Tagged smoke browser `userAgent` with `RanutsProdSmoke/1.0`.
  - Kept HTTP `204` interception for `googletagmanager.com` / `google-analytics.com`.
  - Switched `cloudflareinsights.com` interception to `route.abort('blockedbyclient')` so
    Chromium never runs SRI verification against an empty response body.
- **`.github/workflows/semantic-pull-request.yml`**: changed trigger from
  `pull_request_target` to `pull_request` (mirrored in `chaxus/ran#567`, plus updating
  `bin/test/workflows.test.ts`).

## Verification

- `Production smoke` on `main` turned green (`success`) immediately after `#319` merged.
- `Semantic Pull Request` passed normally on subsequent PRs in both repositories.
