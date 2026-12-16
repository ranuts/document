# Drop wllama CPU WASM fallback and standardize browser-local AI on WebLLM

## Context

`packages/agent-core` previously shipped two separate browser-local inference engines:

- **WebLLM (WebGPU)**: `@mlc-ai/web-llm`, 2 source files (`webllm.ts`, `webllm.worker.ts`, 22.4 KB), running 4B-class MLC models at interactive speed.
- **wllama (CPU WASM)**: `@wllama/wllama` + `@wllama/wllama-compat` + 19.5 MB of vendored WASM/JS binaries and custom patches (`packages/agent-core/vendor/wllama-count/`, `patches/@wllama__wllama@4.0.0.patch`, 4 adapter TS files, and 10 dedicated unit tests), falling back to a 0.6B GGUF model on CPU when WebGPU was absent.

Maintaining the CPU WASM stack accounted for 98.8% of `packages/agent-core`'s on-disk footprint while delivering slow, experimental 0.6B output on devices without WebGPU — where connecting a local Ollama service or a cloud API endpoint is a far better experience.

## Thinking and evaluation

| Option                                                          | Decision | Reason                                                                                                                                                                                  |
| --------------------------------------------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Keep both WebLLM and wllama                                     | Rejected | 19.5 MB vendored WASM + custom `wllama-count` patches + dual cache/runtime complexity for a 0.6B CPU fallback that never passed multilingual quality acceptance.                        |
| Keep wllama only, drop WebLLM                                   | Rejected | CPU WASM cannot match WebGPU speed or 4B model quality.                                                                                                                                 |
| Standardize browser-local AI on WebLLM (WebGPU) and drop wllama | Chosen   | Cuts `packages/agent-core` by 19.5 MB (-98.8%), removes `@wllama/*` dependencies and patches, and gives non-WebGPU devices a clear error guiding them to Ollama or cloud API endpoints. |

## Approach

- Removed vendored binaries, patches, and source files:
  - Deleted `packages/agent-core/vendor/wllama-count/` (-19.5 MB), `patches/@wllama__wllama@4.0.0.patch`, `packages/agent-core/src/llm/wllama*.ts`, `packages/agent-core/src/wllama-assets.d.ts`, and 10 `test/unit/wllama-*.test.ts` files.
  - Removed `@wllama/wllama` and `@wllama/wllama-compat` from `packages/agent-core/package.json`, `pnpm-workspace.yaml`, `pnpm-lock.yaml`, `.oxlintrc.json`, `.prettierignore`, and `NOTICE`.
- Simplified `packages/agent-core/src/llm/`:
  - `local.ts`: `LocalInferenceProvider` now requires WebGPU (`webllm`) and rejects cleanly with a guidance error when WebGPU is unavailable.
  - `factory.ts`, `index.ts`, `model-cache.ts`, `runtime-assets.ts`, `task-model.ts`, `writing-route.ts`: narrowed backend/capability unions to remove `'wllama'`/`'cpu'`/`'cpu-compat'` and deleted GGUF cache helpers.
- Simplified offline asset partitioning & UI:
  - `bin/offline-assets.mjs` and `lib/assistant-offline.ts`: narrowed capabilities to `['webgpu', 'pdf']`.
  - `lib/agent-plugin/ui/` (`panel.ts`, `panel-runtime.ts`, `panel-status.ts`, `model-configuration-form.ts`, `model-cache-settings.ts`): removed `wllama` provider option, GGUF cache listing/deletion, and CPU fallback branches while keeping existing styles and themes intact.
- Updated affected unit tests (`local-provider`, `local-runtime-assets`, `local-generation-settings`, `agent-model-cache`, `agent-task-model`, `assistant-offline`, `offline-assets-build`, `agent-panel`, `agent-panel-loading*`, and `agent-panel-loading-harness`).

## Problems and fixes

- **Unused imports/destructured vars after branch removal**: `oxlint` caught 3 unused identifiers (`LocalInferenceProvider` in `panel.ts`, `ggufUrl` and `currentProvider` in `model-cache-settings.ts`); removed cleanly to restore 0 warnings / 0 errors.
- **Test harness typing**: `test/unit/helpers/agent-panel-loading-harness.ts` still typed `activeBackend` and `onBackend` with `'wllama'` and re-exported `WllamaProvider`; narrowed to `'webllm'` and updated the 4 remaining CPU-fallback assertions.

## Verification

- `pnpm run lint:ts` (`oxlint` + `@ranuts/*` workspace build + `tsc --noEmit`): 0 warnings, 0 errors.
- Scoped Vitest suites (`agent-model-cache`, `agent-task-model`, `assistant-offline`, `local-generation-settings`, `local-provider`, `local-runtime-assets`, `offline-assets-build`, `agent-panel`, `agent-panel-loading*`, `sw-update`, `changelog-index`): all passing.
- Not verified locally: full Playwright E2E suite (will run on GitHub Actions CI for the PR).

## Leftovers

- Clean up now-unused GGUF form DOM elements and i18n keys (`agentProviderWllama`, `agentWllamaHint`) in a follow-up UI tidy pass if desired, keeping visual styles unchanged.
- Update any E2E specs (`test/e2e/assistant-offline-assets.spec.ts` etc.) if CI flags references to the removed `cpu` offline capability.
