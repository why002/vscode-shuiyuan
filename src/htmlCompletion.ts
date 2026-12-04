import * as vscode from 'vscode';
import { parseFrontmatter } from './frontmatter';

interface HtmlTag {
  tag: string;
  snippet: string;
  detail: string;
  documentation: string;
  sortText: string;
}

const TOC_TAG: HtmlTag = {
  tag: 'div',
  snippet: '<div data-theme-toc="true"> </div>$0',
  detail: '主题目录（放在主题帖正文首行）',
  documentation:
    '**主题目录**：`<div data-theme-toc="true"> </div>`，放在主题帖正文首行，站点会在此处自动生成按标题层级排版的文章目录；对回复无效。',
  sortText: '0',
};

const OPEN_TAGS: HtmlTag[] = [
  {
    tag: 'mark',
    snippet: '<mark>$0</mark>',
    detail: '高亮',
    documentation: '**高亮**：`<mark>内容</mark>`，站点显示为黄色高亮背景（BBCode 无对应标签）。',
    sortText: '00',
  },
  {
    tag: 'del',
    snippet: '<del>$0</del>',
    detail: '删除（红底删除线）',
    documentation: '**删除**：`<del>内容</del>`，站点显示为浅红底 + 删除线；也可用 `~~内容~~` 或 `[s]`。',
    sortText: '01',
  },
  {
    tag: 'ins',
    snippet: '<ins>$0</ins>',
    detail: '插入（绿底下划线）',
    documentation: '**插入**：`<ins>内容</ins>`，站点显示为浅绿底 + 下划线。',
    sortText: '02',
  },
  {
    tag: 'kbd',
    snippet: '<kbd>$0</kbd>',
    detail: '按键',
    documentation: '**按键**：`<kbd>Ctrl</kbd>`，站点显示为键帽样式，常与 `+` 连用，如 `<kbd>Ctrl</kbd> + <kbd>C</kbd>`。',
    sortText: '03',
  },
  {
    tag: 'sup',
    snippet: '<sup>$0</sup>',
    detail: '上标',
    documentation: '**上标**：`x<sup>2</sup>`，显示为 x²。',
    sortText: '04',
  },
  {
    tag: 'sub',
    snippet: '<sub>$0</sub>',
    detail: '下标',
    documentation: '**下标**：`H<sub>2</sub>O`，显示为 H₂O。',
    sortText: '05',
  },
  {
    tag: 'big',
    snippet: '<big>$0</big>',
    detail: '大号文字',
    documentation: '**大号文字**：`<big>内容</big>`，站点固定为 1.5 倍字号，嵌套 `<big>` 不会继续放大。',
    sortText: '06',
  },
  {
    tag: 'small',
    snippet: '<small>$0</small>',
    detail: '小号文字',
    documentation: '**小号文字**：`<small>内容</small>`，站点固定为 0.75 倍字号；也可用 `[small]`。',
    sortText: '07',
  },
  {
    tag: 'abbr',
    snippet: '<abbr title="${1:说明}">$0</abbr>',
    detail: '缩写（悬停提示）',
    documentation: '**缩写**：`<abbr title="HyperText Markup Language">HTML</abbr>`，鼠标悬停显示 `title` 中的完整说明。',
    sortText: '08',
  },
  {
    tag: 'b',
    snippet: '<b>$0</b>',
    detail: '粗体',
    documentation: '**粗体**：`<b>内容</b>`，也可用 `**内容**` 或 `[b]`。',
    sortText: '09',
  },
  {
    tag: 'strong',
    snippet: '<strong>$0</strong>',
    detail: '强调（粗体）',
    documentation: '**强调**：`<strong>内容</strong>`，显示为粗体，也可用 `**内容**`。',
    sortText: '10',
  },
  {
    tag: 'i',
    snippet: '<i>$0</i>',
    detail: '斜体',
    documentation: '**斜体**：`<i>内容</i>`，也可用 `*内容*` 或 `[i]`。',
    sortText: '11',
  },
  {
    tag: 'em',
    snippet: '<em>$0</em>',
    detail: '强调（斜体）',
    documentation: '**强调**：`<em>内容</em>`，显示为斜体，也可用 `*内容*`。',
    sortText: '12',
  },
  {
    tag: 's',
    snippet: '<s>$0</s>',
    detail: '删除线',
    documentation: '**删除线**：`<s>内容</s>`，也可用 `~~内容~~` 或 `[s]`。',
    sortText: '13',
  },
  {
    tag: 'strike',
    snippet: '<strike>$0</strike>',
    detail: '删除线',
    documentation: '**删除线**：`<strike>内容</strike>`，旧式写法，效果同 `<s>`。',
    sortText: '14',
  },
  {
    tag: 'code',
    snippet: '<code>$0</code>',
    detail: '行内代码',
    documentation: '**行内代码**：`<code>内容</code>`，也可用反引号或 `[code]`。',
    sortText: '15',
  },
];

