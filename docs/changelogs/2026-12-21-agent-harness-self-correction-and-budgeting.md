# Agent harness reliability: read refitting, bounded self-correction, and loopback JSON resilience

## Context

Following PR `#371` (WebLLM optimization) and PR `#374` (OpenAI-compatible loopback servers + idle GPU unload), an independent code audit of `packages/agent-core/src/` and `lib/agent-plugin/` identified five concrete multi-step reliability gaps that disproportionately affect smaller local models (4B–12B WebLLM / loopback):

1. Four read tools (`get_range`, `get_ranges`, `get_pdf_text`, `get_selection`) lacked `fitResult` policies, causing multi-step runs to crash with `agentContextTooLong` after a normal read.
2. `concludesTurn` terminated the loop on _every_ tool error, and `createSchemaTaskProvider` threw on markdown-fenced JSON or argument validation errors, leaving zero room for bounded self-correction — while `runAgent` lacked a consecutive-error circuit breaker.
3. Schema-mode multi-step tasks did not deduct static header and tool-schema byte overhead from `maxContextBytes`, risking 4K context overflows on WebLLM.
4. `LoopbackProvider.generateJSON` sent `strict: true` root `oneOf`/`anyOf` schemas with no fallback when a local OpenAI-compatible server returned HTTP 400/422, and omitted `think: false` / `temperature: 0` on Ollama structured calls.
5. `parseOpenAIResponse` silently coerced malformed tool-call JSON into `{}` instead of surfacing a parse error, allowing optional-argument tools to run with wrong defaults.

## Thinking and evaluation

| Option                                                                                                               | Status       | Rationale                                                                                                                                                                                                                                      |
| -------------------------------------------------------------------------------------------------------------------- | ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Add `fitResult` to all 4 remaining text-returning read tools                                                         | **Chosen**   | Reuses existing `fitTextResult`/`minimumTextResult` machinery in `context-budget.ts` (already proven on `get_document_text` and `get_presentation_text`).                                                                                      |
| Allow bounded self-correction for recoverable argument/range errors + add `maxConsecutiveErrors` breaker (default 2) | **Chosen**   | Gives small models 1–2 chances to fix type/range typos from exact validation feedback while preserving immediate termination on terminal errors (`agentPlanExpired`, `agentReadonly`, review cancellation/failure) and preventing error loops. |
| Retry _all_ tool errors (including host/review failures)                                                             | **Rejected** | Retrying expired targets, readonly denials, or cancelled reviews wastes inference and violates host safety contracts.                                                                                                                          |
| Add `parseError?: string` on `LLMToolCall` while keeping `input: {}`                                                 | **Chosen**   | Preserves backwards compatibility for `parseOpenAIResponse` callers while letting `runAgent` reject malformed JSON instead of silently executing `{}`.                                                                                         |
| Fall back from `json_schema` to `json_object` on HTTP 400/422 in `LoopbackProvider.generateJSON`                     | **Chosen**   | Handles local servers that reject root `oneOf`/`anyOf` or `strict: true` while still enforcing strict client-side schema validation.                                                                                                           |

## Approach

1. **Read-result refitting (`lib/agent-plugin/office-tools.ts`, `lib/agent-plugin/pdf-tools.ts`, `lib/agent-plugin/tools.ts`)**: Added `fitResult: { minimum: minimumTextResult, fit: fitTextResult }` to `getRangeTool`, `getRangesTool`, `getPdfTextTool`, and `getSelectionTool`.
2. **Consecutive-error circuit breaker and malformed-arg rejection (`packages/agent-core/src/runtime.ts`, `packages/agent-core/src/llm/types.ts`, `packages/agent-core/src/llm/openai-format.ts`, `lib/agent-plugin/ui/storage.ts`)**:
   - Exported `DEFAULT_CONTEXT_BYTES` from `@ranuts/agent-core/runtime`.
   - Added `maxConsecutiveErrors` (default `2`) and `limitReason: 'consecutive_errors'` (plus `guardReason` persistence in `storage.ts`).
   - Added `parseError?: string` on `LLMToolCall` in `openai-format.ts` and rejected calls carrying `parseError` in `runAgent` before `executeToolCall`.
