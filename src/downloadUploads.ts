import * as path from 'node:path';
import * as vscode from 'vscode';
import { DiscourseApi } from './api';
import { AuthService, ensureLoggedIn } from './auth';
import { getSiteUrl } from './config';
import { describeApiError } from './errors';
import { parseFrontmatter } from './frontmatter';
import {
  IMAGE_FOLDER,
  IMAGE_MIME_BY_EXTENSION,
  MAX_IMAGE_BYTES,
  classifyRawDestination,
  encodeDestination,
  lineOf,
  rewriteLocalAttachmentLinks,
  saveIntoPostFolder,
  scanLocalRefs,
} from './localImages';
import type { LocalRef } from './localImages';
import { isPostFile, resolveDocument } from './postFile';

interface DownloadJob {
  shortUrl: string;
  alt: string;
  line: number;
  rawDests: Set<string>;
}

export async function downloadUploadedImagesCommand(
  api: DiscourseApi,
  auth: AuthService,
  log: (message: string) => void,
): Promise<void> {
  const document = await resolveDocument();
  if (!document) {
    await vscode.window.showWarningMessage('请先打开一个 .shuiyuan 帖子文件');
    return;
  }
  if (!(await isPostFile(document))) {
    await vscode.window.showWarningMessage('当前文件不是水源帖子（.shuiyuan）');
    return;
  }

  let body: string;
  try {
    body = parseFrontmatter(document.getText()).body;
  } catch (error) {
    await vscode.window.showErrorMessage(error instanceof Error ? error.message : String(error));
    return;
  }

  const docDir = path.dirname(document.uri.fsPath);
  const jobs = new Map<string, DownloadJob>();
  for (const ref of scanLocalRefs(body)) {
    if (ref.kind !== 'image') {
      continue;
    }
    const source = classifyRawDestination(ref.rawDest, docDir);
    if (source.kind !== 'upload') {
      continue;
    }
    let job = jobs.get(source.shortUrl);
    if (!job) {
      job = {
        shortUrl: source.shortUrl,
        alt: imageAlt(body, ref),
        line: lineOf(body, ref.destStart),
        rawDests: new Set(),
      };
      jobs.set(source.shortUrl, job);
    }
    job.rawDests.add(ref.rawDest);
  }

  if (jobs.size === 0) {
    await vscode.window.showInformationMessage('当前帖子没有 upload:// 图片链接，无需下载');
    return;
  }

  if (!(await ensureLoggedIn(auth))) {
    return;
  }

  const siteUrl = getSiteUrl();
  const replacements = new Map<string, string>();
  const failures: string[] = [];
  await vscode.window.withProgress(
    { location: vscode.ProgressLocation.Notification, title: '正在把 upload:// 图片下载到 image/…' },
    async (progress) => {
      let done = 0;
      for (const job of jobs.values()) {
        done += 1;
        progress.report({ message: `${done}/${jobs.size}` });
        const short = job.shortUrl.replace(/^upload:\/\//, '');
        try {
          const { bytes, mime } = await api.fetchUpload(`${siteUrl}/uploads/short-url/${short}`);
          if (bytes.byteLength === 0) {
            throw new Error('下载到的文件为空');
          }
          if (bytes.byteLength > MAX_IMAGE_BYTES) {
            throw new Error('图片超过 25MB');
          }
          const inserted = await saveIntoPostFolder(
            bytes,
            imageFileName(job.alt, short, mime),
            document.uri,
            IMAGE_FOLDER,
          );
          const dest = encodeDestination(inserted.relativePath);
          for (const rawDest of job.rawDests) {
            replacements.set(rawDest, dest);
          }
          log(`已下载图片：${short} -> ${inserted.relativePath}`);
        } catch (error) {
          failures.push(`第 ${job.line} 行：${describeApiError(error)}`);
        }
      }
    },
  );

  const downloaded = jobs.size - failures.length;
  let rewritten = 0;
  if (replacements.size > 0) {
    try {
      rewritten = await rewriteLocalAttachmentLinks(document, replacements);
      if (rewritten > 0) {
        log(`已把 ${rewritten} 处 upload:// 图片链接改写为本地路径`);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await vscode.window.showErrorMessage(`图片已下载到 image/，但无法改写正文链接：${message}`);
      return;
    }
  }

  const note =
    rewritten > 0 ? '，正文链接已改为本地路径' : replacements.size > 0 ? '；正文已关闭，链接未改写' : '';
  if (failures.length > 0) {
    const shown = failures.slice(0, 3).join('\n');
    const more = failures.length > 3 ? `\n…另有 ${failures.length - 3} 张失败` : '';
    await vscode.window.showWarningMessage(
      `已下载 ${downloaded} 张图片到 image/${note}，${failures.length} 张失败：\n${shown}${more}`,
    );
    return;
  }
  await vscode.window.showInformationMessage(`已下载 ${downloaded} 张图片到 image/${note}`);
}

function imageAlt(text: string, ref: LocalRef): string {
  const match = /!\[([^\]\n]*)\]\(\s*$/.exec(text.slice(0, ref.destStart));
  return match ? match[1] : '';
}

function imageFileName(alt: string, short: string, mime: string): string {
  let extension = path.extname(short).slice(1).toLowerCase();
  if (!IMAGE_MIME_BY_EXTENSION[extension]) {
    extension = extensionForMime(mime);
  }
  const base = sanitizeFileName(alt) || short.replace(/\.[^.]+$/, '');
  return `${base}.${extension}`;
}

function extensionForMime(mime: string): string {
  switch (mime.split(';')[0].trim().toLowerCase()) {
    case 'image/png':
      return 'png';
    case 'image/jpeg':
      return 'jpg';
    case 'image/gif':
      return 'gif';
    case 'image/webp':
      return 'webp';
    case 'image/svg+xml':
      return 'svg';
    default:
      return 'png';
  }
}

function sanitizeFileName(value: string): string {
  return value
    .replace(/[[\]\\/:*?"<>|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .slice(0, 60)
    .trim();
}
