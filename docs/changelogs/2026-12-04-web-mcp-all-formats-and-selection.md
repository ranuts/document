# WebMCP: Read Spreadsheets, Presentations, PDFs, and Selection

Date: 2026-12-04 · PR: [#315](https://github.com/ranuts/document/pull/315)

## Summary

Expanded the browser-side WebMCP tool surface (`lib/web-mcp.ts`) from Word-only reads to
full multi-format inspection (spreadsheets, presentations, PDFs, and active editor
selection) with structured editor-state responses and explicit precondition checks.

## Commits

| SHA        | Summary                                                                              |
| ---------- | ------------------------------------------------------------------------------------ |
| `efc778d0` | Add spreadsheet, presentation, PDF, selection read tools and structured state/errors |
| `0c5b44fd` | Fix TS spread type on `getPdfTextTool` result and Prettier formatting                |
| `7db7dfc9` | Fix dynamic import paths and replace regex error classification with explicit checks |

## Key Changes

- **New WebMCP read tools**: wired spreadsheet, presentation, PDF text extraction, and
  current-selection readers into `lib/web-mcp.ts`, importing from
  `./agent-plugin/office-tools` and `./agent-plugin/pdf-tools`.
- **No brittle regex error matching**: removed regex-based `classifyError` on caught error
  messages; readiness and URL validation now use explicit `checkReady()` and `new URL()`
  checks before dispatching tool execution.
- **Structured state & errors**: tools return consistent structured payloads when no
  document is open, when an unsupported format is active, or when a URL parameter is
  invalid.

## Verification

- All 18 GitHub Actions checks (unit tests, `tsc --noEmit`, `oxlint --deny-warnings`,
  Playwright E2E, Cloudflare Pages semantics, Docker E2E) passed and rebased onto `main`.
