import * as path from 'node:path';
import * as vscode from 'vscode';
import { isInsideCode, isInsideFrontmatter } from './completionContext';
import {
  IMAGE_FOLDER,
  IMAGE_MIME_BY_EXTENSION,
  MAX_IMAGE_BYTES,
  copyIntoPostFolder,
  encodeDestination,
} from './localImages';
import type { InsertedAttachment } from './localImages';

const COPY_COMMAND_ID = 'shuiyuan.copyCompletionImage';
const WORKSPACE_IMAGE_PATTERN = '**/*.{png,jpg,jpeg,gif,webp,svg}';
const WORKSPACE_IMAGE_EXCLUDE = '**/{node_modules,.git,dist,out,.vscode-test}/**';
const WORKSPACE_IMAGE_LIMIT = 200;

interface DestinationContext {
  startCharacter: number;
}

interface CopyArguments {
  documentUri: string;
  sourceUri: string;
  line: number;
  startCharacter: number;
  expected: string;
}

export function registerImagePathCompletion(): vscode.Disposable {
  const provider: vscode.CompletionItemProvider = {
    async provideCompletionItems(document, position, token) {
      if (document.uri.scheme !== 'file') {
        return undefined;
      }
      const context = readImageDestination(document, position);
      if (!context) {
        return undefined;
      }
      const range = new vscode.Range(
        position.line,
        context.startCharacter,
        position.line,
        position.character,
      );
      const docDir = path.dirname(document.uri.fsPath);
      const localFolder = path.join(docDir, IMAGE_FOLDER);
      const items: vscode.CompletionItem[] = [];
      const seen = new Set<string>();

      for (const name of await listLocalImages(localFolder)) {
        if (token.isCancellationRequested) {
          return undefined;
        }
        seen.add(pathKey(path.join(localFolder, name)));
        items.push(createLocalItem(name, `${IMAGE_FOLDER}/${name}`, range));
      }

      for (const uri of await listWorkspaceImages(seen, token)) {
        items.push(createWorkspaceItem(uri, document.uri, range));
      }

      if (items.length === 0) {
        return undefined;
      }
      return new vscode.CompletionList(items, false);
    },
  };

  return vscode.Disposable.from(
    vscode.languages.registerCompletionItemProvider({ language: 'shuiyuan' }, provider, '(', '/'),
    vscode.commands.registerCommand(COPY_COMMAND_ID, (args: CopyArguments) =>
      copyCompletionImage(args),
    ),
  );
}

function readImageDestination(
  document: vscode.TextDocument,
  position: vscode.Position,
): DestinationContext | undefined {
  const linePrefix = document.lineAt(position.line).text.slice(0, position.character);
  const match = /!\[[^\]\n]*\]\(([^()\s]*)$/.exec(linePrefix);
  if (!match) {
    return undefined;
  }
  const prefix = match[1];
  if (
    prefix.startsWith('#') ||
    prefix.startsWith('//') ||
    prefix.startsWith('<') ||
    /^[A-Za-z][A-Za-z0-9+.-]*:/.test(prefix) ||
    (match.index > 0 && linePrefix[match.index - 1] === '\\')
  ) {
    return undefined;
  }
  if (isInsideFrontmatter(document, position) || isInsideCode(document, position, linePrefix)) {
    return undefined;
  }
  return { startCharacter: position.character - prefix.length };
}

async function listLocalImages(folder: string): Promise<string[]> {
  let entries: [string, vscode.FileType][];
  try {
    entries = await vscode.workspace.fs.readDirectory(vscode.Uri.file(folder));
  } catch {
    return [];
  }
  return entries
    .filter(([name, type]) => Boolean(type & vscode.FileType.File) && isImageName(name))
    .map(([name]) => name)
    .sort((a, b) => a.localeCompare(b));
}

async function listWorkspaceImages(
  skip: Set<string>,
  token: vscode.CancellationToken,
): Promise<vscode.Uri[]> {
  const folders = vscode.workspace.workspaceFolders;
  if (!folders || folders.length === 0) {
    return [];
  }
  const files: vscode.Uri[] = [];
  const seen = new Set(skip);
  for (const folder of folders) {
    if (token.isCancellationRequested) {
      return [];
    }
    let found: vscode.Uri[];
    try {
      found = await vscode.workspace.findFiles(
        new vscode.RelativePattern(folder, WORKSPACE_IMAGE_PATTERN),
        WORKSPACE_IMAGE_EXCLUDE,
        Math.max(WORKSPACE_IMAGE_LIMIT - files.length, 1),
      );
    } catch {
      continue;
    }
    for (const uri of found) {
      const key = pathKey(uri.fsPath);
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      files.push(uri);
    }
    if (files.length >= WORKSPACE_IMAGE_LIMIT) {
      break;
    }
  }
  return files
    .slice(0, WORKSPACE_IMAGE_LIMIT)
    .sort((a, b) => a.fsPath.localeCompare(b.fsPath));
}

