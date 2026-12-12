import * as path from 'node:path';
import * as vscode from 'vscode';
import {
  FILE_FOLDER,
  IMAGE_FOLDER,
  IMAGE_MIME_BY_EXTENSION,
  MAX_FILE_BYTES,
  MAX_IMAGE_BYTES,
  copyIntoPostFolder,
  encodeDestination,
} from './localImages';
import { isPostFile } from './postFile';

export async function insertImageCommand(): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    await vscode.window.showWarningMessage('请先打开一个 .shuiyuan 帖子文件');
    return;
  }
  if (!(await isPostFile(editor.document))) {
    await vscode.window.showWarningMessage('当前文件不是水源帖子（.shuiyuan）');
    return;
  }

  const picked = await vscode.window.showOpenDialog({
    title: '选择要插入的图片',
    canSelectMany: false,
    openLabel: '插入',
    filters: {
      图片: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'],
      所有文件: ['*'],
    },
  });
  if (!picked || picked.length === 0) {
    return;
  }

  const source = picked[0];
  const extension = path.extname(source.fsPath).slice(1).toLowerCase();
  if (!IMAGE_MIME_BY_EXTENSION[extension]) {
    await vscode.window.showErrorMessage('仅支持 png/jpg/jpeg/gif/webp/svg 格式的图片');
    return;
  }

  let size = 0;
  try {
    size = (await vscode.workspace.fs.stat(source)).size;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await vscode.window.showErrorMessage(`读取图片失败：${message}`);
    return;
  }
  if (size > MAX_IMAGE_BYTES) {
    await vscode.window.showErrorMessage('图片超过 25MB，无法插入');
    return;
  }

  let inserted;
  try {
    inserted = await copyIntoPostFolder(source, editor.document.uri, IMAGE_FOLDER);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await vscode.window.showErrorMessage(`复制图片失败：${message}`);
    return;
  }

  const alt = inserted.fileName.replace(/\.[^.]+$/, '').replace(/[[\]]/g, '');
  const markdown = `![${alt}](${encodeDestination(inserted.relativePath)})`;
  if (!(await editor.edit((builder) => builder.insert(editor.selection.active, markdown)))) {
    await vscode.window.showErrorMessage('插入图片链接失败，请重试');
    return;
  }
  await vscode.window.showInformationMessage(`已插入图片 ${inserted.relativePath}（发布时自动上传）`);
}

export async function insertFileCommand(): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    await vscode.window.showWarningMessage('请先打开一个 .shuiyuan 帖子文件');
    return;
  }
  if (!(await isPostFile(editor.document))) {
    await vscode.window.showWarningMessage('当前文件不是水源帖子（.shuiyuan）');
    return;
  }

  const picked = await vscode.window.showOpenDialog({
    title: '选择要插入的文件',
    canSelectMany: false,
    openLabel: '插入',
    filters: {
      所有文件: ['*'],
    },
  });
  if (!picked || picked.length === 0) {
    return;
  }

  const source = picked[0];
  let size = 0;
  try {
    size = (await vscode.workspace.fs.stat(source)).size;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await vscode.window.showErrorMessage(`读取文件失败：${message}`);
    return;
  }
  if (size > MAX_FILE_BYTES) {
    await vscode.window.showErrorMessage('文件超过 25MB，无法插入');
    return;
  }

  let inserted;
  try {
    inserted = await copyIntoPostFolder(source, editor.document.uri, FILE_FOLDER);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await vscode.window.showErrorMessage(`复制文件失败：${message}`);
    return;
  }

  const label = inserted.fileName.replace(/[[\]]/g, '');
  const markdown = `[${label}](${encodeDestination(inserted.relativePath)})`;
  if (!(await editor.edit((builder) => builder.insert(editor.selection.active, markdown)))) {
    await vscode.window.showErrorMessage('插入文件链接失败，请重试');
    return;
  }
  await vscode.window.showInformationMessage(`已插入文件 ${inserted.relativePath}（发布时自动上传）`);
}
