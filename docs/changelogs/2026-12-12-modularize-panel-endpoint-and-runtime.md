# Extract `panel-endpoint.ts` and `panel-runtime.ts` from `lib/agent-plugin/ui/panel.ts`

## Context

Following the extraction of `panel-chrome.ts` ([#359](./2026-12-12-modularize-agent-panel-chrome.md)) and `panel-status.ts` / `panel-review.ts` ([#363](./2026-12-12-modularize-panel-status-and-review.md)), `lib/agent-plugin/ui/panel.ts` remained 2,917 lines (~122 KB), still inlining both the endpoint form/connection lifecycle (`syncEndpointForm`, `disconnectEndpoint`, `connectEndpoint`, and 6 form change listeners) and the local/endpoint controller factory and model preloader (`buildController`, `loadModel`).

Extracting these two cohesive responsibilities into dedicated modules continues breaking down `panel.ts` into testable, single-responsibility units without altering runtime behavior.

## Thinking and evaluation

| Option                                                                                                                                          | Status   | Reason                                                                                                                                                             |
| ----------------------------------------------------------------------------------------------------------------------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Extract `panel-endpoint.ts` (endpoint form + connection lifecycle) and `panel-runtime.ts` (`buildPanelController` + `loadPanelModel`) in one PR | Chosen   | Both subsystems have clean dependency boundaries with `panel.ts` state, remove ~160 net lines from `panel.ts`, and keep the diff reviewable and atomic             |
| Extract `submit()` (~900 lines) in the same PR                                                                                                  | Deferred | `submit()` has deep coupling to queue entries, streaming display, proposal/review state, and artifact capture; isolating it in its own follow-up PR keeps risk low |
| Introduce a shared mutable store class for all `panel.ts` state                                                                                 | Rejected | Passing narrow getter/setter state bridges (`PanelControllerState`, `PanelEndpointDeps`, `LoadPanelModelDeps`) avoids rewriting unrelated closures in `panel.ts`   |

## Approach

- Created `lib/agent-plugin/ui/panel-endpoint.ts` exporting `createPanelEndpointLifecycle(deps)`: owns `syncEndpointForm`, `disconnectEndpoint`, `connectEndpoint`, endpoint form change listeners (`endpointConnect`, `endpointBaseUrl`, `endpointModel`, `endpointKey`, `localWritingConsent`, `writePreference`, `endpointKind`), and initial form sync.
- Created `lib/agent-plugin/ui/panel-runtime.ts` exporting `buildPanelController(deps)` and `loadPanelModel(deps)`: owns `AgentChatController` creation/caching across endpoint, `WllamaProvider`, and `LocalInferenceProvider` (`webllm` + `wllama` fallback), as well as model preloading, focus management, remembered model source persistence, and error classification (`ModelSourceError`, `QuotaExceededError`, `runtimeCleanupFailed`).
- Updated `lib/agent-plugin/ui/panel.ts` to delegate to `createPanelEndpointLifecycle`, `buildPanelController`, and `loadPanelModel`, and removed 8 now-unused imports (`prepareAssistantOffline`, `DEFAULT_CPU_MODEL_URL`, `DEFAULT_LOOPBACK_ENDPOINT`, `createEndpointProvider`, `createDocumentControllerBindings`, `rememberModelSource`, `rememberedModelSources`, `modelSourceIdentity`), reducing `panel.ts` from 2,917 lines to ~2,757 lines (-160 lines).

## Problems and fixes

- No regressions or type errors encountered during extraction. Mutable controller/provider references (`controller`, `controllerKind`, `webllmProvider`, `localProviderKey`, `localProviderModel`, `loadingBackend`) are bridged via an explicit property-accessor object (`PanelControllerState`) so `buildPanelController` reads and writes the exact closure state without stale snapshots.

## Verification

- `./node_modules/.bin/tsc --noEmit`: **0 errors**.
- `./node_modules/.bin/oxlint lib/agent-plugin/ui/panel.ts lib/agent-plugin/ui/panel-endpoint.ts lib/agent-plugin/ui/panel-runtime.ts`: **0 warnings, 0 errors**.
- `./node_modules/.bin/vitest run test/unit/agent-panel*.test.ts`: **6 test files, 293 / 293 tests passed**.
- `./node_modules/.bin/vitest run test/unit/changelog-index.test.ts`: **2 / 2 tests passed**.
- Did not run full E2E locally (covered by CI).

## Leftovers

- `lib/agent-plugin/ui/panel.ts` still contains the ~890-line `submit()` request execution pipeline and conversation switching logic, which can be extracted in a follow-up PR (`panel-submit.ts`).
