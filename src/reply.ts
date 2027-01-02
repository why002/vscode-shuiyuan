import * as path from 'node:path';
import * as vscode from 'vscode';
import { DiscourseApi } from './api';
import { AuthService, ensureLoggedIn } from './auth';
import { getSiteUrl } from './config';
import { showApiError } from './errors';
import { parseFrontmatter, writeFrontmatter } from './frontmatter';
import { createReplyFile, hasPostLinkage, isPostFile } from './postFile';
import { createTempReplyFile } from './tempDrafts';
import { parseTopicIdInput } from './topicLink';

interface DraftCandidate {
  document: vscode.TextDocument;
  body: string;
}

interface ReplyTarget {
  topicId: number;
  title: string;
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

  try {
    const target = await promptReplyTarget(api, {
      title: '回复水源主题',
      prompt: draft
        ? '粘贴要回复的主题链接或 ID，确认后把当前文件作为回帖'
        : '粘贴要回复的主题链接或 ID，随后会创建回复草稿',
    });
    if (!target) {
      return;
    }
    const { topicId, title } = target;
    const display = title || `主题 ${topicId}`;

    const active = draft && !draft.document.isClosed ? draft : undefined;
    if (active) {
      const updates: Record<string, unknown> = {};
      if (title) {
        updates.topic_title = title;
      }
      updates.reply_to = topicId;
      try {
        await writeFrontmatter(active.document, updates);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        log(`写入 reply_to 失败：${message}`);
        await vscode.window.showErrorMessage(`无法把当前文件改为回复草稿：${message}`);
        return;
      }
      await vscode.window.showTextDocument(active.document);
      log(`已将当前文件标记为回复草稿 topic=${topicId}`);
      if (active.body.trim()) {
        await publish(active.document.uri);
      } else {
        const fileName = path.basename(active.document.fileName);
        await vscode.window.showInformationMessage(
          `已将「${fileName}」改为回复「${display}」的草稿。写好后按 Ctrl+Alt+P 发布回复。`,
        );
      }
      return;
    }

    await createReplyFile(topicId, title);
    log(`已创建回复草稿 topic=${topicId}`);
    await vscode.window.showInformationMessage(
      `回复草稿已创建：回复「${display}」。写好后按 Ctrl+Alt+P 发布回复。`,
    );
  } catch (error) {
    await showApiError(error, auth, log);
  }
}

export async function tempReplyToTopicCommand(
  context: vscode.ExtensionContext,
  auth: AuthService,
  api: DiscourseApi,
  log: (message: string) => void,
): Promise<void> {
  if (!(await ensureLoggedIn(auth))) {
    return;
  }

  try {
    const target = await promptReplyTarget(api, {
      title: '临时回复水源主题',
      prompt: '粘贴要回复的主题链接或 ID，随后创建临时回复草稿（发布成功后自动删除）',
    });
    if (!target) {
      return;
    }
    const { topicId, title } = target;
    await createTempReplyFile(context, topicId, title);
    log(`已创建临时回复草稿 topic=${topicId}`);
    await vscode.window.showInformationMessage(
      `临时回复草稿已创建：回复「${title || `主题 ${topicId}`}」。写好后按 Ctrl+Alt+P 发布，成功后草稿会自动删除。`,
    );
  } catch (error) {
    await showApiError(error, auth, log);
  }
}

export async function promptReplyTarget(
  api: DiscourseApi,
  prompt: { title: string; prompt: string },
): Promise<ReplyTarget | undefined> {
  const input = await vscode.window.showInputBox({
    ...prompt,
    placeHolder: 'https://shuiyuan.sjtu.edu.cn/t/12345 或 12345',
    value: await prefillTopicLink(),
  });
  if (!input?.trim()) {
    return undefined;
  }
  const topicId = await parseTopicIdInput(api, input.trim());
  if (!topicId) {
    await vscode.window.showErrorMessage('无法识别主题 ID');
    return undefined;
  }
  const title = (await api.getTopic(topicId)).title.trim();
  const choice = await vscode.window.showInformationMessage(
    `是否回复到「${title || `主题 ${topicId}`}」？`,
    { modal: true },
    '确定',
  );
  return choice === '确定' ? { topicId, title } : undefined;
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
