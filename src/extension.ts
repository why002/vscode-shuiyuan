import * as vscode from 'vscode';
import { DiscourseApi } from './api';
import { AuthService, ensureLoggedIn } from './auth';
import { registerBbcodeCompletion } from './bbcodeCompletion';
import { showBbcodeHelp } from './bbcodeHelp';
import { getSiteUrl } from './config';
import { downloadUploadedImagesCommand } from './downloadUploads';
import { EmojiPanel } from './emojiPanel';
import { registerEmojiCompletion } from './emojiCompletion';
import { showApiError } from './errors';
import { registerHashtagCompletion } from './hashtagCompletion';
import { registerHtmlCompletion } from './htmlCompletion';
import { ShuiyuanImageDropProvider } from './imageDrop';
import { registerImagePasteProvider } from './imagePaste';
import { registerImagePathCompletion } from './imagePathCompletion';
import { registerLatexCompletion } from './latexCompletion';
import { parseFrontmatter, writeFrontmatter } from './frontmatter';
import { createNewTopicFile, hasPostLinkage, isPostFile, resolveDocument } from './postFile';
import { openExternalLink } from './openLink';
import { PreviewManager } from './preview';
import { Publisher } from './publish';
import { Puller } from './pull';
import { replyToTopicCommand, tempReplyToTopicCommand } from './reply';
import { PublishScheduler, ScheduleKind } from './schedule';
import { StatusBar } from './statusBar';
import { registerTagHighlight } from './tagHighlight';
import { createTempTopicFile } from './tempDrafts';
import { TopicReader } from './topicReader';
import { insertFileCommand, insertImageCommand } from './upload';

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const output = vscode.window.createOutputChannel('水源');
  const log = (message: string) => output.appendLine(`[${new Date().toLocaleTimeString()}] ${message}`);
  context.subscriptions.push(output);
  log('水源扩展已启动');

  const refreshContext = async (): Promise<void> => {
    const editor = vscode.window.activeTextEditor;
    let isPost = false;
    let linked = false;
    let unpublishedReply = false;
    let scheduled = false;
    if (editor) {
      try {
        isPost = await isPostFile(editor.document);
        if (isPost) {
          const data = parseFrontmatter(editor.document.getText()).data;
          linked = hasPostLinkage(data);
          scheduled = data.publish_at !== undefined && data.publish_at !== null;
          const replyTo = Number(data.reply_to);
          const postId = Number(data.post_id);
          unpublishedReply =
            Number.isFinite(replyTo) && replyTo > 0 && !(Number.isFinite(postId) && postId > 0);
        }
      } catch {
        isPost = false;
        linked = false;
        unpublishedReply = false;
        scheduled = false;
      }
    }
    await vscode.commands.executeCommand('setContext', 'shuiyuan.isPostFile', isPost);
    await vscode.commands.executeCommand('setContext', 'shuiyuan.hasLinkedPost', linked);
    await vscode.commands.executeCommand('setContext', 'shuiyuan.isUnpublishedReply', unpublishedReply);
    await vscode.commands.executeCommand('setContext', 'shuiyuan.isScheduled', scheduled);
  };
  await refreshContext();

  const auth = new AuthService(context, log);
  await auth.initialize();
  const api = new DiscourseApi(getSiteUrl, auth, log);
  const publisher = new Publisher(context, auth, api, log);
  const scheduler = new PublishScheduler(context, auth, api, publisher, log);
  const puller = new Puller(context, auth, api, log);
  const preview = new PreviewManager(context, api, auth, log);
  const topicReader = new TopicReader(context, auth, api, log);
  const emojiPanel = new EmojiPanel(context, auth, api, log);
  publisher.setReplyPublishedHandler((topicId, postNumber) => {
    void topicReader.onReplyPublished(topicId, postNumber);
  });

  const statusBar = new StatusBar();
  statusBar.update(auth.state());
  context.subscriptions.push(
    auth,
    statusBar,
    auth.onDidChange((state) => {
      statusBar.update(state);
      void preview.onAuthChanged();
    }),
    registerEmojiCompletion(api, auth, log),
    registerHashtagCompletion(api, auth, log),
    registerBbcodeCompletion(),
    registerHtmlCompletion(),
    registerImagePathCompletion(),
    registerLatexCompletion(),
    registerTagHighlight(),
    vscode.languages.registerDocumentDropEditProvider(
      { language: 'shuiyuan' },
      new ShuiyuanImageDropProvider(),
    ),
    registerImagePasteProvider(),
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('shuiyuan.login', async () => {
      try {
        await auth.login();
      } catch {
        // 登录流程内部已提示错误
      }
    }),
    vscode.commands.registerCommand('shuiyuan.logout', async () => {
      if (!auth.isLoggedIn) {
        await vscode.window.showInformationMessage('当前未登录水源');
        return;
      }
      const choice = await vscode.window.showWarningMessage('确定要退出水源登录吗？', { modal: true }, '退出');
      if (choice !== '退出') {
        return;
      }
      await api.revokeKey();
      await auth.clear();
      await vscode.window.showInformationMessage('已退出水源登录');
    }),
    vscode.commands.registerCommand('shuiyuan.newTopic', () => newTopicCommand()),
    vscode.commands.registerCommand('shuiyuan.tempNewTopic', () => tempNewTopicCommand(context)),
    vscode.commands.registerCommand('shuiyuan.replyTopic', () =>
      replyToTopicCommand(auth, api, log, (uri) => publisher.publish(uri)),
    ),
    vscode.commands.registerCommand('shuiyuan.tempReply', () =>
      tempReplyToTopicCommand(context, auth, api, log),
    ),
    vscode.commands.registerCommand('shuiyuan.publish', (arg?: unknown) => publisher.publish(arg)),
    vscode.commands.registerCommand('shuiyuan.publishReply', (arg?: unknown) => publisher.publish(arg)),
    vscode.commands.registerCommand('shuiyuan.editPost', (arg?: unknown) => publisher.publish(arg)),
    vscode.commands.registerCommand('shuiyuan.schedulePublish', (arg?: unknown) => scheduler.scheduleCommand(arg)),
    vscode.commands.registerCommand('shuiyuan.cancelScheduledPublish', (arg?: unknown) => scheduler.cancelCommand(arg)),
    vscode.commands.registerCommand('shuiyuan.listScheduledPublish', () => scheduler.listCommand()),
    vscode.commands.registerCommand('shuiyuan.preview', (arg?: unknown) => preview.show(arg)),
    vscode.commands.registerCommand('shuiyuan.pullMine', () => puller.pullMine()),
    vscode.commands.registerCommand('shuiyuan.pullFromLink', () => puller.pullFromLink()),
    vscode.commands.registerCommand('shuiyuan.browseTopic', () => topicReader.show()),
    vscode.commands.registerCommand('shuiyuan.insertEmoji', () => emojiPanel.show()),
    vscode.commands.registerCommand('shuiyuan.uploadImage', () => insertImageCommand()),
    vscode.commands.registerCommand('shuiyuan.insertFile', () => insertFileCommand()),
    vscode.commands.registerCommand('shuiyuan.downloadUploadImages', () =>
      downloadUploadedImagesCommand(api, auth, log),
    ),
    vscode.commands.registerCommand('shuiyuan.selectCategory', () => selectCategoryCommand(auth, api, log)),
    vscode.commands.registerCommand('shuiyuan.bbcodeHelp', () => showBbcodeHelp(context)),
    vscode.commands.registerCommand('shuiyuan.openInBrowser', () => openTopicInBrowser()),
    vscode.commands.registerCommand('shuiyuan.statusMenu', () => showStatusMenu(auth, scheduler)),
  );

  context.subscriptions.push(
    vscode.window.onDidChangeActiveTextEditor((editor) => {
      void refreshContext();
      void preview.onActiveEditorChanged(editor);
    }),
    vscode.window.onDidChangeTextEditorSelection((event) => preview.onEditorSelectionChanged(event)),
    vscode.window.onDidChangeWindowState(() => void refreshContext()),
    vscode.window.onDidChangeVisibleTextEditors(() => void refreshContext()),
    vscode.workspace.onDidOpenTextDocument(() => void refreshContext()),
    vscode.workspace.onDidChangeTextDocument((event) => {
      preview.onDocumentChanged(event.document);
      if (event.document === vscode.window.activeTextEditor?.document) {
        void refreshContext();
      }
    }),
    vscode.workspace.onDidSaveTextDocument((document) => {
      void refreshContext();
      preview.onDocumentSaved(document);
    }),
    vscode.workspace.onDidCloseTextDocument((document) => {
      void refreshContext();
      preview.onDocumentClosed(document);
    }),
    vscode.workspace.onDidChangeConfiguration(async (event) => {
      if (!event.affectsConfiguration('shuiyuan')) {
        return;
      }
      api.invalidateCaches();
      preview.resetEmojiCache();
      await auth.initialize();
      statusBar.update(auth.state());
      await refreshContext();
    }),
    preview,
    topicReader,
    emojiPanel,
    scheduler,
  );

  void scheduler.start();
  await refreshContext();
}

