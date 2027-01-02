import * as path from 'node:path';
import * as vscode from 'vscode';
import { DiscourseApi } from './api';
import { AuthService, ensureLoggedIn } from './auth';
import { describeApiError, showApiError } from './errors';
import { parseFrontmatter, writeFrontmatter } from './frontmatter';
import { isPostFile, createReplyFile, hasPostLinkage, resolveDocument } from './postFile';
import { computePublishDefaults, Publisher } from './publish';
import { PublishDialog } from './publishDialog';
import { promptReplyTarget } from './reply';
import { getTempDraftsRoot, isTempDraft } from './tempDrafts';

const PUBLISH_AT_KEY = 'publish_at';
const CHECK_INTERVAL_MS = 15_000;
const OVERDUE_GRACE_MS = 60_000;

export type ScheduleKind = 'topic' | 'reply';

interface ScheduleEntry {
  key: string;
  uri: vscode.Uri;
  when: number;
  title: string;
}

// 同一个文件可能以不同的 URI 形式出现（文件监听事件与文档 URI 在大小写、协议上的差异），
// 任务一律按规范化后的本地路径作为身份，避免同一文件出现两个任务、取消时只清掉其中一个。
function entryKey(uri: vscode.Uri): string {
  if (uri.scheme === 'file' || uri.scheme === 'vscode-userdata') {
    const resolved = path.resolve(uri.fsPath);
    return `file:${process.platform === 'win32' ? resolved.toLowerCase() : resolved}`;
  }
  return uri.toString();
}

// publish_at 使用本地时间字符串（YYYY-MM-DD HH:mm），与 frontmatter 中手写的形式一致。
export function parsePublishAt(value: unknown): number | undefined {
  if (value instanceof Date) {
    const time = value.getTime();
    return Number.isFinite(time) ? time : undefined;
  }
  if (typeof value !== 'string') {
    return undefined;
  }
  const match = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(value.trim());
  if (!match) {
    return undefined;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6] ?? 0);
  const date = new Date(year, month - 1, day, hour, minute, second, 0);
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day ||
    date.getHours() !== hour ||
    date.getMinutes() !== minute ||
    date.getSeconds() !== second
  ) {
    return undefined;
  }
  return date.getTime();
}

