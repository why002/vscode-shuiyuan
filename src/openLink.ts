import * as vscode from 'vscode';

const EXTERNAL_SCHEMES = new Set(['http', 'https', 'mailto']);

export function isExternalLink(uri: vscode.Uri): boolean {
  return EXTERNAL_SCHEMES.has(uri.scheme.toLowerCase());
}

export async function openExternalLink(href: string): Promise<boolean> {
  let uri: vscode.Uri;
  try {
    uri = vscode.Uri.parse(href);
  } catch {
    return false;
  }
  if (!isExternalLink(uri)) {
    return false;
  }
  await vscode.env.openExternal(uri);
  return true;
}