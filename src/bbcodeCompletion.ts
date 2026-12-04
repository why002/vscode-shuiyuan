import * as vscode from 'vscode';

interface BbcodeAttribute {
  label: string;
  insert: string;
  detail: string;
  documentation: string;
  sortText: string;
}

interface BbcodeTag {
  tag: string;
  label: string;
  snippet: string;
  detail: string;
  documentation: string;
  sortText: string;
}

const POLL_USAGE = [
  '**投票**（Discourse poll），问题写在 `# ` 行，选项每行以 `* ` 开头：',
  '',
  '````',
  '[poll type=regular results=always chartType=bar]',
  '# 午饭吃什么？',
  '* 食堂',
  '* 外卖',
  '[/poll]',
  '````',
  '',
  '参数均可选，用空格分隔写在 `[poll` 后：',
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
  '预览展示未投票时的样式（选项、投票人数与说明），不可投票。',
].join('\n');

const GRID_USAGE = [
  '**图片网格**（Discourse `[grid]`）：用 `[grid][/grid]` 包裹多张图片，每行一张，自动分栏排列：',
  '',
  '````',
  '[grid]',
  '![图1](image/1.png)',
  '![图2](image/2.png)',
  '[/grid]',
  '````',
  '',
  '可选参数 `mode`：`mode=grid`（默认，网格）/ `mode=carousel`（轮播：单张显示，左右箭头与圆点切换，超过 10 张显示「1 / N」计数）。',
].join('\n');

const GRAPHVIZ_USAGE = [
  '**Graphviz 图表**：用 `[graphviz][/graphviz]` 包裹 Graphviz DOT 语言，站点渲染为图片（水源已支持），预览使用同一引擎本地渲染：',
  '',
  '````',
  '[graphviz]',
  'digraph G {',
  '  a -> b;',
  '  b -> c;',
  '  a -> c;',
  '}',
  '[/graphviz]',
  '````',
  '',
  '语法参考 [Graphviz 文档](https://graphviz.org/)。渲染失败时预览会显示错误信息与原始代码。',
].join('\n');

