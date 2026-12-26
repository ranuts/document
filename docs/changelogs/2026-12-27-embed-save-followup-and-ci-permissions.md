# `embedSave` Follow-up, Fork PR Checks and Read-only Workflow Tokens

## Context

[#378](https://github.com/ranuts/document/pull/378) added `?embedSave=1` with unit tests and English documentation. Reviewing it left three gaps: the Chinese page did not mention it, no E2E covered it, and merging a PR from a fork needed manual work (approve the workflows, mirror the head commit so that Cloudflare Pages would build it). The repository's default `GITHUB_TOKEN` was also writable, and three workflows relied on that default. Related entry: [2026-12-26-embed-save-requested.md](./2026-12-26-embed-save-requested.md).

## Thinking and evaluation

| Option                                                                           | Status   | Reason                                                                                                                                                                 |
| -------------------------------------------------------------------------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Drop `Cloudflare Pages` from the required checks                                 | Chosen   | It never reports on fork commits, so every fork PR was blocked. `E2E (Cloudflare Pages semantics)` stays required. A failure in Cloudflare itself may show after merge |
| Require workflow approval only for first-time contributors who are new to GitHub | Chosen   | `pull_request` runs from forks get a read-only token and no secrets, on GitHub-hosted runners                                                                          |
| Switch CI to `pull_request_target`                                               | Rejected | Runs with repository permissions; executing fork code there can leak secrets                                                                                           |
| Declare permissions per workflow, then make the default token read-only          | Chosen   | `release.yml` creates releases and would fail under a read-only default without its own `contents: write`                                                              |
| Call `asc_Save` from the E2E                                                     | Rejected | The unit test already does; the E2E has to prove that the real controls still reach it                                                                                 |

## Approach

- `docs/embed-api.zh.md`, `docs/embed-api.md`: document `embedSave` in Chinese, and what the host takes on in both.
- `test/e2e/embed-save-requested.spec.ts` (new): in docx, xlsx and pptx, Ctrl+S, the title-bar icon and File > Save each send one `document:save-requested` and download nothing, and `document:save` returns the file without asking again. A fourth case checks that Save still downloads without `embedSave`.
- `.github/workflows/nightly-corpus.yml`, `prod-smoke.yml`: `contents: read`. `release.yml`: `contents: write` on its job.
- `AGENTS.md`: the new message, parameter, module and spec, the four required checks, the fork PR flow and the workflow permission rule.
- Repository settings (not in the diff): the two chosen check and approval changes above were applied on 2026-12-27. The default token becomes read-only after this PR is merged, so that `release.yml` never runs without its permission.

## Problems and fixes

- **The E2E hung on the Save icon**: `#id-toolbar-btn-save` is in the DOM but hidden in this layout. The icon users see is in the title bar, `#slot-btn-dt-save button`.
- **No download was seen even without `embedSave`**: Chrome used `showSaveFilePicker`, which emits no download event. The spec removes it, as other specs do. Without the fourth case, the "downloads nothing" assertion would have passed for the wrong reason.

## Verification

- `embed-save-requested.spec.ts` against `vite preview` in local Chrome: 4 passed.
- Unit tests that read the workflows, `AGENTS.md` or the changelog index, and Prettier on the changed files: passed.
- Not run: `release.yml`, `nightly-corpus.yml` and `prod-smoke.yml` with the new permissions. They are manual, and `release.yml` publishes a release.

## Leftovers

- If the host ignored `document:save-requested`, Save did nothing visible, and the editor could not learn that an upload failed. Solved in the same PR: [2026-12-27-embed-save-fallback-and-status.md](./2026-12-27-embed-save-fallback-and-status.md).
- `ci-shard-timings.json` has no measurement for the new spec, so sharding uses the median.
