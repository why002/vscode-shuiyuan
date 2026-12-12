import * as vscode from 'vscode';
import * as path from 'node:path';
import { CategoryChoice, DiscourseApi } from './api';
import { AuthService, ensureLoggedIn } from './auth';
import { getDefaultCategory, getSiteUrl } from './config';
import { showApiError } from './errors';
import { parseFrontmatter, writeFrontmatter } from './frontmatter';
import { cleanupUnreferencedAttachments, prepareAttachmentsForPublish, rewriteLocalAttachmentLinks } from './localImages';
import { resolveDocument } from './postFile';
import { openExternalLink } from './openLink';
import { PublishDialog, PublishFormValues } from './publishDialog';
import { deleteTempDraft, isTempDraft } from './tempDrafts';

interface TopicMetaSnapshot {
  title: string;
  categoryId?: number;
  tags: string[];
}

export class Publisher {
  private dialog?: PublishDialog;
  private replySubmitting = false;
  private replyPublishedHandler?: (topicId: number, postNumber?: number) => void;

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly auth: AuthService,
    private readonly api: DiscourseApi,
    private readonly log: (message: string) => void,
  ) {}

  setReplyPublishedHandler(handler: (topicId: number, postNumber?: number) => void): void {
    this.replyPublishedHandler = handler;
  }

  async publish(arg?: unknown): Promise<void> {
    const document = await resolveDocument(arg);
    if (!document) {
      await vscode.window.showWarningMessage('请先打开一个水源帖子文件');
      return;
    }

    let parsed;
    try {
      parsed = parseFrontmatter(document.getText());
    } catch (error) {
      await vscode.window.showErrorMessage(error instanceof Error ? error.message : String(error));
      return;
    }
    if (!parsed.body.replace(/\r\n/g, '\n').trim()) {
      await vscode.window.showErrorMessage('正文为空，无法发布');
      return;
    }

    const replyTo = toPositiveInt(parsed.data.reply_to);
    if (parsed.data.reply_to !== undefined && parsed.data.reply_to !== null && !replyTo) {
      await vscode.window.showErrorMessage('frontmatter 中的 reply_to 无效，请填写要回复的主题 ID');
      return;
    }
    if (replyTo) {
      await this.publishReply(document, replyTo);
      return;
    }

    if (this.revealIfOpen()) {
      return;
    }

    if (!(await ensureLoggedIn(this.auth))) {
      return;
    }
    if (this.revealIfOpen()) {
      return;
    }

    let categories: CategoryChoice[];
    try {
      categories = await this.api.getCategories();
    } catch (error) {
      await showApiError(error, this.auth, this.log);
      return;
    }
    if (categories.length === 0) {
      await vscode.window.showWarningMessage('没有可用的分类，无法发布');
      return;
    }

    const topicId = toPositiveInt(parsed.data.topic_id);
    const defaults = computePublishDefaults(document, parsed.data, parsed.body, categories);
    // site.json 只给可发主题的分类 permission=1，其余为 null（categories.json 才有 2/3）；undefined 视为信息缺失而保留。
    const keepCategoryId = topicId ? defaults.categoryId : undefined;
    const postable = categories.filter(
      (category) =>
        category.id === keepCategoryId || category.permission === undefined || category.permission === 1,
    );
    if (postable.length === 0) {
      await vscode.window.showWarningMessage('没有可发帖的分类，无法发布');
      return;
    }
    this.log(`打开发布设置窗口（${topicId ? `更新主题 ${topicId}` : '新主题'}）`);

    this.dialog = new PublishDialog({
      isUpdate: Boolean(topicId),
      topicId,
      categories: postable,
      defaults,
      allowKeepCategory: Boolean(topicId),
      searchTags: (query) => this.api.searchTags(query),
      onSubmit: (values) => this.submit(document, values),
      onDispose: () => {
        this.dialog = undefined;
      },
    });
  }

  private revealIfOpen(): boolean {
    if (!this.dialog) {
      return false;
    }
    this.dialog.reveal();
    return true;
  }

  async publishScheduled(document: vscode.TextDocument): Promise<boolean> {
    let parsed;
    try {
      parsed = parseFrontmatter(document.getText());
    } catch (error) {
      throw new Error(`frontmatter 解析失败：${error instanceof Error ? error.message : String(error)}`);
    }

    const replyTo = toPositiveInt(parsed.data.reply_to);
    if (replyTo) {
      return this.publishReply(document, replyTo);
    }

    if (!(await ensureLoggedIn(this.auth))) {
      throw new Error('定时发布未执行：未登录水源社区');
    }

    const categories = await this.api.getCategories();
    if (categories.length === 0) {
      throw new Error('定时发布未执行：没有可用的分类');
    }

    const topicId = toPositiveInt(parsed.data.topic_id);
    const defaults = computePublishDefaults(document, parsed.data, parsed.body, categories);
    if (!defaults.title.trim()) {
      throw new Error('定时发布未执行：标题不能为空');
    }
    const category = defaults.categoryId
      ? categories.find((item) => item.id === defaults.categoryId)
      : undefined;
    if (!topicId) {
      if (!category) {
        throw new Error('定时发布未执行：缺少有效的分类，请重新设置定时发布');
      }
      if (category.permission !== undefined && category.permission !== 1) {
        throw new Error(`定时发布未执行：分类「${category.label}」不允许发布主题`);
      }
    }
    if (category && defaults.tags.length < category.minTags) {
      throw new Error(`定时发布未执行：分类「${category.label}」至少需要 ${category.minTags} 个标签`);
    }

    await this.submit(document, {
      title: defaults.title,
      categoryId: defaults.categoryId,
      tags: defaults.tags,
    });
    return true;
  }

  private async submit(document: vscode.TextDocument, form: PublishFormValues): Promise<void> {
    const title = form.title.trim();
    if (!title) {
      throw new Error('标题不能为空');
    }

    let parsed;
    try {
      parsed = parseFrontmatter(document.getText());
    } catch (error) {
      throw new Error(error instanceof Error ? error.message : String(error));
    }
    const body = parsed.body.replace(/\r\n/g, '\n');
    const tempDraft = isTempDraft(this.context, document.uri);
    const prepared = await prepareAttachmentsForPublish(document, body, this.api, this.context.workspaceState, this.log);
    const raw = prepared.raw.trimEnd();
    if (!raw.trim()) {
      throw new Error('正文为空，无法发布');
    }

    const topicId = toPositiveInt(parsed.data.topic_id);
    const postId = toPositiveInt(parsed.data.post_id);

    if (!topicId) {
      const created = await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Notification, title: `正在发布「${title}」…` },
        () => this.api.createTopic({ title, raw, categoryId: form.categoryId, tags: form.tags }),
      );

      const updates: Record<string, unknown> = {
        title,
        tags: form.tags,
        topic_id: created.topicId,
        post_id: created.postId,
        url: created.url,
      };
      if (form.categoryId) {
        updates.category_id = form.categoryId;
      }
      if (tempDraft) {
        await deleteTempDraft(this.context, document, this.log);
      } else {
        await this.writeBack(document, updates, `topic_id=${created.topicId} post_id=${created.postId}`);
        await this.rewriteImages(document, prepared.replacements);
        await this.cleanupImages(document);
        await this.clearPublishAt(document);
      }

      await this.context.workspaceState.update(metaKey(created.topicId), {
        title,
        categoryId: form.categoryId,
        tags: form.tags,
      } satisfies TopicMetaSnapshot);

      this.log(`已创建主题 topic=${created.topicId} post=${created.postId}`);
      void this.notify('主题已发布', created.url);
      return;
    }

    if (!postId) {
      throw new Error('缺少 post_id，无法更新。请先重新拉取该主题后再编辑');
    }

    const previous = this.context.workspaceState.get<TopicMetaSnapshot>(metaKey(topicId));

    await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: `正在更新「${title}」…` },
      async () => {
        await this.api.updatePost(postId, raw);

        const titleChanged = !previous || previous.title !== title;
        const categoryChanged =
          form.categoryId !== undefined && (!previous || previous.categoryId !== form.categoryId);
        const tagsChanged = !previous || JSON.stringify(previous.tags) !== JSON.stringify(form.tags);

        if (!previous || titleChanged || categoryChanged || tagsChanged) {
          await this.api.updateTopic(topicId, { title, categoryId: form.categoryId, tags: form.tags });
        }

        await this.context.workspaceState.update(metaKey(topicId), {
          title,
          categoryId: form.categoryId ?? previous?.categoryId,
          tags: form.tags,
        } satisfies TopicMetaSnapshot);
      },
    );

    const updates: Record<string, unknown> = { title, tags: form.tags };
    if (form.categoryId) {
      updates.category_id = form.categoryId;
    }
    if (tempDraft) {
      await deleteTempDraft(this.context, document, this.log);
    } else {
      await this.writeBack(document, updates);
      await this.rewriteImages(document, prepared.replacements);
      await this.cleanupImages(document);
      await this.clearPublishAt(document);
    }

    const url =
      typeof parsed.data.url === 'string' && parsed.data.url
        ? parsed.data.url
        : `${getSiteUrl()}/t/${topicId}`;
    this.log(`已更新主题 topic=${topicId}`);
    void this.notify('主题已更新', url);
  }

  private async publishReply(document: vscode.TextDocument, replyTo: number): Promise<boolean> {
    if (this.replySubmitting) {
      await vscode.window.showInformationMessage('回复正在发布，请稍候');
      return false;
    }
    this.replySubmitting = true;
    try {
      if (!(await ensureLoggedIn(this.auth))) {
        return false;
      }

      let parsed;
      try {
        parsed = parseFrontmatter(document.getText());
      } catch (error) {
        await vscode.window.showErrorMessage(error instanceof Error ? error.message : String(error));
        return false;
      }
      const body = parsed.body.replace(/\r\n/g, '\n');
      if (!body.trim()) {
        await vscode.window.showErrorMessage('正文为空，无法发布');
        return false;
      }
      const tempDraft = isTempDraft(this.context, document.uri);
      const prepared = await prepareAttachmentsForPublish(document, body, this.api, this.context.workspaceState, this.log);
      const raw = prepared.raw.trimEnd();
      if (!raw.trim()) {
        await vscode.window.showErrorMessage('正文为空，无法发布');
        return false;
      }

      const postId = toPositiveInt(parsed.data.post_id);
      const replyToPostNumber = toPositiveInt(parsed.data.reply_to_post_number);
      if (!postId) {
        const created = await vscode.window.withProgress(
          { location: vscode.ProgressLocation.Notification, title: '正在发布回复…' },
          () => this.api.createReply({ topicId: replyTo, raw, replyToPostNumber }),
        );

        if (tempDraft) {
          await deleteTempDraft(this.context, document, this.log);
        } else {
          await this.writeBack(document, { post_id: created.postId, url: created.url }, `post_id=${created.postId}`);
          await this.rewriteImages(document, prepared.replacements);
          await this.cleanupImages(document);
          await this.clearPublishAt(document);
        }

        this.log(`已发布回复 topic=${replyTo} post=${created.postId}`);
        void this.notify('回复已发布', created.url);
        this.replyPublishedHandler?.(replyTo, created.postNumber);
        return true;
      }

      await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Notification, title: '正在更新回复…' },
        () => this.api.updatePost(postId, raw),
      );
      if (tempDraft) {
        await deleteTempDraft(this.context, document, this.log);
      } else {
        await this.rewriteImages(document, prepared.replacements);
        await this.cleanupImages(document);
        await this.clearPublishAt(document);
      }

      const url =
        typeof parsed.data.url === 'string' && parsed.data.url
          ? parsed.data.url
          : `${getSiteUrl()}/t/${replyTo}`;
      this.log(`已更新回复 topic=${replyTo} post=${postId}`);
      void this.notify('回复已更新', url);
      this.replyPublishedHandler?.(replyTo);
      return true;
    } catch (error) {
      await showApiError(error, this.auth, this.log);
      return false;
    } finally {
      this.replySubmitting = false;
    }
  }

  private async writeBack(
    document: vscode.TextDocument,
    updates: Record<string, unknown>,
    hint?: string,
  ): Promise<void> {
    try {
      await writeFrontmatter(document, updates, ['shuiyuan']);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.log(`写回 frontmatter 失败：${message}`);
      await vscode.window.showErrorMessage(
        `已提交，但无法写回本地文件：${message}${hint ? `。请手动补充 ${hint}` : ''}`,
      );
    }
  }

  private async rewriteImages(document: vscode.TextDocument, replacements: Map<string, string>): Promise<void> {
    if (replacements.size === 0 || document.isClosed) {
      return;
    }
    try {
      const count = await rewriteLocalAttachmentLinks(document, replacements);
      if (count > 0) {
        this.log(`已将 ${count} 处本地图片/文件链接改写为 upload://`);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.log(`改写本地图片/文件链接失败：${message}`);
      await vscode.window.showErrorMessage(
        `已提交，但无法改写本地图片/文件链接：${message}。可稍后再次发布/更新，已上传的图片与文件不会重复上传。`,
      );
    }
  }

  private async cleanupImages(document: vscode.TextDocument): Promise<void> {
    if (document.isClosed) {
      return;
    }
    try {
      const count = await cleanupUnreferencedAttachments(document, this.log);
      if (count > 0) {
        this.log(`已清理 ${count} 个未被引用的图片/文件（移入回收站）`);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.log(`清理未被引用的图片/文件失败：${message}`);
    }
  }

  private async clearPublishAt(document: vscode.TextDocument): Promise<void> {
    if (document.isClosed) {
      return;
    }
    try {
      const parsed = parseFrontmatter(document.getText());
      if (parsed.data.publish_at === undefined) {
        return;
      }
      await writeFrontmatter(document, {}, ['publish_at']);
      this.log('已取消文件中剩余的定时发布标记');
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.log(`清除定时发布标记失败：${message}`);
    }
  }

  private async notify(message: string, url: string): Promise<void> {
    const choice = await vscode.window.showInformationMessage(message, '打开帖子', '复制链接');
    if (choice === '打开帖子') {
      if (!(await openExternalLink(url))) {
        this.log(`帖子链接协议不受支持，未打开：${url}`);
      }
    } else if (choice === '复制链接') {
      await vscode.env.clipboard.writeText(url);
    }
  }
}

export function computePublishDefaults(
  document: vscode.TextDocument,
  data: Record<string, unknown>,
  body: string,
  categories: CategoryChoice[],
): { title: string; categoryId?: number; tags: string[] } {
  const frontmatterTitle = typeof data.title === 'string' ? data.title.trim() : '';
  const heading = /^[ \t]*#[ \t]+(.+?)[ \t]*$/m.exec(body)?.[1]?.trim() ?? '';
  const fileName = path.basename(document.fileName).replace(/\.(shuiyuan|md)$/i, '');
  const title = frontmatterTitle || heading || fileName;

  const tags = normalizeTags(data.tags);

  let categoryId = toPositiveInt(data.category_id);
  if (!categoryId && typeof data.category === 'string') {
    const name = data.category.trim();
    categoryId = categories.find((category) => category.label === name || category.name === name)?.id;
  }
  if (!categoryId) {
    const fallback = getDefaultCategory();
    if (fallback) {
      const byId = Number(fallback);
      categoryId = (
        Number.isFinite(byId)
          ? categories.find((category) => category.id === byId)
          : categories.find((category) => category.label === fallback || category.name === fallback)
      )?.id;
    }
  }

  return { title, categoryId, tags };
}

function metaKey(topicId: number): string {
  return `shuiyuan.topicMeta.${topicId}`;
}

function toPositiveInt(value: unknown): number | undefined {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

function normalizeTags(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.map((item) => String(item).trim()).filter(Boolean);
  }
  if (typeof value === 'string') {
    return value
      .split(/[,，]/)
      .map((item) => item.trim())
      .filter(Boolean);
  }
  return [];
}
