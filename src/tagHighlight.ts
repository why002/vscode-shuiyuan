import * as vscode from 'vscode';

const LANGUAGE_ID = 'shuiyuan';
const LEVEL_COUNT = 3;
const MAX_SCAN_LENGTH = 300_000;
// 自闭合标签、图片、链接与表情短码共用强调色（charts.green 在所有主题下都有注册默认值）
const SPECIAL_COLOR = 'charts.green';
// 数学公式区域使用另一种强调色
const MATH_COLOR = 'charts.orange';
// @提及使用另一种强调色
const MENTION_COLOR = 'terminal.ansiCyan';

const BBCODE_PAIRED = new Set([
  'quote',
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
  'spoiler',
  'details',
  'excerpt',
  'center',
  'indent',
  'grid',
  'graphviz',
  'poll',
  'wrap',
  'date-range',
  'list',
]);

const BBCODE_VOID = new Set(['date', 'br', 'hr']);
const BBCODE_KNOWN = new Set([...BBCODE_PAIRED, ...BBCODE_VOID]);
// 内联组件与图片：date-range 可带内容，但不按层级着色
const BBCODE_SPECIAL = new Set(['date', 'br', 'hr', 'date-range', 'img']);

const HTML_KNOWN = new Set([
  'mark',
  'del',
  'ins',
  'kbd',
  'sup',
  'sub',
  'big',
  'small',
  'abbr',
  'b',
  'strong',
  'i',
  'em',
  's',
  'strike',
  'code',
  'u',
  'cite',
  'dfn',
  'q',
  'var',
  'samp',
  'tt',
  'font',
  'center',
  'span',
  'div',
  'p',
  'a',
  'img',
  'br',
  'hr',
  'details',
  'summary',
  'blockquote',
  'pre',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'table',
  'thead',
  'tbody',
  'tr',
  'td',
  'th',
  'ul',
  'ol',
  'li',
  'input',
  'audio',
  'video',
  'ruby',
  'rt',
  'rp',
  'wbr',
  'iframe',
]);

const HTML_VOID = new Set([
  'br',
  'hr',
  'img',
  'input',
  'wbr',
  'area',
  'base',
  'col',
  'embed',
  'link',
  'meta',
  'param',
  'source',
  'track',
]);

// 方括号：转义 \[ 与图片 ![ 之外的标签整体（含空格参数）
const BBCODE_RE = /(?<![\\!])\[(\/?)([A-Za-z][\w-]*)([^\]\n]*)\]/g;
// 尖括号：标签名后可跟空格属性，排除 <https://…> 自动链接与 <!-- 注释
const HTML_RE = /(?<!\\)<(\/?)([A-Za-z][\w-]*)((?:\s[^<>\n]*?)?)(\/?)>/g;
// Markdown 行内图片（与预览渲染的匹配方式一致，支持 URL 中的一层括号）
const IMAGE_RE = /!\[[^\]\n]*\]\((?:[^()\n]|\([^()\n]*\))*\)/g;
// Markdown 行内链接，与图片同构但不以 ! 开头
const LINK_RE = /(?<!!)\[[^\]\n]*\]\((?:[^()\n]|\([^()\n]*\))*\)/g;
// 表情短码 :name: 或带肤色后缀的 :name:t2:-:t6:；前一位是单词字符或反斜杠时不匹配（避开时间 10:30:00 与转义）
const EMOJI_RE = /(?<![0-9A-Za-z_\\]):([A-Za-z0-9_+-]+)(?::t[2-6])?:/g;
// @提及；排除邮箱（前一位是单词字符/.@-）与结尾标点（用户名不以点结尾）
const MENTION_RE = /(?<![0-9A-Za-z_.@-])@[A-Za-z0-9_](?:[A-Za-z0-9_.-]*[A-Za-z0-9_-])?/g;

interface OffsetRange {
  start: number;
  end: number;
}

interface TagToken extends OffsetRange {
  kind: 'bbcode' | 'html' | 'image' | 'link' | 'emoji' | 'mention';
  role: 'open' | 'close' | 'void';
  name: string;
}

interface LevelRange extends OffsetRange {
  level: number;
  special: boolean;
}

