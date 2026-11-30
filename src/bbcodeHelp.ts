import * as vscode from 'vscode';
import { getSiteUrl } from './config';
import { renderPostMarkdown } from './markdown';

let helpPanel: vscode.WebviewPanel | undefined;

const HELP_MARKDOWN = [
  '# 水源 BBCode 使用说明',
  '',
  '`.shuiyuan` 支持水源（Discourse）的 BBCode 子集。输入 `[` 会触发标签补全，`poll`、`grid` 还支持参数补全；候选项的详情面板里也有用法说明。',
  '',
  '## 块级标签',
  '',
  '### 引用 quote',
  '',
  '```text',
  '[quote]被引用的内容[/quote]',
  '```',
  '',
  '也可以带上引用出处：',
  '',
  '```text',
  '[quote=来源]被引用的内容[/quote]',
  '```',
  '',
  '### 可折叠详情 details',
  '',
  '```text',
  '[details=点开看更多]',
  '详情内容，支持 Markdown。',
  '[/details]',
  '```',
  '',
  '省略标题时，网页上显示默认的「展开」。',
  '',
  '### 折叠剧透 spoiler',
  '',
  '```text',
  '[spoiler]剧透内容[/spoiler]',
  '```',
  '',
  '网页上需要点击或悬停才会显示。',
  '',
  '### 居中 center / 摘要 excerpt / 缩进 indent',
  '',
  '块级标签，独占一行生效：',
  '',
  '```text',
  '[center]居中内容[/center]',
  '',
  '[excerpt]用于主题列表摘要的内容[/excerpt]',
  '',
  '[indent]缩进引用样式的内容[/indent]',
  '```',
  '',
  '### 图片网格 grid',
  '',
  '用 grid 标签包裹多张图片，每行一张，自动分栏排列：',
  '',
  '```text',
  '[grid]',
  '![图1](image/1.png)',
  '![图2](image/2.png)',
  '[/grid]',
  '```',
  '',
  '参数均为可选：',
  '',
  '| 参数 | 取值 | 说明 |',
  '| --- | --- | --- |',
  '| `mode` | `grid`（默认）/ `carousel` | 网格排列 / 轮播展示（单张显示，箭头与圆点切换） |',
  '',
  '轮播预览与发布后一致：400px 高轨道，左右箭头与圆点切换（超过 10 张图片时显示「1 / N」计数），也可直接横向滚动或按左右方向键。',
  '',
  '### 图表 graphviz',
  '',
  '用 `[graphviz][/graphviz]` 包裹 Graphviz DOT 语言，站点渲染为图片，预览使用同一引擎本地渲染：',
  '',
  '```text',
  '[graphviz]',
  'digraph G {',
  '  a -> b;',
  '  b -> c;',
  '  a -> c;',
  '}',
  '[/graphviz]',
  '```',
  '',
  '语法参考 [Graphviz 文档](https://graphviz.org/)。渲染失败时预览会显示错误信息与原始代码。',
  '',
  '### 投票 poll',
  '',
  '问题写在 `# ` 开头的行，选项每行以 `* ` 开头：',
  '',
  '```text',
  '[poll type=regular results=always chartType=bar]',
  '# 午饭吃什么？',
  '* 食堂',
  '* 外卖',
  '[/poll]',
  '```',
  '',
  '参数均为可选，用空格分隔：',
  '',
  '| 参数 | 取值 | 说明 |',
  '| --- | --- | --- |',
  '| `type` | `regular`（默认）/ `multiple` / `number` / `ranked_choice` | 单选 / 多选 / 评分 / 排序（排序需站点支持） |',
  '| `results` | `always`（默认）/ `on_vote` / `on_close` / `staff_only` | 结果可见时机 |',
  '| `chartType` | `bar`（默认）/ `pie` | 结果图表（评分为柱状图） |',
  '| `public` | `true` | 公开投票人名单 |',
  '| `close` | 如 `2026-12-31` | 投票截止时间 |',
  '| `name` | 标识符，默认 `poll` | 投票名称，同帖多个投票时区分 |',
  '| `min` `max` | 数字 | 多选：可选数量下限/上限；评分：分值范围（默认 1–50） |',
  '| `step` | 数字，默认 `1` | 评分步长 |',
  '| `groups` | 群组名，逗号分隔 | 仅允许这些群组的成员投票 |',
  '| `status` | `open`（默认）/ `closed` | 投票初始状态 |',
  '| `dynamic` | `true` | 发布后允许增删选项 |',
  '',
  '本地预览与发布后的样式一致：单选/多选/评分为选项行（评分横排），排序选择为「弃权」下拉，右侧显示投票人数与说明（如「投票为公开」）；仅静态展示，不可投票。',
  '',
  '### 自定义容器 wrap',
  '',
  '```text',
  '[wrap=名字]',
  '内容',
  '[/wrap]',
  '```',
  '',
  '具体样式由站点配置决定。',
  '',
  '### 本地化日期 date / date-range',
  '',
  '```text',
  '[date=2026-01-01 timezone="Asia/Shanghai"]',
  '',
  '[date=2026-01-01 time="10:30" timezone="Asia/Shanghai" format="YYYY-MM-DD"]',
  '',
  '[date-range from=2026-01-01 to=2026-01-05 timezone="Asia/Shanghai"]',
  '```',
  '',
  '站内会按读者时区显示；本地预览显示为按 `timezone` 本地化的中文日期或 `format` 指定的格式，悬停显示完整时间。',
  '',
  '## AI 生成内容标记',
  '',
  'Discourse 支持标记由 AI 生成的内容，站点与预览会显示「AI」徽标：',
  '',
  '- 代码块：围栏开头三个反引号后空一格写 `ai`，或指定语言后加空格与 `ai`（如 `` ```wasm ai ``）。',
  '- Markdown 引用：第一行写 `> [!AI]`，该标记行不显示，引用块右上角出现徽标。',
  '- BBCode 引用与折叠：`[quote ai]…[/quote]`、`[details=标题 ai]…[/details]`。',
  '',
  '```text',
  '[quote ai]',
  'AI 生成内容',
  '[/quote]',
  '',
  '[details="AI 生成内容" ai]',
  'AI 生成内容',
  '[/details]',
  '```',
  '',
  '## 行内标签',
  '',
  '```text',
  '[b]粗体[/b]',
  '[i]斜体[/i]',
  '[u]下划线[/u]',
  '[s]删除线[/s]',
  '[small]小号文字[/small]',
  '[color=red]红色文字[/color]',
  '[size=150]百分比字号[/size]',
  '[code]行内代码[/code]',
  '[url=地址]链接文字[/url] 或 [url]地址[/url]',
  '[email]地址[/email]',
  '[img]图片地址[/img]',
  '```',
  '',
  '也可以把 Markdown 与 BBCode 混用，例如 Markdown 的 `**粗体**` 与 BBCode 粗体标签效果相同。',
  '',
  '## 图片注意事项',
  '',
  '- 网格中的图片发布时会自动上传并改写为 `upload://`；引用式图片与 HTML `<img>` 不会自动上传。',
  '- 单张图片超过 25MB 会在插入与发布时被拦截。',
].join('\n');

