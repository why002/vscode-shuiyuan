import * as vscode from 'vscode';

export function isInsideFrontmatter(
  document: vscode.TextDocument,
  position: vscode.Position,
): boolean {
  if (document.lineAt(0).text.trim() !== '---') {
    return false;
  }
  if (position.line === 0) {
    return true;
  }
  for (let line = 1; line < document.lineCount; line += 1) {
    if (document.lineAt(line).text.trim() === '---') {
      return position.line <= line;
    }
  }
  return true;
}

export function isInsideCode(
  document: vscode.TextDocument,
  position: vscode.Position,
  linePrefix: string,
): boolean {
  const ticks = linePrefix.match(/`+/g);
  if (ticks) {
    let total = 0;
    for (const run of ticks) {
      total += run.length;
    }
    if (total % 2 === 1) {
      return true;
    }
  }
  let inFence = false;
  for (let line = 0; line < position.line; line += 1) {
    if (/^\s*(```|~~~)/.test(document.lineAt(line).text)) {
      inFence = !inFence;
    }
  }
  return inFence;
}