export function registerTagHighlight(): vscode.Disposable {
  const levelTypes = Array.from({ length: LEVEL_COUNT }, (_, index) =>
    vscode.window.createTextEditorDecorationType({
      color: new vscode.ThemeColor(`editorBracketHighlight.foreground${index + 1}`),
    }),
  );
  const specialType = vscode.window.createTextEditorDecorationType({
    color: new vscode.ThemeColor(SPECIAL_COLOR),
  });
  const mathType = vscode.window.createTextEditorDecorationType({
    color: new vscode.ThemeColor(MATH_COLOR),
  });
  const mentionType = vscode.window.createTextEditorDecorationType({
    color: new vscode.ThemeColor(MENTION_COLOR),
  });

  let timer: ReturnType<typeof setTimeout> | undefined;

  const refresh = (): void => {
    timer = undefined;
    for (const editor of vscode.window.visibleTextEditors) {
      const document = editor.document;
      if (document.languageId !== LANGUAGE_ID) {
        continue;
      }
      const buckets: vscode.Range[][] = levelTypes.map(() => []);
      const specialRanges: vscode.Range[] = [];
      const mathRanges: vscode.Range[] = [];
      const mentionRanges: vscode.Range[] = [];
      const text = document.getText();
      if (text.length <= MAX_SCAN_LENGTH) {
        const { exclusions, math } = collectRegions(text);
        const tokens = scanTokens(text, exclusions);
        const tokenRanges = mergeRanges(tokens.map((token) => ({ start: token.start, end: token.end })));
        for (const range of math) {
          if (!overlapsAny(tokenRanges, range.start, range.end)) {
            mathRanges.push(new vscode.Range(document.positionAt(range.start), document.positionAt(range.end)));
          }
        }
        for (const token of tokens) {
          if (token.kind === 'mention') {
            mentionRanges.push(new vscode.Range(document.positionAt(token.start), document.positionAt(token.end)));
          }
        }
        const ranges = [
          ...computeLevels(
            tokens.filter((token) => token.kind === 'bbcode'),
            BBCODE_KNOWN,
            BBCODE_VOID,
            (token) => BBCODE_SPECIAL.has(token.name),
          ),
          ...computeLevels(
            tokens.filter((token) => token.kind === 'html'),
            HTML_KNOWN,
            HTML_VOID,
            (token) => HTML_VOID.has(token.name) || token.role === 'void',
          ),
          ...tokens
            .filter((token) => token.kind === 'image' || token.kind === 'link' || token.kind === 'emoji')
            .map((token) => ({ start: token.start, end: token.end, level: 1, special: true })),
        ];
        for (const range of ranges) {
          const target = new vscode.Range(document.positionAt(range.start), document.positionAt(range.end));
          if (range.special) {
            specialRanges.push(target);
          } else {
            buckets[(range.level - 1) % LEVEL_COUNT].push(target);
          }
        }
      }
      levelTypes.forEach((type, index) => editor.setDecorations(type, buckets[index]));
      editor.setDecorations(specialType, specialRanges);
      editor.setDecorations(mathType, mathRanges);
      editor.setDecorations(mentionType, mentionRanges);
    }
  };

  const schedule = (): void => {
    if (timer) {
      clearTimeout(timer);
    }
    timer = setTimeout(refresh, 120);
  };

  const disposables: vscode.Disposable[] = [
    ...levelTypes,
    specialType,
    mathType,
    mentionType,
    {
      dispose: () => {
        if (timer) {
          clearTimeout(timer);
        }
      },
    },
    vscode.window.onDidChangeVisibleTextEditors(schedule),
    vscode.window.onDidChangeActiveTextEditor(schedule),
    vscode.workspace.onDidChangeTextDocument((event) => {
      if (event.document.languageId === LANGUAGE_ID) {
        schedule();
      }
    }),
  ];
  schedule();
  return vscode.Disposable.from(...disposables);
}

