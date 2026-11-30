#!/usr/bin/env node
// 预览对照回归：把本地预览的渲染结果与站点真实引擎的渲染结果逐样本对比。
// 站点侧快照通过 `node scripts/preview-check.mjs capture-code` 生成的浏览器脚本采集。
import { createRequire } from 'node:module';
import { readFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const root = path.dirname(scriptDir);
const samplesPath = path.join(scriptDir, 'preview-check', 'samples.json');
const defaultSitePath = path.join(scriptDir, 'preview-check', 'site-render.json');
const samples = JSON.parse(readFileSync(samplesPath, 'utf8'));
const siteUrl = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).contributes.configuration
  .properties['shuiyuan.siteUrl'].default;

const command = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : 'compare';

if (command === 'capture-code') {
  printCaptureCode();
} else if (command === 'compare') {
  await compare();
} else {
  console.error(`未知命令：${command}（可用：compare / capture-code）`);
  process.exit(2);
}

function printCaptureCode() {
  const snippet = `(async () => {
  const samples = ${JSON.stringify(samples, null, 2)};
  try {
    const text = window.require('discourse/lib/text');
    const cook = await text.generateCookFunction({ previewing: true });
    const results = {};
    for (const [name, md] of Object.entries(samples)) {
      try {
        results[name] = String(cook(md));
      } catch (error) {
        results[name] = 'ERROR: ' + error;
      }
    }
    let siteVersion = 'unknown';
    try {
      const about = await (await fetch('/about.json', { headers: { Accept: 'application/json' } })).json();
      siteVersion = (about.about && about.about.version) || siteVersion;
    } catch {}
    const payload = { capturedAt: new Date().toISOString(), siteVersion, results };
    const json = JSON.stringify(payload, null, 2);
    if (typeof copy === 'function') {
      copy(json);
      console.log('已复制到剪贴板，保存为 scripts/preview-check/site-render.json');
    } else {
      console.log(json);
    }
  } catch (error) {
    console.error('无法调用站点引擎（请在已登录、加载完成的水源页面执行）：', error);
  }
})();`;
  console.log('// 1. 在浏览器里登录水源并打开任意页面，待页面加载完成');
  console.log('// 2. 打开开发者工具 Console，粘贴以下脚本执行');
  console.log('// 3. 把复制到的 JSON 保存为 scripts/preview-check/site-render.json');
  console.log('');
  console.log(snippet);
}

async function compare() {
  const siteIndex = process.argv.indexOf('--site');
  const sitePath = siteIndex > 0 ? path.resolve(process.argv[siteIndex + 1]) : defaultSitePath;
  let site;
  try {
    site = JSON.parse(readFileSync(sitePath, 'utf8'));
  } catch (error) {
    console.error(`读取站点快照失败：${sitePath}`);
    console.error(`先生成快照：node scripts/preview-check.mjs capture-code（${error.message}）`);
    process.exit(2);
  }

  const siteResults = site.results || {};
  const missing = Object.keys(samples).filter((name) => !(name in siteResults));
  const extra = Object.keys(siteResults).filter((name) => !(name in samples));
  if (missing.length || extra.length) {
    console.error('站点快照与当前样本集不一致，请重新采集：');
    if (missing.length) {
      console.error(`  快照缺少样本：${missing.join(', ')}`);
    }
    if (extra.length) {
      console.error(`  快照多余样本：${extra.join(', ')}`);
    }
    process.exit(2);
  }

  const renderPostMarkdown = await loadLocalRenderer();
  const rows = [];
  const failures = [];
  for (const [name, markdown] of Object.entries(samples)) {
    const siteHtml = String(siteResults[name] ?? '');
    const localHtml = renderPostMarkdown(markdown, { emojiMap: new Map(), siteUrl });
    const siteInfo = analyze(siteHtml);
    const localInfo = analyze(localHtml);
    const leftoverEqual = JSON.stringify(siteInfo.leftover) === JSON.stringify(localInfo.leftover);
    const textEqual = siteInfo.text === localInfo.text;
    rows.push({ name, leftoverEqual, textEqual, siteInfo, localInfo });
    if (!leftoverEqual) {
      failures.push(rows[rows.length - 1]);
    }
  }

  const nameWidth = Math.max(6, ...rows.map((row) => row.name.length));
  console.log(`站点快照：${site.capturedAt ?? '未知时间'}  Discourse ${site.siteVersion ?? '未知版本'}`);
  console.log('');
  console.log(`${pad('样本', nameWidth)}  残留对比      文本对比`);
  for (const row of rows) {
    const leftover = row.leftoverEqual ? '一致' : '不一致 ✗';
    const text = row.leftoverEqual ? (row.textEqual ? '一致' : '近似差异') : '—';
    console.log(`${pad(row.name, nameWidth)}  ${pad(leftover, 12)}  ${text}`);
  }

  for (const row of failures) {
    console.log('');
    console.log(`[残留差异] ${row.name}`);
    console.log(`  站点残留：${formatLeftover(row.siteInfo.leftover)}`);
    console.log(`  本地残留：${formatLeftover(row.localInfo.leftover)}`);
  }

  const textDiffs = rows.filter((row) => row.leftoverEqual && !row.textEqual);
  if (textDiffs.length) {
    console.log('');
    console.log('文本近似差异（仅供参考，不判失败）：');
    for (const row of textDiffs) {
      const diff = firstDiff(row.siteInfo.text, row.localInfo.text);
      console.log(`  ${row.name}：站点「${trim(diff.site)}」 / 本地「${trim(diff.local)}」`);
    }
  }

  console.log('');
  if (failures.length) {
    console.log(`结论：${failures.length} 个样本的 BBCode 残留不一致，需检查本地预览与站点行为的差异。`);
    process.exit(1);
  }
  console.log('结论：所有样本的 BBCode 残留一致。');
}

async function loadLocalRenderer() {
  const outDir = mkdtempSync(path.join(tmpdir(), 'shuiyuan-preview-check-'));
  const outfile = path.join(outDir, 'markdown.cjs');
  await build({
    entryPoints: [path.join(root, 'src', 'markdown.ts')],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile,
    logLevel: 'silent',
  });
  const require = createRequire(pathToFileURL(outfile));
  return require(outfile).renderPostMarkdown;
}

function analyze(html) {
  const text = html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  const leftover = [...new Set(text.match(/\[[^\]\n]{1,60}\]/g) || [])].sort();
  return { text, leftover };
}

function firstDiff(siteText, localText) {
  let index = 0;
  while (index < siteText.length && index < localText.length && siteText[index] === localText[index]) {
    index += 1;
  }
  const from = Math.max(0, index - 20);
  return {
    site: siteText.slice(from, index + 40),
    local: localText.slice(from, index + 40),
  };
}

function pad(value, width) {
  return value + ' '.repeat(Math.max(0, width - [...value].length));
}

function formatLeftover(list) {
  return list.length ? list.join(' ') : '（无）';
}

function trim(value) {
  return value.length > 70 ? value.slice(0, 70) + '…' : value;
}
