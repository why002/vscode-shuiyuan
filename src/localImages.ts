import * as crypto from 'node:crypto';
import * as path from 'node:path';
import MarkdownIt from 'markdown-it';
import * as vscode from 'vscode';
import { DiscourseApi } from './api';
import { getSiteUrl } from './config';
import { describeApiError } from './errors';
import { parseFrontmatter } from './frontmatter';
import { collectImageSources } from './markdown';

export const IMAGE_FOLDER = 'image';
export const MAX_IMAGE_BYTES = 25 * 1024 * 1024;

export const IMAGE_MIME_BY_EXTENSION: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
};

export interface ImageLinkRef {
  destStart: number;
  destEnd: number;
  rawDest: string;
}

export type ImageSource =
  | { kind: 'local'; filePath: string }
  | { kind: 'upload'; shortUrl: string }
  | { kind: 'remote' };

export interface InsertedImage {
  fileUri: vscode.Uri;
  relativePath: string;
  fileName: string;
}

export interface ImageUploadRecord {
  shortUrl: string;
  file: string;
  siteUrl: string;
  updatedAt: number;
}

export interface PreparedImages {
  raw: string;
  replacements: Map<string, string>;
  uploaded: number;
  reused: number;
}

interface ImageJob {
  filePath: string;
  fileName: string;
  mime: string;
  line: number;
  rawDests: Set<string>;
}

interface ParsedImage {
  destStart: number;
  destEnd: number;
  rawDest: string;
  end: number;
}

const CACHE_KEY = 'shuiyuan.imageUploads';
const CACHE_LIMIT = 300;
const SCHEME_RE = /^[A-Za-z][A-Za-z0-9+.-]*:/;
const DESTINATION_ESCAPES: Record<string, string> = {
  '%': '%25',
  ' ': '%20',
  '(': '%28',
  ')': '%29',
  '?': '%3F',
  '#': '%23',
  '<': '%3C',
  '>': '%3E',
};
const linkParser = new MarkdownIt();

