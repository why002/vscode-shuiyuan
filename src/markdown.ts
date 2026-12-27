import MarkdownIt from 'markdown-it';
import footnote from 'markdown-it-footnote';
import type { HashtagOption } from './api';

export type HashtagLookup = ReadonlyMap<string, HashtagOption>;

export interface RenderContext {
  emojiMap: Map<string, string>;
  siteUrl: string;
  resolveImage?: (src: string) => string | undefined;
  resolveLink?: (href: string) => string | undefined;
  hashtags?: HashtagLookup;
}

const SITE_STRIPPED_HTML_TAGS = /<\/?(?:u|cite|dfn|q|var|samp|tt|font|center)\b[^>]*>/gi;

const AI_BADGE = '<span class="ai-badge" title="此内容部分或全部由 AI 生成"></span>';

const MATH_DOLLAR = 0x24;
const MATH_BACKSLASH = 0x5c;
const MATH_EXTRA_PUNCTUATION = new Set([
  0x3001, 0x3002, 0xff0c, 0xff1a, 0xff1b, 0xff0e, 0xff1f, 0xff01,
  0x060c, 0x061b, 0x061f, 0x0e2f,
]);

export function renderPostMarkdown(markdown: string, context: RenderContext): string {
  const md = createMarkdown(context.emojiMap, context.hashtags);
  const defaultImageRule =
    md.renderer.rules.image ??
    ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));
  md.renderer.rules.image = (tokens, idx, options, env, self) => {
    const token = tokens[idx];
    const src = token.attrGet('src');
    const mapped = src && context.resolveImage ? context.resolveImage(src) : undefined;
    if (mapped) {
      token.attrSet('src', mapped);
    }
    return defaultImageRule(tokens, idx, options, env, self);
  };

  const defaultLinkOpenRule =
    md.renderer.rules.link_open ??
    ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));
  md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
    const token = tokens[idx];
    const href = token.attrGet('href');
    const mapped = href && context.resolveLink ? context.resolveLink(href) : undefined;
    if (mapped) {
      token.attrSet('href', mapped);
    }
    return defaultLinkOpenRule(tokens, idx, options, env, self);
  };

  const normalized = markdown.replace(/\r\n/g, '\n').replace(/^\n+/, '');
  let html = md.render(transformBbcode(normalized));
  html = transformAiMarkers(html);
  html = html.replace(SITE_STRIPPED_HTML_TAGS, '');
  html = addFootnoteHints(html);
  html = html.replace(
    /upload:\/\/([A-Za-z0-9]+(?:\.[A-Za-z0-9]+)?)/g,
    `${context.siteUrl}/uploads/short-url/$1`,
  );
  return html;
}

function transformAiMarkers(html: string): string {
  return html
    .replace(
      /<blockquote>\n<p>\[!AI\]<br>\n/g,
      `<blockquote data-ai-generated="true">${AI_BADGE}<p>`,
    )
    .replace(
      /<blockquote>\n<p>\[!AI\]<\/p>\n/g,
      `<blockquote data-ai-generated="true">${AI_BADGE}`,
    );
}

function addFootnoteHints(html: string): string {
  const notes = new Map<string, string>();
  for (const match of html.matchAll(/<li id="fn([^"]+)"[^>]*>([\s\S]*?)<\/li>/g)) {
    notes.set(
      match[1],
      match[2]
        .replace(/<a[^>]*class="footnote-backref"[^>]*>[\s\S]*?<\/a>/g, '')
        .replace(/<[^>]+>/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/"/g, '&quot;'),
    );
  }
  if (notes.size === 0) {
    return html;
  }
  // 用 data 属性而非 title，避免原生提示的约 1 秒悬停延迟；preview.js 负责即时浮层
  return html.replace(/<a href="#fn([^"]+)"([^>]*)>/g, (all, id: string, rest: string) =>
    notes.has(id) ? `<a href="#fn${id}" data-footnote-title="${notes.get(id)}"${rest}>` : all,
  );
}

export function collectImageSources(markdown: string): string[] {
  const md = createMarkdown(new Map(), undefined);
  const normalized = markdown.replace(/\r\n/g, '\n').replace(/^\n+/, '');
  const tokens = md.parse(transformBbcode(normalized), {});
  const sources: string[] = [];
  const walk = (items: typeof tokens): void => {
    for (const token of items) {
      if (token.type === 'image') {
        const src = token.attrGet('src');
        if (src) {
          sources.push(src);
        }
      }
      if (token.children) {
        walk(token.children);
      }
    }
  };
  walk(tokens);
  return sources;
}

function createMarkdown(emojiMap: Map<string, string>, hashtags?: HashtagLookup): MarkdownIt {
  const md = new MarkdownIt({
    html: true,
    linkify: true,
    breaks: true,
    typographer: false,
  });
  md.use(footnote);
  md.renderer.rules.fence = (tokens, idx) => renderFence(tokens[idx]);
  mentionRule(md);
  emojiRule(md, emojiMap);
  if (hashtags && hashtags.size > 0) {
    hashtagRule(md, hashtags, emojiMap);
  }
  mathRules(md);
  return md;
}

const HASHTAG_TOKEN_RE = /^#([\p{L}\p{N}_-]+(?::[\p{L}\p{N}_-]+)*(?:::(?:category|tag|channel))?)/iu;

const CSS_TAG_ICON =
  '<svg class="hashtag-icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 2.5h4.3c.3 0 .6.1.8.3l5.9 5.9c.4.4.4 1 0 1.4l-4.4 4.4c-.4.4-1 .4-1.4 0L2.8 8.3a1.1 1.1 0 0 1-.3-.8V2.5zm2.6 2.2a1 1 0 1 0 0 2 1 1 0 0 0 0-2z" fill="currentColor"/></svg>';
const CSS_CHANNEL_ICON =
  '<svg class="hashtag-icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 3.6C2 2.7 2.7 2 3.6 2h8.8c.9 0 1.6.7 1.6 1.6v5.8c0 .9-.7 1.6-1.6 1.6H7.2l-3.7 3v-3h.1C2.7 11 2 10.3 2 9.4V3.6z" fill="currentColor"/></svg>';
const CSS_CATEGORY_ICON =
  '<svg class="hashtag-icon hashtag-category-icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 4.2c0-.7.5-1.2 1.2-1.2h3l1.3 1.5h4.3c.7 0 1.2.5 1.2 1.2v6.1c0 .7-.5 1.2-1.2 1.2H3.2c-.7 0-1.2-.5-1.2-1.2V4.2z" fill="currentColor"/></svg>';

