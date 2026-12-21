# WebLLM multi-turn context cleanup, WebGPU buffer preflight, and upstream PR backlog

## Context

We evaluated `IPADS-SAI/Mobiinfer-Android` (which runs 35B-A3B MoE models on Qualcomm Hexagon NPU via `O_DIRECT` flash expert streaming, lookahead prefetching, DFlash2 speculative decoding, elastic expert caching, and disk KV snapshots) to determine whether `ranuts/document` should adopt a similar local inference path across web and desktop.

In parallel, we audited `mlc-ai/web-llm` upstream health via GitHub API: 16 of the last 38 merged PRs (42%) were external contributions, license is Apache-2.0 with no commercial restrictions, and releases ship roughly every 2–4 weeks (3–8 days for focused bug fixes, 2–4 weeks for features/model records).

## Thinking and evaluation

| Option                                                                                                                        | Decision | Reason                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ----------------------------------------------------------------------------------------------------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Port `Mobiinfer-Android` flash-offloading / NPU backend to browser                                                            | Rejected | Browser sandboxes lack Hexagon NPU SDK access, `O_DIRECT` flash IO, and multi-dozen-GB memory budgets; `Mobiinfer-Android` also carries a non-commercial license addendum incompatible with AGPL-3.0.                                                                                                                                                                                                                           |
| Keep browser-local AI on WebGPU (`@mlc-ai/web-llm`) for 1.7B–4B models and route 30B+ local MoE to desktop native `llama.cpp` | Chosen   | Matches each platform's physical limits: zero-install web gets fast 2B–4B WebGPU + context/lifecycle optimizations, while desktop power users (e.g., Apple Silicon 24 GB+) can validate a local `llama.cpp` server (30B-A3B MoE + draft model + disk KV slots) via the existing OpenAI-compatible endpoint before deciding whether to extract a dedicated sidecar repo.                                                         |
| Maintain local `pnpm` patches or a fork of `@mlc-ai/web-llm`                                                                  | Rejected | Upstream is Apache-2.0 and actively merges external PRs. SDK fixes go directly upstream as focused PRs tracked in `docs/plans/2026-12-21-webllm-optimization-and-upstream-prs.md`.                                                                                                                                                                                                                                              |
| Strip only long historical `<think>...</think>` (>= 120 chars) in multi-turn chat, and all `<think>` in `generateJSON`        | Chosen   | `WebLLMProvider` edits request text outside the engine; stripping tiny/empty `<think></think>` markers in multi-turn chat would break WebLLM's longest-common-prefix KV-cache match and force re-prefilling long answers (hurting TTFT). Thresholding at 120 chars avoids KV thrashing while reclaiming prompt budget on long reasoning traces; `generateJSON` already uses a distinct system prompt so KV rebuilds regardless. |
| Pre-check WebGPU `maxBufferSize` / `maxStorageBufferBindingSize` (128 MiB) before download                                    | Chosen   | Prevents downloading multi-GB weights on constrained/virtualized adapters while staying backwards-compatible when `adapter.limits` is omitted.                                                                                                                                                                                                                                                                                  |

## Approach

