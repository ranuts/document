# OpenAI-compatible loopback support and WebLLM idle GPU memory unload

## Context

After merging PR `#371` (which standardized browser-local AI on WebLLM/WebGPU, added KV-safe `<think>` stripping, and documented the local AI Web-vs-desktop landscape in `docs/explorations/2026-12-21-local-ai-web-vs-desktop-landscape.md`), two practical gaps remained for everyday users of the AI document assistant:

1. **Non-Ollama local servers could not connect**: `LoopbackProvider` (`packages/agent-core/src/llm/loopback.ts`) and `listEndpointModels` (`packages/agent-core/src/llm/endpoint.ts`) only spoke Ollama's native `/api/tags` + `/api/chat` protocol, while `openai-compatible` endpoints intentionally require `https://`. Users running LM Studio (`http://localhost:1234`), `llama-server` (`http://localhost:8080`), `mlx_lm.server` / `oMLX` (`http://localhost:8000`), or `llama-swap` on localhost were blocked from connecting to `ranuts/document` as a private `'device'` endpoint.
2. **Idle WebLLM GPU memory stayed pinned indefinitely**: WebLLM holds ~2.5–3.5 GB of GPU memory after loading. Previously, GPU memory was only freed when the user manually clicked `Release memory` in settings or navigated away (`pagehide`), leaving VRAM occupied even after closing the assistant sidebar or switching away from the tab.

## Thinking and evaluation

| Option                                                                                   | Status       | Rationale                                                                                                                                                                                                                                                                                                                                                              |
| ---------------------------------------------------------------------------------------- | ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Auto-detect Ollama (`/api/tags`) vs OpenAI-compatible (`/v1/models`) inside `loopback`   | **Chosen**   | Preserves 100% of existing Ollama behavior and strict loopback security invariants (`localhost`/`127.0.0.1`/`[::1]`, `credentials: 'omit'`, `redirect: 'error'`, `'device'` privacy path) without adding UI dropdown bloat or 7-locale i18n churn. Only falls back on HTTP `404`/`405` (or non-Ollama payload), so 502/503/network failures still surface immediately. |
| Allow plain `http://localhost` inside `openai-compatible`                                | **Rejected** | Blurs the security/privacy boundary: `openai-compatible` is classified as `'remote'` (cloud) with API keys, whereas `loopback` is classified as `'device'` (local, no keys). Keeping all local servers under `loopback` preserves the data-destination contract.                                                                                                       |
| Add separate provider kinds for LM Studio, `llama-server`, `oMLX`, `llama-swap`          | **Deferred** | All four expose the standard OpenAI `/v1/models` + `/v1/chat/completions` contract; protocol auto-detection unlocks all of them immediately with zero extra configuration complexity.                                                                                                                                                                                  |
| Idle WebLLM GPU unload using timer + wall-clock `idleSince` timestamp (5-minute default) | **Chosen**   | Releases VRAM when the assistant sidebar is closed or the tab is hidden (`!open                                                                                                                                                                                                                                                                                        |     | document.hidden`) and no load/generation/cache task is busy. Combining `setTimeout`with a wall-clock`idleSince` check handles both normal foreground panel-close (exact 5 min) and browser background timer throttling / tab freezing (Chromium's Intensive Wake Up Throttling fires at ~5–6 min; OS-frozen tabs catch up immediately on resume if the panel is still closed, without unloading in the user's face if the panel is open). |
| Unload immediately on `visibilitychange` (`document.hidden`)                             | **Rejected** | Too aggressive: switching tabs briefly to copy a citation or check an email would wipe the loaded model and force a multi-second reload from IndexedDB every time.                                                                                                                                                                                                     |

## Approach

