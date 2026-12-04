# WebMCP: Read Spreadsheets, Presentations, PDFs, and Selection

Date: 2026-12-04 · PR: [#315](https://github.com/ranuts/document/pull/315) · Commits: `efc778d0`, `0c5b44fd`, `7db7dfc9`

## 1. Context

`lib/web-mcp.ts` previously exposed read tools only for Word documents. Agents interacting
with spreadsheets, presentations, PDFs, or active editor selections had no WebMCP tool to
inspect content, and error responses were unstructured strings.

## 2. Thinking and evaluation

| Option                                                                                     | Decision     | Reason                                                                                              |
| ------------------------------------------------------------------------------------------ | ------------ | --------------------------------------------------------------------------------------------------- |
| Reuse existing `agent-plugin/office-tools` and `agent-plugin/pdf-tools` via dynamic import | **Chosen**   | Single source of truth for reading XLSX/PPTX/PDF/selection; keeps initial bundle lazy               |
| Classify caught errors by regex matching `error.message` (`classifyError`)                 | **Rejected** | Brittle against error-text refactors and locale changes; violates repo no-regex-error-matching rule |
| Validate preconditions explicitly (`checkReady()`, `new URL()`) before dispatching         | **Chosen**   | Deterministic structured error codes (`code`, `suggestedAction`) without parsing free-form strings  |

## 3. Approach

- `lib/web-mcp.ts`: added read tools for spreadsheets, presentations, PDF text, and active
  selection; marked read tools with `readOnlyHint: true`; added structured editor-state
  reporting and explicit precondition checks (`checkReady()` and `new URL()`).
- Dynamic imports wired to `./agent-plugin/office-tools` and `./agent-plugin/pdf-tools`.

## 4. Problems and fixes

1. **Missing dynamic import paths** (`lib/web-mcp.ts`): initial draft referenced wrong
   relative paths for office/pdf tools. **Fix (`7db7dfc9`)**: pointed dynamic imports to
   `./agent-plugin/office-tools` and `./agent-plugin/pdf-tools`.
2. **Regex `classifyError` on error strings** (`lib/web-mcp.ts`): initial review flagged
   regex matching on caught error messages. **Fix (`7db7dfc9`)**: removed regex
   classification and replaced with explicit `checkReady()` and `new URL()` guards.
3. **TypeScript spread error & Prettier line length** (`lib/web-mcp.ts`): `getPdfTextTool`
   return spread failed strict TS check. **Fix (`0c5b44fd`)**: narrowed spread type and
   formatted with Prettier.

## 5. Verification

- Local: `tsc --noEmit`, `oxlint --deny-warnings`, `prettier --check`, and unit tests
  passed.
- CI: all 18/18 GitHub Actions checks (unit, lint, Playwright E2E, Cloudflare Pages
  semantics, Docker E2E) passed; rebased and merged into `main`.

## 6. Leftovers

- Write/edit WebMCP tools remain intentionally out of scope for this read-only pass.
