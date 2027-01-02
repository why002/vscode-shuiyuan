# AGENTS.md

本文件记录本项目的长期背景与协作约定，供后续开发（包括 AI 助手）参考。用户使用中文交流，回复与项目文档保持中文。

## 项目简介

VS Code 扩展「水源社区」：在 VS Code 中撰写、预览、发布和更新上海交通大学水源社区（shuiyuan.sjtu.edu.cn，Discourse）的主题与回帖。UI 与提示文案全部使用中文。

## 常用命令

- `npm install`：安装依赖
- `npm run typecheck`：TypeScript 类型检查
- `npm run build`：esbuild 开发构建（含 sourcemap）
- `npm run watch`：监听构建
- `npm run package`：生产构建并用 vsce 打包出 `vscode-shuiyuan-*.vsix`
- `npm run preview:check`：预览对照回归（本地渲染 vs 站点引擎快照 `scripts/preview-check/site-render.json`）
- `npm run preview:capture`：打印浏览器采集脚本，在已登录水源页面控制台执行后把 JSON 存为快照

提交前至少执行 `npm run typecheck && npm run build`；发布前执行 `npm run package`。
调试：用 VS Code 打开仓库根目录，按 F5 启动扩展开发宿主，会自动打开 `test-workspace`。

## 必须遵守的约定