export function deactivate(): void {
  // 所有资源通过 context.subscriptions 释放
}

async function newTopicCommand(): Promise<void> {
  const name = await vscode.window.showInputBox({
    title: '新建水源帖子',
    prompt: '输入文件名（标题、分类、标签在发布设置里填写）',
    value: '新主题',
    validateInput: (value) => (value.trim() ? undefined : '文件名不能为空'),
  });
  if (!name?.trim()) {
    return;
  }

  try {
    await createNewTopicFile(name.trim());
    await vscode.window.showInformationMessage(
      '帖子文件已创建。写作完成后按 Ctrl+Alt+P 打开发布设置，填写标题、分类和标签。',
    );
  } catch (error) {
    await vscode.window.showErrorMessage(error instanceof Error ? error.message : String(error));
  }
}

async function tempNewTopicCommand(context: vscode.ExtensionContext): Promise<void> {
  const name = await vscode.window.showInputBox({
    title: '新建临时主题',
    prompt: '输入主题标题（发布时还可修改），发布成功后草稿会自动删除',
    value: '临时主题',
    validateInput: (value) => (value.trim() ? undefined : '标题不能为空'),
  });
  if (!name?.trim()) {
    return;
  }

  try {
    await createTempTopicFile(context, name.trim());
    await vscode.window.showInformationMessage(
      '临时主题草稿已创建。写好后按 Ctrl+Alt+P 打开发布设置，发布成功后草稿会自动删除。',
    );
  } catch (error) {
    await vscode.window.showErrorMessage(error instanceof Error ? error.message : String(error));
  }
}

