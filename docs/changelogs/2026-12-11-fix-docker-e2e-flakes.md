# 2026-12-11: Fix two Docker CI E2E flakes (`open-retry` `spell.wasm` teardown abort & `agent-document-references` offline timeout)

## Context

During CI runs for PR #354 and PR #355, two unrelated Docker E2E flakes surfaced:

1. `test/e2e/open-retry.spec.ts:28` (`E2E (Docker image) shard 3` on PR #355): failed in L0 teardown with `uncaught page errors ["abort(RuntimeError: abort(NetworkError: Failed to execute 'send' on 'XMLHttpRequest': Failed to load '.../sdkjs/common/spell/spell/spell.wasm'.))"]`.
2. `test/e2e/agent-document-references.spec.ts:101` (`E2E (Docker image) shard 1` on PR #354): hit `Test timeout of 90000ms exceeded` waiting for `window.__ooFrames.readyEditor()` after `context.setOffline(true); page.reload();`.

## Thinking and evaluation

| Option                                                                                                                                             | Status   | Reason                                                                                                                                                                                                                                                                                                                    |
| -------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Allow the exact mid-teardown `spell.wasm` XHR abort in `open-retry.spec.ts` via `l0.allowFrameError`                                               | Chosen   | The test intentionally tears down the first editor iframe mid-boot to trigger an open retry; if OnlyOffice's background `spell.wasm` synchronous XHR is in-flight during teardown, Emscripten throws `NetworkError`. Allowing only that exact `spell.wasm` URL pattern preserves full L0 sensitivity for all real errors. |
| Ignore all `NetworkError` or `spell.wasm` errors globally in `test/e2e/lib/l0.ts`                                                                  | Rejected | Too broad; a genuine missing `spell.wasm` in normal editor boots should still fail L0.                                                                                                                                                                                                                                    |
| Raise `agent-document-references.spec.ts` timeout to `180_000` and wait for `navigator.serviceWorker.controller` before `context.setOffline(true)` | Chosen   | Two full OnlyOffice editor boots (online + offline reload) plus 6 file parses can exceed 90s under 3-worker Docker CI contention, and going offline before SW claims the page causes reload to stall on uncached assets.                                                                                                  |

## Approach

- **`test/e2e/open-retry.spec.ts`**: Added `l0.allowFrameError(/Failed to load '.*\/sdkjs\/common\/spell\/spell\/spell\.wasm'/)` inside `'a boot-state failure is retried even after a newer download fails'`.
- **`test/e2e/agent-document-references.spec.ts`**: Increased `test.setTimeout` from `90_000` to `180_000` and polled `Boolean(navigator.serviceWorker?.controller)` before `context.setOffline(true)`.

## Problems and fixes

- Both root causes were diagnosed directly from GitHub Actions failed job logs (`150048862241` and `150019194086`) without guessing.

## Verification

- Verified syntax and formatting on the two edited E2E spec files and changelog docs.
- Full Playwright E2E, Cloudflare Pages semantics, and Docker image E2E suites delegated to GitHub Actions CI.

## Leftovers

- Monitor Docker E2E shards across subsequent PRs to confirm both flakes no longer recur.