const OPEN_TAGS: BbcodeTag[] = [
  {
    tag: 'quote',
    label: '[quote]',
    snippet: '[quote]\n$0\n[/quote]',
    detail: '引用',
    documentation: '**引用**：`[quote]内容[/quote]`；可写 `[quote=来源]` 显示引用出处，或写 `[quote ai]` 标记为 AI 生成内容（右上角显示 AI 徽标）。',
    sortText: '00',
  },
  {
    tag: 'quote',
    label: '[quote ai]',
    snippet: '[quote ai]\n$0\n[/quote]',
    detail: '引用（AI 标记）',
    documentation: '**AI 引用**：`[quote ai]内容[/quote]`，引用块右上角显示 AI 徽标，表示内容部分或全部由 AI 生成。',
    sortText: '00a',
  },
  {
    tag: 'details',
    label: '[details=标题]',
    snippet: '[details=${1:标题}]\n$0\n[/details]',
    detail: '可折叠详情',
    documentation: '**可折叠详情**：`[details=标题]内容[/details]`，省略标题时显示“展开”；可写 `[details=标题 ai]` 标记为 AI 生成内容。',
    sortText: '01',
  },
  {
    tag: 'details',
    label: '[details=标题 ai]',
    snippet: '[details=${1:AI 生成内容} ai]\n$0\n[/details]',
    detail: '可折叠详情（AI 标记）',
    documentation: '**AI 折叠详情**：`[details=标题 ai]内容[/details]`，标题行右侧显示 AI 徽标，表示内容部分或全部由 AI 生成。',
    sortText: '01a',
  },
  {
    tag: 'spoiler',
    label: '[spoiler]',
    snippet: '[spoiler]$0[/spoiler]',
    detail: '折叠剧透',
    documentation: '**折叠剧透**：`[spoiler]内容[/spoiler]`，网页上需点击或悬停才显示。',
    sortText: '02',
  },
  {
    tag: 'center',
    label: '[center]',
    snippet: '[center]\n$0\n[/center]',
    detail: '居中',
    documentation: '**居中**：块级标签，独占一行生效：`[center]内容[/center]`。',
    sortText: '03',
  },
  {
    tag: 'excerpt',
    label: '[excerpt]',
    snippet: '[excerpt]\n$0\n[/excerpt]',
    detail: '摘要块',
    documentation: '**摘要块**：`[excerpt]内容[/excerpt]`，标记主题列表中的摘要内容（块级，独占一行）。',
    sortText: '04',
  },
  {
    tag: 'indent',
    label: '[indent]',
    snippet: '[indent]\n$0\n[/indent]',
    detail: '缩进引用',
    documentation: '**缩进**：`[indent]内容[/indent]`，以缩进引用样式展示（块级，独占一行）。',
    sortText: '05',
  },
  {
    tag: 'grid',
    label: '[grid]',
    snippet: '[grid]\n$0\n[/grid]',
    detail: '图片网格',
    documentation: GRID_USAGE,
    sortText: '06',
  },
  {
    tag: 'grid',
    label: '[grid mode=carousel]',
    snippet: '[grid mode=carousel]\n$0\n[/grid]',
    detail: '图片轮播',
    documentation: `${GRID_USAGE}\n\n当前为 \`mode=carousel\`：图片以轮播方式展示（单张显示，箭头与圆点切换）。`,
    sortText: '07',
  },
  {
    tag: 'graphviz',
    label: '[graphviz]',
    snippet: '[graphviz]\ndigraph G {\n  a -> b;\n  b -> c;\n  a -> c;\n}\n$0\n[/graphviz]',
    detail: 'Graphviz 图表',
    documentation: GRAPHVIZ_USAGE,
    sortText: '07a',
  },
  {
    tag: 'poll',
    label: '[poll]',
    snippet: '[poll]\n# ${1:问题}\n* ${2:选项 1}\n* ${3:选项 2}\n$0\n[/poll]',
    detail: '投票（单选）',
    documentation: POLL_USAGE,
    sortText: '08',
  },
  {
    tag: 'poll',
    label: '[poll type=multiple]',
    snippet: '[poll type=multiple]\n# ${1:问题}\n* ${2:选项 1}\n* ${3:选项 2}\n$0\n[/poll]',
    detail: '投票（多选）',
    documentation: POLL_USAGE,
    sortText: '09',
  },
  {
    tag: 'poll',
    label: '[poll type=number]',
    snippet: '[poll type=number min=1 max=5]\n# ${1:评分问题}\n$0\n[/poll]',
    detail: '投票（评分）',
    documentation: POLL_USAGE,
    sortText: '10',
  },
  {
    tag: 'poll',
    label: '[poll 自定义参数]',
    snippet:
      '[poll type=${1|regular,multiple,number,ranked_choice|} results=${2|always,on_vote,on_close,staff_only|} chartType=${3|bar,pie|}]\n# ${4:问题}\n* ${5:选项 1}\n* ${6:选项 2}\n$0\n[/poll]',
    detail: '投票（自选参数）',
    documentation: POLL_USAGE,
    sortText: '11',
  },
  {
    tag: 'wrap',
    label: '[wrap=名字]',
    snippet: '[wrap=${1:名字}]\n$0\n[/wrap]',
    detail: '自定义容器',
    documentation: '**自定义容器**：`[wrap=名字]内容[/wrap]`，具体样式由站点配置决定。',
    sortText: '12',
  },
  {
    tag: 'date',
    label: '[date=日期]',
    snippet: '[date=${1:2026-01-01} timezone="${2:Asia/Shanghai}"]',
    detail: '本地化日期',
    documentation:
      '**本地化日期**（Discourse local dates）：`[date=2026-01-01 timezone="Asia/Shanghai"]`，站内按读者时区显示；可加 `time="10:30"`、`format="YYYY-MM-DD"`，预览显示为 UTC 时间。',
    sortText: '13',
  },
  {
    tag: 'date-range',
    label: '[date-range=范围]',
    snippet: '[date-range from=${1:2026-01-01} to=${2:2026-01-05} timezone="${3:Asia/Shanghai}"]',
    detail: '日期范围',
    documentation: '**日期范围**：`[date-range from=2026-01-01 to=2026-01-05 timezone="Asia/Shanghai"]`。',
    sortText: '14',
  },
  {
    tag: 'b',
    label: '[b]',
    snippet: '[b]$0[/b]',
    detail: '粗体',
    documentation: '**粗体**：`[b]内容[/b]`，也可用 Markdown `**内容**`。',
    sortText: '15',
  },
  {
    tag: 'i',
    label: '[i]',
    snippet: '[i]$0[/i]',
    detail: '斜体',
    documentation: '**斜体**：`[i]内容[/i]`，也可用 Markdown `*内容*`。',
    sortText: '16',
  },
  {
    tag: 'u',
    label: '[u]',
    snippet: '[u]$0[/u]',
    detail: '下划线',
    documentation: '**下划线**：`[u]内容[/u]`。',
    sortText: '17',
  },
  {
    tag: 's',
    label: '[s]',
    snippet: '[s]$0[/s]',
    detail: '删除线',
    documentation: '**删除线**：`[s]内容[/s]`。',
    sortText: '18',
  },
  {
    tag: 'small',
    label: '[small]',
    snippet: '[small]$0[/small]',
    detail: '小号文字',
    documentation: '**小号文字**：`[small]内容[/small]`。',
    sortText: '19',
  },
  {
    tag: 'color',
    label: '[color=颜色]',
    snippet: '[color=${1:red}]$0[/color]',
    detail: '文字颜色',
    documentation: '**文字颜色**：`[color=red]内容[/color]`，支持颜色名或十六进制值（如 `#ff0000`）。',
    sortText: '20',
  },
  {
    tag: 'size',
    label: '[size=字号]',
    snippet: '[size=${1:150}]$0[/size]',
    detail: '字号（百分比）',
    documentation: '**字号**：`[size=150]内容[/size]`，数值为百分比（0–999，超过 3 位数字按原字号显示），`150` 显示为 150%。',
    sortText: '21',
  },
  {
    tag: 'code',
    label: '[code]',
    snippet: '[code]$0[/code]',
    detail: '代码',
    documentation: '**代码**：`[code]内容[/code]`，行内标签不会被解析；跨行书写时按代码块展示。',
    sortText: '22',
  },
  {
    tag: 'url',
    label: '[url=链接]',
    snippet: '[url=${1:链接}]$0[/url]',
    detail: '链接',
    documentation: '**链接**：`[url=地址]文字[/url]` 或 `[url]地址[/url]`。',
    sortText: '23',
  },
  {
    tag: 'email',
    label: '[email]',
    snippet: '[email]$0[/email]',
    detail: '邮箱链接',
    documentation: '**邮箱链接**：`[email]地址[/email]`。',
    sortText: '24',
  },
  {
    tag: 'img',
    label: '[img]',
    snippet: '[img]$0[/img]',
    detail: '图片',
    documentation: '**图片**：`[img]图片地址[/img]`。',
    sortText: '25',
  },
];

