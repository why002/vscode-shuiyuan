import * as crypto from 'node:crypto';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { buildFrontmatter } from './frontmatter';
import { sanitizeFileName } from './postFile';

const TEMP_ROOT = 'temp-drafts';

export function getTempDraftsRoot(context: vscode.ExtensionContext): vscode.Uri {
  // globalStorageUri 是 vscode-userdata: 协议，直接打开会得到 vscode-userdata 文档，
  // 而帖子相关功能只认 file:，因此转换为 file: URI 再使用
  return vscode.Uri.file(path.join(context.globalStorageUri.fsPath, TEMP_ROOT));
}

function normalizePath(value: string): string {
  const resolved = path.resolve(value);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

export function isTempDraft(context: vscode.ExtensionContext, uri: vscode.Uri): boolean {
  if (uri.scheme !== 'file' && uri.scheme !== 'vscode-userdata') {
    return false;
  }
  const relative = path.relative(normalizePath(getTempDraftsRoot(context).fsPath), normalizePath(uri.fsPath));
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
}

export async function createTempTopicFile(
  context: vscode.ExtensionContext,
  title: string,
): Promise<vscode.TextDocument> {
  const trimmed = title.trim();
  const content = trimmed ? buildFrontmatter({ title: trimmed }) : '';
  return createTempDraftFile(context, trimmed, content);
}

export async function createTempReplyFile(
  context: vscode.ExtensionContext,
  topicId: number,
  topicTitle: string,
  replyToPostNumber?: number,
  viewColumn?: vscode.ViewColumn,
): Promise<vscode.TextDocument> {
  const title = topicTitle.trim();
  const data: Record<string, unknown> = {};
  if (title) {
    data.topic_title = title;
  }
  data.reply_to = topicId;
  if (replyToPostNumber) {
    data.reply_to_post_number = replyToPostNumber;
  }
  const base = title || `主题-${topicId}`;
  const suffix = replyToPostNumber ? `-回复-${replyToPostNumber}楼` : '-回复';
  return createTempDraftFile(context, `${base}${suffix}`, buildFrontmatter(data), viewColumn);
}

async function createTempDraftFile(
  context: vscode.ExtensionContext,
  fileName: string,
  content: string,
  viewColumn?: vscode.ViewColumn,
): Promise<vscode.TextDocument> {
  const draftDir = vscode.Uri.joinPath(
    getTempDraftsRoot(context),
    `${Date.now().toString(36)}-${crypto.randomUUID().slice(0, 8)}`,
  );
  await vscode.workspace.fs.createDirectory(draftDir);
  const fileUri = vscode.Uri.joinPath(draftDir, `${sanitizeFileName(fileName)}.shuiyuan`);
  await vscode.workspace.fs.writeFile(fileUri, new TextEncoder().encode(content));

  const document = await vscode.workspace.openTextDocument(fileUri);
  const editor = await vscode.window.showTextDocument(document, { viewColumn, preview: false });
  const end = document.lineAt(document.lineCount - 1).range.end;
  editor.selection = new vscode.Selection(end, end);
  return document;
}

export async function deleteTempDraft(
  context: vscode.ExtensionContext,
  document: vscode.TextDocument,
  log: (message: string) => void,
): Promise<void> {
  if (!isTempDraft(context, document.uri)) {
    return;
  }
  const draftDir = vscode.Uri.file(path.dirname(document.uri.fsPath));
  try {
    if (document.isDirty) {
      await document.save();
    }
  } catch {
    // 内容已发布，保存失败不影响删除
  }
  await closeTabs(document.uri);
  try {
    await vscode.workspace.fs.delete(draftDir, { recursive: true, useTrash: false });
    log(`已删除临时草稿：${path.basename(document.fileName)}`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    log(`删除临时草稿失败：${message}`);
    await vscode.window.showWarningMessage(`已发布，但临时草稿删除失败：${message}`);
  }
}

async function closeTabs(uri: vscode.Uri): Promise<void> {
  const tabs: vscode.Tab[] = [];
  for (const group of vscode.window.tabGroups.all) {
    for (const tab of group.tabs) {
      if (tab.input instanceof vscode.TabInputText && tab.input.uri.toString() === uri.toString()) {
        tabs.push(tab);
      }
    }
  }
  for (const tab of tabs) {
    await vscode.window.tabGroups.close(tab);
  }
}
