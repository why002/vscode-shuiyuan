import * as vscode from 'vscode';
import { getPostsFolder } from './config';
import { parseFrontmatter } from './frontmatter';

export async function isPostFile(document: vscode.TextDocument): Promise<boolean> {
  if (document.uri.scheme !== 'file') {
    return false;
  }
  return document.languageId === 'shuiyuan' || document.fileName.toLowerCase().endsWith('.shuiyuan');
}

export async function resolveDocument(arg?: unknown): Promise<vscode.TextDocument | undefined> {
  if (arg instanceof vscode.Uri) {
    try {
      return await vscode.workspace.openTextDocument(arg);
    } catch {
      return undefined;
    }
  }
  return vscode.window.activeTextEditor?.document;
}

export async function createNewTopicFile(fileName: string): Promise<vscode.TextDocument> {
  const folder = vscode.workspace.workspaceFolders?.[0];
  if (!folder) {
    throw new Error('请先打开一个工作区文件夹，再新建主题');
  }
  const postsFolder = getPostsFolder();
  const directory = vscode.Uri.joinPath(folder.uri, postsFolder);
  await vscode.workspace.fs.createDirectory(directory);

  const baseName = sanitizeFileName(fileName);
  const uniqueName = await uniqueFileName(directory, baseName);
  const fileUri = vscode.Uri.joinPath(directory, `${uniqueName}.shuiyuan`);

  const content = ['---', 'shuiyuan: true', '---', '', ''].join('\n');
  await vscode.workspace.fs.writeFile(fileUri, new TextEncoder().encode(content));

  const document = await vscode.workspace.openTextDocument(fileUri);
  const editor = await vscode.window.showTextDocument(document);
  const end = document.lineAt(document.lineCount - 1).range.end;
  editor.selection = new vscode.Selection(end, end);
  return document;
}

export async function findFileByTopicId(topicId: number): Promise<vscode.Uri | undefined> {
  const folder = vscode.workspace.workspaceFolders?.[0];
  if (!folder) {
    return undefined;
  }
  const directory = vscode.Uri.joinPath(folder.uri, getPostsFolder());
  let files: vscode.Uri[] = [];
  try {
    files = await vscode.workspace.findFiles(new vscode.RelativePattern(directory, '**/*.shuiyuan'));
  } catch {
    return undefined;
  }
  for (const file of files) {
    try {
      const document = await vscode.workspace.openTextDocument(file);
      const { data } = parseFrontmatter(document.getText());
      if (Number(data.topic_id) === topicId) {
        return file;
      }
    } catch {
      // 忽略无法解析的文件
    }
  }
  return undefined;
}

export function sanitizeFileName(title: string): string {
  let name = title
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/g, '');
  if (!name) {
    name = '未命名主题';
  }
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(name)) {
    name = `_${name}`;
  }
  if (name.length > 60) {
    name = name.slice(0, 60).trim();
  }
  return name;
}

async function uniqueFileName(directory: vscode.Uri, baseName: string): Promise<string> {
  let candidate = baseName;
  let index = 2;
  while (await fileExists(vscode.Uri.joinPath(directory, `${candidate}.shuiyuan`))) {
    candidate = `${baseName}-${index}`;
    index += 1;
  }
  return candidate;
}

async function fileExists(uri: vscode.Uri): Promise<boolean> {
  try {
    await vscode.workspace.fs.stat(uri);
    return true;
  } catch {
    return false;
  }
}
