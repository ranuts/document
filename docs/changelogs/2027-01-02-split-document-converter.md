# Split `packages/converter/src/document-converter.ts` into Focused Runtime & Helper Modules

## Context

`packages/converter/src/document-converter.ts` had grown to 830 lines, combining WASM streaming/buffered instantiation hooks, virtual-FS directory/media/XML-params helpers, and the `X2TConverter` class orchestration in a single file.

## Thinking and evaluation

| Option                                                                                                                                                            | Status   | Reason                                                                                                                                          |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Keep `document-converter.ts` as an 830-line class file                                                                                                            | Rejected | Mixes Emscripten bootstrap hooks, stateless FS/XML helpers, and conversion orchestration                                                        |
| Extract `x2t-runtime.ts` (WASM streaming/buffered bootstrap) and `x2t-helpers.ts` (FS/media/XML/params helpers) while keeping `X2TConverter` public API unchanged | Chosen   | Drops `document-converter.ts` to ~580 lines (with clean sub-modules of ~60 and ~160 lines), zero behavior change, and zero breaking API changes |

## Approach

- Extracted `packages/converter/src/x2t-runtime.ts` (`installStreamingInstantiate`, `prepareWasmBinary`).
- Extracted `packages/converter/src/x2t-helpers.ts` (`WORKING_DIRS`, `createWorkingDirectories`, `getDocumentType`, `sanitizeFileName`, `executeConversion`, `createConversionParams`, `writeMediaFiles`, `readMediaFiles`).
- Updated `packages/converter/src/document-converter.ts` to delegate to these two modules while preserving every public export and private method signature.

## Problems and fixes

- None during extraction; all `@ranuts/converter` unit tests and `tsc --noEmit` passed on the first run.

## Verification

- `pnpm run lint:ts` (`oxlint` + `@ranuts/*` build + `tsc --noEmit`): 0 warnings, 0 errors.
- `pnpm exec vitest run test/unit/converter.test.ts test/unit/onlyoffice-wasm-memory.test.ts test/unit/changelog-index.test.ts`: all passed.

## Leftovers

- Continue splitting the remaining oversized files (`lib/pdf-measure/overlay.ts`, `packages/chat-ui/src/chat-view.ts`, `lib/agent-plugin/ui/panel.ts`) and add the file-size ratchet gate.
