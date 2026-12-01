import * as crypto from 'node:crypto';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { DiscourseApi, EmojiCatalog } from './api';
import { AuthService, ensureLoggedIn } from './auth';
import { getSiteUrl } from './config';
import { describeApiError } from './errors';
import { isPostFile } from './postFile';

const RECENT_KEY = 'shuiyuan.recentEmojis';
const HIDE_DEFAULTS_KEY = 'shuiyuan.emojiDefaultsHidden';
const MAX_RECENT = 32;
const EMOJI_NAME_PATTERN = /^[A-Za-z0-9_+-]+$/;

const GROUP_LABELS: Record<string, string> = {
  'smileys_&_emotion': '笑脸与情感',
  smileys_and_emotion: '笑脸与情感',
  smileys_and_people: '笑脸与人物',
  'people_&_body': '人物与身体',
  people_and_body: '人物与身体',
  'animals_&_nature': '动物与自然',
  animals_and_nature: '动物与自然',
  'food_&_drink': '食物与饮料',
  food_and_drink: '食物与饮料',
  'travel_&_places': '旅行与地点',
  travel_and_places: '旅行与地点',
  activities: '活动',
  objects: '物品',
  symbols: '符号',
  flags: '旗帜',
  default: '自定义',
  custom: '自定义',
  custom_emojis: '自定义',
  other: '其他',
};

interface PanelEmoji {
  name: string;
  url: string;
}

interface PanelGroup {
  id: string;
  label: string;
  emojis: PanelEmoji[];
}

interface PanelPayload {
  groups: PanelGroup[];
  aliases: Record<string, string[]>;
  recent: string[];
  defaults: string[];
  hideDefaults: boolean;
}

