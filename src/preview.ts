import * as vscode from 'vscode';
import * as crypto from 'node:crypto';
import * as path from 'node:path';
import { DiscourseApi, HashtagOption } from './api';
import { AuthService } from './auth';
import { getSiteUrl } from './config';
import { parseFrontmatter } from './frontmatter';
import { FILE_FOLDER, IMAGE_FOLDER, ImageSource, ImageUploadCache, classifyRenderedSource, isAttachmentPath } from './localImages';
import { openExternalLink } from './openLink';
import { RemoteImageCache } from './remoteImages';
import { renderGraphvizBlocks } from './graphviz';
import { collectImageSources, renderPostMarkdown } from './markdown';
import { isPostFile, resolveDocument } from './postFile';

export class PreviewManager implements vscode.Disposable {
  private panel?: vscode.WebviewPanel;
  private nonce = '';
  private ready = false;
  private currentUri?: string;
  private currentDocument?: vscode.TextDocument;
  private refreshTimer?: ReturnType<typeof setTimeout>;
  private emojiMap = new Map<string, string>();
  private emojiSite?: string;
  private emojiRetryAt = 0;
  private hashtagSite?: string;
  private hashtagRetryAt = 0;
  private renderVersion = 0;
  private roots: vscode.Uri[] = [];
  private rootsKey = '';
  private builtSite?: string;
  private remoteImages?: RemoteImageCache;
  private imageRetryAt = new Map<string, number>();
  private lastEmptyClick?: { at: number; position: vscode.Position };

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly api: DiscourseApi,
    private readonly auth: AuthService,
    private readonly log: (message: string) => void,
  ) {}

  private get imageCache(): RemoteImageCache {
    this.remoteImages ??= new RemoteImageCache(this.context);
    return this.remoteImages;
  }

  resetEmojiCache(): void {
    this.emojiMap = new Map();
    this.emojiSite = undefined;
    this.emojiRetryAt = 0;
    this.hashtagSite = undefined;
    this.hashtagRetryAt = 0;
  }

  async onAuthChanged(): Promise<void> {
    this.resetEmojiCache();
    const document = this.currentDocument;
    if (!this.panel || !document) {
      return;
    }
    await this.refresh(document, this.builtSite !== getSiteUrl());
  }

  async show(arg?: unknown): Promise<void> {
    const document = await resolveDocument(arg);
    if (!document) {
      await vscode.window.showWarningMessage('请先打开一个水源帖子文件');
      return;
    }
    if (!(await isPostFile(document))) {
      await vscode.window.showWarningMessage('当前文件不是水源帖子');
      return;
    }
    this.ensurePanel();
    this.panel?.reveal(undefined, true);
    await this.refresh(document, true);
  }

  async onActiveEditorChanged(editor: vscode.TextEditor | undefined): Promise<void> {
    if (!this.panel || !editor) {
      return;
    }
    let post = false;
    try {
      post = await isPostFile(editor.document);
    } catch {
      post = false;
    }
    if (!post || editor.document.uri.toString() === this.currentUri) {
      return;
    }
    await this.refresh(editor.document, true);
  }

  onDocumentChanged(document: vscode.TextDocument): void {
    if (!this.panel || document.uri.toString() !== this.currentUri) {
      return;
    }
    if (this.refreshTimer) {
      clearTimeout(this.refreshTimer);
    }
    this.refreshTimer = setTimeout(() => {
      this.refreshTimer = undefined;
      void this.refresh(document, false);
    }, 400);
  }

  onDocumentSaved(document: vscode.TextDocument): void {
    if (!this.panel || document.uri.toString() !== this.currentUri) {
      return;
    }
    if (this.refreshTimer) {
      clearTimeout(this.refreshTimer);
      this.refreshTimer = undefined;
    }
    void this.refresh(document, false);
  }

  onDocumentClosed(document: vscode.TextDocument): void {
    if (document.uri.toString() !== this.currentUri) {
      return;
    }
    this.panel?.dispose();
  }

  onEditorSelectionChanged(event: vscode.TextEditorSelectionChangeEvent): void {
    if (!this.panel || !this.currentUri) {
      return;
    }
    if (event.kind !== vscode.TextEditorSelectionChangeKind.Mouse) {
      return;
    }
    if (event.textEditor.document.uri.toString() !== this.currentUri) {
      return;
    }
    const selection = event.selections[0];
    if (!selection) {
      return;
    }
    if (selection.isEmpty) {
      this.lastEmptyClick = { at: Date.now(), position: selection.active };
      return;
    }
    const click = this.lastEmptyClick;
    this.lastEmptyClick = undefined;
    if (!click || Date.now() - click.at > 600 || !selection.contains(click.position)) {
      return;
    }
    void this.panel.webview.postMessage({ type: 'scrollToLine', line: selection.start.line });
  }

  private async revealSourceLine(line: number): Promise<void> {
    const document = this.currentDocument;
    if (!document) {
      return;
    }
    const clamped = Math.max(0, Math.min(Math.floor(line), Math.max(0, document.lineCount - 1)));
    const visible = vscode.window.visibleTextEditors.find(
      (editor) => editor.document.uri.toString() === document.uri.toString(),
    );
    const editor = await vscode.window.showTextDocument(document, {
      viewColumn: visible?.viewColumn ?? vscode.ViewColumn.One,
      preserveFocus: false,
      preview: false,
    });
    const position = new vscode.Position(clamped, 0);
    editor.selection = new vscode.Selection(position, position);
    editor.revealRange(new vscode.Range(position, position), vscode.TextEditorRevealType.InCenterIfOutsideViewport);
  }

  private ensurePanel(): void {
    if (this.panel) {
      return;
    }
    this.nonce = crypto.randomBytes(16).toString('hex');
    this.ready = false;
    this.roots = this.defaultRoots();
    this.rootsKey = rootsKey(this.roots);
    const panel = vscode.window.createWebviewPanel(
      'shuiyuan.preview',
      '水源预览',
      { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true },
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: this.roots,
      },
    );
    this.panel = panel;
    panel.onDidDispose(() => {
      if (this.panel === panel) {
        this.clearPanel();
      }
    });
    panel.webview.onDidReceiveMessage(async (message: { type?: string; href?: string; line?: number }) => {
      if (message?.type === 'open' && typeof message.href === 'string') {
        try {
          const uri = vscode.Uri.parse(message.href);
          const docDir = this.currentDocument ? path.dirname(this.currentDocument.uri.fsPath) : undefined;
          if (uri.scheme === 'file' && docDir && isAttachmentPath(uri.fsPath, docDir)) {
            await vscode.env.openExternal(uri);
          } else {
            await openExternalLink(message.href);
          }
        } catch (error) {
          this.log(`打开链接失败：${error instanceof Error ? error.message : String(error)}`);
        }
      } else if (message?.type === 'reveal' && typeof message.line === 'number') {
        await this.revealSourceLine(message.line);
      }
    });
    panel.webview.html = this.buildHtml('<p class="preview-placeholder">正在加载预览…</p>');
  }

  private clearPanel(): void {
    if (this.refreshTimer) {
      clearTimeout(this.refreshTimer);
      this.refreshTimer = undefined;
    }
    this.renderVersion += 1;
    this.panel = undefined;
    this.currentUri = undefined;
    this.currentDocument = undefined;
    this.ready = false;
  }

  private async refresh(document: vscode.TextDocument, full: boolean): Promise<void> {
    try {
      await this.doRefresh(document, full);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.log(`预览失败：${message}`);
      if (this.panel) {
        this.panel.webview.html = this.buildHtml(`<div class="preview-error">${escapeHtml(message)}</div>`);
        this.ready = true;
      } else {
        await vscode.window.showErrorMessage(`预览失败：${message}`);
      }
    }
  }

  private async doRefresh(document: vscode.TextDocument, full: boolean): Promise<void> {
    if (!this.panel) {
      return;
    }
    const version = ++this.renderVersion;
    this.currentUri = document.uri.toString();
    this.currentDocument = document;
    this.panel.title = `水源预览：${path.basename(document.fileName)}`;
    const rootsChanged = this.updateImageRoots(document);

    const siteUrl = getSiteUrl();
    let bodyText = '';
    let bodyLineOffset = 0;
    let errorText: string | undefined;
    try {
      const parsed = parseFrontmatter(document.getText());
      bodyText = parsed.body;
      bodyLineOffset = document.positionAt(parsed.endOffset).line;
    } catch (error) {
      errorText = error instanceof Error ? error.message : String(error);
    }

    if (this.auth.isLoggedIn && this.emojiSite !== siteUrl && Date.now() >= this.emojiRetryAt) {
      try {
        this.emojiMap = await this.api.getEmojis();
        this.emojiSite = siteUrl;
      } catch (error) {
        this.log(`emoji 加载失败：${error instanceof Error ? error.message : String(error)}`);
        this.emojiMap = new Map();
        this.emojiRetryAt = Date.now() + 60_000;
      }
      if (version !== this.renderVersion || !this.panel) {
        return;
      }
    }

    let html: string;
    if (errorText) {
      html = `<div class="preview-error">${escapeHtml(errorText)}</div>`;
    } else {
      const hashtags = await this.buildHashtagLookupFor(bodyText, siteUrl);
      if (version !== this.renderVersion || !this.panel) {
        return;
      }
      const resolveImage = await this.buildImageResolver(document, bodyText, siteUrl);
      const docDir = path.dirname(document.uri.fsPath);
      const resolveLink = (href: string): string | undefined => {
        const source = classifyRenderedSource(href, docDir);
        if (source.kind !== 'local') {
          return undefined;
        }
        const relative = path.relative(docDir, source.filePath);
        if (relative.startsWith('..') || path.isAbsolute(relative)) {
          return undefined;
        }
        const first = relative.split(path.sep)[0].toLowerCase();
        if (first !== IMAGE_FOLDER && first !== FILE_FOLDER) {
          return undefined;
        }
        return vscode.Uri.file(source.filePath).toString();
      };
      html = renderPostMarkdown(bodyText, {
        emojiMap: this.emojiMap,
        siteUrl,
        resolveImage,
        resolveLink,
        hashtags,
        lineOffset: bodyLineOffset,
      });
      html = await renderGraphvizBlocks(html, this.context.extensionUri.fsPath);
    }

    if (version !== this.renderVersion || !this.panel) {
      return;
    }
    if (!this.ready || full || rootsChanged) {
      this.panel.webview.html = this.buildHtml(html);
      this.ready = true;
    } else {
      void this.panel.webview.postMessage({ type: 'render', html });
    }
  }

  private async buildHashtagLookupFor(
    bodyText: string,
    siteUrl: string,
  ): Promise<Map<string, HashtagOption> | undefined> {
    if (!this.auth.isLoggedIn) {
      return undefined;
    }
    if (this.hashtagSite === siteUrl && Date.now() < this.hashtagRetryAt) {
      return undefined;
    }
    const names = collectHashtagNames(bodyText);
    if (names.length === 0) {
      return undefined;
    }
    try {
      const resolved = await this.api.resolveHashtags(names);
      this.hashtagSite = siteUrl;
      this.hashtagRetryAt = 0;
      return resolved.size > 0 ? resolved : undefined;
    } catch (error) {
      this.hashtagSite = siteUrl;
      this.hashtagRetryAt = Date.now() + 60_000;
      this.log(`话题标签加载失败：${error instanceof Error ? error.message : String(error)}`);
      return undefined;
    }
  }

  private defaultRoots(): vscode.Uri[] {
    return [
      vscode.Uri.joinPath(this.context.extensionUri, 'media'),
      this.imageCache.root(),
      ...(vscode.workspace.workspaceFolders?.map((folder) => folder.uri) ?? []),
    ];
  }

  private updateImageRoots(document: vscode.TextDocument): boolean {
    if (!this.panel) {
      return false;
    }
    const roots = this.defaultRoots();
    const docDir = vscode.Uri.file(path.dirname(document.uri.fsPath));
    if (!roots.some((root) => isUnderPath(docDir.fsPath, root.fsPath))) {
      roots.push(docDir);
    }
    const key = rootsKey(roots);
    if (key === this.rootsKey) {
      return false;
    }
    this.roots = roots;
    this.rootsKey = key;
    this.panel.webview.options = { ...this.panel.webview.options, localResourceRoots: roots };
    return true;
  }

  private async buildImageResolver(
    document: vscode.TextDocument,
    body: string,
    siteUrl: string,
  ): Promise<((src: string) => string | undefined) | undefined> {
    if (!this.panel) {
      return undefined;
    }
    const webview = this.panel.webview;
    const docDir = path.dirname(document.uri.fsPath);
    const localUploads = new Map<string, string>();
    for (const record of new ImageUploadCache(this.context.workspaceState, siteUrl).records()) {
      if (
        record.siteUrl === siteUrl &&
        typeof record.shortUrl === 'string' &&
        typeof record.file === 'string' &&
        record.shortUrl.startsWith('upload://')
      ) {
        localUploads.set(record.shortUrl, record.file);
      }
    }
    const mapped = new Map<string, string>();
    for (const src of new Set(collectImageSources(body))) {
      const source = classifyRenderedSource(src, docDir);
      const localPath =
        source.kind === 'local'
          ? source.filePath
          : source.kind === 'upload'
            ? localUploads.get(source.shortUrl)
            : undefined;
      if (localPath && this.roots.some((root) => isUnderPath(localPath, root.fsPath))) {
        const uri = vscode.Uri.file(localPath);
        if (await fileExists(uri)) {
          mapped.set(src, webview.asWebviewUri(uri).toString());
          continue;
        }
      }
      // 本地副本缺失（发布后已清理）或直接引用站点 uploads 链接时，经扩展宿主带凭据下载
      const remote = siteUploadUrl(src, source, siteUrl);
      if (!remote || (this.imageRetryAt.get(remote) ?? 0) > Date.now()) {
        continue;
      }
      try {
        const file = await this.imageCache.resolve(this.api, remote);
        mapped.set(src, webview.asWebviewUri(file).toString());
      } catch (error) {
        this.imageRetryAt.set(remote, Date.now() + 60_000);
        this.log(`预览图片下载失败：${remote}（${error instanceof Error ? error.message : String(error)}）`);
      }
    }
    if (mapped.size === 0) {
      return undefined;
    }
    return (src: string) => mapped.get(src);
  }

  private buildHtml(contentHtml: string): string {
    const webview = this.panel!.webview;
    const styleUri = webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, 'media', 'preview.css'));
    const scriptUri = webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, 'media', 'preview.js'));
    const mathjaxScriptUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.context.extensionUri, 'media', 'mathjax', 'tex-mml-chtml.js'),
    );
    const mathjaxFontsUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.context.extensionUri, 'media', 'mathjax', 'fonts'),
    );
    const mathjaxWoffUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.context.extensionUri, 'media', 'mathjax', 'fonts', 'mathjax-newcm-font', 'chtml', 'woff2'),
    );
    const siteUrl = getSiteUrl();
    this.builtSite = siteUrl;
    let origin = 'https://shuiyuan.sjtu.edu.cn';
    try {
      origin = new URL(siteUrl).origin;
    } catch {
      // 站配置异常时回退默认站点，仅影响 base/CSP
    }
    const csp = [
      "default-src 'none'",
      `img-src https: data: blob: ${webview.cspSource}`,
      'media-src https: data:',
      `style-src 'unsafe-inline' ${webview.cspSource}`,
      `script-src 'nonce-${this.nonce}' ${webview.cspSource}`,
      `font-src https: data: ${webview.cspSource}`,
      `base-uri ${origin}`,
    ].join('; ');
    const mathjaxConfig = JSON.stringify({
      startup: { typeset: false },
      options: {
        enableMenu: false,
        menuOptions: { settings: { enrich: false } },
      },
      loader: { paths: { fonts: mathjaxFontsUri.toString() } },
      chtml: { fontURL: mathjaxWoffUri.toString() },
      tex: {
        inlineMath: [['\\(', '\\)']],
        displayMath: [['\\[', '\\]']],
      },
    });

    return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<base href="${escapeAttribute(`${siteUrl}/`)}">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link rel="stylesheet" href="${styleUri}">