function scanTokens(text: string, exclusions: OffsetRange[]): TagToken[] {
  const candidates: TagToken[] = [];
  for (const match of text.matchAll(BBCODE_RE)) {
    const start = match.index ?? 0;
    if (text[start + match[0].length] === '(') {
      continue;
    }
    candidates.push({
      start,
      end: start + match[0].length,
      kind: 'bbcode',
      role: match[1] ? 'close' : 'open',
      name: match[2].toLowerCase(),
    });
  }
  for (const match of text.matchAll(HTML_RE)) {
    const start = match.index ?? 0;
    candidates.push({
      start,
      end: start + match[0].length,
      kind: 'html',
      role: match[1] ? 'close' : match[4] ? 'void' : 'open',
      name: match[2].toLowerCase(),
    });
  }

  for (const match of text.matchAll(IMAGE_RE)) {
    const start = match.index ?? 0;
    candidates.push({
      start,
      end: start + match[0].length,
      kind: 'image',
      role: 'void',
      name: 'image',
    });
  }
  for (const match of text.matchAll(LINK_RE)) {
    const start = match.index ?? 0;
    candidates.push({
      start,
      end: start + match[0].length,
      kind: 'link',
      role: 'void',
      name: 'link',
    });
  }
  for (const match of text.matchAll(EMOJI_RE)) {
    const start = match.index ?? 0;
    candidates.push({
      start,
      end: start + match[0].length,
      kind: 'emoji',
      role: 'void',
      name: match[1].toLowerCase(),
    });
  }
  for (const match of text.matchAll(MENTION_RE)) {
    const start = match.index ?? 0;
    candidates.push({
      start,
      end: start + match[0].length,
      kind: 'mention',
      role: 'void',
      name: match[0].slice(1).toLowerCase(),
    });
  }

  candidates.sort((a, b) => a.start - b.start || b.end - a.end);
  const tokens: TagToken[] = [];
  let lastEnd = 0;
  for (const token of candidates) {
    if (token.start < lastEnd) {
      continue;
    }
    if (overlapsAny(exclusions, token.start, token.end)) {
      continue;
    }
    tokens.push(token);
    lastEnd = token.end;
  }
  return tokens;
}

function computeLevels(
  tokens: TagToken[],
  known: Set<string>,
  voidTags: Set<string>,
  isSpecial: (token: TagToken) => boolean,
): LevelRange[] {
  const closeNames = new Set(tokens.filter((token) => token.role === 'close').map((token) => token.name));
  const openNames = new Set(tokens.filter((token) => token.role === 'open').map((token) => token.name));
  const stack: Array<{ name: string; level: number }> = [];
  const ranges: LevelRange[] = [];
  for (const token of tokens) {
    if (token.role === 'close') {
      let index = -1;
      for (let i = stack.length - 1; i >= 0; i -= 1) {
        if (stack[i].name === token.name) {
          index = i;
          break;
        }
      }
      if (index >= 0) {
        ranges.push({ start: token.start, end: token.end, level: stack[index].level, special: isSpecial(token) });
        stack.length = index;
      } else if (known.has(token.name) || openNames.has(token.name)) {
        ranges.push({ start: token.start, end: token.end, level: stack.length + 1, special: isSpecial(token) });
      }
      continue;
    }
    const level = stack.length + 1;
    if (known.has(token.name) || closeNames.has(token.name)) {
      ranges.push({ start: token.start, end: token.end, level, special: isSpecial(token) });
    }
    if (token.role === 'open' && closeNames.has(token.name) && !voidTags.has(token.name)) {
      stack.push({ name: token.name, level });
    }
  }
  return ranges;
}

interface RegionScan {
  exclusions: OffsetRange[];
  math: OffsetRange[];
}

