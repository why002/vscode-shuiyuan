import * as vscode from 'vscode';

interface LatexCommand {
  label: string;
  insert: string;
  detail: string;
  documentation: string;
  filterText?: string;
  kind: vscode.CompletionItemKind;
}

interface CommandGroup {
  sort: string;
  items: LatexCommand[];
}

function cmd(name: string, args: string, detail: string, label = `\\${name}`): LatexCommand {
  return {
    label,
    insert: `\\${name}${args}`,
    detail,
    documentation: `\`${label}\`：${detail}。`,
    filterText: `\\${name}`,
    kind: vscode.CompletionItemKind.Function,
  };
}

function sym(name: string, detail: string): LatexCommand {
  return {
    label: `\\${name}`,
    insert: `\\${name} `,
    detail,
    documentation: `\`\\${name}\`：${detail}。`,
    kind: vscode.CompletionItemKind.Constant,
  };
}

function space(name: string, detail: string): LatexCommand {
  return {
    label: `\\${name}`,
    insert: `\\${name} `,
    detail,
    documentation: `\`\\${name}\`：${detail}。`,
    kind: vscode.CompletionItemKind.Operator,
  };
}

const STRUCTURES: LatexCommand[] = [
  cmd('frac', '{${1:分子}}{${2:分母}}', '分数'),
  cmd('dfrac', '{${1:分子}}{${2:分母}}', '大号分数'),
  cmd('tfrac', '{${1:分子}}{${2:分母}}', '小号分数'),
  cmd('sqrt', '{${1:x}}', '平方根', '\\sqrt{…}'),
  cmd('sqrt', '[${1:n}]{${2:x}}', 'n 次方根', '\\sqrt[n]{…}'),
  cmd('binom', '{${1:n}}{${2:k}}', '组合数'),
  cmd('text', '{${1:文字}}', '公式中的正体文字'),
  cmd('operatorname', '{${1:函数名}}', '自定义函数名（正体）'),
  cmd('boxed', '{${1:x}}', '给公式加方框'),
  cmd('tag', '{${1:1}}', '公式编号（仅块级公式）'),
  cmd('left', '(${1:x}\\right)', '自适应大小括号', '\\left( … \\right)'),
  cmd('left', '|${1:x}\\right|', '绝对值（自适应竖线）', '\\left| … \\right|'),
  cmd('left', '\\Vert ${1:x}\\right\\Vert', '范数（自适应双竖线）', '\\left\\Vert … \\right\\Vert'),
  cmd('overline', '{${1:x}}', '上划线'),
  cmd('underline', '{${1:x}}', '下划线'),
  cmd('overbrace', '{${1:x}}^{${2:说明}}', '上花括号标注'),
  cmd('underbrace', '{${1:x}}_{${2:说明}}', '下花括号标注'),
  cmd('overset', '{${1:上}}{${2:基}}', '在符号上方叠加'),
  cmd('underset', '{${1:下}}{${2:基}}', '在符号下方叠加'),
  cmd('stackrel', '{${1:上}}{${2:基}}', '在符号上方叠加（关系符）'),
  cmd('vec', '{${1:v}}', '向量箭头'),
  cmd('hat', '{${1:x}}', '帽子符号'),
  cmd('widehat', '{${1:abc}}', '宽帽子符号'),
  cmd('tilde', '{${1:x}}', '波浪号'),
  cmd('widetilde', '{${1:abc}}', '宽波浪号'),
  cmd('bar', '{${1:x}}', '上横线（平均值）'),
  cmd('dot', '{${1:x}}', '一个点（时间导数）'),
  cmd('ddot', '{${1:x}}', '两个点（二阶导数）'),
  cmd('frac', '{\\partial ${1:f}}{\\partial ${2:x}}', '偏导数', '\\frac{\\partial …}{\\partial …}'),
  cmd('frac', '{\\mathrm{d}${1:y}}{\\mathrm{d}${2:x}}', '导数', '\\frac{\\mathrm{d}…}{\\mathrm{d}…}'),
  cmd('textcolor', '{${1:red}}{${2:文字}}', '彩色文字'),
  cmd('colorbox', '{${1:yellow}}{${2:文字}}', '文字背景色'),
];

