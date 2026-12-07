# Changelogs: process log

This directory records `ranuts/document` work **as it happened**: why we did it, what
options we evaluated, what changed, every pitfall and root cause we hit, how we verified
it, and what remains. Outcomes live in code and git history; process lives here.

## Naming

`YYYY-MM-DD-<short-english-slug>.md`; date is when the work landed (merged).

File names sort by date only; order within a day is in the index table below.

## Structure per entry (exhaustive / 事无巨细)

1. **Context**: why we did it, starting state, related prior entries
2. **Thinking and evaluation**: options table with Chosen / Rejected / Deferred and reasons
3. **Approach**: what changed (file paths), key design choices
4. **Problems and fixes**: every pitfall in the session, root cause, fix (file-level)
5. **Verification**: what we ran, exact numbers, what we did not verify
6. **Leftovers**: unfinished work, known gaps, next steps

One-line summaries are not done. Record facts and judgments at the time only; mark
speculation explicitly.

### Never put privacy or security material here

No API tokens, OAuth client secrets/private keys, passwords, personal emails, account/user
IDs, raw cookies, or private console fields. OK: public URLs, cookie **names**, config
paths, secret slot names. Never paste secret values.

## Index

| Date       | File                                                                                                 | PR / Issue                                                                                                                                                                                                         | One-liner                                                                                                                                        |
| ---------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| 2026-12-07 | [2026-12-07-fix-e2e-analytics-corp-header.md](./2026-12-07-fix-e2e-analytics-corp-header.md)         | —                                                                                                                                                                                                                  | Add `Cross-Origin-Resource-Policy: cross-origin` to the L0 GA4 Playwright route stub to fix Firefox/WebKit COEP failures                         |
| 2026-12-06 | [2026-12-06-vendor-trim-and-bundle-perf.md](./2026-12-06-vendor-trim-and-bundle-perf.md)             | [#328](https://github.com/ranuts/document/pull/328)                                                                                                                                                                | Trim 47 MB unused Visio/IE vendor assets, lazy-load Anthropic SDK (-149 kB), slim SW precache (-275 KB), and cache PDF/font engine binaries      |
| 2026-12-06 | [2026-12-06-deps-upgrade-batch1.md](./2026-12-06-deps-upgrade-batch1.md)                             | [#329](https://github.com/ranuts/document/pull/329)                                                                                                                                                                | Upgrade low-risk toolchain & runtime deps (Vite 8.4, Vitest 5.1, Playwright 1.65, oxlint 1.96, Prettier 3.10) and align workspace TypeScript 7.0 |
| 2026-12-04 | [2026-12-04-editor-frame-pre-vendor-bootstrap.md](./2026-12-04-editor-frame-pre-vendor-bootstrap.md) | [#323](https://github.com/ranuts/document/pull/323)                                                                                                                                                                | Install window-level iframe guards synchronously in `<head>` before any OnlyOffice vendor script executes                                        |
| 2026-12-04 | [2026-12-04-ranuts-0.5.7-dedup-and-hardening.md](./2026-12-04-ranuts-0.5.7-dedup-and-hardening.md)   | [#318](https://github.com/ranuts/document/pull/318), [#320](https://github.com/ranuts/document/pull/320), [#321](https://github.com/ranuts/document/pull/321), [#322](https://github.com/ranuts/document/pull/322) | Upgrade `ranuts@0.5.7` (-605 LOC dedup), Wave 4 hardening, `rIC` receiver fix, and `-82` AT_TARGET re-seat                                       |
| 2026-12-04 | [2026-12-04-ci-analytics-and-smoke-hardening.md](./2026-12-04-ci-analytics-and-smoke-hardening.md)   | [#316](https://github.com/ranuts/document/pull/316), [#319](https://github.com/ranuts/document/pull/319)                                                                                                           | Remove daily prod-smoke schedule, isolate E2E from GA4/Cloudflare analytics, fix beacon SRI & Semantic PR                                        |
| 2026-12-04 | [2026-12-04-web-mcp-all-formats-and-selection.md](./2026-12-04-web-mcp-all-formats-and-selection.md) | [#315](https://github.com/ranuts/document/pull/315)                                                                                                                                                                | Expand WebMCP to spreadsheets, presentations, PDFs, and active selection with explicit precondition validation                                   |
| 2026-11-30 | [2026-11-30-pdf-export-perf.md](./2026-11-30-pdf-export-perf.md)                                     | [#317](https://github.com/ranuts/document/pull/317)                                                                                                                                                                | Speed up canvas PDF export, reuse warm x2t worker fonts, and fix `.pdfa` export                                                                  |
| 2026-11-30 | [2026-11-30-corpus-open-path-fixes.md](./2026-11-30-corpus-open-path-fixes.md)                       | [#313](https://github.com/ranuts/document/pull/313)                                                                                                                                                                | Repair Nightly POI corpus open failures (OLE case/FIB/PPT persistId, DOCX table depth, broken PNG chunks)                                        |
| 2026-10-17 | [2026-10-17-open-retry-reporting.md](./2026-10-17-open-retry-reporting.md)                           | `ac2dcade`                                                                                                                                                                                                         | Prevent duplicate `-82` error reporting during recoverable open retries                                                                          |
| 2026-10-16 | [2026-10-16-site-token-consistency.md](./2026-10-16-site-token-consistency.md)                       | —                                                                                                                                                                                                                  | Align site design tokens across landing and app surfaces                                                                                         |
| 2026-08-22 | [2026-08-22-font-licensing.md](./2026-08-22-font-licensing.md)                                       | —                                                                                                                                                                                                                  | Audit font catalog licensing and sprite coverage                                                                                                 |
| 2026-08-20 | [2026-08-20-issue-144-memory-and-delivery.md](./2026-08-20-issue-144-memory-and-delivery.md)         | #144                                                                                                                                                                                                               | Stream x2t WASM instantiation, cut open-path memory peak, and harden delivery                                                                    |
| 2026-08-16 | [2026-08-16-roadmap-sprint.md](./2026-08-16-roadmap-sprint.md)                                       | —                                                                                                                                                                                                                  | Roadmap sprint summary                                                                                                                           |
| 2026-08-15 | [2026-08-15-v9-regression-campaign.md](./2026-08-15-v9-regression-campaign.md)                       | —                                                                                                                                                                                                                  | v9 regression campaign and vendor contract coverage                                                                                              |
| 2026-06-23 | [2026-06-23-agent-collab.md](./2026-06-23-agent-collab.md)                                           | —                                                                                                                                                                                                                  | Agent collaboration and initial plugin architecture                                                                                              |