export function formatPublishAt(time: number): string {
  const date = new Date(time);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function formatRelative(time: number, now: number): string {
  const diff = time - now;
  if (diff <= 0) {
    return '已到期';
  }
  const minutes = Math.ceil(diff / 60_000);
  if (minutes < 60) {
    return `约 ${minutes} 分钟后`;
  }
  const hours = Math.floor(minutes / 60);
  const restMinutes = minutes % 60;
  if (hours < 24) {
    return restMinutes ? `约 ${hours} 小时 ${restMinutes} 分钟后` : `约 ${hours} 小时后`;
  }
  const days = Math.floor(hours / 24);
  const restHours = hours % 24;
  return restHours ? `约 ${days} 天 ${restHours} 小时后` : `约 ${days} 天后`;
}

function entryTitle(data: Record<string, unknown>, uri: vscode.Uri): string {
  const title = typeof data.title === 'string' ? data.title.trim() : '';
  if (title) {
    return title;
  }
  const topicTitle = typeof data.topic_title === 'string' ? data.topic_title.trim() : '';
  if (topicTitle) {
    return `回复「${topicTitle}」`;
  }
  return path.basename(uri.fsPath, path.extname(uri.fsPath));
}

function toPositiveInt(value: unknown): number | undefined {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

function matchesKind(data: Record<string, unknown>, kind: ScheduleKind): boolean {
  const reply = toPositiveInt(data.reply_to) !== undefined;
  return kind === 'reply' ? reply : !reply;
}

export class PublishScheduler implements vscode.Disposable {
  private readonly entries = new Map<string, ScheduleEntry>();
  private readonly asked = new Set<string>();
  private readonly failed = new Set<string>();
  private readonly firing = new Set<string>();
  private readonly reportedUriForms = new Set<string>();
  private readonly statusItem: vscode.StatusBarItem;
  private timer?: ReturnType<typeof setInterval>;
  private scheduleDialog?: PublishDialog;
  private ticking = false;
  private scanning = false;

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly auth: AuthService,
    private readonly api: DiscourseApi,
    private readonly publisher: Publisher,
    private readonly log: (message: string) => void,
  ) {
    this.statusItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 99);
    this.statusItem.name = '水源定时发布';
    this.statusItem.command = 'shuiyuan.listScheduledPublish';
    this.statusItem.text = '$(clock) 定时发布';
    this.statusItem.tooltip = '定时发布任务';
    this.statusItem.hide();
  }

  async start(): Promise<void> {
    const watcher = vscode.workspace.createFileSystemWatcher('**/*.shuiyuan');
    const tempWatcher = vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(getTempDraftsRoot(this.context), '**/*.shuiyuan'),
    );
    for (const item of [watcher, tempWatcher]) {
      item.onDidCreate((uri) => void this.refresh(uri));
      item.onDidChange((uri) => void this.refresh(uri));
      item.onDidDelete((uri) => this.forget(uri));
    }
    this.context.subscriptions.push(
      watcher,
      tempWatcher,
      vscode.workspace.onDidSaveTextDocument((document) => {
        if (document.fileName.toLowerCase().endsWith('.shuiyuan')) {
          void this.refresh(document.uri);
        }
      }),
      vscode.window.onDidChangeWindowState((state) => {
        if (state.focused) {
          void this.tick();
        }
      }),
    );

    await this.scan();
    this.timer = setInterval(() => void this.tick(), CHECK_INTERVAL_MS);
  }

  dispose(): void {
    if (this.timer !== undefined) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
    this.scheduleDialog?.dispose();
    this.scheduleDialog = undefined;
    this.statusItem.dispose();
  }

  async scheduleForKind(kind: ScheduleKind): Promise<void> {
    const active = vscode.window.activeTextEditor?.document;
    if (active && (await isPostFile(active))) {
      try {
        if (matchesKind(parseFrontmatter(active.getText()).data, kind)) {
          await this.scheduleCommand(active);
          return;
        }
      } catch {
        // frontmatter 无法解析时仍允许从列表中选择其他文件
      }
    }

    if (kind === 'reply') {
      await this.scheduleNewReplyCommand();
      return;
    }

    const candidates = await this.collectScheduleCandidates(kind);
    if (candidates.length === 0) {
      await vscode.window.showWarningMessage('没有找到可定时发布的主题帖（.shuiyuan）');
      return;
    }
    interface CandidateItem extends vscode.QuickPickItem {
      uri: vscode.Uri;
    }
    const pick = await vscode.window.showQuickPick<CandidateItem>(
      candidates.map((candidate) => ({
        label: entryTitle(candidate.data, candidate.uri),
        description: this.displayPath(candidate.uri),
        uri: candidate.uri,
      })),
      {
        title: '定时发布主题帖',
        placeHolder: '选择要定时发布的文件',
      },
    );
    if (pick) {
      await this.scheduleCommand(pick.uri);
    }
  }

  private async scheduleNewReplyCommand(): Promise<void> {
    const draft = await this.activeUnlinkedDraft();
    if (!(await ensureLoggedIn(this.auth))) {
      return;
    }
    try {
      const target = await promptReplyTarget(this.api, {
        title: '定时发布回复贴',
        prompt: '粘贴要回复的主题链接或 ID，确认后创建回复草稿并设置定时发布',
      });
      if (!target) {
        return;
      }
      let uri: vscode.Uri;
      if (draft && !draft.isClosed) {
        const updates: Record<string, unknown> = {};
        if (target.title) {
          updates.topic_title = target.title;
        }
        updates.reply_to = target.topicId;
        await writeFrontmatter(draft, updates);
        await vscode.window.showTextDocument(draft);
        uri = draft.uri;
        this.log(`已将当前草稿设为回复「${target.title || `主题 ${target.topicId}`}」`);
      } else {
        const document = await createReplyFile(target.topicId, target.title);
        uri = document.uri;
        this.log(`已创建回复草稿 topic=${target.topicId}`);
      }
      await this.scheduleCommand(uri);
    } catch (error) {
      await showApiError(error, this.auth, this.log);
    }
  }

  private async activeUnlinkedDraft(): Promise<vscode.TextDocument | undefined> {
    const editor = vscode.window.activeTextEditor;
    if (!editor || !(await isPostFile(editor.document))) {
      return undefined;
    }
    try {
      const data = parseFrontmatter(editor.document.getText()).data;
      return hasPostLinkage(data) ? undefined : editor.document;
    } catch {
      return undefined;
    }
  }

  private async collectScheduleCandidates(
    kind: ScheduleKind,
  ): Promise<{ uri: vscode.Uri; data: Record<string, unknown> }[]> {
    const uris: vscode.Uri[] = [];
    try {
      uris.push(...(await vscode.workspace.findFiles('**/*.shuiyuan')));
    } catch {
      // 未打开工作区时没有可选择的帖子
    }
    uris.push(...(await this.listTempDraftFiles()));
    const seen = new Set<string>();
    const results: { uri: vscode.Uri; data: Record<string, unknown> }[] = [];
    for (const uri of uris) {
      const key = entryKey(uri);
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      try {
        const bytes = await vscode.workspace.fs.readFile(uri);
        const data = parseFrontmatter(new TextDecoder('utf-8').decode(bytes)).data;
        if (matchesKind(data, kind)) {
          results.push({ uri, data });
        }
      } catch {
        // 跳过无法读取或解析的文件
      }
    }
    results.sort((a, b) => this.displayPath(a.uri).localeCompare(this.displayPath(b.uri), 'zh-CN'));
    return results;
  }

  async scheduleCommand(arg?: unknown): Promise<void> {
    const document = await resolveDocument(arg);
    if (!document) {
      await vscode.window.showWarningMessage('请先打开一个水源帖子文件');
      return;
    }
    if (!(await isPostFile(document))) {
      await vscode.window.showWarningMessage('当前文件不是水源帖子（.shuiyuan）');
      return;
    }

    let parsed;
    try {
      parsed = parseFrontmatter(document.getText());
    } catch (error) {
      await vscode.window.showErrorMessage(error instanceof Error ? error.message : String(error));
      return;
    }

    const when = await this.pickTime(parsePublishAt(parsed.data[PUBLISH_AT_KEY]));
    if (when === undefined) {
      return;
    }

    const replyTo = toPositiveInt(parsed.data.reply_to);
    if (replyTo) {
      try {
        await this.writeSchedule(document, when);
      } catch (error) {
        await showApiError(error, this.auth, this.log);
        return;
      }
      await this.refresh(document.uri);
      this.log(`已设置定时发布：${formatPublishAt(when)}（回复 #${replyTo}）`);
      void vscode.window.showInformationMessage(
        `回复已定于 ${formatPublishAt(when)} 自动发布，请保持 VS Code 运行。`,
      );
      return;
    }

    if (!(await ensureLoggedIn(this.auth))) {
      return;
    }
    let categories;
    try {
      categories = await this.api.getCategories();
    } catch (error) {
      await showApiError(error, this.auth, this.log);
      return;
    }
    if (categories.length === 0) {
      await vscode.window.showWarningMessage('没有可用的分类，无法定时发布');
      return;
    }
    const topicId = toPositiveInt(parsed.data.topic_id);
    const defaults = computePublishDefaults(document, parsed.data, parsed.body, categories);
    const keepCategoryId = topicId ? defaults.categoryId : undefined;
    const postable = categories.filter(
      (category) => category.id === keepCategoryId || category.permission === undefined || category.permission === 1,
    );
    if (postable.length === 0) {
      await vscode.window.showWarningMessage('没有可发帖的分类，无法定时发布');
      return;
    }
    if (this.scheduleDialog) {
      this.scheduleDialog.reveal();
      return;
    }

    this.scheduleDialog = new PublishDialog({
      isUpdate: Boolean(topicId),
      topicId,
      categories: postable,
      defaults,
      allowKeepCategory: Boolean(topicId),
      mode: 'schedule',
      scheduledAt: formatPublishAt(when),
      searchTags: (query) => this.api.searchTags(query),
      onSubmit: async (values) => {
        const title = values.title.trim();
        const updates: Record<string, unknown> = { title, tags: values.tags };
        if (values.categoryId !== undefined) {
          updates.category_id = values.categoryId;
        }
        updates[PUBLISH_AT_KEY] = formatPublishAt(when);
        await writeFrontmatter(document, updates, []);
        await this.refresh(document.uri);
        this.log(`已设置定时发布：${formatPublishAt(when)}（${title}）`);
        void vscode.window.showInformationMessage(
          `将在 ${formatPublishAt(when)} 自动发布「${title}」，请保持 VS Code 运行。`,
        );
      },
      onDispose: () => {
        this.scheduleDialog = undefined;
      },
    });
  }

  async cancelCommand(arg?: unknown): Promise<void> {
    const document = await resolveDocument(arg);
    if (!document) {
      await vscode.window.showWarningMessage('请先打开一个水源帖子文件');
      return;
    }
    if (!(await isPostFile(document))) {
      await vscode.window.showWarningMessage('当前文件不是水源帖子（.shuiyuan）');
      return;
    }
    let parsed;
    try {
      parsed = parseFrontmatter(document.getText());
    } catch (error) {
      await vscode.window.showErrorMessage(error instanceof Error ? error.message : String(error));
      return;
    }
    if (parsed.data[PUBLISH_AT_KEY] === undefined || parsed.data[PUBLISH_AT_KEY] === null) {
      await vscode.window.showInformationMessage('当前文件没有定时发布');
      return;
    }
    if (await this.cancelUri(document.uri)) {
      await vscode.window.showInformationMessage('已取消定时发布');
    }
  }

  async listCommand(): Promise<void> {
    const entries = [...this.entries.values()].sort((a, b) => a.when - b.when);
    if (entries.length === 0) {
      await vscode.window.showInformationMessage('没有待执行的定时发布任务');
      return;
    }
    const now = Date.now();
    interface EntryItem extends vscode.QuickPickItem {
      entry: ScheduleEntry;
    }
    const pick = await vscode.window.showQuickPick<EntryItem>(
      entries.map((entry) => ({
        label: `$(clock) ${entry.title}`,
        description: `${formatPublishAt(entry.when)}（${formatRelative(entry.when, now)}）`,
        detail: this.displayPath(entry.uri),
        entry,
      })),
      { title: '定时发布', placeHolder: '选择任务查看操作' },
    );
    if (!pick) {
      return;
    }
    interface ActionItem extends vscode.QuickPickItem {
      action: 'open' | 'fire' | 'edit' | 'cancel';
    }
    const action = await vscode.window.showQuickPick<ActionItem>(
      [
        { label: '$(go-to-file) 打开文件', action: 'open' },
        { label: '$(play) 立即发布', action: 'fire' },
        { label: '$(edit) 修改发布时间与设置', action: 'edit' },
        { label: '$(trash) 取消定时发布', action: 'cancel' },
      ],
      { title: pick.entry.title },
    );
    if (!action) {
      return;
    }
    switch (action.action) {
      case 'open':
        await vscode.window.showTextDocument(pick.entry.uri);
        break;
      case 'fire':
        await this.fire(pick.entry, true);
        break;
      case 'edit':
        await vscode.window.showTextDocument(pick.entry.uri);
        await vscode.commands.executeCommand('shuiyuan.schedulePublish', pick.entry.uri);
        break;
      case 'cancel':
        if (await this.cancelUri(pick.entry.uri)) {
          await vscode.window.showInformationMessage('已取消定时发布');
        }
        break;
    }
  }

  private async scan(): Promise<void> {
    this.scanning = true;
    this.entries.clear();
    this.asked.clear();
    this.failed.clear();
    try {
      const uris: vscode.Uri[] = [];
      try {
        uris.push(...(await vscode.workspace.findFiles('**/*.shuiyuan')));
      } catch {
        // 未打开工作区时没有可扫描的帖子
      }
      uris.push(...(await this.listTempDraftFiles()));
      await Promise.all(uris.map((uri) => this.refresh(uri)));
    } finally {
      this.scanning = false;
    }
    this.renderStatus();
    this.log(`定时发布：载入 ${this.entries.size} 个定时任务`);
    await this.handleOverdue();
  }

  private async listTempDraftFiles(): Promise<vscode.Uri[]> {
    const root = getTempDraftsRoot(this.context);
    let drafts: [string, vscode.FileType][] = [];
    try {
      drafts = await vscode.workspace.fs.readDirectory(root);
    } catch {
      return [];
    }
    const files: vscode.Uri[] = [];
    for (const [draftName, type] of drafts) {
      if (type !== vscode.FileType.Directory) {
        continue;
      }
      const draftDir = vscode.Uri.joinPath(root, draftName);
      let entries: [string, vscode.FileType][] = [];
      try {
        entries = await vscode.workspace.fs.readDirectory(draftDir);
      } catch {
        continue;
      }
      for (const [fileName, fileType] of entries) {
        if (fileType === vscode.FileType.File && fileName.toLowerCase().endsWith('.shuiyuan')) {
          files.push(vscode.Uri.joinPath(draftDir, fileName));
        }
      }
    }
    return files;
  }

  private async handleOverdue(): Promise<void> {
    const now = Date.now();
    const overdue = [...this.entries.values()]
      .filter((entry) => entry.when <= now - OVERDUE_GRACE_MS && !this.asked.has(entry.key))
      .sort((a, b) => a.when - b.when);
    for (const entry of overdue) {
      const key = entry.key;
      this.asked.add(key);
      const choice = await vscode.window.showWarningMessage(
        `「${entry.title}」的定时发布时间（${formatPublishAt(entry.when)}）已过，是否现在发布？`,
        '立即发布',
        '取消定时发布',
      );
      if (choice === '立即发布') {
        await this.fire(entry, true);
      } else if (choice === '取消定时发布') {
        await this.cancelUri(entry.uri);
      }
    }
  }

  private async tick(): Promise<void> {
    if (this.ticking) {
      return;
    }
    this.ticking = true;
    try {
      const now = Date.now();
      const due = [...this.entries.values()]
        .filter(
          (entry) => entry.when <= now && !this.asked.has(entry.key) && !this.failed.has(entry.key),
        )
        .sort((a, b) => a.when - b.when);
      for (const entry of due) {
        try {
          await this.fire(entry);
        } catch (error) {
          this.failed.add(entry.key);
          this.log(`定时发布执行异常：${error instanceof Error ? error.message : String(error)}`);
        }
      }
    } finally {
      this.ticking = false;
    }
  }

  private async fire(entry: ScheduleEntry, force = false): Promise<void> {
    const key = entry.key;
    if (this.firing.has(key)) {
      return;
    }
    this.firing.add(key);
    try {
      let document: vscode.TextDocument;
      try {
        document = await vscode.workspace.openTextDocument(entry.uri);
      } catch {
        this.entries.delete(key);
        this.renderStatus();
        this.log(`定时发布：文件已不存在，已移除任务 ${entry.uri.fsPath}`);
        return;
      }
      let parsed;
      try {
        parsed = parseFrontmatter(document.getText());
      } catch (error) {
        this.failed.add(key);
        const message = error instanceof Error ? error.message : String(error);
        this.notifyFailure(entry.title, `frontmatter 解析失败：${message}`);
        await vscode.window.showErrorMessage(`定时发布「${entry.title}」失败：${message}`);
        return;
      }
      const when = parsePublishAt(parsed.data[PUBLISH_AT_KEY]);
      if (when === undefined) {
        this.entries.delete(key);
        this.renderStatus();
        return;
      }
      if (!force && when > Date.now() + 1000) {
        this.entries.set(key, { key, uri: entry.uri, when, title: entryTitle(parsed.data, entry.uri) });
        this.renderStatus();
        return;
      }
      if (!this.auth.isLoggedIn) {
        this.asked.add(key);
        this.notifyFailure(entry.title, '未执行：当前未登录水源社区');
        const choice = await vscode.window.showWarningMessage(
          `定时发布「${entry.title}」未执行：当前未登录水源社区`,
          '登录后发布',
          '取消定时发布',
        );
        if (choice === '登录后发布') {
          try {
            await this.auth.login();
          } catch {
            // 登录流程内部已提示错误
          }
          if (!this.auth.isLoggedIn) {
            return;
          }
          this.asked.delete(key);
        } else {
          if (choice === '取消定时发布') {
            await this.cancelUri(entry.uri);
          }
          return;
        }
      }
      try {
        await writeFrontmatter(document, {}, [PUBLISH_AT_KEY]);
      } catch (error) {
        this.failed.add(key);
        const message = error instanceof Error ? error.message : String(error);
        this.notifyFailure(entry.title, `无法清除定时标记：${message}`);
        await vscode.window.showErrorMessage(`定时发布「${entry.title}」失败：无法清除定时标记（${message}）`);
        return;
      }
      this.entries.delete(key);
      this.asked.delete(key);
      this.renderStatus();
      this.log(`定时发布触发：${entry.title}（${formatPublishAt(when)}）`);
      try {
        const ok = await this.publisher.publishScheduled(document);
        if (!ok) {
          this.notifyFailure(entry.title, '未能发布回复，详情见 VS Code 中的错误提示');
        }
      } catch (error) {
        await showApiError(error, this.auth, this.log);
        this.notifyFailure(entry.title, describeApiError(error));
      }
    } finally {
      this.firing.delete(key);
    }
  }

  private async refresh(uri: vscode.Uri): Promise<void> {
    const key = entryKey(uri);
    if (this.firing.has(key)) {
      return;
    }
    try {
      let text: string;
      try {
        const bytes = await vscode.workspace.fs.readFile(uri);
        text = new TextDecoder('utf-8').decode(bytes);
      } catch {
        this.entries.delete(key);
        return;
      }
      try {
        const parsed = parseFrontmatter(text);
        const when = parsePublishAt(parsed.data[PUBLISH_AT_KEY]);
        if (when === undefined) {
          this.entries.delete(key);
          this.asked.delete(key);
          return;
        }
        const previous = this.entries.get(key);
        if (previous && previous.uri.toString() !== uri.toString()) {
          const forms = `${previous.uri.toString()} | ${uri.toString()}`;
          if (!this.reportedUriForms.has(forms)) {
            this.reportedUriForms.add(forms);
            this.log(`定时发布：同一文件出现两种 URI 形式，已按路径合并：${forms}`);
          }
        }
        this.entries.set(key, { key, uri, when, title: entryTitle(parsed.data, uri) });
        if (when > Date.now()) {
          this.asked.delete(key);
          this.failed.delete(key);
        }
      } catch {
        this.entries.delete(key);
      }
    } finally {
      this.renderStatus();
    }
  }

  private forget(uri: vscode.Uri): void {
    const key = entryKey(uri);
    this.entries.delete(key);
    this.asked.delete(key);
    this.failed.delete(key);
    this.renderStatus();
  }

  private renderStatus(): void {
    if (this.scanning) {
      return;
    }
    const entries = [...this.entries.values()].sort((a, b) => a.when - b.when);
    if (entries.length === 0) {
      this.statusItem.hide();
      return;
    }
    this.statusItem.text = `$(clock) 定时发布 ${entries.length}`;
    const lines = [`共 ${entries.length} 个定时发布任务`];
    for (const entry of entries.slice(0, 3)) {
      lines.push(`${formatPublishAt(entry.when)}  ${entry.title}`);
    }
    if (entries.length > 3) {
      lines.push('…');
    }
    lines.push('定时发布需要保持 VS Code 运行；关闭后会在下次启动时询问补发或取消。');
    this.statusItem.tooltip = lines.join('\n');
    this.statusItem.show();
  }

  private async writeSchedule(document: vscode.TextDocument, when: number): Promise<void> {
    await writeFrontmatter(document, { [PUBLISH_AT_KEY]: formatPublishAt(when) }, []);
  }

  private async cancelUri(uri: vscode.Uri): Promise<boolean> {
    try {
      const document = await vscode.workspace.openTextDocument(uri);
      const parsed = parseFrontmatter(document.getText());
      if (parsed.data[PUBLISH_AT_KEY] !== undefined) {
        await writeFrontmatter(document, {}, [PUBLISH_AT_KEY]);
      }
      this.forget(uri);
      this.log(`已取消定时发布：${document.fileName}`);
      return true;
    } catch (error) {
      await showApiError(error, this.auth, this.log);
      return false;
    }
  }

  private displayPath(uri: vscode.Uri): string {
    if (isTempDraft(this.context, uri)) {
      return `临时草稿：${path.basename(uri.fsPath)}`;
    }
    return vscode.workspace.asRelativePath(uri, false);
  }

  private notifyFailure(title: string, reason: string): void {
    this.log(`定时发布失败：${title}：${reason}`);
  }

  private async pickTime(current?: number): Promise<number | undefined> {
    interface TimeItem extends vscode.QuickPickItem {
      when?: number;
      custom?: boolean;
    }
    const now = Date.now();
    const oneHourLater = now + 3_600_000;
    const items: TimeItem[] = [];
    if (current && current > now + 60_000) {
      items.push({ label: '$(clock) 保持当前定时', description: formatPublishAt(current), when: current });
    }
    items.push({ label: '1 小时后', description: formatPublishAt(oneHourLater), when: oneHourLater });
    const tonight = new Date(now);
    tonight.setHours(20, 0, 0, 0);
    if (tonight.getTime() > now + 60_000 && Math.abs(tonight.getTime() - oneHourLater) > 60_000) {
      items.push({ label: '今天 20:00', description: formatPublishAt(tonight.getTime()), when: tonight.getTime() });
    }
    const tomorrow = new Date(now);
    tomorrow.setDate(tomorrow.getDate() + 1);
    tomorrow.setHours(8, 0, 0, 0);
    items.push({ label: '明天 08:00', description: formatPublishAt(tomorrow.getTime()), when: tomorrow.getTime() });
    items.push({ label: '$(edit) 自定义时间…', custom: true });

    const pick = await vscode.window.showQuickPick(items, {
      title: '定时发布',
      placeHolder: '选择自动发布时间（本地时间），需要保持 VS Code 运行',
    });
    if (!pick) {
      return undefined;
    }
    if (!pick.custom) {
      return pick.when;
    }
    const typed = await vscode.window.showInputBox({
      title: '定时发布时间',
      prompt: '格式：YYYY-MM-DD HH:mm（本地时间），需要保持 VS Code 运行',
      value: current && current > now ? formatPublishAt(current) : formatPublishAt(oneHourLater),
      validateInput: (input) => {
        const time = parsePublishAt(input);
        if (time === undefined) {
          return '请输入正确的时间，例如 2026-12-12 08:00';
        }
        if (time <= Date.now() + 60_000) {
          return '发布时间必须至少晚于现在 1 分钟';
        }
        return undefined;
      },
    });
    return typed ? parsePublishAt(typed) : undefined;
  }
}
