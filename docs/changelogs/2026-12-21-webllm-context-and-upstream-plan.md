# WebLLM multi-turn context cleanup, WebGPU buffer preflight, and upstream PR backlog

## Context

Following an evaluation of mobile NPU inference (`MobiInfer-Android`) and an audit of `mlc-ai/web-llm` upstream openness (42% external PR merge rate, Apache-2.0, 2–4 week release cadence), we decided not to maintain local `pnpm` patches or a fork of `@mlc-ai/web-llm`. Instead, SDK-level fixes go upstream via focused PRs, while `packages/agent-core` applies hardware-independent context and preflight improvements directly.

## Thinking and evaluation

| Option                                                                           | Decision | Reason                                                                                                                                                                                 |
| -------------------------------------------------------------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Maintain local `pnpm` patches or fork `@mlc-ai/web-llm`                          | Rejected | Upstream is Apache-2.0 and actively merges external PRs (3–8 days for focused fixes, 2–4 weeks for features). Local patches add upgrade friction.                                      |
| Track SDK workarounds in a dedicated upstream PR backlog doc                     | Chosen   | Captures the exact workarounds in `webllm.ts` (`interruptGenerate` non-streaming flag, Worker RPC error serialization, unsettled promises on worker death) as actionable upstream PRs. |
| Strip historical `<think>...</think>` in `WebLLMProvider` request building       | Chosen   | `stripThinkingPrefix` was only applied on output parsing, allowing historical reasoning blocks to be re-prefilled on subsequent turns.                                                 |
| Pre-check WebGPU `maxBufferSize` / `maxStorageBufferBindingSize` before download | Chosen   | Prevents downloading multi-GB weights on adapters whose buffer limits cannot load the model, while staying backwards-compatible when `limits` is absent.                               |

## Approach

- Updated `packages/agent-core/src/llm/webllm.ts`:
  - Reused `stripThinkingPrefix` in `WebLLMProvider.buildMessages` (only stripping historical `<think>...</think>` bodies >= 120 chars so tiny/empty markers do not invalidate WebLLM's KV-cache prefix for long answers) and unconditionally in the `generateJSON` message path (whose distinct system prompt already rebuilds KV cache).
  - Added `MIN_WEBGPU_BUFFER_BYTES` (128 MiB) check in `checkWebGPUSupport` for `adapter.limits.maxBufferSize` and `adapter.limits.maxStorageBufferBindingSize`.
  - Unified `Qwen3` model prefix checks (`startsWith('Qwen3')`) so `Qwen3.5` / `Qwen3.6` / `Qwen3.8` models consistently receive `/no_think` and configured sampling temperature.
- Added unit tests in `test/unit/webllm-context-and-gpu.test.ts`.
- Added `docs/plans/2026-12-21-webllm-optimization-and-upstream-prs.md` documenting the no-patch upstream PR backlog, local WebLLM roadmap, and two-tier candidate model evaluation (`Qwen3.5-4B`, `MiniCPM5-2B`, `gemma-4-E2B`).

## Verification

- `pnpm run format:check` — passed.
- `pnpm run lint:ts` — passed (0 warnings, 0 errors).
- `pnpm exec vitest run test/unit/webllm-context-and-gpu.test.ts test/unit/local-provider.test.ts test/unit/webllm-stop-resume.test.ts` — passed.

## Leftovers

- Execute the upstream PR backlog in `docs/plans/2026-12-21-webllm-optimization-and-upstream-prs.md` against `mlc-ai/web-llm`.
- Follow up with idle GPU unload and local Ollama / `llama.cpp` server discovery UX once PR `#371` lands on `main`.
