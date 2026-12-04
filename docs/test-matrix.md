# v9 行为矩阵（测试覆盖台账）

方法论见 [2026-08-15-v9-test-coverage-strategy.md](superpowers/plans/2026-08-15-v9-test-coverage-strategy.md)。
**"全覆盖"的定义 = 本表没有空白格。** 每格写用例位置；⬜ 表示已知未覆盖；
**这张表的准确性本身要维护**——2026-09-12 核对时 63 处 ⬜ 里有 44 处早已被后来写的
spec 覆盖（`xlsx-features` / `docx-features` / `comments` / `resave-idempotence` /
`ui-crawl` / `visual-roundtrip` / 跨浏览器配置…），过期的 ⬜ 比没有 ⬜ 更糟：它把真正
空着的格子淹掉了。加 spec 时顺手回填这里。
🌙 表示由夜间语料矩阵（`corpus.spec.ts`，私有语料 + POI 公开语料）覆盖而
非固定用例；所有格子隐含 L0 判据（`test/e2e/lib/l0.ts` 自动生效）。

图例：`ER` = embed-regression.spec、`OF` = open-failure.spec、`SD` =
embed-save-default.spec、`HX` = html-as-xls.spec、`FN` = filename-matrix.spec、
`EA` = embed-api.spec、`AS` = app-smoke.spec、`CO` = corpus.spec、`SW` = sw-warm.spec、
`RI` = resave-idempotence.spec、`FP` = format-parity.spec、`OR` = open-retry.spec、`MS` = mobile-slide.spec、
`MT` = main-site.spec、`VR` = visual-roundtrip.spec、`XF` = xlsx-features.spec、`XP` = xlsx-panes.spec、
`DF` = docx-features.spec、`CM` = comments.spec、`II` = image-insert.spec、`PR` = pdf-roundtrip.spec、
`PC` = pdf-cjk-export.spec、`CE` = csv-encoding.spec、`UC` = ui-crawl.spec、`SU` = sw-silent-update.spec、
`LD` = large-document.spec、`OD` = odf-formats.spec。

## 现在真正空着的格子

按"补它需要一个决定还是一次动手"分组，而不是按表格顺序。

1. **doc / xls / ppt 的插图与幂等**。导出 PDF 与只读已于 2026-09-12 经
   `CORPUS_DEEP=1` 补上（复用已打开的文档，每篇几百毫秒）；剩下这两个都要**再开一次
   文档**，那是另一个量级的成本，等 deep 两步在夜间跑出实际耗时再决定。
2. **要外部条件的**：真实安卓设备、右键菜单（vendor 的上下文菜单在 canvas 里，
   没有可枚举的 DOM）、旅程本体（需要先把 `actions/` 的动作库补齐）。
3. **已于 2026-11-06 补上**：pptx/pdf 裸 `document:save` 默认（`SD`）、ODF 只读与
   再保存幂等（`OD`）。pdf 环境类打开重试标为 **—**：pdf 走 `localOpenFromBinary`，
   不经 `convertToBin`，OR 那套 boot-state 故障注入用不上。

## A. 格式 × 操作（合成语料 = PR 档；真实语料 = 🌙）

