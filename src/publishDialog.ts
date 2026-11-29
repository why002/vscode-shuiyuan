import * as vscode from 'vscode';
import * as crypto from 'node:crypto';
import { CategoryChoice } from './api';
import { describeApiError } from './errors';

export interface PublishFormValues {
  title: string;
  categoryId?: number;
  tags: string[];
}

export interface PublishDialogOptions {
  isUpdate: boolean;
  topicId?: number;
  categories: CategoryChoice[];
  defaults: { title: string; categoryId?: number; tags: string[] };
  allowKeepCategory: boolean;
  onSubmit(values: PublishFormValues): Promise<void>;
  onDispose(): void;
}

export class PublishDialog implements vscode.Disposable {
  private readonly panel: vscode.WebviewPanel;
  private readonly nonce = crypto.randomBytes(16).toString('hex');
  private disposed = false;

  constructor(private readonly options: PublishDialogOptions) {
    this.panel = vscode.window.createWebviewPanel(
      'shuiyuan.publishDialog',
      options.isUpdate ? `水源发布设置（更新 #${options.topicId}）` : '水源发布设置（新主题）',
      { viewColumn: vscode.ViewColumn.Active, preserveFocus: false },
      { enableScripts: true, retainContextWhenHidden: false },
    );
    this.panel.webview.html = this.buildHtml();
    this.panel.webview.onDidReceiveMessage((message) => void this.handleMessage(message));
    this.panel.onDidDispose(() => {
      this.disposed = true;
      this.options.onDispose();
    });
  }

  reveal(): void {
    this.panel.reveal();
  }

  dispose(): void {
    this.panel.dispose();
  }

  private post(message: unknown): void {
    if (!this.disposed) {
      void this.panel.webview.postMessage(message);
    }
  }

  private async handleMessage(message: {
    type?: string;
    title?: string;
    categoryId?: string | number;
    tags?: string;
  }): Promise<void> {
    if (message?.type === 'cancel') {
      this.panel.dispose();
      return;
    }
    if (message?.type !== 'publish') {
      return;
    }

    const title = String(message.title ?? '').trim();
    if (!title) {
      this.post({ type: 'error', message: '标题不能为空' });
      return;
    }

    let categoryId: number | undefined;
    if (message.categoryId !== undefined && String(message.categoryId).trim() !== '') {
      const parsed = Number(message.categoryId);
      if (Number.isFinite(parsed) && parsed > 0) {
        categoryId = parsed;
      }
    }
    if (!this.options.isUpdate && !categoryId) {
      this.post({ type: 'error', message: '请选择分类' });
      return;
    }

    const tags = String(message.tags ?? '')
      .split(/[,，]/)
      .map((item) => item.trim())
      .filter(Boolean);

    this.post({ type: 'state', busy: true });
    try {
      await this.options.onSubmit({ title, categoryId, tags });
      this.post({ type: 'state', busy: false, success: true });
      setTimeout(() => {
        if (!this.disposed) {
          this.panel.dispose();
        }
      }, 700);
    } catch (error) {
      this.post({ type: 'state', busy: false });
      this.post({ type: 'error', message: describeApiError(error) });
    }
  }

