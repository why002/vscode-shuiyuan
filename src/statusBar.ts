import * as vscode from 'vscode';
import type { AuthState } from './auth';

export class StatusBar implements vscode.Disposable {
  private readonly item: vscode.StatusBarItem;

  constructor() {
    this.item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
    this.item.command = 'shuiyuan.statusMenu';
    this.item.text = '$(account) 水源: 未登录';
    this.item.tooltip = '水源社区';
    this.item.show();
  }

  update(state: AuthState): void {
    if (state.loggedIn) {
      this.item.text = `$(account) 水源: ${state.username ?? '已登录'}`;
      this.item.tooltip = `已登录水源：${state.username ?? ''}\n${state.siteUrl}\n点击打开菜单`;
    } else {
      this.item.text = '$(account) 水源: 未登录';
      this.item.tooltip = `未登录水源社区\n${state.siteUrl}\n点击打开菜单`;
    }
  }

  dispose(): void {
    this.item.dispose();
  }
}