| 操作 \ 格式                 | docx           | doc | xlsx                   | xls             | pptx       | ppt       | csv    | pdf                        |
| --------------------------- | -------------- | --- | ---------------------- | --------------- | ---------- | --------- | ------ | -------------------------- |
| 打开（合成）                | ER, FN, SD, MT | ✱   | ER, FN, MT             | HX（HTML 伪装） | FP, RI, VR | ✱         | ER     | ER, PR                     |
| 打开（真实）                | 🌙             | 🌙  | 🌙                     | 🌙（POI）       | 🌙         | 🌙（POI） | 🌙     | PR                         |
| 键盘编辑                    | MT, VR 🌙      | 🌙  | MT, ER(Ctrl+S) 🌙      | 🌙              | VR 🌙      | 🌙        | 🌙     | PR（注释）                 |
| 保存往返（L1 结构）         | ER, SD, FN, RI | 🌙  | ER, FN, HX, RI         | 🌙              | RI, FP     | 🌙        | ER     | PR                         |
| 保存往返（L2 内容比对）     | RI, DF, CM, VR | 🌙  | ER, FN, HX, XF, XP, CM | HX              | RI, VR     | 🌙        | ER, CE | —                          |
| 导出 PDF                    | FP, PC         | 🌙  | ER                     | 🌙              | FP         | 🌙        | 🌙     | —                          |
| 只读打开 / 运行时切换       | FP             | 🌙  | ER                     | 🌙              | FP         | 🌙        | FP     | PR                         |
| 插图后保存                  | ER             | ✱   | II                     | ✱               | II         | ✱         | —      | —                          |
| 评论                        | CM             | ✱   | CM                     | ✱               | CM         | ✱         | —      | PR（注释）                 |
| 再打开→再保存（幂等）       | RI             | ✱   | RI                     | ✱               | RI         | ✱         | RI     | PR                         |
| 打开失败可见 + 保存快速拒绝 | —              | —   | OF                     | —               | —          | —         | —      | OF                         |
| 环境类打开失败自动重试      | —              | —   | OR（故障注入）         | —               | —          | —         | —      | —（pdf 不经 convertToBin） |
| 裸 `document:save` 默认格式 | SD             | ✱   | FN                     | HX（→xlsx）     | SD         | ✱         | ER     | SD                         |

**✱ = 旧二进制格式，合成不出夹具，只能靠真实语料（🌙）。** 2026-09-12 起语料跑道
在 `CORPUS_DEEP=1`（夜间已开）下多走两步，都复用已经打开的那篇文档、不再开第二次：
**导出 PDF**（判 `%PDF-` magic）与**运行时只读**（上锁后仍可导出、解锁后必须还回来；#307）。
所以 ✱ 里的这两个动作现在是覆盖的，剩下没覆盖的是**插图**与**幂等**——两者都要再开一次
文档，成本是另一回事，等这两步的实际耗时有数据了再决定。

### A2. ODF (odt / ods / odp)

引擎读得了、文件选择器也提供，但上面那张表按 OOXML 的格式分列，把它们整族漏在外面
——这正是台账自己会过期的样子。它们由 `OD` = odf-formats.spec 覆盖：三种各自打开
（页内手拼最小 ODF 包）、存回原格式、导出 PDF，另加一条"文件选择器提供引擎能打开的
每一种格式"。

| 操作                  | odt | ods | odp                                 |
| --------------------- | --- | --- | ----------------------------------- |
| 打开（合成）          | OD  | OD  | OD                                  |
| 保存往返（L1）        | OD  | OD  | OD                                  |
| 导出 PDF              | OD  | OD  | OD                                  |
| 只读打开 / 仍可导出   | OD  | OD  | OD                                  |
| 再打开→再保存（幂等） | OD  | OD  | —（最小 odp 存回后再开 x2t 签名错） |
| 其余动作              | ⬜  | ⬜  | ⬜                                  |

## B. 输入特征

| 特征                                                                  | 覆盖                                                                                                                      |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| 文件名：ASCII / CJK / 空格括号 / 全角标点 / emoji / `&%'!` / 180 字符 | FN（xlsx 全部 7 种；docx CJK+ 空格；pptx CJK+`&%'!`+180 字符）                                                            |
| 体积：KB 级                                                           | 全部合成用例                                                                                                              |
| 体积：MB～60MB                                                        | `LD` = large-document.spec（2 MB / 2 万段 docx，正文长度 + 首中末三点 + 90s 预算）+ 🌙（EMP deck 6.5MB 产物）             |
| 编码：GBK CSV / GBK HTML 表                                           | `CE`（GBK CSV 真编辑器往返）+ HX + 单测                                                                                   |
| HTML 伪装 .xls/.xlsx                                                  | HX + 单测                                                                                                                 |
| 垃圾字节 / 截断 / 加密                                                | OF 三种：无签名的垃圾（嗅探期就被拒）、被腰斩的真 xlsx（要到读中央目录才失败）、加密的 xlsx（根本不是 zip，是 OLE2 容器） |
| 多 sheet                                                              | ER                                                                                                                        |
| 合并单元格 / 冻结窗格 / 公式 / 页眉页脚 / 修订 / 注音                 | `XF`（合并/公式/2 万行）+ `XP`（冻结窗格/筛选）+ `DF`（修订/页眉页脚）+ docx-ruby（注音底文）                             |
| 图表 / 嵌入对象                                                       | 🌙（取决于语料）；固定用例 ⬜                                                                                             |
| 图片（URL 插入）                                                      | ER（docx）+ `II`（xlsx / pptx）                                                                                           |
| 密码保护                                                              | OF（加密 xlsx 与其它坏输入走同一条可见失败路径，不转圈）；语料仍显式排除（CORPUS_EXCLUDE）                                |