const GREEK_LETTERS: Array<[string, string]> = [
  ['alpha', 'α'],
  ['beta', 'β'],
  ['gamma', 'γ'],
  ['delta', 'δ'],
  ['epsilon', 'ϵ'],
  ['varepsilon', 'ε'],
  ['zeta', 'ζ'],
  ['eta', 'η'],
  ['theta', 'θ'],
  ['vartheta', 'ϑ'],
  ['iota', 'ι'],
  ['kappa', 'κ'],
  ['lambda', 'λ'],
  ['mu', 'μ'],
  ['nu', 'ν'],
  ['xi', 'ξ'],
  ['pi', 'π'],
  ['varpi', 'ϖ'],
  ['rho', 'ρ'],
  ['varrho', 'ϱ'],
  ['sigma', 'σ'],
  ['varsigma', 'ς'],
  ['tau', 'τ'],
  ['upsilon', 'υ'],
  ['phi', 'ϕ'],
  ['varphi', 'φ'],
  ['chi', 'χ'],
  ['psi', 'ψ'],
  ['omega', 'ω'],
  ['Gamma', 'Γ'],
  ['Delta', 'Δ'],
  ['Theta', 'Θ'],
  ['Lambda', 'Λ'],
  ['Xi', 'Ξ'],
  ['Pi', 'Π'],
  ['Sigma', 'Σ'],
  ['Upsilon', 'Υ'],
  ['Phi', 'Φ'],
  ['Psi', 'Ψ'],
  ['Omega', 'Ω'],
];

const OPERATORS: LatexCommand[] = [
  sym('times', '乘号 ×'),
  sym('cdot', '点乘 ⋅'),
  sym('div', '除号 ÷'),
  sym('pm', '正负号 ±'),
  sym('mp', '负正号 ∓'),
  sym('ast', '星号运算符 ∗'),
  sym('star', '星号 ⋆'),
  sym('circ', '复合 ∘'),
  sym('bullet', '圆点 ∙'),
  sym('oplus', '直和 ⊕'),
  sym('otimes', '张量积 ⊗'),
  sym('odot', '圆点积 ⊙'),
  sym('le', '小于等于 ≤'),
  sym('leq', '小于等于 ≤'),
  sym('ge', '大于等于 ≥'),
  sym('geq', '大于等于 ≥'),
  sym('neq', '不等于 ≠'),
  sym('approx', '约等于 ≈'),
  sym('equiv', '等价/恒等 ≡'),
  sym('sim', '相似 ∼'),
  sym('simeq', '渐近相等 ≃'),
  sym('cong', '全等 ≅'),
  sym('propto', '正比于 ∝'),
  sym('ll', '远小于 ≪'),
  sym('gg', '远大于 ≫'),
  sym('mid', '整除/条件竖线 ∣'),
  sym('parallel', '平行 ∥'),
  sym('perp', '垂直 ⊥'),
  sym('in', '属于 ∈'),
  sym('notin', '不属于 ∉'),
  sym('ni', '包含元素 ∋'),
  sym('subset', '真子集 ⊂'),
  sym('supset', '真超集 ⊃'),
  sym('subseteq', '子集 ⊆'),
  sym('supseteq', '超集 ⊇'),
  sym('cup', '并集 ∪'),
  sym('cap', '交集 ∩'),
  sym('setminus', '差集 ∖'),
  sym('emptyset', '空集 ∅'),
  sym('varnothing', '空集 ∅'),
  sym('forall', '任意 ∀'),
  sym('exists', '存在 ∃'),
  sym('nexists', '不存在 ∄'),
  sym('land', '逻辑与 ∧'),
  sym('lor', '逻辑或 ∨'),
  sym('lnot', '逻辑非 ¬'),
  sym('neg', '逻辑非 ¬'),
  sym('therefore', '所以 ∴'),
  sym('because', '因为 ∵'),
  sym('infty', '无穷 ∞'),
  sym('partial', '偏导 ∂'),
  sym('nabla', '梯度算子 ∇'),
  sym('angle', '角 ∠'),
  sym('triangle', '三角形 △'),
  sym('hbar', '约化普朗克常数 ℏ'),
  sym('ell', '手写体 l ℓ'),
  sym('prime', '撇号 ′'),
  sym('aleph', '阿列夫数 ℵ'),
  sym('Re', '实部 ℜ'),
  sym('Im', '虚部 ℑ'),
  sym('cdots', '水平省略号 ⋯'),
  sym('ldots', '省略号 …'),
  sym('dots', '省略号 …'),
  sym('vdots', '纵向省略号 ⋮'),
  sym('ddots', '斜向省略号 ⋱'),
  sym('to', '右箭头 →'),
  sym('rightarrow', '右箭头 →'),
  sym('leftarrow', '左箭头 ←'),
  sym('leftrightarrow', '双向箭头 ↔'),
  sym('Rightarrow', '蕴含箭头 ⇒'),
  sym('Leftarrow', '反向蕴含箭头 ⇐'),
  sym('Leftrightarrow', '等价箭头 ⇔'),
  sym('longrightarrow', '长右箭头 ⟶'),
  sym('longleftarrow', '长左箭头 ⟵'),
  sym('Longrightarrow', '长蕴含箭头 ⟹'),
  sym('mapsto', '映射箭头 ↦'),
  sym('uparrow', '上箭头 ↑'),
  sym('downarrow', '下箭头 ↓'),
  sym('updownarrow', '上下箭头 ↕'),
  sym('nearrow', '右上箭头 ↗'),
  sym('searrow', '右下箭头 ↘'),
  sym('rightleftharpoons', '可逆反应箭头 ⇌'),
  sym('hookrightarrow', '嵌入箭头 ↪'),
  cmd('xrightarrow', '{${1:说明}}', '带说明的右箭头'),
];