async function selectCategoryCommand(auth: AuthService, api: DiscourseApi, log: (message: string) => void): Promise<void> {
  const document = await resolveDocument();
  if (!document) {
    await vscode.window.showWarningMessage('请先打开一个 .shuiyuan 帖子文件');
    return;
  }
  if (!(await isPostFile(document))) {
    await vscode.window.showWarningMessage('当前文件不是水源帖子（.shuiyuan）');
    return;
  }
  try {
    parseFrontmatter(document.getText());
  } catch (error) {
    await vscode.window.showErrorMessage(error instanceof Error ? error.message : String(error));
    return;
  }
  if (!(await ensureLoggedIn(auth))) {
    return;
  }

  try {
    const categories = await api.getCategories();
    if (categories.length === 0) {
      await vscode.window.showWarningMessage('没有可用的分类');
      return;
    }
    const pick = await vscode.window.showQuickPick(
      categories.map((category) => ({ label: category.label, description: `ID ${category.id}`, id: category.id })),
      { title: '选择分类', placeHolder: '写入当前文件的 frontmatter' },
    );
    if (!pick) {
      return;
    }
    await writeFrontmatter(document, { category_id: pick.id }, ['shuiyuan']);
    await vscode.window.showInformationMessage(`已设置分类：${pick.label}`);
  } catch (error) {
    await showApiError(error, auth, log);
  }
}

