# Embed Mode: Tell the Host When the User Presses Save (`embedSave`)

## Context

A host page that embeds the editor in an iframe (`?embed=1`) and drives it with the `document:*` commands has no way to learn that the user pressed Ctrl+S, the toolbar save icon or File > Save. In embed mode those actions end in `routeSavedFile` (`lib/onlyoffice/save-stream.ts`), which, when no `document:save` request is pending, downloads a copy to the user's disk and tells nobody (#307 made it download instead of dropping the bytes). A host that stores documents on a server cannot offer the Save the user expects. Reported in [#377](https://github.com/ranuts/document/issues/377); the maintainer agreed and pointed at `lib/onlyoffice/guards/serverless-save.ts` and `lib/embed-api.ts`.

## Thinking and evaluation

| Option                                                                                                                                    | Status   | Reason                                                                                                                                                                                              |
| ----------------------------------------------------------------------------------------------------------------------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Report in the replaced `asc_Save` (guard 5b) when the host opted in with `?embedSave=1`, send `document:save-requested`, download nothing | Chosen   | Only user-initiated Save reaches this function, so "Download as" and File tab exports stay as they are. The host's own `document:save` uses `asc_DownloadAs` directly and cannot loop back into it. |
| Report in `routeSavedFile` (embed branch, no pending request)                                                                             | Rejected | That branch also receives File tab exports and "Download as", which must keep downloading. The user's intent is already lost at that point.                                                         |
| Opt in with a command from the host (`document:set-options`)                                                                              | Rejected | Needs a new protocol message and a race (Save pressed before the host sent the option). A query parameter is known from the first moment, like `embed` and `embedOrigin`.                           |
| Always send `document:save-requested` and always suppress the download                                                                    | Rejected | Breaks existing embeds that rely on the download.                                                                                                                                                   |

## Approach

- [`lib/embed-save-request.ts`](../../lib/embed-save-request.ts) (new): `isEmbedSaveEnabled()` (embed mode and `embedSave` is `1`, `true` or empty, the same rule as `embed`), `setSaveRequestedListener()` and `notifySaveRequested()`. The listener is injected, as with `setSavedToDiskListener`, so the guard does not import the embed API and no import cycle appears.
- [`lib/onlyoffice/guards/serverless-save.ts`](../../lib/onlyoffice/guards/serverless-save.ts): in the replaced `asc_Save`, after the autosave branch and before `asc_DownloadAs`: `if (notifySaveRequested()) return true;`.
- [`lib/embed-api.ts`](../../lib/embed-api.ts): `initEmbedApi()` registers the listener, which posts `document:save-requested` to the parent.
- [`docs/embed-api.md`](../embed-api.md): new section and a row in the message reference. [`CHANGELOG.md`](../../CHANGELOG.md): entry under Unreleased.
- [`test/unit/embed-save-request.test.ts`](../../test/unit/embed-save-request.test.ts) (new): opt-in sends the message and downloads nothing; no opt-in downloads as before; `embedSave` without embed mode and `embedSave=0` are not opt-in; autosave calls still reach the original save; no listener means the download.

## Problems and fixes

- **`tsc` rejected the first version of the test**: `ReturnType<typeof vi.fn>` is not callable when it is passed as the listener. Typed the spies as `Mock<() => void>` (`type Mock` from `vitest`, as other unit tests do) instead of wrapping them.

## Verification

- `pnpm exec vitest run test/unit/embed-save-request.test.ts test/unit/save-request-ownership.test.ts test/unit/changelog-index.test.ts`: 3 files / 17 tests passed. Removing the `notifySaveRequested()` line from the guard makes the opt-in test fail (checked once, then restored).
- Real editor in a browser (`pnpm exec vite`, a small host page on another origin embedding `/editor?embed=1&embedOrigin=…`, Edge via Playwright, a made-up `.docx`, external requests blocked): with `embedSave=1`, Ctrl+S, the toolbar save icon and File > Save each sent exactly one `document:save-requested` (3 in total) and downloaded nothing; the host's `document:save` still returned the file in `document:saved`. Without `embedSave`, the same three actions sent no message and each downloaded a copy (3 downloads). No request left the local addresses.
- `pnpm exec tsc --noEmit`: 0 errors. `pnpm exec prettier --check` on every added or modified file: passed.
- Full `pnpm exec vitest run` on Windows with Node 22: 267 files passed, 2 failed (`test/unit/preview-wait.test.ts` and one case of `test/unit/workflow-contract.test.ts`), 6 tests. Those spawn shell scripts and fail with exit code 127 (command not found) or a timeout; they do not touch the files of this change. Not re-run on a clean checkout.
- Not tested: "Download as" and other File tab exports (unchanged by design), a real embedding host.
- Not run: `pnpm run lint:ts` (`bin/archive-quality.mjs` could not start `pnpm` on this machine: `spawnSync pnpm ENOENT`), the Playwright E2E suites of the repository.

## Leftovers

- Whether the maintainer prefers another parameter name than `embedSave`.
