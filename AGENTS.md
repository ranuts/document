# AGENTS.md — document 项目指南

## 项目概述

基于 OnlyOffice 的本地 Web 文档编辑器，所有处理在浏览器端完成，无需服务器，保护用户隐私。支持 docx、xlsx、pptx、csv、pdf 等格式。

- **线上地址**：https://edit.chaxus.com/ （旧址 https://ranuts.github.io/document/ 已跳转至此）
- **GitHub**：https://github.com/ranuts/document
- **技术栈**：TypeScript + Vite + ranui 设计体系（`--ran-*` token + `r-*` 组件，无 CSS 框架）+ OnlyOffice Web Apps

---

## 提交流程（2026-08-16 起：PR 制，main 受保护）

`main` 分支保护已开（含管理员）：**不能直推**，必须 PR，且必须通过 4 个必需检查——
`Lint and Validate` / `E2E` / `E2E (Cloudflare Pages semantics)` / `E2E (Docker image)`；线性历史，
自动合并与合并后删分支已开。常规操作：

```bash
git switch -c <topic>            # 多会话共用工作树时一律在分支上提交
git push -u origin <topic>
gh pr create --fill
gh pr merge --auto --rebase      # 检查全绿后自动 rebase 合并（约 15 分钟）
```

**外部贡献者（fork）的 PR**：`Cloudflare Pages` 只为本仓库分支构建预览，fork 的 PR 不会有这个检查，
所以它不是必需检查（2026-12-27 移出），托管语义由 `E2E (Cloudflare Pages semantics)` 把关。
GitHub 新账号首次贡献时，CI 仍需维护者在 PR 页面手动批准。需要在真实预览上验证时，把 PR 的提交
原样推成本仓库的 `preview/pr-<号>` 分支，用完删除；`preview-smoke.yml` 只能手动触发。
不要为了让 fork 跑 CI 改用 `pull_request_target`：它带仓库权限，执行外部代码会泄露密钥。

**工作流权限**：仓库默认的 `GITHUB_TOKEN` 是只读的。新工作流都要写 `permissions:`，只有需要写的 job 才单独声明写权限
（现有：`docker.yml` 的 `packages`、`release.yml` 的 `contents`、`pages-build-site.yml` 的 `pages` / `id-token`）。

若不小心提交到了本地 main：`git branch <topic> && git reset --hard origin/main` 再照上走。

**多会话并行**：不要共用同一个 checkout（HEAD/index/dist/test-results 都会互相干扰）。
第二个及以后的会话用独立 worktree：`git worktree add .claude/worktrees/<name> -b <topic>`
（`.claude/` 已在 .gitignore），各自 `pnpm install`、各占一个 `E2E_PORT`；PR 流程不变。

## 过程日志与 Changelog 规范

- 每次功能开发、重要缺陷修复、性能优化或 CI/依赖加固均须**随同一 PR 同步提交**（不要等合并后再后补）：按 [`docs/changelogs/README.md`](docs/changelogs/README.md) 规范在 `docs/changelogs/` 新增 `YYYY-MM-DD-<short-english-slug>.md` 过程日志，并更新 `docs/changelogs/README.md` 索引表。
- 每篇过程日志必须包含完整 6 个章节（**Context / Thinking and evaluation 方案对比表 / Approach / Problems and fixes / Verification / Leftovers**），严禁只写一行摘要，严禁写入任何 token、密钥、个人邮箱、账号 ID 或原始 Cookie。
- 若改动对用户可见，同步在根目录 `CHANGELOG.md` 的 `## [Unreleased]` 补充简洁条目。
- 自动化门禁：`.github/workflows/changelog-guard.yml` 会在 PR 阶段强制校验代码/依赖/配置改动是否附带 `docs/changelogs/` 与索引更新（纯 `docs:` / `style:` / `test:` / `ci:` PR 或带 `skip-changelog` 标签可跳过）；`test/unit/changelog-index.test.ts` 校验所有过程日志均已登记在索引表中。

## 开发命令

```bash
pnpm install --frozen-lockfile   # 安装依赖
pnpm run dev                     # 启动开发服务器（含热更新）
pnpm run build                   # 生产构建（执行 bin/build.sh）
pnpm run build:single            # 打包为单个 HTML 文件
pnpm run lint:ts                 # oxlint + workspace rebuild + tsc --noEmit（CI 必跑）
pnpm run format:check            # prettier 格式检查（CI 必跑）
pnpm run test                    # 单元测试（Vitest）
pnpm run test:coverage           # 带覆盖率的单元测试
pnpm run test:e2e                # E2E 测试（Playwright，自动 build+preview）——不含 @serial
pnpm run test:e2e:serial         # 时序预算用例（@serial），单 worker 独占跑；本地要跑全须两条都跑
pnpm run test:e2e:docker         # 同套 E2E 跑在生产 Docker 镜像上（bin/test-e2e-docker.sh）
pnpm run clean:e2e               # 删掉 E2E_PORT 隔离跑留下的 dist-e2e-* / test-results-* / playwright-report-*
CORPUS_DIR=<本地语料目录> pnpm run test:e2e:corpus   # 真实文档回归矩阵（本地/夜间，语料不入库）
pnpm run lint                    # lint:ts + lint:docker
```

---

## 目录结构

```
lib/                  # 应用层（纯 TypeScript，只在本站点用）
  converter.ts          # 加载 OnlyOffice API / x2t 转换器
  document.ts           # 文件打开、新建、URL 加载
  embed-api.ts          # iframe 嵌入 API（postMessage 协议）
  events.ts             # MessageCodec 事件处理（桌面端集成）
  file-types.ts         # OnlyOffice 文件类型常量映射
  loading.ts            # 加载状态 UI
  confirm-dialog.ts     # 确认弹窗（ranui r-modal 封装）
  editor-theme.ts       # 站点主题 → 编辑器 uiTheme 的跟随
  onlyoffice-editor.ts  # 编辑器生命周期门面：挂载/重建/loadEditorApi，并对外统一导出下面这些模块
  onlyoffice/           # 编辑器周边（2026-08-19 从 1975 行的单文件拆出，公开导出面不变）
    iframe-guards.ts      # 运行时守卫的编排（guards/ 现 18 个文件）；每条守卫一个文件，
                          # 文件头注释开头的编号就是它的身份（文档和提交信息里说
                          # "守卫 8" 指的就是那个号），guards-numbering.test.ts 钉住不重号
    guards/               # chrome / shared-worker / fetch-fonts / image-pipeline /
                          # serverless-save / long-action / series-settings /
                          # font-loading / comment-selection / canvas-loss /
                          # wasm-binary-release / unload-prompt / unload-pagehide /
                          # hint-fallback / about-source / bad-image-url /
                          # x2t-worker / assistant-focus
    open-state.ts         # 就绪、打开失败、frame 首个错误（三处共用的单一状态源）
    open-failure.ts       # 失败分类、-82 guard、环境类失败重开一次（经 setOpenRunner 注入避免环）
    font-system.ts        # 字体系统就绪判定 + awaitFontSystem（#144）
    wasm-memory.ts        # x2t 声明的内存（283 MB initial / 2048 MB maximum，由 vendor-contract 解析二进制钉住）+ 分配失败识别 + 两段探测（#144）
    save-stream.ts        # 保存通道：请求生命周期、asc_DownloadAs 触发、file-stream 回收、CSV 往返
    viewport.ts           # 紧凑视口判定与布局同步（#145）
    sdk-api.ts            # 同源 iframe 里的 Asc.editor 访问、restriction 常量
    readonly.ts           # 运行时只读（挂载永远可编辑，加载后加 restriction，并经 vendor 的
                          # editing:disable 锁面板、只留 File/View 页签并藏起编辑按钮，见 #298）
    save-point.ts         # embed 保存后移动 SDK 的 SavedIndex（导出期间历史没动才移），让之后的编辑重新触发 onDocumentStateChange
    ui-theme.ts           # 默认经典主题与站点主题跟随
    file-helpers.ts       # 文件名/MIME/字节形状小工具
  pdf-measure/          # PDF 标尺测量工具（#217/#341/#342）：仅 PDF 编辑器侧栏按需加载，支持标尺校准、比例尺预设、测距/折线/面积/角度、页面坐标锚定、ISO 32000-1 §12.9 批注写回与重载、PDF.js 矢量端点/中点吸附、4× Canvas 放大镜
  ui.ts                 # 落地 hero 显隐 + 控制面板（右下角 Menu FAB 已于 2026-08-20 移除）
  analytics.ts          # Cloudflare Web Analytics（刻意不用 GA；线上实际走 CF 面板边缘注入，因此 embed 视图会被计入、/embed-demo 双计，读数规则见 docs/explorations/2026-08-17-analytics-edge-injection-double-count.md）
  pending-open.ts       # 静态落地页经 IndexedDB 交接文件（?open=local）
  unsaved-guard.ts      # 未保存提示（beforeunload）+ 全局脏位，编辑器 onDocumentStateChange 驱动
  embed-mode.ts         # isEmbedMode() 单一实现（save-stream / unsaved-guard / history 共用）
  embed-save-request.ts # `?embedSave=1`：用户保存改为通知父页面（监听器由 embed-api 注入，避免循环依赖）
  save-target.ts        # 文档在磁盘上的那个文件：记住 File System Access 句柄，之后的保存直接写回
  history/              # 本地历史（自动保存恢复点），2026-08-22
    db.ts                 # IndexedDB schema：docs（元数据）+ blobs（字节）两个 store
    store.ts              # CRUD、内存分页与标题子串搜索、每篇 3 rev、七天过期、配额降级
    autosave.ts           # 节拍器：脏位 + 空闲 + 间隔三重条件，visibilitychange 补一刀，Web Locks 互斥
    session.ts            # 会话身份：mint docId 并写进 ?saved=<id>
    recovery.ts           # 启动恢复条（Office Document Recovery 模型）
    types.ts / index.ts   # 记录形状与保留期工具 / 对外装配（含 savedToDisk 回调注入）
    preferences.ts / relative-time.ts  # 自动保存开关与"5 分钟前"——/history 只能从这两个、types、store 取东西；
                          # import recovery / autosave 会把整套编辑器拉进历史页（editor-startup-payload.spec 钉住）
  history-page.ts       # /history 页面（第三个 vite entry，见 history.html）
  sw-update.ts          # SW 更新策略的编辑器一侧（有文档打开时不提升 worker）；落地页一侧在 public/sw-register.js
  agent-plugin/         # Agent 协同编辑：editor-bridge（直调 window.editor）、tools、ui/
packages/             # pnpm workspace，供 ran 生态三处站点共享（包名 @ranuts/*）
  shared/               # document-types / document-utils / store（createSignal）
    src/i18n.ts           # 语言解析、`t()`、locale 工具；**词条表不在这里**
    src/i18n/types.ts     # `I18nMessages` 接口（每个 locale 文件只 import 它）
    src/i18n/messages/    # 一个语言一个文件：zh-CN / en / ja / ko / de / es / pt，
                          # 七张表都是完整的（编辑器 UI 语言另由 vendor 45 语言包提供）。
                          # 2026-09-12 从 1263 行的单文件拆开：加一条文案是改七个文件而
                          # 不是同一个文件的七处，加一种语言就是加一个文件（外加 i18n.ts
                          # `loaders` 一行）。启动包里只有 en；当前语言由 i18n.ts 顶层 await
                          # 按需加载，所以 `t()` 仍是同步的——别改回静态 import，也别改成
                          # 入口里显式 init（见 docs/explorations/2026-10-24-active-locale-only.md）
  converter/            # 格式转换（2026-09-12 从 1130 行的单文件拆开，公开导出面不变）
    document-converter.ts # X2TConverter 本体：加载、转换、媒体、退出码分类
    x2t-loading.ts        # canStreamWasm / fetchWasmResponse（含重试）/ x2tInstantiateError
                          # ——与 vendor 里的 `x2t_helper.js` 是语义必须一致的孪生
    pdf-fonts.ts          # `PDF_FONT_MANIFEST` + XOR 解码 + 写进 FS（槽位号三处联动之一）
    spreadsheet.ts        # SheetJS：CSV↔XLSX、HTML 表格伪装成 .xls
    file-meta.ts          # 签名嗅探 / MIME / 另存描述 / saveFileToDisk
    docx-zip.ts           # OOXML zip 媒体提取与预处理
  agent-core/           # LLM 运行时 + 多 Provider（anthropic/openai/gemini/ollama/webllm）+ key 存储
  chat-ui/              # 聊天面板 UI
types/
  editor.d.ts           # OnlyOffice DocEditor 类型声明
  assets.d.ts           # CSS 模块类型声明（declare module '*.css'）
styles/
  base.css              # 全局样式（含 embed-mode 布局）
public/               # v9 vendor（sdkjs / web-apps / x2t.wasm.gz / XOR 字体目录）+ 落地页、demo、SW
bin/                  # build.sh、test-e2e-docker.sh、font-catalog.mjs、bundle_single_html.js、build-pages.mjs（markdown→/help /changelog；由 vite 插件 `generated-pages` 在 build/dev 时渲染进 public/，产物不入库。它只是装配入口，各部分在 `bin/pages/`：constants / locales / ui / pages / entities / markdown / chrome / render-home / render-page；公开导出面仍从入口 re-export，调用方不用改）、sitemap-lastmod.mjs（改完落地页/内容后跑一次，按 git 提交日期刷新 sitemap 的 lastmod，`--check` 可校验）、font-thumbnails.mjs（字体下拉的缩略图精灵图，改完目录必跑，见下）、x2t-memory-report.mjs（只读：打印 x2t 向浏览器要多少内存，以及静态/BSS 下界——vendor 升级后跑一次，判断 `initial` 是否仍然动不了）
content/              # 生成页面的 markdown 源（content/<locale>/*.md，frontmatter title/description）
docs/                 # embed-api / fonts 文档、explorations/（每次改动的记录）、superpowers/plans/
index.ts              # 编辑器入口（初始化事件、UI、PWA），挂在 editor.html
index.html            # `/`：静态落地页（无编辑器 bundle；CTA 跳 /editor，旧深链内联脚本重定向）
editor.html           # `/editor`：编辑器页面（?new= ?file= ?src= ?embed=1 ?open=local ?saved=<id>）
history.html          # `/history`：本地历史页（noindex，只读 IndexedDB 元数据，不加载编辑器）
```

