import * as path from 'node:path';
import * as vscode from 'vscode';
import {
  IMAGE_FOLDER,
  IMAGE_MIME_BY_EXTENSION,
  MAX_IMAGE_BYTES,
  encodeDestination,
  pathKey,
  planIntoPostFolder,
} from './localImages';
import { isPostFile } from './postFile';

const PASTE_KIND = vscode.DocumentDropOrPasteEditKind.Empty.append('shuiyuan', 'image');
const PASTE_MIME_TYPES = ['files', 'image/*', 'text/uri-list'];

interface ImageCandidate {
  name: string;
  uri?: vscode.Uri;
  read: () => Thenable<Uint8Array>;
}

export function registerImagePasteProvider(): vscode.Disposable {
  return vscode.languages.registerDocumentPasteEditProvider(
    { language: 'shuiyuan' },
    new ShuiyuanImagePasteProvider(),
    { providedPasteEditKinds: [PASTE_KIND], pasteMimeTypes: PASTE_MIME_TYPES },
  );
}

export class ShuiyuanImagePasteProvider implements vscode.DocumentPasteEditProvider {
  async provideDocumentPasteEdits(
    document: vscode.TextDocument,
    _ranges: readonly vscode.Range[],
    dataTransfer: vscode.DataTransfer,
    _context: vscode.DocumentPasteEditContext,
    token: vscode.CancellationToken,
  ): Promise<vscode.DocumentPasteEdit[] | undefined> {
    if (document.uri.scheme !== 'file' || !(await isPostFile(document))) {
      return undefined;
    }

    const candidates = await collectImageCandidates(dataTransfer);
    if (candidates.length === 0 || token.isCancellationRequested) {
      return undefined;
    }

    const links: string[] = [];
    const problems: string[] = [];
    const reserved = new Set<string>();
    const edit = new vscode.WorkspaceEdit();
    let created = false;
    for (const candidate of candidates) {
      if (token.isCancellationRequested) {
        return undefined;
      }
      let bytes: Uint8Array;
      try {
        bytes = await candidate.read();
      } catch {
        problems.push(`${candidate.name}：无法读取`);
        continue;
      }
      if (bytes.length === 0) {
        problems.push(`${candidate.name}：文件为空`);
        continue;
      }
      if (bytes.length > MAX_IMAGE_BYTES) {
        problems.push(`${candidate.name}：超过 25MB`);
        continue;
      }
      try {
        const planned = await planIntoPostFolder(
          bytes,
          candidate.name,
          document.uri,
          IMAGE_FOLDER,
          candidate.uri?.scheme === 'file' ? candidate.uri.fsPath : undefined,
          reserved,
        );
        reserved.add(pathKey(planned.attachment.fileUri.fsPath));
        if (!planned.exists) {
          edit.createFile(planned.attachment.fileUri, { contents: bytes, overwrite: false });
          created = true;
        }
        const alt = planned.attachment.fileName.replace(/\.[^.]+$/, '').replace(/[[\]]/g, '');
        links.push(`![${alt}](${encodeDestination(planned.attachment.relativePath)})`);
      } catch (error) {
        problems.push(`${candidate.name}：${error instanceof Error ? error.message : String(error)}`);
      }
    }

    if (problems.length > 0) {
      void vscode.window.showWarningMessage(`以下图片未能粘贴：\n${problems.join('\n')}`);
    }
    if (links.length === 0) {
      return undefined;
    }
    const pasteEdit = new vscode.DocumentPasteEdit(links.join('\n'), '插入图片', PASTE_KIND);
    if (created) {
      pasteEdit.additionalEdit = edit;
    }
    return [pasteEdit];
  }
}

async function collectImageCandidates(dataTransfer: vscode.DataTransfer): Promise<ImageCandidate[]> {
  const candidates: ImageCandidate[] = [];
  const seen = new Set<string>();
  let uriList: string | undefined;
  for (const [mime, item] of dataTransfer) {
    const file = item.asFile();
    if (file) {
      const candidate = fromFile(file, mime);
      if (candidate) {
        const key = candidate.uri ? candidate.uri.toString() : candidate.name;
        if (!seen.has(key)) {
          seen.add(key);
          candidates.push(candidate);
        }
      }
    } else if (mime === 'text/uri-list' && uriList === undefined) {
      try {
        uriList = await item.asString();
      } catch {
        // 忽略无法读取的 uri-list
      }
    }
  }
  // 从资源管理器复制的图片文件只有 uri-list（或同时有文件），优先按文件内容处理，避免重复插入
  if (candidates.length === 0 && uriList) {
    for (const line of uriList.split(/\r?\n/)) {
      const value = line.trim();
      if (!value || value.startsWith('#')) {
        continue;
      }
      let uri: vscode.Uri;
      try {
        uri = vscode.Uri.parse(value, true);
      } catch {
        continue;
      }
      if (uri.scheme !== 'file') {
        continue;
      }
      const name = imageName(path.basename(uri.fsPath), '');
      if (!name) {
        continue;
      }
      candidates.push({ name, uri, read: () => vscode.workspace.fs.readFile(uri) });
    }
  }
  return candidates;
}

function fromFile(file: vscode.DataTransferFile, mime: string): ImageCandidate | undefined {
  const name = imageName(file.name, extensionForMime(mime));
  if (!name) {
    return undefined;
  }
  return { name, uri: file.uri, read: () => file.data() };
}

function imageName(rawName: string, fallbackExtension: string | undefined): string | undefined {
  const base = path.basename(rawName.replace(/\\/g, '/')).replace(/[\\/:*?"<>|]/g, '').trim();
  const extension = path.extname(base);
  if (extension && IMAGE_MIME_BY_EXTENSION[extension.slice(1).toLowerCase()]) {
    return base;
  }
  const stem = extension ? base.slice(0, -extension.length) : base;
  if (fallbackExtension) {
    return `${stem || 'image'}.${fallbackExtension}`;
  }
  return undefined;
}

function extensionForMime(mime: string): string | undefined {
  const value = mime.split(';')[0].trim().toLowerCase();
  for (const [extension, type] of Object.entries(IMAGE_MIME_BY_EXTENSION)) {
    if (type === value) {
      return extension;
    }
  }
  return undefined;
}
