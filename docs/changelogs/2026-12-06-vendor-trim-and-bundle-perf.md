# 2026-12-06: Trim unused vendor assets, lazy-load Anthropic SDK, slim SW precache, and cache PDF/font engine binaries

## Context

After landing the recent `ranui@0.5.7` / `ranuts@0.5.7` upgrades and earlier route/i18n splits on `main` (`2230f3e8`), an audit of the production output (`dist/` ~555 MB, `public/sdkjs` 125 MB, `public/web-apps` 141 MB) and Service Worker core precache (`APP_ASSETS_TO_CACHE`: 137 files / 1,763.1 KB) surfaced four concrete volume and loading inefficiencies:

1. Unused OnlyOffice vendor trees remained in `public/`: Visio editor (`public/sdkjs/visio` 13 MB + `public/web-apps/apps/visioeditor` 7.1 MB, unsupported in `lib/file-types.ts`), IE11 editor builds (`public/web-apps/apps/*/main/ie`, `documenteditor/forms/ie`, 12.6 MB), and `public/web-apps/vendor/monaco/monaco-for-ie` (8.1 MB).
2. `packages/agent-core/src/llm/anthropic.ts` statically imported `@anthropic-ai/sdk`, pulling ~149 KB of cloud SDK code directly into `agent-plugin-*.js` (653.81 kB) even when users never select Anthropic.
3. `bin/offline-assets.mjs` included online-only dynamic chunks (`@khmyznikov/pwa-install` 125.9 KB and `@anthropic-ai/sdk`) in `APP_ASSETS_TO_CACHE`, inflating first-install Service Worker precache traffic.
4. Large unpatched OnlyOffice engine binaries — `drawingfile.wasm` (9.6 MB), `cmap.bin` (9.0 MB, fetched via XHR `arraybuffer`), and `fonts.wasm` (3.4 MB) — lacked `immutable` cache headers in `public/_headers` and `sws.toml`, and `cmap.bin` defaulted to `application/octet-stream` (uncompressed on Cloudflare Pages).

## Thinking and evaluation

| Option                                                                                                       | Status   | Reason                                                                                                                                                                                           |
| ------------------------------------------------------------------------------------------------------------ | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Delete `sdkjs/visio`, `web-apps/apps/visioeditor`, `web-apps/apps/**/ie`, and `monaco-for-ie`                | Chosen   | Zero runtime references; Visio is unsupported and IE11 cannot execute ESM/WASM/COOP+COEP. Cuts ~47 MB from `public/` and `dist/`.                                                                |
| Delete `public/web-apps/vendor/monaco/monaco` (14 MB)                                                        | Deferred | `presentationeditor/main/app_pack.js` still registers `common/main/lib/component/MonacoEditor`; keep until verified unused across all dialogs.                                                   |
| Delete non-shell OnlyOffice `locale/*.json` files (~40 MB)                                                   | Rejected | `EDITOR_UI_LOCALES` in `packages/shared/src/i18n.ts` intentionally supports all 45 OnlyOffice UI languages independently of the 7 shell locales.                                                 |
| Merge `packages/agent-core/vendor/wllama-count` with `@wllama/wllama`                                        | Deferred | `wllama-count` artifacts are SHA-256 pinned to `docs/evaluations/2026-10-04-cpu-count-dual-package.json` (`test/unit/wllama-cpu-runtime-package.test.ts`); requires a dedicated evaluation pass. |
| Dynamic `import('@anthropic-ai/sdk')` in `AnthropicProvider.getClient()`                                     | Chosen   | Only loaded when an Anthropic request actually executes without an injected client; cuts `agent-plugin` by 148.8 kB raw (-39.2 kB gzip).                                                         |
| Exclude `@khmyznikov/pwa-install` and `@anthropic-ai/sdk` from `APP_ASSETS_TO_CACHE`                         | Chosen   | Both are strictly online-only; reduces SW core precache by 274.8 KB while keeping all offline editor and local-assistant UI graphs intact.                                                       |
| Exclude all `ranui` dynamic icon/spinner chunks from `APP_ASSETS_TO_CACHE`                                   | Deferred | `lib/loading.ts` and `lib/history-page.ts` dynamically load `ranui` spinner/icon chunks; needs an explicit allowlist before pruning to avoid offline UI regressions.                             |
| Add `immutable` cache headers (and `Content-Type: font/ttf` on `cmap.bin`) in `public/_headers` & `sws.toml` | Chosen   | Mirrors existing `/fonts/*` and `x2t.wasm.br` transport rules without modifying vendor JS or `x2t_helper.js`.                                                                                    |