export function scanImageLinks(markdown: string): ImageLinkRef[] {
  const refs: ImageLinkRef[] = [];
  const total = markdown.length;
  let index = 0;
  let lineStart = 0;
  let fence: { char: string; length: number } | undefined;

  while (index < total) {
    if (index === lineStart) {
      const newline = markdown.indexOf('\n', index);
      const lineEnd = newline === -1 ? total : newline;
      const line = markdown.slice(index, lineEnd);
      if (fence) {
        const closing = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(line);
        if (closing && closing[1][0] === fence.char && closing[1].length >= fence.length) {
          fence = undefined;
        }
        index = lineStart = newline === -1 ? total : newline + 1;
        continue;
      }
      const opening = /^ {0,3}(`{3,}|~{3,})/.exec(line);
      if (opening) {
        fence = { char: opening[1][0], length: opening[1].length };
        index = lineStart = newline === -1 ? total : newline + 1;
        continue;
      }
    }

    const char = markdown[index];
    if (char === '`') {
      let length = 1;
      while (index + length < total && markdown[index + length] === '`') {
        length += 1;
      }
      const closing = findBacktickRun(markdown, index + length, length);
      index = closing === -1 ? index + length : closing + length;
      continue;
    }

    if (char === '!' && markdown[index + 1] === '[') {
      const parsed = parseInlineImage(markdown, index);
      if (parsed) {
        refs.push({ destStart: parsed.destStart, destEnd: parsed.destEnd, rawDest: parsed.rawDest });
        index = parsed.end;
        continue;
      }
    }

    if (char === '\n') {
      lineStart = index + 1;
    }
    index += 1;
  }

  return refs;
}

export function lineOf(text: string, offset: number): number {
  let line = 1;
  const limit = Math.min(offset, text.length);
  for (let i = 0; i < limit; i += 1) {
    if (text.charCodeAt(i) === 10) {
      line += 1;
    }
  }
  return line;
}

export function classifyRenderedSource(src: string, docDir: string): ImageSource {
  const value = src.trim();
  if (!value) {
    return { kind: 'remote' };
  }
  if (value.startsWith('upload://')) {
    return { kind: 'upload', shortUrl: value };
  }
  if (SCHEME_RE.test(value) || value.startsWith('/') || value.startsWith('#') || value.startsWith('//')) {
    return { kind: 'remote' };
  }
  let decoded = value;
  try {
    decoded = decodeURIComponent(value);
  } catch {
    decoded = value;
  }
  if (path.isAbsolute(decoded) || decoded.startsWith('\\\\')) {
    return { kind: 'remote' };
  }
  return { kind: 'local', filePath: path.resolve(docDir, decoded) };
}

export function classifyRawDestination(rawDest: string, docDir: string): ImageSource {
  const normalized = linkParser.normalizeLink(linkParser.utils.unescapeAll(rawDest.trim()));
  return classifyRenderedSource(normalized, docDir);
}

export function encodeImageDestination(relativePath: string): string {
  return relativePath
    .split('/')
    .map((segment) => segment.replace(/[% ()?#<>]/g, (char) => DESTINATION_ESCAPES[char]))
    .join('/');
}

export async function copyImageIntoPostFolder(source: vscode.Uri, documentUri: vscode.Uri): Promise<InsertedImage> {
  const sourceBytes = await vscode.workspace.fs.readFile(source);
  return saveImageIntoPostFolder(sourceBytes, path.basename(source.fsPath), documentUri, source.fsPath);
}

export async function saveImageIntoPostFolder(
  bytes: Uint8Array,
  fileName: string,
  documentUri: vscode.Uri,
  sourcePath?: string,
): Promise<InsertedImage> {
  const docDir = path.dirname(documentUri.fsPath);
  const imageDir = vscode.Uri.file(path.join(docDir, IMAGE_FOLDER));
  await vscode.workspace.fs.createDirectory(imageDir);

  const extension = path.extname(fileName);
  const base = extension ? fileName.slice(0, -extension.length) : fileName;
  const sourceHash = hashBytes(bytes);

  for (let index = 1; index <= 100; index += 1) {
    const candidate = index === 1 ? fileName : `${base}-${index}${extension}`;
    const target = vscode.Uri.file(path.join(docDir, IMAGE_FOLDER, candidate));
    const relativePath = `${IMAGE_FOLDER}/${candidate}`;
    if (sourcePath && samePath(target.fsPath, sourcePath)) {
      return { fileUri: target, relativePath, fileName: candidate };
    }
    if (!(await fileExists(target))) {
      await vscode.workspace.fs.writeFile(target, bytes);
      return { fileUri: target, relativePath, fileName: candidate };
    }
    const existing = await vscode.workspace.fs.readFile(target);
    if (existing.length === bytes.length && hashBytes(existing) === sourceHash) {
      return { fileUri: target, relativePath, fileName: candidate };
    }
  }
  throw new Error('同名图片过多，请重命名后重试');
}

export class ImageUploadCache {
  constructor(
    private readonly memento: vscode.Memento,
    private readonly siteUrl: string,
  ) {}

  lookup(sha256: string): string | undefined {
    return this.read()[this.key(sha256)]?.shortUrl;
  }

  async record(sha256: string, shortUrl: string, filePath: string): Promise<void> {
    const all = this.read();
    all[this.key(sha256)] = { shortUrl, file: filePath, siteUrl: this.siteUrl, updatedAt: Date.now() };
    const keys = Object.keys(all);
    if (keys.length > CACHE_LIMIT) {
      keys
        .sort((a, b) => all[a].updatedAt - all[b].updatedAt)
        .slice(0, keys.length - CACHE_LIMIT)
        .forEach((key) => delete all[key]);
    }
    await this.memento.update(CACHE_KEY, all);
  }

  records(): ImageUploadRecord[] {
    return Object.values(this.read());
  }

  private key(sha256: string): string {
    return `${this.siteUrl}|${sha256}`;
  }

  private read(): Record<string, ImageUploadRecord> {
    const value = this.memento.get<Record<string, ImageUploadRecord>>(CACHE_KEY, {});
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  }
}

export async function prepareImagesForPublish(
  document: vscode.TextDocument,
  raw: string,
  api: DiscourseApi,
  memento: vscode.Memento,
  log: (message: string) => void,
): Promise<PreparedImages> {
  const docDir = path.dirname(document.uri.fsPath);
  const refs = scanImageLinks(raw);
  const jobs = new Map<string, ImageJob>();
  const problems: string[] = [];

  for (const ref of refs) {
    const source = classifyRawDestination(ref.rawDest, docDir);
    if (source.kind !== 'local') {
      continue;
    }
    const jobKey = source.filePath.toLowerCase();
    let job = jobs.get(jobKey);
    if (!job) {
      const fileName = path.basename(source.filePath);
      const extension = path.extname(fileName).slice(1).toLowerCase();
      const mime = IMAGE_MIME_BY_EXTENSION[extension];
      const line = lineOf(raw, ref.destStart);
      let stat: vscode.FileStat | undefined;
      try {
        stat = await vscode.workspace.fs.stat(vscode.Uri.file(source.filePath));
      } catch {
        stat = undefined;
      }
      if (!stat || !(stat.type & vscode.FileType.File)) {
        problems.push(`正文第 ${line} 行的图片不存在或不是文件：${ref.rawDest}`);
        continue;
      }
      if (stat.size === 0) {
        problems.push(`正文第 ${line} 行的图片是空文件：${ref.rawDest}`);
        continue;
      }
      if (stat.size > MAX_IMAGE_BYTES) {
        problems.push(`正文第 ${line} 行的图片超过 25MB：${ref.rawDest}`);
        continue;
      }
      if (!mime) {
        problems.push(`正文第 ${line} 行的图片格式不支持：${ref.rawDest}`);
        continue;
      }
      job = { filePath: source.filePath, fileName, mime, line, rawDests: new Set() };
      jobs.set(jobKey, job);
    }
    job.rawDests.add(ref.rawDest);
  }

  if (problems.length > 0) {
    const shown = problems.slice(0, 3).join('\n');
    throw new Error(problems.length > 3 ? `${shown}\n…另有 ${problems.length - 3} 处问题` : shown);
  }

  const cache = new ImageUploadCache(memento, getSiteUrl());
  const replacements = new Map<string, string>();
  let uploaded = 0;
  let reused = 0;

  if (jobs.size > 0) {
    await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: '正在上传正文中的本地图片…' },
      async (progress) => {
        let index = 0;
        for (const job of jobs.values()) {
          index += 1;
          progress.report({ message: `${index}/${jobs.size} ${job.fileName}` });
          const bytes = await vscode.workspace.fs.readFile(vscode.Uri.file(job.filePath));
          const sha256 = hashBytes(bytes);
          let shortUrl = cache.lookup(sha256);
          if (shortUrl) {
            reused += 1;
            await cache.record(sha256, shortUrl, job.filePath);
            log(`复用已上传图片：${job.fileName}`);
          } else {
            try {
              shortUrl = (await api.uploadImage(bytes, job.fileName, job.mime)).shortUrl;
            } catch (error) {
              const dest = job.rawDests.values().next().value ?? job.fileName;
              throw new Error(`图片上传失败：正文第 ${job.line} 行的 ${dest}：${describeApiError(error)}`);
            }
            await cache.record(sha256, shortUrl, job.filePath);
            uploaded += 1;
            log(`已上传图片：${job.fileName} -> ${shortUrl}`);
          }
          for (const dest of job.rawDests) {
            replacements.set(dest, shortUrl);
          }
        }
      },
    );
  }

  const replaced = rebuildRaw(raw, refs, replacements);
  if (replacements.size > 0) {
    const leftovers = collectImageSources(replaced).filter(
      (src) => classifyRenderedSource(src, docDir).kind === 'local',
    );
    if (leftovers.length > 0) {
      const shown = leftovers.slice(0, 3).join('、');
      throw new Error(
        `存在未能自动上传的本地图片引用（可能是引用式图片语法）：${shown}。请改用 ![描述](image/文件名) 后重试`,
      );
    }
  }
  return { raw: replaced, replacements, uploaded, reused };
}

export async function cleanupUnreferencedImages(
  document: vscode.TextDocument,
  log: (message: string) => void,
): Promise<number> {
  const imageDir = vscode.Uri.file(path.join(path.dirname(document.uri.fsPath), IMAGE_FOLDER));
  let entries: [string, vscode.FileType][];
  try {
    entries = await vscode.workspace.fs.readDirectory(imageDir);
  } catch {
    return 0;
  }

  let posts: vscode.Uri[];
  try {
    posts = await vscode.workspace.findFiles('**/*.shuiyuan');
  } catch (error) {
    log(`清理跳过：无法列出工作区帖子（${describeError(error)}）`);
    return 0;
  }
  if (!posts.some((post) => samePath(post.fsPath, document.uri.fsPath))) {
    posts.push(document.uri);
  }

  const openDocuments = new Map<string, vscode.TextDocument>();
  for (const open of vscode.workspace.textDocuments) {
    openDocuments.set(open.uri.toString(), open);
  }

  const referenced = new Set<string>();
  for (const post of posts) {
    const open = openDocuments.get(post.toString());
    let text: string;
    if (open) {
      text = open.getText();
    } else {
      try {
        text = new TextDecoder().decode(await vscode.workspace.fs.readFile(post));
      } catch {
        log(`清理跳过：无法读取 ${path.basename(post.fsPath)}`);
        return 0;
      }
    }
    const baseDir = path.dirname(post.fsPath);
    for (const value of collectImageReferences(text)) {
      const filePath = resolveReferencedPath(value, baseDir);
      if (filePath) {
        referenced.add(pathKey(filePath));
      }
    }
  }

  let deleted = 0;
  for (const [name, type] of entries) {
    if (!(type & vscode.FileType.File)) {
      continue;
    }
    const extension = path.extname(name).slice(1).toLowerCase();
    if (!IMAGE_MIME_BY_EXTENSION[extension]) {
      continue;
    }
    const target = vscode.Uri.joinPath(imageDir, name);
    if (referenced.has(pathKey(target.fsPath))) {
      continue;
    }
    try {
      await vscode.workspace.fs.delete(target, { useTrash: true, recursive: false });
      deleted += 1;
      log(`已清理未引用图片：${IMAGE_FOLDER}/${name}`);
    } catch (error) {
      log(`删除未引用图片失败：${IMAGE_FOLDER}/${name}（${describeError(error)}）`);
    }
  }
  return deleted;
}

export async function rewriteLocalImageLinks(
  document: vscode.TextDocument,
  replacements: Map<string, string>,
): Promise<number> {
  if (replacements.size === 0 || document.isClosed) {
    return 0;
  }
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const text = document.getText();
    let parsed;
    try {
      parsed = parseFrontmatter(text);
    } catch {
      return 0;
    }
    const refs = scanImageLinks(parsed.body).filter((ref) => replacements.has(ref.rawDest));
    if (refs.length === 0) {
      return 0;
    }
    const edit = new vscode.WorkspaceEdit();
    for (const ref of refs) {
      const start = positionAt(text, parsed.endOffset + ref.destStart);
      const end = positionAt(text, parsed.endOffset + ref.destEnd);
      edit.replace(document.uri, new vscode.Range(start, end), replacements.get(ref.rawDest)!);
    }
    if (await vscode.workspace.applyEdit(edit)) {
      try {
        await document.save();
      } catch {
        // 编辑已生效，保存失败不影响后续操作
      }
      return refs.length;
    }
  }
  throw new Error('无法写入本地文件（文件可能被占用或存在并发编辑）');
}

function rebuildRaw(raw: string, refs: ImageLinkRef[], replacements: Map<string, string>): string {
  if (replacements.size === 0) {
    return raw;
  }
  let result = '';
  let cursor = 0;
  for (const ref of refs) {
    const replacement = replacements.get(ref.rawDest);
    if (replacement === undefined) {
      continue;
    }
    result += raw.slice(cursor, ref.destStart) + replacement;
    cursor = ref.destEnd;
  }
  return result + raw.slice(cursor);
}

function parseInlineImage(text: string, start: number): ParsedImage | undefined {
  const total = text.length;
  let index = start + 2;
  let depth = 0;
  for (; index < total; index += 1) {
    const char = text[index];
    if (char === '\\') {
      index += 1;
      continue;
    }
    if (char === '[') {
      depth += 1;
      continue;
    }
    if (char === ']') {
      if (depth === 0) {
        break;
      }
      depth -= 1;
    }
  }
  if (index >= total || text[index] !== ']') {
    return undefined;
  }
  index += 1;
  if (text[index] !== '(') {
    return undefined;
  }
  index += 1;
  while (index < total && /\s/.test(text[index])) {
    index += 1;
  }
  if (index >= total) {
    return undefined;
  }

  let destStart: number;
  let destEnd: number;
  if (text[index] === '<') {
    destStart = index + 1;
    index = destStart;
    while (index < total && text[index] !== '>' && text[index] !== '\n') {
      index += 1;
    }
    if (text[index] !== '>') {
      return undefined;
    }
    destEnd = index;
    index += 1;
  } else {
    destStart = index;
    let parens = 0;
    while (index < total) {
      const char = text[index];
      if (char === '\\') {
        index += 2;
        continue;
      }
      if (/\s/.test(char)) {
        break;
      }
      if (char === '(') {
        parens += 1;
        index += 1;
        continue;
      }
      if (char === ')') {
        if (parens === 0) {
          break;
        }
        parens -= 1;
        index += 1;
        continue;
      }
      index += 1;
    }
    destEnd = Math.min(index, total);
  }

  while (index < total && /\s/.test(text[index])) {
    index += 1;
  }

  const quote = text[index];
  if (quote === '"' || quote === "'" || quote === '(') {
    const closing = quote === '(' ? ')' : quote;
    index += 1;
    while (index < total && text[index] !== closing) {
      if (text[index] === '\\') {
        index += 1;
      }
      index += 1;
    }
    if (text[index] !== closing) {
      return undefined;
    }
    index += 1;
    while (index < total && /\s/.test(text[index])) {
      index += 1;
    }
  }

  if (text[index] !== ')') {
    return undefined;
  }
  return { destStart, destEnd, rawDest: text.slice(destStart, destEnd), end: index + 1 };
}

function findBacktickRun(text: string, from: number, length: number): number {
  let index = from;
  while (index < text.length) {
    if (text[index] !== '`') {
      index += 1;
      continue;
    }
    let run = 1;
    while (index + run < text.length && text[index + run] === '`') {
      run += 1;
    }
    if (run === length) {
      return index;
    }
    index += run;
  }
  return -1;
}

function collectImageReferences(text: string): string[] {
  const refs: string[] = [];
  for (const ref of scanImageLinks(text)) {
    refs.push(ref.rawDest);
  }
  refs.push(...collectImageSources(text));
  for (const match of text.matchAll(/<img\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi)) {
    refs.push(match[1]);
  }
  return refs;
}

function resolveReferencedPath(value: string, baseDir: string): string | undefined {
  const trimmed = value.trim();
  if (!trimmed) {
    return undefined;
  }
  if (/^[A-Za-z]:[\\/]/.test(trimmed) || trimmed.startsWith('\\\\')) {
    return trimmed;
  }
  const normalized = linkParser.normalizeLink(linkParser.utils.unescapeAll(trimmed));
  if (normalized.startsWith('upload://') || SCHEME_RE.test(normalized)) {
    return undefined;
  }
  if (normalized.startsWith('/') || normalized.startsWith('#') || normalized.startsWith('//')) {
    return undefined;
  }
  let decoded = normalized;
  try {
    decoded = decodeURIComponent(normalized);
  } catch {
    decoded = normalized;
  }
  if (path.isAbsolute(decoded) || decoded.startsWith('\\\\')) {
    return decoded;
  }
  return path.resolve(baseDir, decoded);
}

function pathKey(filePath: string): string {
  const resolved = path.resolve(filePath);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function hashBytes(bytes: Uint8Array): string {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function positionAt(text: string, offset: number): vscode.Position {
  let line = 0;
  let lineStart = 0;
  const limit = Math.min(offset, text.length);
  for (let i = 0; i < limit; i += 1) {
    if (text.charCodeAt(i) === 10) {
      line += 1;
      lineStart = i + 1;
    }
  }
  return new vscode.Position(line, limit - lineStart);
}

function samePath(a: string, b: string): boolean {
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
}

async function fileExists(uri: vscode.Uri): Promise<boolean> {
  try {
    await vscode.workspace.fs.stat(uri);
    return true;
  } catch {
    return false;
  }
}
