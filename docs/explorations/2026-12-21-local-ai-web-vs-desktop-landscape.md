# Local AI Landscape: Web (WebLLM) vs. Desktop (`llama.cpp`) Deep Evaluation

- **Date**: 2026-12-21
- **Status**: Exploration & Architecture Decision Record
- **Related**:
  - Process log: [`docs/changelogs/2026-12-21-webllm-context-and-upstream-plan.md`](../changelogs/2026-12-21-webllm-context-and-upstream-plan.md)
  - Upstream PR backlog & roadmap: [`docs/plans/2026-12-21-webllm-optimization-and-upstream-prs.md`](../plans/2026-12-21-webllm-optimization-and-upstream-prs.md)
  - PRs: `ranuts/document#371`, `mlc-ai/web-llm#931`, `mlc-ai/web-llm#932`

---

## 1. Background & Decision Questions

After dropping the `wllama` CPU WASM fallback in `ranuts/document#371` and standardizing browser-local AI on `@mlc-ai/web-llm` (WebGPU), we evaluated [`IPADS-SAI/Mobiinfer-Android`](https://github.com/IPADS-SAI/Mobiinfer-Android) — an Android on-device engine running 35B-A3B MoE models at 60–76 tok/s on 16 GB smartphones — to answer five concrete engineering questions:

1. **Why is `Mobiinfer-Android` so fast on 16 GB hardware, and which of its techniques can transfer to Web and Desktop?**
2. **What are the real physical limits of browser-local AI (`WebLLM`), and where is the highest engineering ROI?**
3. **Should we fork or locally patch `@mlc-ai/web-llm`, or contribute upstream?**
4. **What is the current 2026-12 state of the art for 16 GB–24 GB desktop local LLMs (engines, quantizations, and models including `Qwen4-35B-A3B`)?**
5. **Should we create a new standalone repository for a unified Web + Desktop local AI solution, or validate locally first?**

### Executive Summary

- **Browser (`ranuts/document`)**: Stay on **WebGPU (`@mlc-ai/web-llm`)** for zero-install 1.7B–4B models. Focus on software-layer optimizations that work within the 1–4 GB browser memory ceiling: KV-safe long `<think>` stripping, WebGPU buffer preflight, XGrammar structured output, idle GPU unload, and a curated 2-tier model list.
- **No mobile NPU / flash-streaming port**: Browser sandboxes have no access to Qualcomm Hexagon NPU SDKs or `O_DIRECT` flash streaming, and `Mobiinfer-Android` carries a non-commercial license addendum incompatible with `ranuts/document`'s AGPL-3.0 license.
- **Upstream-first for `@mlc-ai/web-llm` (no local `pnpm patch` / no fork)**: GitHub API audit shows 42% external PR merge rate on `mlc-ai/web-llm` (90% on `mlc-ai/mlc-llm`), Apache-2.0 licensing, and 2–4 week releases. SDK fixes go directly upstream (`#931`, `#932` already submitted).
- **Desktop (16 GB–24 GB)**: **`llama.cpp` (`llama-server`)** is the de-facto cross-platform standard (MIT, single native binary, Metal/CUDA/Vulkan/ROCm/CPU), with Apple `MLX` / `oMLX` as a macOS-only speed option. Mature tools (`Ollama`, `LM Studio`, `llama-swap`, `ik_llama.cpp`, `KTransformers`, `llmfit`) already solve engine execution, MoE offloading, and idle eviction. Do **not** build a new engine or general model manager.
- **Model sizing reality check (2026-12 Hugging Face measurements)**: `Qwen4-35B-A3B` is the top open MoE model (38.9M downloads), but even 1-bit `UD-IQ1_S` is **19.81 GB** (`UD-Q2_K_XL` is **25.78 GB**), exceeding the ~18 GB Metal wired-memory safe ceiling on a 24 GB Apple M3 Mac. For 16 GB–24 GB desktops, **`LoyalAI/loyal-6gb` (6.16 GB rotated-ternary 27B QAT, Apache-2.0)**, **`MiniCPM5-15B-A2.5B` (8.49 GB Q4_K_M)**, **`gemma-4-26B-A4B-it` (15.78 GB UD-Q4_K_M)**, and **`Qwen3.5-9B` (5.56 GB UD-Q4_K_XL)** are the measured sweet spots.
- **New repository decision**: **Defer until local validation succeeds.** Benchmark `llama-server` locally on Apple M3 (24 GB) with `ranuts/document` first; only consider extracting a thin Web-companion tray launcher if zero-config CORS + document-bound KV snapshots prove high user value.

---

## 2. Deep Dive: `IPADS-SAI/Mobiinfer-Android`

### 2.1 Measured Performance Profile (Reported Upstream)

| Model             | Quant & Config                                       | Hardware                               |  Prefill (tok/s) |                       Decode (tok/s) | Notes                                                |
| ----------------- | ---------------------------------------------------- | -------------------------------------- | ---------------: | -----------------------------------: | ---------------------------------------------------- |
| `Qwen4-35B-A3B`   | Q2_K (`Fast-LES-Q4_0` + `DFlash2` Q4_0, `W=192`)     | Snapdragon 8 Elite Gen 6 (Hexagon v85) |        **767.8** |                             **61.2** | `pp4096`, `O_DIRECT=1`                               |
| `Qwen4-35B-A3B`   | Q2_K (`Fast-LES-Q4_0` + `DFlash2` Q4_0, `W=192`)     | Snapdragon 8 Elite Gen 5 (Hexagon v81) |        **509.3** |                             **76.7** | Interactive speculative decoding                     |
| `Qwen4-35B-A3B`   | Q4_0 + `DFlash2` Q4_0 (`W=96`)                       | Snapdragon 8 Elite Gen 5 (NPU)         |                — |                             **38.6** | Higher precision tier                                |
| `Qwen4-35B-A3B`   | Q2_K (16 GB phone split-screen with Genshin Impact)  | Snapdragon 8 Elite Gen 5 (NPU)         |                — |                             **45.4** | 0% game frame drops (elastic cache + DMA throttling) |
| `Qwen3.5-35B-A3B` | Standard Q2_K GGUF (12.3 GiB, plain `mmap` fallback) | 16 GB phone (CPU)                      |          **3.9** |                        **0.68–1.51** | Shows why naive disk `mmap` is unusable              |
| `Qwen3-VL-4B`     | Q4_K_M (Hexagon NPU / Vulkan GPU / ARM CPU)          | Snapdragon 8 Elite Gen 5               | 355.3 / — / 42.9 | **22.57** / **19.4–22.4** / **8.41** | NPU vs GPU vs CPU reference                          |

### 2.2 The Five Engineering Levers Behind That Performance

1. **Sparse MoE topology (35B total / 3B active)**: A dense 32B model must stream all 32B weights per token (memory-bandwidth bound). A 35B-A3B MoE activates only ~3B parameters per token — roughly 1/10th the compute and bandwidth while retaining 30B-class knowledge capacity.
2. **Flash expert streaming + Lookahead Expert Scheduling (LES)**:
   - Shared layers (Embedding, Attention, Router) and hot experts stay in RAM; cold routed experts remain on UFS 4.0 flash.
   - Instead of reactive paging (which drops to ~1 tok/s on `mmap`), LES predicts layer $L+1$ experts while layer $L$ executes and prefetches them asynchronously via `O_DIRECT` + DMA, overlapping flash I/O with NPU compute.
   - Weights are repacked into HTP tiled layouts with contiguous expert ordering and per-layer mixed precision to turn scattered random reads into sequential bursts.
3. **Block-parallel speculative decoding (`DFlash2` / `DSpark`)**: A tiny 0.23–0.43 GB draft model proposes multiple tokens in parallel; the 35B target verifies them in one forward pass, amortizing weight reads across multiple output tokens (2×–3× decode speedup).
4. **Dedicated NPU + OS-level memory governance**:
   - Uses Qualcomm Hexagon NPU for low-bit (Q2/Q3/Q4) matrix multiplication.
   - Per-layer slab expert pools release **1.85–5.60 GiB in ~10 ms** under Android memory pressure (preventing OOM kills) with bit-identical output, while adaptive DMA throttling prevents UI frame drops.
5. **Workload-aware context & KV persistence**:
   - Multi-turn `<think>` stripping with **100% prefix KV cache reuse** (performed inside the native engine via KV slot management).
   - **2.5 GiB disk KV snapshots** yield **3.5×–10.5×** faster resume on long documents.
   - Research paper also introduces phase-indexed vocabulary specialization and schema-guided speculative decoding for structured agent outputs.

### 2.3 License Incompatibility

`Mobiinfer-Android` is licensed under Apache-2.0 **plus a commercial-use restriction addendum** (requiring a separate written commercial agreement via `fengerhu1@sjtu.edu.cn`). Because this restricts commercial use, it is not an OSI-approved open-source license and is **incompatible with `ranuts/document`'s AGPL-3.0 license**. Its techniques can be studied conceptually, but no code or binaries may be bundled into `ranuts/document`.

---

## 3. Transfer Matrix: What Works on Web vs. Desktop

| Technique                                                  | Browser WebLLM (`ranuts/document`)                        | Desktop Local (`llama.cpp` / `MLX`)                                                  | Implementation Notes                                                                                                   |
| ---------------------------------------------------------- | --------------------------------------------------------- | ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| **Sparse MoE (15B–35B / 2.5B–4B active)**                  | ❌ Blocked by 1–4 GB browser VRAM/buffer ceiling          | ✅ **High impact** on 16–32 GB desktops                                              | Desktop uses `MiniCPM5-15B-A2.5B` (16 GB) or `gemma-4-26B-A4B` (24 GB).                                                |
| **Flash streaming + NPU (`O_DIRECT` + Hexagon)**           | ❌ Impossible in browser sandbox                          | ⚠️ Rarely needed on 24–64 GB RAM; `-ot` / `--moe-stream-cache` exists for tight VRAM | Desktop NVMe Gen4 (5–7 GB/s) still lags VRAM/RAM bandwidth by 10×–50× on cold misses.                                  |
| **Speculative decoding (Draft / MTP)**                     | 🟡 Wait for WebLLM engine-level support                   | ✅ **Built into `llama-server`** (`--model-draft`)                                   | Trade-off: draft weights + draft KV consume VRAM; in long-context agent loops, only pays off when prefix caching hits. |
| **Disk KV snapshots**                                      | 🟡 Approximate via OPFS outline/section caching           | ✅ **Built into `llama-server`** (`slot save/restore`)                               | Maps naturally to document-hash keyed snapshots for 100-page DOCX/PDF files.                                           |
| **Elastic memory unload & UI smoothness**                  | ✅ **Directly applicable** (Worker + idle `unload()`)     | ✅ **Built into** Ollama / LM Studio / `llama-swap`                                  | High UX impact: prevents 3.5 GB (Web) or 10+ GB (Desktop) from staying pinned when idle.                               |
| **Context engineering (`<think>` strip, prefix, grammar)** | ✅ **Highest immediate ROI** (partially landed in `#371`) | ✅ **Universal** (local + cloud APIs)                                                | Must respect KV prefix rules when editing history outside the engine (see Section 4.1).                                |

---

## 4. Browser WebLLM (`ranuts/document`) Engineering Plan & Subtle Traps

### 4.1 The KV-Cache Prefix Trap in External `<think>` Stripping

A critical difference surfaced during implementation of `packages/agent-core/src/llm/webllm.ts`:

- **Inside a native engine (`MobiInfer`)**: The engine can excise `<think>` KV slots internally while keeping surrounding prefix caches intact.
- **Outside the SDK (`WebLLMProvider.buildMessages`)**: We only control the request text. WebLLM reuses KV cache strictly via **exact longest-common-prefix token matching**.
  - If turn $N$ produced `<think>\n\n</think>\n<1000-token answer>` and turn $N+1$ strips the 4-token empty `<think>` marker, prefix matching breaks at the first token of turn $N$'s assistant message — **forcing WebLLM to re-prefill the entire 1000-token answer and regressing TTFT**.
  - **Implemented solution (`webllm.ts`)**:
    - In multi-turn `chat`, strip historical `<think>...</think>` blocks **only when the thought body is `>= 120` chars** (`MIN_HISTORY_THINK_STRIP_CHARS = 120`), leaving tiny/empty markers untouched to preserve KV prefix reuse while still reclaiming prompt budget on long reasoning traces (e.g., restored cloud-reasoning conversations).
    - In `generateJSON`, strip unconditionally because `generateJSON` already switches to a distinct JSON-only system prompt, so KV cache rebuilds regardless.

### 4.2 Implemented & Planned Web Optimizations

- **Landed in `ranuts/document#371`**:
  1. Dropped `wllama` CPU WASM fallback (-19.5 MB vendored WASM, `@wllama/*` deps/patches); standardized on WebLLM (WebGPU).
  2. KV-safe long historical `<think>` stripping in `packages/agent-core/src/llm/webllm.ts`.
  3. Pre-flight WebGPU buffer guard (`MIN_WEBGPU_BUFFER_BYTES = 128 MiB`) in `checkWebGPUSupport` for `maxBufferSize` and `maxStorageBufferBindingSize`, failing fast before multi-GB downloads.
  4. Unified `Qwen3` prefix matching (`startsWith('Qwen3')`) so `Qwen3.5` / `Qwen3.6` / `Qwen3.8` consistently receive `/no_think` and configured sampling temperature.
- **Next Web milestones**:
  1. **Idle GPU unload**: Unload the WebLLM worker after a configurable idle timeout when the assistant panel is closed or hidden, freeing ~3.5 GB GPU VRAM without discarding conversation history.
  2. **Two-tier curated model list**: Benchmark `@mlc-ai/web-llm@0.2.89` built-in candidates via `bin/evaluate-local-writing.mjs` and `bin/run-model-capabilities.mjs` before changing `WEBLLM_MODELS`:
     - Primary 4B tier: `Qwen3.5-4B-q4f16_1-MLC` (3.87 GB, JSON schema termination fixed in `0.2.87` `#876`) vs baseline `Qwen3-4B-q4f16_1-MLC` (3.43 GB).
     - Lightweight 2B tier: `MiniCPM5-2B-q4f16_1-MLC` (1.59 GB — less than half of `Qwen3-4B`, lighter than retired `Qwen3-1.7B` at 2.04 GB).
     - Multilingual reference: `gemma-4-E2B-it-q4f16_1-MLC` (3.39 GB).
  3. **Document-scoped context**: Keep feeding document outline + active selection/section rather than full-document dumps to stay fast on 4K–8K local windows.
  4. **Local server discovery UX**: One-click detection and CORS copy-paste helpers for `Ollama` (`11434`), `LM Studio` (`1234`), and `llama-server` (`8080`).

---

## 5. Desktop Local AI Landscape (2026-12)

### 5.1 Engine & Tooling Comparison

| Project                          | Role                                | Platforms                                                    | License            | Strengths                                                                                                                                              | Limitations                                                                                                     |
| -------------------------------- | ----------------------------------- | ------------------------------------------------------------ | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------- |
| **`llama.cpp` (`llama-server`)** | Core inference engine + HTTP server | macOS (Metal), Windows/Linux (CUDA, Vulkan, ROCm, SYCL, CPU) | MIT                | Single native binary, zero Python, Day-0 GGUF support, Flash Attn, KV quant, Draft decoding, Slot save/restore, Grammar. **Best cross-platform base.** | Raw CLI flags; no GUI, no auto-tiering, no document awareness.                                                  |
| **Apple `MLX` / `oMLX`**         | Apple Silicon native engine         | macOS (M1–M4) only                                           | MIT                | 10%–25% faster than `llama.cpp` Metal on Apple unified memory; `oMLX` tunes 16–24 GB KV/prefill footprints.                                            | macOS-only; cannot serve Windows/Linux users.                                                                   |
| **`ik_llama.cpp`**               | High-perf `llama.cpp` fork          | Windows / Linux / macOS                                      | MIT                | Ultra-low-bit custom quants (`IQ4_K`, etc.) and AVX2/AVX-512 CPU MoE tuning.                                                                           | Divergent fork; heavier maintenance for mainstream distribution.                                                |
| **`KTransformers`**              | Heterogeneous CPU/GPU MoE runtime   | Linux / Windows (NVIDIA + high RAM)                          | Apache-2.0         | Runs giant 100B–671B MoEs on 24 GB VRAM + large system RAM.                                                                                            | Heavy Python/CUDA stack; aimed at enthusiasts/servers, not consumer laptops.                                    |
| **`vLLM` / `SGLang`**            | High-concurrency serving            | Linux + NVIDIA/AMD GPUs                                      | Apache-2.0         | Best multi-user throughput (PagedAttention, continuous batching).                                                                                      | Too heavy for single-user desktop sidecars.                                                                     |
| **Ollama**                       | Desktop daemon + model manager      | macOS / Windows / Linux                                      | MIT                | Easy install, built-in idle unload (`keep_alive`, default 5m), OpenAI API.                                                                             | Requires manual `OLLAMA_ORIGINS` env var for web app CORS; hides advanced `llama.cpp` flags (slot save, draft). |
| **LM Studio**                    | Desktop GUI + local server          | macOS / Windows / Linux                                      | Proprietary (free) | Polished GUI, hardware VRAM estimator, JIT load + Idle TTL + Auto-Evict.                                                                               | Closed-source; requires manual server toggle & CORS setup.                                                      |
| **`llama-swap`**                 | Lightweight Go reverse proxy        | Cross-platform                                               | MIT                | On-demand hot-swapping and idle lifecycle management directly over `llama-server`.                                                                     | Config-file driven; aimed at power users.                                                                       |
| **`llmfit`**                     | Hardware-aware model recommender    | Cross-platform                                               | OSS                | Matches machine RAM/VRAM to viable quantizations.                                                                                                      | Discovery tool only, not a runtime.                                                                             |

### 5.2 Why Upstream `llama.cpp` Does Not Bundle Everything

`llama.cpp` plays the role of **FFmpeg / SQLite** — it already provides ~80% of the low-level optimization primitives (`-fa`, `-ctk q8_0`, `-ctv q8_0`, `--model-draft`, `--slot-save-path`, `-ot`, `--n-cpu-moe`), but intentionally stays out of three layers:

1. **Proprietary mobile NPU SDKs & device-specific flash layouts** (fragmented, closed-source, incompatible with MIT portability).
2. **Host-aware lifecycle orchestration** (knowing when an editor sidebar closes, when foreground UI needs frame priority, or which DOCX/PDF maps to which KV slot file).
3. **Opinionated product defaults** (auto-selecting a safe quantization + draft pair for a 16 GB laptop and whitelisting CORS for a specific web origin).

### 5.3 Measured Hugging Face GGUF Footprints (2026-12-21)

Target hardware constraints:

- **16 GB laptop**: ~8–11 GB safe budget for model + KV cache (leaving 5–8 GB for OS + browser).
- **24 GB Apple M3 Mac**: macOS Metal default wired-memory ceiling is ~75% (**~18 GB**); OS + browser consume ~6–8 GB.

| HF Repository                               | Downloads (30d) | Quant                                                |                        Measured Size | Target Tier & Fit                                                                                                                                                                                                                                                                                                 |
| ------------------------------------------- | --------------: | ---------------------------------------------------- | -----------------------------------: | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `unsloth/Qwen4-35B-A3B-GGUF`                |           38.9M | `UD-Q4_K_M` / `UD-Q3_K_XL` / `UD-Q2_K_XL`            |             32.77 / 28.76 / 25.78 GB | **32–48 GB RAM** sweet spot (35B/3B MoE, 1M ctx, MTP + optional `mmproj` 0.84 GB).                                                                                                                                                                                                                                |
| `unsloth/Qwen4-35B-A3B-GGUF`                |           38.9M | `UD-IQ2_XS` / `UD-IQ2_XXS` / `UD-IQ1_M` / `UD-IQ1_S` | 22.79 / 21.79 / 20.81 / **19.81 GB** | Even 1-bit exceeds the ~18 GB Metal ceiling on 24 GB Macs and forces swap; unusable on 16 GB without flash streaming.                                                                                                                                                                                             |
| `unsloth/gemma-4-26B-A4B-it-GGUF`           |           5.75M | `UD-Q4_K_M` / `UD-Q3_K_XL` / `UD-Q2_K_XL`            |      **15.78** / **12.02** / 9.82 GB | **Best 24 GB desktop MoE** (26B/4B active): fits cleanly under 18 GB Metal limit with zero swap; strong writing & multilingual quality.                                                                                                                                                                           |
| `LoyalAI/loyal-6gb` _(base: `Qwen3.8-27B`)_ |            265k | Rotated ternary (`TQ1_0`, QAT)                       |                          **6.16 GB** | **Breakthrough 8–16 GB desktop pick** (27B dense compressed 8.7×, Apache-2.0, 262K ctx): IFEval **91.8**, BFCL v4 **75.0**, τ³-bench **84.2** (beats full 16-bit base on tool/agent benchmarks). Requires patched `llama.cpp` (`runtime/llama-cpp-explicit-post.patch`); not runnable in stock Ollama/WebLLM yet. |
| `openbmb/MiniCPM5-15B-A2.5B-GGUF`           |            345k | `Q4_K_M` / `Q8_0`                                    |              **8.49** / **14.87 GB** | **Best 16 GB desktop MoE** (15B/2.5B active): strong Chinese + English document quality, fast decode, ample system headroom.                                                                                                                                                                                      |
| `unsloth/Qwen3.5-9B-GGUF`                   |           3.74M | `UD-Q4_K_XL` / `UD-Q6_K_XL`                          |               **5.56** / **8.16 GB** | **Fastest 16 GB dense workhorse**: reliable structured JSON / tool calling and bilingual editing.                                                                                                                                                                                                                 |

### 5.4 Reference Desktop `llama-server` Recipe (For Local Validation)

```bash
# Example for Apple M3 24 GB (or 16 GB with MiniCPM5-15B-A2.5B-Q4_K_M.gguf):
llama-server \
  -m ~/models/MiniCPM5-15B-A2.5B-Q4_K_M.gguf \
  -ngl 99 \
  --flash-attn on \
  -ctk q8_0 -ctv q8_0 \
  -c 32768 \
  --slot-save-path ~/models/kv-slots \
  --host 127.0.0.1 --port 8080
```

_Note on speculative decoding (`--model-draft`): benchmark both with and without a draft model on long-context multi-turn editing. Community findings show draft models add VRAM overhead and can hurt end-to-end latency on prefill-heavy agent turns unless prefix caching hits reliably._

### 5.5 Deep Note on `LoyalAI/loyal-6gb` (Ternary QAT for 8–16 GB Laptops)

[`LoyalAI/loyal-6gb`](https://huggingface.co/LoyalAI/loyal-6gb) (Apache-2.0, built on `Qwen/Qwen3.8-27B`) represents a distinct third path alongside MoE and standard 4-bit dense quants: **ternary quantization-aware training (`-1 / 0 / +1`) in a rotated basis**, shrinking a 53.8 GB 16-bit 27B model down to **6.16 GB** while retaining 262K context, thinking, and native tool calling.

- **Strengths for document agents**: Reported benchmarks directly target assistant reliability — IFEval **91.8** (vs 91.3 base), IFBench **75.9** (vs 71.0), BFCL v3 **76.2** (vs 71.2), BFCL v4 **75.0** (vs 70.8), τ³-bench **84.2** (vs 72.8).
- **Current engineering trade-offs**:
  - Requires building `llama.cpp` at `runtime/llama-cpp-base-commit.txt` with `runtime/llama-cpp-explicit-post.patch` (not yet supported out-of-the-box by stock Ollama, LM Studio, or browser WebLLM).
  - First checkpoint (still under active training); recommends `presence_penalty: 1.5` for tool calling (lower toward `0` if exact identifiers/code are altered) and capping `--ctx-size` (e.g., `32768` + `-ctk q8_0 -ctv q8_0`) on 16 GB laptops to stay within ~8–9 GB total RAM.
- **Strategic implication**: Because non-technical users cannot easily compile a patched `llama.cpp` + configure sampling/CORS, shipping a pre-configured patched `llama-server` + `loyal-6gb` inside a future thin desktop sidecar would offer genuine differentiation over generic Ollama/LM Studio setups.

---

## 6. Frontier Compression, Attention, Speculative Decoding & Edge Runtimes (2026)

Beyond standard 4-bit GGUF and `llama.cpp` defaults, five frontier areas directly shape low-memory (8–24 GB) local AI performance:

### 6.1 Ultra-Low-Bit & Rotated Ternary Quantization

| Technique / Runtime          | Mechanism                                                                                                                            | Practical Impact & Trade-offs                                                                                                                                                           |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`bitnet.cpp`** (Microsoft) | Native 1.58-bit ternary weights (`-1, 0, +1`), 4 weights/byte, Ternary Lookup Table (`TL`) & `I2_S` kernels on AVX2/AVX-512/NEON     | **2×–6× CPU speedup** over FP16 with sharp energy reduction; requires natively trained 1.58-bit checkpoints (e.g., `BitNet b1.58-2B-4T`).                                               |
| **`SpinQuant` / `QuIP#`**    | Orthogonal matrix rotations (e.g., Hadamard / random orthogonal transforms) before quantization to smooth weight/activation outliers | Enables near-lossless 2-bit / ternary compression of pre-trained models; forms the mathematical basis for rotated-ternary checkpoints such as `LoyalAI/loyal-6gb` and `Bonsai 2.5 27B`. |

### 6.2 Extreme KV-Cache Compression for Long Documents

Long-document editing (32K–128K tokens) often makes KV cache larger than the model weights:

| Method                                           | Mechanism                                                                                                                                                                               | Compression & Quality                                                                                                                         | Suitability for `ranuts/document`                                                                                                      |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| **TurboQuant** _(Google DeepMind, ICLR 2026)_    | Fast Walsh-Hadamard random rotation + data-oblivious asymmetric vector quantization on the fly; community `llama.cpp` kernels (`TURBO2_0`, `TURBO3_0`, `TURBO4_0`) on CUDA, Metal, ROCm | **3.8×–6.4×** KV compression (`turbo3` ~4.3–4.9×) with `< 1.2%` perplexity delta and ~7–8% decode overhead; enables 64K–100K context on 24 GB | **High** — retains all tokens (no silent detail loss), ideal for long DOCX/PDF editing once merged/stabilized in mainline `llama.cpp`. |
| **OCP-FP8 / `Q8_0` KV** _(mainline `llama.cpp`)_ | Standard 8-bit KV cache quantization                                                                                                                                                    | **2×** KV compression, virtually zero quality loss                                                                                            | **Production default today** (`-ctk q8_0 -ctv q8_0`).                                                                                  |
| **KIVI**                                         | Asymmetric 2-bit per-channel Key + per-token Value quantization with unquantized residual window                                                                                        | ~4×–8× KV compression                                                                                                                         | Mostly Python/vLLM ecosystem; concepts inform GGML low-bit KV formats.                                                                 |
| **SnapKV / H2O**                                 | Evicts low-attention historical tokens based on observation windows                                                                                                                     | Large memory savings on long CoT traces                                                                                                       | **Caution for document editing** — permanent token eviction risks dropping minor factual details needed for exact edits.               |

### 6.3 Architecture-Level Memory Reduction: Hybrid SSM / Linear Attention

- **Gated DeltaNet & Hybrid Layer Stacks** (e.g., `Qwen3-Next`, `Qwen3.5`, `Kimi Linear`, `LFM2.5` / `LFM3`): Interleave ~3 linear-attention / state-space layers (fixed-size recurrent state, $O(1)$ memory per layer regardless of sequence length) with 1 full-attention layer for exact in-context retrieval.
- **Impact**: Cuts long-document KV memory to **~1/4** of a pure Transformer at comparable perplexity, with state-quantization techniques (e.g., PACE) shrinking multi-sequence footprints further.

### 6.4 Next-Generation Speculative Decoding

| Method                                            | Extra VRAM            |               Typical Speedup | Notes for Document Editing                                                                                                                    |
| ------------------------------------------------- | --------------------- | ----------------------------: | --------------------------------------------------------------------------------------------------------------------------------------------- |
| **N-gram speculation** _(built into `llama.cpp`)_ | **Zero**              | 1.2×–1.8× on repetitive edits | Reuses phrases/structure from the source document; **zero-cost win** for polishing, reformatting, and code edits.                             |
| **DFlash** _(merged into mainline `llama.cpp`)_   | Tiny (~0.2–0.4 GB)    |                     1.5×–2.5× | Block-diffusion drafter (same family used by `Mobiinfer-Android`), now available directly in mainline `llama.cpp`.                            |
| **MTP (Multi-Token Prediction)**                  | Minimal (native head) |                     1.5×–2.5× | Built natively into architectures like `DeepSeek-V3` and `Qwen4` (~85–90% 2nd-token acceptance); no separate standalone draft model required. |
| **EAGLE-3** (`draft-eagle3`)                      | Small draft net       |                   **2.5×–3×** | Reads target low/mid/high hidden states to build dynamic draft trees; mature in vLLM/SGLang, actively progressing in `llama.cpp` (`#15902`).  |

### 6.5 Other Production Edge Inference Frameworks (Non-`llama.cpp`)

| Framework             | Maintainer & License                               | Strengths & Fit                                                                                                                                                                                                                            |
| --------------------- | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **`MNN-LLM`**         | Alibaba (**Apache-2.0**, clean commercial license) | Battle-tested in Taobao/DingTalk; supports ARM CPU, Mobile GPU, and Qualcomm Hexagon DSP with **DRAM-Flash hybrid storage** and combined INT4/INT8 quantization. Stronger license posture than `Mobiinfer-Android` for mobile native apps. |
| **`ExecuTorch` 1.0+** | Meta (BSD)                                         | PyTorch-native edge runtime with graph-based quantization, edge FlashAttention, quantized KV caches, and delegates for Qualcomm QNN NPU and Apple CoreML.                                                                                  |
| **`PowerInfer-2`**    | SJTU IPADS (same lab as `Mobiinfer`)               | Fine-grained neuron-cluster scheduling across mobile NPU+CPU exploiting power-law activation sparsity + segmented flash caching.                                                                                                           |

### 6.6 Top Three Actionable Frontier Levers for `ranuts/document` Desktop Mode

1. **Prefer Hybrid SSM (`Qwen3.5`) or Rotated-Ternary QAT (`LoyalAI/loyal-6gb`) models**: Attacks both weight size and long-document KV growth simultaneously.
2. **Use `OCP-FP8`/`Q8_0` KV cache today, track `TurboQuant` (`turbo3`)**: Unlocks 64K–100K document contexts on 16–24 GB laptops without token eviction.
3. **Enable zero-VRAM N-gram speculation + DFlash/MTP**: Document rewriting heavily reuses source tokens, giving high acceptance rates with minimal overhead.

---

## 7. `@mlc-ai/web-llm` Upstream Audit & Contribution Strategy

GitHub API audit conducted on 2026-12-21:

| Repository                      | Stars | License    | External Merged PRs (Recent Sample) | Release Cadence                                     |
| ------------------------------- | ----: | ---------- | ----------------------------------- | --------------------------------------------------- |
| `mlc-ai/web-llm`                | 19.5k | Apache-2.0 | **16 / 38 (42%)**                   | Every 2–4 weeks (`v0.2.85` → `v0.2.89` in 3 months) |
| `mlc-ai/mlc-llm`                | 23.5k | Apache-2.0 | **35 / 39 (90%)**                   | Continuous                                          |
| `ONLYOFFICE/sdkjs` _(contrast)_ |     — | AGPL-3.0   | **0 / 300 (0%)**                    | Slow; required thin fork (`ranuts/sdkjs`)           |

- **Merge turnaround on `mlc-ai/web-llm`**: 3–8 days for focused bug fixes (`#881`, `#882`, `#883`, `#911`), 2–4 weeks for model records and perf PRs (`#895`, `#896`, `#898`, `#904`, `#905`).
- **Strategy**: Never maintain local `pnpm` patches or a fork. Contribute clean, well-tested PRs directly upstream:
  - **Already fixed upstream** (verified on `main`): Non-streaming `interruptSignal` reset (`src/engine.ts:1047, 1245`).
  - **Submitted**: [`mlc-ai/web-llm#931`](https://github.com/mlc-ai/web-llm/pull/931) — reject pending RPC promises on worker `error`, `messageerror`, and synchronous `postMessage` failures.
  - **Submitted**: [`mlc-ai/web-llm#932`](https://github.com/mlc-ai/web-llm/pull/932) — forward `reloadController.signal` and check `response.ok` for `localhost` and relative same-origin WASM fetches.
  - **Requires upstream issue first**: Preserving structured `Error` objects across Worker RPC (existing upstream tests at `tests/web_worker_handler.test.ts:729` assert rejecting a string, making a direct change a breaking API change).

---

## 8. Decision Framework: Should We Create a New Standalone Repository?

- **Do NOT create a new repository for**:
  - Training/quantizing models (fast-moving commodity; use Unsloth / OpenBMB / Qwen / MLC community builds).
  - Re-implementing an inference engine, MoE offloader, or generic desktop model manager (`llama.cpp`, `llama-swap`, `Ollama`, `LM Studio`, `oMLX` already cover this).
- **Go / No-Go gate for a future thin Web-companion repository** (e.g., a minimal tray launcher wrapping `llama-server` with zero-config CORS, hardware-based preset selection, document-keyed KV snapshots, and idle unload):
  1. **Validate locally first** on Apple M3 (24 GB) with `ranuts/document` connected to `llama-server`.
  2. Measure concrete numbers: TTFT (cold vs KV-restored), Decode tok/s (with vs without draft model), peak RSS/VRAM, and idle unload behavior.
  3. Proceed to a standalone repository **only if** (a) local benchmarks show a compelling UX leap over browser 4B WebLLM, and (b) non-technical users actually hit CORS/setup friction with Ollama / LM Studio that a thin zero-config launcher uniquely solves.