---

## 核心模块说明

### embed-api.ts — iframe 嵌入 API

允许父页面通过 `postMessage` 控制编辑器。触发条件：

- URL 含 `?embed=`、`?embed=1`、`?embed=true`、`?embedded=1` 等参数（编辑器路由是 `/editor`；`/` 是静态落地页，遇到这些参数或被 iframe 嵌入时带参跳到 `/editor`）
- 或页面被嵌入 iframe（`window.parent !== window`）

支持的消息类型：

| 消息类型                                                                              | 说明                                                                                                                          |
| ------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `document:open` / `document:open-url` / `document:open-file` / `document:open-buffer` | 打开文档（支持 url / File / Blob / ArrayBuffer / Uint8Array）                                                                 |
| `document:set-readonly`                                                               | 切换只读模式                                                                                                                  |
| `document:save`                                                                       | 触发保存，父页面收到带 File 的 `document:saved` 响应                                                                          |
| `document:get-state`                                                                  | 查询当前状态（readonly、hasDocument、dirty）                                                                                  |
| `document:dirty-changed`（iframe → 父页面）                                           | 未保存标志翻转时推送；保存后由 `onlyoffice/save-point.ts` 移动 SDK 的保存点，之后的编辑才会再报                               |
| `document:save-requested`（iframe → 父页面）                                          | 用户主动保存时推送，仅在 `?embedSave=1` 时发送；父页面用 `document:save` 响应，3 秒内不响应则提示用户并下载副本               |
| `document:save-status`（父页面 → iframe）                                             | `pending` 取消兜底下载；`saved` / `failed` 提示用户，`failed` 同时恢复未保存标志（含 SDK 的 `ForceSave`，否则保存按钮不可用） |

使用 `?embedOrigin=https://example.com` 可限制消息来源。

使用 `?embedSave=1` 可让父页面接管用户的保存（实现在 `embed-save-request.ts`，由 `guards/serverless-save.ts` 调用）。

### onlyoffice-editor.ts — 编辑器生命周期（门面）

- `createEditorInstance(config)` — 创建/重建编辑器，内部有操作队列防并发
- `setReadonlyMode(bool)` / `getReadonlyMode()` — 只读模式（实现在 `onlyoffice/readonly.ts`）
- `requestSaveDocument(targetExt, options)` — 触发编辑器保存并返回 File，180s 超时（慢链路首存要先下 10 MB wasm；打开失败会立即拒绝；实现在 `onlyoffice/save-stream.ts`）

**改这一块前先看清归属**：本文件只剩挂载/重建/加载 API 三件事，其余按上面的目录
各有其主；跨模块状态一律只有一个持有者（就绪与打开失败在 `open-state.ts`，只读在
`readonly.ts`，保存请求在 `save-stream.ts`），要读就调它导出的访问器，别再复制一份。
新增厂商运行时补丁 = 在 `onlyoffice/guards/` 新建一个文件并在 `iframe-guards.ts`
里挂上，别往门面里塞。

### packages/shared/src/store.ts — 全局状态

```ts
const [getDocmentObj, setDocmentObj] = createSignal<{
  fileName: string;
  file?: File;
  url?: string | URL;
}>({ fileName: '' });
```

---

## 测试体系

### 单元测试（Vitest + jsdom）

配置文件：`vitest.config.ts`

```
test/unit/
  vitest-smoke.test.ts        # 基础冒烟
  document-utils.test.ts      # packages/shared 工具函数
  i18n.test.ts                # 国际化
  embed-api.test.ts           # embed postMessage API（initEmbedApi、消息路由、来源过滤）
  onlyoffice-editor.test.ts   # 编辑器生命周期（只读模式、requestSaveDocument、编辑器配置）
  document-converter.test.ts  # packages/converter（CSV、签名嗅探、zip 直通、错误码提示）
  docx-zip.test.ts            # OOXML zip 媒体提取/预处理
  sw-routing.test.ts          # sw.js 缓存策略路由（内含 DEPLOY_COUPLED 手抄副本；已有一条用例把副本与 sw.js 里的字面量钉在一起，漏改会红）
  sw-register.test.ts         # 落地页 SW 更新策略（直接 eval public/sw-register.js，不抄副本）
  agent-runtime / agent-tools / agent-editor-bridge / agent-ui-*   # agent 运行时、工具、编辑器桥、UI 状态
  agent-llm-{anthropic,openai,openai-format,gemini,ollama,webllm,keys}   # 各 LLM provider 适配
test/setup/vitest.ts          # 全局 mock：matchMedia、URL.createObjectURL、localStorage
```

覆盖率统计 `lib/**/*.ts` 与 `packages/*/src/**/*.ts`，排除类型声明。
全局门槛为 lines/functions/statements 80%、branches 75%；Agent 应用层、历史、shared、converter、agent-core 与 chat-ui
另有独立模块门槛。实际数字以 `pnpm run test:coverage` 为准。

开发与 Vitest 通过 `bin/workspace-aliases.mjs` 从 workspace 的 `exports` 派生源码别名，
避免读取旧 `dist`。生产构建继续使用编译包，并由 `bin/build.sh` 先重建。源码别名
必须精确匹配包入口与子路径；WebLLM 的开发 Worker 响应策略同时覆盖源码路径。

**注意事项：**

- `embed-api.ts` 有模块级 `initialized` 单例，测试需用 `vi.resetModules()` + 动态 `import()` 获取新实例
- 旧模块实例的 `window.message` 监听器在 `resetModules` 后仍残留，**不要用 `toHaveBeenCalledTimes` 断言次数**，改用 `toHaveBeenCalledWith` 匹配消息内容或用唯一 ID 定向检索
- `requestSaveDocument` 有内部超时状态，测试需配合 `vi.useFakeTimers()` + `vi.runAllTimers()` 清理

### E2E 测试（Playwright）

单一配置 `playwright.config.ts`（端口 4173，webServer 自动 build + preview，
不需要手动先 build；`E2E_PORT=<port>` 另起一套并隔离 `dist-e2e-<port>/` 与
`test-results-<port>/`，`E2E_BASE_URL=<站点>` 则不起本地服务、直接打线上）。
`test/e2e/` 现有 95 个 spec，下面先说三条主线，再给全量清单：

- `app-smoke.spec.ts` — 应用加载、PWA manifest 冒烟
- `embed-api.spec.ts` — embed postMessage 协议
- `embed-regression.spec.ts` — **真实编辑器回归**：通过 embed-demo.html 驱动
  真实编辑器 + 真实 x2t，用 SheetJS 在页面内生成/解析工作簿（仓库里不放二进制
  fixture），覆盖 v9 迁移期修过的每一类 bug：

- 多 sheet 工作簿 open-buffer 打开 + 保存往返数据完整（#113、#31）
- xlsx → PDF 导出（canvas 渲染管线，#28 / 错误码 80 的场景）
- CSV 打开 + 存回 CSV 内容一致（#13、#33）
- 只读打开：状态正确且仍可导出（#25、#87、#307；只读禁编辑不禁下载）
- 运行时只读切换：restriction 真实生效（iframe 内 `restrictions` 属性）、
  锁定期仍可导出、解锁后保存往返完整（#307）
- docx open-buffer 打开 + 存回 docx（页内零依赖手拼最小 OOXML zip，#113 直接钉死）
- PDF 打开：真实挂载 pdfeditor（断言 iframe URL 路由），页内手拼合法最小 PDF
- URL 插图后保存：产物 zip 含 media 条目且字节完整（守护 serverless image
  pipeline；此前该场景主线程永久卡死）

- `corpus.spec.ts` — **真实文档回归矩阵**（roadmap 方向零）：
  `CORPUS_DIR=<本地语料目录> pnpm run test:e2e:corpus`，可选
  `CORPUS_FILTER=<包含正则>` / `CORPUS_EXCLUDE=<排除正则>` /
  `CORPUS_LIMIT=<上限，截断会打印>` / `CORPUS_VISUAL=1`（L3：原始 vs 存回再
  打开的渲染逐像素比对）；每条用例结束即追加一行到
  `test-results/corpus-rows-<worker>.jsonl`，`node bin/corpus-report.mjs [dir]`
  合并出 JSON + markdown 表（含 L2 内容、L3 视觉、open/save p50/p95）；**CI 每周日**
  由 `.github/workflows/nightly-corpus.yml`
  拉 Apache POI test-data 公开语料跑同一套（红=信号非门禁，可
  workflow_dispatch 随时手动触发并指定 limit/filter）；对目录下每个 docx/doc/xlsx/xls/pptx/ppt/csv 走
  打开 → 监听致命弹窗/asc_onError → 编辑 → 保存 → 产物 sanity，输出汇总
  报告。语料留在测试机上不入库；未设 `CORPUS_DIR` 整套 skip，CI 保持绿。
  第一天就抓出 P0（非 ASCII 文件名导致 -82 打开失败 + 永久转圈），见
  docs/explorations/2026-08-15-corpus-campaign-day1-chinese-filename-bug.md。

**全量 spec 清单**（PR 档默认全跑；标 _opt-in_ 的靠环境变量开、进夜间）：

| 面向              | spec                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 站点 / 入口       | `app-smoke`、`main-site`（hero 打开 + Ctrl+S 下载）、`entry-paths`（`?file=` / `document:open-url` / `?open=local`）、`sw-warm`（SW 已控制页面）、`font-cache`（第二次打开字体全走缓存）、`editor-startup-payload`（启动脚本不含 agent 工具层与 PWA 安装组件）                                                                                                                                                                                                                           |
| embed 协议        | `embed-api`、`embed-regression`（真实编辑器主回归）、`embed-save-default`（裸 save 用文档自身格式）、`embed-dirty-state`（未保存标志：保存后的编辑要再报，docx/xlsx/pptx）、`embed-save-requested`（`?embedSave=1`：Ctrl+S / 工具栏 / 文件菜单保存都通知父页面且不下载；父页面不响应时下载副本；上传失败后可重试）                                                                                                                                                                       |
| 格式与内容        | `filename-matrix`、`format-parity`（docx/pptx 导出 PDF + 只读 + 运行时切换）、`resave-idempotence`、`xlsx-features`（合并/公式/2 万行）、`xlsx-panes`（冻结窗格/筛选）、`docx-features`（修订/页眉页脚）、`docx-ruby`（注音底文）、`comments`、`image-insert`、`csv-encoding`（GBK）、`html-as-xls`、`pdf-route`、`pdf-roundtrip`（打开/注释/存回/只读）                                                                                                                                 |
| 失败与守卫        | `open-failure`（-82 可见 + 保存快速拒绝，兼作 L0 自检）、`comment-bulk-actions`（守卫 8）、`wasm-memory`（守卫 14：x2t 跑在 worker 里、流式实例化、闲置后连堆一起回收）、`offline-seam`（vendor 的进程内服务端应答器 + x2t 的唯一接缝 + 跨 realm 安全）、`plugin-availability`（插件框架经 `editorConfig.plugins` 可达）、`font-picker-scroll`（字体列表滑到底不炸，#218）、`open-url-failure`（`?src=` 取不到文件时给的是本地化 toast 而不是 alert）、`bad-image-url-locale`（守卫 13） |
| 视觉 / 性能       | `visual-roundtrip`（无基线：原始 vs 存回再打开逐像素）、`slow-network` _opt-in_ `SLOW_NET=1`                                                                                                                                                                                                                                                                                                                                                                                             |
| 交互面（策略 §9） | `api-surface`（`API_SWEEP=1`）、`shortcut-surface`（`SHORTCUT_SWEEP=1`）、`monkey`（`MONKEY=1`）——PR 档 skip，**夜间 `sweeps` job** 跑；`ui-crawl`（`UI_CRAWL=1`）在夜间 `budgets` job                                                                                                                                                                                                                                                                                                   |
| 字体              | `font-substitution`（被替换的名字与背后的开源 family 指着同一位置，两次渲染逐像素相同）、`pdf-cjk-export`（纯中文文档导出 PDF 后墨迹不得消失——CFF 字体会让它变空白）                                                                                                                                                                                                                                                                                                                     |
| 本地历史          | `history-page`（分页/中文子串搜索/删除/清空/七天过期/首页披露）、`autosave-recovery`（真实编辑器：编辑→隐藏页面→快照→恢复条→存回；`?saved=` 刷新回同一篇；embed 不写历史）                                                                                                                                                                                                                                                                                                               |
| 真实语料          | `corpus` _opt-in_ `CORPUS_DIR=…`（见上）                                                                                                                                                                                                                                                                                                                                                                                                                                                 |

另有三套独立配置：`playwright.pages.config.ts`（`bin/build.sh` + `wrangler pages dev`，
复现 CF Pages 托管语义，CI job `e2e-pages`）、`playwright.browsers.config.ts`
（WebKit + Firefox，夜间）、`playwright.prod.config.ts`（打线上/preview，
`prod-smoke.yml` 与 PR 门禁 `preview-smoke.yml` 用）。

**夜间那个 workflow 有两档节奏，且没有新提交就整晚不跑**（`nightly-corpus.yml`
的 `gate` job，2026-08-25 起）：cross-browser + sweeps **每天**（它是本仓库唯一
的 WebKit/Firefox 覆盖，PR 门禁全是 Chromium），corpus 矩阵**每周日**（80 分钟，
而语料是静态的，变的是本仓库）；`workflow_dispatch` 无视这两个判断。判据是
HEAD 的提交时间，窗口各留一个周期加一小时的余量。**gate 本身每晚都跑**——安静
的夜晚也要留下一条 run 说明为什么安静，否则"没有 run"和"workflow 坏了"长得一样。
**cross-browser 那个 job 必须和 ci.yml 一样把 `@serial` 分成两趟**
（`--grep-invert "api surface|corpus|@serial"` + `--grep @serial --workers=1`）：
`sw-silent-update.spec.ts` 靠改写被服务的 `dist/sw.js` 来模拟一次部署，那是**整个
源站可见**的，跟别的 spec 并排跑会把它们的 worker 也换掉——2026-08-25 之前
`sw-warm` 读到 `runtime-e2e-next`、`sw-vendor-cache-first` 找不到自己刚种下的
哨兵，都是这个。两半必须成对，`workflow-contract.test.ts` 钉住。