export function showBbcodeHelp(context: vscode.ExtensionContext): void {
  if (helpPanel) {
    helpPanel.reveal(undefined, true);
    return;
  }
  const mediaRoot = vscode.Uri.joinPath(context.extensionUri, 'media');
  const panel = vscode.window.createWebviewPanel(
    'shuiyuan.bbcodeHelp',
    '水源 BBCode 使用说明',
    vscode.ViewColumn.Beside,
    { enableScripts: false, localResourceRoots: [mediaRoot] },
  );
  helpPanel = panel;
  panel.onDidDispose(() => {
    if (helpPanel === panel) {
      helpPanel = undefined;
    }
  });

  let origin = 'https://shuiyuan.sjtu.edu.cn';
  try {
    origin = new URL(getSiteUrl()).origin;
  } catch {
    // 站配置异常时回退默认站点，仅影响 base-uri
  }
  const csp = [
    "default-src 'none'",
    `style-src 'unsafe-inline' ${panel.webview.cspSource}`,
    `img-src https: data: ${panel.webview.cspSource}`,
    `base-uri ${origin}`,
  ].join('; ');
  const styleUri = panel.webview.asWebviewUri(vscode.Uri.joinPath(mediaRoot, 'preview.css'));
  const content = renderPostMarkdown(HELP_MARKDOWN, { emojiMap: new Map<string, string>(), siteUrl: getSiteUrl() });

  panel.webview.html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link rel="stylesheet" href="${styleUri}">
<title>水源 BBCode 使用说明</title>
</head>
<body>
<main class="cooked">${content}</main>
</body>
</html>`;
}
