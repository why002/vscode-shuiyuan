import * as crypto from 'node:crypto';
import * as vscode from 'vscode';
import { DiscourseApi, TopicPage, TopicPost } from './api';
import { AuthService, ensureLoggedIn } from './auth';
import { getSiteUrl } from './config';
import { showApiError } from './errors';
import { parseFrontmatter } from './frontmatter';
import { isPostFile } from './postFile';
import { openExternalLink } from './openLink';
import { RemoteImageCache } from './remoteImages';
import { createTempReplyFile } from './tempDrafts';
import { parseTopicIdInput } from './topicLink';

export class TopicReader implements vscode.Disposable {
  private panel?: vscode.WebviewPanel;
  private nonce = '';
  private topicId?: number;
  private title = '';
  private page = 0;
  private pageSize = 20;
  private postsCount = 0;
  private loading = false;
  private imageCache?: RemoteImageCache;
  private imageQueue: string[] = [];
  private imageQueued = new Set<string>();
  private imageActive = false;
  private renderedPages = new Map<number, string>();
  private hasMoreShown = true;
  private refreshingPages = new Set<number>();

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly auth: AuthService,
    private readonly api: DiscourseApi,
    private readonly log: (message: string) => void,
  ) {}

  private get cache(): RemoteImageCache {
    this.imageCache ??= new RemoteImageCache(this.context);
    return this.imageCache;
  }

  async show(): Promise<void> {
    if (!(await ensureLoggedIn(this.auth))) {
      return;
    }

    const input = await vscode.window.showInputBox({
      title: '浏览水源主题',
      prompt: '粘贴要浏览的主题链接或 ID，在 VS Code 中阅读并回复',
      placeHolder: 'https://shuiyuan.sjtu.edu.cn/t/12345 或 12345',
      value: await prefillTopicLink(),
    });
    if (!input?.trim()) {
      return;
    }

    try {
      const topicId = await parseTopicIdInput(this.api, input.trim());
      if (!topicId) {
        await vscode.window.showErrorMessage('无法识别主题 ID');
        return;
      }
      await this.open(topicId);
    } catch (error) {
      await showApiError(error, this.auth, this.log);
    }
  }

  private async open(topicId: number): Promise<void> {
    this.ensurePanel();
    this.panel?.reveal(undefined, false);
    if (this.panel) {
      this.panel.title = '水源主题';
      this.panel.webview.html = this.buildHtml('', '<p class="reader-status">正在加载主题…</p>', '');
    }
    this.topicId = topicId;
    this.title = '';
    this.page = 0;
    this.pageSize = 20;
    this.postsCount = 0;
    this.renderedPages.clear();
    this.hasMoreShown = true;
    await this.load(topicId, 1);
  }

  private ensurePanel(): void {
    if (this.panel) {
      return;
    }
    this.nonce = crypto.randomBytes(16).toString('hex');
    const imageDir = this.cache.root();
    void vscode.workspace.fs.createDirectory(imageDir).then(undefined, () => undefined);
    const panel = vscode.window.createWebviewPanel(
      'shuiyuan.topicReader',
      '水源主题',
      { viewColumn: vscode.ViewColumn.Beside, preserveFocus: false },
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [vscode.Uri.joinPath(this.context.extensionUri, 'media'), imageDir],
      },
    );
    this.panel = panel;
    panel.onDidDispose(() => {
      if (this.panel === panel) {
        this.panel = undefined;
        this.topicId = undefined;
      }
    });
    panel.webview.onDidReceiveMessage((message) => void this.onMessage(message));
    panel.webview.html = this.buildHtml(
      '',
      '<p class="reader-status">正在加载主题…</p>',
      '',
    );
  }

  private async onMessage(message: {
    type?: string;
    href?: string;
    message?: string;
    src?: string;
    floor?: number;
    postNumber?: number;
    pages?: number[];
  }): Promise<void> {
    if (message?.type === 'refreshPages' && this.topicId && Array.isArray(message.pages)) {
      await this.refreshVisiblePages(this.topicId, message.pages);
      return;
    }
    if (message?.type === 'jumpFloor' && this.topicId && typeof message.floor === 'number') {
      await this.jumpToFloor(this.topicId, message.floor);
      return;
    }
    if (message?.type === 'jumpLast' && this.topicId) {
      await this.jumpToLast(this.topicId);
      return;
    }
    if (message?.type === 'imageError') {
      if (typeof message.src === 'string' && message.src) {
        this.log(`帖子图片加载失败：${message.src}`);
      }
      return;
    }
    if (message?.type === 'fetchImage' && typeof message.src === 'string') {
      this.queueImage(message.src);
      return;
    }
    if (message?.type === 'replyPost' && this.topicId && typeof message.postNumber === 'number') {
      const floor = Math.floor(message.postNumber);
      if (floor > 0) {
        try {
          await createTempReplyFile(this.context, this.topicId, this.title, floor, this.replyColumn());
          this.log(`已从主题浏览页创建临时楼层回复草稿 topic=${this.topicId} floor=${floor}`);
          await vscode.window.showInformationMessage(
            `临时回复草稿已创建：回复「${this.title}」#${floor} 楼。写好后按 Ctrl+Alt+P 发布，成功后草稿会自动删除。`,
          );
        } catch (error) {
          const text = error instanceof Error ? error.message : String(error);
          await vscode.window.showErrorMessage(`创建临时回复草稿失败：${text}`);
        }
      }
      return;
    }
    if (message?.type === 'reply' && this.topicId) {
      try {
        await createTempReplyFile(this.context, this.topicId, this.title, undefined, this.replyColumn());
        this.log(`已从主题浏览页创建临时回复草稿 topic=${this.topicId}`);
        await vscode.window.showInformationMessage(
          `临时回复草稿已创建：回复「${this.title}」。写好后按 Ctrl+Alt+P 发布，成功后草稿会自动删除。`,
        );
      } catch (error) {
        const text = error instanceof Error ? error.message : String(error);
        await vscode.window.showErrorMessage(`创建临时回复草稿失败：${text}`);
      }
      return;
    }
    if (message?.type === 'loadMore' && this.topicId) {
      await this.load(this.topicId, this.page + 1);
      return;
    }
    if (message?.type === 'loadPrevious' && this.topicId) {
      await this.loadPreviousPage(this.topicId);
      return;
    }
    if (message?.type === 'open' && typeof message.href === 'string') {
      try {
        await openExternalLink(message.href);
      } catch (error) {
        this.log(`打开链接失败：${error instanceof Error ? error.message : String(error)}`);
      }
      return;
    }
    if (message?.type === 'openTopic' && this.topicId) {
      await vscode.env.openExternal(vscode.Uri.parse(topicUrl(this.topicId)));
    }
  }

  private async load(topicId: number, page: number): Promise<void> {
    if (this.loading) {
      return;
    }
    this.loading = true;
    const append = page > 1;
    try {
      const data = await this.api.getTopicPage(topicId, page);
      if (!this.panel) {
        return;
      }
      this.topicId = topicId;
      this.title = data.title || this.title;
      this.postsCount = data.postsCount;
      if (page === 1 && data.posts.length > 0 && data.posts.length < data.postsCount) {
        this.pageSize = data.posts.length;
      }
      this.page = page;
      const hasMore = data.posts.length > 0 && page < this.lastPageFor(data.postsCount);
      this.hasMoreShown = hasMore;
      const postsHtml = data.posts.map((post) => renderPost(post, page)).join('');
      this.renderedPages.set(page, postsHtml);
      const imageSources = Array.from(postsHtml.matchAll(/<img\b[^>]*?\bsrc="([^"]+)"/gi)).map((match) => match[1]);
      if (imageSources.length > 0 && !append) {
        this.log(`楼层图片 ${imageSources.length} 个，示例：${imageSources.slice(0, 3).join(' | ')}`);
      }
      this.panel.title = `水源主题：${this.title}`;

      if (append) {
        if (data.posts.length === 0) {
          this.hasMoreShown = false;
          void this.panel.webview.postMessage({ type: 'footer', hasMore: false });
          return;
        }
        void this.panel.webview.postMessage({ type: 'append', html: postsHtml, hasMore });
        return;
      }

      const category = await this.categoryLabel(data.categoryId);
      this.panel.webview.html = this.buildHtml(renderHeader(data, category), postsHtml, renderFooter(hasMore));
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error);
      this.log(`主题浏览失败：${text}`);
      if (append) {
        void this.panel?.webview.postMessage({ type: 'error', message: text });
      } else {
        await showApiError(error, this.auth, this.log);
        if (this.panel) {
          this.panel.webview.html = this.buildHtml(
            '',
            `<div class="preview-error">${escapeHtml(text)}</div>`,
            '',
          );
        }
      }
    } finally {
      this.loading = false;
    }
  }

  private replyColumn(): vscode.ViewColumn {
    return this.panel?.viewColumn === vscode.ViewColumn.One ? vscode.ViewColumn.Two : vscode.ViewColumn.One;
  }

  private firstRenderedPage(): number {
    let first = Number.POSITIVE_INFINITY;
    for (const page of this.renderedPages.keys()) {
      first = Math.min(first, page);
    }
    return Number.isFinite(first) ? first : 0;
  }

  private async loadPreviousPage(topicId: number): Promise<void> {
    const first = this.firstRenderedPage();
    if (this.loading || !this.panel || first <= 1) {
      return;
    }
    this.loading = true;
    try {
      const data = await this.api.getTopicPage(topicId, first - 1);
      if (!this.panel || this.topicId !== topicId) {
        return;
      }
      if (data.posts.length === 0) {
        return;
      }
      this.postsCount = data.postsCount;
      const postsHtml = data.posts.map((post) => renderPost(post, first - 1)).join('');
      this.renderedPages.set(first - 1, postsHtml);
      void this.panel.webview.postMessage({ type: 'prepend', html: postsHtml });
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error);
      this.log(`加载上一页失败：${text}`);
      void this.panel?.webview.postMessage({ type: 'error', message: text });
    } finally {
      this.loading = false;
    }
  }

  private lastPageFor(postsCount = this.postsCount): number {
    return Math.max(1, Math.ceil(postsCount / Math.max(1, this.pageSize)));
  }

  private async jumpToFloor(topicId: number, floor: number): Promise<void> {
    const target = Math.floor(floor);
    if (!Number.isFinite(target) || target < 1) {
      return;
    }
    const page = Math.max(1, Math.min(this.lastPageFor(), Math.ceil(target / Math.max(1, this.pageSize))));
    await this.loadSlide(topicId, page, target);
  }

  private async jumpToLast(topicId: number): Promise<void> {
    await this.loadSlide(topicId, this.lastPageFor(), 'bottom');
  }

  private async refreshVisiblePages(topicId: number, pages: number[]): Promise<void> {
    if (!this.panel || !this.panel.visible || this.loading) {
      return;
    }
    const targets = pages
      .map((page) => Math.floor(Number(page)))
      .filter((page) => Number.isFinite(page) && this.renderedPages.has(page))
      .slice(0, 3);
    for (const page of targets) {
      await this.refreshPage(topicId, page);
    }
  }

  private async refreshPage(topicId: number, page: number): Promise<void> {
    if (this.refreshingPages.has(page) || !this.renderedPages.has(page)) {
      return;
    }
    this.refreshingPages.add(page);
    try {
      const data = await this.api.getTopicPage(topicId, page);
      if (!this.panel || this.topicId !== topicId || this.page < 1) {
        return;
      }
      if (data.posts.length === 0) {
        return;
      }
      const lastPage = this.lastPageFor(data.postsCount);
      const hasMore = this.page < lastPage;
      const wasAtEnd = !this.hasMoreShown;
      this.postsCount = data.postsCount;
      const postsHtml = data.posts.map((post) => renderPost(post, page)).join('');
      if (this.renderedPages.get(page) !== postsHtml) {
        this.renderedPages.set(page, postsHtml);
        void this.panel.webview.postMessage({ type: 'updatePage', page, html: postsHtml, hasMore });
      } else if (page === this.page && hasMore !== this.hasMoreShown) {
        void this.panel.webview.postMessage({ type: 'footer', hasMore });
      }
      if (page === this.page) {
        this.hasMoreShown = hasMore;
        if (wasAtEnd && hasMore && !this.loading) {
          const limit = Math.min(lastPage, page + 2);
          for (let next = page + 1; next <= limit; next += 1) {
            await this.load(topicId, next);
          }
        }
      }
    } catch (error) {
      this.log(`自动刷新失败：${error instanceof Error ? error.message : String(error)}`);
    } finally {
      this.refreshingPages.delete(page);
    }
  }

  async onReplyPublished(topicId: number, postNumber?: number): Promise<void> {
    if (!this.panel || this.topicId !== topicId) {
      return;
    }
    if (postNumber && postNumber > 0) {
      const page = Math.max(1, Math.ceil(postNumber / Math.max(1, this.pageSize)));
      await this.loadSlide(topicId, page, postNumber);
      return;
    }
    await this.loadSlide(topicId, Math.max(1, this.page), undefined);
  }

  private async loadSlide(topicId: number, page: number, scroll: 'bottom' | number | undefined): Promise<void> {
    if (this.loading || !this.panel) {
      return;
    }
    this.loading = true;
    try {
      let target = page;
      let data = await this.api.getTopicPage(topicId, target);
      for (let i = 0; i < 3 && data.posts.length === 0 && target > 1; i += 1) {
        target -= 1;
        data = await this.api.getTopicPage(topicId, target);
      }
      // 删除楼层会造成页码与楼层号的偏移，向后多取几页直到覆盖目标楼层
      if (typeof scroll === 'number') {
        for (let i = 0; i < 3; i += 1) {
          if (data.posts.length === 0 || data.posts.some((post) => post.postNumber >= scroll)) {
            break;
          }
          const lastPage = this.lastPageFor(data.postsCount);
          if (target >= lastPage) {
            break;
          }
          target += 1;
          data = await this.api.getTopicPage(topicId, target);
        }
      }
      if (!this.panel) {
        return;
      }
      if (data.posts.length === 0) {
        void this.panel.webview.postMessage({ type: 'error', message: '没有找到对应楼层' });
        return;
      }
      this.title = data.title || this.title;
      this.postsCount = data.postsCount;
      this.page = target;
      this.panel.title = `水源主题：${this.title}`;
      const hasMore = target < this.lastPageFor(data.postsCount);
      this.hasMoreShown = hasMore;
      const postsHtml = data.posts.map((post) => renderPost(post, target)).join('');
      this.renderedPages.set(target, postsHtml);
      void this.panel.webview.postMessage({ type: 'replace', html: postsHtml, hasMore, scroll });
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error);
      this.log(`主题跳转失败：${text}`);
      void this.panel?.webview.postMessage({ type: 'error', message: text });
    } finally {
      this.loading = false;
    }
  }

  private async categoryLabel(categoryId?: number): Promise<string | undefined> {
    if (!categoryId) {
      return undefined;
    }
    try {
      return (await this.api.getCategories()).find((category) => category.id === categoryId)?.label;
    } catch {
      return undefined;
    }
  }

  private queueImage(url: string): void {
    if (this.imageQueued.has(url)) {
      return;
    }
    const site = getSiteUrl();
    if (!url.startsWith(`${site}/secure-uploads/`) && !url.startsWith(`${site}/uploads/`)) {
      return;
    }
    this.imageQueued.add(url);
    this.imageQueue.push(url);
    void this.processImages();
  }

  private async processImages(): Promise<void> {
    if (this.imageActive) {
      return;
    }
    const url = this.imageQueue.shift();
    if (!url) {
      return;
    }
    this.imageActive = true;
    try {
      await this.loadImage(url);
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error);
      this.log(`帖子图片下载失败：${url}（${text}）`);
      void this.panel?.webview.postMessage({ type: 'imageFailed', url });
    } finally {
      this.imageQueued.delete(url);
      this.imageActive = false;
      if (this.imageQueue.length > 0) {
        setTimeout(() => void this.processImages(), 150);
      }
    }
  }

  private async loadImage(url: string): Promise<void> {
    const panel = this.panel;
    if (!panel) {
      return;
    }
    const file = await this.cache.resolve(this.api, url);
    void panel.webview.postMessage({ type: 'imageReady', url, src: panel.webview.asWebviewUri(file).toString() });
  }

  private buildHtml(headerHtml: string, postsHtml: string, footerHtml: string): string {
    const webview = this.panel!.webview;
    const styleUri = webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, 'media', 'preview.css'));
    const readerStyleUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.context.extensionUri, 'media', 'topicReader.css'),
    );
    const scriptUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.context.extensionUri, 'media', 'topicReader.js'),
    );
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
<link rel="stylesheet" href="${readerStyleUri}">
<title>水源主题</title>
</head>
<body>
<main id="content">
${headerHtml ? `<header class="reader-header">${headerHtml}</header>` : ''}
<div id="posts">${postsHtml}</div>
<footer id="reader-footer" class="reader-footer">${footerHtml}</footer>
</main>
<div id="reader-bar" class="reader-bar">${jumpControlsHtml()}</div>
<script nonce="${this.nonce}">window.MathJax = ${mathjaxConfig};</script>
<script nonce="${this.nonce}" src="${mathjaxScriptUri}"></script>
<script nonce="${this.nonce}" src="${scriptUri}"></script>
</body>
</html>`;
  }

  dispose(): void {
    this.panel?.dispose();
    this.panel = undefined;
  }
}

function renderHeader(data: TopicPage, category?: string): string {
  const meta: string[] = [];
  if (category) {
    meta.push(category);
  }
  meta.push(`${data.postsCount} 个帖子`);
  if (data.tags.length > 0) {
    meta.push(data.tags.map((tag) => `#${tag}`).join(' '));
  }
  return `<div class="reader-header-inner">
<h1 class="reader-title">${escapeHtml(data.title)}</h1>
<div class="reader-meta">${meta.map(escapeHtml).join(' · ')}</div>
<div class="reader-actions">
<button class="reader-button" data-action="open-topic">在浏览器打开</button>
</div>
</div>`;
}

