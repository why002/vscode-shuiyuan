import * as vscode from 'vscode';
import * as crypto from 'node:crypto';
import * as path from 'node:path';
import { DiscourseApi } from './api';
import { AuthService } from './auth';
import { getSiteUrl } from './config';
import { parseFrontmatter } from './frontmatter';
import { renderPostMarkdown } from './markdown';
import { isPostFile, resolveDocument } from './postFile';

export class PreviewManager implements vscode.Disposable {
  private panel?: vscode.WebviewPanel;
  private nonce = '';
  private ready = false;
  private currentUri?: string;
  private refreshTimer?: ReturnType<typeof setTimeout>;
  private emojiMap = new Map<string, string>();
  private emojiSite?: string;
  private renderVersion = 0;

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly api: DiscourseApi,
    private readonly auth: AuthService,
    private readonly log: (message: string) => void,
  ) {}

  resetEmojiCache(): void {
    this.emojiMap = new Map();
    this.emojiSite = undefined;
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

  private ensurePanel(): void {
    if (this.panel) {
      return;
    }
    this.nonce = crypto.randomBytes(16).toString('hex');
    this.ready = false;
    const panel = vscode.window.createWebviewPanel(
      'shuiyuan.preview',
      '水源预览',
      { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true },
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [vscode.Uri.joinPath(this.context.extensionUri, 'media')],
      },
    );
    this.panel = panel;
    panel.onDidDispose(() => {
      if (this.panel === panel) {
        this.clearPanel();
      }
    });
    panel.webview.onDidReceiveMessage(async (message: { type?: string; href?: string }) => {
      if (message?.type === 'open' && typeof message.href === 'string') {
        try {
          await vscode.env.openExternal(vscode.Uri.parse(message.href));
        } catch (error) {
          this.log(`打开链接失败：${error instanceof Error ? error.message : String(error)}`);
        }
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
    this.panel.title = `水源预览：${path.basename(document.fileName)}`;

    const siteUrl = getSiteUrl();
    let bodyText = '';
    let errorText: string | undefined;
    try {
      bodyText = parseFrontmatter(document.getText()).body;
    } catch (error) {
      errorText = error instanceof Error ? error.message : String(error);
    }

    if (this.auth.isLoggedIn && this.emojiSite !== siteUrl) {
      try {
        this.emojiMap = await this.api.getEmojis();
      } catch (error) {
        this.log(`emoji 加载失败：${error instanceof Error ? error.message : String(error)}`);
        this.emojiMap = new Map();
      }
      this.emojiSite = siteUrl;
      if (version !== this.renderVersion || !this.panel) {
        return;
      }
    }

    const html = errorText
      ? `<div class="preview-error">${escapeHtml(errorText)}</div>`
      : renderPostMarkdown(bodyText, { emojiMap: this.emojiMap, siteUrl });

    if (version !== this.renderVersion || !this.panel) {
      return;
    }
    if (!this.ready || full) {
      this.panel.webview.html = this.buildHtml(html);
      this.ready = true;
    } else {
      void this.panel.webview.postMessage({ type: 'render', html });
    }
  }

  private buildHtml(contentHtml: string): string {
    const webview = this.panel!.webview;
    const styleUri = webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, 'media', 'preview.css'));
    const scriptUri = webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, 'media', 'preview.js'));
    const siteUrl = getSiteUrl();
    let origin = 'https://shuiyuan.sjtu.edu.cn';
    try {
      origin = new URL(siteUrl).origin;
    } catch {
      // 站配置异常时回退默认站点，仅影响 base/CSP
    }
    const csp = [
      "default-src 'none'",
      'img-src https: data: blob:',
      'media-src https: data:',
      `style-src 'unsafe-inline' ${webview.cspSource}`,
      `script-src 'nonce-${this.nonce}' ${webview.cspSource}`,
      'font-src https: data:',
      `base-uri ${origin}`,
    ].join('; ');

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
<script nonce="${this.nonce}" src="${scriptUri}"></script>
</body>
</html>`;
  }

  dispose(): void {
    this.panel?.dispose();
    this.clearPanel();
  }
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