`post()` 是 embed-demo 页面的协议包装（`public/embed-demo.html` 定义，多数 spec 靠它驱动
真实编辑器），声明在 `test/e2e/lib/embed-demo.d.ts` 里一份就够，**别再在 spec 里重抄**
——曾经 35 个 spec 各抄一遍同样的那一行。

**找编辑器所在的窗口用 `window.__ooFrames`，别再自己写遍历**（`test/e2e/lib/frames.ts`，
由 L0 fixture 在 **context** 上 `addInitScript` 注入——装在 page 上的话，spec 里
`context.newPage()` 开出来的第二个页面就没有，`save-to-file` 正好会踩）。`page.evaluate`
只运送它拿到的那一个函数，模块作用域的 helper 在浏览器里不存在，所以只能注入。
原语是 **`find(match) → Window | null`**（找窗口，不是找结果）：`false` / `0` 在这些问题里
是有意义的答案——`sw-warm` 问的是编辑器 frame 有没有 controller、`format-parity` 读的
restriction 可以是 0——按真值遍历会直接走过去。另有 `editor()` / `readyEditor()` 两个
常用快捷方式。2026-09-12 从 20 个 spec 里的 23 份手抄遍历收敛而来。

**L0 全局 fixture（`test/e2e/lib/l0.ts`，2026-08-15 起所有 spec 从它
导入 `test`/`expect`）**：自动把 `asc_onError`、厂商致命弹窗、编辑器 iframe
内的 `unhandledrejection`/`error`、pageerror、非白名单 console.error 判为
失败；预期错误须显式 `l0.expectAscError(id)` / `l0.allowFrameError(re)` /
`l0.allowConsole(re)`。`open-failure.spec.ts` 兼作 fixture 自检。
**E2E 跑道三坑（语料战役第 1～2 天全踩过，每个都把"成功"伪装成"超时"）**：

1. 投递字节禁止用 `page.route`——页面被 Service Worker 控制后 route 不
   生效、请求真打到 preview 拿回 SPA index.html；走 `setInputFiles` +
   `document:open-file` 或 `page.evaluate` 传入。2) 直接调 `asc_DownloadAs`
   前必须同时等 `isDocumentLoadComplete && isLoadFullApi`，否则 SDK 静默丢弃。
2. 在 `page.evaluate` 里给别的 frame 挂 `message` 监听时别用
   `instanceof ArrayBuffer`（跨 realm 恒 false）——在本窗口监听、用
   `Object.prototype.toString` 判型。任何"全灭"结果先怀疑跑道。

**这套用例的调试教训（2026-08-13）**：它在首次落地时就抓出两个只在
"全新浏览器 profile 首次访问" 下复现的生产级 bug（SharedWorker 拼写引擎挂起、
fetchFonts 字体竞态，修复见 `lib/onlyoffice-editor.ts` 的 `prepareEditorIframe`）。
本地调试时注意 **杀干净 4173 上的残留 preview 服务器**——Playwright 的
`reuseExistingServer` 会复用旧构建，让你调试一个根本没包含新代码的产物。
多个会话同机并行跑 E2E 时用 `E2E_PORT=4174 pnpm run test:e2e` 各占一个
端口——非默认端口会**同时隔离** `dist-e2e-<port>/` 与 `test-results-<port>/`
（Playwright 起跑会清空 outputDir、vite build 会重写 dist，两会话共用时互相
抹掉对方的产物与结果，表现为假的 `-24 LoadingScriptError` /
`ERR_CONNECTION_REFUSED` / 页面 60s 起不来 / 报告少行）。

**托管语义回归**（CI job `e2e-pages`，配置 `playwright.pages.config.ts`）：
`bin/build.sh` 真部署构建 + `wrangler pages dev` 服务 dist——复现 Cloudflare Pages
的 `index.html`→目录 308、`_headers`、`_redirects`。"本地 vite preview 全绿、
线上坏"的三条缺陷（PDF 被 308 卡在 vendor 加载器、字体目录无缓存头、慢链路
超时）都属于这一层；`test/unit/hosting-contract.test.ts` 钉住 `_headers` 关键
规则；`test/unit/landing-pages.test.ts` 钉住全部 SEO 落地页（public/**/*.html +
index.html）的 canonical/hreflang/JSON-LD/sitemap/双语互指契约——新增落地页必须
同时补 en+zh、sitemap、llms.txt、首页卡片，否则该测试先红。
**结构化数据是一张有 `@id` 的图，不是每页一份副本**（2026-08-23，学 apple.com）：
`Organization` / `WebSite` / `WebApplication` / `SoftwareSourceCode` 用固定 `@id`
（`/#organization` / `/#website` / `/#app` / `/#source`）每页重复出现并互相引用，
`WebPage` / `FAQPage` / `HowTo` / `BreadcrumbList` 用 `<页面 url>#webpage` 这类
页面级 id。**app 节点的 `url` 恒为站点根**，语言写在 `WebPage.inLanguage`；
改成当前页 URL 就等于宣称七种语言是七个产品。文档页只发 app 的 stub（`appStub()`），
落地页才发完整节点。上面那个测试会拒绝重复 `@id` 与解析不到定义的 `@id` 引用。
**作者是站外的同一个人**（2026-10-28）：`WebSite` 与完整 app 节点的 `author` / `publisher` 都引用
`https://chaxus.com/#person`，Person 节点每页定义一次；`@id` / `name` / `url` 必须和 chaxus.com、
ran 写的逐字一致（它们靠 `@id` 合并），唯一来源是 `bin/pages/constants.mjs` 的 `AUTHOR`。
页脚的 `rel="author"` 链接 zh-CN 指 `chaxus.com/zh/`、其余指英文根。
见 docs/explorations/2026-08-23-entity-graph-from-apple.md。**线上冒烟** `.github/workflows/prod-smoke.yml`：每次 push main 等部署
上线后即跑 + 每日；`E2E_BASE_URL=<站点>` 可把任意 spec 打到部署站。CF 面板里
的 Cache Rules 等不在仓库、CI 复现不了，只能靠冒烟兜底。

**Docker 镜像回归**（`pnpm run test:e2e:docker`，配置
`playwright.docker.config.ts`）：构建生产镜像后把同一套 test/e2e 全部 spec
跑在容器（static-web-server）上，证明镜像端到端可用——正是这条链路抓出了
"Dockerfile 缺 workspace manifest、安装必挂"的问题（CI 原本只查 compose
config 和 hadolint，从不真正 build）。容器由 `bin/test-e2e-docker.sh` 前后
强制清理，绝不复用（残留容器会静默服务陈旧镜像）。镜像的缓存契约在根目录
`sws.toml`（static-web-server 不读 `_headers`，默认按扩展名给 HTML 1 天、
`.js/.css` 1 年且都不校验——自托管用户重拉镜像后浏览器仍跑旧 bundle，
issue #144 第二轮就栽在这里）；改 `_headers` 时必须同步改它，
`test/unit/hosting-contract.test.ts` + `test/e2e/docker-cache-headers.spec.ts`
（`E2E_DOCKER=1`）钉死两边。

E2E 在 CI 中依赖 `lint` job 成功后才运行（`needs: lint`）。

---

## CI 流程（.github/workflows/ci.yml）

触发条件：push/PR 到 main/master。**所有 job 一起起跑，e2e 不等 lint**——lint
只有 1 min，但等它整个 job 结束会在每个 PR 的关键路径上白加 ~90s；仓库是公开
的，runner 免费，lint 红的那次多跑一轮 e2e 比多推一次 commit 划算。

三套 E2E 跑的是**同一批 ~95 个用例**，只是服务器不同（vite preview / 生产镜像 /
wrangler pages dev），这是整个 workflow 的全部成本（install + vite build +
docker build 加起来不到 2 min）。所以每套都用 matrix 切成 **3 个分片**，再由一个
汇总 job 顶着分支保护要求的检查名：

| 分片 job              | 汇总 job（= 必需检查名）                       | 分片耗时    | timeout |
| --------------------- | ---------------------------------------------- | ----------- | ------- |
| `lint`（不分片）      | `lint` → Lint and Validate                     | ~1 min      | 15 min  |
| `e2e-shard` ×3        | `e2e` → E2E                                    | 2.4~4 min   | 20 min  |
| `e2e-docker-shard` ×3 | `e2e-docker` → E2E (Docker image)              | 3.3~4.6 min | 25 min  |
| `e2e-pages-shard` ×5  | `e2e-pages` → E2E (Cloudflare Pages semantics) | ~4.5 min    | 30 min  |

pages 切 5 片而不是 3 片：它单 worker、最慢，是关键路径；但每片还要付 ~2 min
的 `build.sh` + wrangler 启动固定成本，再往上切收益就被这块吃掉了。

**分片而不是加 workers**：runner 只有 4 核、每个 worker 拖一个 WASM 编辑器进程，
而 pages 那套是**故意**单 worker 的（并发下 workerd 会被大文件 abort 打崩，见
`playwright.pages.config.ts`）。分片不动任何一套自己的并发语义。

**时序预算用例走第二趟**：打了 `@serial` 标签的用例（目前只有 open-retry 的
"font system costs a fraction of a second"）从分片的并行那趟里 `--grep-invert`
掉，再由同一个 job 用 `--workers=1` 独占跑一趟。原因是实测：四个 WASM 编辑器
抢四个核时，字体系统就绪要 3400 ms，而断言的边界是 2 s——挂的是机器负载，不是
被测代码。三个分片各跑一遍这趟（每个分片是独立 VM，所以确实独占；一条用例几秒，
且刻意不分片），保持分片彼此对称。Pages 与 Docker 两套是**托管语义**回归，
`--grep-invert @serial` 直接不测时序（在 wrangler / 容器里重测只增噪声）。
两半必须成对存在：少了 `--grep-invert` 预算就又去和三个编辑器抢核，少了第二趟
则**没有任何东西再测它、而且套件照样全绿**——`test/unit/workflow-contract.test.ts`
把这对钉在一起了。

**改分片数要同时改两处**：matrix 的 `shard: [...]` 与命令里 `--shard=N/M` 的 M。
对不上会静默少跑一批用例还报绿——`test/unit/workflow-contract.test.ts` 把两个
数字钉在一起了。

**docker 分片必须直接 `sh ./bin/test-e2e-docker.sh --shard=…`**，不能走
`pnpm run test:e2e:docker -- --shard=…`：pnpm 会把参数吃掉，三个分片各自跑完整
套件、全绿、分片等于没做（实测，见探索文档）。

**lint job（串行步骤）：** setup（见下）→ `format:check` → `lint:ts` →
`test:coverage` → `docker compose config --quiet` → hadolint。
**e2e 分片 job：** setup（含 chromium）→ 各自带 `--shard` 的测试命令 → 失败时
上传 `playwright-report*-<分片号>/` artifact。
**汇总 job：** `if: always()`，`needs.<分片 job>.result != success` 就退 1。

**共用 setup（`.github/actions/setup`）**：pnpm + Node `lts/*` + pnpm 缓存 +
`pnpm install --frozen-lockfile`，`browsers:` 入参非空时再装 Playwright 浏览器。
全部 8 个 workflow 共用它，别在 workflow 里重新内联这几步——
`test/unit/workflow-contract.test.ts` 会拦下来。

**为什么浏览器安装要包一层脚本**：`playwright install --with-deps` 会调
apt-get，而 hosted runner 上的 apt 有过**拉完 release 索引后彻底停住、一个字节
不动**的表现——2026-08-18 一天之内四次 CI 被 GitHub 的 6 小时 job 上限杀掉，
每次挂在不同的 job（三个 e2e job 跑的是同一步，谁中枪是随机的），每次都要人工
重跑。apt 自身没有总时长上限，所以 `.github/scripts/install-playwright.sh` 给
每次尝试套 `timeout` 并重试，重试前清掉被杀的 apt 留下的锁；浏览器二进制
按"发行版 + 架构 + Playwright 版本号"进 `actions/cache`（Playwright 每个 Ubuntu 版本一套构建，2026-11-03 漏了发行版，26.04 的机器取回 24.04 的 WebKit 起不来），命中时只跑 `install-deps`。

**缓存命中时直接不跑 apt**（2026-08-19 起）。读健康 run 的日志才看清 `install-deps`
到底在干什么：Chromium 要的库（libnss3 / libgbm1 / libasound2t64 / libcairo2 …）
**全部 already the newest version**，runner 镜像本来就带；它真正装的只有 **21.1 MB
字体**（fonts-wqy-zenhei / fonts-ipafont-gothic / fonts-unifont / fonts-freefont-ttf /
fonts-tlwg-loma-otf / xfonts-encodings）。而本项目的渲染不经过系统字体——编辑器用自带的
XOR 字体 catalog（`public/fonts/`）、PDF 走 `PDF_FONT_MANIFEST`、落地页用 vendored
Geist woff2；视觉用例比的是"同一浏览器里的原始 vs 存回"，缺字形也是两侧同样缺。

所以那是**每个 job 在全新 VM 上，为没人读的字体，向 Ubuntu 源发一次网络请求**。11 个
job 就是一轮 run 掷 11 次骰子，而骰子是歪的：runner 首选的 `azure.archive.ubuntu.com`
返回 `Ign:`，退回公网 archive 后整个停摆（`noble-security InRelease` 之后零字节）。
本周四个 job 因此被 6 小时上限杀掉，加固之后又有两次各烧 17 分钟。