## C. 运行环境

| 环境                                                                                         | 覆盖                                                                                                                                                                                                                                                                                                                                                                                   |
| -------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 手机视口（Pixel 5 模拟，桌面 vendor bundle）                                                 | `MS` = mobile-slide.spec（紧凑版式后的画布宽度与初始缩放 pptx/docx/xlsx、横屏挂载、缩放连打无错误、画布上下文丢失后重绘、窗口变窄时动态跟随）；真实安卓设备 ⬜                                                                                                                                                                                                                         |
| 全新 profile 冷启动                                                                          | 每个 Playwright 用例即冷 profile                                                                                                                                                                                                                                                                                                                                                       |
| SW 已控制页面（老用户）                                                                      | `SW` = sw-warm.spec（第二次加载由 SW 控制页面与编辑器 frame，打开 + 保存往返）；"SW 缓存旧构建"升级路径：策略改为新 SW 等待、无文档时才 SKIP_WAITING + 重载（`lib/sw-update.ts`，单测 `test/unit/sw-update.test.ts` + sw.js 契约）；双构建端到端 `SU` = sw-silent-update.spec（改写被服务的 `dist/sw.js` 模拟一次部署，`@serial` 独占跑）                                              |
| standalone 主站                                                                              | AS（加载 / manifest）+ `MT` = main-site.spec（hero 打开本地 docx → 打字 → Ctrl+S 下载；hero 新建 xlsx → Ctrl+S）                                                                                                                                                                                                                                                                       |
| 入口路径：`?file=<url>` / embed `document:open-url` / 落地页 `?open=local`（IndexedDB 交接） | `EP` = entry-paths.spec（另起本地 HTTP 源做跨域真实 fetch）                                                                                                                                                                                                                                                                                                                            |
| embed（iframe）                                                                              | ER / EA / 其余全部                                                                                                                                                                                                                                                                                                                                                                     |
| Docker 镜像                                                                                  | 同套 E2E（`test:e2e:docker`）；`docker-cache-headers.spec.ts` 另测非 localhost 的普通 HTTP 下 x2t 下载、解码与编译（#267），`docker-wasm.test.ts` 钉住镜像 gzip 与源 Brotli 解压后的字节一致                                                                                                                                                                                           |
| **线上站（edit.chaxus.com）**                                                                | `playwright.prod.config.ts` + `.github/workflows/prod-smoke.yml`（**每次 push main 等部署上线后即冒烟** + 手动；核心 spec，1 worker）；也可 `E2E_BASE_URL=<站点>` 跑任意 spec；首跑发现慢链路首存超时与线上 PDF 打不开（均已修）                                                                                                                                                       |
| **托管语义（CF Pages 模拟）**                                                                | `playwright.pages.config.ts` + CI job `e2e-pages`：`bin/build.sh` 真部署构建 + `wrangler pages dev`（复现 index.html→目录 308、`_headers`、`_redirects`），全套 PR 档 spec；托管契约单测 `test/unit/hosting-contract.test.ts`                                                                                                                                                          |
| 字体替换（渲染 / 导出）                                                                      | `FS` = font-substitution.spec：被替换的名字（Arial / Times / Calibri / SimSun / 微软雅黑）与背后真正的开源 family 指着同一个 catalog 位置，两次渲染必须逐像素相同（健康 ≤0.044%，错位时 0.56～0.62%，阈值 0.3%）；`PC` = pdf-cjk-export.spec：纯中文文档导出 PDF 再打开，页面墨迹必须还在（CFF 字体会让它掉到 0.02%）。文本跨过 U+A0，用 `pluginMethod_PasteHtml` 灌入（键盘会丢字符） |
| 字体交付（缓存）                                                                             | `FC` = font-cache.spec：同页第二次打开所有 `/fonts/NNN` 必须 SW 缓存或 CDN HIT 且 <60s（线上曾无缓存头 + SWR 每次重下 → PPT 打开数分钟；另一会话修 `_headers`/sw.js）；本地与线上冒烟都跑                                                                                                                                                                                              |
| Chromium                                                                                     | 全部                                                                                                                                                                                                                                                                                                                                                                                   |
| WebKit / Firefox                                                                             | `playwright.browsers.config.ts`（夜间 `nightly-corpus.yml` 的 cross-browser job，本仓库唯一的非 Chromium 覆盖；与 ci.yml 同样把 `@serial` 分成两趟）                                                                                                                                                                                                                                   |
| 视觉比对（L3）                                                                               | `VR` = visual-roundtrip.spec（docx / xlsx / pptx：原始 vs 存回再打开逐像素）+ corpus `CORPUS_VISUAL=1`。**刻意不存基线图**：基线要跟着 vendor 升级和字体目录一起维护，而同一浏览器里的两次渲染不需要维护，也不会因为缺字形而假红                                                                                                                                                       |
| 性能预算（L4）                                                                               | corpus 报告按格式输出 open/save p50/p95；`SN` = slow-network.spec（`SLOW_NET=1`，CDP 节流 4 Mbps/150 ms、禁 SW：冷启动 + 首存 < 150 s，实测首存约 44 s；夜间 job `budgets`）；xlsx-features 2 万行 60 s 预算                                                                                                                                                                           |