function renderFooter(hasMore: boolean): string {
  return hasMore
    ? '<button id="load-more" class="reader-button">加载更多楼层</button>'
    : '<span class="reader-status">已加载全部楼层</span>';
}

function jumpControlsHtml(): string {
  return `<button class="reader-button primary small" data-action="reply">回复主题</button>
<span class="reader-bar-separator"></span>
<span class="reader-status">跳到</span>
<input class="reader-input reader-floor-input" type="text" inputmode="numeric" placeholder="楼层号" />
<span class="reader-status">楼</span>
<button class="reader-button small" data-action="jump-floor">跳转</button>
<button class="reader-button small" data-action="jump-last">最后一楼</button>`;
}

function renderPost(post: TopicPost, page: number): string {
  const siteUrl = getSiteUrl();
  const avatar = post.avatarTemplate
    ? `<img class="reader-avatar" src="${escapeAttribute(avatarUrl(siteUrl, post.avatarTemplate))}" alt="">`
    : '<span class="reader-avatar reader-avatar-empty"></span>';
  const name = escapeHtml((post.name || post.username || '匿名').trim());
  const meta = [`#${post.postNumber}`];
  if (post.createdAt) {
    meta.push(escapeHtml(formatTime(post.createdAt)));
  }
  if (post.likeCount > 0) {
    meta.push(`♥ ${post.likeCount}`);
  }
  return `<article class="reader-post" id="post-${post.postNumber}" data-floor="${post.postNumber}" data-page="${page}">
<div class="reader-post-head">
${avatar}
<div class="reader-post-author"><strong>${name}</strong><span class="reader-post-meta">${meta.join(' · ')}</span></div>
<button class="reader-button small" data-action="reply-post" data-post-number="${post.postNumber}" title="回复该楼层">回复</button>
</div>
<div class="cooked">${secureImageHtml(absolutizeCooked(post.cooked, siteUrl))}</div>
</article>`;
}