const CLOSING_TAGS = [
  'quote',
  'details',
  'spoiler',
  'center',
  'excerpt',
  'indent',
  'grid',
  'graphviz',
  'poll',
  'wrap',
  'b',
  'i',
  'u',
  's',
  'small',
  'color',
  'size',
  'code',
  'url',
  'email',
  'img',
];

const ATTRIBUTES: Record<string, BbcodeAttribute[]> = {
  poll: [
    {
      label: 'type=regular',
      insert: 'type=regular ',
      detail: '单选投票（默认）',
      documentation: '`type=regular`：单选投票，每人投一项。',
      sortText: '00',
    },
    {
      label: 'type=multiple',
      insert: 'type=multiple ',
      detail: '多选投票',
      documentation: '`type=multiple`：多选投票，可勾选多项（可用 `min`/`max` 限制选择数量）。',
      sortText: '01',
    },
    {
      label: 'type=number',
      insert: 'type=number ',
      detail: '评分投票',
      documentation: '`type=number`：评分投票，分值从 `min`（默认 1）到 `max`（默认 50，受站点设置限制），间隔由 `step` 控制。',
      sortText: '02',
    },
    {
      label: 'type=ranked_choice',
      insert: 'type=ranked_choice ',
      detail: '排序投票',
      documentation: '`type=ranked_choice`：排序投票（Ranked Choice），需站点启用该功能。',
      sortText: '03',
    },
    {
      label: 'results=always',
      insert: 'results=always ',
      detail: '始终显示结果（默认）',
      documentation: '`results=always`：无论是否投票都显示结果。',
      sortText: '04',
    },
    {
      label: 'results=on_vote',
      insert: 'results=on_vote ',
      detail: '投票后显示结果',
      documentation: '`results=on_vote`：投票后才显示结果。',
      sortText: '05',
    },
    {
      label: 'results=on_close',
      insert: 'results=on_close ',
      detail: '结束后显示结果',
      documentation: '`results=on_close`：投票截止后才显示结果。',
      sortText: '06',
    },
    {
      label: 'results=staff_only',
      insert: 'results=staff_only ',
      detail: '仅工作人员可见结果',
      documentation: '`results=staff_only`：仅工作人员可以查看结果。',
      sortText: '07',
    },
    {
      label: 'chartType=bar',
      insert: 'chartType=bar ',
      detail: '柱状图（默认）',
      documentation: '`chartType=bar`：结果用柱状图展示。',
      sortText: '08',
    },
    {
      label: 'chartType=pie',
      insert: 'chartType=pie ',
      detail: '饼图',
      documentation: '`chartType=pie`：结果用饼图展示（评分投票固定柱状图）。',
      sortText: '09',
    },
    {
      label: 'public=true',
      insert: 'public=true ',
      detail: '公开投票人',
      documentation: '`public=true`：公开投票人名单（不写该参数时不公开）。',
      sortText: '10',
    },
    {
      label: 'close=2026-12-31',
      insert: 'close=${1:2026-12-31} ',
      detail: '截止时间',
      documentation: '`close=日期`：投票截止时间，如 `close=2026-12-31`。',
      sortText: '11',
    },
    {
      label: 'name=poll',
      insert: 'name=${1:poll} ',
      detail: '投票名称',
      documentation: '`name=名称`：投票的标识名（默认 `poll`），同一帖子有多个投票时用于区分。',
      sortText: '12',
    },
    {
      label: 'min=1',
      insert: 'min=${1:1} ',
      detail: '最小值',
      documentation: '`min`：多选投票的最少选择数量；评分投票的分值下限（默认 1）。',
      sortText: '13',
    },
    {
      label: 'max=5',
      insert: 'max=${1:5} ',
      detail: '最大值',
      documentation: '`max`：多选投票的最多选择数量；评分投票的分值上限（默认 50，受站点设置限制）。',
      sortText: '14',
    },
    {
      label: 'step=1',
      insert: 'step=1 ',
      detail: '评分步长',
      documentation: '`step`：评分投票的分值间隔（默认 1）。',
      sortText: '15',
    },
    {
      label: 'groups=群组名',
      insert: 'groups=${1:群组名} ',
      detail: '限定投票群组',
      documentation: '`groups=群组名`：仅允许指定群组的成员投票，多个群组用英文逗号分隔。',
      sortText: '16',
    },
    {
      label: 'status=open',
      insert: 'status=open ',
      detail: '初始为开启（默认）',
      documentation: '`status=open`：投票初始状态为开启（默认）。',
      sortText: '17',
    },
    {
      label: 'status=closed',
      insert: 'status=closed ',
      detail: '初始为关闭',
      documentation: '`status=closed`：投票创建后即处于关闭状态。',
      sortText: '18',
    },
    {
      label: 'dynamic=true',
      insert: 'dynamic=true ',
      detail: '允许增删选项',
      documentation: '`dynamic=true`：发布后允许增删投票选项（默认不允许）。',
      sortText: '19',
    },
  ],
  grid: [
    {
      label: 'mode=grid',
      insert: 'mode=grid ',
      detail: '网格排列（默认）',
      documentation: '`mode=grid`：图片按网格排列（默认）。',
      sortText: '00',
    },
    {
      label: 'mode=carousel',
      insert: 'mode=carousel ',
      detail: '轮播展示',
      documentation: '`mode=carousel`：图片以轮播方式展示（单张显示，箭头与圆点切换，超过 10 张显示「1 / N」计数）。',
      sortText: '01',
    },
  ],
};