## D. 交互入口（策略第 9 节）

| 层                                          | 覆盖                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| API 层 `asc_*` 枚举                         | ✅ `api-surface.spec.ts`（`API_SWEEP=1`，夜间档）：三编辑器全部零参 `asc_*`（word 218 / cell 218 / slide 161）逐个调用，每次查 L0 + 保存开关 + 状态向量（longAction/frameEditor/…）；`SWEEP_ONLY` 二分、`SWEEP_PROBE_EVERY` 真保存探针。首轮抓出禁区表 F 三条 + 守卫 6/7                                                                                                                                                                                                                    |
| UI 工具栏 / 菜单爬取                        | ✅ `ui-crawl.spec.ts`（`UI_CRAWL=1`，夜间档）：三编辑器逐页签点遍工具栏按钮，失败归因到具体按钮                                                                                                                                                                                                                                                                                                                                                                                             |
| 高频旅程动作库 `test/e2e/actions/`          | 部分：`actions/editor.ts`（waitForEditorReady / focusEditor / typeIntoDocument / saveAndCapture / editorHealth）+ `actions/fixtures.ts`（buildXlsx / buildPptx）；旅程本体（插表/图/图表、查找替换、评论…）⬜                                                                                                                                                                                                                                                                               |
| seeded monkey                               | ✅ `monkey.spec.ts`（`MONKEY=1`，`MONKEY_SEED`/`MONKEY_STEPS`）：三编辑器各 150 步随机组合（快捷键 / 含 CJK 输入 / 导航 / 安全 asc_\*），每步查致命框 / 加载态 / 主线程响应（15s 上限）/ longAction（8s 去抖）；asc_onError 逐步归因、仅 Critical 判失败；末尾真保存；失败输出 seed+doc+step 与精确回放命令。首轮 150×3 干净；跑道教训：CJK 输入触发 2.8MB 字体加载期间 longAction 合法为真                                                                                                 |
| 快捷键 / 右键                               | 快捷键 ✅ `shortcut-surface.spec.ts`（`SHORTCUT_SWEEP=1`）：三编辑器 word 83 / cell 125 / slide 107 个真实键盘快捷键逐个按下，每次查致命框/asc_onError/longAction/加载态，末尾真保存；首轮全绿，唯一记录 cell `Cmd+Shift+L`（无数据区切筛选）报提示级 asc_onError。右键菜单 ⬜                                                                                                                                                                                                              |
| vendor 契约哨兵（hook 函数存在、wasm 哈希） | ✅ `vendor-contract.test.ts`（x2t_helper 的 12 个符号含双环境分支、解压后 wasm 的 sha256、压缩尺寸门、wasm 声明的内存、worker 入口）+ `offline-seam.spec`（vendor 自带的进程内服务端应答器 + x2t 的唯一接缝 + 跨 realm 安全）+ `plugin-availability.spec`（插件框架经 `editorConfig.plugins` 可达）+ `vendor-bad-image-url.test.ts`（离线补丁硬编码的那句中文 + 45 种语言的原文）+ `font-catalog-licensing.test.ts`（十张缩略图：瓦片数 ≥ family 数、解码像素数对头、png 与掩码逐字节相同） |