  private buildHtml(): string {
    const { defaults, categories, isUpdate, topicId, allowKeepCategory } = this.options;
    const keepOption = allowKeepCategory
      ? `<option value=""${defaults.categoryId ? '' : ' selected'}>（保持原分类）</option>`
      : '';
    const placeholder = isUpdate
      ? ''
      : `<option value="" disabled${defaults.categoryId ? '' : ' selected'}>请选择分类</option>`;
    const categoryOptions =
      keepOption +
      placeholder +
      categories
        .map(
          (category) =>
            `<option value="${category.id}"${category.id === defaults.categoryId ? ' selected' : ''}>${escapeHtml(category.label)}（ID ${category.id}）</option>`,
        )
        .join('');

    const csp = `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${this.nonce}';`;
    const actionLabel = isUpdate ? '更新' : '发布';
    const status = isUpdate ? `更新主题 #${topicId}` : '发布新主题';

    return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>水源发布设置</title>
<style>
  body {
    font-family: var(--vscode-font-family);
    font-size: var(--vscode-font-size);
    color: var(--vscode-foreground);
    background: var(--vscode-editor-background);
    padding: 28px 24px 48px;
  }
  .card { max-width: 640px; margin: 0 auto; }
  h1 { font-size: 1.25em; margin: 0 0 4px; font-weight: 600; }
  .status { color: var(--vscode-descriptionForeground); font-size: 0.85em; margin-bottom: 18px; }
  .field { margin-bottom: 18px; }
  label { display: block; margin-bottom: 6px; font-weight: 600; }
  input, select {
    width: 100%;
    box-sizing: border-box;
    padding: 6px 8px;
    font-family: inherit;
    font-size: inherit;
    color: var(--vscode-input-foreground);
    background: var(--vscode-input-background);
    border: 1px solid var(--vscode-input-border, transparent);
    border-radius: 2px;
  }
  input:focus, select:focus { outline: 1px solid var(--vscode-focusBorder); outline-offset: -1px; }
  .hint { margin-top: 5px; font-size: 0.85em; color: var(--vscode-descriptionForeground); }
  .error { min-height: 20px; margin-top: 4px; color: var(--vscode-errorForeground); white-space: pre-wrap; }
  .success { margin-top: 4px; color: var(--vscode-testing-iconPassed, #3fb950); }
  .success[hidden] { display: none; }
  .buttons { display: flex; justify-content: flex-end; gap: 10px; margin-top: 22px; }
  button {
    font-family: inherit;
    font-size: inherit;
    padding: 6px 18px;
    border: none;
    border-radius: 2px;
    cursor: pointer;
  }
  button.primary { color: var(--vscode-button-foreground); background: var(--vscode-button-background); }
  button.primary:hover:not(:disabled) { background: var(--vscode-button-hoverBackground); }
  button.secondary { color: var(--vscode-button-secondaryForeground); background: var(--vscode-button-secondaryBackground); }
  button.secondary:hover:not(:disabled) { background: var(--vscode-button-secondaryHoverBackground); }
  button:disabled { opacity: 0.6; cursor: default; }
</style>
</head>
<body>
<div class="card">
  <h1>${isUpdate ? '更新水源主题' : '发布水源主题'}</h1>
  <div class="status">${status}</div>
  <form id="publish-form">
    <div class="field">
      <label for="title">标题</label>
      <input id="title" value="${escapeAttribute(defaults.title)}" maxlength="255" autofocus>
      <div class="hint">默认取 frontmatter 的 title、正文一级标题或文件名，可修改。</div>
    </div>
    <div class="field">
      <label for="category">分类</label>
      <select id="category">${categoryOptions}</select>
    </div>
    <div class="field">
      <label for="tags">标签</label>
      <input id="tags" value="${escapeAttribute(defaults.tags.join(', '))}" placeholder="多个标签用逗号分隔，可留空">
    </div>
    <div id="error" class="error" role="alert"></div>
    <div id="success" class="success" hidden>已提交，窗口即将关闭…</div>
    <div class="buttons">
      <button type="button" id="cancel" class="secondary">取消</button>
      <button type="submit" id="submit" class="primary" data-label="${actionLabel}">${actionLabel}</button>
    </div>
  </form>
</div>
<script nonce="${this.nonce}">
  (function () {
    const vscode = acquireVsCodeApi();
    const form = document.getElementById('publish-form');
    const titleInput = document.getElementById('title');
    const tagsInput = document.getElementById('tags');
    const categorySelect = document.getElementById('category');
    const errorEl = document.getElementById('error');
    const successEl = document.getElementById('success');
    const submitBtn = document.getElementById('submit');

    function submit() {
      const title = titleInput.value.trim();
      if (!title) {
        errorEl.textContent = '标题不能为空';
        titleInput.focus();
        return;
      }
      errorEl.textContent = '';
      vscode.postMessage({
        type: 'publish',
        title: title,
        categoryId: categorySelect.value,
        tags: tagsInput.value,
      });
    }

    form.addEventListener('submit', function (event) {
      event.preventDefault();
      submit();
    });
    document.getElementById('cancel').addEventListener('click', function () {
      vscode.postMessage({ type: 'cancel' });
    });
    window.addEventListener('keydown', function (event) {
      if (event.key === 'Escape') {
        vscode.postMessage({ type: 'cancel' });
      } else if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
        submit();
      }
    });
    window.addEventListener('message', function (event) {
      const data = event.data || {};
      if (data.type === 'state') {
        const busy = Boolean(data.busy);
        submitBtn.disabled = busy;
        submitBtn.textContent = busy ? '发布中…' : submitBtn.dataset.label;
        if (data.success) {
          successEl.hidden = false;
          submitBtn.disabled = true;
        }
      } else if (data.type === 'error') {
        errorEl.textContent = data.message || '发布失败';
      }
    });
    titleInput.focus();
    titleInput.select();
  })();
</script>
</body>
</html>`;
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
