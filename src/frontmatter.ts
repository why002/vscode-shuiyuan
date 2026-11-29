import * as vscode from 'vscode';
import { Document, isSeq, parseDocument } from 'yaml';

const FRONTMATTER_RE = /^(\uFEFF?)---\r?\n([\s\S]*?)\r?\n---(?=\r?\n|$)/;

export interface ParsedFrontmatter {
  data: Record<string, unknown>;
  body: string;
  doc?: Document;
  endOffset: number;
  hasFrontmatter: boolean;
}

export function parseFrontmatter(text: string): ParsedFrontmatter {
  const match = FRONTMATTER_RE.exec(text);
  if (!match) {
    return { data: {}, body: text, endOffset: 0, hasFrontmatter: false };
  }
  const doc = parseDocument(match[2]);
  if (doc.errors.length > 0) {
    throw new Error(`frontmatter YAML 解析失败：${doc.errors[0].message}`);
  }
  const data = (doc.toJS() ?? {}) as Record<string, unknown>;
  let endOffset = match.index + match[0].length;
  if (text.startsWith('\r\n', endOffset)) {
    endOffset += 2;
  } else if (text[endOffset] === '\n') {
    endOffset += 1;
  }
  return {
    data,
    body: text.slice(endOffset),
    doc,
    endOffset,
    hasFrontmatter: true,
  };
}


export function buildFrontmatter(data: Record<string, unknown>): string {
  const doc = new Document(data);
  const tags = doc.get('tags', true);
  if (isSeq(tags)) {
    tags.flow = true;
  }
  const yamlText = doc.toString({ lineWidth: 0 }).trimEnd();
  return `---\n${yamlText}\n---\n\n`;
}

export async function writeFrontmatter(
  document: vscode.TextDocument,
  updates: Record<string, unknown>,
  removeKeys: string[] = [],
): Promise<void> {
  const eol = document.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n';

  const apply = async (): Promise<boolean> => {
    const text = document.getText();
    const bom = text.startsWith('\uFEFF') ? '\uFEFF' : '';
    const parsed = parseFrontmatter(text);
    const edit = new vscode.WorkspaceEdit();

    if (parsed.doc) {
      for (const key of removeKeys) {
        parsed.doc.delete(key);
      }
      for (const [key, value] of Object.entries(updates)) {
        if (value === undefined) {
          continue;
        }
        parsed.doc.set(key, value);
      }
      const tagsNode = parsed.doc.get('tags', true);
      if (isSeq(tagsNode)) {
        tagsNode.flow = true;
      }
      const yamlText = parsed.doc.toString({ lineWidth: 0 }).trimEnd().replace(/\n/g, eol);
      const block = `${bom}---${eol}${yamlText}${eol}---${eol}`;
      edit.replace(document.uri, new vscode.Range(document.positionAt(0), document.positionAt(parsed.endOffset)), block);
    } else {
      const lines: string[] = ['---'];
      for (const [key, value] of Object.entries(updates)) {
        if (value === undefined) {
          continue;
        }
        lines.push(`${key}: ${formatYamlValue(value)}`);
      }
      lines.push('---', '', '');
      edit.insert(document.uri, new vscode.Position(0, 0), bom + lines.join(eol));
    }

    const applied = await vscode.workspace.applyEdit(edit);
    if (applied) {
      await document.save();
    }
    return applied;
  };

  let applied = await apply();
  if (!applied) {
    applied = await apply();
  }
  if (!applied) {
    throw new Error('无法写入 frontmatter（文件可能被占用或存在并发编辑），请手动补充 topic_id / post_id');
  }
}

function formatYamlValue(value: unknown): string {
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => JSON.stringify(String(item))).join(', ')}]`;
  }
  return JSON.stringify(String(value));
}
