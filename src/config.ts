import * as vscode from 'vscode';

export const DEFAULT_SITE_URL = 'https://shuiyuan.sjtu.edu.cn';

export function normalizeSiteUrl(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

export function getSiteUrl(): string {
  const configured = vscode.workspace.getConfiguration('shuiyuan').get<string>('siteUrl', DEFAULT_SITE_URL);
  const normalized = normalizeSiteUrl(configured) || DEFAULT_SITE_URL;
  try {
    if (new URL(normalized).protocol === 'https:') {
      return normalized;
    }
  } catch {
    // 非法地址回退默认站点
  }
  return DEFAULT_SITE_URL;
}

export function getPostsFolder(): string {
  const folder = vscode.workspace.getConfiguration('shuiyuan').get<string>('postsFolder', '水源');
  return folder.trim() || '水源';
}

export function getDefaultCategory(): string {
  const value = vscode.workspace.getConfiguration('shuiyuan').get<string | number>('defaultCategory', '');
  return String(value ?? '').trim();
}
