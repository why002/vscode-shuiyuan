import * as path from 'node:path';
import * as vscode from 'vscode';
import {
  IMAGE_FOLDER,
  IMAGE_MIME_BY_EXTENSION,
  MAX_IMAGE_BYTES,
  encodeDestination,
  saveIntoPostFolder,
} from './localImages';
import { isPostFile } from './postFile';

interface DropCandidate {
  name: string;
  uri?: vscode.Uri;
  read: () => Thenable<Uint8Array>;
}

export class ShuiyuanImageDropProvider implements vscode.DocumentDropEditProvider {
  async provideDocumentDropEdits(
    document: vscode.TextDocument,
    _position: vscode.Position,
    dataTransfer: vscode.DataTransfer,
    token: vscode.CancellationToken,
  ): Promise<vscode.DocumentDropEdit | undefined> {
    if (!(await isPostFile(document))) {
      return undefined;
    }

    const files: vscode.DataTransferFile[] = [];
    let uriList: string | undefined;
    for (const [mime, item] of dataTransfer) {
      const file = item.asFile();
      if (file) {
        files.push(file);
      } else if (mime === 'text/uri-list' && uriList === undefined) {
        try {
          uriList = await item.asString();
        } catch {
          // 忽略无法读取的 uri-list
        }
      }
    }

    const candidates: DropCandidate[] = [];
    if (files.length > 0) {
      for (const file of files) {
        candidates.push({ name: file.name, uri: file.uri, read: () => file.data() });
      }
    } else if (uriList) {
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
        candidates.push({
          name: path.basename(uri.fsPath),
          uri,
          read: () => vscode.workspace.fs.readFile(uri),
        });
      }
    }

    if (candidates.length === 0) {
      return undefined;
    }
    if (
      candidates.some(
        (candidate) => !IMAGE_MIME_BY_EXTENSION[path.extname(candidate.name).slice(1).toLowerCase()],
      )
    ) {
      // 含非图片文件时不接管，交给 VS Code 默认行为
      return undefined;
    }

    const links: string[] = [];
    const problems: string[] = [];
    for (const candidate of candidates) {
      if (token.isCancellationRequested) {
        return undefined;
      }
      const name = path.basename(candidate.name);
      let bytes: Uint8Array;
      try {
        bytes = await candidate.read();
      } catch {
        problems.push(`${name}：无法读取`);
        continue;
      }
      if (bytes.length === 0) {
        problems.push(`${name}：文件为空`);
        continue;
      }
      if (bytes.length > MAX_IMAGE_BYTES) {
        problems.push(`${name}：超过 25MB`);
        continue;
      }
      try {
        const sourcePath = candidate.uri?.scheme === 'file' ? candidate.uri.fsPath : undefined;
        const inserted = await saveIntoPostFolder(bytes, name, document.uri, IMAGE_FOLDER, sourcePath);
        const alt = inserted.fileName.replace(/\.[^.]+$/, '').replace(/[[\]]/g, '');
        links.push(`![${alt}](${encodeDestination(inserted.relativePath)})`);
      } catch (error) {
        problems.push(`${name}：${error instanceof Error ? error.message : String(error)}`);
      }
    }

    if (problems.length > 0) {
      await vscode.window.showWarningMessage(`以下图片未能插入：\n${problems.join('\n')}`);
    }
    if (links.length === 0) {
      return undefined;
    }
    return { insertText: links.join('\n'), title: '插入图片' };
  }
}