<title>水源预览</title>
</head>
<body>
<main id="content" class="cooked">${contentHtml}</main>
<script nonce="${this.nonce}">window.MathJax = ${mathjaxConfig};</script>
<script nonce="${this.nonce}" src="${mathjaxScriptUri}"></script>
<script nonce="${this.nonce}" src="${scriptUri}"></script>
</body>
</html>`;
  }

  dispose(): void {
    this.panel?.dispose();
    this.clearPanel();
  }
}

const HASHTAG_SCAN_RE =
  /(?<![\p{L}\p{N}_#/&\\=])#([\p{L}\p{N}_-]+(?::[\p{L}\p{N}_-]+)*(?:::(?:category|tag|channel))?)/giu;

function collectHashtagNames(markdown: string): string[] {
  const stripped = markdown
    .replace(/(^|\n)[ \t]*(```|~~~)[\s\S]*?(?:\n[ \t]*\2[^\n]*|$)/g, '$1')
    .replace(/`[^`\n]*`/g, '');
  const names = new Set<string>();
  for (const match of stripped.matchAll(HASHTAG_SCAN_RE)) {
    names.add(match[1].toLowerCase());
  }
  return [...names];
}

function siteUploadUrl(src: string, source: ImageSource, siteUrl: string): string | undefined {
  if (source.kind === 'upload') {
    const short = source.shortUrl.replace(/^upload:\/\//, '');
    if (!short) {
      return undefined;
    }
    try {
      return new URL(`${siteUrl}/uploads/short-url/${short}`).toString();
    } catch {
      return undefined;
    }
  }
  const value = src.trim();
  if (!/^https?:\/\//i.test(value) && !value.startsWith('//')) {
    return undefined;
  }
  let url: URL;
  try {
    url = new URL(value.startsWith('//') ? `https:${value}` : value);
    if (url.origin !== new URL(siteUrl).origin) {
      return undefined;
    }
  } catch {
    return undefined;
  }
  if (!url.pathname.startsWith('/uploads/') && !url.pathname.startsWith('/secure-uploads/')) {
    return undefined;
  }
  return url.toString();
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

function rootsKey(roots: vscode.Uri[]): string {
  return roots.map((root) => root.toString()).join('|');
}

function isUnderPath(target: string, root: string): boolean {
  const caseInsensitive = process.platform === 'win32';
  const from = caseInsensitive ? root.toLowerCase() : root;
  const to = caseInsensitive ? target.toLowerCase() : target;
  const relative = path.relative(from, to);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

async function fileExists(uri: vscode.Uri): Promise<boolean> {
  try {
    await vscode.workspace.fs.stat(uri);
    return true;
  } catch {
    return false;
  }
}