现在缓存命中直接 `exit 0`（连 apt 配置都不写）；`PLAYWRIGHT_INSTALL_DEPS=true` 是逃生
出口，会把 apt 放回来但只试 1 次 120s、失败仅告警。**冷缓存路径不变**（3 × 300s、失败
判死）——那时候没有浏览器可跑，且它本来就要从 Playwright CDN 下载。

**并发**：PR 收到新 push 时旧 run 直接取消（`cancel-in-progress` 只对
`pull_request` 生效）；push 到 main 的 run 永不取消——那是部署和线上冒烟要判定
的提交。

**`e2e-pages` 的 wrangler 由 `bin/serve-pages-dev.sh` 起**：它固定
`--compatibility-date`（不传的话 wrangler 取**今天**，而随附的 workerd 只支持到
它自己的发布日——2026-08-19 当天所有分支连同 main 全线变红），并且重启循环会
放弃（活不过 10s 视为没起来，连续 3 次带真实错误退出，否则启动错误会被无限
重试成一句无用的 `Timed out waiting 300000ms from config.webServer`）。见
docs/explorations/2026-08-19-wrangler-compat-date-timebomb.md。

**约定**：新增 workflow / job 必须带 `timeout-minutes`，浏览器安装必须走共用
action，wrangler 必须经 `bin/serve-pages-dev.sh` 起，分片数与 `--shard` 分母必须
一致，三个汇总 job 的名字不能改。全部由 `test/unit/workflow-contract.test.ts`
钉死。详见 docs/explorations/2026-08-19-ci-workflow-hardening.md 与
docs/explorations/2026-08-19-ci-e2e-sharding.md。

---

## 多语言（站点 7 种，2026-08-23 起）

站点语言 = `SHELL_LOCALES`（`packages/shared/src/i18n.ts`）= `bin/pages/locales.mjs` 的
`LOCALES` = `content/<locale>/` 目录 = README 里写的数字。**四处必须一致**，因为它们
描述的是同一件事：用户在语言菜单里选了什么，页面、应用 UI、编辑器 vendor 就都是什么。

- 加一种语言 = 加一个 `content/<locale>/` 目录（18 个落地页 markdown + `home.json` +
  `help.md`）+ `LOCALES` 一行 + `UI` 表一段 + sitemap/llms.txt 的镜像行。**代码不用改。**
  `test/unit/landing-pages.test.ts` 从路由推导 locale，不需要跟着改。
- **首页的编辑器链接必须带 `?locale=`**（`renderHome` 的 `editor()`）。app 的 i18n 先读
  URL 再读 cookie/localStorage/navigator.language，所以这是"站点是日语"与"编辑器是日语"
  之间唯一的那根线。同一处用例钉住。
- **加语言前先确认 vendor 有对应的语言包**（`public/web-apps/apps/*/main/locale/`，45 个）。
  波斯语就是栽在这里：站点译文齐了，`fa` 不在 vendor 里，编辑器工具栏只能退回英文——
  于是 2026-08-23 把 `fa` 整表从 i18n 删掉，`RTL_LANGUAGES` 留成空数组（机制保留）。
- **RTL 还没有做**：`landing.css` / `home.css` / `history.css` / `base.css` 里仍有 31 处
  `padding-left` 这类物理属性。真要上 ar/he/ur，先把它们换成逻辑属性，再谈翻译。

---

## 代码规范

- **注释与代码内字符串一律英文**：主体语言是英文，包括行内注释、JSDoc、`it()` /
  `describe()` 测试标题、以及代码里拼出来的 UI 文案。标点也用 ASCII（`(` 而不是 `（`）。
  中文只允许出现在这几处：`packages/shared/src/i18n.ts` 的 zh-CN 词条、
  `public/zh-CN/**` 的中文落地页、语言切换器里的 `中文` 自称标签、双语 `public/404.html`
  的那一行，以及 `docs/**` 与本文件。共用页面（如 `public/embed-demo.html`，英文和中文落地页
  都链到它）必须用英文。复查见
  [docs/explorations/2026-07-25-english-first-comments.md](docs/explorations/2026-07-25-english-first-comments.md)。
- **Lint**：oxlint（规则见 `.oxlintrc.json`）+ TypeScript 6 严格模式。
  **`lint:ts` 带 `--deny-warnings`**——oxlint 对 warning 退 0，不加这个参数它等于没跑
  （2026-09-12 一天里混进两个 warning 谁都没发现）。`.oxlintrc.json` 的 ignore **只排除
  vendor 那几棵树**（`public/sdkjs/**` / `public/web-apps/**` / `public/fonts/**` 等），不要
  改回整个 `public/**`：`sw.js`（500 行路由，决定一次部署能不能到达用户）、`sw-register.js`、
  `landing-prefetch.js`、`open-local.js` 都是我们自己写的、随部署变化的脚本。两条都由
  `test/unit/workflow-contract.test.ts` 钉住。
- **格式化**：prettier（配置见 `.prettierrc.json`）
- **TypeScript**：`strict: true`，`noImplicitAny: true`，目标 ESNext，模块解析 bundler
- `baseUrl` 已移除（TypeScript 6 废弃），路径别名使用 `paths` + `@/*` 前缀
- CSS 副作用导入需在 `types/assets.d.ts` 中有 `declare module '*.css' {}`
- **隐私红线（仓库是公开的，任何入库文件都受此约束）**：代码、文档、测试、
  脚本、commit 信息中一律不得出现——
  1. 本机绝对路径或家目录路径（`/Users/<用户名>/...`、`~/Desktop/...` 等），
     写文档需要举例时用 `<本地路径>` 占位或仓库相对路径；
  2. 机器用户名、个人邮箱、任何凭据；
  3. 第三方个人的姓名、网名、社交账号、个人仓库名——引用第三方来源用中性
     描述（如"第三方编译的离线包"），不点名到人；
     例外：`chaxus` / `ranuts` 作为项目所有者的公开 GitHub handle、组织名及其
     公开仓库（chaxus/ran 等）可以出现。发现存量泄露：清理正文并在
     docs/explorations/ 记录；git 历史中的残留默认不重写（除非泄露凭据）。

---

## ran 生态优先（ranui / ranuts / builder）

本项目属于 chaxus 的 `ran` 生态（edit.chaxus.com / @ranui/preview / ran.chaxus.com）。写 UI 或工具逻辑时，**优先复用生态自有能力，不要手写重复实现**：

- **组件优先用 ranui**：`r-button` / `r-card` / `r-icon`（含 `name="github"`）/ `r-link` / `r-input` / `r-modal` / `r-select` / `r-tab` 等，`import 'ranui/<name>'` 注册；已装版本的导出以 `node_modules/ranui/dist` 为准。跨 Shadow DOM 定制样式用 `::part`（见 `styles/base.css` 里的 `r-button::part(...)`）。
- **DOM 构造优先用 ranui builder**：`import { Div, View, ButtonBuilder } from 'ranui/builder'`（`lib/ui.ts` 已在用），不要用成堆 `document.createElement` 拼装。
- **设计 token 用 ranui**：颜色/字体/圆角/阴影/暗色统一走 `--ran-*`（`public/ran-tokens.css`，由 `bin/build.sh` 从 `ranui/dist/ranui.css` 同步），不要另造调色板；落地页样式即基于此。
- **工具函数优先用 ranuts**：`import { ... } from 'ranuts/utils'`（如 `getAllQueryString`、`createObjectURL`、`createSignal`），不要重复造轮子。
  二进制/文件相关的通用能力 0.4.0-alpha.5 起也在 ranuts：`createZip` / `readZipEntries` /
  `readZipEntry`（zip 读写）、`bytesToBase64` / `base64ToBytes`（分块，避免大文件
  RangeError）、`fetchMaybeGzip` / `gunzipMaybe`、`isZipContainer` / `isHtmlDocument`
  （字节嗅探）、`decodeTextBytes`（BOM→utf-8→gb18030→latin1）、`saveFileToDisk`
  （File System Access + 锚点兜底）——本仓 converter 与 E2E fixture 已全部改用它们。
- **反向改生态**：发现 ranui / ranuts 能力不够用时，去改它们的源仓库 `chaxus/ran`，把能力沉淀回生态供三处共享，而不是在本项目里堆 workaround。

---

## 重要约定

1. **不锁定工具版本**：CI 中 pnpm 用 `latest`，Node 用 `lts/*`，保持自动跟随最新
2. **SW 两个版本戳，别混用**（这是"部署能不能自己生效"的开关）：`CACHE_VERSION`
   是构建时间戳，只用来命名 **core cache**（HTML/壳，走 network-first，删了无害）；
   `VENDOR_VERSION` 是 **vendor 树内容哈希**（`bin/build.sh` 在 `$DIST_DIR` **里面**对
   `{sdkjs,web-apps,fonts}` 排序后逐文件内容哈希再总哈希，约 1.8s／2610 文件／
   616 MB，含我们塞在 vendor 里的补丁如 `x2t_helper.js`），用来命名 **runtime cache**。
   `cd "$DIST_DIR"` 那步不是讲究：`shasum` 把路径打印在摘要旁边，从外面哈希会把
   输出目录名折进戳里，同一棵树构建到 `dist-e2e-4174/` 与 `dist/` 就成了两个名字。
   因为 `activate()` 会删掉名字不匹配的所有 cache，**runtime cache 一旦按构建戳命名，
   每次部署都等于要抽走上一版的引擎资源**，于是每次部署都必须走协调、谁都没协调成，
   用户就一直跑旧代码（#144）。按内容命名之后：改了 app 代码但没动 vendor 的部署
   共用同一个 runtime cache、删不掉任何东西，install 里直接 `skipWaiting()` 立即接管
   （判据 `wouldDiscardVendorAssets`）。
   **这个判据看的是别的 runtime cache 里有没有真的 vendor 条目，不是看名字**，
   两个方向都会错：落地页自己也会往 runtime cache 里写东西（指纹化的 token CSS、
   Geist 字体表、`open-local.js`、`landing-prefetch.js`），而 `pruneAppAssets`
   只清条目不删 cache，于是"只看过落地页"的访客留下一个空壳，按名字判就是永久
   "有 vendor 资产要丢"；反过来，**引入这套命名的那次部署**，旧 cache 还叫构建戳，
   名字必然不同——而那正是 `sw-register.js` 的 `CLIENT_COUNT` 握手也必然失效的
   同一次部署（要问的旧 worker 从没带过 handler）。两条路一起哑掉，#144 的修复就
   发不出去。改这两个戳的命名前先读
   docs/explorations/2026-08-20-service-worker-update-never-promoted.md。
   **代价是 runtime cache 不再有人清空**，所以两处补偿，缺一处就会把它保护的
   东西反过来淘汰掉：`activate()` 结束时 `pruneAppAssets()` 删掉 cache 里所有
   非 vendor 条目（`/assets/<hash>` 属于刚退场的那个构建，永远不会再被请求，
   否则一次次部署堆到 `MAX_RUNTIME_ITEMS`）；`limitCacheSize` 淘汰时优先挑非
   vendor 条目，而不是 `keys[0]`——`keys()` 按写入顺序，`keys[0]` 恰好是首次
   打开时取的 vendor 树（x2t.wasm.gz、字体 catalog），正是 cache-first 分支要
   保的那几 MB。`VENDOR_ASSET` 的目录列表必须与 `bin/build.sh` 参与
   `VENDOR_VERSION` 的目录一致（`sw-update.test.ts` 钉住）。
   **`pruneAppAssets` 只在本 scope 没有打开的窗口时才扫**（`clients.matchAll`
   带 `includeUncontrolled`）：vendor 未变的部署现在 install 就接管，`activate()`
   是在活页面底下跑的，而开着文档的编辑器页刻意不 reload——把它的
   `/assets/<hash>` 删掉就是删掉世上最后一份（新部署不再提供退场构建的文件名），
   它之后的惰性 `import()`（agent 面板、pending-open 交接）只会走到 404 分支。
   等待没有代价：期间由 `limitCacheSize` 按"vendor 最后淘汰"顶着，下一次没有窗口
   的激活再清。**`activate()` 删陈旧 runtime cache 前会再问一次**
   （`holdsVendorAssetsForOpenWindow`）：`wouldDiscardVendorAssets` 是 install 时
   求值的，而 vendor 未变的部署 activate 跑在活页面底下——这中间旧构建的页面
   可能刚写进第一批 vendor 条目，删掉就是那条判据要防的混版；没有窗口时照删。