const BIG_OPERATORS: LatexCommand[] = [
  cmd('sum', '_{${1:i=1}}^{${2:n}}', '求和', '\\sum_{…}^{…}'),
  cmd('prod', '_{${1:i=1}}^{${2:n}}', '连乘', '\\prod_{…}^{…}'),
  cmd('coprod', '_{${1:i=1}}^{${2:n}}', '余积', '\\coprod_{…}^{…}'),
  cmd('int', '_{${1:a}}^{${2:b}} ${3:f(x)}\\,\\mathrm{d}x', '定积分', '\\int_{…}^{…} … dx'),
  cmd('iint', '_{${1:D}} ${2:f}\\,\\mathrm{d}A', '二重积分', '\\iint_{…} … dA'),
  cmd('iiint', '_{${1:V}} ${2:f}\\,\\mathrm{d}V', '三重积分', '\\iiint_{…} … dV'),
  cmd('oint', '_{${1:C}} ${2:f}\\,\\mathrm{d}s', '环路积分', '\\oint_{…} … ds'),
  cmd('lim', '_{${1:x \\to 0}}', '极限', '\\lim_{…}'),
  cmd('limsup', '_{${1:n \\to \\infty}}', '上极限', '\\limsup_{…}'),
  cmd('liminf', '_{${1:n \\to \\infty}}', '下极限', '\\liminf_{…}'),
  sym('sup', '上确界 sup'),
  sym('inf', '下确界 inf'),
  sym('max', '最大值 max'),
  sym('min', '最小值 min'),
  sym('sin', '正弦 sin'),
  sym('cos', '余弦 cos'),
  sym('tan', '正切 tan'),
  sym('cot', '余切 cot'),
  sym('sec', '正割 sec'),
  sym('csc', '余割 csc'),
  sym('arcsin', '反正弦 arcsin'),
  sym('arccos', '反余弦 arccos'),
  sym('arctan', '反正切 arctan'),
  sym('sinh', '双曲正弦 sinh'),
  sym('cosh', '双曲余弦 cosh'),
  sym('tanh', '双曲正切 tanh'),
  sym('coth', '双曲余切 coth'),
  sym('exp', '指数 exp'),
  sym('log', '对数 log'),
  sym('ln', '自然对数 ln'),
  sym('lg', '常用对数 lg'),
  sym('det', '行列式 det'),
  sym('dim', '维数 dim'),
  sym('gcd', '最大公约数 gcd'),
  sym('hom', '同态 hom'),
  sym('ker', '核 ker'),
  sym('deg', '次数 deg'),
  sym('arg', '辐角 arg'),
  sym('Pr', '概率 Pr'),
];