async function openTopicInBrowser(): Promise<void> {
  const document = await resolveDocument();
  if (!document) {
    await vscode.window.showWarningMessage('请先打开一个帖子文件');
    return;
  }
  let data: Record<string, unknown> = {};
  try {
    data = parseFrontmatter(document.getText()).data;
  } catch {
    data = {};
  }
  const url =
    typeof data.url === 'string' && data.url
      ? data.url
      : Number(data.topic_id) > 0
        ? `${getSiteUrl()}/t/${Number(data.topic_id)}`
        : Number(data.reply_to) > 0
          ? `${getSiteUrl()}/t/${Number(data.reply_to)}`
          : undefined;
  if (!url) {
    await vscode.window.showWarningMessage('当前文件还没有关联水源主题');
    return;
  }
  if (!(await openExternalLink(url))) {
    await vscode.window.showWarningMessage('帖子链接无效或协议不受支持，仅支持 http/https/mailto');
  }
}

async function showStatusMenu(auth: AuthService, scheduler: PublishScheduler): Promise<void> {
  interface MenuItem extends vscode.QuickPickItem {
    action: string;
  }

  const items: MenuItem[] = [];
  if (auth.isLoggedIn) {
    items.push({
      label: '$(sign-out) 退出登录',
      description: auth.getUsername() ?? '',
      action: 'shuiyuan.logout',
    });
  } else {
    items.push({ label: '$(sign-in) 登录水源', action: 'shuiyuan.login' });
  }
  items.push(
    { label: '$(new-file) 新建主题', action: 'shuiyuan.newTopic' },
    { label: '$(new-file) 新建临时主题', action: 'shuiyuan.tempNewTopic' },
    { label: '$(reply) 回复主题…', action: 'shuiyuan.replyTopic' },
    { label: '$(reply) 临时回复主题…', action: 'shuiyuan.tempReply' },
    { label: '$(cloud-upload) 发布 / 更新当前帖子', action: 'shuiyuan.publish' },
    { label: '$(clock) 定时发布…', action: 'schedulePublish' },
    { label: '$(clock) 查看定时发布…', action: 'shuiyuan.listScheduledPublish' },
    { label: '$(preview) 预览（水源渲染）', action: 'shuiyuan.preview' },
    { label: '$(smiley) 插入表情…', action: 'shuiyuan.insertEmoji' },
    { label: '$(file-media) 插入图片', action: 'shuiyuan.uploadImage' },
    { label: '$(file) 插入文件…', action: 'shuiyuan.insertFile' },
    { label: '$(cloud-download) 下载图片到本地（upload:// → image/）', action: 'shuiyuan.downloadUploadImages' },
    { label: '$(list-unordered) 拉取我的主题…', action: 'shuiyuan.pullMine' },
    { label: '$(link) 从链接/ID 拉取主题/回复…', action: 'shuiyuan.pullFromLink' },
    { label: '$(comment-discussion) 浏览水源主题…', action: 'shuiyuan.browseTopic' },
    { label: '$(symbol-namespace) 选择分类', action: 'shuiyuan.selectCategory' },
    { label: '$(book) BBCode 使用说明', action: 'shuiyuan.bbcodeHelp' },
    { label: '$(globe) 在浏览器打开主题', action: 'shuiyuan.openInBrowser' },
  );

  const pick = await vscode.window.showQuickPick(items, { title: '水源社区' });
  if (!pick) {
    return;
  }
  if (pick.action === 'schedulePublish') {
    interface KindItem extends vscode.QuickPickItem {
      targetKind: ScheduleKind;
    }
    const kind = await vscode.window.showQuickPick<KindItem>(
      [
        { label: '$(note) 定时发布主题帖', description: '新主题或更新已有主题', targetKind: 'topic' },
        { label: '$(reply) 定时发布回复贴', description: '回帖或更新已有回复', targetKind: 'reply' },
      ],
      { title: '定时发布', placeHolder: '选择要定时发布的内容类型' },
    );
    if (kind) {
      await scheduler.scheduleForKind(kind.targetKind);
    }
    return;
  }
  await vscode.commands.executeCommand(pick.action);
}