function hashtagRule(md: MarkdownIt, hashtags: HashtagLookup, emojiMap: Map<string, string>): void {
  md.inline.ruler.before('emphasis', 'shuiyuan_hashtag', (state: any, silent: boolean) => {
    const start: number = state.pos;
    if (state.src.charCodeAt(start) !== 0x23) {
      return false;
    }
    if (start > 0 && /[\p{L}\p{N}_#/&\\=]/u.test(state.src[start - 1])) {
      return false;
    }
    const match = HASHTAG_TOKEN_RE.exec(state.src.slice(start));
    if (!match) {
      return false;
    }
    const consumed = match[0].length;
    if (state.src.slice(start + consumed, start + consumed + 2) === '::') {
      return false;
    }
    const found = hashtags.get(match[1].toLowerCase());
    if (!found) {
      return false;
    }
    if (!silent) {
      const token = state.push('html_inline', '', 0);
      token.content = renderHashtagHtml(found, emojiMap);
    }
    state.pos = start + consumed;
    return true;
  });
}

function renderHashtagHtml(item: HashtagOption, emojiMap: Map<string, string>): string {
  const attrs = [
    'class="hashtag-cooked"',
    `href="${escapeAttribute(item.relativeUrl)}"`,
    `data-type="${item.type}"`,
    item.id ? `data-id="${item.id}"` : '',
    `data-slug="${escapeAttribute(item.slug)}"`,
    item.styleType ? `data-style-type="${escapeAttribute(item.styleType)}"` : '',
    item.styleType === 'icon' && item.icon ? `data-icon="${escapeAttribute(item.icon)}"` : '',
    item.styleType === 'emoji' && item.emoji ? `data-emoji="${escapeAttribute(item.emoji)}"` : '',
    `aria-label="${escapeAttribute(item.text)}"`,
  ]
    .filter(Boolean)
    .join(' ');
  return `<a ${attrs}>${renderHashtagIcon(item, emojiMap)}<span>${escapeHtml(item.text)}</span></a>`;
}

function renderHashtagIcon(item: HashtagOption, emojiMap: Map<string, string>): string {
  if (item.type === 'category') {
    if (item.styleType === 'emoji' && item.emoji) {
      const url = emojiMap.get(item.emoji);
      if (url) {
        return `<img class="emoji" src="${escapeAttribute(url)}" alt=":${escapeAttribute(item.emoji)}:">`;
      }
    }
    const colors = item.colors;
    if (item.styleType === 'icon' && colors.length > 0) {
      const color = colors.length > 1 ? colors[1] : colors[0];
      return CSS_CATEGORY_ICON.replace('<svg ', `<svg style="color:#${escapeAttribute(color)}" `);
    }
    const background =
      colors.length > 1
        ? `background:linear-gradient(-90deg,#${escapeAttribute(colors[1])} 50%,#${escapeAttribute(colors[0])} 50%)`
        : colors.length === 1
          ? `background-color:#${escapeAttribute(colors[0])}`
          : '';
    return `<span class="hashtag-category-square"${background ? ` style="${background}"` : ''}></span>`;
  }
  if (item.type === 'tag') {
    return CSS_TAG_ICON;
  }
  const color = item.colors[0];
  return color
    ? `<svg class="hashtag-icon" style="color:#${escapeAttribute(color)}" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 3.6C2 2.7 2.7 2 3.6 2h8.8c.9 0 1.6.7 1.6 1.6v5.8c0 .9-.7 1.6-1.6 1.6H7.2l-3.7 3v-3h.1C2.7 11 2 10.3 2 9.4V3.6z" fill="currentColor"/></svg>`
    : CSS_CHANNEL_ICON;
}

function mathRules(md: MarkdownIt): void {
  md.inline.ruler.after('escape', 'shuiyuan_math_inline', (state: any, silent: boolean) => {
    const start: number = state.pos;
    const max: number = state.posMax;
    if (silent || state.src.charCodeAt(start) !== MATH_DOLLAR || max < start + 2) {
      return false;
    }
    if (state.src.charCodeAt(start + 1) === MATH_DOLLAR) {
      return false;
    }
    if (start > 0) {
      const prev = state.src.charCodeAt(start - 1);
      if (prev === MATH_DOLLAR || !isSafeMathBoundary(prev, md)) {
        return false;
      }
    }
    let found = -1;
    for (let i = start + 1; i < max; i += 1) {
      if (state.src.charCodeAt(i) === MATH_DOLLAR && !isEscapedAt(state.src, i)) {
        found = i;
        break;
      }
    }
    if (found === -1) {
      return false;
    }
    const next = state.src.charCodeAt(found + 1);
    if (found + 1 < max && (next === MATH_DOLLAR || !isSafeMathBoundary(next, md))) {
      return false;
    }
    const content = state.src.slice(start + 1, found);
    if (content.includes('\n')) {
      return false;
    }
    const token = state.push('math_inline', '', 0);
    token.content = content;
    state.pos = found + 1;
    return true;
  });

  md.inline.ruler.before('text', 'shuiyuan_math_paren', (state: any, silent: boolean) => {
    const start: number = state.pos;
    const max: number = state.posMax;
    if (silent || max < start + 4 || state.src.slice(start, start + 2) !== '\\(') {
      return false;
    }
    let found = -1;
    for (let i = start + 2; i <= max - 2; i += 1) {
      if (state.src.slice(i, i + 2) === '\\)' && !isEscapedAt(state.src, i)) {
        found = i;
        break;
      }
    }
    if (found === -1) {
      return false;
    }
    const content = state.src.slice(start + 2, found);
    if (!content || content.includes('\n')) {
      return false;
    }
    const token = state.push('math_inline', '', 0);
    token.content = content;
    state.pos = found + 2;
    return true;
  });

  md.block.ruler.after('code', 'shuiyuan_math_block', mathBlockRule, {
    alt: ['paragraph', 'reference', 'blockquote', 'list'],
  });

  md.renderer.rules.math_inline = (tokens, idx) =>
    `<span class="math">${md.utils.escapeHtml(tokens[idx].content)}</span>`;
  md.renderer.rules.math_block = (tokens, idx) =>
    `<div class="math">\n${md.utils.escapeHtml(tokens[idx].content)}\n</div>\n`;
}

function isSafeMathBoundary(code: number, md: MarkdownIt): boolean {
  if (
    md.utils.isWhiteSpace(code) ||
    md.utils.isMdAsciiPunct(code) ||
    md.utils.isPunctChar(String.fromCodePoint(code))
  ) {
    return true;
  }
  return MATH_EXTRA_PUNCTUATION.has(code);
}

function isEscapedAt(src: string, index: number): boolean {
  let count = 0;
  for (let i = index - 1; i >= 0 && src.charCodeAt(i) === MATH_BACKSLASH; i -= 1) {
    count += 1;
  }
  return count % 2 === 1;
}

function mathBlockRule(state: any, startLine: number, endLine: number, silent: boolean): boolean {
  const start = state.bMarks[startLine] + state.tShift[startLine];
  const max = state.eMarks[startLine];
  const line: string = state.src.slice(start, max).trim();

  for (const [open, close] of [
    ['$$', '$$'],
    ['\\[', '\\]'],
  ]) {
    if (line.startsWith(open) && line.endsWith(close) && line.length > open.length + close.length) {
      if (silent) {
        return true;
      }
      const content = line.slice(open.length, -close.length).trim();
      if (!content) {
        return false;
      }
      const token = state.push('math_block', '', 0);
      token.content = content;
      token.block = true;
      state.line = startLine + 1;
      return true;
    }
  }

  if (line !== '$$' && line !== '\\[') {
    return false;
  }
  if (silent) {
    return true;
  }
  const closeMarker = line === '$$' ? '$$' : '\\]';
  let nextLine = startLine;
  let closed = false;
  for (;;) {
    nextLine += 1;
    if (nextLine >= endLine) {
      break;
    }
    const lineStart = state.bMarks[nextLine] + state.tShift[nextLine];
    const lineEnd = state.eMarks[nextLine];
    if (state.src.slice(lineStart, lineEnd).trim() === closeMarker) {
      closed = true;
      break;
    }
  }
  const content = state.getLines(startLine + 1, nextLine, state.blkIndent, false);
  const token = state.push('math_block', '', 0);
  token.content = content;
  token.block = true;
  state.line = closed ? nextLine + 1 : nextLine;
  return true;
}

function renderFence(token: { info: string; content: string }): string {
  const parts = token.info.trim().split(/\s+/).filter(Boolean);
  let ai = false;
  if (parts.length > 0 && parts[parts.length - 1].toLowerCase() === 'ai') {
    ai = true;
    parts.pop();
  }
  const lang = parts[0] ?? '';
  const codeClass = lang ? ` class="language-${escapeAttribute(lang)}"` : '';
  const badge = ai ? AI_BADGE : '';
  return `<pre${ai ? ' data-code-ai="true"' : ''}>${badge}<code${codeClass}>${escapeHtml(token.content)}</code></pre>\n`;
}

function mentionRule(md: MarkdownIt): void {
  md.inline.ruler.before('emphasis', 'shuiyuan_mention', (state: any, silent: boolean) => {
    const start: number = state.pos;
    if (state.src.charCodeAt(start) !== 0x40) {
      return false;
    }
    if (start > 0 && /[\p{L}\p{N}_]/u.test(state.src[start - 1])) {
      return false;
    }
    const match = /^@([\p{L}\p{N}_.-]{1,40})/u.exec(state.src.slice(start));
    if (!match) {
      return false;
    }
    const name = match[1].replace(/[.-]+$/, '');
    if (!name) {
      return false;
    }
    if (!silent) {
      const token = state.push('html_inline', '', 0);
      token.content = `<a class="mention" href="/u/${encodeURIComponent(name)}" target="_blank" rel="noopener">@${escapeHtml(name)}</a>`;
    }
    state.pos = start + 1 + name.length;
    return true;
  });
}

function emojiRule(md: MarkdownIt, emojiMap: Map<string, string>): void {
  if (emojiMap.size === 0) {
    return;
  }
  md.inline.ruler.before('emphasis', 'shuiyuan_emoji', (state: any, silent: boolean) => {
    const start: number = state.pos;
    if (state.src.charCodeAt(start) !== 0x3a) {
      return false;
    }
    const match = /^:([A-Za-z0-9_+-]{1,64}):/.exec(state.src.slice(start));
    if (!match) {
      return false;
    }
    const url = emojiMap.get(match[1]);
    if (!url) {
      return false;
    }
    if (!silent) {
      const token = state.push('html_inline', '', 0);
      token.content = `<img class="emoji" src="${escapeAttribute(url)}" alt=":${match[1]}:" title=":${match[1]}:" loading="lazy">`;
    }
    state.pos = start + match[0].length;
    return true;
  });
}

function transformBbcode(text: string): string {
  const lines = text.split('\n');
  const output: string[] = [];
  let buffer: string[] = [];
  let inFence = false;
  const flush = (): void => {
    if (buffer.length) {
      output.push(transformBbcodeText(buffer.join('\n')));
      buffer = [];
    }
  };
  for (const line of lines) {
    if (/^\s*(```|~~~)/.test(line)) {
      flush();
      inFence = !inFence;
      output.push(line);
    } else if (inFence) {
      output.push(line);
    } else {
      buffer.push(line);
    }
  }
  flush();
  return output.join('\n');
}

const SPOILER_BLOCK_OPEN = '<div class="spoiled spoiler-blurred" role="button" tabindex="0" aria-label="显示隐藏内容">';
const SPOILER_INLINE_OPEN =
  '<span class="spoiled spoiler-blurred" role="button" tabindex="0" aria-label="显示隐藏内容">';

// 块级 [spoiler] 由容器扫描处理，剩下的成对标签按行内渲染
function replaceInlineSpoilers(text: string): string {
  if (!/\[spoiler\]/i.test(text)) {
    return text;
  }
  return text.replace(
    /(?<!!)\[spoiler\]([\s\S]*?)\[\/spoiler\]/gi,
    (_match: string, inner: string) => `${SPOILER_INLINE_OPEN}${inner}</span>`,
  );
}

function transformBbcodeText(text: string): string {
  const inlineCodes: string[] = [];
  const withoutInlineCode = protectInlineCode(text, inlineCodes);
  const withInlineCodeBbcode = protectInlineCodeBbcode(withoutInlineCode, inlineCodes);
  const codeBlocks: string[] = [];
  const withoutCode = withInlineCodeBbcode.replace(
    /(^|\n)([ \t]*(?:>[ \t]*)*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)?)\[code\]([\s\S]*?)\[\/code\]/gi,
    (_match: string, lead: string, prefix: string, content: string) => {
      const continuation = prefixContinuation(prefix);
      const marker = prefixMarker(prefix);
      const source = stripContinuation(content, continuation).replace(/^\n+|\n+$/g, '');
      const index = codeBlocks.push(toCodeFence(source, continuation)) - 1;
      return `${lead}${marker ? `${marker}\n` : ''}\u0000SYC${index}\u0000`;
    },
  );
  const graphvizBlocks: string[] = [];
  const withoutGraphviz = withoutCode.replace(
    /(^|\n)([ \t]*(?:>[ \t]*)*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)?)\[graphviz\]([\s\S]*?)\[\/graphviz\]/gi,
    (_match: string, lead: string, prefix: string, content: string) => {
      const continuation = prefixContinuation(prefix);
      const marker = prefixMarker(prefix);
      const source = stripContinuation(content, continuation).replace(/^\n+|\n+$/g, '');
      const html = wrapBlockHtml(toGraphvizPlaceholder(source), continuation);
      const index = graphvizBlocks.push(html) - 1;
      return `${lead}${marker ? `${marker}\n` : ''}\u0000GVZ${index}\u0000`;
    },
  );
  const transformed = replaceInlineSpoilers(
    transformContainerTags(
      withoutGraphviz
        .replace(
          /(^|\n)([ \t]*(?:>[ \t]*)*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)?)\[poll([^\]\n]*)\]([\s\S]*?)\[\/poll\]/gi,
          (_match: string, lead: string, prefix: string, attrs: string, body: string) => {
            const continuation = prefixContinuation(prefix);
            const marker = prefixMarker(prefix);
            const source = stripContinuation(body, continuation);
            const html = wrapBlockHtml(renderPoll(attrs, source), continuation);
            return `${lead}${marker ? `${marker}\n` : ''}${html}`;
          },
        )
        .replace(
          /(^|\n)([ \t]*(?:>[ \t]*)*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)?)\[grid([^\]\n]*)\]([\s\S]*?)\[\/grid\]/gi,
          (match: string, lead: string, prefix: string, attrs: string, inner: string) => {
            if ((parseTagAttributes(attrs).mode ?? '').toLowerCase() !== 'carousel') {
              return match;
            }
            const carousel = renderImageCarousel(inner);
            if (!carousel) {
              return match;
            }
            const marker = prefixMarker(prefix);
            const html = wrapBlockHtml(carousel, prefixContinuation(prefix));
            return `${lead}${marker ? `${marker}\n` : ''}${html}`;
          },
        ),
    ),
  )
    .split('\n')
    .map(transformBbcodeLine)
    .join('\n');
  // 行内 [code] 与块级 [code] 分开处理，其余代码内容在行内规则之后再还原，避免其中的 BBCode / Markdown 被改写
  return transformed
    .replace(/\u0000SYC(\d+)\u0000/g, (_match: string, index: string) => codeBlocks[Number(index)])
    .replace(/\u0000GVZ(\d+)\u0000/g, (_match: string, index: string) => graphvizBlocks[Number(index)])
    .replace(/\u0000ICD(\d+)\u0000/g, (_match: string, index: string) => inlineCodes[Number(index)]);
}

// 行首的 [code] 交给块级处理，其余位置按站点的行内规则渲染为行内代码
function protectInlineCodeBbcode(text: string, spans: string[]): string {
  if (!/\[code\]/i.test(text)) {
    return text;
  }
  return text
    .split('\n')
    .map((line) => {
      const startsBlock = /^[ \t]*(?:>[ \t]*)*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)?\[code\]/i.test(line);
      const endsBlock = /\[\/code\][ \t]*$/i.test(line);
      if (startsBlock && (!/\[\/code\]/i.test(line) || endsBlock)) {
        return line;
      }
      return line.replace(/(?<!!)\[code\]([\s\S]*?)\[\/code\]/gi, (_match: string, inner: string) => {
        const index = spans.push(inlineCodeSpan(inner)) - 1;
        return `\u0000ICD${index}\u0000`;
      });
    })
    .join('\n');
}

function inlineCodeSpan(content: string): string {
  let maxRun = 0;
  for (const run of content.match(/`+/g) ?? []) {
    maxRun = Math.max(maxRun, run.length);
  }
  const ticks = '`'.repeat(maxRun + 1);
  const pad = content.startsWith('`') || content.endsWith('`') ? ' ' : '';
  return `${ticks}${pad}${content}${pad}${ticks}`;
}

function protectInlineCode(text: string, spans: string[]): string {
  let result = '';
  let index = 0;
  while (index < text.length) {
    if (text[index] !== '`') {
      result += text[index];
      index += 1;
      continue;
    }
    let run = 0;
    while (text[index + run] === '`') {
      run += 1;
    }
    const close = findClosingBackticks(text, index + run, run);
    if (close === -1) {
      result += text.slice(index, index + run);
      index += run;
      continue;
    }
    const end = close + run;
    spans.push(text.slice(index, end));
    result += `\u0000ICD${spans.length - 1}\u0000`;
    index = end;
  }
  return result;
}

function findClosingBackticks(text: string, from: number, runLength: number): number {
  let index = from;
  while (index < text.length) {
    if (text[index] === '\n') {
      let next = index + 1;
      while (text[next] === ' ' || text[next] === '\t') {
        next += 1;
      }
      if (text[next] === '\n') {
        return -1;
      }
    }
    if (text[index] !== '`') {
      index += 1;
      continue;
    }
    let run = 0;
    while (text[index + run] === '`') {
      run += 1;
    }
    if (run === runLength) {
      return index;
    }
    index += run;
  }
  return -1;
}

function toGraphvizPlaceholder(source: string): string {
  const escaped = escapeHtml(source).replace(/\n/g, '&#10;');
  return `\n\n<div class="graphviz-wrapper"><div class="graphviz-diagram"><pre class="graphviz-source">${escaped}</pre></div></div>\n\n`;
}

function codeFenceFor(content: string): string {
  let maxRun = 0;
  for (const run of content.match(/`+/g) ?? []) {
    maxRun = Math.max(maxRun, run.length);
  }
  return '`'.repeat(Math.max(3, maxRun + 1));
}

function toCodeFence(content: string, continuation = ''): string {
  const fence = codeFenceFor(content);
  if (!continuation) {
    return `\n\n${fence}\n${content}\n${fence}\n\n`;
  }
  return `${[fence, ...content.split('\n'), fence]
    .map((line) => continuation + line)
    .join('\n')}\n\n`;
}

interface ContainerSpec {
  open: (attrs: string) => string;
  close: string;
}

const CONTAINERS: Record<string, ContainerSpec> = {
  quote: { open: quoteOpenHtml, close: '\n\n</blockquote></aside>\n\n' },
  details: { open: detailsOpenHtml, close: '\n\n</details>\n\n' },
  center: { open: () => '\n\n<div style="text-align:center">\n\n', close: '\n\n</div>\n\n' },
  excerpt: { open: () => '\n\n<div class="excerpt">\n\n', close: '\n\n</div>\n\n' },
  indent: { open: () => '\n\n<blockquote class="indent">\n\n', close: '\n\n</blockquote>\n\n' },
  grid: { open: () => '\n\n<div class="bbcode-grid">\n\n', close: '\n\n</div>\n\n' },
  wrap: { open: wrapOpenHtml, close: '\n\n</div>\n\n' },
  spoiler: { open: () => `\n\n${SPOILER_BLOCK_OPEN}\n\n`, close: '\n\n</div>\n\n' },
};

const CONTAINER_TAG_RE = /\[\/?(quote|details|center|excerpt|indent|grid|wrap|spoiler)([^\]]*)\]/gi;

interface ContainerFrame {
  name: string;
  active: boolean;
  continuation: string;
}

// 容器标签只有出现在「块内容起点」（行首，或 `>` / 列表符号之后）才开启块级，
// 站点用 markdown-it 的块级规则解析这些标签；行内写法按原样保留
function transformContainerTags(text: string): string {
  if (!/\[(?:quote|details|center|excerpt|indent|grid|wrap|spoiler)(?:[=\s\]]|$)/i.test(text)) {
    return text;
  }
  const stack: ContainerFrame[] = [];
  return text
    .split('\n')
    .map((line) => transformContainerLine(line, stack))
    .join('\n');
}

function blockContinuation(line: string, index: number): string | undefined {
  const before = line.slice(0, index);
  if (/^[ \t]*$/.test(before)) {
    return '';
  }
  const quote = /^[ \t]*(?:>[ \t]*)+$/.exec(before);
  if (quote) {
    return quote[0];
  }
  const list = /^[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+$/.exec(before);
  if (list) {
    return ' '.repeat(before.length);
  }
  const quoteThenList = /^([ \t]*(?:>[ \t]*)+)((?:[-*+]|\d{1,9}[.)])[ \t]+)$/.exec(before);
  if (quoteThenList) {
    return quoteThenList[1] + ' '.repeat(quoteThenList[2].length);
  }
  const listThenQuote = /^([ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+)((?:>[ \t]*)+)$/.exec(before);
  if (listThenQuote) {
    return ' '.repeat(listThenQuote[1].length) + listThenQuote[2];
  }
  return undefined;
}

function prefixContinuation(prefix: string): string {
  return blockContinuation(prefix, prefix.length) ?? '';
}

// 列表符号本身要保留（否则代码块/图表会脱离列表项），引用符号由续行前缀补上
function prefixMarker(prefix: string): string {
  if (/^[ \t]*(?:>[ \t]*)*(?:[-*+]|\d{1,9}[.)])[ \t]+$/.test(prefix)) {
    return prefix;
  }
  return '';
}

// 块级内容行自带 `>` / 缩进，取内容时按续行前缀剥掉
function stripContinuation(content: string, continuation: string): string {
  if (!continuation) {
    return content;
  }
  const quoted = continuation.includes('>');
  return content
    .split('\n')
    .map((line) => {
      if (quoted) {
        return line.replace(/^[ \t]*(?:>[ \t]?)+/, '');
      }
      let cut = 0;
      while (cut < continuation.length && line[cut] === ' ') {
        cut += 1;
      }
      return line.slice(cut);
    })
    .join('\n');
}

function wrapInjected(html: string, continuation: string): string {
  if (!continuation) {
    return html;
  }
  const body = html.replace(/^\n+/, '');
  return `\n${body
    .split('\n')
    .map((line) => continuation + line)
    .join('\n')}`;
}

function wrapBlockHtml(html: string, continuation: string): string {
  if (!continuation) {
    return html;
  }
  return html
    .replace(/^\n+/, '')
    .split('\n')
    .map((line) => continuation + line)
    .join('\n');
}

function transformContainerLine(line: string, stack: ContainerFrame[]): string {
  const re = new RegExp(CONTAINER_TAG_RE.source, 'gi');
  let result = '';
  let cursor = 0;
  let match: RegExpExecArray | null;
  while ((match = re.exec(line))) {
    const tagText = match[0];
    const name = match[1].toLowerCase();
    const attrs = match[2];
    const isClose = tagText.startsWith('[/');
    result += line.slice(cursor, match.index);
    cursor = match.index + tagText.length;
    const spec = CONTAINERS[name];
    if (match.index > 0 && line[match.index - 1] === '!') {
      result += tagText;
      continue;
    }
    if (isClose) {
      const top = stack[stack.length - 1];
      if (top && top.name === name) {
        stack.pop();
        result += top.active ? wrapInjected(spec.close, top.continuation) : tagText;
      } else {
        result += tagText;
      }
      continue;
    }
    let continuation = blockContinuation(line, match.index);
    if (continuation !== undefined && name === 'spoiler') {
      const rest = line.slice(match.index + tagText.length);
      const closeAt = rest.search(/\[\/spoiler\]/i);
      if (closeAt !== -1 && !/^\[\/spoiler\][ \t]*$/i.test(rest.slice(closeAt))) {
        continuation = undefined;
      }
    }
    stack.push({ name, active: continuation !== undefined, continuation: continuation ?? '' });
    result += continuation === undefined ? tagText : wrapInjected(spec.open(attrs), continuation);
  }
  result += line.slice(cursor);
  // 行内（未激活）的开标签只在同一行内配对，避免影响后续行
  while (stack.length > 0 && !stack[stack.length - 1].active) {
    stack.pop();
  }
  return result;
}

function quoteOpenHtml(attrsText: string): string {
  const raw = attrsText.trim();
  let name = '';
  let ai = false;
  if (raw.startsWith('=')) {
    name = raw.slice(1).split(',')[0].trim().replace(/^["']|["']$/g, '');
  } else {
    ai = raw.split(/\s+/).some((part) => part.toLowerCase() === 'ai');
  }
  const attrs = name ? ` data-username="${escapeAttribute(name)}"` : '';
  const initial = Array.from(name)[0] ?? '';
  const title = name
    ? `<div class="title"><span class="quote-avatar" data-initial="${escapeAttribute(initial.toUpperCase())}"></span>${escapeHtml(name)}:</div>`
    : '';
  const aiAttr = ai ? ' data-ai-generated="true"' : '';
  const badge = ai ? AI_BADGE : '';
  return `\n\n<aside class="quote no-group"${attrs}>${title}<blockquote${aiAttr}>${badge}\n\n`;
}

function detailsOpenHtml(attrsText: string): string {
  const raw = attrsText.trim();
  const ai = /\sai$/i.test(raw);
  const titleRaw = ai ? raw.replace(/\sai$/i, '').trim() : raw;
  const text = titleRaw.replace(/^=/, '').trim().replace(/^["']|["']$/g, '') || '展开';
  if (ai) {
    return `\n\n<details class="ai-quote"><summary><span>${escapeHtml(text)}</span>${AI_BADGE}</summary>\n\n`;
  }
  return `\n\n<details><summary>${escapeHtml(text)}</summary>\n\n`;
}

function wrapOpenHtml(attrsText: string): string {
  const value = escapeAttribute(attrsText.replace(/^=/, '').trim());
  return `\n\n<div class="d-wrap"${value ? ` data-wrap="${value}"` : ''}>\n\n`;
}

function transformBbcodeLine(line: string): string {
  return line
    .replace(/(?<!!)\[b\]/gi, '<strong>')
    .replace(/(?<!!)\[\/b\]/gi, '</strong>')
    .replace(/(?<!!)\[i\]/gi, '<em>')
    .replace(/(?<!!)\[\/i\]/gi, '</em>')
    .replace(/(?<!!)\[u\]/gi, '<span style="text-decoration: underline">')
    .replace(/(?<!!)\[\/u\]/gi, '</span>')
    .replace(/(?<!!)\[s\]/gi, '<s>')
    .replace(/(?<!!)\[\/s\]/gi, '</s>')
    .replace(/(?<!!)\[small\]/gi, '<span style="font-size:x-small">')
    .replace(/(?<!!)\[\/small\]/gi, '</span>')
    .replace(/(?<!!)\[color=([^\]]+)\]/gi, (_match: string, value: string) => {
      const color = value.trim();
      return /^[#\w]+$/.test(color) ? `<span style="color:${escapeAttribute(color)}">` : '<span>';
    })
    .replace(/(?<!!)\[\/color\]/gi, '</span>')
    .replace(/(?<!!)\[size=([^\]]+)\]/gi, (_match: string, value: string) => {
      const size = value.trim();
      return /^\d{1,3}$/.test(size) ? `<span style="font-size:${size}%">` : '<span>';
    })
    .replace(/(?<!!)\[\/size\]/gi, '</span>')
    .replace(/(?<!!)\[date-range([^\]]*)\]/gi, (_match: string, attrs: string) => renderDateRange(attrs) ?? _match)
    .replace(/(?<!!)\[date([=\s][^\]]*)\]/gi, (_match: string, attrs: string) => renderDateSpan(attrs) ?? _match)
    .replace(/(?<!!)\[url=([^\]]+)\]([\s\S]*?)\[\/url\]/gi, (_match: string, href: string, label: string) =>
      `<a href="${escapeAttribute(href.trim())}" target="_blank" rel="noopener">${label}</a>`,
    )
    .replace(/(?<!!)\[url\]([\s\S]*?)\[\/url\]/gi, (_match: string, href: string) =>
      `<a href="${escapeAttribute(href.trim())}" target="_blank" rel="noopener">${href.trim()}</a>`,
    )
    .replace(/(?<!!)\[email\]([\s\S]*?)\[\/email\]/gi, (_match: string, email: string) => {
      const value = email.trim();
      return `<a href="mailto:${escapeAttribute(value)}">${value}</a>`;
    })
    .replace(/(?<!!)\[img\]([\s\S]*?)\[\/img\]/gi, (_match: string, src: string) => {
      return `<img src="${escapeAttribute(src.trim())}" alt="">`;
    });
}

function parseTagAttributes(text: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  for (const match of text.matchAll(/([-\w]+)(?:=("[^"]*"|'[^']*'|[^\s\]]+))?/g)) {
    attrs[match[1].toLowerCase()] = (match[2] ?? '').replace(/^["']|["']$/g, '');
  }
  return attrs;
}

function renderDateSpan(attrsText: string): string | undefined {
  return buildDateSpan(parseTagAttributes(`date${attrsText}`));
}

function renderDateRange(attrsText: string): string | undefined {
  const attrs = parseTagAttributes(attrsText);
  const from = buildDateSpan(attrs, 'from');
  const to = buildDateSpan(attrs, 'to');
  return from && to ? `${from}→${to}` : undefined;
}

const DATE_ICON =
  '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" stroke-width="1.2"/><ellipse cx="8" cy="8" rx="3" ry="6.5" fill="none" stroke="currentColor" stroke-width="1.2"/><path d="M1.5 8h13M2.5 5h11M2.5 11h11" fill="none" stroke="currentColor" stroke-width="1.2"/></svg>';

function buildDateSpan(attrs: Record<string, string>, range?: 'from' | 'to'): string | undefined {
  const date = range === 'from' ? attrs.from : range === 'to' ? attrs.to : attrs.date;
  if (!date) {
    return undefined;
  }
  const iso = zonedDateToUtcIso(date, attrs.time, attrs.timezone);
  if (!iso) {
    return undefined;
  }
  const withTime = Boolean(attrs.time) || /\d{4}-\d{2}-\d{2}[T ]\d{1,2}:/.test(date);
  const text = attrs.format
    ? formatZonedDate(iso, attrs.timezone, attrs.format)
    : formatLocalizedDate(iso, attrs.timezone, withTime);
  const title = formatDateTitle(iso, attrs.timezone);
  const dataAttrs = [
    `data-date="${escapeAttribute(date)}"`,
    attrs.time ? `data-time="${escapeAttribute(attrs.time)}"` : '',
    attrs.timezone ? `data-timezone="${escapeAttribute(attrs.timezone)}"` : '',
    attrs.format ? `data-format="${escapeAttribute(attrs.format)}"` : '',
    range ? `data-range="${range}"` : '',
    title ? `title="${escapeAttribute(title)}"` : '',
  ]
    .filter(Boolean)
    .join(' ');
  return `<span class="discourse-local-date" ${dataAttrs}>${DATE_ICON}${escapeHtml(text)}</span>`;
}

function formatDateTitle(iso: string, timezone: string | undefined): string {
  const options: Intl.DateTimeFormatOptions = { dateStyle: 'full', timeStyle: 'short' };
  if (timezone) {
    options.timeZone = timezone;
  }
  let text: string;
  try {
    text = new Intl.DateTimeFormat('zh-CN', options).format(new Date(Date.parse(iso)));
  } catch {
    return '';
  }
  const city = timezone ? timezone.split('/').pop()?.replace(/_/g, ' ') ?? '' : '';
  return city ? `${city} ${text}` : text;
}

function zonedDateToUtcIso(date: string, time: string | undefined, timezone: string | undefined): string | undefined {
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2}))?)?(Z|[+-]\d{2}:?\d{2})?$/i.exec(date);
  if (!dateMatch) {
    return undefined;
  }
  const embeddedTime = dateMatch[4] ? `${dateMatch[4]}:${dateMatch[5]}:${dateMatch[6] ?? '00'}` : undefined;
  const timeMatch = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(embeddedTime ?? time ?? '00:00');
  if (!timeMatch) {
    return undefined;
  }
  const year = Number(dateMatch[1]);
  const month = Number(dateMatch[2]);
  const day = Number(dateMatch[3]);
  const hour = Number(timeMatch[1]);
  const minute = Number(timeMatch[2]);
  const second = Number(timeMatch[3] ?? '0');
  let ms: number;
  const offset = dateMatch[7];
  if (offset) {
    const digits = offset.slice(1).replace(':', '');
    const offsetMinutes =
      offset.toUpperCase() === 'Z'
        ? 0
        : (offset.startsWith('-') ? -1 : 1) * (Number(digits.slice(0, 2)) * 60 + Number(digits.slice(2, 4)));
    ms = Date.UTC(year, month - 1, day, hour, minute, second) - offsetMinutes * 60_000;
  } else {
    try {
      ms = timezone ? zonedTimeToUtc(year, month, day, hour, minute, second, timezone) : Date.UTC(year, month - 1, day, hour, minute, second);
    } catch {
      ms = Date.UTC(year, month - 1, day, hour, minute, second);
    }
  }
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function zonedTimeToUtc(year: number, month: number, day: number, hour: number, minute: number, second: number, timeZone: string): number {
  const guess = Date.UTC(year, month - 1, day, hour, minute, second);
  const offsetAt = (ms: number): number => {
    const parts = zonedParts(ms, timeZone);
    return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second) - ms;
  };
  const first = guess - offsetAt(guess);
  return guess - offsetAt(first);
}

function zonedParts(ms: number, timeZone: string): { year: number; month: number; day: number; hour: number; minute: number; second: number } {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  const values: Record<string, number> = {};
  for (const part of formatter.formatToParts(new Date(ms))) {
    if (part.type !== 'literal') {
      values[part.type] = Number(part.value);
    }
  }
  return {
    year: values.year,
    month: values.month,
    day: values.day,
    hour: values.hour ?? 0,
    minute: values.minute ?? 0,
    second: values.second ?? 0,
  };
}

function formatLocalizedDate(iso: string, timezone: string | undefined, withTime: boolean): string {
  const options: Intl.DateTimeFormatOptions = {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    ...(withTime ? { hour: 'numeric', minute: '2-digit' } : {}),
  };
  if (timezone) {
    options.timeZone = timezone;
  }
  try {
    return new Intl.DateTimeFormat('zh-CN', options).format(new Date(Date.parse(iso)));
  } catch {
    const parts = zonedParts(Date.parse(iso), timezone || 'UTC');
    return `${parts.year}年${parts.month}月${parts.day}日`;
  }
}

function formatZonedDate(iso: string, timezone: string | undefined, format: string): string {
  const parts = zonedParts(Date.parse(iso), timezone || 'UTC');
  const pad2 = (value: number): string => String(value).padStart(2, '0');
  const values: Record<string, string> = {
    YYYY: String(parts.year),
    YY: String(parts.year).slice(-2),
    MM: pad2(parts.month),
    M: String(parts.month),
    DD: pad2(parts.day),
    D: String(parts.day),
    HH: pad2(parts.hour),
    H: String(parts.hour),
    mm: pad2(parts.minute),
    m: String(parts.minute),
    ss: pad2(parts.second),
    s: String(parts.second),
  };
  return format.replace(/YYYY|YY|MM|DD|HH|mm|ss|M|D|H|m|s/g, (token) => values[token] ?? token);
}

const POLL_MAX_OPTIONS = 50;

const POLL_INSTRUCTION_ICONS: Record<string, string> = {
  shuffle:
    '<path d="M2 4.6h2.4c3.6 0 3.6 6.8 7.4 6.8H14M2 11.4h2.4c1.4 0 2.4-.8 3.2-2" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/><path d="M11.8 2.8l2.2 1.8-2.2 1.8M11.8 9.6l2.2 1.8-2.2 1.8" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/>',
  list:
    '<circle cx="2.9" cy="4" r="1" fill="currentColor"/><circle cx="2.9" cy="8" r="1" fill="currentColor"/><circle cx="2.9" cy="12" r="1" fill="currentColor"/><path d="M5.8 4h8M5.8 8h8M5.8 12h8" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/>',
  clock:
    '<circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M8 4.6V8l2.4 1.4" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/>',
  check:
    '<path d="M3 8.5l3.2 3L13 4.8" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>',
  lock:
    '<rect x="3.5" y="7" width="9" height="6.5" rx="1" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M5.5 7V5.2a2.5 2.5 0 0 1 5 0V7" fill="none" stroke="currentColor" stroke-width="1.3"/>',
  shield:
    '<path d="M8 1.8l5 1.7v3.6c0 3.1-2 5.4-5 6.9-3-1.5-5-3.8-5-6.9V3.5z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/>',
  eye:
    '<path d="M1.5 8S4 3.8 8 3.8 14.5 8 14.5 8 12 12.2 8 12.2 1.5 8 1.5 8z" fill="none" stroke="currentColor" stroke-width="1.3"/><circle cx="8" cy="8" r="2" fill="none" stroke="currentColor" stroke-width="1.3"/>',
};

function pollInstruction(icon: string, text: string): string {
  return `<li><svg class="bbcode-poll-ico" viewBox="0 0 16 16" aria-hidden="true">${POLL_INSTRUCTION_ICONS[icon]}</svg><span>${text}</span></li>`;
}

function multiplePollHelpText(min: number, max: number, optionCount: number): string | undefined {
  if (max <= 0) {
    return undefined;
  }
  if (min === max && min > 1) {
    return `选择 <strong>${min} 个选项</strong>。`;
  }
  if (min > 1) {
    return max < optionCount
      ? `选择 <strong>${min} 到 ${max} 个选项</strong>。`
      : `至少选择 <strong>${min} 个选项</strong>。`;
  }
  if (max <= optionCount) {
    return `最多选择 <strong>${max} 个选项</strong>。`;
  }
  return undefined;
}

function pollCloseInstruction(close: string | undefined): string | undefined {
  const target = parsePollClose(close);
  if (!target) {
    return undefined;
  }
  const deadline = pollCloseText(close);
  const remaining = target - Date.now();
  if (remaining <= 0) {
    return `已于 <strong>${deadline}</strong> 截止。`;
  }
  return `在 <strong>${formatTimeLeft(remaining)}</strong>后关闭（截止时间：<strong>${deadline}</strong>）。`;
}

function pollCloseText(close: string | undefined): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2}))?/.exec((close ?? '').trim());
  if (!match) {
    return (close ?? '').trim();
  }
  const date = `${match[1]}-${match[2]}-${match[3]}`;
  if (match[4] === undefined) {
    return date;
  }
  return `${date} ${match[4].padStart(2, '0')}:${match[5]}`;
}

