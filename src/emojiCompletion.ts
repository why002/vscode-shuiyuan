import * as vscode from 'vscode';
import { DiscourseApi } from './api';
import { AuthService } from './auth';
import { getSiteUrl } from './config';

const RETRY_MS = 60_000;

interface EmojiItemData {
  name: string;
  imageUrl: string;
}

export function registerEmojiCompletion(
  api: DiscourseApi,
  auth: AuthService,
  log: (message: string) => void,
): vscode.Disposable {
  let retrySite = '';
  let retryAt = 0;
  const pending = new WeakMap<vscode.CompletionItem, EmojiItemData>();

  const provider: vscode.CompletionItemProvider = {
    async provideCompletionItems(document, position): Promise<vscode.CompletionList | undefined> {
      if (!auth.isLoggedIn) {
        return undefined;
      }
      const siteUrl = getSiteUrl();
      if (siteUrl === retrySite && Date.now() < retryAt) {
        return undefined;
      }

      const linePrefix = document.lineAt(position.line).text.slice(0, position.character);
      const match = /:([\w+-]*)$/.exec(linePrefix);
      if (!match) {
        return undefined;
      }
      const start = position.character - match[0].length;
      // 避免 http://、10:30 等场景误触发
      if (start > 0 && /[A-Za-z0-9/]/.test(linePrefix[start - 1])) {
        return undefined;
      }

      let emojis: Map<string, string>;
      try {
        emojis = await api.getEmojis();
      } catch (error) {
        retrySite = siteUrl;
        retryAt = Date.now() + RETRY_MS;
        log(`emoji 补全加载失败：${error instanceof Error ? error.message : String(error)}`);
        return undefined;
      }

      const base = `${siteUrl}/`;
      const range = new vscode.Range(position.line, start, position.line, position.character);
      const items: vscode.CompletionItem[] = [];
      for (const [name, url] of emojis) {
        let imageUrl: string;
        try {
          imageUrl = new URL(url, base).toString();
        } catch {
          continue;
        }
        const item = new vscode.CompletionItem(`:${name}:`, vscode.CompletionItemKind.Value);
        item.filterText = `:${name}`;
        item.insertText = `:${name}: `;
        item.range = range;
        item.detail = '水源 emoji';
        pending.set(item, { name, imageUrl });
        items.push(item);
      }
      return new vscode.CompletionList(items, false);
    },

    resolveCompletionItem(item) {
      const data = pending.get(item);
      if (data) {
        const doc = new vscode.MarkdownString();
        doc.isTrusted = true;
        doc.appendMarkdown(`![${data.name}](${data.imageUrl})\n\n\`:${data.name}:\``);
        item.documentation = doc;
      }
      return item;
    },
  };

  return vscode.languages.registerCompletionItemProvider({ language: 'shuiyuan' }, provider, ':');
}
