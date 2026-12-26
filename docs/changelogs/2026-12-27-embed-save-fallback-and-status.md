# `embedSave`: Fallback Download and Save Status

## Context

With `?embedSave=1` ([#378](https://github.com/ranuts/document/pull/378)) two failures were invisible to the user. If the host ignored `document:save-requested`, Save did nothing at all. If the host's upload failed after `document:saved`, the editor already showed the document as saved. The documentation only asked hosts to be careful. Related entry: [2026-12-27-embed-save-followup-and-ci-permissions.md](./2026-12-27-embed-save-followup-and-ci-permissions.md).

## Thinking and evaluation

| Option                                                               | Status   | Reason                                                                                               |
| -------------------------------------------------------------------- | -------- | ---------------------------------------------------------------------------------------------------- |
| Keep it as a documented duty of the host                             | Rejected | The user pays for a host's mistake, with lost work                                                   |
| Download a copy when the host does not answer in time                | Chosen   | It is what Save does without `embedSave`; needs nothing from the host                                |
| Only show an error when the host does not answer                     | Rejected | The user would still have no file                                                                    |
| Wait for the upload result before clearing the unsaved flag          | Rejected | Changes `document:saved` for every existing host; hosts that never report would stay unsaved forever |
| One `document:save-status` message with `pending`, `saved`, `failed` | Chosen   | One optional message covers "need more time" and the result                                          |
| Set only the app's dirty flag on `failed`                            | Rejected | The SDK would still report nothing to save, and its Save button stays disabled                       |

The wait is 3 seconds: answering takes one message, and Chrome lets a key press open the native file picker for five seconds.

## Approach

- `lib/embed-save-request.ts`: starts the timer with the request. An answer, or the document being replaced, cancels it. Pressing Save again does not restart it.
- `lib/onlyoffice/guards/serverless-save.ts`: passes the normal download as the fallback.
- `lib/embed-api.ts`: `document:save-status`. `failed` restores the unsaved state only if the document whose bytes were handed over is still open.
- `lib/onlyoffice/save-point.ts`: `discardSavePoint` sets the SDK's `History.ForceSave`, which the next successful save clears.
- Three messages in all seven languages; `docs/embed-api.md`, `docs/embed-api.zh.md`, `AGENTS.md`.

## Problems and fixes

- **Switching documents while waiting**: the first version only checked, when the timer fired, whether its document was still open. Until then it blocked a timer for the next document, whose Save had no fallback. The timer is now cancelled when the document is replaced; a unit test covers it.
- **The existing E2E would have become flaky**: its host stayed silent for longer than 3 seconds. It now answers `pending`.
- **The E2E could not find the messages by text**: the toast renders in a closed shadow root. The spec reads the `content` attribute; screenshots confirmed that users see the text.

## Verification

- `embed-save-requested.spec.ts` against `vite preview` in local Chrome: 8 passed. New: a silent host leads to the message and one download; in docx, xlsx and pptx a failed upload makes the document unsaved again and the real Save button works for the retry.
- Unit tests for the timer, the status message and the save point; `tsc`, oxlint and Prettier: passed.
- Not tested: the PDF editor, and the native file picker opening from the fallback (the spec replaces it with a plain download).

## Leftovers

- If the browser refuses the native picker because the key press is too old, `saveFileToDisk` falls back to a plain download. This comes from reading `ranuts`, not from a test.
