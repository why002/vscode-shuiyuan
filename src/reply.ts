import * as path from 'node:path';
import * as vscode from 'vscode';
import { DiscourseApi } from './api';
import { AuthService, ensureLoggedIn } from './auth';
import { getSiteUrl } from './config';
import { showApiError } from './errors';
import { parseFrontmatter, writeFrontmatter } from './frontmatter';
import { createReplyFile, hasPostLinkage, isPostFile } from './postFile';
import { parseTopicIdInput } from './topicLink';

interface DraftCandidate {
  document: vscode.TextDocument;
  body: string;
}

export async function replyToTopicCommand(
  auth: AuthService,
  api: DiscourseApi,
  log: (message: string) => void,
  publish: (uri: vscode.Uri) => Promise<void>,
): Promise<void> {
  if (!(await ensureLoggedIn(auth))) {
    return;
  }

  const draft = await unlinkedDraft();

  const input = await vscode.window.showInputBox({
    title: '回复水源主题',
    prompt: draft
      ? '粘贴要回复的主题链接或 ID，确认后把当前文件作为回帖'
      : '粘贴要回复的主题链接或 ID，随后会创建回复草稿',
    placeHolder: 'https://shuiyuan.sjtu.edu.cn/t/12345 或 12345',
    value: await prefillTopicLink(),
  });
  if (!input?.trim()) {
    return;
  }

  try {
    const topicId = await parseTopicIdInput(api, input.trim());
    if (!topicId) {
      await vscode.window.showErrorMessage('无法识别主题 ID');
      return;
    }
    const meta = await api.getTopic(topicId);
    const title = meta.title.trim() || `主题 ${topicId}`;

    const choice = await vscode.window.showInformationMessage(
      `是否回复到「${title}」？`,
      { modal: true },
      '确定',
    );
    if (choice !== '确定') {
      return;
    }

    const target = draft && !draft.document.isClosed ? draft : undefined;
    if (target) {
      const updates: Record<string, unknown> = {};
      if (meta.title.trim()) {
        updates.topic_title = meta.title.trim();
      }
      updates.reply_to = topicId;
      try {
        await writeFrontmatter(target.document, updates);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        log(`写入 reply_to 失败：${message}`);
        await vscode.window.showErrorMessage(`无法把当前文件改为回复草稿：${message}`);
        return;
      }
      await vscode.window.showTextDocument(target.document);
      log(`已将当前文件标记为回复草稿 topic=${topicId}`);
      if (target.body.trim()) {
        await publish(target.document.uri);
      } else {
        const fileName = path.basename(target.document.fileName);
        await vscode.window.showInformationMessage(
          `已将「${fileName}」改为回复「${title}」的草稿。写好后按 Ctrl+Alt+P 发布回复。`,
        );
      }
      return;
    }

    await createReplyFile(topicId, meta.title);
    log(`已创建回复草稿 topic=${topicId}`);
    await vscode.window.showInformationMessage(
      `回复草稿已创建：回复「${title}」。写好后按 Ctrl+Alt+P 发布回复。`,
    );
  } catch (error) {
    await showApiError(error, auth, log);
  }
}

async function unlinkedDraft(): Promise<DraftCandidate | undefined> {
  const editor = vscode.window.activeTextEditor;
  if (!editor || !(await isPostFile(editor.document))) {
    return undefined;
  }
  let parsed;
  try {
    parsed = parseFrontmatter(editor.document.getText());
  } catch {
    return undefined;
  }
  return hasPostLinkage(parsed.data) ? undefined : { document: editor.document, body: parsed.body };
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