const SECURE_IMAGE_PLACEHOLDER =
  'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==';

function secureImageHtml(html: string): string {
  return html.replace(/<img\b[^>]*>/gi, (tag) => {
    const src = /\ssrc="([^"]+)"/i.exec(tag)?.[1];
    if (!src || (!src.includes('/secure-uploads/') && !src.includes('/uploads/'))) {
      return tag;
    }
    // secure uploads 需要登录 Cookie，Webview 无法直接加载：先占位，由扩展宿主下载后回填
    const out = tag
      .replace(/\ssrcset="[^"]*"/gi, '')
      .replace(/(\ssrc=")[^"]*(")/i, `$1${SECURE_IMAGE_PLACEHOLDER}$2`);
    return out.replace(/^<img\b/i, `<img data-secure-src="${src}"`);
  });
}

function absolutizeCooked(html: string, siteUrl: string): string {
  const absolute = (value: string): string => value.replace(/(^|[\s,]['"]?)\/(?!\/)/g, `$1${siteUrl}/`);
  return html
    .replace(/(\ssrc=")([^"]*)"/g, (_match, prefix: string, value: string) => `${prefix}${absolute(value)}"`)
    .replace(/(\ssrcset=")([^"]*)"/g, (_match, prefix: string, value: string) => `${prefix}${absolute(value)}"`)
    .replace(/(\shref=")([^"]*)"/g, (_match, prefix: string, value: string) => `${prefix}${absolute(value)}"`);
}

function avatarUrl(siteUrl: string, template: string): string {
  const sized = template.replace(/\{size\}/g, '64');
  if (sized.startsWith('//')) {
    try {
      return `${new URL(siteUrl).protocol}${sized}`;
    } catch {
      return `https:${sized}`;
    }
  }
  if (/^https?:\/\//i.test(sized)) {
    return sized;
  }
  return `${siteUrl}/${sized.replace(/^\/+/, '')}`;
}

function formatTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  return date.toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function topicUrl(topicId: number): string {
  return `${getSiteUrl()}/t/${topicId}`;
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

async function prefillTopicLink(): Promise<string> {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    return '';
  }
  try {
    if (!(await isPostFile(editor.document))) {
      return '';
    }
    const data = parseFrontmatter(editor.document.getText()).data;
    const topicId = Number(data.topic_id) || Number(data.reply_to);
    return Number.isFinite(topicId) && topicId > 0 ? `${getSiteUrl()}/t/${topicId}` : '';
  } catch {
    return '';
  }
}
