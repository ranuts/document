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
- [ ] **Idle GPU unload**: Unload the WebLLM worker after a configurable idle period when the assistant panel is closed or hidden, freeing multi-GB GPU VRAM without losing conversation state.
- [ ] **Local server discovery UX**: One-click detection/preset guidance for local Ollama (`11434`), LM Studio (`1234`), and `llama.cpp` server (`8080`) endpoints so desktop power users can connect 30B-A3B MoE models seamlessly.
- [ ] **Download resilience & mirror UX**: Evaluate multi-mirror fallback and OPFS/Cache management UX without diverging from upstream `@mlc-ai/web-llm`.