1. **插件只处理 `.shuiyuan` 文件**。文件识别、标题栏按钮、快捷键、资源管理器右键菜单、图片插入都只针对 `.shuiyuan`；**不得改变 `.md` 的编辑、预览、快捷键或菜单行为**（用户明确要求）。新增功能时不要为 `.md` 增加任何入口或写入逻辑。
2. **不要移除 `.vscode/settings.json` 中的 `"debug.javascript.enableNetworkView": false`**。这是规避 VS Code 1.139+ 中 js-debug Network 视图导致扩展宿主以 code 134 崩溃的绕过方案（[microsoft/vscode#336233](https://github.com/microsoft/vscode/issues/336233)）。若 F5 闪退，先确认该设置仍在、且 VS Code 打开的是仓库根目录；也可让用户把该设置加到用户设置。
3. **预览图标与 VS Code Markdown 的「Open Preview to the Side」保持一致**：使用 codicon `open-preview`（分栏 + 放大镜）的形状，light `#424242`、dark `#C5C5C5`。
4. **发布设置集中填写**：标题、分类、标签在发布时弹出的设置窗口中填写；新建主题必须选择分类；更新时分类可选「保持原分类」。标签候选按所选分类从站点 `/tags/filter/search`（`filterForInput=true`）获取：只显示该分类允许的标签，分类的必选标签组（组名 + 最少数量）与最少标签数会提示并在提交前校验；**只能点选已有标签，不允许新建标签**（不得提供自由输入）。标题预填优先级：frontmatter `title` → 正文第一个一级标题 → 文件名。**回复草稿（frontmatter 含 `reply_to`）不弹设置窗口**，按 `Ctrl+Alt+P` 直接发布/更新回复。
5. **更新已有主题用快照 diff**：依据 workspaceState 快照判断标题/分类/标签是否变化，只有变化时才 `PUT /t/{topic_id}.json`；缺省字段不覆盖，避免误清空分类或标签。回复不走快照：有 `post_id` 时直接 `PUT /posts/{post_id}.json` 更新该回复。
6. **写回容错**：发布成功但写回 frontmatter 失败时，提示手动补充 `topic_id`/`post_id`（回复为 `post_id`），不要抛错，避免用户再次发布造成重复主题/回复。
7. **鉴权安全**：使用 Discourse 设备码授权（Device Authorization Grant）；API Key 与私钥只存 VS Code SecretStorage，任何日志/提示都不得输出 key 或私钥。
8. **界面与错误文案用中文**；水源服务端返回的错误（如 422 的 `errors`）原样展示，不硬编码长度/标签规则。
9. **网络与限流**：扩展宿主的 fetch 不读取系统代理；分类和 emoji 使用会话缓存，发布流程加单飞保护，注意水源约 60 次/分钟的限流。
10. **代码风格**：保持精简，不写无意义注释；不做与当前任务无关的重构；新增依赖前先确认必要性。
11. **不要写入用户个人信息**：示例、文档、注释和提交内容中不得出现用户的真实水源用户名或个人账号；`@提及` 示例使用 `@discobot` 这类站点内置机器人占位。
12. **图片/文件工作流**：插入图片复制到帖子同目录 `image/`、插入文件复制到 `file/`，正文插入相对链接（图片 `![](image/…)`，文件 `[文件名](file/…)`）；发布/更新时按内容 sha256 缓存上传，发送内容与成功后写回的链接使用 `upload://`；任一张图片或文件校验/上传失败都要中止发布并给出中文提示（含行号）；发布成功后清理当前帖子 `image/`、`file/` 中未被工作区内任何 `.shuiyuan` 引用的图片/文件（移入回收站，失败跳过）。
13. **定时发布以文件为准**：定时时间写在 frontmatter 的 `publish_at`（本地时间 `YYYY-MM-DD HH:mm`），扩展激活时扫描工作区与临时草稿目录并在运行期间轮询触发；触发前先移除 `publish_at`（保证只发布一次），任何一次发布成功（含手动发布）也会移除该键。主题的定时发布在设置时就把标题、分类、标签写入 frontmatter，触发时不再弹窗；到点时未登录则提示登录或取消，不丢弃任务。VS Code 未运行时无法发布（状态栏常驻任务数提醒；VS Code 无关闭前事件，无法拦截关闭），下次启动会询问补发或取消。定时发布失败（未登录、无法清除定时标记、发布接口报错等）只在 VS Code 内提示，不再调用系统通知（系统通知需要额外权限，已移除）。

## 架构速览

- `src/extension.ts`：激活、命令注册、维护 `shuiyuan.isPostFile` / `shuiyuan.hasLinkedPost` / `shuiyuan.isUnpublishedReply` / `shuiyuan.isScheduled` 上下文键（文件头部有 `reply_to`/`topic_id`/`post_id`/`url` 关联时，标题栏显示编辑按钮；回复草稿尚未发布时显示「发布回复」；frontmatter 含 `publish_at` 时启用「取消定时发布」）
- `src/auth.ts`：设备码登录（拿到设备码后自动复制到剪贴板，提示里也保留「复制设备码」按钮）、RSA 解密校验、SecretStorage、退出登录
- `src/api.ts`：Discourse API 封装、分类/emoji 缓存、标签候选搜索（`/tags/filter/search`，按分类过滤并返回必选标签组信息）、错误归一化（含内置短码别名表 `src/emoji-aliases.json`，数据来自 discourse-emojis，MIT）
- `src/publish.ts` + `src/publishDialog.ts`：发布/更新编排与 Webview 设置窗口（主题弹窗；标签按分类从站点获取为多选，支持搜索、必选组与最少数量提示及提交前复核，不可新建；回复草稿直接发布）；`publishScheduled` 供定时触发时无弹窗发布，发布成功后清除 `publish_at`
- `src/schedule.ts`：定时发布（「定时发布…」「取消定时发布」「查看定时发布…」）。`publish_at`（本地时间 `YYYY-MM-DD HH:mm`）为唯一依据：激活时扫描工作区 `**/*.shuiyuan` 与扩展存储 `temp-drafts/`，保存/文件变化时刷新，每 15 秒检查到期任务并发布；任务身份用规范化后的本地路径（不用 `uri.toString()`，同一文件可能被监听事件与文档 URI 记为两种形式），触发前先移除 `publish_at` 避免重复发布；到期时未登录会提示登录或取消；启动时发现已过期的任务（超过 1 分钟宽限）询问立即发布或取消；主题在设置定时时把标题、分类、标签写入 frontmatter，回复只需 `reply_to`；状态栏用户名菜单的「定时发布…」先选择定时发布主题帖或回复贴，当前文件类型匹配则直接使用；不匹配时主题帖列出工作区与临时草稿中的主题帖供选择，回复贴询问要回复的主题，创建回复草稿（当前文件为未关联草稿则直接标记为该主题的回复）后再设置时间；待发布任务时在状态栏常驻显示任务数（悬停查看最近任务，点击打开列表）
- `src/reply.ts`：回复主题命令（「回复主题…」），按链接/ID 解析主题并在弹窗中确认标题；当前文件头部未关联帖子且正文非空时直接发布为回帖，否则创建/标记回复草稿；「临时回复主题…」直接创建临时草稿
- `src/tempDrafts.ts`：临时主题/回复草稿，位于扩展全局存储的 `temp-drafts/`（工作区外，每个草稿一个独立目录）；草稿以 `file:` URI 打开（`globalStorageUri` 是 `vscode-userdata:`，直接打开会导致帖子功能不识别）；发布成功后由发布流程直接删除整个草稿目录（含 `image/`），发布失败保留
- `src/topicReader.ts` + `media/topicReader.css/js`：内置主题浏览 Webview（「浏览水源主题…」），用 `/t/{id}.json?page=N` 拉取 cooked HTML 与楼层信息，复用预览样式与 MathJax；底部固定栏的「回复主题」按钮创建整帖回复草稿，每层帖子的「回复」按钮创建该楼层回复草稿（frontmatter 写入 `reply_to_post_number`），回复草稿在阅读器对侧的编辑器组打开（保留阅读器可见），发布回复成功后若阅读器正显示该主题会自动刷新并定位到新楼层；阅读器可见时每 30 秒自动刷新当前视口内楼层所在的页（滚动时也会触发，每页 25 秒节流，内容变化才重绘并保持滚动位置），之前已翻到底时自动补上新增页；滚动到底部自动加载下一页，滚动到顶部自动加载上一页（跳到中间页后也会按需补齐两端，预置内容时保持滚动位置），支持分页加载、按楼层号跳转与一键跳到最后一楼（按首页楼层数估算每页大小换算页码，删除楼层造成的偏移会向后补页）与跳转浏览器。站点启用 secure uploads，`/secure-uploads/`（以及重定向到它的 `/uploads/short-url/`）图片在 Webview 中无登录 Cookie 无法直接加载，楼层图片由 Webview 按需（IntersectionObserver）请求扩展宿主用 API Key 下载，按 URL 的 sha256 缓存到扩展全局存储 `topic-images/`（`src/remoteImages.ts` 共用缓存）后用 `asWebviewUri` 回填；下载串行限速以避开约 60 次/分钟的限流
- `src/topicLink.ts`：主题/回复定位解析（`/t/` 链接含主题 ID 与可选楼层号、`/posts/`、`主题ID/楼层号` 与纯数字）
- `src/pull.ts`：拉取我的主题 / 按链接或 ID 拉取主题与指定楼层回复（`/t/<主题ID>/<楼层号>` 或 `主题ID/楼层号` 会按 `post_id` 查重并拉取该回复为回复草稿，覆盖时保留未知 frontmatter）、覆盖确认
- `src/frontmatter.ts`：YAML frontmatter 解析与写回（保留未知键/注释）
- `src/postFile.ts`：`.shuiyuan` 文件识别、新建主题/回复帖子、按 topic_id / post_id 查找本地文件
- `src/markdown.ts` + `src/preview.ts` + `media/`：水源同款预览（本地 markdown-it 渲染）；BBCode 预处理全程维护行号映射，渲染出的块元素带 `data-line` 源码行号，支持双向定位（双击源码中的文本时预览滚动到对应块并高亮，双击预览中的块时编辑器跳到对应行）；`upload://` 本地副本缺失（发布后已清理）或正文直接引用站点 uploads 链接时，预览经扩展宿主带 API Key 下载并缓存到 `topic-images/` 后显示（失败按 60 秒退避，不打断预览）；正文含 `<div data-theme-toc="true"> </div>` 标记时，Webview 按渲染后的标题生成目录：宽窗口（≥1040px）固定在右侧并随滚动高亮当前章节；窄窗口收起到右侧，点右缘的「目录」按钮以浮层展开（点击条目跳转后自动收起）
- `src/graphviz.ts` + `media/graphviz/`：`[graphviz]` 图表的本地渲染，按需加载 viz.js 2.1.2（Graphviz 2.40.1 引擎，MIT/EPL，见 `media/graphviz/LICENSE`）在扩展宿主中把 DOT 渲染为 SVG
- `src/emojiCompletion.ts`：`.shuiyuan` 内输入 `:` 触发的 emoji 短码补全，候选详情显示站点表情图片（需登录）
- `src/hashtagCompletion.ts`：`.shuiyuan` 内输入 `#` 触发的话题标签补全（需登录），直接调用站点 `/hashtags/search.json`（`order[]=category&order[]=tag&order[]=channel`），候选含分类（含子分类 `父slug:子slug`）、标签与水源聊天频道；显示服务端返回的 `text`，插入 `#` + 服务端返回的 `ref`（已包含必要的 `::category` / `::tag` / `::channel` 消歧后缀）；frontmatter 与代码区不触发
- `src/emojiPanel.ts` + `media/emojiPanel.css/js`：表情面板（「插入表情…」，`Ctrl+Alt+E`），用 `/emojis.json` 的分组做左侧分类，支持按名称与别名搜索；「常用」按最近插入记录（全局存储，最多 32 个，可清空），站点返回的 `favorites` 作为首次使用的默认列表；点击后把 `:短码: ` 插入打开面板时对应的 `.shuiyuan` 光标处，面板保持在侧边可继续选择
- `src/bbcodeCompletion.ts`：`.shuiyuan` 内输入 `[` / `[/` 触发的 BBCode 补全（块级 `quote`/`details`/`spoiler`/`excerpt`/`center`/`indent`/`grid`/`graphviz`/`poll`/`wrap`/`date`/`date-range` 与行内 `b`/`i`/`u`/`s`/`small`/`color`/`size`/`code`/`url`/`email`/`img`，开标签自动带闭合标签；`poll`/`grid` 标签内支持参数补全，候选项带说明面板与完整说明页链接）
- `src/htmlCompletion.ts`：`.shuiyuan` 内输入 `<` / `</` 触发的 HTML 行内标签补全（`mark`/`del`/`ins`/`kbd`/`sup`/`sub`/`big`/`small`/`abbr`/`b`/`strong`/`i`/`em`/`s`/`strike`/`code`，开标签自动带闭合标签；输入 `<div` 可补全主题目录标记 `<div data-theme-toc="true"> </div>`（仅在主题帖正文开头——首个内容行及其之前的空行——提供，回复草稿与其他行不出现），放在正文首行由站点生成目录；frontmatter、围栏代码块与行内代码内不触发；站点会剥离的 `u`/`cite`/`dfn`/`q`/`var`/`samp`/`tt`/`font`/`center` 不提供补全，预览同样剥离这些标签）
- `src/latexCompletion.ts`：`.shuiyuan` 公式区域内输入 `\` 触发 LaTeX 命令补全（结构、希腊字母、运算符、大符号/函数、字体、间距、环境，候选带中文说明），输入 `$` 插入公式分隔符，`\begin{` / `\end{` 后触发环境名补全；frontmatter、代码块、行内代码与 `[code]` 内不触发
- `syntaxes/shuiyuan-math.tmLanguage.json`：数学公式语法注入（`$…$`、`$$…$$`、`\(…\)`、`\[…\]` 及 `$$`/`\[` 单独成行的多行块），作用在 `source.shuiyuan` 的 markdown 段落内
- `syntaxes/shuiyuan-inline.tmLanguage.json`：行内覆盖注入，把 `~~…~~` 的 `markup.strikethrough` 改为自定义 scope（编辑器内不再渲染删除线、内容保持清晰可读；预览仍按站点样式渲染删除线）
- `media/mathjax/`：随扩展附带的 MathJax 4.1.3（Apache-2.0，见 `media/mathjax/LICENSE`）`tex-mml-chtml.js`（TeX + MathML 输入、HTML/CHTML 输出，与站点默认一致）及 `fonts/mathjax-newcm-font/chtml/` 本地字体（woff2 与按需加载的 dynamic 字形分片，`loader.paths.fonts` / `chtml.fontURL` 指向本地，离线可用），预览 Webview 按站点插件同样的方式渲染 `span.math` / `div.math`（隐藏原文，用 `\(…\)` / `\[…\]` 包裹后 typeset）
- `src/bbcodeHelp.ts`：BBCode 使用说明页（`shuiyuan.bbcodeHelp`），复用预览渲染与样式列出标签与 `poll`/`grid` 参数表
- `src/tagHighlight.ts`：`.shuiyuan` 内 BBCode 标签 `[…]` 与 HTML 标签 `<…>` 的嵌套彩虹高亮，标签连同空格参数整体着色，层级循环使用主题括号色 `editorBracketHighlight.foreground1-3`；自闭合/内联组件标签（`[date=…]`、`[date-range=…]`、`<br/>`、`<br>` 等）、图片（Markdown `![…](…)`、`[img]…[/img]`）、链接（Markdown `[文字](链接)` 整段）与表情短码 `:name:` 共用强调色 `charts.green`；数学公式区域（`$…$`、`$$…$$`、`\(…\)`、`\[…\]` 及多行块，边界规则与站点 Math 插件一致）使用 `charts.orange` 强调色，`@提及` 使用 `terminal.ansiCyan` 强调色；frontmatter、围栏代码块、行内代码与 `[code]` 内容跳过；`package.json` 的 `configurationDefaults` 为该语言关闭了原生括号对着色，避免与装饰颜色冲突
- `src/upload.ts`：插入图片（复制到帖子同目录 `image/` 并插入 `![](…)`，仅 `.shuiyuan`）与插入文件（复制到 `file/` 并插入 `[文件名](file/…)`，任意类型，仅 `.shuiyuan`）；编辑器标题栏的「插入」按钮（`shuiyuan.insertMenu` 下拉子菜单）聚合插入图片、插入文件、插入表情三个命令
- `src/imageDrop.ts`：往 `.shuiyuan` 编辑器里拖入图片文件时自动复制到 `image/` 并在拖放位置插入相对链接（`DocumentDropEditProvider`；支持从系统资源管理器拖入与从 VS Code 资源管理器拖拽，多张按拖入顺序插入；含非图片文件或非 png/jpg/jpeg/gif/webp/svg 时不接管，交给 VS Code 默认行为；超过 25MB 的图片跳过并提示）
- `src/imagePaste.ts`：剪贴板图片粘贴（`DocumentPasteEditProvider`，仅 `.shuiyuan`）：在正文粘贴截图等剪贴板位图、或从资源管理器复制的图片文件时，把图片写入帖子同目录 `image/`（按内容 sha256 去重，同名不同内容加序号；只处理 png/jpg/jpeg/gif/webp/svg，超过 25MB 提示并跳过），并在光标处插入 `![名称](image/…)`；新文件通过 `DocumentPasteEdit.additionalEdit` 创建，撤销粘贴会一并撤销文件创建
- `src/imagePathCompletion.ts`：`.shuiyuan` 内输入 `![描述](` 或路径中的 `/` 时补全图片路径：先列本帖 `image/` 下已有图片（直接插入 `image/…`），再列工作区内其他 png/jpg/jpeg/gif/webp/svg（接受补全时按内容复制到 `image/` 并插入相对链接；同名但内容不同会加序号并改正文链接，超过 25MB 报错并撤回链接）；frontmatter、围栏代码块、行内代码、转义与带协议的 URL 内不触发；`src/completionContext.ts` 存放它与 HTML 补全共用的 frontmatter/代码区判断
- `src/localImages.ts`：本地图片/文件扫描（内联图片与 `image/`、`file/` 下的普通链接）、复制去重、上传缓存（按内容 sha256 共用）、发布时上传替换与链接改写、发布后清理未引用附件
- `src/downloadUploads.ts`：状态栏菜单的「下载图片到本地」（`shuiyuan.downloadUploadImages`）——扫描当前帖子正文里的 `upload://` 图片，按短链经扩展宿主带 API Key 下载（secure uploads 同样适用），按内容去重写入帖子同目录 `image/`（文件名取图片 alt，去掉非法字符，重名自动加序号），并把正文对应链接改写为 `image/…`，便于重新发布时再次上传
- `src/remoteImages.ts`：站点 uploads / secure uploads 图片的共享磁盘缓存（全局存储 `topic-images/`，按 URL 的 sha256 命名），主题浏览按需下载与预览回退共用
- `syntaxes/shuiyuan.tmLanguage.json` + `language-configuration.json`：自定义语言与语法高亮
- `test-workspace/水源/示例主题.shuiyuan`、`test-workspace/水源/公式对照.shuiyuan`：F5 调试与预览回归样例（后者覆盖 LaTeX 公式写法）
- `scripts/preview-check.mjs` + `scripts/preview-check/`：预览对照回归，样本集 + 站点引擎快照 + 残留差异对比；站点升级后重新采集快照并运行 `npm run preview:check`，即可发现 BBCode 支持变化

## 文件格式

```yaml
---
title: 标题
category_id: 32        # 或 category: 中文分类名
tags: [标签1, 标签2]
topic_id: 12345        # 首次发布后自动写入
post_id: 67890         # 首次发布后自动写入
url: https://shuiyuan.sjtu.edu.cn/t/12345
publish_at: 2026-12-12 08:00  # 定时发布时间（本地时间），到点自动发布，触发前自动移除
---
正文 Markdown……
```

没有 frontmatter 的 `.shuiyuan` 草稿也可直接发布，发布时会自动补全。

回复草稿由「回复主题…」、主题浏览页或从回复链接/`主题ID/楼层号` 拉取创建，用 `reply_to` 标记目标主题；发布后写回回复的 `post_id` 与链接，再次发布即更新该回复（不写 `topic_id`，避免与主题文件的本地去重混淆）。回复指定楼层时额外写入 `reply_to_post_number`，发布时作为 `POST /posts.json` 的 `reply_to_post_number` 参数，站点显示为对楼层的回复：

```yaml
---
topic_title: 主题帖标题   # 目标主题帖标题（回复时自动写入第一行）
reply_to: 12345        # 目标主题 ID
reply_to_post_number: 12  # 仅楼层回复：目标楼层（主题浏览页点击某层的「回复」时写入）
post_id: 67890         # 发布后自动写入（回复的帖子 ID）
url: https://shuiyuan.sjtu.edu.cn/t/xxx/12345/12
---
回复正文……
```

图片放在帖子同目录的 `image/` 下，正文使用 `![描述](image/文件名)` 内联语法；发布 / 更新时自动上传，发送内容与成功后写回的链接为 `upload://`。在正文输入 `![描述](` 或路径中的 `/` 会补全图片路径（本帖 `image/` 与工作区内的图片）。

附件放在帖子同目录的 `file/` 下，正文使用 `[文件名](file/文件名)` 链接语法；发布 / 更新时同样自动上传并写回 `upload://` 链接（站点显示为可下载链接）。预览中未发布前点击 `image/`、`file/` 下的本地链接会用系统默认程序打开本地文件，发布后回退为站点链接；其他相对路径按站内相对链接处理，不上传也不改写。

## 快捷键

- `Ctrl+Alt+P`（mac `Cmd+Alt+P`）：发布 / 更新
- `Ctrl+Alt+V`（mac `Cmd+Alt+V`）：水源预览
- `Ctrl+Alt+E`（mac `Cmd+Alt+E`）：插入表情
- `Ctrl+Alt+U`（mac `Cmd+Alt+U`）：插入本地图片

编辑器标题栏只有一个「插入」下拉按钮，点击后在菜单中选择插入图片 / 插入文件… / 插入表情…；插入文件没有独立快捷键，可通过下拉菜单、右键菜单或命令面板使用。

## 已知限制与 Roadmap

- 定时发布只在 VS Code 运行期间执行（扩展宿主在运行即可，窗口无需保持聚焦）：到点时若 VS Code 未运行，下次启动会询问立即发布或取消；系统休眠时会在唤醒后补发。触发前会先移除 `publish_at`，若发布会失败（网络、权限等），需要重新设置定时发布。定时发布支持新主题、更新与回复；主题的标题、分类、标签在设置定时时写入 frontmatter，之后修改这些值会影响触发时的发布。
- BBCode 的块级/行内区分与站点一致（站点用 markdown-it 的块级规则解析，块级标签只在「块内容起点」触发）：`[quote]`、`[details]`、`[center]`、`[excerpt]`、`[indent]`、`[grid]`、`[wrap]`、`[spoiler]`、`[poll]`、`[graphviz]`、`[code]` 写在行首、`>` 引用行或列表项（含 `> - ` 组合）里才按块级渲染，写在行内时原样保留（`[code]`/`[spoiler]` 按行内 `<code>`/`<span>` 渲染，`[code]`/`[spoiler]` 还要求整行以闭合标签结尾才算块级）；生成的 HTML 会按前缀补 `>` 或等宽缩进以留在引用/列表内，代码块与图表内容先剥掉前缀再重新缩进。
- 回帖已支持：回复草稿用 `reply_to` 关联目标主题，发布/更新走 `/posts.json` 与 `PUT /posts/{post_id}.json`。主题浏览页每层楼层的「回复」支持回复指定楼层（`reply_to_post_number`）；「回复主题…」命令仍为整帖回复。暂不支持引用（quote）某一楼层。
- 预览为本地 markdown-it 渲染，与网页存在差异：不支持 onebox 卡片、代码语法高亮；BBCode 支持 `[quote]`、`[spoiler]`、`[details]`、`[excerpt]`、`[center]`、`[indent]`、`[grid]`、`[graphviz]`、`[poll]`（静态展示，不可投票）、`[wrap]`、`[date]`/`[date-range]` 及行内 `[b][i][u][s][small][color][size][code][url][email][img]`；站点不支持 `[sub][sup][del][ins][mark][hr][math]` 与排版类标签（`[left][right][justify][floatl][floatr]`）。`[graphviz]` 用随扩展附带的 viz.js（Graphviz 2.40.1）在扩展宿主渲染为 SVG，仅在正文出现图表时加载引擎，渲染失败显示错误与源码；站点 Graphviz 与本地版本不同，输出可能有细微差异。排版按站点实测计算样式对齐（16px Arial/1.5、标题 1.5157/1.3195/1.1487/1/0.8706/0.7579em、引用块 `#f9f9f9` + 4.6667px 左条、代码块 `#f2f2f2` 12px、表格仅横线分隔等）；站点会剥离 `<u>`/`<cite>`/`<dfn>`/`<q>`/`<var>`/`<samp>`/`<tt>`/`<font>`/`<center>`（保留文字），预览同样剥离，`<mark>`/`<del>`/`<ins>`/`<kbd>`/`<big>`/`<small>`/`<abbr>`/`<sup>`/`<sub>` 保留并按站点样式显示；脚注只在正文显示上标引用（悬停查看内容），文末脚注列表与站点一致隐藏；`[date]` 默认显示按 `timezone` 本地化的中文日期，悬停显示带星期与时区的完整日期时间。正文中的 `#分类`、`#标签`、`#聊天频道`（含子分类 `父slug:子slug` 与 `::category` / `::tag` / `::channel` 消歧写法）在登录后按站点 `/hashtags` 解析结果渲染为与水源一致的 `a.hashtag-cooked` 链接（使用站点返回的 `relative_url`、`text`、颜色与样式：分类色块支持双色渐变、标签与频道图标），未知名称保留原样，未登录时不渲染。
- Discourse Math 公式支持 `$…$`、`\(…\)`（行内，不能换行）与 `$$…$$`（独占一行或 `$$` 单独成行）、`\[…\]`（块级），行内 `$` 采用与站点插件相同的边界启发式（空格/标点/中文标点旁才生效，`20$`、`$5 and $6` 不渲染），frontmatter、代码块、行内代码、`[code]` 与转义 `\$` 内不解析；`[math]` BBCode 与 ASCIIMath `%…%` 站点不支持，预览同样不处理。预览用随扩展附带的 MathJax 4.1.3（与站点同版本，HTML/CHTML 输出，字体随扩展离线附带）在 Webview 内渲染，渲染方式与站点插件一致（`startup.typeset: false`，隐藏原文后 typeset `\(…\)`/`\[…\]` 包裹的包装元素），排版基本一致，语法错误按 MathJax 默认样式以红字显示。编辑器内 LaTeX 补全仅在公式区域内触发。
- BBCode 补全已支持（输入 `[` 触发开标签片段、输入 `[/` 列出闭合标签，与预览支持范围一致；`[quote ai]`/`[details=标题 ai]` 提供 AI 标记片段）；emoji 短码补全已支持（输入 `:` 触发，候选详情显示表情图片，需登录）；HTML 行内标签补全已支持（输入 `<` 触发开标签、输入 `</` 列出闭合标签），预览中的 `mark`/`ins`/`del`/`kbd`/`big`/`small`/`sup`/`sub` 等标签样式已对齐 Discourse 官方 `.cooked` 规则；图片路径补全已支持（输入 `![描述](` 或路径中的 `/` 触发，先列本帖 `image/` 图片、再列工作区图片，工作区图片在接受补全时复制进 `image/`）。
- 支持 Discourse「AI 生成内容」标记：代码围栏 ` ``` ai ` / ` ```wasm ai `、`> [!AI]`、`[quote ai]`、`[details=标题 ai]`，预览与站点一致显示「AI」徽标（`span.ai-badge`，伪元素生成文字；代码块右上角绝对定位、引用块右侧浮动、折叠详情标题行右侧）。
- 图片与文件超过 25MB 会在插入与发布时本地拦截；发布成功后会清理帖子 `image/`、`file/` 目录中未被工作区内任何 `.shuiyuan` 引用的图片/文件（含已改写为 `upload://` 的本地副本，移入回收站），之后 `upload://` 预览回退站点短链；引用式图片与 HTML `<img>` 不会自动上传，引用式链接同样不上传。
- 临时草稿（「新建临时主题」「临时回复主题…」）保存在扩展全局存储目录，不占用工作区；发布成功后整个草稿目录被直接删除（不可恢复），之后要修改已发布内容需重新拉取；发布失败时草稿保留，可继续编辑重试。

## 仓库与提交

- `.gitignore` 已忽略 `node_modules/`、`dist/`、`*.vsix`、日志与系统临时文件；`dist/` 不提交。
- 仓库首次提交由用户完成；除非用户明确要求，不要执行 `git commit` / `git push`。