- Updated `packages/agent-core/src/llm/webllm.ts`:
  - Reused `stripThinkingPrefix` in `WebLLMProvider.buildMessages` (stripping historical `<think>...</think>` bodies >= 120 chars so tiny/empty markers do not invalidate WebLLM's KV-cache prefix) and unconditionally in the `generateJSON` message path.
  - Added `MIN_WEBGPU_BUFFER_BYTES` (128 MiB) check in `checkWebGPUSupport` for `adapter.limits.maxBufferSize` and `adapter.limits.maxStorageBufferBindingSize`.
  - Unified `Qwen3` model prefix checks (`startsWith('Qwen3')`) so `Qwen3.5` / `Qwen3.6` / `Qwen3.8` models consistently receive `/no_think` and configured sampling temperature.
- Added unit tests in `test/unit/webllm-context-and-gpu.test.ts`.
- Added `docs/plans/2026-12-21-webllm-optimization-and-upstream-prs.md` documenting the no-patch upstream PR backlog, local WebLLM roadmap, and two-tier candidate model evaluation (`Qwen3.5-4B`, `MiniCPM5-2B`, `gemma-4-E2B`).
- Added `docs/explorations/2026-12-21-local-ai-web-vs-desktop-landscape.md` recording the full evaluation of `Mobiinfer-Android`, the 2026-12 desktop local AI ecosystem (`llama.cpp`, `ik_llama.cpp`, `KTransformers`, `oMLX`, `Ollama`, `LM Studio`, `llama-swap`, `llmfit`), measured Hugging Face GGUF footprints for 16 GB / 24 GB machines (including `LoyalAI/loyal-6gb` 6.16 GB ternary 27B QAT), frontier 2026 compression/attention/speculative techniques (`bitnet.cpp`, `SpinQuant`/`QuIP#`, `TurboQuant`, Hybrid Gated DeltaNet, `DFlash`/`MTP`/`EAGLE-3`/`N-gram`, `MNN-LLM`, `ExecuTorch`, `PowerInfer-2`), and the web-vs-desktop strategy.
- Submitted two focused upstream PRs directly to `mlc-ai/web-llm`:
  - `mlc-ai/web-llm#931` — reject pending RPC promises on worker `error`, `messageerror`, and synchronous `postMessage` failures.
  - `mlc-ai/web-llm#932` — forward `reloadController.signal` and check `response.ok` for `localhost` and relative same-origin WASM fetches.

## Problems and fixes

- **Short `<think>` markers invalidating KV-cache prefixes**: Initial draft stripped all historical `<think>` blocks unconditionally in `buildMessages`. Because WebLLM matches KV cache by exact token prefix outside the engine, stripping a short/empty `<think>\n\n</think>` would force re-prefilling long preceding answers and regress TTFT. Fixed by gating multi-turn chat stripping on `>= 120` chars while keeping full stripping in `generateJSON`.
- **Stale upstream assumption on `interruptSignal`**: Before opening an upstream PR for non-streaming `interruptGenerate()` resets, auditing `mlc-ai/web-llm@main` confirmed `src/engine.ts` already resets `this.interruptSignal = false` in both `chatCompletion` and `completion`; recorded as resolved upstream rather than filing a duplicate PR.
- **Residual `wllama` / `cpu` assertions in tests after dropping wllama**: Updated `test/unit/agent-model-preferences.test.ts`, `test/e2e/assistant-offline-assets.spec.ts`, `test/e2e/assistant-loading-locale.spec.ts`, and `test/e2e/agent-workspace-consistency.spec.ts` to exercise WebLLM / WebGPU capabilities instead of the removed `wllama` CPU fallback.
- **Missing required changelog section**: Added this `## Problems and fixes` section to satisfy `Changelog Guard` and `AGENTS.md` process-log standards.

## Verification

- `pnpm run format:check` — passed.
- `pnpm run lint:ts` — passed (0 warnings, 0 errors).
- `pnpm exec vitest run test/unit/webllm-context-and-gpu.test.ts test/unit/local-provider.test.ts test/unit/webllm-stop-resume.test.ts test/unit/agent-model-preferences.test.ts` — passed (31/31 tests).
- Upstream PRs `mlc-ai/web-llm#931` (31/31 suites, 609/609 tests) and `mlc-ai/web-llm#932` (32/32 suites, 607/607 tests) passed `npm run lint`, `npm test`, and `npm run build` locally.

## Leftovers

- Track `mlc-ai/web-llm#931` and `#932` through merge and adopt the next `@mlc-ai/web-llm` release (> `0.2.89`, including `#904` workspace warmup and `#905` incremental decoding).
- Implement idle GPU unload in `ranuts/document` when the assistant panel is closed or hidden.
- Benchmark `Qwen3.5-4B`, `MiniCPM5-2B`, and `gemma-4-E2B` via `bin/evaluate-local-writing.mjs` before expanding `WEBLLM_MODELS`.
- Prototype a local desktop `llama.cpp` server (30B-A3B MoE + draft model + disk KV slots) on Apple M3 24 GB to validate UX before deciding whether to extract a dedicated sidecar repository.