function parsePollClose(close: string | undefined): number | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(
    (close ?? '').trim(),
  );
  if (!match) {
    return undefined;
  }
  return new Date(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
    Number(match[4] ?? 0),
    Number(match[5] ?? 0),
    Number(match[6] ?? 0),
  ).getTime();
}

function formatTimeLeft(ms: number): string {
  const minutes = ms / 60000;
  if (minutes < 0.75) {
    return '几秒';
  }
  if (minutes < 1.5) {
    return '1 分钟';
  }
  if (minutes < 45) {
    return `${Math.round(minutes)} 分钟`;
  }
  const hours = minutes / 60;
  if (hours < 1.5) {
    return '1 小时';
  }
  if (hours < 22) {
    return `${Math.round(hours)} 小时`;
  }
  const days = hours / 24;
  if (days < 1.5) {
    return '1 天';
  }
  if (days < 26) {
    return `${Math.round(days)} 天`;
  }
  const months = days / 30.44;
  if (months < 1.5) {
    return '1 个月';
  }
  return months < 11 ? `${Math.round(months)} 个月` : '1 年';
}

function renderPollInstructions(
  attrs: Record<string, string>,
  type: string,
  results: string,
  optionCount: number,
): string[] {
  const items: string[] = [];
  if ((attrs.dynamic ?? '').toLowerCase() === 'true') {
    items.push(pollInstruction('shuffle', '可以添加或移除选项。'));
  }
  if (type === 'multiple') {
    const minValue = parseInt(attrs.min ?? '', 10);
    const maxValue = parseInt(attrs.max ?? '', 10);
    const min = Number.isFinite(minValue) && minValue >= 0 ? minValue : 1;
    const max = Number.isFinite(maxValue) && maxValue <= optionCount ? maxValue : optionCount;
    const help = multiplePollHelpText(min, max, optionCount);
    if (help) {
      items.push(pollInstruction('list', help));
    }
  }
  const close = pollCloseInstruction(attrs.close);
  if (close) {
    items.push(pollInstruction('clock', close));
  }
  if (results === 'on_vote') {
    items.push(pollInstruction('check', '结果将在<strong>投票</strong>上显示。'));
  } else if (results === 'on_close') {
    items.push(pollInstruction('lock', '结果将在<strong>关闭</strong>后显示。'));
  } else if (results === 'staff_only') {
    items.push(pollInstruction('shield', '结果仅向<strong>管理人员</strong>成员显示。'));
  }
  if ((attrs.public ?? '').toLowerCase() === 'true' && results !== 'staff_only') {
    items.push(pollInstruction('eye', '投票为<strong>公开</strong>。'));
  }
  return items;
}

