import * as crypto from 'node:crypto';
import * as vscode from 'vscode';
import { DiscourseApi } from './api';

const CACHE_FOLDER = 'topic-images';

export class RemoteImageCache {
  private dirUri?: vscode.Uri;
  private files?: Map<string, vscode.Uri>;

  constructor(private readonly context: vscode.ExtensionContext) {}

  root(): vscode.Uri {
    if (!this.dirUri) {
      this.dirUri = vscode.Uri.joinPath(vscode.Uri.file(this.context.globalStorageUri.fsPath), CACHE_FOLDER);
    }
    return this.dirUri;
  }

  async resolve(api: DiscourseApi, url: string): Promise<vscode.Uri> {
    const key = crypto.createHash('sha256').update(url).digest('hex');
    const cached = await this.cached(key);
    if (cached) {
      return cached;
    }
    const { bytes, mime } = await api.fetchUpload(url);
    const dir = this.root();
    await vscode.workspace.fs.createDirectory(dir);
    const file = vscode.Uri.joinPath(dir, `${key}${imageFileExtension(url, mime)}`);
    await vscode.workspace.fs.writeFile(file, bytes);
    this.files?.set(key, file);
    return file;
  }

  private async cached(key: string): Promise<vscode.Uri | undefined> {
    if (!this.files) {
      const map = new Map<string, vscode.Uri>();
      try {
        for (const [name, type] of await vscode.workspace.fs.readDirectory(this.root())) {
          if (type !== vscode.FileType.File) {
            continue;
          }
          const dot = name.indexOf('.');
          if (dot > 0) {
            map.set(name.slice(0, dot), vscode.Uri.joinPath(this.root(), name));
          }
        }
      } catch {
        // 缓存目录尚未创建
      }
      this.files = map;
    }
    return this.files.get(key);
  }
}

function imageFileExtension(url: string, mime: string): string {
  try {
    const match = /\.([a-zA-Z0-9]+)$/.exec(new URL(url).pathname);
    if (match) {
      return `.${match[1].toLowerCase()}`;
    }
  } catch {
    // 由 MIME 推断扩展名
  }
  if (mime.includes('png')) {
    return '.png';
  }
  if (mime.includes('gif')) {
    return '.gif';
  }
  if (mime.includes('webp')) {
    return '.webp';
  }
  if (mime.includes('svg')) {
    return '.svg';
  }
  return '.jpg';
}