## Approach

- **Vendor trim**: Removed `public/sdkjs/visio`, `public/web-apps/apps/visioeditor`, `public/web-apps/apps/{documenteditor,spreadsheeteditor,presentationeditor,pdfeditor}/main/ie`, `public/web-apps/apps/documenteditor/forms/ie`, and `public/web-apps/vendor/monaco/monaco-for-ie`.
- **Anthropic SDK lazy loading** (`packages/agent-core/src/llm/anthropic.ts`): Replaced static `import Anthropic from '@anthropic-ai/sdk'` with `await import('@anthropic-ai/sdk')` inside `private async getClient()`, while fast-pathing `this.client ?? (await this.getClient())` in `request()` so an already-constructed or injected client runs without adding a microtask before `messages.create` / `messages.stream`.
- **SW precache filtering** (`bin/offline-assets.mjs`): Added `isOnlineOnly(source)` to skip `@khmyznikov/pwa-install` and `@anthropic-ai/sdk` when walking the Vite manifest graph, plus a unit test in `test/unit/offline-assets-build.test.ts`.
- **Hosting headers** (`public/_headers`, `sws.toml`, `test/unit/hosting-contract.test.ts`): Added `Cache-Control: public, max-age=31536000, immutable` for `/sdkjs/pdf/src/engine/drawingfile.wasm`, `/sdkjs/pdf/src/engine/cmap.bin`, and `/sdkjs/common/libfont/engine/fonts.wasm`, plus `Content-Type: font/ttf` on `cmap.bin` for wire compression.

## Problems and fixes

- **Anthropic cancellation race after making `getClient()` async**: Running the full unit suite caught 3 failures in `test/unit/agent-llm-anthropic.test.ts` (`cancels a pending Anthropic chat/stream/fallback request through the SDK signal`). Root cause: unconditionally calling `await this.getClient()` yielded one microtask even when `this.client` was already injected, so a synchronous `abort.abort()` right after `provider.chat()` fired before `client.messages.create()` was invoked. Fix: changed `packages/agent-core/src/llm/anthropic.ts` to `const client = this.client ?? (await this.getClient()); controller.signal.throwIfAborted();`, keeping synchronous dispatch when `this.client` is already present.

## Verification

- `pnpm run build`: succeeded in 2.96s (baseline 3.25s).
  - `public/sdkjs`: 125 MB → 112 MB (-13 MB)
  - `public/web-apps`: 141 MB → 107 MB (-34 MB)
  - `agent-plugin-*.js`: 653.81 kB (185.42 kB gzip) → 505.00 kB (146.23 kB gzip) (-148.8 kB raw / -39.2 kB gzip)
  - `APP_ASSETS_TO_CACHE`: 137 files / 1,763.1 KB → 132 files / 1,488.3 KB (-274.8 KB)
- `oxlint --deny-warnings` & `prettier --check` on all edited source/test files: 0 warnings, 0 errors.
- `pnpm run tsc`: passed across all 4 workspace packages and root app.
- `vitest run`: 264/265 files (7,274 tests) passed on initial full run, followed by 5/5 targeted suites (69/69 tests including `agent-llm-anthropic.test.ts`, `hosting-contract.test.ts`, `offline-assets-build.test.ts`, `vendor-contract.test.ts`, `vendor-locale.test.ts`) passing after the `getClient()` fast-path fix.
- Not verified locally: full Playwright E2E, Cloudflare Pages semantics, and Docker image E2E suites — delegated to GitHub Actions CI on the PR.

## Leftovers

- Evaluate whether `public/web-apps/vendor/monaco/monaco` (14 MB) can be safely removed if macro editing stays disabled.
- Evaluate deduplicating `packages/agent-core/vendor/wllama-count` WASM artifacts against `@wllama/wllama` with a fresh browser evaluation baseline.
- Consider allowlisting only the used `ranui` dynamic icon/spinner chunks in `bin/offline-assets.mjs` to cut the remaining 91 small chunks (~208 KB) from SW install precache.