## E. escape 表（用户报出而矩阵未抓）

| 日期       | 现象                                                                                                     | 缺的维度                                                    | 处置                                                                                                                                                                                                                                                                                                |
| ---------- | -------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-08-15 | 真实 35 页 PPTX 编辑标题弹致命框                                                                         | C. SW 已控制页面（旧构建）                                  | 未复现于当前构建；最可能机制=部署时页面开着文档、旧 SW 被立即替换、旧页面懒加载到新构建分片（新旧混装）——已改 SW 等待策略；sw-warm.spec 覆盖 SW 控制页面                                                                                                                                            |
| 2026-08-15 | 插图后保存主线程假死                                                                                     | A. 插图后保存                                               | 已修 + ER 用例                                                                                                                                                                                                                                                                                      |
| 2026-08-15 | Save 按钮常灰                                                                                            | A. 键盘编辑→Save 按钮                                       | 已修 + ER 用例                                                                                                                                                                                                                                                                                      |
| 2026-08-15 | Firefox：2 万行表往返后偶发 `asc_onError -25 EditingError`；仅并发负载下复现                             | C. Firefox × B. 大文件                                      | 待复现；跨浏览器配置 retries:1 使其以 flaky 上报                                                                                                                                                                                                                                                    |
| 2026-08-15 | Firefox：`registration.update()` 未处理拒绝                                                              | C. Firefox                                                  | 已修（index.ts 加 catch）                                                                                                                                                                                                                                                                           |
| 2026-08-15 | 线上 PDF 打不开（CF Pages 308 目录重定向 vs vendor common 加载器）                                       | C. 线上站（首跑 prod-smoke 抓到）                           | 已修（pdf 直挂 pdfeditor）+ pdf-route.spec；e2e-pages job 复现该托管语义                                                                                                                                                                                                                            |
| 2026-08-15 | 慢链路首存被 60s 超时误判                                                                                | C. 线上站 × 网络                                            | 已修（150/180s）+ slow-network.spec                                                                                                                                                                                                                                                                 |
| 2026-08-16 | 线上字体目录无缓存头 + SW 每次重下 → PPT 打开数分钟（用户报“本地秒开线上很慢”）                          | C. 线上站 × 托管缓存                                        | 已修（另一会话，_headers + sw.js）+ font-cache.spec；CF 边缘对无扩展名路径仍 DYNAMIC，需面板 Cache Rule                                                                                                                                                                                             |
| 2026-08-17 | Review→删除/解决评论（当前选区）在未聚焦网格时抛未捕获 TypeError 并漏开历史事务                          | D. UI 入口（爬取抓到）                                      | 已修（守卫 8 无选区即 no-op）+ comment-bulk-actions.spec                                                                                                                                                                                                                                            |
| 2026-08-16 | **PDF 从未真正加载**（编辑器挂载但停在骨架屏；此前用例只断言 iframe 路由）                               | A. pdf 列                                                   | 已修：`localOpenFromBinary` + onAppReady `openDocument({buffer})`；pdf-roundtrip.spec                                                                                                                                                                                                               |
| 2026-08-16 | docx 注音（`<w:ruby>`）底文一起丢失（夜间 POI 语料 L2 抓到）                                             | B. 内容特性                                                 | 已修（打开前展开为底文）+ docx-ruby.spec；注音本身为已知限制                                                                                                                                                                                                                                        |
| 2026-08-16 | 旧 `.ppt` 存为 pptx 后行距略紧（视觉差 1.6～7.2%，内容一致）                                             | B. 旧格式转换保真                                           | P3；corpus 旧二进制输入阈值 10% 标 `ok-legacy`                                                                                                                                                                                                                                                      |
| 2026-08-22 | 替换专有字体后全页 glyph 错位（`Hello` → `Fcjjm`，#170 上线一小时后 revert）                             | B. 字体 × 渲染                                              | 已修：改 `__fonts_infos` 的位置号而不是搬 `__fonts_files` 的文件名 + 新增 family 补 `g_fonts_selection_bin` 记录；font-catalog-licensing 不变式 + font-substitution.spec                                                                                                                            |
| 2026-08-22 | 导出 PDF 中文全空白（CFF 字体 x2t 嵌不进字形；编辑器里看不出来）                                         | B. 字体 × 导出                                              | 已修：CJK 改用 TrueType（Noto Sans/Serif SC 实例）+ pdf-cjk-export.spec；同时修好 #174 遗留的 `PDF_FONT_MANIFEST` 空槽位                                                                                                                                                                            |
| 2026-09-11 | 字体下拉滑到底抛 `RangeError: Invalid typed array length: 33600`，之后每次滚动再抛，文档不能编辑（#218） | D. UI 工具栏 / 菜单爬取 × 字体目录长度                      | 我们自己的回归：字体替换追加了 9 个 family，vendor 的缩略图精灵图还是 193 块。已修（`bin/font-thumbnails.mjs` 补齐十张图并从掩码重建 png）+ `font-picker-scroll.spec`（用户路径：滑到底）+ 单测钉住"瓦片数 ≥ family 数"，见 docs/explorations/2026-09-12-font-picker-sprite-shorter-than-catalog.md |
| 2026-09-12 | SW 交接后编辑器空白：所有请求 200，只有编辑器 iframe 自己的文档请求被中止，无任何 console 错误           | C. SW 换手（页面启动时控制权已换，收不到 controllerchange） | 已修（`lib/onlyoffice/frame-watchdog.ts`：frame 沉默 25s 且为空则重取一次文档）+ `frame-watchdog.test.ts`；由 CI 上的 `sw-silent-update` trace 抓到                                                                                                                                                 |