export class EmojiPanel implements vscode.Disposable {
  private panel?: vscode.WebviewPanel;
  private nonce = '';
  private targetUri?: string;
  private targetName = '';
  private catalog?: EmojiCatalog;
  private catalogSite = '';
  private loading = false;

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly auth: AuthService,
    private readonly api: DiscourseApi,
    private readonly log: (message: string) => void,
  ) {}

  async show(): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (!editor) {
      await vscode.window.showWarningMessage('请先打开一个 .shuiyuan 帖子文件');
      return;
    }
    if (!(await isPostFile(editor.document))) {
      await vscode.window.showWarningMessage('表情面板只用于 .shuiyuan 帖子文件');
      return;
    }
    if (!(await ensureLoggedIn(this.auth))) {
      return;
    }

    this.targetUri = editor.document.uri.toString();
    this.targetName = path.basename(editor.document.fileName);
    this.ensurePanel();
    const panel = this.panel;
    if (!panel) {
      return;
    }
    panel.title = `水源表情：${this.targetName}`;
    panel.reveal(undefined, false);

    if (this.catalog && this.catalogSite === getSiteUrl()) {
      void panel.webview.postMessage({ type: 'focus' });
      return;
    }
    if (!this.loading) {
      await this.load();
    }
  }

  private ensurePanel(): void {
    if (this.panel) {
      return;
    }
    this.nonce = crypto.randomBytes(16).toString('hex');
    const mediaRoot = vscode.Uri.joinPath(this.context.extensionUri, 'media');
    const panel = vscode.window.createWebviewPanel(
      'shuiyuan.emojiPanel',
      '水源表情',
      { viewColumn: vscode.ViewColumn.Beside, preserveFocus: false },
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [mediaRoot],
      },
    );
    this.panel = panel;
    panel.onDidDispose(() => {
      if (this.panel === panel) {
        this.panel = undefined;
        this.catalog = undefined;
        this.catalogSite = '';
        this.loading = false;
      }
    });
    panel.webview.onDidReceiveMessage((message) => void this.onMessage(message));
    panel.webview.html = this.buildHtml();
  }

  private async onMessage(message: { type?: string; name?: string }): Promise<void> {
    if (message?.type === 'insert' && typeof message.name === 'string') {
      if (EMOJI_NAME_PATTERN.test(message.name)) {
        await this.insertEmoji(message.name);
      }
      return;
    }
    if (message?.type === 'clearRecent') {
      await this.clearRecent();
      return;
    }
    if (message?.type === 'retry') {
      if (await ensureLoggedIn(this.auth)) {
        await this.load();
      }
    }
  }

  private async load(): Promise<void> {
    if (this.loading) {
      return;
    }
    this.loading = true;
    this.catalog = undefined;
    this.catalogSite = '';
    if (this.panel) {
      this.panel.webview.html = this.buildHtml();
    }
    try {
      const catalog = await this.api.getEmojiCatalog();
      if (!this.panel) {
        return;
      }
      this.catalog = catalog;
      this.catalogSite = getSiteUrl();
      this.panel.webview.html = this.buildHtml(catalog);
    } catch (error) {
      const message = describeApiError(error);
      this.log(`表情面板加载失败：${error instanceof Error ? error.message : String(error)}`);
      if (this.panel) {
        this.panel.webview.html = this.buildHtml(undefined, message);
      }
    } finally {
      this.loading = false;
    }
  }

  private targetEditor(): vscode.TextEditor | undefined {
    const uri = this.targetUri;
    if (!uri) {
      return undefined;
    }
    const active = vscode.window.activeTextEditor;
    if (active?.document.uri.toString() === uri) {
      return active;
    }
    return vscode.window.visibleTextEditors.find((editor) => editor.document.uri.toString() === uri);
  }

  private async insertEmoji(name: string): Promise<void> {
    const editor = this.targetEditor();
    if (!editor) {
      await vscode.window.showWarningMessage('目标帖子已不在可见编辑器中，请重新打开帖子后再插入表情');
      return;
    }
    if (!(await isPostFile(editor.document))) {
      await vscode.window.showWarningMessage('表情面板只用于 .shuiyuan 帖子文件');
      return;
    }

    const selection = editor.selection;
    const text = `:${name}: `;
    const inserted = await editor.edit(
      (builder) => builder.replace(selection, text),
      { undoStopBefore: false, undoStopAfter: false },
    );
    if (!inserted) {
      await vscode.window.showErrorMessage('插入表情失败，请重试');
      return;
    }

    const end = selection.start.translate(0, text.length);
    editor.selection = new vscode.Selection(end, end);
    editor.revealRange(new vscode.Range(end, end), vscode.TextEditorRevealType.InCenterIfOutsideViewport);
    await vscode.window.showTextDocument(editor.document, {
      viewColumn: editor.viewColumn,
      preserveFocus: false,
      preview: false,
    });
    await this.rememberEmoji(name);
  }

  private recent(): string[] {
    const value = this.context.globalState.get<unknown>(RECENT_KEY, []);
    if (!Array.isArray(value)) {
      return [];
    }
    const names: string[] = [];
    for (const item of value) {
      if (typeof item === 'string' && item && !names.includes(item)) {
        names.push(item);
      }
    }
    return names.slice(0, MAX_RECENT);
  }

  private defaultsHidden(): boolean {
    return this.context.globalState.get<boolean>(HIDE_DEFAULTS_KEY, false) === true;
  }

  private async rememberEmoji(name: string): Promise<void> {
    const next = [name, ...this.recent().filter((item) => item !== name)].slice(0, MAX_RECENT);
    await this.context.globalState.update(RECENT_KEY, next);
    await this.context.globalState.update(HIDE_DEFAULTS_KEY, false);
    this.postRecent(next, false);
  }

  private async clearRecent(): Promise<void> {
    await this.context.globalState.update(RECENT_KEY, []);
    await this.context.globalState.update(HIDE_DEFAULTS_KEY, true);
    this.postRecent([], true);
  }

  private postRecent(recent: string[], hideDefaults: boolean): void {
    void this.panel?.webview.postMessage({ type: 'recent', recent, hideDefaults });
  }

  private buildPayload(catalog: EmojiCatalog): PanelPayload {
    const base = `${getSiteUrl()}/`;
    const resolve = (url: string): string | undefined => {
      try {
        return new URL(url, base).toString();
      } catch {
        return undefined;
      }
    };

    const groups: PanelGroup[] = [];
    const available = new Set<string>();
    for (const group of catalog.groups) {
      const emojis: PanelEmoji[] = [];
      const seen = new Set<string>();
      for (const emoji of group.emojis) {
        if (seen.has(emoji.name)) {
          continue;
        }
        const url = resolve(emoji.url);
        if (!url) {
          continue;
        }
        seen.add(emoji.name);
        emojis.push({ name: emoji.name, url });
      }
      if (emojis.length === 0) {
        continue;
      }
      groups.push({ id: group.id, label: groupLabel(group.id), emojis });
      for (const emoji of emojis) {
        available.add(emoji.name);
      }
    }

    const aliases: Record<string, string[]> = {};
    for (const [name, list] of Object.entries(catalog.aliases)) {
      if (available.has(name) && Array.isArray(list) && list.length > 0) {
        aliases[name] = list.filter((item): item is string => typeof item === 'string' && item.length > 0);
      }
    }

    const defaults: string[] = [];
    for (const emoji of catalog.favorites) {
      if (available.has(emoji.name) && !defaults.includes(emoji.name)) {
        defaults.push(emoji.name);
      }
    }

    return {
      groups,
      aliases,
      recent: this.recent().filter((name) => available.has(name)),
      defaults,
      hideDefaults: this.defaultsHidden(),
    };
  }

  private buildHtml(catalog?: EmojiCatalog, error?: string): string {
    const webview = this.panel!.webview;
    const mediaRoot = vscode.Uri.joinPath(this.context.extensionUri, 'media');
    const styleUri = webview.asWebviewUri(vscode.Uri.joinPath(mediaRoot, 'emojiPanel.css'));
    const scriptUri = webview.asWebviewUri(vscode.Uri.joinPath(mediaRoot, 'emojiPanel.js'));
    const state = {
      data: catalog ? this.buildPayload(catalog) : undefined,
      error: error ?? '',
      loading: !catalog && !error,
    };
    const stateJson = JSON.stringify(state).replace(/</g, '\\u003c');
    const csp = [
      "default-src 'none'",
      `img-src https: data: ${webview.cspSource}`,
      `style-src 'unsafe-inline' ${webview.cspSource}`,
      `script-src 'nonce-${this.nonce}' ${webview.cspSource}`,
    ].join('; ');

    return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link rel="stylesheet" href="${styleUri}">
<title>水源表情</title>
</head>
<body>
<div class="app">
<nav id="tabs" class="tabs" aria-label="表情分类"></nav>
<main class="main">
<div class="search-box">
<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><circle cx="7" cy="7" r="4.5" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M10.4 10.4L14 14" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>
<input id="search" type="search" autocomplete="off" spellcheck="false" placeholder="按表情符号名称和别名搜索…" aria-label="搜索表情">
<button id="search-clear" class="search-clear" type="button" title="清除搜索" aria-label="清除搜索" hidden>×</button>
</div>
<div class="list-head">
<div class="list-title">
<h1 id="title">表情</h1>
<span id="subtitle" class="subtitle"></span>
</div>
<button id="clear" class="icon-button" type="button" title="清空常用表情" aria-label="清空常用表情" hidden>
<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M3 4.5h10M6 4.5V3h4v1.5M4.5 4.5l.6 8h5.8l.6-8M6.7 7v3.2M9.3 7v3.2" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/></svg>
</button>
</div>
<div id="grid" class="grid" role="list"></div>
<div id="status" class="status" role="status">正在加载表情…</div>
</main>
</div>
<script nonce="${this.nonce}">window.__SHUIYUAN_EMOJI_PANEL__ = ${stateJson};</script>
<script nonce="${this.nonce}" src="${scriptUri}"></script>
</body>
</html>`;
  }

  dispose(): void {
    this.panel?.dispose();
    this.panel = undefined;
  }
}

function groupLabel(id: string): string {
  const known = GROUP_LABELS[id.toLowerCase()];
  if (known) {
    return known;
  }
  const fallback = id.replace(/&/g, '与').replace(/[_-]+/g, ' ').trim();
  return fallback || '其他';
}
