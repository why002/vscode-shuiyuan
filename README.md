# 水源社区（VS Code 扩展）

在 VS Code 里撰写、预览、发布和更新上海交通大学水源社区（shuiyuan.sjtu.edu.cn，Discourse）的主题与回帖。

## 功能

- **`.shuiyuan` 专用格式**：注册自定义语言，frontmatter 使用 YAML 语法、正文使用 Markdown 语法高亮；插件只处理 `.shuiyuan` 文件，`.md` 的编辑、预览和快捷键行为完全不受影响。
- **水源同款预览**：侧边 Webview 实时渲染，跟水源网页的 Markdown 效果一致（水源使用 markdown-it 渲染，本插件内置同一渲染引擎与水源 `.cooked` 风格样式）；支持 `@提及`、`:emoji:`、`[quote]`、`[spoiler]`、`[details]`、`[excerpt]`、`[center]`、`[indent]`、`[grid]`、`[poll]`（静态展示）、`[wrap]`、`[date]`/`[date-range]`、`[graphviz]`、行内 `[b][i][u][s][small][color][size][code][url][email][img]`、HTML 行内标签（`mark`/`del`/`ins`/`kbd`/`sup`/`sub`/`big`/`small` 等，样式对齐 Discourse 官方规则）、Discourse Math 公式（`$…$`、`$$…$$`、`\(…\)`、`\[…\]`，与站点同版本的 MathJax 本地渲染）、脚注、表格、`upload://` 图片短链，明暗主题跟随 VS Code。
- **LaTeX 补全**：在公式区域内输入 `\` 触发 LaTeX 命令补全（分数、根号、求和积分、希腊字母、矩阵/对齐等环境，候选项带中文说明），输入 `$` 插入行内/块级公式分隔符，输入 `\begin{` / `\end{` 后触发环境名补全；语法高亮覆盖 `$…$`、`$$…$$`、`\(…\)`、`\[…\]`。
- **emoji 补全**：在 `.shuiyuan` 中输入 `:` 触发短码补全（含 `:smile:` 等旧短码别名），选中后插入 `:短码:`；候选项详情中显示对应表情图片，需登录后使用。
- **BBCode 补全**：输入 `[` 触发块级（`[quote]`、`[details=标题]`、`[spoiler]`、`[excerpt]`、`[center]`、`[indent]`、`[grid]`、`[poll]`、`[wrap=名字]`、`[date=日期]`、`[date-range=范围]`）与行内（`[b]`、`[i]`、`[u]`、`[s]`、`[small]`、`[color=颜色]`、`[size=字号]`、`[code]`、`[url=链接]`、`[email]`、`[img]`）标签，输入 `[/` 列出闭合标签；`[poll]`、`[grid]` 支持参数补全（`type=`、`results=`、`chartType=`、`mode=` 等），候选项详情面板显示用法说明；插入开标签时自动补上闭合标签，光标停在中间。
- **HTML 补全**：输入 `<` 触发 HTML 行内标签补全（`mark`、`del`、`ins`、`kbd`、`sup`、`sub`、`big`、`small`、`abbr`、`b`、`strong`、`i`、`em`、`s`、`strike`、`code`），插入开标签时自动带上闭合标签、光标停在中间；输入 `</` 列出闭合标签。frontmatter、代码块与行内代码内不触发。
- **BBCode 使用说明**：运行「水源: BBCode 使用说明」（命令面板或状态栏菜单）打开内置参考页，列出全部支持的标签、`poll`/`grid` 参数表与示例；补全详情面板中的链接可一键打开。
- **浏览器授权登录**：使用 Discourse 设备码授权流程，无需手动复制 API Key，登录信息保存在 VS Code SecretStorage。
- **发布设置窗口**：发布/更新时弹出一个窗口，集中填写标题、分类、标签；标题默认用 frontmatter `title`、正文一级标题或文件名预填，确认后发布。
- **新建主题**：只需输入文件名即可创建 `.shuiyuan` 草稿，标题、分类、标签留到发布时再填。
- **发布 / 更新**：首次发布自动创建主题并把标题、分类、标签以及 `topic_id`、`post_id`、`url` 写回文件；之后修改正文再发布即为更新。
- **发布回复（回帖）**：运行「水源: 回复主题…」（或点击编辑器标题栏的回复按钮），粘贴目标主题链接或 ID 后，弹窗确认目标标题（是否回复到「xxx」），点「确定」即可发布；若当前打开的 `.shuiyuan` 头部没有关联标注（`reply_to`/`topic_id`/`post_id`/`url`），会把该文件直接作为回帖发布（正文为空时只改为回复草稿），否则新建回复草稿。发布无需填写标题、分类、标签，成功后写回回复的 `post_id` 和链接，再次发布即更新该回复。
- **临时草稿**：运行「水源: 新建临时主题」或「水源: 临时回复主题…」（命令面板或状态栏菜单）创建工作区外的临时 `.shuiyuan` 草稿（保存在扩展全局存储目录），不会在工作区留下文件；发布 / 更新成功后草稿目录（含 `image/`）会被直接删除，之后要修改已发布内容请用「从链接/ID 拉取主题…」重新生成文件。
- **拉取我的主题**：从最近主题列表或主题链接 / ID 把正文拉取到本地文件，方便继续编辑。
- **本地图片**：选择本地图片后复制到帖子同目录的 `image/` 文件夹，并在光标处插入相对链接；发布 / 更新时自动上传（按内容缓存，不重复上传），成功后链接改写为 `upload://`，并清理该目录中未被工作区任何 `.shuiyuan` 引用的图片（移入回收站）。
- 分类选择、在浏览器打开主题、状态栏快捷菜单、标题栏按钮与快捷键；标题栏按钮随文件状态切换：未关联帖子时显示「发布」「回复」，回复草稿尚未发布时显示「发布回复」，已发布或已关联主题后显示「编辑」。

## 使用

1. 打开一个工作区文件夹。
2. 运行「水源: 登录（浏览器授权）」，在浏览器中登录并授权页面显示的设备码。
3. 运行「水源: 新建主题」（或手动创建 `水源/xxx.shuiyuan`），直接写作；新建文件不需要 frontmatter，发布时自动补全。
4. 回复主题：运行「水源: 回复主题…」，粘贴主题链接或 ID，插件会创建回复草稿；写好后按 `Ctrl+Alt+P` 直接发布。
5. 临时发帖 / 临时回复：运行「水源: 新建临时主题」或「水源: 临时回复主题…」，草稿不会出现在工作区，发布成功后自动删除。
6. 按 `Ctrl+Alt+V`（macOS `Cmd+Alt+V`）打开水源风格预览；编辑时自动刷新。
7. 点击编辑器标题栏的发布图标，或按 `Ctrl+Alt+P`（macOS `Cmd+Alt+P`），在弹出的设置窗口中确认标题、分类、标签后发布（回复草稿不弹设置窗口，直接发布）。
8. 图片：按 `Ctrl+Alt+U` 选择本地图片，自动复制到帖子同目录的 `image/` 并插入链接，发布时一并上传。

## 文件格式

文件扩展名 `.shuiyuan`（插件不处理 `.md`）。新建文件不需要 frontmatter，直接写正文：

```markdown
正文……
```

发布时在弹出的设置窗口集中填写标题、分类、标签，成功后自动写回 frontmatter（`title`、`category_id`、`tags`、`topic_id`、`post_id`、`url`）。已有字段仅作为发布窗口的预填值：

```markdown
---
title: 标题
category_id: 32        # 或 category: 分类中文名
tags: [标签1, 标签2]
topic_id: 12345        # 首次发布后自动写入
post_id: 67890         # 首次发布后自动写入
url: https://shuiyuan.sjtu.edu.cn/t/12345
---
正文 Markdown……
```

- 扩展名为 `.shuiyuan` 的文件会被识别为水源帖子；没有 frontmatter 的草稿也可直接发布，frontmatter 会自动补全。
- 只有本人发布且仍可编辑的主题能拉取到正文。

回复草稿（由「水源: 回复主题…」创建）用 `reply_to` 标记目标主题，发布时直接回帖，不弹设置窗口：

```markdown
---
topic_title: 主题帖标题   # 目标主题帖标题（创建回复草稿时自动写入，放在第一行）
reply_to: 12345        # 目标主题 ID（创建回复草稿时自动写入）
post_id: 67890         # 发布回复后自动写入（回复的帖子 ID）
url: https://shuiyuan.sjtu.edu.cn/t/xxx/12345/12   # 发布回复后自动写入
---
回复正文……
```

## 配置

| 配置项 | 默认值 | 说明 |
| --- | --- | --- |
| `shuiyuan.siteUrl` | `https://shuiyuan.sjtu.edu.cn` | 水源站点地址 |
| `shuiyuan.postsFolder` | `水源` | 帖子文件存放目录 |
| `shuiyuan.defaultCategory` | 空 | 默认分类 ID 或中文名称 |

## 预览说明

- 预览 HTML 由本地 markdown-it 渲染（Discourse 同源引擎），样式为水源 `.cooked` 风格的本地近似，正文内容与网页基本一致。
- emoji 图片需要登录后从站点 `/emojis.json` 拉取，预览会把 `:短码:` 替换为站点图片；内置 Discourse 别名表，`:smile:`、`:thumbsup:` 等旧短码同样生效。未登录时保持原文，登录/退出后已打开的预览会自动刷新。
- `upload://` 图片会自动解析为水源短链地址；本地副本被清理后，预览直接使用站点短链。
- 草稿阶段的本地图片（如 `image/示例.png`）会直接预览本地文件。
- 发布成功后会清理当前帖子 `image/` 目录中未被工作区内任何 `.shuiyuan` 引用的图片（移入回收站）；正文已改写为 `upload://` 的本地副本也在清理范围内。
- 暂不支持：onebox 卡片、hashtag、代码语法高亮（highlight.js）。
- Discourse Math 公式按站点同一套 markdown-it 规则解析：行内 `$…$`、`\(…\)`（公式内不能换行），块级 `$$…$$`（独占一行或 `$$` 单独成行包裹）、`\[…\]`；`[math]` BBCode 与 ASCIIMath `%…%` 不支持。预览用随扩展附带的 MathJax 4（与站点同版本，HTML 输出，字体离线附带）在 Webview 内本地渲染，渲染方式与站点插件一致，排版基本一致；语法错误按 MathJax 默认样式以红字显示。
- BBCode 支持 `[quote]`、`[spoiler]`、`[details]`、`[excerpt]`、`[center]`、`[indent]`、`[grid]`、`[graphviz]`、`[poll]`、`[wrap]`、`[date]`/`[date-range]` 及行内 `[b]`/`[i]`/`[u]`/`[s]`/`[small]`/`[color]`/`[size]`/`[code]`/`[url]`/`[email]`/`[img]`，输入 `[` 可自动补全（含闭合标签）；`[poll]` 在预览中按站点发布后的样式静态展示（选项、投票人数与说明，不可投票），`[grid mode=carousel]` 预览为可切换的轮播（箭头、圆点或计数），`[date]` 预览显示为按 `timezone` 本地化的日期（如 `2026年1月1日`）或 `format` 格式，悬停显示带星期与时区的完整时间。emoji 短码补全已支持（输入 `:` 触发，候选详情显示表情图片）；HTML 行内标签补全已支持（输入 `<` 触发，开标签自动带闭合标签），`mark`/`ins`/`del`/`kbd`/`big`/`small`/`sup`/`sub` 等标签按 Discourse 官方 `.cooked` 样式渲染。
- `[graphviz]` 用与站点同类的 Graphviz 引擎（viz.js 2.1.2 / Graphviz 2.40.1，随扩展离线附带）在本地渲染为 SVG，样式对齐站点（灰底、16px 内边距、居中、超宽可滚动）；只有正文出现图表时才加载引擎；DOT 语法错误时显示错误信息与原始代码。
- 支持 Discourse 的「AI 生成内容」标记：代码围栏 ` ``` ai ` / ` ```wasm ai `（语言后加空格与 `ai`）、Markdown 引用 `> [!AI]`、`[quote ai]`、`[details=标题 ai]`，预览在对应位置显示与站点一致的「AI」徽标（标记行/徽标样式同站点）。
- 预览的排版按站点实测值对齐：正文 16px Arial/1.5，标题使用站点字号比例（1.5157/1.3195/1.1487/1/0.8706/0.7579em），代码与引用块、表格、列表、details、投票边框等均取站点计算样式。站点会剥离 `<u>`、`<cite>`、`<dfn>`、`<q>`、`<var>`、`<samp>`、`<tt>`、`<font>`、`<center>` 标签（保留文字），预览同样剥离；`<abbr>`、`<mark>`、`<del>`、`<ins>`、`<kbd>`、`<big>`、`<small>`、`<sup>`/`<sub>` 等保留并按站点样式显示；脚注在正文中显示上标引用，悬停可看内容（站点同样不显示文末脚注列表）。

## 已知限制

- 回帖按整个主题回复，暂不支持指定回复某一楼层；回复草稿在帖子目录新建，发布后修改正文再次发布即更新该回复。
- 临时草稿发布成功后会被直接删除（不可恢复），无法继续用本地文件更新；发布失败时草稿保留在扩展存储目录，可继续编辑重试。
- 扩展宿主的网络请求不读取系统代理设置；若需要代理，请让 VS Code 本身可以直连水源。
- 水源接口限流约每分钟 60 次请求，分类与 emoji 列表会在当前会话中缓存。
- 发布时自动上传仅支持正文中的内联 Markdown 图片（图片放在帖子同目录 `image/` 下，用感叹号加方括号描述、括号内写相对路径引用，即「插入图片」命令生成的形式）；引用式图片与 HTML `<img>` 不会被自动上传。
- 清理只依据工作区内 `.shuiyuan` 的引用判断；`.md` 等其他文件对 `image/` 图片的引用不会被识别，可能被当作未引用清理（删除会移入回收站，可恢复）。
- 标题长度、标签、分类权限等限制以水源服务端返回的错误为准。

## 开发

```bash
npm install
npm run typecheck
npm run build
npm run package   # 生成 .vsix
```

调试：用 VS Code 打开本仓库，按 F5 启动扩展开发宿主（会自动打开 `test-workspace`）。

> 仓库的 `.vscode/settings.json` 已设置 `"debug.javascript.enableNetworkView": false`，用于规避 VS Code 1.139–1.147 中 js-debug Network 视图导致扩展宿主以 code 134 崩溃的已知问题（[microsoft/vscode#336233](https://github.com/microsoft/vscode/issues/336233)）。
