# WebDAV Cloud Notes & Todo

面向 PC 与手机浏览器的无后端分组待办与笔记应用，直接通过 WebDAV 协议将内容保存在你自己的网盘中（支持坚果云、Nextcloud、Alist/OpenList 或任意标准 WebDAV 服务）。

## 功能特性

- **类登录体验**：输入 WebDAV 地址、账号与第三方应用密码后，通过 `PROPFIND` 校验并在首次使用时用 `MKCOL` 自动创建专属目录（默认 `WebDAVNotes/data.json`）。
- **分组与视图**：自定义分组名称与颜色，内置「全部」「未完成待办」「已完成」「星标置顶」视图及全文检索。
- **待办 + 笔记一体**：支持快速回车录入、待办与笔记一键互转、安全 Markdown 预览（默认转义 HTML 防 XSS）、删除撤销。
- **多端防覆盖合并**：PC 和手机离线/并发编辑时，同步阶段基于 `ETag` / `If-Match` 及每条记录的 `updatedAt` + 软删除标记自动合并。
- **省限流设计**：单 JSON 结构 + 本地缓存 + 2 秒防抖保存，避免触发坚果云免费版（约 600 次 / 30 分钟）限流。
- **移动端适配与 PWA**：响应式抽屉侧栏 + 独立编辑页，支持明暗主题与主站 `site-theme` 同步，可添加到手机主屏幕。

## 对接坚果云（Jianguoyun）说明

由于坚果云官方 `https://dav.jianguoyun.com/dav/` 默认未返回浏览器 CORS 跨域头，从 GitHub Pages（`https://tensofermi.github.io`）直连会被浏览器拦截，需要一层无状态透传代理：

1. **本地快速实测**（无需部署）：
   ```bash
   node featured/webdav-notes/proxy/local-proxy.mjs
   ```
   然后在页面「连接网盘」的「CORS 转发代理地址」填入 `http://127.0.0.1:8787/dav/`。

2. **PC + 手机随时使用（推荐）**：
   - 将 [`proxy/cloudflare-worker.js`](./proxy/cloudflare-worker.js) 部署到 Cloudflare Workers（建议绑定自定义域名以提升国内手机访问稳定性），或使用 Nginx 反代到 `https://dav.jianguoyun.com/dav/`。
   - 在页面填写你的代理地址（例如 `https://dav-proxy.yourdomain.com/dav/`），也可以直接收藏 `https://tensofermi.github.io/featured/webdav-notes/?proxy=https://dav-proxy.yourdomain.com/dav/` 方便手机端免手输。