const CLOSING_TAGS = OPEN_TAGS.map((tag) => tag.tag);

function toMarkdownString(markdown: string): vscode.MarkdownString {
  const doc = new vscode.MarkdownString(markdown);
  doc.supportHtml = false;
  return doc;
}

export function registerHtmlCompletion(): vscode.Disposable {
  const provider: vscode.CompletionItemProvider = {
    provideCompletionItems(document, position) {
      const lineText = document.lineAt(position.line).text;
      const linePrefix = lineText.slice(0, position.character);
      const match = /<\/?[A-Za-z][\w-]*$|<\/?$/.exec(linePrefix);
      if (!match) {
        return undefined;
      }
      const start = position.character - match[0].length;
      if (
        (start > 0 && linePrefix[start - 1] === '\\') ||
        isInsideFrontmatter(document, position) ||
        isInsideCode(document, position, linePrefix)
      ) {
        return undefined;
      }

      const range = new vscode.Range(position.line, start, position.line, position.character);
      const closing = match[0].startsWith('</');
      const items = closing
        ? CLOSING_TAGS.map((tag, index) => {
            const item = new vscode.CompletionItem(`</${tag}>`, vscode.CompletionItemKind.Snippet);
            item.insertText = new vscode.SnippetString(`</${tag}>`);
            item.range = range;
            item.detail = '水源 HTML · 闭合标签';
            item.documentation = toMarkdownString(`插入闭合标签 \`</${tag}>\`。`);
            item.sortText = String(index).padStart(2, '0');
            return item;
          })
        : (showsTocTag(document, position) ? [TOC_TAG, ...OPEN_TAGS] : OPEN_TAGS).map((tag) => {
            const item = new vscode.CompletionItem(`<${tag.tag}>`, vscode.CompletionItemKind.Snippet);
            item.insertText = new vscode.SnippetString(tag.snippet);
            item.range = range;
            item.filterText = `<${tag.tag}`;
            item.detail = `水源 HTML · ${tag.detail}`;
            item.documentation = toMarkdownString(tag.documentation);
            item.sortText = tag.sortText;
            return item;
          });
      return new vscode.CompletionList(items, false);
    },
  };

  return vscode.languages.registerCompletionItemProvider({ language: 'shuiyuan' }, provider, '<', '/');
}

function showsTocTag(document: vscode.TextDocument, position: vscode.Position): boolean {
  if (isReplyDraft(document)) {
    return false;
  }
  let start = 0;
  if (document.lineAt(0).text.trim() === '---') {
    for (let i = 1; i < document.lineCount; i += 1) {
      if (document.lineAt(i).text.trim() === '---') {
        start = i + 1;
        break;
      }
    }
  }
  let firstContent = start;
  while (firstContent < document.lineCount && document.lineAt(firstContent).text.trim() === '') {
    firstContent += 1;
  }
  const end = Math.min(firstContent, document.lineCount - 1);
  return position.line >= start && position.line <= end;
}

function isReplyDraft(document: vscode.TextDocument): boolean {
  const lastLine = Math.min(document.lineCount - 1, 79);
  const text = document.getText(new vscode.Range(0, 0, lastLine, document.lineAt(lastLine).range.end.character));
  try {
    return Object.prototype.hasOwnProperty.call(parseFrontmatter(text).data, 'reply_to');
  } catch {
    return false;
  }
}

function isInsideFrontmatter(document: vscode.TextDocument, position: vscode.Position): boolean {
  if (document.lineAt(0).text.trim() !== '---') {
    return false;
  }
  if (position.line === 0) {
    return true;
  }
  for (let line = 1; line < document.lineCount; line += 1) {
    if (document.lineAt(line).text.trim() === '---') {
      return position.line <= line;
    }
  }
  return true;
}

function isInsideCode(
  document: vscode.TextDocument,
  position: vscode.Position,
  linePrefix: string,
): boolean {
  const ticks = linePrefix.match(/`+/g);
  if (ticks) {
    let total = 0;
    for (const run of ticks) {
      total += run.length;
    }
    if (total % 2 === 1) {
      return true;
    }
  }
  let inFence = false;
  for (let line = 0; line < position.line; line += 1) {
    if (/^\s*(```|~~~)/.test(document.lineAt(line).text)) {
      inFence = !inFence;
    }
  }
  return inFence;
}