function collectRegions(text: string): RegionScan {
  const exclusions: OffsetRange[] = [];
  const math: OffsetRange[] = [];
  const lines = text.split('\n');
  const lineStarts: number[] = [];
  {
    let cursor = 0;
    for (const raw of lines) {
      lineStarts.push(cursor);
      cursor += raw.length + 1;
    }
  }

  let inFrontmatter = lines.length > 0 && lines[0].trim() === '---';
  let inFence = false;
  let dollarBlockStart = -1;
  let bracketBlockStart = -1;

  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i];
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    const lineStart = lineStarts[i];
    const lineEnd = lineStart + line.length;
    const trimmed = line.trim();

    if (inFrontmatter) {
      exclusions.push({ start: lineStart, end: lineEnd });
      if (i > 0 && trimmed === '---') {
        inFrontmatter = false;
      }
      continue;
    }
    if (inFence) {
      exclusions.push({ start: lineStart, end: lineEnd });
      if (/^\s*(```|~~~)/.test(line)) {
        inFence = false;
      }
      continue;
    }
    if (dollarBlockStart >= 0) {
      exclusions.push({ start: lineStart, end: lineEnd });
      if (trimmed === '$$') {
        math.push({ start: dollarBlockStart, end: lineEnd });
        dollarBlockStart = -1;
      }
      continue;
    }
    if (bracketBlockStart >= 0) {
      exclusions.push({ start: lineStart, end: lineEnd });
      if (trimmed === '\\]') {
        math.push({ start: bracketBlockStart, end: lineEnd });
        bracketBlockStart = -1;
      }
      continue;
    }
    if (/^\s*(```|~~~)/.test(line)) {
      exclusions.push({ start: lineStart, end: lineEnd });
      inFence = true;
      continue;
    }
    if (trimmed === '$$') {
      exclusions.push({ start: lineStart, end: lineEnd });
      dollarBlockStart = lineStart;
      continue;
    }
    if (trimmed === '\\[') {
      exclusions.push({ start: lineStart, end: lineEnd });
      bracketBlockStart = lineStart;
      continue;
    }
    for (const match of line.matchAll(/`+[^`]*`+/g)) {
      const start = lineStart + (match.index ?? 0);
      exclusions.push({ start, end: start + match[0].length });
    }
  }
  if (dollarBlockStart >= 0) {
    math.push({ start: dollarBlockStart, end: text.length });
  }
  if (bracketBlockStart >= 0) {
    math.push({ start: bracketBlockStart, end: text.length });
  }

  // [code] 与 [/code] 之间的内容不参与高亮（标签本身保留）
  const merged = mergeRanges(exclusions);
  const codeContents: OffsetRange[] = [];
  let codeContentStart = -1;
  for (const match of text.matchAll(/\[(\/?)code\b[^\]]*\]/gi)) {
    const start = match.index ?? 0;
    if (overlapsAny(merged, start, start + match[0].length)) {
      continue;
    }
    if (match[1]) {
      if (codeContentStart >= 0) {
        codeContents.push({ start: codeContentStart, end: start });
        codeContentStart = -1;
      }
    } else if (codeContentStart < 0) {
      codeContentStart = start + match[0].length;
    }
  }
  if (codeContentStart >= 0) {
    codeContents.push({ start: codeContentStart, end: text.length });
  }
  const solid = mergeRanges([...merged, ...codeContents]);

  // 行内公式：整行 $$…$$ / \[…\]、\(…\) 与带边界的 $…$（与站点 Math 插件的规则一致）
  const inlineMath: OffsetRange[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i];
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    const lineStart = lineStarts[i];
    const trimmed = line.trim();
    if (!trimmed) {
      continue;
    }
    if (
      trimmed.length > 4 &&
      ((trimmed.startsWith('$$') && trimmed.endsWith('$$')) ||
        (trimmed.startsWith('\\[') && trimmed.endsWith('\\]')))
    ) {
      const start = lineStart + (line.length - line.trimStart().length);
      if (!overlapsAny(solid, start, start + trimmed.length)) {
        inlineMath.push({ start, end: start + trimmed.length });
      }
      continue;
    }
    for (const match of line.matchAll(
      /(?<!\\)\\\([^\n]+?\\\)|(?<=\s|\W|^)(?<!\$)(?<!\\)\$[^$\n]+?(?<!\\)\$(?!\$)(?!\w)/g,
    )) {
      const start = lineStart + (match.index ?? 0);
      const end = start + match[0].length;
      if (!overlapsAny(solid, start, end)) {
        inlineMath.push({ start, end });
      }
    }
  }

  return {
    exclusions: mergeRanges([...solid, ...inlineMath]),
    math: mergeRanges([...math, ...inlineMath]),
  };
}

function mergeRanges(ranges: OffsetRange[]): OffsetRange[] {
  ranges.sort((a, b) => a.start - b.start);
  const merged: OffsetRange[] = [];
  for (const range of ranges) {
    const last = merged[merged.length - 1];
    if (last && range.start <= last.end) {
      last.end = Math.max(last.end, range.end);
    } else {
      merged.push({ ...range });
    }
  }
  return merged;
}

function overlapsAny(ranges: OffsetRange[], start: number, end: number): boolean {
  let lo = 0;
  let hi = ranges.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const range = ranges[mid];
    if (range.end <= start) {
      lo = mid + 1;
    } else if (range.start >= end) {
      hi = mid - 1;
    } else {
      return true;
    }
  }
  return false;
}