3. **SW 更新策略分两侧，缺一侧就发不出去**（vendor 真变了时的慢路）：`sw.js` 在
   vendor 变更时不会自行 `skipWaiting()`（激活会删掉上一版 vendor 缓存，而仍在跑旧版的
   页面之后惰性加载的 sdk-all.js / x2t.wasm.gz / 字体就会与旧会话混版）。此时必须有人
   主动请求切换：
   **落地页**（`/` 与 `/zh-CN/`，见 `public/sw-register.js`）负责提升等待中的
   worker，**编辑器页**（`lib/sw-update.ts`）只在没有文档打开时提升。
   2026-08-16 路由拆分把 `/` 变成不带 bundle 的静态页之后，提升逻辑只剩编辑器页，
   而那里打开流程排在 SW 注册**之前**，`hasOpenDocument()` 永远为真——于是正常
   使用下等待中的 worker **从不被提升**，用户要关掉本站所有标签页才会拿到新版
   （`/zh-CN/` 当时连 worker 都没注册）。落地页提升前会经 `CLIENT_COUNT` 问
   active worker "有没有编辑器窗口开着"（回答带 `count` 与 `editors`，后者按
   `/editor` 路径数），只有 `editors === 0` 才提升，以免把另一个开着文档的
   标签页的缓存删掉。**判据是编辑器窗口、不是窗口总数**：另一个落地页标签没有
   任何会被激活毁掉的会话，按"是不是唯一窗口"判会让习惯常开两个标签页的人永远
   拿不到新版本。旧 worker 的回答里没有 `editors`，那种情况回落到旧判据。**新增落地页要带上 `sw-register.js`**；它属于"固定名、随
   部署变化"的文件，必须同时进 `_headers` 的 no-cache 组与 `sw.js` 的
   `DEPLOY_COUPLED`（由 `hosting-contract.test.ts` / `sw-routing.test.ts` 钉住）。
   `open-local.js` / `landing-prefetch.js` 同理，2026-08-20 起补齐——它们从路由
   拆分起一直漏在 SWR 上，改这两个文件的部署，落地页会一直跑旧的那份。
   **controllerchange 的 reload 判据只有两条：是不是新构建 + 有没有未保存改动**
   （2026-08-23）。激活新 worker 会终止旧 worker，它手上 in-flight 的 fetch 全部失败——
   其中就有编辑器 iframe 自己的文档请求，没人重试，标签页永远白屏；拒绝刷新撤不回那次
   交接。所以**别把"有没有文档打开"加回判据**。但也**别只按"换了就刷"**：controller
   变更是常态（厂商 worker 的来回切换让我们的 sw.js 在普通加载里就被重装并 waiting，
   浏览器下一次导航自己激活它），实测一次普通 reload 之后 80ms 就换人，无差别刷新会把
   `sw-vendor-cache-first` 打成 `Execution context was destroyed`。新构建的判据是
   `isUnseenBuild`，**缓存名快照必须在启动时取**（交接时再读，新 worker 已经建好自己的
   那个了）。另有 `documentIsExpected`（`?new=` / `?file=` / `?src=` / `?open=` /
   `?saved=` / `?embed=`）：正在开文档的页面**不要提升**。**别去改 `sw.js` 的 install
   让它对同一构建不接管**——试过，本地证不出必要性，却会让"回滚到本机跑过的构建"不再
   自动投递。见
   docs/explorations/2026-08-23-promotion-without-reload-blank-editor.md。
   落地页那侧的提升要覆盖三种到达方式：已经 `waiting`、`installing` 中途、
   以及 `updatefound` 时已经 `installed`（`statechange` 只报此后的迁移，
   漏掉这一支等于整页生命周期内再没人提升它）。
   **第三条路（2026-08-22 起）：静默自愈**。前两条都到不了"直接进 /editor 且一直开着
   文档"的用户——他们刷新只会再拿到旧构建，被 revert 的版本因此在用户屏幕上留了一天
   （而它引用的字体已被删除，表现为乱码）。`healStaleController()`（`lib/sw-update.ts`）
   在启动时把这类标签页悄悄换过去：等待中的 worker 是我们自己的、且是这台浏览器没跑过
   的构建，就 skipWaiting 并 reload 一次。**每个标签页只做一次**（sessionStorage），
   **有未保存改动时不做**，不弹任何提示（用户明确要求别打扰）。可行的前提是导航
   network-first——卡住的标签页跑的其实已经是新 bundle。
   **判据是"本地有没有那个构建的运行时缓存"，不是"问当前 worker 它是谁"**：问过一版，
   并发下对方 1s 内回不上来，沉默被当成"它旧了"，页面自己刷新，E2E 稳定挂 2 条。
   缓存名是 `document-editor-runtime-<vendorVersion>`，找不到同名的才算新构建；问不到
   或本地还没有运行时缓存，一律不动。检测用 `onWaitingWorker()`，覆盖那三种到达方式。
   **注意"有 worker 在等"不等于"有新版本"**：厂商的编辑器 iframe 会往同一个 scope
   注册它自己的 worker（`/document_editor_service_worker.js`，本仓库是空 stub），
   一个 scope 只有一个 registration，于是脚本在我们的 sw.js 与它之间来回换，`waiting`
   几乎永远非空。两处都据此加了判断：**提升前比对脚本 URL**（不是自己的就不碰——
   否则会把整个源站交给那个空 worker，vendor 树不再 cache-first，编辑器可能直接加载
   失败），**提示前比对构建**（`isNewerBuild()` 用 `VERSION` 消息问两端的
   `vendorVersion`，不同才算新版本；vendor 没变的部署压根不会等待）。见
   docs/explorations/2026-08-22-stale-build-and-panel-flash.md。
   见 docs/explorations/2026-08-20-service-worker-update-never-promoted.md。
4. **站点页面统一 ran 设计体系**：所有用户可见页面（落地页、demo 页如
   `public/embed-demo.html`、404 等）必须使用 ranui 组件/设计 token
   （`--ran-*`）与 ranuts 工具，不允许手写游离于设计体系外的样式。
   demo 页也是产品门面，风格必须与主站一致。
   **版式只有两档宽度**（宽版 1152 / 读式 720），**由布局形态决定用哪档、不由页面
   类型决定**——需要横向比较属性的表格/卡片网格用宽版，竖向找目标的列表用读式
   （`/history` 就是后者：按"它是列表页"归到 1152 时实测每行有 236px 死空隙）；
   **正文行宽 45–75 字符**（用 `max-width: 60–72ch` 限制段落，不是限制容器）、
   **内容页有顶栏 + 页脚，应用页有顶栏无页脚**（`/history`、`/embed-demo` 属后者）、
   **顶栏页脚只有一份样式**（`landing.css`，页面复用其类名而不是抄数值）。取值与业界依据见
   [docs/design-system.md](docs/design-system.md)，`node bin/design-audit.mjs <baseUrl>`
   渲染所有页面打印这些数字，`test/unit/design-contract.test.ts` 把宽度与顶栏钉死。
5. **用例固化制度（2026-08-15 起）**：每个缺陷修复与新功能必须附带
   对应的自动化用例（E2E 优先），否则不算完成；回归类用例优先使用
   真实复杂度语料而非手拼最小文档——合成文档全绿曾两次掩盖真实文档
   的致命问题（插图保存假死、真实 PPTX 编辑报错）。CHANGELOG.md 随
   用户可感知的改动同步更新。
   **新用例必须做反向验证（2026-08-18 起）**：临时去掉/禁用本次修复，
   跑一遍新用例，**确认它变红**，再恢复修复。绿着的用例不等于测到了
   修复——2026-08-18 一天内两次踩到：`installViewportFollow` 的首版用例
   在没有该修复时同样全绿（它其实被另一处改动覆盖了），`layout.rightMenu`
   单向失效的用例也是宽屏挂载、根本走不到出问题的分支。反向验证的结论
   （"去掉 X 后用例 Y 变红"）写进 PR 说明与 docs/explorations 记录。
6. **本地历史（自动保存恢复点，2026-08-22 起）**：定位是 AutoRecover 而**不是** AutoSave——
   快照只进本机 IndexedDB，永远不动用户磁盘上的文件，也**不清除未保存提示**（只有真正导出到
   磁盘才清）。四条硬约束，改这块前先读
   docs/explorations/2026-08-22-autosave-history-implementation.md：
   1. **身份是 `?saved=<id>`，不是文件名**。会话在挂载前 mint id 并写进地址栏；按标题复用行
      会把无关文档的历史合并（每个新建空文档都叫 `New_Document.docx`）。一行 = 一次编辑会话；
      只打开不编辑不留行（行由第一次快照创建）。
   2. **七天自动清除**，从 `max(updatedAt, lastOpenedAt)` 起算，在启动、每次写快照、
      打开历史页三处清扫——只在历史页清扫等于没有清扫。这个窗口是对用户的承诺，
      写在首页 HTML（不是脚本生成）与历史页每一行的倒计时里，改数字要三处一起改。
   3. **不能自己调 `asc_DownloadAs`**：没有 in-flight 请求时 `routeSavedFile` 会直接把
      字节存到磁盘（用户会收到一堆莫名下载）。一律走 `requestSaveDocument`，
      被用户的保存占用时跳过这一拍。
   4. **embed 模式与只读一律不写**；两个标签页开同一 id 由 Web Locks 互斥，拿不到锁的那个
      不写快照（否则两边轮流覆盖，比没有历史更糟）。
   5. **保存优先写回文档自己的文件**（`lib/save-target.ts`，仅 Chromium）：第一次保存选文件，
      句柄按 docId 存进 `handles` store，之后静默写回。任何异常（文件被移走、权限被拒、
      浏览器没这个 API）都回落到下载，并**忘掉句柄**——那既是容错也是"另存为"的出口。
      注意保存到磁盘会清掉未保存脏位，所以之后不再产生快照，直到用户又编辑。
      `?saved=` 用查询参数而不是路径段：这个 id 指的是**某台设备上某个浏览器里的一行记录**，
      放进路径会让它看起来可分享，而收到链接的人只会打开一个空编辑器。
      节拍是 90s 间隔 + 2s 空闲 + 脏位三重条件，另加 `visibilitychange → hidden` 补一刀
      （`beforeunload` 里发起导出来不及）。**E2E 等快照的窗口必须小于 90s**，否则周期 tick
      会替你把用例变绿，测不到它声称测的分支（踩过）。
7. **循环依赖处理**：靠窄注入打破环——`setUICallbacks`（`document.ts` ↔ `ui.ts`）、`setEventUICallbacks`（`events.ts`）、`setOpenRunner`（`open-failure.ts` ↔ 门面）、`setDiskWriter` / `setSavedToDiskListener`（`save-stream.ts` ↔ history）。converter 已拆到 `@ranuts/converter`，不再需要旧的 `setConverterCallbacks`
8. **编辑器操作队列**：`createEditorInstance` 内部有 `editorOperationQueue`，防止并发创建/销毁编辑器
9. **.claude/ 目录**：已加入 `.gitignore`，不提交本地 Claude Code 配置
10. **ONLYOFFICE 署名不许再动（2026-08-23）**：本站是 ONLYOFFICE 的衍生作品，vendor
    的 AGPL 头附了第 7 条附加条款——**7(b) 必须保留原产品 logo**、**7(e) 不授予任何
    商标权利**。曾经两处都被当成"界面净化"去掉了（`guards/chrome.ts` 隐藏
    `#header-logo`、DocEditor 配置 `customization.about: false`），界面上一处标识都不剩。
    现在：header logo 与 About 面板都保留，守卫 12（`guards/about-source.ts`）往 About
    面板追加"非官方产品 + 源码地址"（AGPL §13），7 种语言的两个页脚都有商标声明，根目录
    `NOTICE` 存条款原文、vendor 版本与我们对 vendor 树的全部改动（§5(a) 要求）。
    `test/unit/branding-notice.test.ts` 与 `test/e2e/vendor-branding.spec.ts` 钉死；
    改 vendor 版本后要核对 NOTICE 里的引文与版本号。见
    docs/explorations/2026-08-23-onlyoffice-attribution-agpl-section-7.md。

---

## 技术方向评估

### WebMCP（浏览器 Agent 工具）— 已实现，见 `lib/web-mcp.ts`

**状态：已上线**（2026-08-16 接入，2026-08-21 补齐）。本节曾长期写着"暂缓实现"，
与代码不符，已更正。

WebMCP 让页面向浏览器内的 AI Agent 注册结构化工具，Agent 直接调用而不必去
"看"和"点"界面。本站是典型的动词站点（打开 / 转换 / 导出 / 预览），而
`embed-api.ts` 早就把这些动词定义成了消息协议，所以适配层很薄——同一批内部函数
换一个出口。

**7 个工具**（顺序即分组：打开 → 新建 → 导出 → 读取 → 模式 → 状态）：

| 工具                   | 说明                                               |
| ---------------------- | -------------------------------------------------- |
| `open_document_url`    | 从 URL 打开（浏览器自己 fetch，不上传）            |
| `open_document_buffer` | 从 base64 字节打开                                 |
| `create_document`      | 新建空白 document / spreadsheet / presentation     |
| `save_document`        | 导出，可转格式；返回 blob URL（小文件附 data URL） |
| `get_document_text`    | 读取正文，让 Agent 不必导出就能回答内容问题        |
| `set_readonly`         | 运行时切只读                                       |
| `get_document_state`   | 是否有文档、文件名、只读状态                       |

**几条约束，改这块前必须知道**：

1. **只在顶层窗口注册**。跨域 iframe 需要父页面加 `allow="tools"`，与 embed
   场景冲突，所以 `initWebMcp` 检测到自己在 frame 里就直接返回空。
   `webmcp.spec.ts` 有用例钉死。
2. **结果必须可 JSON 序列化**。`save_document` 因此返回 blob URL 而不是 File；
   小于 `INLINE_DATA_URL_MAX_BYTES`（2 MB）时附带 data URL，因为 Agent 不一定
   读得了 blob:。
3. **API 位置在迁移中**：2026-07 从 `navigator.modelContext` 移到
   `document.modelContext`，`findModelContext` 两处都探。所有 WebMCP 特有的形状
   都关在这一个文件里，将来规范再变只改这里。
4. **格式清单必须派生，不能手写**。`OPENABLE_EXTENSIONS` 从
   `DOCUMENT_TYPE_MAP` 算出来——手写的那版曾经落后于引擎，Agent 被告知
   odt/ods/odp/rtf/txt 不支持，而引擎一直读得了。单测钉死两者相等。
5. **工具层是共用的**。`get_document_text` 直接复用
   `lib/agent-plugin/tools.ts` 的实现（`@ranuts/agent-core` 的类型注释里写明
   工具是 transport-agnostic 的），不要在 web-mcp 里另写一份。
   但 `tools.ts` 自己会拉进整层 agent 工具和 `marked`，所以 web-mcp 只在 handler 里
   `import()` 它——改回顶层 import 会让每次打开编辑器多下 ~107 KB，
   `editor-startup-payload.spec.ts` 会红。

**已知缺口（实测 v9，见 docs/explorations/2026-08-21-webmcp-completion.md）**：
引擎只对文字文档提供全文读取，表格和演示文稿返回空字符串。空字符串是有歧义的
（"文档是空的"和"读不出来"长得一样），所以 `get_document_text` 对非 word 文档
显式返回 `supported: false` 加一句改用 `save_document` 的提示，而不是让 Agent
以为文件是空的。同一轮实测还发现 `agent-plugin` 的 `set_cell`
（`asc_setCellValue` 在 v9 已不存在）和 `set_review_mode`（`asc_SetTrackRevisions`
仅 word 有）在 v9 下失效——那是 agent 面板的问题，未在此处修。

