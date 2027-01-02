import { createRequire } from 'node:module';
import * as path from 'node:path';

interface VizInstance {
  renderString(source: string, options: { format: string }): Promise<string>;
}

let vizPromise: Promise<VizInstance> | undefined;

function loadViz(extensionPath: string): Promise<VizInstance> {
  if (!vizPromise) {
    vizPromise = (async () => {
      const requireFn = createRequire(__filename);
      const dir = path.join(extensionPath, 'media', 'graphviz');
      const Viz = requireFn(path.join(dir, 'viz.js'));
      const { Module, render } = requireFn(path.join(dir, 'full.render.js'));
      return new Viz({ Module, render }) as VizInstance;
    })().catch((error) => {
      vizPromise = undefined;
      throw error;
    });
  }
  return vizPromise;
}

const GRAPHVIZ_BLOCK =
  /<div class="graphviz-wrapper"([^>]*)><div class="graphviz-diagram"><pre class="graphviz-source">([\s\S]*?)<\/pre><\/div><\/div>/g;

export async function renderGraphvizBlocks(html: string, extensionPath: string): Promise<string> {
  if (!html.includes('class="graphviz-wrapper"')) {
    return html;
  }
  let viz: VizInstance;
  try {
    viz = await loadViz(extensionPath);
  } catch {
    return html;
  }
  const pieces: string[] = [];
  let last = 0;
  for (const match of html.matchAll(GRAPHVIZ_BLOCK)) {
    const index = match.index ?? 0;
    const attrs = match[1];
    pieces.push(html.slice(last, index));
    const source = decodeHtml(match[2]);
    try {
      const svg = extractSvg(await viz.renderString(source, { format: 'svg' }));
      pieces.push(`<div class="graphviz-wrapper"${attrs}><div class="graphviz-diagram">${svg}</div></div>`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      pieces.push(
        `<div class="graphviz-wrapper"${attrs}><div class="graphviz-diagram graphviz-error"><pre class="graphviz-source">${match[2]}</pre><p class="graphviz-error-text">Graphviz 渲染失败：${escapeHtml(message)}</p></div></div>`,
      );
    }
    last = index + match[0].length;
  }
  pieces.push(html.slice(last));
  return pieces.join('');
}

function extractSvg(svg: string): string {
  const start = svg.indexOf('<svg');
  const body = start >= 0 ? svg.slice(start) : svg;
  return body.replace(/(xlink:href|href)="javascript:[^"]*"/gi, '');
}

function decodeHtml(value: string): string {
  return value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#10;/g, '\n')
    .replace(/&amp;/g, '&');
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
