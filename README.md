# 水源社区（VS Code 扩展）

在 VS Code 里撰写、预览、发布和更新上海交通大学水源社区（shuiyuan.sjtu.edu.cn，Discourse）的主题与回帖。

## 功能

- **`.shuiyuan` 专用格式**：frontmatter 用 YAML、正文用 Markdown，带语法高亮；插件只处理 `.shuiyuan`，不影响 `.md`。
- **水源同款预览**：本地渲染，效果与水源网页基本一致，支持 BBCode、HTML 标签、LaTeX 公式、Graphviz、emoji、表格与脚注，明暗主题跟随 VS Code。
- **补全与高亮**：BBCode、HTML 标签、LaTeX 命令与 emoji 短码补全；标签嵌套彩虹高亮。
- **登录**：浏览器设备码授权，凭据保存在 VS Code SecretStorage。
- **发布 / 更新**：发布时集中填写标题、分类、标签，并自动写回帖子关联信息；之后再次发布即为更新。
- **回帖**：回复整个主题或指定楼层，发布后再次发布即更新该回复。
- **主题浏览**：内置阅读器，可直接在阅读器中回复。
- **图片与附件**：插入时复制到帖子目录并插入相对链接，发布时自动上传，成功后清理未被引用的本地副本。
- **临时草稿**：工作区外的临时主题 / 回复草稿，发布成功后自动删除。
- **拉取我的主题**：把已发布主题拉回本地继续编辑。

## 使用

1. 打开一个工作区文件夹，运行「水源: 登录（浏览器授权）」完成登录。
2. 运行「水源: 新建主题」创建 `.shuiyuan` 草稿（或使用临时草稿），直接写作。
3. 按 `Ctrl+Alt+V` 打开水源风格预览，编辑时自动刷新。
4. 按 `Ctrl+Alt+P`，在设置窗口确认标题、分类、标签后发布；回复草稿不弹窗口，直接发布。
5. 图片用 `Ctrl+Alt+U` 插入，表情面板用 `Ctrl+Alt+E`；回帖用「水源: 回复主题…」或主题浏览页的「回复」按钮。

macOS 上快捷键为 `Cmd+Alt+…`。

## 文件格式

文件扩展名为 `.shuiyuan`，正文为 Markdown；frontmatter 可省略，发布时自动补全：

```yaml
---
title: 标题
category_id: 32        # 或 category: 分类中文名
tags: [标签1, 标签2]
topic_id: 12345        # 首次发布后自动写入
post_id: 67890         # 首次发布后自动写入
url: https://shuiyuan.sjtu.edu.cn/t/12345
---
正文……
```

回复草稿用 `reply_to` 标记目标主题，由「水源: 回复主题…」自动创建，无需手写。

## 配置

| 配置项 | 默认值 | 说明 |
| --- | --- | --- |
| `shuiyuan.siteUrl` | `https://shuiyuan.sjtu.edu.cn` | 水源站点地址 |
| `shuiyuan.postsFolder` | `水源` | 帖子文件存放目录 |
| `shuiyuan.defaultCategory` | 空 | 默认分类 ID 或中文名称 |

## 参与开发

开发环境、构建、调试与代码架构见 [CONTRIBUTING.md](CONTRIBUTING.md)。