1. **OpenAI-compatible loopback protocol (`packages/agent-core/src/llm/loopback.ts`, `packages/agent-core/src/llm/endpoint.ts`)**:
   - Updated `validateLoopbackUrl` to accept and normalize a trailing `/v1` or `/v1/` path to `url.origin` (while continuing to reject arbitrary paths like `/api`, credentials, queries, fragments, and non-loopback hosts).
   - Updated `LoopbackProvider.check()` and `listEndpointModels` (`kind: 'loopback'`) to probe `/api/tags` first and fall back to `/v1/models` only on HTTP `404`/`405` or a non-Ollama JSON shape.
   - Added `LoopbackProvider.generateOpenAI()` reusing `fetchOpenAIStream` (SSE streaming) and `parseOpenAIResponse` (non-streaming + `response_format: { type: 'json_schema', ... }`), keeping `credentials: 'omit'`, `redirect: 'error'`, and tool-free enforcement identical to the Ollama path.
2. **WebLLM idle GPU unload (`lib/agent-plugin/ui/local-idle-unload.ts`, `lib/agent-plugin/ui/panel.ts`)**:
   - Added `createLocalIdleUnload` with `DEFAULT_LOCAL_IDLE_UNLOAD_MS = 5 * 60 * 1000`, `isActive` (`open && !document.hidden`), `isReady`, `isBusy` (`modelLoading || cacheBusy || runtimeCleanup || controller?.isRunning()`), wall-clock `idleSince` tracking, and `dispose()`.
   - Wired `localIdleUnload.sync()` into `setOpen`, `syncRuntimeStatus`, and `document.addEventListener('visibilitychange', ...)`, and cleaned up listener + timer on `pagehide`.
3. **Tests**:
   - Extended `test/unit/agent-loopback.test.ts` with `/v1` URL normalization, `/api/tags` → `/v1/models` 404 fallback, OpenAI JSON schema generation, SSE streaming, and `listEndpointModels` loopback fallback.
   - Added `test/unit/local-idle-unload.test.ts` covering idle timeout, reactivation cancellation, busy guard, wall-clock catch-up after tab freeze, and `dispose()`.

## Problems and fixes

- **Preserving 502/503 error semantics on loopback**: Existing tests in `test/unit/agent-loopback.test.ts` assert that a `502` or `503` response from `/api/tags` rejects immediately with `Local service request failed` without reading the error body or issuing a second request. Restricted the `/v1/models` fallback strictly to HTTP `404` / `405` (or a `200` response lacking a `models` array), which matches LM Studio, `llama-server`, `mlx_lm.server`, and `llama-swap` without masking upstream server errors.
- **Background tab timer throttling and tab freezing**: Browsers throttle `setTimeout` in hidden tabs (Chromium Intensive Wake Up Throttling caps wake-ups to once per minute after 5 minutes) and can freeze inactive tabs completely. Recording `idleSince = now()` on idle entry and checking `now() - idleSince >= idleMs` on both timer wake-ups and `sync()` ensures wall-clock catch-up when a frozen tab resumes with the panel closed, while canceling cleanly if the user returns to an open panel.

## Verification

- `pnpm exec vitest run test/unit/agent-loopback.test.ts test/unit/local-idle-unload.test.ts test/unit/endpoint-lifecycle.test.ts test/unit/agent-provider-streaming.test.ts test/unit/changelog-index.test.ts`: passed (all suites green).
- `pnpm run lint:ts` (`oxlint` + `@ranuts/*` workspace build + `tsc --noEmit`) and `pnpm run format:check`: verified before push.
- **Not verified locally**: Full Playwright E2E suite (no local Playwright Chromium binary installed; validated by GitHub Actions CI on the PR).

## Leftovers

- Optional UI quick-fill presets for common local server ports (`Ollama :11434`, `LM Studio :1234`, `llama-server :8080`, `oMLX :8000`) and a copyable CORS startup hint can be added in a follow-up PR if user feedback shows typing the localhost port is still a friction point.
- Monitor upstream `mlc-ai/web-llm` PRs `#931` and `#932` for release inclusion.