**浏览器支持**：Chrome origin trial 阶段，Firefox / Safari 无时间表。所以这是
纯增量能力：`findModelContext` 找不到就整个 no-op，对普通用户零影响。

### OnlyOffice Agent 协同编辑（WebLLM 离线 + pi agent 云端）

**结论：方向价值高，与项目定位高度契合，但有一个关键前提需要先验证，建议分阶段推进。**

详细实施计划见 [docs/superpowers/plans/2026-05-30-agent-collab-editor.md](docs/superpowers/plans/2026-05-30-agent-collab-editor.md)。

#### LLM 推理层：WebLLM vs 云端 API

|          | WebLLM（离线）                         | pi agent Direct Mode（云端） |
| -------- | -------------------------------------- | ---------------------------- |
| 隐私     | ✅ 完全本地，零数据外发                | ⚠️ 请求发往外部 Provider     |
| API Key  | ✅ 不需要                              | ❌ 需要用户提供              |
| 模型质量 | ⚠️ 1–3B 小模型                         | ✅ GPT-4 / Claude 级别       |
| 首次体验 | ⚠️ 下载 ~1.8 GB 模型                   | ✅ 即开即用                  |
| 硬件要求 | ⚠️ WebGPU（Chrome/Firefox/Safari 18+） | ✅ 无特殊要求                |
| 推理速度 | ~40–70 tokens/s（独显）                | 取决于 Provider              |

**推荐策略**：检测到 WebGPU 时默认推荐离线模式（Phi-3.5-mini 或 Llama-3.2-3B），否则降级到云端模式；用户可在设置中自由切换。两种模式共享同一套工具定义接口，切换对 Agent 层透明。

#### 方案内容

将 OnlyOffice JS Plugin API 封装为 Agent 可调用的工具集，在编辑器内嵌 Agent 插件面板，结合 OnlyOffice 的评论与修订模式，实现"人 + Agent 协同编辑"体验。LLM 调用通过 pi agent 的浏览器 Direct Mode 直接从浏览器发出，无需中间服务器，与本项目"纯本地、无服务器"的定位一致。

#### OnlyOffice Plugin API 能力确认

OnlyOffice 的 Plugin API 已足够支撑这个方案：

| 能力          | API                | 说明                                  |
| ------------- | ------------------ | ------------------------------------- |
| 插入/替换文本 | `PasteHtml()`      | 在光标处注入 HTML 格式内容            |
| 添加评论      | `AddComment()`     | 带作者、时间戳、内容                  |
| 读取评论      | `GetAllComments()` | 获取全文评论列表                      |
| 修订模式      | Review API         | 所有改动带用户标记，人工逐条接受/拒绝 |
| 获取选中内容  | Selection API      | 读取当前选区文本                      |

官方已有 ChatGPT 插件（v1.1.4+）实现了同样的模式，验证了技术路径可行。

#### pi agent 在浏览器端的定位

pi agent（earendil-works/pi）是一套轻量的多 Provider LLM 调用框架，**不是本地推理引擎**，"浏览器端移植"指的是：

- `@earendil-works/pi-web-ui` 的 **Direct Mode**：Agent 编排逻辑在浏览器 JS 中运行，LLM 请求直接从浏览器发往 Anthropic / OpenAI / Gemini 等 API
- API Key 存储在 localStorage，不经过中间服务器
- **不涉及 WASM 模型量化**，"剪枝"指裁剪掉 Node.js 专属依赖，保留纯浏览器可运行的部分

#### 关键前提：已验证（2026-09-12，结论与 v7.5 时相反）

**v9 的插件框架是活的，而且走公开配置就能到达。**曾经"离线构建裁掉了插件基建"的结论
是对 **v7.5** 那个包说的，现在不成立了。实测（`test/e2e/plugin-availability.spec.ts`）：
给 DocEditor 传 `editorConfig.plugins.pluginsData`，Plugins 控制器会去取 config.json、
向 `g_asc_plugins` 注册，`run()` 建出 `iframe_<guid>`，工具栏的 `plugins` 页签也在。

两个细节让它从外面看像死的，别再被绊一次：

1. **`Asc.createPluginsManager` 在 `sdk-all.js` 里，不在 `sdk-all-min.js` 里。**`-min` 只是
   引导包，`AscCommon.loadSdk` 之后才拉 14 MB 的完整 SDK，而 `onDocumentReady` 可能在它
   落地之前就触发——看早了，manager 确实是 undefined。（`lib/prefetch.ts` 两个都预取，
   本来就知道这件事。）
2. **`_checkLicenseApiFunctions()` 在这里恒为 false**（离线补丁发的是
   `onLicense({license:{}})`，`licenseResult.plugins` 是 undefined）。它长得像一道闸，
   但两个 bundle 里**没有任何地方调用它**。

我们**没有**的是 `sdkjs-plugins/` 这棵树本身——插件页面要加载的 `v1/plugins.js` 桥
（`Asc.plugin` 就是它给的）和各插件包。manager 的默认 `path` 是
`../../../../sdkjs-plugins/`，在本站 404；配置里带绝对 `baseUrl` 则完全绕开它。所以这是
**打包决策，不是能力缺失**：要上插件就把这棵树放进来（官方 documentserver 镜像里有），
或指到自己的插件源站——**怎么配、为什么一个都不内置、以及为什么绝不能从 URL 参数读
`pluginsData`（那等于让任何人往同源编辑器里注入并执行代码），见 [docs/plugins.md](docs/plugins.md)**。
另见 docs/explorations/2026-09-12-plugin-framework-is-alive.md。

#### 建议实施路径（分三阶段）

**阶段一：Plugin API 可用性** — 已完成，见上。

**阶段二：Agent 工具层**（新建 `lib/agent-plugin.ts`）

- 将 Plugin API 封装为结构化工具：`insert_text`、`add_comment`、`get_selection`、`set_review_mode`
- 接入 pi agent Direct Mode，支持用户自带 API Key（存 localStorage）
- Provider 支持：Anthropic Claude、OpenAI、Gemini、Ollama（本地模型）

**阶段三：UI 面板与协同流程**

- 在 `lib/ui.ts` 中增加 Agent 侧边栏（复用现有 UI 组件模式）
- 协同流程：Agent 以"修订模式"写入 → 侧边栏展示操作摘要 → 人工在编辑器内逐条接受/拒绝

#### 与现有架构的关系

| 现有模块                | 复用方式                                            |
| ----------------------- | --------------------------------------------------- |
| `embed-api.ts`          | 外部页面仍可通过 postMessage 触发 Agent 操作        |
| `onlyoffice-editor.ts`  | `requestSaveDocument` 可在 Agent 完成编辑后直接调用 |
| `lib/ui.ts`             | 复用现有控制面板的显示/隐藏模式添加 Agent 面板      |
| `packages/shared` store | Agent 执行状态可通过同一 signal 机制管理            |

### OnlyOffice v9（已转正：public/ 即 v9，v7 已移除）

**状态：v9 已是唯一路径。** `public/` 直接承载 v9 vendor，v7 引擎资源与全部
v7 代码分支（OO_VARIANT、页面级 x2t 打开转换、empty_bin 模板、v7 iframe patch）
已删除；E2E 回归守护齐全。

- **底座**：第三方编译的 OnlyOffice 9.3.0.133 离线静态包（含
  9.4 版 x2t.wasm，AGPL-3.0），vendor 整体位于 `public-v9/`
  （sdkjs / web-apps（help 已裁剪）/ 索引字体），位于 `public/`。
- **集成方式**：纯公开 DocEditor 配置驱动（blob URL 打开、每次打开唯一
  key），保存经编辑器内部 x2t 转换后由 `onlyoffice-file-stream` postMessage
  抛回页面（`OO_FILE_STREAM_ONLY` 抑制其自带下载）。旧 v9 方案那套 1207 行
  iframe patch 与混淆符号 hook 已全部删除。
- **别去写 Docs Server 的 MockSocket，vendor 里已经有一个（2026-09-12）**：离线
  包在 `sdkjs/<app>/sdk-all-min.js` 末尾追加了一段 IIFE，置 `window.isOffline=true`
  并把 `DocsCoApi.prototype._initSocksJs` 换成**进程内应答器**——协同客户端照常讲
  完整的服务端协议（auth / isSaveLock / saveChanges / getLock / documentOpen），只是
  对着一个函数讲；auth 与 license 由 `web-apps/apps/<app>/main/app.js` 里的 `Offline`
  控制器合成。自己再写一个 MockSocket 等于换一个等价实现，结构上零收益。它唯一没答
  的是**变更流**（`saveChanges` 只 ack 不存、`authChanges` 恒空），真要做按变更粒度的
  崩溃恢复才需要往那儿加。
  同一段补丁还钉死了**x2t 的唯一接缝**：打开走
  `AscCommon.x2t.convertToBin(url, title, fileType)` → `api.loadDocumentData({binary, media})`，
  保存走 `_downloadAsFromLocal` → `AscCommon.x2t.convertFromBin(...)`。`AscCommon.x2t`
  就是我们自己的 `x2t_helper.js`，所以"把 x2t 挪出编辑器 frame"是给两个方法加代理，
  不是重写服务端；跨 realm 已实测安全（编辑器接受父 realm `structuredClone` 出来的
  结果，`sameConstructor: false` 仍能打开并往返）。`test/e2e/offline-seam.spec.ts` 钉住
  这四件事。收益是**生命周期不是隔离**：堆 ~340 MB 在 frame 里被钉死（`destroy()` 全
  仓库没人调、且只丢 JS 引用），换成页面侧 worker 后可 terminate 回收，守卫 10 随之
  不再需要；但**打开那一刻的峰值不变，所以这不是 #144 的修复**。见
  docs/explorations/2026-09-12-server-mock-already-in-vendor.md。
- **关键代码**：`lib/onlyoffice-editor.ts` 的 `createPersonalEditorInstance` /
  `handleFileStreamMessage` / `triggerPersonalDownloadAs` / `prepareEditorIframe`
  （最后一个含多个运行时守卫：品牌元素隐藏、SharedWorker 遮蔽、fetchFonts
  字体竞态守卫、**serverless image pipeline**、serverless 保存语义（守卫 5）、
  长操作计数器泄漏（守卫 6：图表/OLE 帧编辑器入口失败后不 EndAction，
  之后每次 asc_DownloadAs 被静默丢弃）、整表序列设置（守卫 7：全选后
  asc_GetSeriesSettings 按 1048576×16384 建序列直接 OOM 崩渲染进程）、
  评论批量操作（守卫 8：无选区时 removeAllComments/resolveAllComments 读
  `_getSelection().ranges` 抛错且漏开历史事务）、画布上下文丢失（守卫 9：
  移动端内存紧张时浏览器丢弃 canvas backing store，vendor 完全不监听
  contextlost/contextrestored，编辑器停在白屏；捕获阶段监听后用
  `WordControl.OnResize()` 重绘）、x2t 二进制回收（守卫 10：解压出的 40.2 MB
  `Module.wasmBinary` 被 emscripten 读过一次后再无用处却常驻整个 frame 生命周期，
  `calledRun` 之后置空。**两份引用都要清**：x2t.js 是未包裹的 classic script，它自己
  `var wasmBinary = Module['wasmBinary']` 在 frame 的 window 上又留了一份且从不清，
  只清 Module 那个属性等于什么都没释放。这条**不靠 `prepareEditorIframe` 的轮询驱动**：空文档
  （`?new=docx`）要到几分钟后的首次保存才加载 x2t，那时定时器早停、
  onDocumentReady 也早过了——所以它给 frame 的 `Module` 与 `calledRun` 装
  accessor 订阅，装上即算就位）、字体加载加速、
  守卫 13（`guards/bad-image-url.ts`：离线补丁在 `loadDocument` 里用实例属性
  把 `errorBadImageUrl` 盖成一句硬编码中文，而它本是 vendor 的标准 locale 键、45 种
  语言都有译文——七种语言的用户插图失败时都看到中文，且文案让人去配我们**故意不设**的
  `editorConfig.imageProxy`。守卫在原型上装 accessor 只吞这一个字面量，别的写入照过；
  `test/unit/vendor-bad-image-url.test.ts` 钉住字面量与回退译文）、
  `installOpenFailureGuard`（打开转换失败 → asc_onError -82 + toast + 遮罩终止 +
  保存快速拒绝）——其中 image pipeline 修的是"文档含图片
  时保存令主线程永久卡死"：无服务器时 sendImgUrls 注册不了图片，DOCY
  被写入裸外部 URL，x2t.wasm 对此死循环。自愈 getImageLocal + 本地
  sendImgUrls + convertFromBin medias 兜底三件套，见
  docs/explorations/2026-08-15-image-save-hang-root-cause-fix.md。全部
  都是真实生产 bug，别删）。