function createLocalItem(
  name: string,
  relativePath: string,
  range: vscode.Range,
): vscode.CompletionItem {
  const destination = encodeDestination(relativePath);
  const item = new vscode.CompletionItem(name, vscode.CompletionItemKind.File);
  item.insertText = destination;
  item.range = range;
  item.filterText = relativePath;
  item.sortText = `0${relativePath}`;
  item.detail = '本帖 image/';
  item.documentation = new vscode.MarkdownString(
    `插入 \`${destination}\`，发布时自动上传。`,
  );
  return item;
}

function createWorkspaceItem(
  uri: vscode.Uri,
  documentUri: vscode.Uri,
  range: vscode.Range,
): vscode.CompletionItem {
  const fileName = path.basename(uri.fsPath);
  const destination = encodeDestination(`${IMAGE_FOLDER}/${fileName}`);
  const relative = vscode.workspace.asRelativePath(uri, false);
  const item = new vscode.CompletionItem(
    { label: fileName, description: '工作区图片' },
    vscode.CompletionItemKind.File,
  );
  item.insertText = destination;
  item.range = range;
  item.filterText = `${IMAGE_FOLDER}/${fileName}`;
  item.sortText = `1${relative}`;
  item.detail = relative;
  item.documentation = new vscode.MarkdownString(
    `将 \`${relative}\` 复制到本帖的 \`image/\` 目录，并插入 \`${destination}\`，发布时自动上传。`,
  );
  const args: CopyArguments = {
    documentUri: documentUri.toString(),
    sourceUri: uri.toString(),
    line: range.start.line,
    startCharacter: range.start.character,
    expected: destination,
  };
  item.command = {
    command: COPY_COMMAND_ID,
    title: '复制图片到 image/',
    arguments: [args],
  };
  return item;
}

async function copyCompletionImage(args: CopyArguments): Promise<void> {
  const document = vscode.workspace.textDocuments.find(
    (candidate) => candidate.uri.toString() === args.documentUri,
  );
  if (!document || document.isClosed) {
    return;
  }
  const source = vscode.Uri.parse(args.sourceUri);
  let inserted: InsertedAttachment;
  try {
    const stat = await vscode.workspace.fs.stat(source);
    if (!(stat.type & vscode.FileType.File)) {
      throw new Error('不是可读取的文件');
    }
    if (stat.size > MAX_IMAGE_BYTES) {
      throw new Error('图片超过 25MB');
    }
    inserted = await copyIntoPostFolder(source, document.uri, IMAGE_FOLDER);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await replaceInsertedText(document, args, '');
    await vscode.window.showErrorMessage(`插入图片失败：${message}`);
    return;
  }
  const destination = encodeDestination(inserted.relativePath);
  if (destination === args.expected) {
    return;
  }
  if (!(await replaceInsertedText(document, args, destination))) {
    await vscode.window.showWarningMessage(
      `已复制图片到 ${inserted.relativePath}，但无法自动修正正文链接，请手动修改`,
    );
  }
}

async function replaceInsertedText(
  document: vscode.TextDocument,
  args: CopyArguments,
  replacement: string,
): Promise<boolean> {
  if (args.line >= document.lineCount) {
    return false;
  }
  const lineText = document.lineAt(args.line).text;
  const index = lineText.indexOf(args.expected, Math.max(args.startCharacter, 0));
  if (index === -1) {
    return false;
  }
  const range = new vscode.Range(args.line, index, args.line, index + args.expected.length);
  if (document.getText(range) !== args.expected) {
    return false;
  }
  const edit = new vscode.WorkspaceEdit();
  edit.replace(document.uri, range, replacement);
  return vscode.workspace.applyEdit(edit);
}

function isImageName(name: string): boolean {
  return Boolean(IMAGE_MIME_BY_EXTENSION[path.extname(name).slice(1).toLowerCase()]);
}

function pathKey(filePath: string): string {
  const resolved = path.resolve(filePath);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}
