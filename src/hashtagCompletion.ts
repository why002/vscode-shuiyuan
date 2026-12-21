import * as vscode from 'vscode';
import { DiscourseApi, HashtagOption } from './api';
import { AuthService } from './auth';
import { isInsideCode, isInsideFrontmatter } from './completionContext';
import { getSiteUrl } from './config';

const RETRY_MS = 60_000;
const CACHE_TTL_MS = 30_000;
const CACHE_LIMIT = 100;

export function registerHashtagCompletion(
  api: DiscourseApi,
  auth: AuthService,
  log: (message: string) => void,
): vscode.Disposable {
  let retrySite = '';
  let retryAt = 0;
  let cacheSite = '';
  const cache = new Map<string, { at: number; items: HashtagOption[] }>();
  const inflight = new Map<string, Promise<HashtagOption[]>>();

  const fetchHashtags = async (term: string): Promise<HashtagOption[]> => {
    const siteUrl = getSiteUrl();
    if (cacheSite !== siteUrl) {
      cacheSite = siteUrl;
      cache.clear();
      inflight.clear();
    }
    const key = term.toLowerCase();
    const cached = cache.get(key);
    if (cached && Date.now() - cached.at < CACHE_TTL_MS) {
      return cached.items;
    }
    const running = inflight.get(key);
    if (running) {
      return running;
    }
    const task = api
      .searchHashtags(term)
      .then((items) => {
        cache.set(key, { at: Date.now(), items });
        if (cache.size > CACHE_LIMIT) {
          const oldest = cache.keys().next().value;
          if (oldest !== undefined) {
            cache.delete(oldest);
          }
        }
        return items;
      })
      .finally(() => {
        inflight.delete(key);
      });
    inflight.set(key, task);
    return task;
  };

  const provider: vscode.CompletionItemProvider = {
    async provideCompletionItems(document, position): Promise<vscode.CompletionList | undefined> {
      if (!auth.isLoggedIn) {
        return undefined;
      }
      const linePrefix = document.lineAt(position.line).text.slice(0, position.character);
      const match = /(?:^|[^\p{L}\p{N}_#/&=→\\])#([\p{L}\p{N}_-]*)$/u.exec(linePrefix);
      if (!match) {
        return undefined;
      }
      if (isInsideFrontmatter(document, position) || isInsideCode(document, position, linePrefix)) {
        return undefined;
      }
      const term = match[1];
      const hashIndex = position.character - term.length - 1;
      const siteUrl = getSiteUrl();
      if (siteUrl === retrySite && Date.now() < retryAt) {
        return undefined;
      }

      let results: HashtagOption[];
      try {
        results = await fetchHashtags(term);
        retryAt = 0;
      } catch (error) {
        retrySite = siteUrl;
        retryAt = Date.now() + RETRY_MS;
        log(`话题标签补全加载失败：${error instanceof Error ? error.message : String(error)}`);
        return undefined;
      }

      const range = new vscode.Range(position.line, hashIndex, position.line, position.character);
      const items = results.map((result, index) => {
        const insert = `#${result.ref}`;
        const kind =
          result.type === 'category'
            ? vscode.CompletionItemKind.Folder
            : result.type === 'channel'
              ? vscode.CompletionItemKind.Module
              : vscode.CompletionItemKind.Reference;
        const item = new vscode.CompletionItem(`#${result.text}`, kind);
        item.filterText = `${insert} ${result.text}`;
        item.insertText = insert;
        item.range = range;
        const typeLabel = result.type === 'category' ? '分类' : result.type === 'tag' ? '标签' : '聊天频道';
        item.detail = [typeLabel, result.secondaryText, result.description].filter(Boolean).join(' · ');
        item.documentation = new vscode.MarkdownString(`插入 \`${insert}\`（${typeLabel}）`);
        item.sortText = String(index).padStart(3, '0');
        return item;
      });
      return new vscode.CompletionList(items, false);
    },
  };

  return vscode.languages.registerCompletionItemProvider({ language: 'shuiyuan' }, provider, '#');
}