function toMarkdownString(markdown: string): vscode.MarkdownString {
  const doc = new vscode.MarkdownString(`${markdown}\n\n[查看完整 BBCode 说明](command:shuiyuan.bbcodeHelp)`);
  doc.supportHtml = false;
  doc.isTrusted = true;
  return doc;
}

export function registerBbcodeCompletion(): vscode.Disposable {
  const provider: vscode.CompletionItemProvider = {
    provideCompletionItems(document, position) {
      const lineText = document.lineAt(position.line).text;
      const linePrefix = lineText.slice(0, position.character);

      // 属性补全：光标位于 [poll ... 或 [grid ... 内部
      const attributeMatch = /\[(poll|grid)\s+[^\]]*$/.exec(linePrefix);
      if (attributeMatch) {
        const attributes = ATTRIBUTES[attributeMatch[1]];
        if (!attributes) {
          return undefined;
        }
        const token = /[^\s]*$/.exec(linePrefix)![0];
        const start = position.character - token.length;
        const range = new vscode.Range(position.line, start, position.line, position.character);
        const items = attributes.map((attribute) => {
          const item = new vscode.CompletionItem(attribute.label, vscode.CompletionItemKind.Property);
          item.insertText = new vscode.SnippetString(attribute.insert);
          item.range = range;
          item.filterText = attribute.label;
          item.detail = `水源 BBCode 参数 · ${attribute.detail}`;
          item.documentation = toMarkdownString(attribute.documentation);
          item.sortText = attribute.sortText;
          return item;
        });
        return new vscode.CompletionList(items, false);
      }

      const match = /\[\/?[\w=-]*$/.exec(linePrefix);
      if (!match) {
        return undefined;
      }
      const start = position.character - match[0].length;
      // 图片 alt 写作 ![描述](...) 时不应触发
      if (start > 0 && linePrefix[start - 1] === '!') {
        return undefined;
      }

      // 输入 [ 时编辑器会自动补上 ]，把光标后的 ] 一并纳入替换范围
      let end = position.character;
      if (lineText.charAt(position.character) === ']') {
        end += 1;
      }

      const range = new vscode.Range(position.line, start, position.line, end);
      const closing = match[0].startsWith('[/');
      const items = closing
        ? CLOSING_TAGS.map((tag, index) => {
            const item = new vscode.CompletionItem(`[/${tag}]`, vscode.CompletionItemKind.Snippet);
            item.insertText = new vscode.SnippetString(`[/${tag}]`);
            item.range = range;
            item.detail = '水源 BBCode · 闭合标签';
            item.documentation = toMarkdownString(`插入闭合标签 \`[/${tag}]\`。`);
            item.sortText = String(index).padStart(2, '0');
            return item;
          })
        : OPEN_TAGS.map((tag) => {
            const item = new vscode.CompletionItem(tag.label, vscode.CompletionItemKind.Snippet);
            item.insertText = new vscode.SnippetString(tag.snippet);
            item.range = range;
            item.detail = `水源 BBCode · ${tag.detail}`;
            item.documentation = toMarkdownString(tag.documentation);
            item.sortText = tag.sortText;
            return item;
          });
      return new vscode.CompletionList(items, false);
    },
  };

  return vscode.languages.registerCompletionItemProvider({ language: 'shuiyuan' }, provider, '[', '/', '=', ' ');
}