function renderPoll(attrsText: string, body: string): string {
  const attrs = parseTagAttributes(attrsText);
  const type = (attrs.type ?? 'regular').toLowerCase();
  const results = (attrs.results ?? 'always').toLowerCase();

  let title = '';
  const options: string[] = [];
  for (const rawLine of body.split('\n')) {
    const line = rawLine.trim();
    if (!line) {
      continue;
    }
    const heading = /^#{1,6}\s+(.*)$/.exec(line);
    if (heading && !title) {
      title = heading[1].trim();
      continue;
    }
    const option = /^[*+]\s+(.*)$/.exec(line);
    if (option) {
      options.push(option[1].trim());
    } else if (!title) {
      title = line;
    }
  }
  if (type === 'number' && options.length === 0) {
    const minValue = parseInt(attrs.min ?? '', 10);
    const maxValue = parseInt(attrs.max ?? '', 10);
    const stepValue = parseInt(attrs.step ?? '', 10);
    const min = Number.isFinite(minValue) ? Math.max(minValue, 0) : 1;
    const max = Number.isFinite(maxValue) ? maxValue : POLL_MAX_OPTIONS;
    const step = Number.isFinite(stepValue) && stepValue > 0 ? stepValue : 1;
    for (let value = min; value <= max && options.length < POLL_MAX_OPTIONS; value += step) {
      options.push(String(value));
    }
  }

  const parts = ['<div class="bbcode-poll">', '<div class="bbcode-poll-container">'];
  if (title) {
    parts.push(`<div class="bbcode-poll-title">${escapeHtml(title)}</div>`);
  }
  if (type === 'ranked_choice') {
    parts.push('<ul class="bbcode-poll-options bbcode-poll-options-ranked">');
    for (const option of options) {
      parts.push(
        '<li class="bbcode-poll-ranked-option">',
        '<span class="bbcode-poll-rank-trigger">弃权<svg class="bbcode-poll-chevron" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 5.5l5 5 5-5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></span>',
        `<span class="bbcode-poll-option-text">${escapeHtml(option)}</span>`,
        '</li>',
      );
    }
    parts.push('</ul>');
  } else {
    const iconClass = type === 'multiple' ? 'bbcode-poll-square' : 'bbcode-poll-circle';
    const numberClass = type === 'number' ? ' bbcode-poll-options-number' : '';
    parts.push(`<ul class="bbcode-poll-options${numberClass}">`);
    for (const option of options) {
      parts.push(
        `<li class="bbcode-poll-option"><span class="bbcode-poll-option-icon ${iconClass}"></span><span class="bbcode-poll-option-text">${escapeHtml(option)}</span></li>`,
      );
    }
    parts.push('</ul>');
  }
  parts.push('</div>', '<div class="bbcode-poll-info">', '<div class="bbcode-poll-counts">');
  parts.push(
    '<span class="bbcode-poll-count-number">0</span>',
    '<span class="bbcode-poll-count-label">投票人</span>',
    '</div>',
  );
  const instructions = renderPollInstructions(attrs, type, results, options.length);
  if (instructions.length) {
    parts.push('<ul class="bbcode-poll-instructions">', ...instructions, '</ul>');
  }
  parts.push('</div>');
  if (type === 'multiple' || type === 'ranked_choice') {
    parts.push(
      '<div class="bbcode-poll-buttons">',
      '<button type="button" disabled><span class="bbcode-poll-btn-icon"></span>立即投票！</button>',
      '</div>',
    );
  }
  parts.push('</div>');
  return `\n\n${parts.join('\n')}\n\n`;
}

