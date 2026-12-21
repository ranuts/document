# Local AI Landscape: Web (WebLLM) vs. Desktop (`llama.cpp`) Evaluation

Date: 2026-12-21  
Context: Follow-up architecture evaluation triggered by reviewing [`IPADS-SAI/Mobiinfer-Android`](https://github.com/IPADS-SAI/Mobiinfer-Android), auditing `mlc-ai/web-llm` upstream openness, and benchmarking current 2026-12 Hugging Face GGUF model footprints for 16 GB and 24 GB desktop machines.

---

## 1. Executive Summary

- **Browser-local AI (`ranuts/document`)** should stay standardized on **WebGPU (`@mlc-ai/web-llm`)** for zero-install 1.7B–4B models, focusing on software/context optimizations (KV-safe long `<think>` stripping, WebGPU buffer preflight, XGrammar structured output, idle VRAM unload, and curated 2-tier presets).
- **Do not port mobile NPU / flash-streaming architectures (such as `Mobiinfer-Android`) into the browser**: browser sandboxes cannot access vendor NPU SDKs or `O_DIRECT` flash streaming, and `Mobiinfer-Android` carries a non-commercial license addendum incompatible with AGPL-3.0.
- **Do not fork or locally patch `@mlc-ai/web-llm`**: upstream is Apache-2.0 and actively merges external PRs (42% external merge rate, 2–4 week releases). SDK bugs go upstream directly (two PRs already opened: `mlc-ai/web-llm#931` and `#932`).
- **Desktop local AI (16 GB–24 GB RAM)** already has mature open-source foundations (`llama.cpp` / `llama-server`, `Ollama`, `LM Studio`, `llama-swap`, `ik_llama.cpp`, `KTransformers`, `oMLX`, `llmfit`). Do **not** build a new inference engine or general desktop manager; instead, connect `ranuts/document` to local OpenAI-compatible servers, validate a local `llama.cpp` prototype on Apple M3 (24 GB) first, and only consider a thin web-companion tray launcher later if CORS / setup friction proves to be a real bottleneck for non-technical users.

---

## 2. Deconstructing `IPADS-SAI/Mobiinfer-Android`

`Mobiinfer-Android` (SJTU IPADS-SAI) demonstrates running 35B-A3B MoE models (e.g., `Qwen4-35B-A3B` Q2_K, ~25 GB weights) on 12–16 GB Snapdragon 8 Elite / Gen 5 / Gen 6 Android phones at 500–767 tok/s prefill and 60–76 tok/s decode.

### Why it achieves this performance

1. **Sparse MoE architecture (35B total / 3B active)**: ~1/10th the per-token compute and memory bandwidth of a dense 32B model.
2. **Flash expert streaming + Lookahead Expert Scheduling (LES)**: Keeps shared layers and hot experts in RAM while asynchronously prefetching predicted next-layer experts from UFS 4.0 flash via `O_DIRECT` + DMA, overlapping I/O with NPU compute.
3. **Dedicated Qualcomm Hexagon NPU backend**: Runs low-bit (Q2/Q3/Q4) matrix ops on HTP tiled layouts instead of mobile CPU/GPU.
4. **Block-parallel speculative decoding (DFlash2 / DSpark)**: Pairs a ~0.2–0.4 GB draft model with the 35B target to amortize weight reads across multiple tokens.
5. **OS-level memory governance & workload-aware KV reuse**: Elastic slab expert pool (~10 ms release of multi-GB cache under Android memory pressure), adaptive DMA throttling for 0% UI frame drops, multi-turn `<think>` stripping with prefix KV reuse, and 2.5 GiB disk KV snapshots (3.5×–10.5× faster resume).

### What transfers vs. what does not

| Technique                                                     | Browser WebLLM (`ranuts/document`)                                                              | Desktop Local (`llama.cpp` / `MLX`)                                                                                      |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Sparse MoE (15B–35B / 2.5B–4B active)                         | Blocked by 1–4 GB WebGPU buffer/VRAM ceiling                                                    | **Directly usable** on 16–32 GB machines                                                                                 |
| Flash expert streaming (`O_DIRECT` + Hexagon NPU)             | **Not possible** in browser sandbox                                                             | Rarely needed on 24–64 GB RAM; `-ot` / `--moe-stream-cache` exists in `llama.cpp` / `ik_llama.cpp`                       |
| Speculative decoding (Draft / MTP)                            | Pending engine-level support in WebLLM                                                          | **Built into `llama-server`** (`--model-draft`); note VRAM overhead in long-context agent loops unless prefix cache hits |
| Disk KV snapshots                                             | Approximated via outline/section context caching                                                | **Built into `llama-server`** (`slot save/restore`)                                                                      |
| Elastic memory unload & UI frame protection                   | **Directly applicable** (dedicated Worker + idle `unload()`)                                    | **Built into** Ollama (`keep_alive`), LM Studio (Idle TTL), `llama-swap`                                                 |
| Context engineering (`<think>` strip, stable prefix, grammar) | **Directly applicable** (highest immediate ROI; note KV-safe 120-char threshold outside engine) | **Directly applicable** across local and cloud endpoints                                                                 |

### License constraint

`Mobiinfer-Android` uses Apache-2.0 **plus a commercial-use restriction addendum** requiring a separate written commercial agreement. This addendum is incompatible with `ranuts/document`'s **AGPL-3.0** license and prevents bundling any code or binaries from that repository.

---

## 3. Desktop Local AI Ecosystem Audit (2026-12)

Before building any new desktop tooling, we surveyed existing open-source and commercial-free solutions:

| Capability                           | Existing Mature Projects                                                                                                                        | Takeaway                                                                                                  |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Cross-platform inference engine      | **`llama.cpp` (`llama-server`)** (MIT; Metal / CUDA / Vulkan / ROCm / CPU; OpenAI API, Flash Attn, KV quant, Draft, Slot save/restore, Grammar) | De-facto standard for cross-platform desktop distribution (single native binary, zero Python dependency). |
| Apple Silicon maximum throughput     | **Apple `MLX` (`mlx-lm`)**, **`oMLX`** (16–24 GB unified memory tuning)                                                                         | Often 10%–25% faster than `llama.cpp` Metal on M-series Macs, but macOS-only.                             |
| Server / multi-user high concurrency | **`vLLM`**, **`SGLang`**                                                                                                                        | Best for Linux + NVIDIA servers, too heavy (Python/CUDA stack) for consumer desktop sidecars.             |
| Large MoE CPU/GPU/NVMe offloading    | **`llama.cpp`** (`-ot`, `--n-cpu-moe`, `--moe-stream-cache`), **`ik_llama.cpp`**, **`KTransformers`**                                           | Already heavily optimized upstream; no reason to re-implement.                                            |
| Idle unload & hot-swapping           | **Ollama** (`keep_alive`), **LM Studio** (JIT + Idle TTL + Auto-Evict), **`llama-swap`** (lightweight Go proxy for `llama-server`)              | Solved problem; reuse rather than rebuild.                                                                |
| Hardware-aware model selection       | **`llmfit`**, LM Studio hardware estimator                                                                                                      | Solved problem.                                                                                           |

### Where the real gap remains

The remaining friction is **the Web-to-local last mile**:

1. Non-technical web users struggle to configure CORS (`OLLAMA_ORIGINS`) or long `llama-server` CLI flags (`-fa`, `-ctk q8_0`, `-ctv q8_0`, `--slot-save-path`).
2. Generic daemons are document-unaware (they do not bind disk KV snapshots to a specific DOCX/PDF identity or coordinate idle unload with the editor sidebar lifecycle).

---

## 4. Measured Model Sizing on Hugging Face (2026-12)

We inspected real GGUF artifact sizes on Hugging Face API to match 16 GB (safe usable budget ~8–11 GB) and 24 GB Apple M3 (Metal default wired limit ~18 GB, OS + browser ~6–8 GB):

| Model (HF Repository)                        | Quantization                                           |                   Measured File Size | Fit & Assessment                                                                                                                                                      |
| -------------------------------------------- | ------------------------------------------------------ | -----------------------------------: | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `unsloth/Qwen4-35B-A3B-GGUF` (38.9M dl)      | `UD-Q4_K_M` / `UD-Q3_K_XL` / `UD-Q2_K_XL` / `UD-IQ1_S` | 32.77 / 28.76 / 25.78 / **19.81 GB** | Top open-weight MoE (35B/3B active, 1M ctx, MTP), **but even 1-bit exceeds the ~18 GB Metal budget on 24 GB Macs** and triggers swap. Sweet spot is **32–48 GB RAM**. |
| `unsloth/gemma-4-26B-A4B-it-GGUF` (5.75M dl) | `UD-Q4_K_M` / `UD-Q3_K_XL` / `UD-Q2_K_XL`              |      **15.78** / **12.02** / 9.82 GB | **Top 24 GB desktop MoE pick** (26B/4B active): fits cleanly under 18 GB Metal limit with zero swap; strong writing & multilingual quality.                           |
| `openbmb/MiniCPM5-15B-A2.5B-GGUF` (345k dl)  | `Q4_K_M` / `Q8_0`                                      |                  **8.49** / 14.87 GB | **Top 16 GB desktop MoE pick** (15B/2.5B active): strong Chinese/English document quality, fast decode, comfortable headroom on 16 GB machines.                       |
| `unsloth/Qwen3.5-9B-GGUF` (3.74M dl)         | `UD-Q4_K_XL` / `UD-Q6_K_XL`                            |                   **5.56** / 8.16 GB | **Fastest-to-adopt 16 GB dense workhorse**: strong structured JSON / tool calling and bilingual writing.                                                              |

### Browser WebLLM (`@mlc-ai/web-llm@0.2.89`) Built-in Candidates

Already bundled in `prebuiltAppConfig` with zero custom compilation:

- **Primary 4B candidate**: `Qwen3.5-4B-q4f16_1-MLC` (~3.87 GB VRAM, JSON schema termination fixed in `0.2.87` `#876`) vs current baseline `Qwen3-4B-q4f16_1-MLC` (~3.43 GB).
- **Lightweight 2B candidate**: `MiniCPM5-2B-q4f16_1-MLC` (~1.59 GB VRAM) — less than half the VRAM of `Qwen3-4B` and lighter than retired `Qwen3-1.7B` (2.04 GB).
- **Multilingual reference**: `gemma-4-E2B-it-q4f16_1-MLC` (~3.39 GB VRAM).

---

## 5. `@mlc-ai/web-llm` Upstream Health & Collaboration Strategy

GitHub API audit on 2026-12-21:

- `mlc-ai/web-llm`: 19.5k stars, Apache-2.0, **16/38 (42%)** recent merged PRs from external contributors, 5 releases in 3 months (`v0.2.85` → `v0.2.89`).
- `mlc-ai/mlc-llm`: 23.5k stars, Apache-2.0, **35/39 (90%)** recent merged PRs from external contributors.
- Merge cadence: **3–8 days** for focused bug fixes, **2–4 weeks** for features/models.

### Actions taken & policy

- **Policy**: Upstream-first, no local `pnpm` patches, tracked in [`docs/plans/2026-12-21-webllm-optimization-and-upstream-prs.md`](../plans/2026-12-21-webllm-optimization-and-upstream-prs.md).
- **Verified already fixed upstream**: Non-streaming `interruptSignal` reset (`src/engine.ts:1047, 1245`).
- **Submitted upstream PRs**:
  - [`mlc-ai/web-llm#931`](https://github.com/mlc-ai/web-llm/pull/931): Reject pending RPC promises on worker `error`, `messageerror`, and synchronous `postMessage` failures.
  - [`mlc-ai/web-llm#932`](https://github.com/mlc-ai/web-llm/pull/932): Pass `reloadController.signal` and check `response.ok` on `localhost` and relative same-origin WASM fetches.
- **Deferred for upstream issue discussion**: Structured Worker RPC errors (existing upstream tests assert string rejection, so changing it is a breaking change).

---

## 6. Recommended Next Steps

1. **Web (`ranuts/document`)**:
   - Land PR `#371` (drop `wllama`, KV-safe long `<think>` strip, 128 MiB WebGPU buffer guard, `Qwen3` prefix unification).
   - Add idle WebLLM GPU unload when the assistant panel is closed/hidden.
   - Benchmark `Qwen3.5-4B`, `MiniCPM5-2B`, and `gemma-4-E2B` with `bin/evaluate-local-writing.mjs` before updating `WEBLLM_MODELS` to a 2-tier preset.
   - Improve local server discovery / CORS guidance for Ollama (`11434`), LM Studio (`1234`), and `llama-server` (`8080`).
2. **Desktop (local validation before any new repo)**:
   - Validate `llama-server` on Apple M3 (24 GB) with `MiniCPM5-15B-A2.5B-Q4_K_M` (8.49 GB) and `gemma-4-26B-A4B-it-UD-Q4_K_M` (15.78 GB) using `--flash-attn`, `-ctk q8_0 -ctv q8_0`, and `slot-save-path`.
   - Only consider creating a dedicated thin tray-launcher repository if real user demand justifies packaging zero-config CORS + auto-tiering + document KV snapshots on top of `llama-server`.
