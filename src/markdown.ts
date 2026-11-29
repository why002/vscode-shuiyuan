import MarkdownIt from 'markdown-it';
import footnote from 'markdown-it-footnote';

export interface RenderContext {
  emojiMap: Map<string, string>;
  siteUrl: string;
}

export function renderPostMarkdown(markdown: string, context: RenderContext): string {
  const md = new MarkdownIt({
    html: true,
    linkify: true,
    breaks: true,
    typographer: false,
  });
  md.use(footnote);
  mentionRule(md);
  emojiRule(md, context.emojiMap);

  const normalized = markdown.replace(/\r\n/g, '\n').replace(/^\n+/, '');
  let html = md.render(transformBbcode(normalized));
  html = html.replace(
    /upload:\/\/([A-Za-z0-9]+(?:\.[A-Za-z0-9]+)?)/g,
    `${context.siteUrl}/uploads/short-url/$1`,
  );
  return html;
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
  let inFence = false;
  for (const line of lines) {
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      output.push(line);
      continue;
    }
    output.push(inFence ? line : transformBbcodeLine(line));
  }
  return output.join('\n');
}

function transformBbcodeLine(line: string): string {
  return line
    .replace(/\[spoiler\]/gi, '<span class="spoiler">')
    .replace(/\[\/spoiler\]/gi, '</span>')
    .replace(/\[quote(?:=[^\]]*)?\]/gi, '\n\n<blockquote>\n\n')
    .replace(/\[\/quote\]/gi, '\n\n</blockquote>\n\n')
    .replace(/\[details(?:=([^\]\n]*))?\]/gi, (_match: string, title: string | undefined) => {
      const text = (title ?? '').trim().replace(/^["']|["']$/g, '') || '展开';
      return `\n\n<details><summary>${escapeHtml(text)}</summary>\n\n`;
    })
    .replace(/\[\/details\]/gi, '\n\n</details>\n\n');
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