## F. 集成禁区（API 枚举发现，任何集成路径都不得调用）

| API                                                                                                   | 后果                                                                                                                                                  | 来源                                                                                                                                    |
| ----------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `asc_stopSaving()`                                                                                    | 本会话内永久禁用保存（word / cell 均确认）；配对信号是 `asc_continueSaving`（decrementCounterLongAction）                                             | api-surface 枚举（2026-08-15）；SKIP-with-note                                                                                          |
| `asc_editChartInFrameEditor()` / `asc_editOleTableInFrameEditor()`（无图表选区 / 无 frame editor 时） | `sync_StartAction(BlockInteraction)` 后抛错，`isLongAction()` 永真 → 之后所有 `asc_DownloadAs` 静默丢弃、永远不能保存。**UI 可达**（图表右键 / 双击） | 二分至单方法（pptx）；已修：`prepareEditorIframe` **守卫 6** 复位计数器 + ER 用例 "a failed chart-editor entry does not disable saving" |
| `asc_runAutostartMacroses()`                                                                          | 同类计数器泄漏（三编辑器均见 longAction 卡 true，碰巧被后续 undoAllChanges/startEditCrop 复位）                                                       | 守卫 6 一并覆盖（returnOnRelease）                                                                                                      |
| `asc_EditSelectAll()` → `asc_GetSeriesSettings()`（cell）                                             | 全表 1048576×16384 选区建图表序列 → 主线程卡死 → "Array buffer allocation failed" → 渲染进程崩 / 再不能保存。**UI 可达**（Ctrl+A → 插入图表）         | 二分至最小二元组合；已修：**守卫 7** 调用期把选区钳到已用区域（10ms 完成）+ ER 用例 "select-all then chart series settings…"            |
| `asc_SetSilentMode`                                                                                   | 洗清：slide/cell 上是空函数，不是保存杀手                                                                                                             | 已从 SKIP 移除                                                                                                                          |