- **部署约束（2026-09-12 改为浏览器原生解压）**：x2t.wasm 以 **brotli** 发布，文件名
  `x2t.wasm.br`（6,898,179 字节，`brotli -q 11`；对比最好的 gzip（zopfli `--i15`）
  9,483,006、裸 42,111,200——全站最大的那个下载省掉 2.58 MB。brotli 不是仓库依赖，
  vendor 升级后手动重跑 `brotli -q 11 -c x2t.wasm > x2t.wasm.br`，`vendor-contract`
  的尺寸门会提醒）。Pages 与 Vite 声明 `Content-Encoding: br`（`public/_headers` /
  `vite.config.ts` 的 `precompressedAssets` 中间件）。Docker 在构建容器中运行
  `bin/prepare-docker-wasm.mjs public`，把同一 URL 的文件转换为 gzip，`sws.toml`
  对应声明 `Content-Encoding: gzip`：Chrome 不解码普通 HTTP 非 localhost 来源的
  Brotli（#267）。转换必须在 `pnpm run build` 前做，使 SW 指纹对应实际投递的字节；
  不改仓库里的 Brotli 文件或 Pages/Vite 的响应头。**浏览器在网络层
  就解压完了，我们这边一行解压代码都没有**。
  **`.br` 这个扩展名和 `_headers` 里"没有 Content-Type 规则"两件事都是承重的**：
  `wrangler pages dev`（`e2e-pages` 跑的那个）会按可压缩性**重新压一遍并覆盖掉
  `Content-Encoding`**，于是预压缩的文件被二次编码，而浏览器没有任何 API 能解 brotli
  ——整个套件会红在 `ran: false`。它不碰 `application/octet-stream`，而认不出的扩展名
  正好是这个类型；一旦改名成 `.wasm` 或在 `_headers` 里给它加上
  `Content-Type: application/wasm`，编辑器在那个 job 里就不再加载。`instantiateStreaming`
  要的 `application/wasm` 由加载器自己贴（`new Response(response.body, {...})`），不依赖托管。
  **契约钉的是解压后内容的 sha256**（`7db02f5c…`，从 gzip 迁到 brotli 后逐字节不变），
  不是容器的——否则 provenance 会被压缩器的选择绑住。加载走 `x2t_helper` 的
  `Module.instantiateWasm` 钩子 + `instantiateStreaming` 直接吃响应体——**解压后的
  42.1 MB 副本不存在**，否则它会压在"向浏览器要 283 MB 堆 + 编译 42 MB 代码"的同一刻（#144）。
  见 docs/explorations/2026-09-12-x2t-wasm-content-encoding.md。
  钩子里**绝不能同步抛**（`createWasm()` 会变成致命 `false`），分配失败**绝不回落
  到缓冲路径**（在已耗尽的 renderer 上再要 40 MB 只会更糟）。无流式能力的引擎才走
  `prepareWasmBinary` 缓冲兜底（现在只有 fetch + arrayBuffer 三行）+ 守卫 10 回收。
  三个符号由 `vendor-contract` 钉住。
  **钩子的失败要报两次，缺一次就有人干等**：rethrow 带 `X2T module` 前缀（给
  `installOpenFailureGuard` 认，它据此分类并重开），同时把失败记在实例上并通知在等的
  `doInitialize`（钩子跑的时候 `loadScript()` 早就 resolve 了，`successCallback` 与
  `onRuntimeInitialized` 都不会再来，没人 settle 就一直等到 `INIT_TIMEOUT`——vendor 侧
  60s、`packages/converter` 侧 300s）。`loadScript()` 在 `hasScriptLoaded` 时必须返回
  `Promise.resolve()` 而不是裸 `return`：流式路径下这个分支是常走的（script 加载成功、
  wasm 才失败），返回 `undefined` 会让下一次尝试同步抛 `undefined.then`。**这两份实现
  （`x2t_helper.js` 与 `packages/converter/src/`）语义必须一致，而站点只跑前一份**——
  `lib/` 里那两个 `X2TConverter` 实例只调 SheetJS 那三个方法（`convertCsvToXlsx` /
  `convertHtmlTableToXlsx` / `xlsxToCsvBytes`），一行 wasm 都不碰。所以改了一边忘了
  另一边，E2E 与线上冒烟**全绿**，坏的是装了 `@ranuts/converter` 的人。
  `x2t-helper-loading.test.ts` / `converter-wasm-loading.test.ts` 各自驱动真文件、
  只证明各自自洽；**两边一致由 `x2t-loader-parity.test.ts` 钉住**：同一组答复分别喂给
  两份实现，比对重试次数与成败（200/500/503/408/429/404/403/400/网络 reject/三连失败）、
  退避时刻（0/500/1500 ms）、`canStreamWasm` 在四种引擎下的判断、失败消息的措辞
  （`X2T module failed to instantiate: <原因>`）、扩展名→编辑器的表、以及 PDF 的两个
  格式码（513 / 8196）。
  **失败消息必须带得动原因**：宿主的 `classifyOpenFailure` 按文本分类，converter 的
  `loadScript` 曾经把一切包成 `Failed to load X2T WASM script`，于是 buffered 路径上
  的 CDN 500 / 内存拒绝都落到默认分支 `document`，报"文件可能已损坏"且不重试。
  **这个 fetch 会重试**（`fetchWasmResponse`，两份实现同策略）：5xx / 408 / 429 与
  fetch 本身 reject 重试，共 3 次、线性退避 0.5s+1s；404 / 403 立即失败（部署事实，
  重试只是拖延错误）。6.6 MB 的 CDN 资源答坏一次就等于整篇文档打不开——2026-08-20
  CF Pages 给这个文件回了个 500，PR #159 的 preview smoke 因此变红，而这条路上唯一
  的补救原本是整个编辑器重开（贵得多，那次也没救回来）。重试的是 fetch 不是
  instantiate，所以"分配失败绝不回落到缓冲路径"照旧；不留跨次引用，不加重内存峰值。
  见 docs/explorations/2026-08-20-x2t-wasm-fetch-transient-retry.md。
  改 `packages/converter/src/**` 后本地要先 `pnpm --filter @ranuts/converter run build`
  ——用例从 `dist` 导入，不重建就还在测旧代码（CI 由包的 `prepare` 覆盖）。
- **x2t 跑在 worker 里（守卫 14，2026-09-12）**：每次转换——打开的 `convertToBin`、
  保存的 `convertFromBin`——都走 `public/sdkjs/common/wasm/x2t/x2t.worker.js`，
  编辑器 frame 里**一个 `Module` 都没有**。worker 按需创建、闲置 30s 后 terminate，
  于是那 340 MB 的堆在编辑期间是还给浏览器的（以前它随 frame 常驻：x2t.js 是未包裹的
  classic script，`wasmMemory`/`HEAPU8` 挂在 frame 全局上，`destroy()` 既没人调、
  调了也只丢引用）。**这仍然不是 #144 的修复**——打开那一刻照样要 283 MB；dedicated
  worker 也和它的文档同进程，没有隔离收益。收益是生命周期 + 转换不再阻塞 frame 主线程。
  **两边共用同一份 `x2t_helper.js`**（`typeof document` 只在三处分叉：loadScript /
  fetchFonts / downloadFile），不另写一份转换实现——格式码、doc/xls/ppt 两步、PDF
  changes 合并、退出码分类都只有这一处定义，`vendor-contract` 钉住这几个符号。
  **字体过边界的是清单不是字节**（一篇最简单的拉丁 docx 每次转换要 14 个文件 4.6 MB，
  中文导 PDF 是 16 个 25.4 MB），worker 自己按 URL 取；`fontFilesPath` 是相对**编辑器
  frame 文档**的，必须先变绝对。三个坑都踩过、都写在
  docs/explorations/2026-09-12-x2t-in-a-worker.md 里：**别 transfer 进 worker 的
  buffer**（`convertFromBin` 拿到的是编辑器活着的 `Editor.bin`，transfer 等于在 frame
  里 detach 它）、**别用 `instanceof` 判类型**（跨 realm 恒 false，PDF 编辑器直接传字节
  而不是 blob URL，于是报"nothing to convert"）、**收集字体清单前必须 `waitForFontSystem`**
  （守卫 3 的竞态会原样继承，但这里不抛 TypeError 而是静默跳过 → 变成 #146 的无字体导入，
  比 -82 更糟，因为没有任何东西会去重试）。
- **内存**：**283 MB initial 不是可调参数，别去调**（试过并回滚）。模块静态/BSS 布局
  铺到 ~267 MB（2501 个不可变 i32 global，最高地址 267.3 MB），声明的 4533 页与下界
  4277 页之间只有 16 MB 余量；降到 64 MB 会在实例化时
  `RuntimeError: memory access out of bounds`，读文件之前就死。数字用
  `node bin/x2t-memory-report.mjs` 现场量，别抄本文。`maximum` 也别调小：它是
  硬上限（`_emscripten_resize_heap` 直接 `return false`），砍它等于砍大文档的能力，而
  glue 的 `getHeapMax()` 又硬编码 2 GB。要降低这个要求只能换一个 `INITIAL_MEMORY` 更小
  的 x2t 构建。详见 docs/explorations/2026-08-20-x2t-wasm-oom-misclassified.md。
- **内存（现状）**：x2t 每个 frame 要 283 MB initial（声明的 maximum 2048 MB 还要被
  预留），分配失败会以 `Aborted(RangeError: ... Out of memory ...)` 出现。这
  **不是**对文档的判决——`classifyOpenFailure` 必须在 `Aborted(` 规则**之前**
  识别它并返回 `environment`，提示语走 `editorErrorOutOfMemory` 而不是"可能已
  损坏"；但要排在 `Conversion failed with code` **之后**——有退出码就说明 x2t
  已经实例化并读过字节，那是它对文档的判决，哪怕消息里带"memory"。
  提示语里的 283 由 `X2T_INITIAL_MB` 经 `t(key, { mb })` 插值，8 条译文只写
  `{mb}`，别手抄数字。**诊断探测不许和重开抢内存**：commit 那半真的会同步
  提交 283 MB，而环境类失败正在重建编辑器要它自己的 283 MB——所以
  `probeX2tMemory({ skipCommit: isOpenRetryInFlight() })`，重开在飞时只问
  reservation（1 页）并回 `deferred`；**浏览器拒绝过一次 commit 之后本 session 不再问**
  （一次失败的打开会两次走到 toast——守卫送进 asc_onError 一次、vendor 自己再报一次
  -82），`registerOpenAttempt` 在用户发起新的打开时 `resetMemoryProbe()` 清掉。别把重建时导航旧 frame 到 `about:blank` 当优化加回来：它会掐断 vendor
  在 ready 之后仍在取的 SVG 图标请求，每次文档切换都报 `Failed to fetch`（试过
  并撤掉，见 docs/explorations/2026-08-20-x2t-wasm-oom-misclassified.md）。
- **语言包缺键（vendor 补丁，2026-08-23）**：vendor 的 45 个 locale JSON **没有一个**
  对得齐 `en.json`，少的差 1 个键、多的差 3000+。多数缺口无害（组件源码里有默认值），
  但**有些字符串只存在于 locale 文件**，缺翻译就是 `undefined`——而 tooltip 的
  `updateHint` 直接 `hint[0]`，于是抛 TypeError，被 app 当成文档错误，弹出
  "文档处理时发生错误，请用『另存为』保存备份"的模态框。**空白文档、还没打字就弹**。
  韩语实测撞到的是 `DE.Views.Statusbar.tipMultiplePages`（en 有、ko 没有，状态栏渲染时读）。
  两道防线，都要在：
  1. `node bin/locale-fill.mjs` 把**站点 7 种语言**的 locale 用 en 值补齐（共 ~110 KB，
     幂等，`bin/build.sh` 在 vite build 前跑它，所以补齐结果参与 `VENDOR_VERSION` 哈希）。
     **vendor 升级后必须重跑**，`test/unit/vendor-locale.test.ts` 会拦下漏跑。
  2. 守卫 11（`guards/hint-fallback.ts`）：把 `updateHint(undefined)` 变成空操作。
     这条覆盖我们没补的另外 38 种语言（`?locale=` 可以选到）以及下次升级新引入的缺口。
     反向验证过：把那个键从 ko.json 拿掉且禁用守卫，`test/e2e/editor-locales.spec.ts`
     的 ko 用例立刻红（弹框回来）；只拿掉键、留着守卫则不红——两道防线各自有效。
- **CSV**：新 vendor 编辑器不能直接吃 CSV——打开前用 SheetJS 转 XLSX、保存
  流转回 CSV（`packages/converter` 的 `convertCsvToXlsx` / `xlsxToCsvBytes`）。
  解码带严格编码嗅探（fatal UTF-8 → GB18030 → latin1），GBK CSV 不再乱码。
- **运行时只读**：挂载永远 `edit: true`，只读经 `asc_setRestriction(128)`
  在 onDocumentReady 后施加、`setReadonlyMode` 双向切换（详见
  `lib/onlyoffice-editor.ts` 的 `getSdkEditorApi`；E2E "runtime readonly
  toggle" 守护）。别改回 view 模式挂载——那是单向门。
