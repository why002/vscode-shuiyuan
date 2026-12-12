import * as vscode from 'vscode';
import * as crypto from 'node:crypto';
import { CategoryChoice, TagSearchResult } from './api';
import { describeApiError } from './errors';

export interface PublishFormValues {
  title: string;
  categoryId?: number;
  tags: string[];
}

export interface TagSearchQuery {
  categoryId?: number;
  selectedTags: string[];
  selectedTagIds?: number[];
}

export interface PublishDialogOptions {
  isUpdate: boolean;
  topicId?: number;
  categories: CategoryChoice[];
  defaults: { title: string; categoryId?: number; tags: string[] };
  allowKeepCategory: boolean;
  mode?: 'publish' | 'schedule';
  scheduledAt?: string;
  searchTags(query: TagSearchQuery): Promise<TagSearchResult>;
  onSubmit(values: PublishFormValues): Promise<void>;
  onDispose(): void;
}

export class PublishDialog implements vscode.Disposable {
  private readonly panel: vscode.WebviewPanel;
  private readonly nonce = crypto.randomBytes(16).toString('hex');
  private disposed = false;

  constructor(private readonly options: PublishDialogOptions) {
    const action = options.mode === 'schedule' ? '定时发布设置' : '发布设置';
    const target = options.isUpdate ? `更新 #${options.topicId}` : '新主题';
    this.panel = vscode.window.createWebviewPanel(
      'shuiyuan.publishDialog',
      `水源${action}（${target}）`,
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
    tags?: unknown;
    requestId?: unknown;
    selected?: unknown;
    selectedIds?: unknown;
  }): Promise<void> {
    if (message?.type === 'cancel') {
      this.panel.dispose();
      return;
    }
    if (message?.type === 'searchTags') {
      await this.handleTagSearch(message);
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

    const tags: string[] = [];
    const seen = new Set<string>();
    if (Array.isArray(message.tags)) {
      for (const item of message.tags) {
        const name = typeof item === 'string' ? item.trim() : '';
        if (name && !seen.has(name)) {
          seen.add(name);
          tags.push(name);
        }
      }
    }

    const effectiveCategoryId = categoryId ?? (this.options.isUpdate ? this.options.defaults.categoryId : undefined);
    const minTags = this.options.categories.find((category) => category.id === effectiveCategoryId)?.minTags ?? 0;
    if (tags.length < minTags) {
      this.post({ type: 'error', message: `该分类至少需要选择 ${minTags} 个标签` });
      return;
    }

    this.post({ type: 'state', busy: true });
    try {
      // 提交前按当前分类与已选标签向服务端复核必选标签组；检查本身失败时不阻止提交，由发布接口再校验。
      const check = await this.options
        .searchTags({ categoryId: effectiveCategoryId, selectedTags: tags })
        .catch(() => undefined);
      if (check?.requiredTagGroup) {
        throw new Error(
          `该分类要求从标签组「${check.requiredTagGroup.name}」中至少选择 ${check.requiredTagGroup.minCount} 个标签`,
        );
      }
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

  private async handleTagSearch(message: {
    requestId?: unknown;
    categoryId?: unknown;
    selected?: unknown;
    selectedIds?: unknown;
  }): Promise<void> {
    const requestId = Number(message.requestId) || 0;
    const categoryId = toPositiveInt(message.categoryId);
    const selectedTags = Array.isArray(message.selected)
      ? message.selected.filter((item): item is string => typeof item === 'string' && item.trim() !== '')
      : [];
    const selectedTagIds = Array.isArray(message.selectedIds)
      ? message.selectedIds.map(Number).filter((id) => Number.isFinite(id) && id > 0)
      : [];
    try {
      const result = await this.options.searchTags({
        categoryId,
        selectedTags,
        selectedTagIds: selectedTagIds.length === selectedTags.length ? selectedTagIds : undefined,
      });
      this.post({
        type: 'tagResults',
        requestId,
        tags: result.tags,
        requiredTagGroup: result.requiredTagGroup ?? null,
      });
    } catch (error) {
      this.post({ type: 'tagResults', requestId, error: describeApiError(error) });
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
        .map((category) => {
          const style = category.color ? ` style="color:#${category.color}"` : '';
          return `<option value="${category.id}"${category.id === defaults.categoryId ? ' selected' : ''}${style}>${escapeHtml(category.label)}（ID ${category.id}）</option>`;
        })
        .join('');

    const csp = `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${this.nonce}';`;
    const scheduling = this.options.mode === 'schedule';
    const actionLabel = scheduling ? '定时发布' : isUpdate ? '更新' : '发布';
    const status = scheduling
      ? `将于 ${escapeHtml(this.options.scheduledAt ?? '')} 自动发布（需保持 VS Code 运行）`
      : isUpdate
        ? `更新主题 #${topicId}`
        : '发布新主题';

    const escapeJson = (value: unknown): string => JSON.stringify(value).replace(/</g, '\\u003c');
    const defaultCategoryIdJson = escapeJson(defaults.categoryId ?? null);
    const initialSelectedJson = escapeJson([...new Set(defaults.tags)]);
    const minTagsJson = escapeJson(Object.fromEntries(categories.map((category) => [category.id, category.minTags])));
    const categoryColorsJson = escapeJson(
      Object.fromEntries(categories.filter((category) => category.color).map((category) => [category.id, `#${category.color}`])),
    );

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
  .tag-count { margin-left: 6px; font-weight: normal; font-size: 0.85em; color: var(--vscode-descriptionForeground); }
  .tag-list {
    margin-top: 8px;
    max-height: 200px;
    overflow-y: auto;
    display: flex;
    flex-wrap: wrap;
    align-content: flex-start;
    gap: 6px;
    padding: 8px;
    box-sizing: border-box;
    background: var(--vscode-input-background);
    border: 1px solid var(--vscode-input-border, transparent);
    border-radius: 2px;
  }
  button.tag {
    padding: 2px 10px;
    border-radius: 11px;
    border: 1px solid var(--vscode-input-border, var(--vscode-panel-border, #88888888));
    background: transparent;
    color: var(--vscode-foreground);
    font-size: 0.92em;
    cursor: pointer;
  }
  button.tag:hover:not(:disabled) { background: var(--vscode-list-hoverBackground); }
  button.tag.selected {
    background: var(--vscode-button-background);
    border-color: var(--vscode-button-background);
    color: var(--vscode-button-foreground);
  }
  button.tag.selected:hover { background: var(--vscode-button-hoverBackground); }
  .tag-empty { padding: 2px 0; font-size: 0.9em; color: var(--vscode-descriptionForeground); }
  .tag-status { margin-top: 6px; font-size: 0.85em; color: var(--vscode-descriptionForeground); }
  .tag-status.warning { color: var(--vscode-editorWarning-foreground, #cca700); }
  .tag-status.error { color: var(--vscode-errorForeground); }
  .tag-status[hidden] { display: none; }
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
  <h1>${scheduling ? '定时发布水源主题' : isUpdate ? '更新水源主题' : '发布水源主题'}</h1>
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
      <label for="tag-search">标签<span id="tag-count" class="tag-count"></span></label>
      <input id="tag-search" placeholder="搜索标签…" autocomplete="off">
      <div id="tag-status" class="tag-status" role="status" aria-live="polite" hidden></div>
      <div id="tag-list" class="tag-list" role="listbox" aria-multiselectable="true"></div>
      <div class="hint">标签候选按所选分类从水源获取，不能新建标签，可留空。</div>
    </div>
    <div id="error" class="error" role="alert"></div>
    <div id="success" class="success" hidden>${scheduling ? '已设置定时发布，窗口即将关闭…' : '已提交，窗口即将关闭…'}</div>
    <div class="buttons">
      <button type="button" id="cancel" class="secondary">取消</button>
      <button type="submit" id="submit" class="primary" data-label="${actionLabel}" data-busy="${scheduling ? '正在设置…' : '发布中…'}">${actionLabel}</button>
    </div>
  </form>
</div>
<script nonce="${this.nonce}">
  (function () {
    const vscode = acquireVsCodeApi();
    const form = document.getElementById('publish-form');
    const titleInput = document.getElementById('title');
    const categorySelect = document.getElementById('category');
    const tagSearch = document.getElementById('tag-search');
    const tagList = document.getElementById('tag-list');
    const tagCount = document.getElementById('tag-count');
    const tagStatus = document.getElementById('tag-status');
    const errorEl = document.getElementById('error');
    const successEl = document.getElementById('success');
    const submitBtn = document.getElementById('submit');

    const defaultCategoryId = ${defaultCategoryIdJson};
    const minTagsByCategory = ${minTagsJson};
    const categoryColors = ${categoryColorsJson};

    const selectedTags = new Set(${initialSelectedJson});
    const tagIds = new Map();
    let candidates = [];
    let requiredGroup = null;
    let loading = false;
    let loadError = '';
    let lastRequestId = 0;
    let refreshTimer = 0;

    function currentCategoryId() {
      const value = categorySelect.value;
      if (value !== '') {
        const id = Number(value);
        if (Number.isFinite(id) && id > 0) {
          return id;
        }
      }
      return defaultCategoryId;
    }

    function applyCategoryColor() {
      categorySelect.style.color = categoryColors[categorySelect.value] || '';
    }

    function currentMinTags() {
      const id = currentCategoryId();
      const value = id === null ? 0 : minTagsByCategory[String(id)];
      return Number(value) || 0;
    }

    function updateStatus() {
      let text = '';
      let kind = '';
      if (loading && candidates.length === 0) {
        text = '正在获取当前分类可用的标签…';
      } else if (loadError) {
        text = '标签列表获取失败：' + loadError;
        kind = 'error';
      } else if (requiredGroup) {
        text = '该分类要求从标签组「' + requiredGroup.name + '」中至少选择 ' + requiredGroup.minCount + ' 个标签';
        kind = 'warning';
      } else {
        const min = currentMinTags();
        if (min > 0 && selectedTags.size < min) {
          text = '该分类至少需要选择 ' + min + ' 个标签（已选 ' + selectedTags.size + ' 个）';
          kind = 'warning';
        }
      }
      tagStatus.textContent = text;
      tagStatus.className = 'tag-status' + (kind ? ' ' + kind : '');
      tagStatus.hidden = text === '';
    }

    function renderTags() {
      const query = tagSearch.value.trim().toLowerCase();
      tagList.textContent = '';
      const items = [];
      selectedTags.forEach(function (name) {
        items.push({ name: name, selected: true, count: 0 });
      });
      candidates.forEach(function (item) {
        if (selectedTags.has(item.name)) {
          return;
        }
        if (query && item.name.toLowerCase().indexOf(query) === -1) {
          return;
        }
        items.push(item);
      });
      if (items.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'tag-empty';
        empty.textContent = loading ? '正在加载…' : query ? '没有匹配的标签' : '没有可用的标签';
        tagList.appendChild(empty);
      }
      items.forEach(function (item) {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = item.selected ? 'tag selected' : 'tag';
        chip.textContent = item.name;
        chip.setAttribute('aria-pressed', item.selected ? 'true' : 'false');
        if (item.selected) {
          chip.title = '点击取消选择';
        } else if (item.count > 0) {
          chip.title = item.count + ' 个主题使用';
        }
        chip.addEventListener('click', function () {
          toggleTag(item.name);
        });
        tagList.appendChild(chip);
      });
      tagCount.textContent = selectedTags.size ? '已选 ' + selectedTags.size + ' 个' : '';
      updateStatus();
    }

    function toggleTag(name) {
      if (selectedTags.has(name)) {
        selectedTags.delete(name);
      } else {
        selectedTags.add(name);
      }
      renderTags();
      clearTimeout(refreshTimer);
      refreshTimer = setTimeout(refreshCandidates, 300);
    }

    function refreshCandidates() {
      const requestId = ++lastRequestId;
      loading = true;
      loadError = '';
      renderTags();
      const selected = Array.from(selectedTags);
      const ids = selected.map(function (name) {
        return tagIds.has(name) ? tagIds.get(name) : null;
      });
      const payload = {
        type: 'searchTags',
        requestId: requestId,
        categoryId: currentCategoryId(),
        selected: selected,
      };
      if (ids.length === selected.length && ids.every(function (id) { return typeof id === 'number'; })) {
        payload.selectedIds = ids;
      }
      vscode.postMessage(payload);
    }

    tagSearch.addEventListener('input', renderTags);
    tagSearch.addEventListener('keydown', function (event) {
      if (event.key === 'Enter') {
        event.preventDefault();
      }
    });
    categorySelect.addEventListener('change', function () {
      applyCategoryColor();
      clearTimeout(refreshTimer);
      refreshCandidates();
    });

    function submit() {
      const title = titleInput.value.trim();
      if (!title) {
        errorEl.textContent = '标题不能为空';
        titleInput.focus();
        return;
      }
      const min = currentMinTags();
      if (selectedTags.size < min) {
        errorEl.textContent = '该分类至少需要选择 ' + min + ' 个标签';
        return;
      }
      errorEl.textContent = '';
      vscode.postMessage({
        type: 'publish',
        title: title,
        categoryId: categorySelect.value,
        tags: Array.from(selectedTags),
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
      if (data.type === 'tagResults') {
        if (data.requestId !== lastRequestId) {
          return;
        }
        loading = false;
        if (data.error) {
          loadError = String(data.error);
        } else {
          candidates = Array.isArray(data.tags) ? data.tags : [];
          candidates.forEach(function (item) {
            if (typeof item.id === 'number') {
              tagIds.set(item.name, item.id);
            }
          });
          requiredGroup = data.requiredTagGroup || null;
        }
        renderTags();
      } else if (data.type === 'state') {
        const busy = Boolean(data.busy);
        submitBtn.disabled = busy;
        submitBtn.textContent = busy ? submitBtn.dataset.busy || '发布中…' : submitBtn.dataset.label;
        if (data.success) {
          successEl.hidden = false;
          submitBtn.disabled = true;
        }
      } else if (data.type === 'error') {
        errorEl.textContent = data.message || '发布失败';
      }
    });
    applyCategoryColor();
    refreshCandidates();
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

function toPositiveInt(value: unknown): number | undefined {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}