const CAROUSEL_MAX_DOTS = 10;

const CAROUSEL_CHEVRON_LEFT =
  '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10.5 3l-5 5 5 5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const CAROUSEL_CHEVRON_RIGHT =
  '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5.5 3l5 5-5 5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';

function renderImageCarousel(inner: string): string | undefined {
  const images: string[] = [];
  for (const line of inner.split('\n')) {
    for (const match of line.matchAll(/!\[[^\]]*\]\((?:[^()\n]|\([^()\n]*\))*\)/g)) {
      images.push(match[0]);
    }
  }
  if (images.length === 0) {
    return undefined;
  }

  const single = images.length < 2;
  const parts = [
    `<div class="bbcode-carousel${single ? ' bbcode-carousel--single' : ''}">`,
    '<div class="bbcode-carousel__track" tabindex="0">',
    '',
  ];
  images.forEach((image, index) => {
    const active = index === 0 ? ' is-active' : '';
    parts.push(
      `<div class="bbcode-carousel__slide${active}">`,
      '',
      image,
      '',
      '</div>',
      '',
    );
  });
  parts.push('</div>');
  if (!single) {
    parts.push(renderCarouselControls(images.length));
  }
  parts.push('</div>');
  return `\n\n${parts.join('\n')}\n\n`;
}