- **字体**：`public/fonts/{index}` 是 XOR 混淆的 catalog 线格式（裸 TTF
  放进去无效），编解码用 `bin/font-catalog.mjs`，体系说明见 docs/fonts.md；
  x2t 转 PDF 的字体注入见 `packages/converter` 的 `PDF_FONT_MANIFEST`。
  **catalog 已全部是可再分发的字体（2026-08-22）**：vendor 原本带着 79 个专有字体
  （171 MB，华文 / 方正 / 中易 / 长城 / Stone 的中文字体 + 微软 Core Fonts +
  Monotype 的 Arial / Times / Courier），已由 `bin/font-license-sweep.mjs` 换成
  开源字体——**换的是注册表不是字节**：专有 family 的 `__fonts_infos` 行改指到替代
  字体已经占着的位置上，文件不改名、不复制。`public/fonts/` 327 MB → 184 MB，
  文档里写着"宋体" / "Arial" 照常解析。改这块前先读
  [docs/changelogs/2026-08-22-font-licensing.md](docs/changelogs/2026-08-22-font-licensing.md)（一页纸）
  与 [docs/explorations/2026-08-22-font-substitution-solved.md](docs/explorations/2026-08-22-font-substitution-solved.md)。
  **未完成的一步：Cloudflare 面板 Purge Cache。** `_headers` 给 `/fonts/*` 一年
  `immutable`，被删掉的名字不会再有新内容覆盖缓存副本——上线实测 `/fonts/017`
  不带 cache-buster 仍返回 4 MB 的旧 SimSun（`age` 三天多），带 buster 是 404；
  清掉之前那批专有字体仍可按旧 URL 从本站取到。
  1. **唯一那条规则**：位置 P 上那个文件里写的 family 名，必须属于某个指向 P 的
     `__fonts_infos` 行。引擎排版时读的是加载文件里的 `m_pFaceInfo.family_name`，
     再拿它过一遍匹配器（`sdk-all.js` 的 `StringShaper.Shape`）；名字指到别处，
     排版与光栅就分家，`Hello` 显示成 `Fcjjm`。原始 catalog 267 个被引用位置全部
     满足这一条，PR #170 打破的正是它（它把替代字体的**文件名**写进了专有位置）。
     `test/unit/font-catalog-licensing.test.ts` 钉住这条不变式。
  2. **新增 family = 位置 + `__fonts_infos` 行 + `g_fonts_selection_bin` 记录 +
     十张缩略图精灵图各一块瓦片**，四样缺一不可。少了第三样，匹配器按名字找不到，又变成同一种错位（本轮的 CJK
     family 先踩了一次）。那个 blob 不是黑盒：阅读器在 `sdk-all.js` 里，
     `bin/lib/selection-bin.mjs` 双向实现，单测钉住"解码再编码逐字节还原"与
     "按字体 OS/2 重建的记录与 vendor 写的完全一致"（188 个文件）。
     metrics 缩放到 1000 em 用**整数截断**，四舍五入会差 1。
     **第四样是 2026-09-12 补的，代价是 issue #218**：字体下拉里每个名字不是文字，
     是从 `sdkjs/common/Images/fonts_thumbnail*.png.bin` 里按"字体在 `__fonts_infos`
     里的位置"裁出来的一块瓦片，目录比精灵图长就不是降级而是
     `RangeError: Invalid typed array length` —— 滑到底直接抛，之后每次滚动再抛一次，
     文档没法编辑了。上游不会踩是因为 `allfontsgen` 一次性写出 AllFonts.js 和精灵图
     （对照一个官方部署：144 families / 144 瓦片），我们是手改目录的。
     改完目录跑 `node bin/font-thumbnails.mjs`（幂等，只补缺的；`--check` 只报不写）——它同时
     **从掩码重建 `.png` 孪生文件**（只有 ONLYOFFICE 桌面壳读它，浏览器永远走不到，但一张图两种
     编码不由同一处生成就会走散），
     `font-catalog-licensing.test.ts` 钉住"每张精灵图的瓦片数 ≥ family 数"且
     "解码像素数正好等于 width×heightOne×count"、"`.png` 的 alpha 通道与 `.bin` 掩码逐像素相同"，
     `test/e2e/font-picker-scroll.spec.ts` 走用户路径把列表滑到底。见
     docs/explorations/2026-09-12-font-picker-sprite-shorter-than-catalog.md。
  3. **回退区间背后的字体必须真的有那些字**。picker 查一次 `__fonts_ranges` 就
     结束，指到一个缺字的字体上就是空白、不会再找第二个——所以 CJK 回退用的
     Noto Sans SC 切的是**全量 CJK**（9.9 MB），只有显式点名的宋/仿/楷走
     GB2312 子集（3.6 MB）。韩文仍走 catalog 自带的 NanumGothic。
     **CJK 必须是 TrueType（glyf），不能用 CFF（`OTTO`）**：pan-CJK 的
     Noto Sans/Serif CJK SC 在编辑器里渲染完全正常，但 x2t 往 PDF 里一个字形都嵌
     不进去——导出的 PDF 中文全空白、拉丁正常。所以用 Noto Sans/Serif **SC** 的
     可变字体实例（`fontTools.varLib.instancer --update-name-table`，那个参数不能
     省，否则两个字重都叫 "Noto Sans SC Thin"）。`test/e2e/pdf-cjk-export.spec.ts`
     钉住这条。
  4. **三处按槽位号硬编码，改完 catalog 必须同步**，否则静默 404：
     `PDF_FONT_MANIFEST`、`public/landing-prefetch.js` 的 `CORE`、
     `test/e2e/landing-prefetch.spec.ts` 的 `CORE_FONTS`。前者从 #174 那次 revert
     起就一直指着不存在的槽位（导出 PDF 里中文全是空白），本轮修好并补了用例。
  5. **验证只能在真实浏览器里看渲染**：视觉 E2E 比的是"原始 vs 存回"，两侧同样的
     错字体，逐像素一致。文本必须跨出 U+A0，并且用 `pluginMethod_PasteHtml` 灌进去
     ——`page.keyboard.type` 会丢字符，丢一个词的像素差和缺陷本身同量级。
     `test/e2e/font-substitution.spec.ts` 用的判据是：被替换的名字与背后那个开源
     family 指着同一个位置，两次渲染必须逐像素相同。
  6. `sdk-all.js` 里硬编码了 `Arial` / `Calibri` / `SimSun` / `Tahoma` / `Batang` /
     `MS Mincho`（按语言的默认字体与主题默认字体），删掉这些 family 名会白屏——
     这也是**替换而不是删除**的理由：一个 family 名都没少。
- **粘贴 XSS**：三个编辑器的粘贴解析 iframe 均带
  `sandbox="allow-same-origin"`（无 allow-scripts），粘贴的 script/on*
  不会执行，无需额外过滤 patch（2026-08-14 排查结论）。
- **详细历史**：docs/explorations/ 下 2026-08-11 ～ 08-14 的 v9 系列文档
  （根因链、迁移记录、issue 回归排查、E2E 固化、同类方案研究）。
- **PDF 打开**：已接入（2026-08-15）。api.js 按 `document.fileType === 'pdf'`
  自动路由 pdfeditor，页面侧只需类型映射（`DOCUMENT_TYPE_MAP.pdf` +
  `getDocumentType`）与文件选择 accept；保存与其他格式共用 file-stream 通道。
- **界面主题**：默认经典 Office 主题 `theme-classic-light`（2026-08-15 起；v9
  加载器原默认 `theme-white` 纯白），经 `customization.uiTheme` 传入。该参数
  启动时压过编辑器自存的 `ui-theme-id`，所以 `resolveUiTheme()` 先读同源
  localStorage 里用户手选的主题、没有才回退经典，别改成硬编码。见
  docs/explorations/2026-08-15-classic-office-ui-theme.md。
- **错误提示**：编辑器 `onError` 会用 ranui message 弹 toast（含错误码与
  描述；-85 附"内容与扩展名不一致"提示），别再只留 console.error。
- **待办（最高优先级，2026-08-15 用户实测判定）**：v9 全面回归战役。
  真实文档实测稳定性不如 v7（P0 现场：真实 35 页 PPTX 编辑标题弹
  "An error occurred during the work with the document" 致命错误框）。
  战役方案与用例固化制度见 docs/superpowers/plans/2026-08-15-next-phase-roadmap.md
  方向零；**测试全覆盖方法论**（格式×操作×输入×环境行为矩阵、三层语料、
  L0–L4 五层判据、缺陷→参数化类用例、矩阵空白格/escape 两项指标）见
  docs/superpowers/plans/2026-08-15-v9-test-coverage-strategy.md，新用例
  按它落位，台账在 docs/test-matrix.md（空白格 = 待补）；**新开会话先读
  docs/changelogs/2026-08-15-v9-regression-campaign.md**（战役一页纸：结论、
  数字、缺陷清单、文件位置、怎么跑、下一步）**与 docs/changelogs/2026-08-16-roadmap-sprint.md**（路线图冲刺一页纸：路由拆分 / 帮助中心 / 多语言 / WebMCP / PR 流程变化）**与 docs/changelogs/2026-08-20-issue-144-memory-and-delivery.md**（issue #144 一页纸：x2t 的 283 MB 内存要求为什么动不了、"别再试这些"负面清单、SW 更新投递为什么曾经完全失效、等报告人截图里的哪串字）**与 docs/changelogs/2026-08-22-font-licensing.md**（字体版权一页纸：那条唯一的规则、"别再试这些"负面清单、上线后的实测数字、唯一未完成的 Purge Cache）。战役进展：第 1 天的"非 ASCII 文件名 P0"已被第 2 天推翻
  （跑道被 SW 击穿，见 docs/explorations/2026-08-15-corpus-harness-sw-route-bug-and-open-failure-guard.md），
  真正修掉的是"打开失败永久转圈"（`installOpenFailureGuard`）与
  "Save 按钮常灰"（守卫 5）。版本以常规 tag / GitHub release 发布，不再单独卡「v9 release 公告」。

---

## 测试覆盖说明

### 为什么 onlyoffice-editor.ts / onlyoffice/ 覆盖率低

这是预期行为，**不需要强行提升**。这些代码大量是 OnlyOffice 编辑器的事件回调与
厂商运行时补丁（`onlyoffice/guards/**` 整目录只有真实编辑器跑起来才会执行），
必须有真实编辑器运行才能触发：

| 函数                             | 无法单测的原因                                                        |
| -------------------------------- | --------------------------------------------------------------------- |
| `createEditorInstance` (~120 行) | 依赖 `window.DocsAPI`，该对象由外部脚本动态注入，jsdom 不执行外部脚本 |
| `handleSaveDocument` (~55 行)    | 由编辑器 `onSave` 事件触发，需真实编辑器实例                          |
| `handleWriteFile` (~75 行)       | 由编辑器 `writeFile` 事件触发（粘贴图片时）                           |
| `handleDownloadAs` (~35 行)      | 由编辑器 `onDownloadAs` 事件触发                                      |
| `queueEditorOperation` (~40 行)  | `createEditorInstance` 内部队列，连带未覆盖                           |
| `loadEditorApi` (~20 行)         | 动态创建 `<script>` 标签加载外部 JS，jsdom 不执行                     |

这些函数不适合单测 mock 覆盖（测试代码会比被测代码更复杂）。**真实编辑器路径由
E2E 回归套件覆盖**（`pnpm run test:e2e` 的 embed-regression.spec：打开/编辑/保存/
转 PDF/CSV 往返/只读/插图，全程真实编辑器 + 真实 x2t；真实文档复杂度由
`test:e2e:corpus` 覆盖）。

**已覆盖的可测部分**（纯函数 + 状态管理）：

- `getSavedFileMimeType` / `getNormalizedFile` / `toUint8Array` — 纯计算逻辑
- `setReadonlyMode` / `getReadonlyMode` — 状态读写
- `requestSaveDocument` — 拒绝路径（无编辑器、并发、超时、不支持 downloadAs；只读允许导出，见 #307）

### AI assistant product entry

`lib/agent-entry.ts` owns the discoverable entry and browser-local default-off preference. URL `agent` flags do not enable it. Opening restores only UI/preferences; loading a model or connecting a service requires an explicit user action. Generated writing must be reviewed before applying. Developer transport and provider details belong in developer references, not product onboarding.

The panel delegates endpoint lifetimes to `ui/endpoint-lifecycle.ts`, native task
scope/review/context bindings to `ui/controller-bindings.ts`, and settings layout
to `ui/settings-view.ts`. Keep these owners separate when adding providers or
changing cancellation. Optional document reference text must fit the runtime
request budget after preserving the user's request and current tool exchange.

Standalone exports bind their SDK save points to the actual conversion result,
not the SDK busy flag, which ends before conversion completes. Install save-stream
tracking after the x2t worker proxy. Disk writes for a document are serialized;
late older ordinary-save results must not overwrite a newer saved version, while
other-format exports retain their independent output.

## Runtime and storage maintenance (2026-10-13)

- `bin/offline-assets.mjs` derives mandatory app dependencies from Vite's emitted manifest. Inference chunks/WASM are optional; the small assistant UI static graph stays in core for live-page compatibility. `PREPARE_ASSISTANT` follows explicit or persisted opt-in, and a prepared marker refreshes runtime assets before later worker activation. Model weights and external endpoints remain outside app caches. Preserve the vendor precache for first offline export.
- `pnpm run tsc` rebuilds workspace declarations before checking the app; `lint:ts` calls it. Do not rely on an earlier production build to refresh package contracts.
- History v3 uses key-only revision/size indexing for retention; latest snapshot reads only one value. Conversation storage keeps explicit opt-in and atomic revision conflicts while updating individual sessions.
- Panel context synchronization is lifecycle-owned: no periodic reads while closed, disabled or hidden, and BFCache restoration reinstalls observers. Keep extracted settings/context owners rather than adding them back to `panel.ts`.

## Self-maintained vendor workflow (since 2026-12-15)

The three underlying editor engines are maintained under the `ranuts` organization using **thin forks + automated GitHub Actions releases**. See [`docs/vendor-maintenance.md`](docs/vendor-maintenance.md):

- **Self-maintained repos**: [`ranuts/sdkjs`](https://github.com/ranuts/sdkjs) (branch `ranuts-v9.3.0.133`), [`ranuts/web-apps`](https://github.com/ranuts/web-apps) (branch `ranuts-v9.3.0.133`), and [`ranuts/onlyoffice-x2t-wasm`](https://github.com/ranuts/onlyoffice-x2t-wasm) (branch `main`); pushing a `ranuts-v*` tag automatically publishes offline bundles and checksums.
- **Engine change rule**: Prefer TypeScript runtime guards in `lib/onlyoffice/guards/*.ts` whenever possible; when engine internals must be changed, land a minimal commit in the corresponding `ranuts/*` source repo and update artifacts via its CI release. **Never edit minified JS under `public/sdkjs/` or `public/web-apps/` directly**, and do not decompile minified bundles into TypeScript.
- **Required verification after vendor updates**: `test/unit/vendor-contract.test.ts` and relevant E2E regressions.
- **SheetJS (`public/libs/sheetjs/xlsx.full.min.js`)**: Required (`x2t.wasm` cannot import CSV or HTML-table `.xls` files); manage as a standard third-party asset without forking.

## Process changelog discipline (required)

- Every non-trivial code, architecture, performance, or technical-decision change **must** include a detailed process log under `docs/changelogs/YYYY-MM-DD-<slug>.md` and an index row in `docs/changelogs/README.md`.
- Every process log **must** contain all six required sections (`## Context`, `## Thinking and evaluation`, `## Approach`, `## Problems and fixes`, `## Verification`, `## Leftovers`) and explain the full background, alternatives evaluated, engineering trade-offs, and evidence behind the decision — never a one-line summary.
- Default documentation language is English (`*.md`); translations live in locale-suffixed sibling files (e.g. `*.zh.md`).
