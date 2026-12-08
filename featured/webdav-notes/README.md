# WebDAV Notes（Notion / Obsidian 风格零后端云笔记）

面向 PC 与手机浏览器的纯静态个人知识库，不依赖任何后端服务器与数据库，直接通过标准 WebDAV 协议将笔记同步到你自己的网盘（坚果云、Nextcloud、Alist/OpenList 等）。定位为**纯文字 + Markdown + LaTeX 公式 + Mermaid 图表**，强调零锁定、可离线、可迁移。

## 核心特性

- **项目空间与页面树**：左侧支持项目空间拖拽排序、页面同项目排序与跨项目拖拽（悬停折叠项目自动展开），点击项目名进入卡片总览与清单进度统计。
- **三视图画布与效率编辑**：支持**阅读 / 分栏（桌面实时预览）/ 编辑**；支持 `/` 斜杠命令、`Tab` 缩进、列表回车续写、`⌘K / Ctrl+K` 全局搜索与新建、桌面右侧自动大纲（TOC）以及阅读态直接勾选 `- [ ]` 待办并聚合至「全部待办」。
- **自托管 LaTeX + Mermaid**：自托管 KaTeX `0.19.1`（全字体预缓存离线可用）与按需懒加载 Mermaid `11.12.2`（`securityLevel: 'strict'` + `htmlLabels: false` + 浅/深色自动重绘 + 缩放/源码切换），零外部 CDN 依赖、严格 `script-src 'self'` CSP。
- **v3 分文件增量同步与 IndexedDB 存储**：云端采用 `index.json`（轻量元数据 + SHA-256 哈希 + `bodyFile` 指针）+ 不可变内容寻址 `notes/<id>.<hash8>.md`（兼容回读旧 `notes/<id>.md`）两阶段写入、`If-Match` / `If-None-Match: *` 乐观锁与提交后旧版清理；浏览器侧采用 IndexedDB 突破 5 MB `localStorage` 上限，支持新设备秒开目录、按需拉取正文与后台静默预热。
- **零依赖 ZIP 导出 / 完整备份 / 导入**：左下角提供「导出 MD」（按项目筛选与自选单篇/ZIP/合并导出）、「备份」（打包 `projects/<项目>/*.md` + `manifest.json` 完整迁移包）与「导入」（支持单/多 `.md`、本应用 `.zip`/`.json` 备份与外部 Obsidian/文件夹 `.zip`）。
- **安全与 PWA**：凭据默认仅存 `sessionStorage`，可选 Web Crypto AES-GCM-256（PBKDF2 60 万次迭代）本地口令加密；支持离线 Service Worker 与手机主屏幕安装。

## 对接坚果云（CORS 转发代理）

由于坚果云 `https://dav.jianguoyun.com/dav/` 默认不返回浏览器 CORS 头，从 GitHub Pages 访问需要一层无状态透传代理（若使用支持 CORS 的自建 WebDAV，可留空直连）：

1. **云端多端可用（推荐）**：将 [`proxy/cloudflare-worker.js`](./proxy/cloudflare-worker.js) 部署到 Cloudflare Workers（代码已锁定仅转发至 `dav.jianguoyun.com` 且限制来源域名，不记录凭据）。在「连接网盘 → CORS 转发代理地址」填入 `https://<你的 Worker 域名>/dav/`，也可收藏带 `?proxy=...` 参数的书签。
2. **本机临时测试**：
   ```bash
   node featured/webdav-notes/proxy/local-proxy.mjs
   ```
   代理地址填入 `http://127.0.0.1:8787/dav/`。