const FONTS: LatexCommand[] = [
  cmd('mathbb', '{R}', '实数集 ℝ', '\\mathbb{R}'),
  cmd('mathbb', '{N}', '自然数集 ℕ', '\\mathbb{N}'),
  cmd('mathbb', '{Z}', '整数集 ℤ', '\\mathbb{Z}'),
  cmd('mathbb', '{Q}', '有理数集 ℚ', '\\mathbb{Q}'),
  cmd('mathbb', '{C}', '复数集 ℂ', '\\mathbb{C}'),
  cmd('mathbb', '{${1:R}}', '黑板粗体', '\\mathbb{…}'),
  cmd('mathcal', '{${1:F}}', '花体大写'),
  cmd('mathbf', '{${1:x}}', '粗体'),
  cmd('mathit', '{${1:x}}', '斜体'),
  cmd('mathrm', '{${1:x}}', '正体'),
  cmd('mathsf', '{${1:x}}', '无衬线体'),
  cmd('mathtt', '{${1:x}}', '等宽体'),
  cmd('mathfrak', '{${1:g}}', '哥特体'),
  cmd('boldsymbol', '{${1:\\alpha}}', '粗体符号'),
];

const SPACING: LatexCommand[] = [
  space(',', '窄空格'),
  space(':', '中空格'),
  space(';', '宽空格'),
  space('!', '负空格'),
  space('quad', '一个 em 的空格'),
  space('qquad', '两个 em 的空格'),
];

const ENVIRONMENTS: Array<[string, string]> = [
  ['align', '多行对齐公式（&= 对齐，\\\\ 换行）'],
  ['aligned', '嵌入使用的对齐块'],
  ['equation', '单行公式'],
  ['gather', '多行居中公式'],
  ['gathered', '嵌入使用的居中块'],
  ['cases', '分段函数'],
  ['matrix', '矩阵（无括号）'],
  ['pmatrix', '矩阵（圆括号）'],
  ['bmatrix', '矩阵（方括号）'],
  ['Bmatrix', '矩阵（花括号）'],
  ['vmatrix', '行列式（竖线）'],
  ['Vmatrix', '矩阵（双竖线）'],
  ['smallmatrix', '小号矩阵'],
  ['array', '自定义列格式的表格'],
  ['split', '拆分行'],
];

const ENVIRONMENT_ITEMS: LatexCommand[] = ENVIRONMENTS.map(([env, detail]) => ({
  label: `\\begin{${env}}`,
  insert: `\\begin{${env}}\n$0\n\\end{${env}}`,
  detail: `环境 · ${detail}`,
  documentation: `\`\\begin{${env}} … \\end{${env}}\`：${detail}。`,
  filterText: `\\begin{${env}}`,
  kind: vscode.CompletionItemKind.Class,
}));

const GROUPS: CommandGroup[] = [
  { sort: '00', items: STRUCTURES },
  {
    sort: '10',
    items: GREEK_LETTERS.map(([name, char]) => ({
      label: `\\${name}`,
      insert: `\\${name} `,
      detail: `希腊字母 ${char}`,
      documentation: `\`\\${name}\`：希腊字母 ${char}。`,
      kind: vscode.CompletionItemKind.Constant,
    })),
  },
  { sort: '20', items: OPERATORS },
  { sort: '40', items: BIG_OPERATORS },
  { sort: '50', items: FONTS },
  { sort: '60', items: SPACING },
  { sort: '70', items: ENVIRONMENT_ITEMS },
];

function toMarkdownString(markdown: string): vscode.MarkdownString {
  const doc = new vscode.MarkdownString(markdown);
  doc.supportHtml = false;
  return doc;
}