function renderCarouselControls(count: number): string {
  const prev = `<button type="button" class="bbcode-carousel__nav" data-dir="prev" aria-label="上一张幻灯片" title="上一张幻灯片">${CAROUSEL_CHEVRON_LEFT}</button>`;
  const next = `<button type="button" class="bbcode-carousel__nav" data-dir="next" aria-label="下一张幻灯片" title="下一张幻灯片">${CAROUSEL_CHEVRON_RIGHT}</button>`;
  let middle: string;
  if (count <= CAROUSEL_MAX_DOTS) {
    const dots = Array.from({ length: count }, (_value, index) => {
      const active = index === 0 ? ' active' : '';
      const current = index === 0 ? ' aria-current="true"' : '';
      return `<button type="button" class="bbcode-carousel__dot${active}" data-index="${index}" aria-label="转到幻灯片 ${index + 1}"${current}></button>`;
    }).join('');
    middle = `<div class="bbcode-carousel__dots">${dots}</div>`;
  } else {
    middle = `<span class="bbcode-carousel__counter">1 / ${count}</span>`;
  }
  return `<div class="bbcode-carousel__controls">${prev}${middle}${next}</div>`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}



function escapeAttribute(value: string): string {
  return escapeHtml(value).replace(/'/g, '&#39;');
}
