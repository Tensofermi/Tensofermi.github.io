# WebDAV Notes（Obsidian / Notion 风格知识库）

面向 PC 与手机浏览器的无后端个人笔记与项目计划工作台，直接通过 WebDAV 协议将内容保存在你自己的网盘中（支持坚果云、Nextcloud、Alist/OpenList 或任意标准 WebDAV 服务）。

## 设计理念与核心特性

- **项目空间与页面树（Notion + Obsidian）**：左侧可折叠的项目与子页面树（`Ctrl/Cmd + \` 收起进入专注模式），支持项目空间拖拽排序，以及子页面在**同项目内拖拽排序**与**跨项目拖拽变更归属**（拖到折叠项目行可自动展开或松手直入），点击项目名进入卡片总览与进度统计，点击 `+` 直接在该项目下新建页面。
- **居中大画布与三模式切换**：支持 **阅读**、**分栏（桌面实时预览）**、**编辑**；顶部为 Notion 风格图标、无边框大标题、所属项目、标签与清单进度属性条。
- **交互式 Markdown 清单**：在阅读/分栏模式下直接点击 `- [ ]` 复选框即可勾选完成并自动同步回坚果云；侧栏「全部待办」自动聚合所有笔记中的待办任务。
- **Obsidian 式写作效率**：回车自动续写清单/列表、`Tab` 缩进、输入 `/` 呼出斜杠命令菜单、`Ctrl/Cmd + K` 全局快速搜索与跳转、桌面右侧自动生成文档大纲目录（TOC）。
- **完整 LaTeX 公式与 Markdown 排版**：自托管 KaTeX（离线可用、不依赖外部 CDN），支持 `$...$`、`$$...$$`、`\(...\)`、`\[...\]` 及顶层 `align`/`equation`/`gather` 环境，同时支持 GFM 表格（单元格内含 `$|\psi\rangle$` 竖线不错列）、多行引用块与代码块隔离。
- **防误删二次确认**：删除页面与项目空间前弹出明确确认弹窗（删除项目时自动保留内部页面并移入「快速记录」），删除页面后还提供 5.5 秒撤销提示。
- **多端防覆盖合并与省限流**：单 JSON 存储（默认 `WebDAVNotes/data.json`）+ 本地缓存 + 防抖上传 + 按条目 `updatedAt` 软删除合并。
- **移动端适配与 PWA**：手机端抽屉侧栏 + 单栏大画布，明暗主题与主站 `site-theme` 同步，可添加到手机主屏幕。

## 对接坚果云（Jianguoyun）说明

由于坚果云官方 `https://dav.jianguoyun.com/dav/` 默认未返回浏览器 CORS 跨域头，从 GitHub Pages（`https://tensofermi.github.io`）直连会被浏览器拦截，需要一层无状态透传代理：

1. **PC + 手机随时使用（推荐）**：
   - 将 [`proxy/cloudflare-worker.js`](./proxy/cloudflare-worker.js) 部署到 Cloudflare Workers（代码已锁定仅转发到 `dav.jianguoyun.com`，不记录密码日志）。
   - 在页面「连接网盘」的「CORS 转发代理地址」填入 `https://<你的 Worker 域名>/dav/`，也可收藏 `?proxy=https://<你的 Worker 域名>/dav/` 链接在手机端自动预填。
2. **本机临时测试**：
   ```bash
   node featured/webdav-notes/proxy/local-proxy.mjs
   ```
   代理地址填入 `http://127.0.0.1:8787/dav/`。