3. **Bounded self-correction and schema-mode budgeting (`lib/agent-plugin/document-agent-tools.ts`, `lib/agent-plugin/document-task.ts`)**:
   - Updated `concludesTurn` to return `false` for recoverable parameter/range/unknown-tool errors and `true` for terminal errors.
   - Added `computeSchemaMessageBudget` to deduct schema-mode header/context/tool-def overhead from `maxContextBytes`, stripped optional markdown JSON fences in `createSchemaTaskProvider`, and deferred argument schema validation to `runAgent`.
4. **Loopback structured JSON hardening (`packages/agent-core/src/llm/loopback.ts`)**:
   - Added HTTP `400`/`422` fallback from `response_format: { type: 'json_schema', ... }` to `{ type: 'json_object' }`.
   - Passed `think: false` and `options: { temperature: 0 }` on Ollama `generateJSON` calls.

## Problems and fixes

- **`DEFAULT_CONTEXT_BYTES` subpath import**: Initial edit imported `DEFAULT_CONTEXT_BYTES` from `@ranuts/agent-core/context-budget`, which is not in `packages/agent-core/package.json` `exports`. Re-exported `DEFAULT_CONTEXT_BYTES` from `packages/agent-core/src/runtime.ts` alongside `fitTextResult` and `minimumTextResult`.
- **Independent review fixes**:
  1. Ollama `/api/chat` rejects `think: false` with HTTP 400 on non-thinking models (`llama3.1`, `qwen2.5`, etc.); added HTTP `400`/`422` retry without `think` in `packages/agent-core/src/llm/loopback.ts`.
  2. Self-corrected recoverable tool errors were still emitting error bubbles in `panel.ts`, `controller.ts`, and `storage.ts`; marked non-terminal recoverable errors with `recoverable: true` in `runtime.ts` and skipped visible error bubbles for them.
  3. Moved `call.parseError` handling ahead of `seenCalls` recording in `runtime.ts` so malformed JSON (`input: {}`) cannot poison repeat-call detection for valid `{}` self-corrections.
  4. Evaluated `concludesTurn` ahead of `maxConsecutiveErrors` in `runtime.ts` so terminal host errors (`agentPlanExpired`, `agentReadonly`) are never masked as `consecutive_errors`.
  5. Shared `stripJsonFence` with `pdfEffect` in `document-task.ts` and removed unreachable `Unknown tool:` check in `document-agent-tools.ts`.
- **Holistic cross-PR review fixes**:
  1. Wired `localIdleUnload?.sync()` into `requestQueue`'s `changed` callback and `modelCacheSettings`'s `setBusy` callback in `panel.ts` (plus `!modelLoading && !webllmProvider` guard on `unload()`'s async note update) so idle VRAM unload never stalls after a background request or cache deletion completes.
  2. Ignored `event.recoverable || event.limitReason` in `task-receipt.ts` so self-corrected argument validation errors do not pollute task receipts as failed document writes.
  3. Excluded `outcome.result?.truncated === true` from empty-read termination/failure checks in `document-agent-tools.ts` and `presentation.ts` so 0-char refitted reads do not silently terminate a turn.

## Verification

- `pnpm --recursive --filter '@ranuts/*' build` + `pnpm exec vitest run test/unit/agent-harness-reliability.test.ts test/unit/agent-runtime.test.ts test/unit/agent-loopback.test.ts test/unit/agent-llm-openai-format.test.ts test/unit/document-task.test.ts test/unit/document-agent-tools.test.ts test/unit/agent-tool-context-budget.test.ts test/unit/agent-ui-storage.test.ts test/unit/changelog-index.test.ts`: passed (9 test files, all green).
- `pnpm run lint:ts` (`oxlint` + workspace build + `tsc --noEmit`) and `pnpm run format:check`: verified before push.
- **Not verified locally**: Full Playwright E2E suite (no local Chromium binary installed; validated by GitHub Actions CI on the PR).

## Leftovers

- Real-machine desktop benchmark comparing `Qwen3.5-9B` (official `llama.cpp` / MLX) and `Gemma 4 12B` against `ranuts/document`'s loopback endpoint.
