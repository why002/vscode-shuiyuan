# 参与开发

## 环境

- Node.js（建议 20+）与 npm
- VS Code（用于 F5 调试扩展宿主）

## 常用命令

```bash
npm install        # 安装依赖
npm run typecheck  # TypeScript 类型检查
npm run build      # esbuild 开发构建（含 sourcemap）
npm run watch      # 监听构建
npm run package    # 生产构建并用 vsce 打包出 vscode-shuiyuan-*.vsix
npm run preview:check   # 预览对照回归（本地渲染 vs 站点引擎快照）
npm run preview:capture # 打印浏览器采集脚本，在已登录水源页面控制台执行后把 JSON 存为快照
```

提交前至少执行 `npm run typecheck && npm run build`；发布前执行 `npm run package`。

## 调试

用 VS Code 打开本仓库，按 F5 启动扩展开发宿主（会自动打开 `test-workspace`）。

> 仓库的 `.vscode/settings.json` 已设置 `"debug.javascript.enableNetworkView": false`，用于规避 VS Code 1.139+ 中 js-debug Network 视图导致扩展宿主以 code 134 崩溃的已知问题（[microsoft/vscode#336233](https://github.com/microsoft/vscode/issues/336233)）。若 F5 闪退，先确认该设置仍在、且 VS Code 打开的是仓库根目录。

## 扩展图标

扩展图标由 `resources/icon.svg` 导出，修改后用 Inkscape 重新生成 `resources/icon.png`（512×512，打包与市场中展示的即此 PNG）：

```bash
inkscape resources/icon.svg -w 512 -h 512 -o resources/icon.png
```

## 约定

代码结构、必须遵守的协作约定与架构速览见 [AGENTS.md](AGENTS.md)。
