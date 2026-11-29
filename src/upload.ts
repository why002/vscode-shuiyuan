import * as vscode from 'vscode';
import { DiscourseApi } from './api';
import { AuthService, ensureLoggedIn } from './auth';
import { showApiError } from './errors';

const MIME_BY_EXTENSION: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
};

const MAX_BYTES = 25 * 1024 * 1024;

export async function uploadImageCommand(auth: AuthService, api: DiscourseApi, log: (message: string) => void): Promise<void> {
  if (!(await ensureLoggedIn(auth))) {
    return;
  }

  const picked = await vscode.window.showOpenDialog({
    title: '选择要上传到水源的图片',
    canSelectMany: false,
    openLabel: '上传',
    filters: {
      图片: ['png', 'jpg', 'jpeg', 'gif', 'webp'],
      所有文件: ['*'],
    },
  });
  if (!picked || picked.length === 0) {
    return;
  }

  const uri = picked[0];
  const stat = await vscode.workspace.fs.stat(uri);
  if (stat.size > MAX_BYTES) {
    await vscode.window.showErrorMessage('图片超过 25MB，无法上传');
    return;
  }

  const bytes = await vscode.workspace.fs.readFile(uri);
  const extension = (uri.path.split('.').pop() ?? '').toLowerCase();
  const mime = MIME_BY_EXTENSION[extension] ?? 'application/octet-stream';
  const fileName = uri.path.split('/').pop() || 'image';

  let result;
  try {
    result = await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: '正在上传图片到水源…' },
      () => api.uploadImage(bytes, fileName, mime),
    );
  } catch (error) {
    await showApiError(error, auth, log);
    return;
  }

  const alt = fileName.replace(/\.[^.]+$/, '').replace(/[[\]]/g, '');
  const markdown = `![${alt}](${result.shortUrl})`;

  const editor = vscode.window.activeTextEditor;
  const target = editor?.document;
  const isPost = !!target && (target.languageId === 'shuiyuan' || target.fileName.toLowerCase().endsWith('.shuiyuan'));
  if (editor && isPost) {
    await editor.edit((builder) => builder.insert(editor.selection.active, markdown));
    await vscode.window.showInformationMessage('图片已上传并插入链接');
  } else {
    await vscode.env.clipboard.writeText(markdown);
    await vscode.window.showInformationMessage('图片已上传，图片链接已复制到剪贴板');
  }
}
