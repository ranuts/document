# 引擎与 Vendor 自维护流程

`ranuts/document` 的核心业务代码（`lib/`、`packages/`、`test/`、`index.ts`）均为 TypeScript；`public/sdkjs/` 与 `public/web-apps/` 下的压缩 JS 属于底层编辑器引擎编译产物，**严禁直接手改压缩产物**（也不要尝试把压缩产物逆向还原为 TS）。

为摆脱对第三方离线黑盒包及上游缓慢合包周期的依赖，三大引擎底座已统一归口到 `ranuts` 组织下采用 **薄 Fork（Thin Fork）** 模式自行构建与发版：

## 1. 自维护仓库总览

| 仓库                                                                        | 默认维护分支        | CI Workflow                                    | 构建耗时 | Release 产物                                                          | 对应 `document` 落盘位置                                              |
| --------------------------------------------------------------------------- | ------------------- | ---------------------------------------------- | -------- | --------------------------------------------------------------------- | --------------------------------------------------------------------- |
| [ranuts/sdkjs](https://github.com/ranuts/sdkjs)                             | `ranuts-v9.3.0.133` | `.github/workflows/build-offline.yml`          | ~3 min   | `sdkjs-offline.tar.gz` + `sdkjs-sourcemaps.tar.gz` + `SHA256SUMS.txt` | `public/sdkjs/`（`cell`/`word`/`slide` 等）                           |
| [ranuts/web-apps](https://github.com/ranuts/web-apps)                       | `ranuts-v9.3.0.133` | `.github/workflows/build-offline.yml`          | ~2 min   | `web-apps-offline.tar.gz` + `SHA256SUMS.txt`                          | `public/web-apps/`                                                    |
| [ranuts/onlyoffice-x2t-wasm](https://github.com/ranuts/onlyoffice-x2t-wasm) | `main`              | `.github/workflows/github-actions-release.yml` | ~35 min  | `x2t.zip` + `x2t.zip.sha512`                                          | `public/sdkjs/common/wasm/x2t/`（发布时 brotli 压缩为 `x2t.wasm.br`） |

> **薄 Fork 纪律**：在这三个仓库中只保留最小、原子化的补丁 commit（离线适配 + 具体 bug 修复），不要做全仓格式化、重构或大规模 TS 改写，确保未来升级上游大版本（如 v10.x）时可以干净 `git rebase`。

## 2. 遇到引擎问题时的决策树

1. **优先放外层运行时守卫（`lib/onlyoffice/guards/*.ts`）**
   - 凡是能在 iframe / 公开 API / 原型方法边界拦截的问题，一律在 `ranuts/document` 用 TypeScript 写运行时 guard，不碰引擎仓库。
2. **无法从外层拦截的引擎内部 bug（如闭包/解析循环内部逻辑）**
   - 在对应的 `ranuts/sdkjs` 或 `ranuts/web-apps` 维护分支上修改**可读的源码文件**（不要直接改 `document` 里的 `sdk-all.js` / `app.js`）；
   - 推送分支验证 CI 绿色通过（`ranuts/sdkjs` 和 `ranuts/web-apps` 的 CI 均内置了契约自检）；
   - 打 `ranuts-v*` 格式的 tag（如 `ranuts-v9.3.0.133-2`）并推送，CI 会自动发布带校验和的 GitHub Release；
   - 通用 bug 可视情况同步向上游提 PR，但不阻塞己方发版。
3. **更新回 `ranuts/document`**
   - 使用白名单保护的同步脚本拉取并校验产物（自动校验 `SHA256SUMS.txt` 后再解压、保留全部 `NOTICE` 记录的本仓定制文件、拦截未压缩 `x2t.wasm` / source map / help 目录，并在更新 `web-apps` 后自动补齐多语言键）：
     ```bash
     pnpm run sync:vendor -- --tag ranuts-v9.3.0.133-2 --dry-run
     pnpm run sync:vendor -- --tag ranuts-v9.3.0.133-2
     ```
   - 运行验证：
     ```bash
     pnpm test test/unit/vendor-contract.test.ts
     pnpm run lint:ts
     pnpm run test:e2e
     ```
   - 同步更新 `NOTICE`（若涉及版本或修改说明变化）与 `docs/changelogs/`。

## 3. 其余第三方静态资产边界

不需要 Fork 源码维护，按常规依赖管理即可：

- **SheetJS（`public/libs/sheetjs/xlsx.full.min.js`）**：必需保留。`x2t.wasm` 无法打开原始 `.csv` 及后台导出的 HTML 表格伪 `.xls`，`packages/converter/src/spreadsheet.ts` 与 `public/libs/sheetjs/convert.worker.js` 依赖 SheetJS 处理 `csv-to-xlsx`、`html-to-xlsx`、`xlsx-to-csv`。注意 SheetJS 社区版不支持导出单元格样式，且 `raw: false` 会对长数字/前导零做类型推断。
- **字体（`public/fonts/`）与 `ranui`（`public/ranui/`）**：分别按 `docs/font-licenses.md` 和 `ranui` 包依赖管理。
