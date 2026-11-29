import * as vscode from 'vscode';
import { ApiError } from './api';
import type { AuthService } from './auth';

let reloginPrompted = false;

export function describeApiError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) {
      return '登录已失效，请重新登录后再试';
    }
    if (error.status === 403) {
      return `没有权限：${error.messages.join('；') || error.message}`;
    }
    if (error.status === 429) {
      return '请求过于频繁，请稍后再试';
    }
    if (error.status === 0) {
      return error.message;
    }
    return error.messages.join('；') || error.message;
  }
  return error instanceof Error ? error.message : String(error);
}

export async function showApiError(error: unknown, auth: AuthService, log: (message: string) => void): Promise<void> {
  const message = error instanceof Error ? error.message : String(error);
  log(`错误：${message}`);

  if (error instanceof ApiError) {
    if (error.status === 401) {
      if (reloginPrompted) {
        return;
      }
      reloginPrompted = true;
      try {
        const choice = await vscode.window.showErrorMessage('水源登录已失效，请重新登录', '重新登录');
        if (choice === '重新登录') {
          try {
            await auth.login();
          } catch {
            // 登录流程内部已提示错误
          }
        }
      } finally {
        reloginPrompted = false;
      }
      return;
    }
    if (error.status === 429) {
      await vscode.window.showWarningMessage('请求过于频繁，请稍后再试');
      return;
    }
    if (error.status === 403) {
      await vscode.window.showErrorMessage(`没有权限：${error.messages.join('；') || error.message}`);
      return;
    }
    if (error.status === 404) {
      await vscode.window.showErrorMessage(`未找到内容：${error.message}`);
      return;
    }
    if (error.status === 0) {
      await vscode.window.showErrorMessage(error.message);
      return;
    }
    await vscode.window.showErrorMessage(`请求失败：${error.messages.join('；') || error.message}`);
    return;
  }

  await vscode.window.showErrorMessage(message);
}
