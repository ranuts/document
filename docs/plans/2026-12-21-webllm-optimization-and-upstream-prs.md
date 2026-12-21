# WebLLM Optimization Plan and Upstream PR Backlog

## Policy

- **No local `pnpm patch` for `@mlc-ai/web-llm`**: Upstream (`mlc-ai/web-llm`, Apache-2.0) is actively maintained and accepts external PRs (~42% of recent merged PRs are external, with releases roughly every 2–4 weeks). Any SDK-level bug fix or capability improvement goes directly to upstream as a focused PR rather than maintaining a local patch or fork.
- **No mobile NPU / flash-offloading fork**: Browser sandboxes cannot access vendor NPU SDKs or `O_DIRECT` flash streaming. Browser-local AI stays focused on WebGPU (`@mlc-ai/web-llm`) for zero-install 1.7B–4B models, while 30B+ local MoE workloads belong on native local servers (Ollama / LM Studio / `llama.cpp`) connected over the existing custom OpenAI-compatible endpoint.

## Upstream PR Backlog (`mlc-ai/web-llm`)

Each item below corresponds to a real workaround currently carried in `packages/agent-core/src/llm/webllm.ts`:

- [ ] **Reset interrupt flag in non-streaming `chat.completions.create`**
  - **Current workaround**: `packages/agent-core/src/llm/webllm.ts` forces `stream: true` even for non-streaming chat/JSON callers because `interruptGenerate()` leaves the interrupt flag set on the non-streaming entry path.
  - **Upstream PR scope**: Reset the interrupt flag at the start of non-streaming `chatCompletion`, matching the streaming path, plus a unit test.
- [ ] **Preserve structured error metadata across Worker RPC**
  - **Current workaround**: `WebWorkerMLCEngineHandler` serializes errors via `toString()`, forcing `webllm.ts` to match a full English regex for `ContextWindowSizeExceededError`.
  - **Upstream PR scope**: Serialize `{ name, message }` (and reconstruct an `Error` with matching `name`) across the Worker RPC boundary so callers can branch on `error.name`.
- [ ] **Reject in-flight RPC promises when the worker terminates or errors**
  - **Current workaround**: `webllm.ts` wraps every SDK promise in `waitForSignals` because a crashed or terminated worker leaves pending RPC promises unsettled forever.
  - **Upstream PR scope**: Attach `error` / `messageerror` handlers (and a clean teardown hook) in `WebWorkerMLCEngine` to reject all pending RPC promises on worker death.
- [ ] **Adopt next `@mlc-ai/web-llm` release (> `0.2.89`) once published**
  - Upstream `main` already merged `#904` (warm up model workspace during loading) and `#905` (incremental text decoding). Upgrade once published to npm and benchmark TTFT / decode speed.

## Local `ranuts/document` Optimizations

- [x] **Drop wllama CPU WASM fallback** ([#371](https://github.com/ranuts/document/pull/371)) — standardize browser-local AI on WebLLM (WebGPU).
- [x] **Strip historical `<think>...</think>` blocks before WebLLM prefill** (`packages/agent-core/src/llm/webllm.ts`) — keep multi-turn prefixes compact and KV-cache friendly.
- [x] **Pre-flight WebGPU buffer limit check** (`checkWebGPUSupport`) — fail fast before multi-GB model downloads when `maxBufferSize` or `maxStorageBufferBindingSize` is below 128 MiB.
- [x] **Unify `Qwen3` prefix checks** (`packages/agent-core/src/llm/webllm.ts`) — match `Qwen3.5` / `Qwen3.6` / `Qwen3.8` consistently for `/no_think`, `enable_thinking: false`, and sampling temperature.
- [ ] **Evaluate two-tier model preset list (built into `@mlc-ai/web-llm@0.2.89`)**: Keep the UI curated to at most 2 tiers (one primary 4B model + one lightweight 2B model) after benchmarking with `bin/evaluate-local-writing.mjs` and `bin/run-model-capabilities.mjs`:
  - Primary 4B candidate: `Qwen3.5-4B-q4f16_1-MLC` (~3.87 GB VRAM) vs current `Qwen3-4B-q4f16_1-MLC` (~3.43 GB VRAM)
  - Lightweight 2B candidate: `MiniCPM5-2B-q4f16_1-MLC` (~1.59 GB VRAM) for low-VRAM / integrated GPUs
  - Multilingual reference candidate: `gemma-4-E2B-it-q4f16_1-MLC` (~3.39 GB VRAM)
- [ ] **Idle GPU unload**: Unload the WebLLM worker after a configurable idle period when the assistant panel is closed or hidden, freeing multi-GB GPU VRAM without losing conversation state.
- [ ] **Local server discovery UX**: One-click detection/preset guidance for local Ollama (`11434`), LM Studio (`1234`), and `llama.cpp` server (`8080`) endpoints so desktop power users can connect 30B-A3B MoE models seamlessly.
- [ ] **Download resilience & mirror UX**: Evaluate multi-mirror fallback and OPFS/Cache management UX without diverging from upstream `@mlc-ai/web-llm`.
