import * as vscode from 'vscode';
import { DiscourseApi, TopicMeta } from './api';
import { AuthService, ensureLoggedIn } from './auth';
import { getPostsFolder, getSiteUrl } from './config';
import { showApiError } from './errors';
import { buildFrontmatter, parseFrontmatter } from './frontmatter';
import { findFileByTopicId, sanitizeFileName } from './postFile';

interface TopicMetaSnapshot {
  title: string;
  categoryId?: number;
  tags: string[];
}

export class Puller {
  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly auth: AuthService,
    private readonly api: DiscourseApi,
    private readonly log: (message: string) => void,
  ) {}

  async pullMine(): Promise<void> {
    if (!(await ensureLoggedIn(this.auth))) {
      return;
    }
    let username = this.auth.getUsername();
    if (!username) {
      const user = await this.api.getCurrentUser();
      if (user?.username) {
        username = user.username;
        this.auth.setUsername(username);
      }
    }
    if (!username) {
      await vscode.window.showErrorMessage('无法获取当前用户名，请重新登录');
      return;
    }

    let topics;
    try {
      topics = await this.api.listMyTopics(username);
    } catch (error) {
      await showApiError(error, this.auth, this.log);
      return;
    }
    if (topics.length === 0) {
      await vscode.window.showInformationMessage('你还没有发布过主题');
      return;
    }

    const pick = await vscode.window.showQuickPick(
      topics.map((topic) => ({
        label: topic.title,
        description: topic.createdAt ? new Date(topic.createdAt).toLocaleString() : '',
        id: topic.id,
      })),
      { title: '我的水源主题', matchOnDescription: true },
    );
    if (pick) {
      await this.openTopic(pick.id);
    }
  }

  async pullFromLink(): Promise<void> {
    if (!(await ensureLoggedIn(this.auth))) {
      return;
    }
    const input = await vscode.window.showInputBox({
      title: '从链接或 ID 拉取主题',
      prompt: '粘贴水源主题链接或主题 ID',
      placeHolder: 'https://shuiyuan.sjtu.edu.cn/t/12345 或 12345',
    });
    if (!input) {
      return;
    }
    try {
      const topicId = await this.parseTopicId(input.trim());
      if (!topicId) {
        await vscode.window.showErrorMessage('无法识别主题 ID');
        return;
      }
      await this.openTopic(topicId);
    } catch (error) {
      await showApiError(error, this.auth, this.log);
    }
  }

  private async parseTopicId(input: string): Promise<number | undefined> {
    const postMatch = /\/posts\/(\d+)/.exec(input);
    if (postMatch) {
      const post = await this.api.getPost(Number(postMatch[1]));
      const topicId = Number(post?.topic_id);
      return Number.isFinite(topicId) && topicId > 0 ? topicId : undefined;
    }
    const topicMatch = /\/t\/(?:[^/\s]+\/)?(\d+)/.exec(input);
    if (topicMatch) {
      return Number(topicMatch[1]);
    }
    if (/^\d+$/.test(input)) {
      return Number(input);
    }
    return undefined;
  }

  async openTopic(topicId: number): Promise<void> {
    let meta: TopicMeta;
    try {
      meta = await this.api.getTopic(topicId);
    } catch (error) {
      await showApiError(error, this.auth, this.log);
      return;
    }
    if (!meta.firstPost.raw) {
      await vscode.window.showErrorMessage('无法读取该主题正文（只能拉取自己发布且仍可编辑的主题）');
      return;
    }

    try {
      const existing = await findFileByTopicId(topicId);
      if (existing) {
        const choice = await vscode.window.showWarningMessage(
          `本地已存在该主题的文件：${vscode.workspace.asRelativePath(existing)}`,
          { modal: true },
          '用线上内容覆盖',
          '打开本地文件',
        );
        if (choice === '打开本地文件') {
          await vscode.window.showTextDocument(existing);
          return;
        }
        if (choice !== '用线上内容覆盖') {
          return;
        }
        await this.overwrite(topicId, existing, meta);
        return;
      }

      const document = await this.createFile(topicId, meta);
      await this.captureSnapshot(topicId, meta);
      await vscode.window.showTextDocument(document);
      this.log(`已拉取主题 topic=${topicId}`);
      await vscode.window.showInformationMessage(`已拉取主题：${meta.title || topicId}`);
    } catch (error) {
      await showApiError(error, this.auth, this.log);
    }
  }

  private async createFile(topicId: number, meta: TopicMeta): Promise<vscode.TextDocument> {
    const folder = vscode.workspace.workspaceFolders?.[0];
    if (!folder) {
      throw new Error('请先打开一个工作区文件夹');
    }
    const directory = vscode.Uri.joinPath(folder.uri, getPostsFolder());
    await vscode.workspace.fs.createDirectory(directory);

    const base = sanitizeFileName(meta.title || `水源主题-${topicId}`);
    let fileName = base;
    let index = 2;
    while (await fileExists(vscode.Uri.joinPath(directory, `${fileName}.shuiyuan`))) {
      fileName = `${base}-${index}`;
      index += 1;
    }

    const fileUri = vscode.Uri.joinPath(directory, `${fileName}.shuiyuan`);
    const content = buildFrontmatter(pullData(topicId, meta)) + normalizeRaw(meta.firstPost.raw);
    await vscode.workspace.fs.writeFile(fileUri, new TextEncoder().encode(content));
    return vscode.workspace.openTextDocument(fileUri);
  }

  private async overwrite(topicId: number, uri: vscode.Uri, meta: TopicMeta): Promise<void> {
    const document = await vscode.workspace.openTextDocument(uri);
    let existingData: Record<string, unknown> = {};
    try {
      existingData = parseFrontmatter(document.getText()).data;
    } catch {
      existingData = {};
    }
    delete existingData.shuiyuan;
    const content = buildFrontmatter({ ...existingData, ...pullData(topicId, meta) }) + normalizeRaw(meta.firstPost.raw);

    const edit = new vscode.WorkspaceEdit();
    const text = document.getText();
    edit.replace(document.uri, new vscode.Range(document.positionAt(0), document.positionAt(text.length)), content);
    const applied = await vscode.workspace.applyEdit(edit);
    if (!applied) {
      throw new Error('无法覆盖本地文件（文件可能被占用或存在并发编辑）');
    }
    await document.save();
    await vscode.window.showTextDocument(document);
    await this.captureSnapshot(topicId, meta);
    this.log(`已用线上内容覆盖 topic=${topicId}`);
  }

  private async captureSnapshot(topicId: number, meta: TopicMeta): Promise<void> {
    await this.context.workspaceState.update(metaKey(topicId), {
      title: meta.title,
      categoryId: meta.categoryId,
      tags: meta.tags,
    } satisfies TopicMetaSnapshot);
  }
}

function pullData(topicId: number, meta: TopicMeta): Record<string, unknown> {
  const data: Record<string, unknown> = {
    title: meta.title,
    tags: meta.tags,
    topic_id: topicId,
    post_id: meta.firstPost.id,
    url: topicUrl(topicId, meta),
  };
  if (meta.categoryId) {
    data.category_id = meta.categoryId;
  }
  return data;
}

function topicUrl(topicId: number, meta: TopicMeta): string {
  const slug = meta.slug ? `${meta.slug}/` : '';
  return `${getSiteUrl()}/t/${slug}${topicId}`;
}

function normalizeRaw(raw: string | undefined): string {
  return `${(raw ?? '').replace(/\r\n/g, '\n').trimEnd()}\n`;
}

function metaKey(topicId: number): string {
  return `shuiyuan.topicMeta.${topicId}`;
}

async function fileExists(uri: vscode.Uri): Promise<boolean> {
  try {
    await vscode.workspace.fs.stat(uri);
    return true;
  } catch {
    return false;
  }
}