export function registerLatexCompletion(): vscode.Disposable {
  const provider: vscode.CompletionItemProvider = {
    provideCompletionItems(document, position) {
      const lineText = document.lineAt(position.line).text;
      const linePrefix = lineText.slice(0, position.character);

      const environmentMatch = /(\\begin|\\end)\{[A-Za-z*]*$/.exec(linePrefix);
      if (environmentMatch) {
        if (!isInsideMath(document, position)) {
          return undefined;
        }
        return environmentCompletion(position, environmentMatch);
      }

      const dollarMatch = /(?<!\\)(\$+)$/.exec(linePrefix);
      if (dollarMatch) {
        if (dollarMatch[1].length > 2 || isInCodeContext(document, position, linePrefix)) {
          return undefined;
        }
        const before = new vscode.Position(position.line, position.character - dollarMatch[0].length);
        if (isInsideMath(document, before)) {
          return undefined;
        }
        return dollarCompletion(position, dollarMatch[0].length, dollarMatch[1].length);
      }

      const commandMatch = /\\[A-Za-z]*$/.exec(linePrefix);
      if (commandMatch) {
        if (!isInsideMath(document, position)) {
          return undefined;
        }
        return commandCompletion(position, commandMatch[0].length);
      }

      return undefined;
    },
  };

  return vscode.languages.registerCompletionItemProvider({ language: 'shuiyuan' }, provider, '\\', '$', '{');
}

function commandCompletion(position: vscode.Position, length: number): vscode.CompletionList {
  const range = new vscode.Range(position.line, position.character - length, position.line, position.character);
  const items: vscode.CompletionItem[] = [];
  for (const group of GROUPS) {
    group.items.forEach((entry, index) => {
      const item = new vscode.CompletionItem(entry.label, entry.kind);
      item.insertText = new vscode.SnippetString(entry.insert);
      item.range = range;
      item.filterText = entry.filterText ?? entry.label;
      item.detail = `水源 LaTeX · ${entry.detail}`;
      item.documentation = toMarkdownString(entry.documentation);
      item.sortText = `${group.sort}${String(index).padStart(2, '0')}`;
      items.push(item);
    });
  }
  return new vscode.CompletionList(items, false);
}

function environmentCompletion(
  position: vscode.Position,
  match: RegExpExecArray,
): vscode.CompletionList {
  const nameLength = position.character - match.index - match[1].length - 1;
  const range = new vscode.Range(position.line, position.character - nameLength, position.line, position.character);
  const begin = match[1] === '\\begin';
  const items = ENVIRONMENTS.map(([env, detail], index) => {
    const item = new vscode.CompletionItem(env, vscode.CompletionItemKind.Class);
    item.insertText = new vscode.SnippetString(
      begin ? `${env}}\n$0\n\\end{${env}}` : `${env}}`,
    );
    item.range = range;
    item.filterText = env;
    item.detail = `水源 LaTeX · 环境 · ${detail}`;
    item.documentation = toMarkdownString(
      begin
        ? `\`\\begin{${env}} … \\end{${env}}\`：${detail}。`
        : `闭合环境 \`\\end{${env}}\`。`,
    );
    item.sortText = String(index).padStart(2, '0');
    return item;
  });
  return new vscode.CompletionList(items, false);
}

function dollarCompletion(
  position: vscode.Position,
  length: number,
  runLength: number,
): vscode.CompletionList {
  const range = new vscode.Range(position.line, position.character - length, position.line, position.character);
  const definitions: Array<{ label: string; insert: string; detail: string; documentation: string }> = [];
  if (runLength === 1) {
    definitions.push({
      label: '$…$',
      insert: '\\$${1:公式}\\$',
      detail: '行内公式',
      documentation: '`$…$`：行内公式，站点用 MathJax 渲染；公式内不能换行。',
    });
    definitions.push({
      label: '\\(…\\)',
      insert: '\\(${1:公式}\\)',
      detail: '行内公式（LaTeX 分隔符）',
      documentation: '`\\(…\\)`：行内公式的 LaTeX 分隔符写法。',
    });
  }
  definitions.push(
    {
      label: '$$…$$',
      insert: '\\$\\$${1:公式}\\$\\$',
      detail: '块级公式',
      documentation: '`$$…$$`：独占一行的块级公式，预览与站点一致居中显示。',
    },
    {
      label: '$$（多行）',
      insert: '\\$\\$\n${1:公式}\n\\$\\$',
      detail: '块级公式（多行）',
      documentation: '`$$` 单独成行包裹公式，适合多行推导。',
    },
    {
      label: '\\[…\\]',
      insert: '\\[${1:公式}\\]',
      detail: '块级公式（LaTeX 分隔符）',
      documentation: '`\\[…\\]`：块级公式的 LaTeX 分隔符写法。',
    },
  );
  const items = definitions.map((definition, index) => {
    const item = new vscode.CompletionItem(definition.label, vscode.CompletionItemKind.Snippet);
    item.insertText = new vscode.SnippetString(definition.insert);
    item.range = range;
    item.detail = `水源 LaTeX · ${definition.detail}`;
    item.documentation = toMarkdownString(definition.documentation);
    item.sortText = String(index).padStart(2, '0');
    return item;
  });
  return new vscode.CompletionList(items, false);
}

interface DocumentMathState {
  inFrontmatter: boolean;
  inFence: boolean;
  inCodeTag: boolean;
  inDollarBlock: boolean;
  inBracketBlock: boolean;
}

function scanStateAbove(document: vscode.TextDocument, line: number): DocumentMathState {
  const state: DocumentMathState = {
    inFrontmatter: document.lineCount > 0 && document.lineAt(0).text.trim() === '---',
    inFence: false,
    inCodeTag: false,
    inDollarBlock: false,
    inBracketBlock: false,
  };
  for (let i = 0; i < line; i += 1) {
    const text = document.lineAt(i).text;
    const trimmed = text.trim();
    if (state.inFrontmatter) {
      if (i > 0 && trimmed === '---') {
        state.inFrontmatter = false;
      }
      continue;
    }
    if (state.inDollarBlock) {
      if (trimmed === '$$') {
        state.inDollarBlock = false;
      }
      continue;
    }
    if (state.inBracketBlock) {
      if (trimmed === '\\]') {
        state.inBracketBlock = false;
      }
      continue;
    }
    if (/^\s*(```|~~~)/.test(text)) {
      state.inFence = !state.inFence;
      continue;
    }
    if (state.inFence) {
      continue;
    }
    const codeTags = text.match(/\[\/?code\]/gi);
    if (codeTags && codeTags.length % 2 === 1) {
      state.inCodeTag = !state.inCodeTag;
    }
    if (state.inCodeTag) {
      continue;
    }
    if (trimmed === '$$') {
      state.inDollarBlock = true;
    } else if (trimmed === '\\[') {
      state.inBracketBlock = true;
    }
  }
  return state;
}

function isInsideMath(document: vscode.TextDocument, position: vscode.Position): boolean {
  const state = scanStateAbove(document, position.line);
  if (state.inFrontmatter || state.inFence || state.inCodeTag) {
    return false;
  }
  if (state.inDollarBlock || state.inBracketBlock) {
    return true;
  }
  const prefix = document.lineAt(position.line).text.slice(0, position.character);
  return isInsideMathPrefix(prefix);
}

function isInsideMathPrefix(prefix: string): boolean {
  const ticks = prefix.match(/`+/g);
  if (ticks && ticks.reduce((total, run) => total + run.length, 0) % 2 === 1) {
    return false;
  }
  const trimmed = prefix.trimStart();
  if (trimmed === '$$' || trimmed === '\\[') {
    return false;
  }
  if (trimmed.startsWith('$$')) {
    const rest = trimmed.slice(2);
    for (let i = 0; i < rest.length; i += 1) {
      if (rest[i] === '\\') {
        i += 1;
      } else if (rest[i] === '$' && rest[i + 1] === '$') {
        return false;
      }
    }
    return true;
  }
  let dollar = false;
  let paren = false;
  let bracket = false;
  for (let i = 0; i < prefix.length; i += 1) {
    const char = prefix[i];
    if (char === '\\') {
      const next = prefix[i + 1];
      if (next === '(') {
        paren = true;
      } else if (next === ')') {
        paren = false;
      } else if (next === '[') {
        bracket = true;
      } else if (next === ']') {
        bracket = false;
      }
      i += 1;
      continue;
    }
    if (char === '$') {
      if (prefix[i + 1] === '$') {
        i += 1;
        continue;
      }
      dollar = !dollar;
    }
  }
  return dollar || paren || bracket;
}

function isInCodeContext(
  document: vscode.TextDocument,
  position: vscode.Position,
  linePrefix: string,
): boolean {
  const state = scanStateAbove(document, position.line);
  if (state.inFrontmatter || state.inFence || state.inCodeTag) {
    return true;
  }
  if (/^\s*(```|~~~)/.test(linePrefix)) {
    return true;
  }
  const ticks = linePrefix.match(/`+/g);
  return Boolean(ticks && ticks.reduce((total, run) => total + run.length, 0) % 2 === 1);
}
