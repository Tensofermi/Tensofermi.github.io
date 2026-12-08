/**
 * Dataset schema, commutative CRDT-like LWW merge, safe Markdown renderer
 * (with protected inline code/links, multi-line quotes, GFM tables, interactive checklists),
 * outline extractor, and export helpers. Pure ES module (browser + Node.js).
 */

export const SCHEMA_VERSION = 3;
export const SPLIT_LAYOUT_TAG = 'split-v1';
export const DEFAULT_GROUP_ID = 'inbox';
export const DEFAULT_PAGE_ICON = '📄';
export const TOMBSTONE_RETENTION_DAYS = 365;
export const STARTER_SEED_TS = 1;

// Pure-JS synchronous SHA-256 (FIPS 180-4) so content hashing is identical in browser & Node.
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const _utf8Encoder = new TextEncoder();

export function sha256Hex(input) {
  const bytes = _utf8Encoder.encode(String(input ?? ''));
  const bitLen = bytes.length * 8;
  const padLen = ((bytes.length + 9 + 63) & ~63);
  const buf = new Uint8Array(padLen);
  buf.set(bytes);
  buf[bytes.length] = 0x80;
  const view = new DataView(buf.buffer);
  const hiBits = Math.floor(bitLen / 0x100000000);
  const loBits = bitLen >>> 0;
  view.setUint32(padLen - 8, hiBits, false);
  view.setUint32(padLen - 4, loBits, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;
  const w = new Uint32Array(64);

  for (let off = 0; off < padLen; off += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(off + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 = ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^ ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^ (w[i - 15] >>> 3);
      const s1 = ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^ ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i += 1) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((n) => n.toString(16).padStart(8, '0'))
    .join('');
}

export function computeContentHash(content) {
  return sha256Hex(String(content ?? '')).slice(0, 16);
}

export const EMPTY_CONTENT_HASH = computeContentHash('');

export function computePlainSnippet(markdown, maxLen = 140) {
  return String(markdown || '')
    .replace(/```[\s\S]*?```/g, '')
    .replace(/^#{1,4}\s+/gm, '')
    .replace(/^>\s?/gm, '')
    .replace(/^[-*+]\s+\[[ xX]\]\s+/gm, '· ')
    .replace(/[*_`~]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

export const PAGE_ICONS = [
  '📄', '📝', '🧭', '⚙️', '🌿', '📚', '💡', '🎯',
  '🔥', '✅', '📌', '🧪', '💻', '🧠', '🗂️', '✨',
];
export const GROUP_COLORS = [
  '#2563eb',
  '#0f766e',
  '#7c3aed',
  '#d97706',
  '#db2777',
  '#059669',
  '#4f46e5',
  '#dc2626',
];

export function generateId(prefix = 'id') {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
  }
  const rand = Math.random().toString(36).slice(2, 10);
  const ts = Date.now().toString(36);
  return `${prefix}_${ts}_${rand}`;
}

export const DEFAULT_WELCOME_CONTENT = [
  '> 面向 PC 与手机浏览器的**零后端个人知识库**——专注**纯文字 + Markdown + LaTeX 公式 + Mermaid 框图**，直接通过标准 WebDAV 协议保存在你自己的网盘（坚果云 / Nextcloud / Alist 等），本地可离线、数据零锁定、整套代码纯静态可复现。',
  '',
  '---',
  '',
  '## 一、使用指南',
  '',
  '### 1. 连接网盘与安全模式',
  '',
  '点击左下角状态栏（**连接 WebDAV · 本地模式**）打开配置弹窗：',
  '',
  '| 模式 | 适用场景 | 关键配置 |',
  '| --- | --- | --- |',
  '| **坚果云（推荐）** | 国内多端同步 | 服务器填 `https://dav.jianguoyun.com/dav/`，**务必使用后台生成的「第三方应用专用密码」**；因坚果云未开放浏览器 CORS，需填写自部署的 Cloudflare Worker 代理地址（形如 `https://<worker>/dav/`） |',
  '| **自定义 WebDAV** | Nextcloud / Alist / 自建服务 | 填标准 WebDAV 目录地址；服务端已放行 CORS 时代理留空直连 |',
  '| **仅本地模式** | 临时草稿 / 离线体验 | 数据存于浏览器 IndexedDB，随时切换 WebDAV 自动合并上云 |',
  '',
  '- **书签快捷预填**：支持访问 `...?proxy=https://<worker>/dav/` 自动预填代理地址；首次遇到陌生域名会触发反钓鱼警告并要求手动勾选信任。',
  '- **本机凭据保存（三选一）**：',
  '  - **仅本次标签页（默认）**：存入 `sessionStorage`，关闭标签页即销毁。',
  '  - **加密记住（推荐多日使用）**：用 ≥ 8 位本地口令经 Web Crypto `PBKDF2 (60万次) + AES-GCM-256` 加密存盘，解锁后明文仅驻留当前页面内存。',
  '  - **免口令记住**：明文存 `localStorage`，仅限完全信任的个人设备，且仅配合可撤销应用密码使用。',
  '',
  '### 2. 项目组织、视图与效率快捷键',
  '',
  '- **左侧项目空间与页面树**：',
  '  - 点击项目名进入卡片总览与清单进度；点项目右侧 `+` 新建页面、`✎` 编辑名称/颜色、`×` 删除项目（项目内笔记自动迁入「快速记录」，不会丢失）。',
  '  - 鼠标或手柄支持**项目排序**、**同项目页面排序**与**跨项目拖拽**（拖到折叠项目行悬停 0.5s 自动展开，松手直入）。',
  '- **三视图切换**：桌面端支持 **阅读 / 分栏（实时预览） / 编辑**，窄屏手机自动收敛为 **阅读 / 编辑**，顶栏收折为 `⋯` 菜单并支持单行横滑格式条。',
  '- **高频快捷键与写作增强**：',
  '',
  '| 操作 | 触发方式 | 说明 |',
  '| --- | --- | --- |',
  '| 全局搜索 / 新建 | `⌘K` / `Ctrl+K` | 按标题、标签、项目名与正文（含云端摘要）秒搜，回车直达或新建 |',
  '| 立即云同步 | `⌘S` / `Ctrl+S` | 触发增量拉取与提交；平时编辑后 1.8s 自动防抖同步 |',
  '| 专注模式 | `⌘\\` / `Ctrl+\\` | 折叠/展开左侧导航栏 |',
  '| 斜杠命令菜单 | 行首输入 `/` | 插入标题、待办、LaTeX 公式块、代码块、Mermaid 图表、计划模板 |',
  '| 列表与缩进 | `Enter` / `Tab` / `Shift+Tab` | 自动续写 `- [ ]`、无序/有序列表，空行回车自动退出列表 |',
  '| 交互式待办 | 阅读/分栏直接点复选框 | 自动改写 Markdown 源码并同步；侧栏「全部待办」跨库聚合所有 `- [ ]` |',
  '',
  '### 3. 公式（KaTeX）与框图（Mermaid）',
  '',
  '- **LaTeX 公式**：自托管 KaTeX `0.19.1`（全字体离线预缓存），支持行内 `$E = mc^2$`、`\\( ... \\)` 与块级 `$$ ... $$`、`\\[ ... \\]` 以及顶层 `align` / `equation` / `gather` 环境。表格切分具备语法感知，单元格内 `$|\\psi\\rangle$`、$\\|x\\|_2$ 不会误拆列；货币 `$10–$20` 与代码块内 `$` 均受保护。',
  '- **Mermaid 框图**：编写 ```` ```mermaid ```` 代码块时按需懒加载自托管 `mermaid@11.12.2`，支持浅/深色自动重绘、**原始尺寸 / 适应宽度**缩放与**查看源码**切换。因启用严格安全模式（`securityLevel: \'strict\'` + `htmlLabels: false`），画图时注意：',
  '  - 节点内换行用 `<br/>`（勿用 `\\n`），避免在标签中直接写 `&`、`<`、`>`；',
  '  - 子图标题保持简短单行（≤ 10 个汉字），连接多阶段流水线优先用 `flowchart TB`，双方案对照可用无跨边 `flowchart LR` + 内部 `direction TB`。',
  '',
  '### 4. 导出、完整备份与迁移（左下角三按钮）',
  '',
  '| 入口 | 定位 | 行为说明 |',
  '| --- | --- | --- |',
  '| **导出 MD** | 按需挑选单篇或若干篇 | 弹窗按项目胶囊筛选 + 搜索 + 勾选（页面内打开仅默认选当前页，不强制全选）；单篇直接下载 `.md`，多篇可打包分文件夹 `.zip` 或合并单 `.md` |',
  '| **备份** | 整库归档 / 跨工具迁移 | 推荐 `.zip` 完整包（`projects/<项目>/*.md` + `manifest.json` + `README.txt`），解压即可直接拖入 Obsidian，也可原样导回；另兼容单文件 `.json` |',
  '| **导入** | 迁入外部笔记或恢复备份 | 支持拖放单/多 `.md`、本应用 `.zip`/`.json` 备份（按原结构合并或汇入指定项目）以及外部文件夹 `.zip`（按子目录自动建项目） |',
  '',
  '> **完整性守卫**：处于离线状态或有云端正文拉取失败时，导出与备份会主动中止并提示，绝不静默产出缺正文的不完整压缩包。',
  '',
  '---',
  '',
  '## 二、架构设计与复现蓝图',
  '',
  '整套网站遵循 **零后端、零构建、零外部 CDN、单向可控安全边界** 的极简工程原则：全部前端代码均为原生 ES Modules + 纯 CSS，直接托管在静态站点即可运行。',
  '',
  '### 1. 系统拓扑与数据流',
  '',
  '```mermaid',
  'flowchart TB',
  '    subgraph FE["静态前端"]',
  '        UI["交互与渲染<br/>app.mjs · styles.css<br/>KaTeX 公式 · Mermaid 图"]',
  '        LOCAL["浏览器本地层<br/>IndexedDB (meta / bodies)<br/>AES-GCM 凭据 · 离线 SW"]',
  '        UI --- LOCAL',
  '    end',
  '',
  '    subgraph PROXY["无状态代理"]',
  '        CF["Cloudflare Worker / Nginx<br/>锁目标域名 · Origin 白名单<br/>无日志 · 剥离 401 弹窗头"]',
  '    end',
  '',
  '    subgraph DAV["WebDAV 网盘"]',
  '        IDX["WebDAVNotes/index.json<br/>项目树 · 元数据 · 墓碑<br/>SHA-256 哈希索引"]',
  '        FILES["WebDAVNotes/notes/id.md<br/>独立 UTF-8 Markdown 正文"]',
  '        IDX --- FILES',
  '    end',
  '',
  '    CLI["本地 Node CLI / Agent<br/>复用 dav-client · sync-store<br/>Keychain 凭据直连无 CORS"]',
  '',
  '    FE -->|"两阶段写入 · If-Match"| PROXY',
  '    PROXY -->|"HTTPS Basic Auth"| DAV',
  '    CLI -->|"直连 WebDAV"| DAV',
  '```',
  '',
  '### 2. 核心模块划分（纯静态目录）',
  '',
  '整个应用位于单个静态目录（如 `featured/webdav-notes/`），无需 npm 打包即可直接部署：',
  '',
  '| 文件 | 职责 |',
  '| --- | --- |',
  '| `index.html` + `theme-init.js` | 页面骨架、严格 CSP（`script-src \'self\'`）、首屏防闪白主题恢复 |',
  '| `app.mjs` | 状态机、路由视图、同步调度、拖拽排序、快捷键、Mermaid 懒加载与弹窗编排 |',
  '| `sync-store.mjs` | 数据 Schema（v3）、纯 JS SHA-256、可交换 LWW 合并、词法级 Markdown/LaTeX 渲染器 |',
  '| `dav-client.mjs` | 零依赖 RFC 4918 WebDAV 客户端（`PROPFIND`/`MKCOL`/`HEAD`/`GET`/`PUT`/`DELETE`、ETag 与错误分类） |',
  '| `idb-store.mjs` | IndexedDB 分表存储（`meta` 存轻量索引、`bodies` 按 `id` 存正文，突破 5 MB 上限并自动迁移旧库） |',
  '| `crypto-vault.mjs` | Web Crypto `PBKDF2-SHA256 (600,000 次) + AES-GCM-256` 本地口令加解密 |',
  '| `zip-util.mjs` | 零依赖标准 PKZIP 编解码（原生 `CompressionStream` DEFLATE + UTF-8 flag + CRC-32 + 防路径穿越/Zip Bomb） |',
  '| `sw.js` + `manifest.json` | Network-First 离线 Service Worker（预缓存全部核心脚本与 KaTeX 字体，不拦截 `/dav/`）与 PWA 清单 |',
  '| `vendor/` | 自托管 `katex@0.19.1`（仅 `.woff2`）与按需加载的 `mermaid@11.12.2` |',
  '| `proxy/` | `cloudflare-worker.js`（线上零成本代理）与 `local-proxy.mjs`（本机 Node 调试代理） |',
  '',
  '### 3. v3 分文件存储与同步协议（核心设计）',
  '',
  '早期单 JSON（`data.json`）在笔记增长后每次改动都会全量上传并易受浏览器 5 MB `localStorage` 限制，因此系统采用 **v3 分文件架构（`split-v1`）**：',
  '',
  '- **云端目录契约**：',
  '  - `WebDAVNotes/index.json`：仅保存 `groups` 与每篇笔记的轻量元数据（`id`, `groupId`, `title`, `tags`, `pinned`, `order`, `contentHash`, `contentLength`, `taskStats`, `snippet`, `updatedAt`, `deleted`），**不含正文**。',
  '  - `WebDAVNotes/notes/<id>.md`：每篇活跃笔记的独立 UTF-8 Markdown 原文，用网盘 App 也可直接打开阅读。',
  '- **两阶段增量同步与防丢字机制**：',
  '  1. **快路径探测**：无本地脏改动时先发 `HEAD index.json` 比对 `ETag`，一致直接跳过拉取，省坚果云请求配额。',
  '  2. **先正文、后索引**：合并计算出增量 `bodiesToUpload`（仅改标题/排序/项目时为 0 次正文上传），先并发 `PUT notes/<id>.md`，再携带 `If-Match: <remoteEtag>` 原子提交 `index.json`；遇 `412` 冲突自动重拉合并最多重试 3 次。',
  '  3. **上传期防覆盖**：维护单调递增 `localRevision`，若上传期间用户继续打字，回写阶段检测到版本号前进会立即与最新本地内存重合并并调度补同步，绝不吞字。',
  '  4. **确定性合并与防复活**：同一 `id` 按 `updatedAt` LWW 合并，时间戳完全相等时以「删除优先 → 规范化字典序」保证 `merge(A,B) === merge(B,A)`；软删除墓碑保留 365 天防止离线设备复活，24 小时后自动清理云端 `.md` 正文。',
  '  5. **秒开与按需水合**：新设备首次同步只拉一个轻量 `index.json` 即可渲染完整项目树，点开某篇即时拉取对应 `.md` 落入 IndexedDB，其余笔记在后台低并发静默预热。',
  '',
  '### 4. 安全与防呆边界',
  '',
  '- **内容安全（XSS 防护）**：整站锁定 `script-src \'self\'; object-src \'none\'`；Markdown 词法解析器先隔离代码块/公式/链接再 HTML 转义；KaTeX 锁定 `trust: false` + `maxExpand: 1000`；Mermaid 锁定 `securityLevel: \'strict\'` + `htmlLabels: false`，渲染出的 SVG 经 `DOMParser` 二次剥离 `<script>`/`<iframe>`/`on*`/非安全 `href` 后才挂载。',
  '- **代理最小权限**：`cloudflare-worker.js` 硬编码仅转发至 `https://dav.jianguoyun.com`（防 SSRF 开放代理），校验 `Origin` 白名单，仅放行 `/dav/*`，剥离 401 `WWW-Authenticate` 避免浏览器原生弹窗，全程无日志不落盘。',
  '- **前端完整性与防误操作**：删除页面/项目统一经自定义 `alertdialog`（默认焦点落「取消」，删页保留 5.5 秒撤销）；ZIP 解压严格限制最大条目数（5000）、单文件（25 MiB）与总大小（150 MiB）并过滤 `..` 与 `__MACOSX`。',
  '',
  '### 5. 从零复现部署（5 步上手）',
  '',
  '1. **托管静态前端**：复制 `featured/webdav-notes/` 目录到任意静态托管（GitHub Pages / Cloudflare Pages / Vercel / 本地 Nginx），保证 HTTPS 访问以启用 Web Crypto 与 Service Worker。',
  '2. **部署 CORS 代理（仅坚果云等无 CORS 网盘需要）**：在 Cloudflare Workers 新建 Worker，粘贴 `proxy/cloudflare-worker.js`，将 `isAllowedOrigin` 改为你自己的前端域名，上线后得到 `https://<your-worker>/dav/`（国内手机访问建议绑定自定义子域名）。',
  '3. **开启网盘 WebDAV**：在坚果云网页端「账户信息 → 安全选项 → 第三方应用管理」新建应用并记录**应用专用密码**。',
  '4. **连接并初始化**：打开你的前端页面 → 点击左下角连接网盘 → 填入邮箱、应用密码、目录名（如 `WebDAVNotes`）与代理地址 → 推荐选「加密记住」设置本地解锁口令，验证后自动建目录并完成首次同步。',
  '5. **可选 · 接入本地脚本 / CLI**：因为 `dav-client.mjs` 与 `sync-store.mjs` 是前后端同构的纯 ESM 模块，Node.js 可直接 `import` 它们直连坚果云（无浏览器 CORS 限制），配合系统 Keychain 实现命令行检索、批量导入或由 Agent 自动读写知识库。',
  '',
  '---',
  '',
  '## 三、上手体验清单',
  '',
  '- [x] 连接自己的 WebDAV 网盘（或先在本地模式体验）',
  '- [x] 试试直接点击本行复选框，感受阅读态即时勾选与自动同步',
  '- [x] 按 `⌘K` / `Ctrl+K` 体验全局秒搜，或在编辑区行首输入 `/` 呼出斜杠命令',
  '- [x] 试着从左下角打开「导出 MD」或「备份」，导出一个 `.zip` 解压查看目录结构',
].join('\n');

const KNOWN_STARTER_IDS = new Set([DEFAULT_GROUP_ID, 'work', 'life', 'welcome_note']);

function parseFiniteTimestamp(raw, fallback) {
  if (raw === null || raw === undefined || raw === '' || typeof raw === 'boolean') {
    return fallback;
  }
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export function sanitizeBodyFilePath(rawPath) {
  const s = String(rawPath || '').trim();
  if (!s || !s.startsWith('notes/') || !s.endsWith('.md')) return '';
  if (s.includes('\\') || s.includes('..')) return '';
  const rel = s.slice('notes/'.length);
  return rel && !rel.includes('/') ? s : '';
}

const HASH_FILE_PREFIX_LEN = 12;

export function buildContentBodyFile(noteId, contentHash) {
  const safeId = String(noteId || '').trim();
  if (!safeId || safeId.includes('/') || safeId.includes('\\') || safeId.includes('..')) return '';
  const cleanHash = String(contentHash || '').trim().toLowerCase();
  if (/^[0-9a-f]{8,}$/.test(cleanHash)) {
    const prefixLen = cleanHash.length >= HASH_FILE_PREFIX_LEN ? HASH_FILE_PREFIX_LEN : cleanHash.length;
    return `notes/${safeId}.${cleanHash.slice(0, prefixLen)}.md`;
  }
  return `notes/${safeId}.md`;
}

export function isUntouchedStarterRecord(rec) {
  if (!rec || typeof rec !== 'object') return false;
  if (rec.isStarterSeed === true) return true;
  const ts = parseFiniteTimestamp(rec.updatedAt, NaN);
  return Number.isFinite(ts) && ts === STARTER_SEED_TS && KNOWN_STARTER_IDS.has(String(rec.id || ''));
}

function hasRawRemoteRecords(raw) {
  if (!raw || typeof raw !== 'object') return false;
  const hasGroups = Array.isArray(raw.groups) && raw.groups.length > 0;
  const hasItems = Array.isArray(raw.items) && raw.items.length > 0;
  return hasGroups || hasItems;
}

const STARTER_GROUP_DEFAULTS = new Map([
  [DEFAULT_GROUP_ID, '快速记录'],
  ['work', '工作与研究'],
  ['life', '日常计划'],
]);

/**
 * Detect a legacy unedited starter dataset cached on a device from an older build
 * (where starter records received `Date.now()` instead of `STARTER_SEED_TS`).
 * Used only when a device has never synced to cloud before (`lastSyncedAt === 0`).
 */
export function isPristineLegacyStarterDataset(dataset) {
  if (!dataset || !Array.isArray(dataset.groups) || !Array.isArray(dataset.items)) return false;
  const activeGroups = dataset.groups.filter((g) => !g.deleted);
  const activeItems = dataset.items.filter((it) => !it.deleted);
  if (dataset.groups.length !== activeGroups.length || dataset.items.length !== activeItems.length) {
    return false;
  }
  if (activeGroups.length === 0 || activeGroups.length > 3) return false;
  if (activeItems.length !== 1) return false;

  const welcome = activeItems[0];
  if (welcome.id !== 'welcome_note' || welcome.groupId !== DEFAULT_GROUP_ID) return false;
  if ((welcome.title || '') !== '欢迎使用 WebDAV Notes 知识库') return false;
  if (welcome.updatedAt !== welcome.createdAt) return false;

  const seedTs = welcome.createdAt;
  for (const g of activeGroups) {
    if (STARTER_GROUP_DEFAULTS.get(g.id) !== g.name) return false;
    if (g.updatedAt !== g.createdAt || Math.abs(g.createdAt - seedTs) > 5000) return false;
  }

  const body = String(welcome.content || '');
  const isLegacyStarterBody =
    body.includes('基于 WebDAV（坚果云 / 自建网盘）的多端个人笔记空间') && body.length < 600;
  const isCurrentStarterBody = body === DEFAULT_WELCOME_CONTENT;
  return isLegacyStarterBody || isCurrentStarterBody;
}

export function stripUntouchedStarterRecords(dataset, { stripLegacyPristine = false } = {}) {
  const groups = Array.isArray(dataset?.groups) ? dataset.groups : [];
  const items = Array.isArray(dataset?.items) ? dataset.items : [];

  if (stripLegacyPristine && isPristineLegacyStarterDataset(dataset)) {
    return {
      groups: [],
      items: [],
      strippedGroupIds: groups.map((g) => g.id),
      strippedItemIds: items.map((it) => it.id),
    };
  }

  const keptGroups = [];
  const strippedGroupIds = [];
  for (const g of groups) {
    if (isUntouchedStarterRecord(g)) strippedGroupIds.push(g.id);
    else keptGroups.push(g);
  }

  const keptItems = [];
  const strippedItemIds = [];
  for (const it of items) {
    if (isUntouchedStarterRecord(it)) strippedItemIds.push(it.id);
    else keptItems.push(it);
  }

  return {
    groups: keptGroups,
    items: keptItems,
    strippedGroupIds,
    strippedItemIds,
  };
}

/**
 * Promote untouched starter seed records into real timestamped records
 * ONLY when initializing a brand-new empty cloud WebDAV folder.
 */
export function materializeStarterRecords(dataset, now = Date.now()) {
  const ts = Math.max(Date.now(), Number(now) || Date.now());
  return {
    version: SCHEMA_VERSION,
    groups: (dataset.groups || []).map((g) => {
      if (!isUntouchedStarterRecord(g)) return g;
      const { isStarterSeed: _omit, ...rest } = g;
      return {
        ...rest,
        createdAt: ts,
        updatedAt: ts,
      };
    }),
    items: (dataset.items || []).map((it) => {
      if (!isUntouchedStarterRecord(it)) return it;
      const { isStarterSeed: _omit, ...rest } = it;
      return {
        ...rest,
        createdAt: ts,
        updatedAt: ts,
        contentUpdatedAt: ts,
      };
    }),
  };
}

export function createStarterDataset(now = STARTER_SEED_TS) {
  const seedFlag = Number(now) <= STARTER_SEED_TS ? { isStarterSeed: true } : {};
  const defaultGroups = [
    {
      id: DEFAULT_GROUP_ID,
      name: '快速记录',
      color: '#2563eb',
      order: 0,
      createdAt: now,
      updatedAt: now,
      deleted: false,
      ...seedFlag,
    },
    {
      id: 'work',
      name: '工作与研究',
      color: '#0f766e',
      order: 1,
      createdAt: now,
      updatedAt: now,
      deleted: false,
      ...seedFlag,
    },
    {
      id: 'life',
      name: '日常计划',
      color: '#d97706',
      order: 2,
      createdAt: now,
      updatedAt: now,
      deleted: false,
      ...seedFlag,
    },
  ];

  const defaultItems = [
    sanitizeItem(
      {
        id: 'welcome_note',
        groupId: DEFAULT_GROUP_ID,
        icon: '✨',
        tags: ['指南', '架构'],
        title: '欢迎使用 WebDAV Notes 知识库',
        content: DEFAULT_WELCOME_CONTENT,
        isTodo: false,
        done: false,
        pinned: true,
        createdAt: now,
        updatedAt: now,
        deleted: false,
        ...seedFlag,
      },
      now
    ),
  ];

  return {
    version: SCHEMA_VERSION,
    groups: defaultGroups,
    items: defaultItems,
  };
}

export function createEmptyDataset(now = Date.now()) {
  return {
    version: SCHEMA_VERSION,
    groups: [
      {
        id: DEFAULT_GROUP_ID,
        name: '快速记录',
        color: '#2563eb',
        order: 0,
        createdAt: now,
        updatedAt: now,
        deleted: false,
      },
    ],
    items: [],
  };
}

function sanitizeGroup(raw, fallbackTime = Date.now(), index = 0) {
  if (!raw || typeof raw !== 'object' || !raw.id) return null;
  const createdAt = parseFiniteTimestamp(raw.createdAt, fallbackTime);
  const updatedAt = parseFiniteTimestamp(raw.updatedAt, createdAt);
  const out = {
    id: String(raw.id),
    name: String(raw.name || '未命名项目').slice(0, 60),
    color:
      typeof raw.color === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(raw.color)
        ? raw.color
        : GROUP_COLORS[index % GROUP_COLORS.length],
    order: Number.isFinite(Number(raw.order)) ? Number(raw.order) : index,
    createdAt,
    updatedAt,
    deleted: Boolean(raw.deleted),
  };
  if (raw.isStarterSeed === true) out.isStarterSeed = true;
  return out;
}

function sanitizeTags(rawTags) {
  if (!Array.isArray(rawTags)) return [];
  const seen = new Set();
  const out = [];
  for (const t of rawTags) {
    const clean = String(t || '').trim().slice(0, 24);
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
      if (out.length >= 12) break;
    }
  }
  return out;
}

function sanitizeTaskStats(rawStats, isTodo = false, done = false) {
  if (rawStats && typeof rawStats === 'object') {
    const total = Number.isFinite(Number(rawStats.total)) ? Math.max(0, Math.floor(Number(rawStats.total))) : 0;
    const doneCnt = Number.isFinite(Number(rawStats.done))
      ? Math.max(0, Math.min(total, Math.floor(Number(rawStats.done))))
      : 0;
    return { total, done: doneCnt };
  }
  if (isTodo) {
    return { total: 1, done: done ? 1 : 0 };
  }
  return { total: 0, done: 0 };
}

function computeTaskSummaryFromContent(content, isTodo = false, done = false) {
  const md = extractChecklistTasks(content);
  if (md.total > 0) return { total: md.total, done: md.done };
  if (isTodo) return { total: 1, done: done ? 1 : 0 };
  return { total: 0, done: 0 };
}

export function refreshItemContentFields(item, nextContent, ts = null) {
  const content = String(nextContent ?? '');
  const nowTs = ts ?? Date.now();
  const nextHash = computeContentHash(content);
  item.content = content;
  item.contentLoaded = true;
  item.contentHash = nextHash;
  item.contentLength = content.length;
  item.contentUpdatedAt = nowTs;
  item.bodyFile = buildContentBodyFile(item.id, nextHash);
  item.taskStats = computeTaskSummaryFromContent(content, item.isTodo, item.done);
  item.snippet = computePlainSnippet(content);
  item.bodyCleaned = false;
  return item;
}

function sanitizeItem(raw, fallbackTime = Date.now(), { isIndexOnly = false } = {}) {
  if (!raw || typeof raw !== 'object' || !raw.id) return null;
  const createdAt = parseFiniteTimestamp(raw.createdAt, fallbackTime);
  const updatedAt = parseFiniteTimestamp(raw.updatedAt, createdAt);
  const icon = typeof raw.icon === 'string' && raw.icon.trim() ? raw.icon.trim().slice(0, 8) : '';
  const hasOrder =
    raw.order !== null &&
    raw.order !== undefined &&
    raw.order !== '' &&
    Number.isFinite(Number(raw.order));
  const isTodo = Boolean(raw.isTodo);
  const done = Boolean(raw.done);
  const deleted = Boolean(raw.deleted);
  const bodyFile = sanitizeBodyFilePath(raw.bodyFile);
  const hasInlineContent = !isIndexOnly && typeof raw.content === 'string' && raw.contentLoaded !== false;

  if (hasInlineContent) {
    const content = raw.content;
    const contentHash = computeContentHash(content);
    const contentUpdatedAt = parseFiniteTimestamp(raw.contentUpdatedAt, updatedAt);
    const out = {
      id: String(raw.id),
      groupId: String(raw.groupId || DEFAULT_GROUP_ID),
      icon,
      tags: sanitizeTags(raw.tags),
      title: String(raw.title ?? '').slice(0, 200),
      content,
      contentLoaded: true,
      contentHash: deleted && raw.bodyCleaned ? '' : contentHash,
      contentLength: deleted && raw.bodyCleaned ? 0 : content.length,
      contentUpdatedAt,
      bodyFile: deleted && raw.bodyCleaned ? '' : bodyFile,
      taskStats: deleted ? { total: 0, done: 0 } : computeTaskSummaryFromContent(content, isTodo, done),
      snippet: deleted ? '' : computePlainSnippet(content),
      bodyCleaned: Boolean(raw.bodyCleaned),
      isTodo,
      done,
      pinned: Boolean(raw.pinned),
      order: hasOrder ? Number(raw.order) : null,
      createdAt,
      updatedAt,
      deleted,
    };
    if (raw.isStarterSeed === true) out.isStarterSeed = true;
    return out;
  }

  const contentHash = typeof raw.contentHash === 'string' ? raw.contentHash.slice(0, 64) : '';
  const contentLength = Number.isFinite(Number(raw.contentLength))
    ? Math.max(0, Math.floor(Number(raw.contentLength)))
    : 0;
  const contentUpdatedAt = parseFiniteTimestamp(raw.contentUpdatedAt, updatedAt);
  const isEmptyKnown =
    deleted || (contentLength === 0 && (!contentHash || contentHash === EMPTY_CONTENT_HASH));

  const out = {
    id: String(raw.id),
    groupId: String(raw.groupId || DEFAULT_GROUP_ID),
    icon,
    tags: sanitizeTags(raw.tags),
    title: String(raw.title ?? '').slice(0, 200),
    content: '',
    contentLoaded: isEmptyKnown,
    contentHash: deleted && (raw.bodyCleaned || contentLength === 0) ? '' : contentHash || EMPTY_CONTENT_HASH,
    contentLength: deleted && raw.bodyCleaned ? 0 : contentLength,
    contentUpdatedAt,
    bodyFile: deleted && raw.bodyCleaned ? '' : bodyFile,
    taskStats: deleted ? { total: 0, done: 0 } : sanitizeTaskStats(raw.taskStats, isTodo, done),
    snippet: deleted ? '' : String(raw.snippet ?? '').slice(0, 180),
    bodyCleaned: Boolean(raw.bodyCleaned),
    isTodo,
    done,
    pinned: Boolean(raw.pinned),
    order: hasOrder ? Number(raw.order) : null,
    createdAt,
    updatedAt,
    deleted,
  };
  if (raw.isStarterSeed === true) out.isStarterSeed = true;
  return out;
}

export function toIndexItemRecord(item, { preserveStarterSeed = false } = {}) {
  const isLoaded = item.contentLoaded !== false;
  const deleted = Boolean(item.deleted);
  const contentLength =
    deleted && item.bodyCleaned
      ? 0
      : isLoaded
        ? String(item.content ?? '').length
        : Number(item.contentLength) || 0;
  const isCompactedTombstone = deleted && (item.bodyCleaned || contentLength === 0);
  const contentHash = isCompactedTombstone
    ? ''
    : isLoaded
      ? computeContentHash(item.content ?? '')
      : item.contentHash || EMPTY_CONTENT_HASH;
  const bodyFile = deleted && item.bodyCleaned ? '' : sanitizeBodyFilePath(item.bodyFile);
  const taskStats = deleted
    ? { total: 0, done: 0 }
    : isLoaded
      ? computeTaskSummaryFromContent(item.content ?? '', item.isTodo, item.done)
      : sanitizeTaskStats(item.taskStats, item.isTodo, item.done);
  const snippet = deleted
    ? ''
    : isLoaded
      ? computePlainSnippet(item.content ?? '')
      : String(item.snippet ?? '').slice(0, 180);

  const out = {
    id: String(item.id),
    groupId: String(item.groupId || DEFAULT_GROUP_ID),
    icon: item.icon || '',
    tags: sanitizeTags(item.tags),
    title: String(item.title ?? '').slice(0, 200),
    contentHash,
    contentLength,
    contentUpdatedAt: parseFiniteTimestamp(item.contentUpdatedAt, item.updatedAt),
    taskStats,
    snippet,
    bodyCleaned: Boolean(item.bodyCleaned),
    isTodo: Boolean(item.isTodo),
    done: Boolean(item.done),
    pinned: Boolean(item.pinned),
    order: Number.isFinite(item.order) ? item.order : null,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
    deleted,
  };
  if (bodyFile) {
    out.bodyFile = bodyFile;
  }
  if (preserveStarterSeed && item.isStarterSeed === true) {
    out.isStarterSeed = true;
  }
  return out;
}

export function compareGroupItems(a, b) {
  const aHas = Number.isFinite(a?.order);
  const bHas = Number.isFinite(b?.order);
  if (aHas && bHas) {
    if (a.order !== b.order) return a.order - b.order;
  } else if (aHas !== bHas) {
    return aHas ? -1 : 1;
  }
  return (
    Number(b.pinned) - Number(a.pinned) ||
    b.updatedAt - a.updatedAt ||
    String(a.id).localeCompare(String(b.id))
  );
}

export function normalizeDataset(raw, now = Date.now(), { isIndexOnly = false } = {}) {
  if (!raw || typeof raw !== 'object') {
    return createEmptyDataset(now);
  }
  const indexMode = isIndexOnly || raw.layout === SPLIT_LAYOUT_TAG;
  const groups = Array.isArray(raw.groups)
    ? raw.groups.map((g, i) => sanitizeGroup(g, now, i)).filter(Boolean)
    : [];
  const items = Array.isArray(raw.items)
    ? raw.items.map((it) => sanitizeItem(it, now, { isIndexOnly: indexMode })).filter(Boolean)
    : [];

  const hasActiveGroup = groups.some((g) => !g.deleted);
  if (!hasActiveGroup) {
    const existingInbox = groups.find((g) => g.id === DEFAULT_GROUP_ID);
    if (existingInbox) {
      existingInbox.deleted = false;
      existingInbox.updatedAt = Math.max(existingInbox.updatedAt, now);
    } else {
      groups.unshift({
        id: DEFAULT_GROUP_ID,
        name: '快速记录',
        color: '#2563eb',
        order: 0,
        createdAt: now,
        updatedAt: now,
        deleted: false,
      });
    }
  }

  return {
    version: SCHEMA_VERSION,
    groups,
    items,
  };
}

export function buildSplitIndex(dataset, now = Date.now(), { preserveStarterSeed = false } = {}) {
  const pruned = pruneOldTombstones(normalizeDataset(dataset, now), now);
  const groups = preserveStarterSeed
    ? pruned.groups
    : pruned.groups.map((g) => {
        if (!g.isStarterSeed) return g;
        const { isStarterSeed: _omit, ...rest } = g;
        return rest;
      });
  return {
    version: SCHEMA_VERSION,
    layout: SPLIT_LAYOUT_TAG,
    groups,
    items: pruned.items.map((it) => toIndexItemRecord(it, { preserveStarterSeed })),
  };
}

export function hydrateDatasetFromIndex(indexRaw, bodyMap = new Map(), now = Date.now()) {
  const dataset = normalizeDataset(indexRaw, now, { isIndexOnly: true });
  for (const item of dataset.items) {
    if (item.deleted) {
      item.content = '';
      item.contentLoaded = true;
      continue;
    }
    const rawBody = bodyMap instanceof Map ? bodyMap.get(item.id) : bodyMap?.[item.id];
    const bodyText = typeof rawBody === 'string' ? rawBody : typeof rawBody?.content === 'string' ? rawBody.content : null;
    if (bodyText !== null) {
      const actualHash = computeContentHash(bodyText);
      if (!item.contentHash || actualHash === item.contentHash) {
        item.content = bodyText;
        item.contentLoaded = true;
        item.contentHash = actualHash;
        item.contentLength = bodyText.length;
        item.taskStats = computeTaskSummaryFromContent(bodyText, item.isTodo, item.done);
        item.snippet = computePlainSnippet(bodyText);
        continue;
      }
    }
    if (item.contentLength === 0 && (!item.contentHash || item.contentHash === EMPTY_CONTENT_HASH)) {
      item.content = '';
      item.contentLoaded = true;
      item.contentHash = EMPTY_CONTENT_HASH;
    } else {
      item.content = '';
      item.contentLoaded = false;
    }
  }
  return dataset;
}

/**
 * Canonical serialization for commutative tie-breaking so merge(A, B) === merge(B, A)
 * on every device regardless of which side is local vs remote.
 */
function canonicalRecordString(rec) {
  const keys = Object.keys(rec).sort();
  const ordered = {};
  for (const k of keys) ordered[k] = rec[k];
  return JSON.stringify(ordered);
}

/**
 * Compare two records with identical id deterministically & commutatively.
 * Returns > 0 if `a` wins, < 0 if `b` wins, 0 if identical.
 */
function compareRecords(a, b) {
  if (a.updatedAt !== b.updatedAt) {
    return a.updatedAt - b.updatedAt;
  }
  // Exact timestamp tie: delete wins deterministically; otherwise higher canonical string wins.
  if (Boolean(a.deleted) !== Boolean(b.deleted)) {
    return a.deleted ? 1 : -1;
  }
  const sa = canonicalRecordString(a);
  const sb = canonicalRecordString(b);
  if (sa === sb) return 0;
  return sa > sb ? 1 : -1;
}

function mergeRecords(localList, remoteList) {
  const map = new Map();
  let changedFromLocal = false;
  let changedFromRemote = false;

  for (const rec of localList) {
    map.set(rec.id, rec);
  }

  for (const rem of remoteList) {
    const loc = map.get(rem.id);
    if (!loc) {
      map.set(rem.id, rem);
      changedFromLocal = true;
      continue;
    }

    const cmp = compareRecords(loc, rem);
    if (cmp < 0) {
      map.set(rem.id, rem);
      changedFromLocal = true;
    } else if (cmp > 0) {
      changedFromRemote = true;
    }
  }

  const remoteIds = new Set(remoteList.map((r) => r.id));
  for (const loc of localList) {
    if (!remoteIds.has(loc.id)) {
      changedFromRemote = true;
    }
  }

  return {
    merged: Array.from(map.values()),
    changedFromLocal,
    changedFromRemote,
  };
}

function mergeItemRecords(localList, remoteList) {
  const map = new Map();
  let changedFromLocal = false;
  let changedFromRemote = false;

  for (const rec of localList) {
    map.set(rec.id, rec);
  }

  for (const rem of remoteList) {
    const loc = map.get(rem.id);
    if (!loc) {
      map.set(rem.id, rem);
      changedFromLocal = true;
      continue;
    }

    const locIdx = toIndexItemRecord(loc);
    const remIdx = toIndexItemRecord(rem);
    const cmp = compareRecords(locIdx, remIdx);
    if (cmp < 0) {
      if (!rem.deleted && rem.contentLoaded === false && loc.contentLoaded !== false && locIdx.contentHash === remIdx.contentHash) {
        map.set(rem.id, { ...rem, content: loc.content, contentLoaded: true });
      } else {
        map.set(rem.id, rem);
      }
      changedFromLocal = true;
    } else if (cmp > 0) {
      if (!loc.deleted && loc.contentLoaded === false && rem.contentLoaded !== false && locIdx.contentHash === remIdx.contentHash) {
        map.set(rem.id, { ...loc, content: rem.content, contentLoaded: true });
      }
      changedFromRemote = true;
    } else if (!loc.deleted && loc.contentLoaded === false && rem.contentLoaded !== false && locIdx.contentHash === remIdx.contentHash) {
      map.set(rem.id, { ...loc, content: rem.content, contentLoaded: true });
    }
  }

  const remoteIds = new Set(remoteList.map((r) => r.id));
  for (const loc of localList) {
    if (!remoteIds.has(loc.id)) {
      changedFromRemote = true;
    }
  }

  return {
    merged: Array.from(map.values()),
    changedFromLocal,
    changedFromRemote,
  };
}

export function mergeDatasets(
  localRaw,
  remoteRaw,
  now = Date.now(),
  { stripLegacyStarter = false, materializeStarterOnEmptyRemote = false } = {}
) {
  const local = normalizeDataset(localRaw, now);
  if (!hasRawRemoteRecords(remoteRaw)) {
    if (!materializeStarterOnEmptyRemote) {
      return {
        dataset: local,
        changedFromLocal: false,
        changedFromRemote: true,
        strippedStarterItemIds: [],
      };
    }
    const hadStarter =
      local.groups.some((g) => isUntouchedStarterRecord(g)) ||
      local.items.some((it) => isUntouchedStarterRecord(it));
    const materialized = materializeStarterRecords(pruneOldTombstones(local, now), now);
    return {
      dataset: materialized,
      changedFromLocal: hadStarter,
      changedFromRemote: true,
      strippedStarterItemIds: [],
    };
  }
  const remote = normalizeDataset(remoteRaw, now);
  const stripped = stripUntouchedStarterRecords(local, { stripLegacyPristine: stripLegacyStarter });
  const strippedAny = stripped.strippedGroupIds.length > 0 || stripped.strippedItemIds.length > 0;

  const groupMerge = mergeRecords(stripped.groups, remote.groups);
  const itemMerge = mergeItemRecords(stripped.items, remote.items);

  groupMerge.merged.sort((a, b) => a.order - b.order || a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  itemMerge.merged.sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id));

  const activeGroups = groupMerge.merged.filter((g) => !g.deleted);
  const fallbackGroupId =
    (activeGroups.find((g) => g.id === DEFAULT_GROUP_ID) || activeGroups[0])?.id || DEFAULT_GROUP_ID;
  const activeGroupIds = new Set(activeGroups.map((g) => g.id));

  let repairedOrphan = false;
  for (const item of itemMerge.merged) {
    if (!item.deleted && !activeGroupIds.has(item.groupId)) {
      item.groupId = fallbackGroupId;
      repairedOrphan = true;
    }
  }

  return {
    dataset: {
      version: SCHEMA_VERSION,
      groups: groupMerge.merged,
      items: itemMerge.merged,
    },
    changedFromLocal: groupMerge.changedFromLocal || itemMerge.changedFromLocal || repairedOrphan || strippedAny,
    changedFromRemote: groupMerge.changedFromRemote || itemMerge.changedFromRemote || repairedOrphan,
    strippedStarterItemIds: stripped.strippedItemIds,
  };
}

/**
 * Merge local full/partial dataset against remote split-file `index.json`.
 * Commutative tie-breaking operates strictly on canonical index records (without body text),
 * and produces exact incremental lists: `bodiesToUpload`, `bodiesToDownload`, `bodiesToDelete`,
 * `tombstoneFilesToDelete`, and `obsoleteBodyFiles` (old content-addressed versions superseded
 * by a new upload, safe to delete AFTER `index.json` commits atomically).
 * Untouched local starter seeds are automatically stripped whenever remote already has data,
 * so logging in on a fresh device NEVER overwrites cloud notes or resurrects default folders.
 */
export function mergeSplitDatasets(
  localRaw,
  remoteIndexRaw,
  now = Date.now(),
  { stripLegacyStarter = false } = {}
) {
  const local = normalizeDataset(localRaw, now);
  if (!hasRawRemoteRecords(remoteIndexRaw)) {
    const hadStarter =
      local.groups.some((g) => isUntouchedStarterRecord(g)) ||
      local.items.some((it) => isUntouchedStarterRecord(it));
    const pruned = materializeStarterRecords(pruneOldTombstones(local, now), now);
    const bodiesToUpload = pruned.items
      .filter((it) => !it.deleted && it.contentLoaded !== false)
      .map((it) => {
        const hash = computeContentHash(it.content ?? '');
        it.contentHash = hash;
        it.bodyFile = buildContentBodyFile(it.id, hash);
        return it;
      });
    const compactCutoff = now - 24 * 60 * 60 * 1000;
    const tombstoneItems = pruned.items.filter(
      (it) => it.deleted && it.updatedAt < compactCutoff && !it.bodyCleaned
    );
    const bodiesToDelete = tombstoneItems.map((it) => it.id);
    const tombstoneFilesToDelete = tombstoneItems.map((it) => ({
      id: it.id,
      paths: Array.from(new Set([sanitizeBodyFilePath(it.bodyFile), `notes/${it.id}.md`].filter(Boolean))),
    }));
    return {
      dataset: pruned,
      indexPayload: buildSplitIndex(pruned, now),
      changedFromLocal: hadStarter,
      changedFromRemote: true,
      bodiesToUpload,
      bodiesToDownload: [],
      bodiesToDelete,
      tombstoneFilesToDelete,
      obsoleteBodyFiles: [],
      strippedStarterItemIds: [],
    };
  }

  const remote = normalizeDataset(remoteIndexRaw, now, { isIndexOnly: true });
  const stripped = stripUntouchedStarterRecords(local, { stripLegacyPristine: stripLegacyStarter });
  const strippedAny = stripped.strippedGroupIds.length > 0 || stripped.strippedItemIds.length > 0;

  const groupMerge = mergeRecords(stripped.groups, remote.groups);

  const localMap = new Map(stripped.items.map((it) => [it.id, it]));
  const remoteMap = new Map(remote.items.map((it) => [it.id, it]));
  const allIds = new Set([...localMap.keys(), ...remoteMap.keys()]);

  const mergedItems = [];
  const bodiesToUpload = [];
  const bodiesToDownload = [];
  const obsoleteBodyFiles = [];
  let changedFromLocal = groupMerge.changedFromLocal || strippedAny;
  let changedFromRemote = groupMerge.changedFromRemote;

  for (const id of allIds) {
    const loc = localMap.get(id) || null;
    const rem = remoteMap.get(id) || null;

    if (loc && !rem) {
      if (!loc.deleted && loc.contentLoaded !== false) {
        const hash = computeContentHash(loc.content ?? '');
        loc.contentHash = hash;
        loc.bodyFile = buildContentBodyFile(loc.id, hash);
        bodiesToUpload.push(loc);
      }
      mergedItems.push(loc);
      changedFromRemote = true;
      continue;
    }

    if (!loc && rem) {
      mergedItems.push(rem);
      changedFromLocal = true;
      if (!rem.deleted && !rem.contentLoaded) {
        bodiesToDownload.push(rem.id);
      }
      continue;
    }

    const locIdx = toIndexItemRecord(loc);
    const remIdx = toIndexItemRecord(rem);
    const cmp = compareRecords(locIdx, remIdx);

    if (cmp > 0) {
      // Local record wins
      changedFromRemote = true;
      const bodyDiffers =
        !loc.deleted &&
        loc.contentLoaded !== false &&
        (rem.deleted || locIdx.contentHash !== remIdx.contentHash);
      if (bodyDiffers) {
        const nextFile = buildContentBodyFile(loc.id, locIdx.contentHash);
        const prevRemoteFile = sanitizeBodyFilePath(rem.bodyFile) || (!rem.deleted ? `notes/${rem.id}.md` : '');
        loc.bodyFile = nextFile;
        bodiesToUpload.push(loc);
        if (prevRemoteFile && prevRemoteFile !== nextFile) {
          obsoleteBodyFiles.push(prevRemoteFile);
        }
      } else if (!loc.deleted && !rem.deleted && loc.contentLoaded === false) {
        // Local only modified metadata while body wasn't loaded; inherit remote body pointer
        // so we never revert cloud index.json back to an older/GC'd bodyFile.
        loc.contentHash = rem.contentHash;
        loc.contentLength = rem.contentLength;
        loc.contentUpdatedAt = rem.contentUpdatedAt;
        loc.bodyFile = sanitizeBodyFilePath(rem.bodyFile) || '';
        loc.snippet = rem.snippet;
        loc.taskStats = rem.taskStats;
        if (rem.contentLoaded) {
          loc.content = rem.content;
          loc.contentLoaded = true;
        } else if (
          rem.contentLength === 0 &&
          (!rem.contentHash || rem.contentHash === EMPTY_CONTENT_HASH)
        ) {
          loc.content = '';
          loc.contentLoaded = true;
        } else {
          bodiesToDownload.push(loc.id);
        }
      } else {
        // Body unchanged — NEVER let index point to an unuploaded local bodyFile path!
        if (!loc.deleted && !rem.deleted && locIdx.contentHash === remIdx.contentHash) {
          loc.bodyFile = sanitizeBodyFilePath(rem.bodyFile) || '';
        }
        if (!loc.deleted && !loc.contentLoaded) {
          bodiesToDownload.push(loc.id);
        }
      }
      mergedItems.push(loc);
    } else if (cmp < 0) {
      // Remote record wins
      changedFromLocal = true;
      if (rem.deleted) {
        mergedItems.push(rem);
      } else if (loc.contentLoaded !== false && locIdx.contentHash === remIdx.contentHash) {
        // Remote changed metadata only — keep already-loaded local body!
        mergedItems.push({
          ...rem,
          content: loc.content,
          contentLoaded: true,
        });
      } else if (rem.contentLoaded) {
        mergedItems.push(rem);
      } else {
        mergedItems.push({ ...rem, content: '', contentLoaded: false });
        bodiesToDownload.push(rem.id);
      }
    } else {
      // Exact tie on index metadata: preserve remote authoritative bodyFile & local loaded body
      if (!loc.deleted && !rem.deleted) {
        loc.bodyFile = sanitizeBodyFilePath(rem.bodyFile) || '';
      }
      mergedItems.push(loc);
      if (!loc.deleted && !loc.contentLoaded) {
        bodiesToDownload.push(loc.id);
      }
    }
  }

  groupMerge.merged.sort((a, b) => a.order - b.order || a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  mergedItems.sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id));

  const activeGroups = groupMerge.merged.filter((g) => !g.deleted);
  const fallbackGroupId =
    (activeGroups.find((g) => g.id === DEFAULT_GROUP_ID) || activeGroups[0])?.id || DEFAULT_GROUP_ID;
  const activeGroupIds = new Set(activeGroups.map((g) => g.id));

  let repairedOrphan = false;
  for (const item of mergedItems) {
    if (!item.deleted && !activeGroupIds.has(item.groupId)) {
      item.groupId = fallbackGroupId;
      repairedOrphan = true;
    }
  }

  const pruned = pruneOldTombstones(
    {
      version: SCHEMA_VERSION,
      groups: groupMerge.merged,
      items: mergedItems,
    },
    now
  );

  const compactCutoff = now - 24 * 60 * 60 * 1000;
  const tombstoneItems = pruned.items.filter(
    (it) => it.deleted && it.updatedAt < compactCutoff && !it.bodyCleaned
  );
  const bodiesToDelete = tombstoneItems.map((it) => it.id);
  const tombstoneFilesToDelete = tombstoneItems.map((it) => ({
    id: it.id,
    paths: Array.from(new Set([sanitizeBodyFilePath(it.bodyFile), `notes/${it.id}.md`].filter(Boolean))),
  }));

  return {
    dataset: pruned,
    indexPayload: buildSplitIndex(pruned, now),
    changedFromLocal: changedFromLocal || repairedOrphan,
    changedFromRemote: changedFromRemote || repairedOrphan || bodiesToDelete.length > 0,
    bodiesToUpload,
    bodiesToDownload,
    bodiesToDelete,
    tombstoneFilesToDelete,
    obsoleteBodyFiles: Array.from(new Set(obsoleteBodyFiles)),
    strippedStarterItemIds: stripped.strippedItemIds,
  };
}

/**
 * Retain tombstones for 365 days by default (preventing offline-device resurrection),
 * while stripping heavy body text from tombstones older than 1 day so storage stays tiny.
 */
export function pruneOldTombstones(
  dataset,
  now = Date.now(),
  maxAgeDays = TOMBSTONE_RETENTION_DAYS
) {
  const cutoff = now - maxAgeDays * 24 * 60 * 60 * 1000;
  const compactCutoff = now - 24 * 60 * 60 * 1000;

  return {
    version: SCHEMA_VERSION,
    groups: dataset.groups.filter((g) => !g.deleted || g.updatedAt >= cutoff),
    items: dataset.items
      .filter((it) => !it.deleted || it.updatedAt >= cutoff)
      .map((it) => {
        if (
          it.deleted &&
          it.updatedAt < compactCutoff &&
          (it.content || it.title || it.tags?.length || it.snippet || it.contentLength)
        ) {
          return {
            ...it,
            title: '',
            content: '',
            contentLoaded: true,
            contentHash: '',
            contentLength: 0,
            snippet: '',
            taskStats: { total: 0, done: 0 },
            tags: [],
          };
        }
        return it;
      }),
  };
}

const DISPLAY_MATH_ENV_RE =
  /^\\begin\{(align\*?|aligned|equation\*?|gather\*?|multline\*?|flalign\*?|alignat\*?|CD)\}/;

function countPrecedingBackslashes(str, idx) {
  let count = 0;
  for (let k = idx - 1; k >= 0 && str[k] === '\\'; k -= 1) {
    count += 1;
  }
  return count;
}

function isEscaped(str, idx) {
  return countPrecedingBackslashes(str, idx) % 2 === 1;
}

function matchCodeFenceOpen(trimmed) {
  const m = trimmed.match(/^(`{3,})([^`]*)$/);
  if (!m) return null;
  return { fenceLen: m[1].length, lang: m[2].trim().slice(0, 24) };
}

function isCodeFenceClose(trimmed, fenceLen) {
  let count = 0;
  while (count < trimmed.length && trimmed[count] === '`') count += 1;
  return count >= fenceLen && trimmed.slice(count).trim() === '';
}

function findUnescapedMarker(str, marker, fromIdx = 0) {
  let pos = str.indexOf(marker, fromIdx);
  while (pos !== -1) {
    if (!isEscaped(str, pos)) return pos;
    pos = str.indexOf(marker, pos + 1);
  }
  return -1;
}

/**
 * Detect a block-level display math expression starting at lines[startIdx]:
 * - $$ ... $$ (single-line or multi-line)
 * - \[ ... \] (single-line or multi-line)
 * - top-level \begin{align|equation|gather|...} ... \end{...}
 * Uses lookahead and stops at code fences so unclosed math while typing
 * never swallows the rest of the document.
 */
function matchDisplayMathBlock(lines, startIdx) {
  const trimmed = lines[startIdx].trim();
  if (!trimmed) return null;

  // 1. $$ ... $$ or \[ ... \]
  let openMarker = null;
  let closeMarker = null;
  if (trimmed.startsWith('$$') && trimmed[2] !== '$') {
    openMarker = '$$';
    closeMarker = '$$';
  } else if (trimmed.startsWith('\\[')) {
    openMarker = '\\[';
    closeMarker = '\\]';
  }

  if (openMarker) {
    const sameLineClose = findUnescapedMarker(trimmed, closeMarker, openMarker.length);
    if (sameLineClose !== -1) {
      const trailing = trimmed.slice(sameLineClose + closeMarker.length).trim();
      // If there is trailing content (e.g. `$$a$$ + $$b$$`), let inline parser handle the whole line.
      if (trailing) return null;
      const tex = trimmed.slice(openMarker.length, sameLineClose).trim();
      if (!tex) return null;
      return { endIdx: startIdx, tex, trailing: '' };
    }

    // Multi-line lookahead
    for (let k = startIdx + 1; k < lines.length; k += 1) {
      const lineTrimmed = lines[k].trim();
      if (matchCodeFenceOpen(lineTrimmed)) return null;
      const closePos = findUnescapedMarker(lines[k], closeMarker, 0);
      if (closePos !== -1) {
        const firstPart = trimmed.slice(openMarker.length);
        const middleParts = lines.slice(startIdx + 1, k);
        const lastPart = lines[k].slice(0, closePos);
        const trailing = lines[k].slice(closePos + closeMarker.length).trim();
        const tex = [firstPart, ...middleParts, lastPart].join('\n').trim();
        if (!tex) return null;
        return { endIdx: k, tex, trailing };
      }
    }
    return null;
  }

  // 2. Bare top-level LaTeX display environments: \begin{align}...\end{align}
  const envMatch = trimmed.match(DISPLAY_MATH_ENV_RE);
  if (envMatch) {
    const envName = envMatch[1];
    const beginToken = `\\begin{${envName}}`;
    const endToken = `\\end{${envName}}`;
    let depth = 0;

    for (let k = startIdx; k < lines.length; k += 1) {
      const cur = k === startIdx ? trimmed : lines[k];
      if (k > startIdx && matchCodeFenceOpen(cur.trim())) return null;

      let pos = 0;
      while (pos < cur.length) {
        const nextBegin = findUnescapedMarker(cur, beginToken, pos);
        const nextEnd = findUnescapedMarker(cur, endToken, pos);
        if (nextBegin === -1 && nextEnd === -1) break;
        if (nextBegin !== -1 && (nextEnd === -1 || nextBegin < nextEnd)) {
          depth += 1;
          pos = nextBegin + beginToken.length;
        } else {
          depth -= 1;
          const afterEnd = nextEnd + endToken.length;
          if (depth === 0) {
            const firstPart = k === startIdx ? cur.slice(0, afterEnd) : trimmed;
            const texParts =
              k === startIdx
                ? [firstPart]
                : [firstPart, ...lines.slice(startIdx + 1, k), cur.slice(0, afterEnd)];
            const trailing = cur.slice(afterEnd).trim();
            return { endIdx: k, tex: texParts.join('\n').trim(), trailing };
          }
          pos = afterEnd;
        }
      }
    }
  }

  return null;
}

export function extractChecklistTasks(markdown) {
  const lines = String(markdown || '').replace(/\r\n?/g, '\n').split('\n');
  const tasks = [];
  let codeFenceLen = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (codeFenceLen) {
      if (isCodeFenceClose(trimmed, codeFenceLen)) codeFenceLen = 0;
      continue;
    }
    const openFence = matchCodeFenceOpen(trimmed);
    if (openFence) {
      codeFenceLen = openFence.fenceLen;
      continue;
    }
    const mathBlock = matchDisplayMathBlock(lines, i);
    if (mathBlock) {
      i = mathBlock.endIdx;
      continue;
    }
    const match = lines[i].match(/^(\s*[-*+]\s+)\[([ xX])\]\s+(.*)$/);
    if (match) {
      tasks.push({
        lineIndex: i,
        checked: match[2].toLowerCase() === 'x',
        text: match[3],
      });
    }
  }

  const done = tasks.filter((t) => t.checked).length;
  return { tasks, total: tasks.length, done };
}

export function toggleChecklistLine(markdown, lineIndex) {
  const lines = String(markdown || '').replace(/\r\n?/g, '\n').split('\n');
  if (lineIndex < 0 || lineIndex >= lines.length) return markdown;
  const line = lines[lineIndex];
  const match = line.match(/^(\s*[-*+]\s+)\[([ xX])\](\s+.*)$/);
  if (!match) return markdown;
  const nextMark = match[2].toLowerCase() === 'x' ? ' ' : 'x';
  lines[lineIndex] = `${match[1]}[${nextMark}]${match[3]}`;
  return lines.join('\n');
}

export function extractOutline(markdown) {
  const lines = String(markdown || '').replace(/\r\n?/g, '\n').split('\n');
  const headings = [];
  let codeFenceLen = 0;
  let headingIdx = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (codeFenceLen) {
      if (isCodeFenceClose(trimmed, codeFenceLen)) codeFenceLen = 0;
      continue;
    }
    const openFence = matchCodeFenceOpen(trimmed);
    if (openFence) {
      codeFenceLen = openFence.fenceLen;
      continue;
    }
    const mathBlock = matchDisplayMathBlock(lines, i);
    if (mathBlock) {
      i = mathBlock.endIdx;
      continue;
    }
    const match = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (match) {
      headings.push({
        id: `doc-h-${headingIdx}`,
        level: match[1].length,
        text: match[2].replace(/\*\*|__|~~|`/g, '').trim(),
        lineIndex: i,
      });
      headingIdx += 1;
    }
  }
  return headings;
}

export function getItemTaskStats(item) {
  if (item && item.contentLoaded === false) {
    if (item.taskStats && Number.isFinite(item.taskStats.total)) {
      return { total: item.taskStats.total, done: item.taskStats.done || 0, tasks: [] };
    }
    if (item.isTodo) {
      return { total: 1, done: item.done ? 1 : 0, tasks: [] };
    }
    return { total: 0, done: 0, tasks: [] };
  }
  const md = extractChecklistTasks(item.content);
  if (md.total > 0) {
    return { total: md.total, done: md.done, tasks: md.tasks };
  }
  if (item.isTodo) {
    return { total: 1, done: item.done ? 1 : 0, tasks: [] };
  }
  return { total: 0, done: 0, tasks: [] };
}

export function exportDatasetToMarkdown(dataset) {
  const activeGroups = dataset.groups
    .filter((g) => !g.deleted)
    .sort((a, b) => a.order - b.order || a.createdAt - b.createdAt);
  const activeItems = dataset.items
    .filter((it) => !it.deleted)
    .sort(compareGroupItems);

  const lines = [
    '# WebDAV Notes 知识库导出',
    '',
    `> 导出时间：${new Date().toLocaleString('zh-CN', { hour12: false })}`,
    '',
  ];

  for (const group of activeGroups) {
    const groupItems = activeItems.filter((it) => it.groupId === group.id);
    lines.push(`## ${group.name} (${groupItems.length})`, '');
    if (groupItems.length === 0) {
      lines.push('_暂无页面_', '');
      continue;
    }
    for (const item of groupItems) {
      const iconPrefix = item.icon ? `${item.icon} ` : '';
      const todoPrefix = item.isTodo ? (item.done ? '[x] ' : '[ ] ') : '';
      const pinMark = item.pinned ? ' ★' : '';
      lines.push(`### ${iconPrefix}${todoPrefix}${item.title || '无标题页面'}${pinMark}`, '');
      if (item.tags?.length) {
        lines.push(`标签：${item.tags.map((t) => `#${t}`).join(' ')}`, '');
      }
      if (item.content.trim()) {
        lines.push(item.content.trim(), '');
      }
    }
  }

  return lines.join('\n');
}

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function resolveMathRenderer(options) {
  if (typeof options?.mathRenderer === 'function') {
    return options.mathRenderer;
  }
  const katexObj =
    options?.katex || (typeof globalThis !== 'undefined' ? globalThis.katex : null);
  if (katexObj && typeof katexObj.renderToString === 'function') {
    return (tex, displayMode) =>
      katexObj.renderToString(tex, {
        displayMode: Boolean(displayMode),
        throwOnError: false,
        trust: false,
        strict: 'ignore',
        errorColor: '#dc2626',
        maxSize: 20,
        maxExpand: 1000,
        macros: {},
      });
  }
  return null;
}

function renderMathHtml(rawTex, displayMode, mathRenderer, { inlineContainer = false } = {}) {
  const tex = String(rawTex ?? '').trim();
  if (!tex) {
    return escapeHtml(displayMode ? '$$$$' : '$$');
  }
  if (mathRenderer) {
    try {
      const rendered = mathRenderer(tex, displayMode);
      if (displayMode) {
        if (inlineContainer) {
          return `<span class="md-math-block md-math-block-inline">${rendered}</span>`;
        }
        return `<div class="md-math-block">${rendered}</div>`;
      }
      return `<span class="md-math-inline">${rendered}</span>`;
    } catch {
      // Fall through to safe escaped fallback
    }
  }
  if (displayMode) {
    if (inlineContainer) {
      return `<span class="md-math-block md-math-block-inline md-math-fallback"><code>${escapeHtml(tex)}</code></span>`;
    }
    return `<div class="md-math-block md-math-fallback"><code>${escapeHtml(tex)}</code></div>`;
  }
  return `<code class="md-math-inline md-math-fallback">${escapeHtml(tex)}</code>`;
}

function findCodeSpanEnd(str, startIdx) {
  let tickLen = 0;
  while (startIdx + tickLen < str.length && str[startIdx + tickLen] === '`') {
    tickLen += 1;
  }
  let j = startIdx + tickLen;
  while (j < str.length) {
    if (str[j] === '`') {
      let run = 0;
      while (j + run < str.length && str[j + run] === '`') run += 1;
      if (run === tickLen) {
        return { tickLen, closeIdx: j };
      }
      j += run;
    } else {
      j += 1;
    }
  }
  return null;
}

function findInlineDollarEnd(str, startIdx) {
  const len = str.length;
  if (startIdx + 1 >= len) return -1;
  // Opening $ cannot be followed by whitespace (Pandoc rule) or another $
  if (/\s/.test(str[startIdx + 1]) || str[startIdx + 1] === '$') return -1;

  let j = startIdx + 1;
  while (j < len) {
    const ch = str[j];
    if (ch === '\n' || ch === '\r') return -1;
    if (ch === '\\') {
      j += 2;
      continue;
    }
    if (ch === '$') {
      // Closing $ cannot be preceded by whitespace, nor followed by a digit (blocks $5-$10)
      const validClose =
        j > startIdx + 1 &&
        !/\s/.test(str[j - 1]) &&
        !(j + 1 < len && /[0-9]/.test(str[j + 1]));
      // Never cross an unescaped non-closing $ to steal a later formula's delimiter
      return validClose ? j : -1;
    }
    j += 1;
  }
  return -1;
}

function matchInlineLink(str, startIdx) {
  const len = str.length;
  if (str[startIdx] !== '[') return null;

  let closeBracket = -1;
  let bracketDepth = 0;
  for (let j = startIdx + 1; j < len; j += 1) {
    const ch = str[j];
    if (ch === '\n' || ch === '\r') return null;
    if (ch === '\\') {
      j += 1;
      continue;
    }
    if (ch === '[') {
      bracketDepth += 1;
    } else if (ch === ']') {
      if (bracketDepth === 0) {
        closeBracket = j;
        break;
      }
      bracketDepth -= 1;
    }
  }
  if (closeBracket === -1 || closeBracket === startIdx + 1 || str[closeBracket + 1] !== '(') {
    return null;
  }

  let parenDepth = 0;
  let closeParen = -1;
  for (let j = closeBracket + 2; j < len; j += 1) {
    const ch = str[j];
    if (/\s/.test(ch)) return null;
    if (ch === '(') {
      parenDepth += 1;
    } else if (ch === ')') {
      if (parenDepth === 0) {
        closeParen = j;
        break;
      }
      parenDepth -= 1;
    }
  }
  if (closeParen === -1 || closeParen === closeBracket + 2) return null;

  return {
    label: str.slice(startIdx + 1, closeBracket),
    href: str.slice(closeBracket + 2, closeParen),
    endIdx: closeParen,
  };
}

/**
 * Lexer-based inline Markdown + LaTeX renderer operating on RAW (unescaped) text.
 * Protects inline code spans, LaTeX math ($...$, $$...$$, \(...\), \[...\]),
 * backslash escapes, and safe links before HTML-escaping and emphasis formatting.
 * Because raw TeX is passed directly to KaTeX, operators like <, >, &, ' work natively.
 */
export function renderInlineRaw(rawText, options = {}) {
  const text = String(rawText ?? '').replace(/\u0000/g, '');
  const mathRenderer = resolveMathRenderer(options);
  const slots = [];
  const stash = (html) => {
    const token = `\u0000MD${slots.length}\u0000`;
    slots.push(html);
    return token;
  };

  let out = '';
  let plainBuf = '';
  const flushPlain = () => {
    if (plainBuf) {
      out += escapeHtml(plainBuf);
      plainBuf = '';
    }
  };

  const len = text.length;
  let i = 0;
  while (i < len) {
    const ch = text[i];

    // 1. Inline code spans (highest priority: `$x$`, `` `$x$` `` never trigger math/emphasis)
    if (ch === '`') {
      const span = findCodeSpanEnd(text, i);
      if (span) {
        flushPlain();
        let code = text.slice(i + span.tickLen, span.closeIdx);
        if (code.length >= 2 && code.startsWith(' ') && code.endsWith(' ') && code.trim().length > 0) {
          code = code.slice(1, -1);
        }
        out += stash(`<code>${escapeHtml(code)}</code>`);
        i = span.closeIdx + span.tickLen;
        continue;
      }
      let run = 0;
      while (i + run < len && text[i + run] === '`') run += 1;
      plainBuf += text.slice(i, i + run);
      i += run;
      continue;
    }

    // 2. Backslash escapes & \(...\) / \[...\] math
    if (ch === '\\' && i + 1 < len) {
      const next = text[i + 1];
      if (next === '\\') {
        plainBuf += '\\\\';
        i += 2;
        continue;
      }
      if (next === '$') {
        flushPlain();
        out += stash('$');
        i += 2;
        continue;
      }
      if (next === '(') {
        const closePos = findUnescapedMarker(text, '\\)', i + 2);
        if (closePos !== -1) {
          const rawTex = text.slice(i + 2, closePos).trim();
          if (rawTex) {
            flushPlain();
            out += stash(renderMathHtml(rawTex, false, mathRenderer));
            i = closePos + 2;
            continue;
          }
        }
      }
      if (next === '[') {
        const closePos = findUnescapedMarker(text, '\\]', i + 2);
        if (closePos !== -1) {
          const rawTex = text.slice(i + 2, closePos).trim();
          if (rawTex) {
            flushPlain();
            out += stash(renderMathHtml(rawTex, true, mathRenderer, { inlineContainer: true }));
            i = closePos + 2;
            continue;
          }
        }
      }
      if (next === '*' || next === '~' || next === '`') {
        flushPlain();
        out += stash(escapeHtml(next));
        i += 2;
        continue;
      }
      plainBuf += ch;
      i += 1;
      continue;
    }

    // 3. Three or more consecutive $ (e.g. $$$, $$$$) -> literal text, never corrupt math
    if (ch === '$' && i + 2 < len && text[i + 1] === '$' && text[i + 2] === '$') {
      let run = 0;
      while (i + run < len && text[i + run] === '$') run += 1;
      flushPlain();
      out += stash(text.slice(i, i + run));
      i += run;
      continue;
    }

    // 4. Inline display math: $$ ... $$
    if (ch === '$' && i + 1 < len && text[i + 1] === '$') {
      const closePos = findUnescapedMarker(text, '$$', i + 2);
      if (closePos !== -1) {
        const rawTex = text.slice(i + 2, closePos).trim();
        if (rawTex) {
          flushPlain();
          out += stash(renderMathHtml(rawTex, true, mathRenderer, { inlineContainer: true }));
          i = closePos + 2;
          continue;
        }
      }
      flushPlain();
      out += stash('$$');
      i += 2;
      continue;
    }

    // 4. Inline math: $ ... $
    if (ch === '$') {
      const closePos = findInlineDollarEnd(text, i);
      if (closePos !== -1) {
        const rawTex = text.slice(i + 1, closePos);
        flushPlain();
        out += stash(renderMathHtml(rawTex, false, mathRenderer));
        i = closePos + 1;
        continue;
      }
      plainBuf += ch;
      i += 1;
      continue;
    }

    // 5. Safe links: [label](href) (label stays literal escaped text)
    if (ch === '[') {
      const link = matchInlineLink(text, i);
      if (link) {
        flushPlain();
        const href = link.href.trim();
        if (/^(https?:\/\/|mailto:)/i.test(href)) {
          out += stash(
            `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(link.label)}</a>`
          );
        } else {
          out += stash(escapeHtml(link.label));
        }
        i = link.endIdx + 1;
        continue;
      }
    }

    plainBuf += ch;
    i += 1;
  }
  flushPlain();

  // 6. Emphasis & strikethrough on remaining escaped prose only
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
  out = out.replace(/~~([^~]+)~~/g, '<del>$1</del>');

  // 7. Restore protected tokens
  out = out.replace(/\u0000MD(\d+)\u0000/g, (_, idx) => slots[Number(idx)] ?? '');
  return out;
}

/**
 * Legacy helper accepting already HTML-escaped inline text (kept for backward compatibility).
 * Prefer renderInlineRaw(rawText, options) when rendering Markdown + LaTeX.
 */
export function renderInlineMarkdown(escapedText) {
  const slots = [];
  const stash = (html) => {
    const token = `\u0000MD${slots.length}\u0000`;
    slots.push(html);
    return token;
  };

  let out = String(escapedText ?? '').replace(/\u0000/g, '');
  out = out.replace(/`([^`\n]+)`/g, (_, code) => stash(`<code>${code}</code>`));
  out = out.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, rawHref) => {
    const href = rawHref.replace(/&amp;/g, '&').trim();
    if (/^(https?:\/\/|mailto:)/i.test(href)) {
      return stash(`<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${label}</a>`);
    }
    return stash(label);
  });

  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
  out = out.replace(/~~([^~]+)~~/g, '<del>$1</del>');

  out = out.replace(/\u0000MD(\d+)\u0000/g, (_, idx) => slots[Number(idx)] ?? '');
  return out;
}

/**
 * Syntax-aware GFM table row splitter that preserves pipes `|` and norms `\|`
 * inside inline code spans (`...`) and LaTeX math ($...$, $$...$$, \(...\), \[...\]).
 */
function splitTableRow(line) {
  let trimmed = String(line || '').trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|') && !isEscaped(trimmed, trimmed.length - 1)) {
    trimmed = trimmed.slice(0, -1);
  }

  const cells = [];
  let cur = '';
  const len = trimmed.length;
  let i = 0;

  while (i < len) {
    const ch = trimmed[i];

    // Skip over code spans verbatim
    if (ch === '`') {
      const span = findCodeSpanEnd(trimmed, i);
      if (span) {
        const end = span.closeIdx + span.tickLen;
        cur += trimmed.slice(i, end);
        i = end;
        continue;
      }
    }

    // Skip over $$...$$ math verbatim (preserve | and \| for KaTeX)
    if (ch === '$' && i + 1 < len && trimmed[i + 1] === '$' && !isEscaped(trimmed, i)) {
      const closePos = findUnescapedMarker(trimmed, '$$', i + 2);
      if (closePos !== -1) {
        cur += trimmed.slice(i, closePos + 2);
        i = closePos + 2;
        continue;
      }
    }

    // Skip over $...$ math verbatim (preserve | and \| for KaTeX; lone $10 never locks splitter)
    if (ch === '$' && !isEscaped(trimmed, i)) {
      const closePos = findInlineDollarEnd(trimmed, i);
      if (closePos !== -1) {
        cur += trimmed.slice(i, closePos + 1);
        i = closePos + 1;
        continue;
      }
    }

    // Skip over \(...\) and \[...\] math verbatim
    if (ch === '\\' && i + 1 < len && !isEscaped(trimmed, i)) {
      if (trimmed[i + 1] === '(') {
        const closePos = findUnescapedMarker(trimmed, '\\)', i + 2);
        if (closePos !== -1) {
          cur += trimmed.slice(i, closePos + 2);
          i = closePos + 2;
          continue;
        }
      }
      if (trimmed[i + 1] === '[') {
        const closePos = findUnescapedMarker(trimmed, '\\]', i + 2);
        if (closePos !== -1) {
          cur += trimmed.slice(i, closePos + 2);
          i = closePos + 2;
          continue;
        }
      }
      if (trimmed[i + 1] === '|') {
        cur += '|';
        i += 2;
        continue;
      }
    }

    if (ch === '|') {
      cells.push(cur.trim());
      cur = '';
      i += 1;
      continue;
    }

    cur += ch;
    i += 1;
  }

  cells.push(cur.trim());
  return cells;
}

function isTableSeparator(line) {
  const cells = splitTableRow(line);
  return cells.length >= 2 && cells.every((c) => /^:?-{3,}:?$/.test(c));
}

function renderMarkdownBlocks(lines, options, ctx) {
  const mathRenderer = resolveMathRenderer(options);
  const html = [];
  let codeFenceLen = 0;
  let codeLang = '';
  let codeLines = [];
  let listTag = null;
  let quoteLines = [];

  const closeList = () => {
    if (listTag) {
      html.push(`</${listTag}>`);
      listTag = null;
    }
  };

  const flushQuote = () => {
    if (quoteLines.length === 0) return;
    const hasBlockInside =
      ctx.depth < 2 &&
      quoteLines.some((l) => {
        const t = l.trim();
        return (
          t.startsWith('$$') ||
          t.startsWith('\\[') ||
          DISPLAY_MATH_ENV_RE.test(t) ||
          Boolean(matchCodeFenceOpen(t))
        );
      });
    if (hasBlockInside) {
      const nestedHtml = renderMarkdownBlocks(quoteLines, options, {
        headingIdx: ctx.headingIdx,
        assignHeadingIds: false,
        depth: ctx.depth + 1,
      });
      html.push(`<blockquote>${nestedHtml}</blockquote>`);
    } else {
      const inner = quoteLines.map((l) => renderInlineRaw(l, options)).join('<br>');
      html.push(`<blockquote>${inner}</blockquote>`);
    }
    quoteLines = [];
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const trimmed = line.trim();

    // 1. Fenced code block (highest block priority)
    if (codeFenceLen) {
      if (isCodeFenceClose(trimmed, codeFenceLen)) {
        const rawCode = codeLines.join('\n');
        if (codeLang.toLowerCase() === 'mermaid' && rawCode.trim()) {
          html.push(
            `<div class="md-mermaid-wrap" data-mermaid-state="pending"><div class="md-mermaid-header"><span class="md-mermaid-badge">MERMAID</span><div class="md-mermaid-actions"><div class="md-mermaid-zoom-group" role="group" aria-label="图表缩放"><button type="button" class="md-mermaid-btn md-mermaid-icon-btn" data-mermaid-zoom-out title="缩小">−</button><button type="button" class="md-mermaid-btn md-mermaid-zoom-val" data-mermaid-zoom-reset title="点击重置缩放与位置">100%</button><button type="button" class="md-mermaid-btn md-mermaid-icon-btn" data-mermaid-zoom-in title="放大">＋</button></div><button type="button" class="md-mermaid-btn" data-mermaid-fullscreen title="全屏拖拽与滚轮缩放查看">全屏</button><button type="button" class="md-mermaid-btn" data-mermaid-toggle>查看源码</button></div></div><div class="md-mermaid-stage" aria-live="polite"><div class="md-mermaid-status">正在加载 Mermaid 图表…</div></div><pre class="md-mermaid-source"><code>${escapeHtml(rawCode)}</code></pre></div>`
          );
        } else {
          const langBadge = codeLang ? `<span class="md-code-lang">${escapeHtml(codeLang)}</span>` : '';
          html.push(
            `<div class="md-code-wrap">${langBadge}<pre><code>${escapeHtml(rawCode)}</code></pre></div>`
          );
        }
        codeFenceLen = 0;
        codeLang = '';
        codeLines = [];
      } else {
        codeLines.push(line);
      }
      continue;
    }

    const openFence = matchCodeFenceOpen(trimmed);
    if (openFence) {
      closeList();
      flushQuote();
      codeFenceLen = openFence.fenceLen;
      codeLang = openFence.lang;
      codeLines = [];
      continue;
    }

    if (!trimmed) {
      closeList();
      flushQuote();
      continue;
    }

    // 2. Multi-line blockquote (may contain display math inside)
    if (trimmed.startsWith('>')) {
      closeList();
      quoteLines.push(trimmed.replace(/^>\s?/, ''));
      continue;
    }
    flushQuote();

    // 3. Display math block ($$...$$, \[...\], \begin{align}...\end{align})
    const mathBlock = matchDisplayMathBlock(lines, i);
    if (mathBlock) {
      closeList();
      html.push(renderMathHtml(mathBlock.tex, true, mathRenderer));
      if (mathBlock.trailing) {
        html.push(`<p>${renderInlineRaw(mathBlock.trailing, options)}</p>`);
      }
      i = mathBlock.endIdx;
      continue;
    }

    // 4. GFM Table (syntax-aware pipe splitting preserves math & code inside cells)
    if (trimmed.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      closeList();
      const headers = splitTableRow(line);
      const alignments = splitTableRow(lines[i + 1]).map((c) => {
        if (c.startsWith(':') && c.endsWith(':')) return 'center';
        if (c.endsWith(':')) return 'right';
        return 'left';
      });
      const bodyRows = [];
      i += 2;
      while (
        i < lines.length &&
        lines[i].trim() &&
        lines[i].includes('|') &&
        !matchCodeFenceOpen(lines[i].trim()) &&
        !matchDisplayMathBlock(lines, i)
      ) {
        bodyRows.push(splitTableRow(lines[i]));
        i += 1;
      }
      i -= 1;

      const ths = headers
        .map((h, idx) => `<th style="text-align:${alignments[idx] || 'left'}">${renderInlineRaw(h, options)}</th>`)
        .join('');
      const trs = bodyRows
        .map((row) => {
          const tds = headers
            .map((_, idx) => `<td style="text-align:${alignments[idx] || 'left'}">${renderInlineRaw(row[idx] ?? '', options)}</td>`)
            .join('');
          return `<tr>${tds}</tr>`;
        })
        .join('');
      html.push(`<div class="md-table-wrap"><table class="md-table"><thead><tr>${ths}</tr></thead><tbody>${trs}</tbody></table></div>`);
      continue;
    }

    const headingMatch = trimmed.match(/^(#{1,6})\s+(.+)$/);
    if (headingMatch) {
      closeList();
      const level = headingMatch[1].length;
      if (ctx.assignHeadingIds && level <= 4) {
        const anchor = `doc-h-${ctx.headingIdx.value}`;
        ctx.headingIdx.value += 1;
        html.push(`<h${level} id="${anchor}">${renderInlineRaw(headingMatch[2], options)}</h${level}>`);
      } else {
        html.push(`<h${level}>${renderInlineRaw(headingMatch[2], options)}</h${level}>`);
      }
      continue;
    }

    if (/^(-{3,}|\*{3,})$/.test(trimmed)) {
      closeList();
      html.push('<hr>');
      continue;
    }

    const taskMatch = line.match(/^(\s*)[-*+]\s+\[([ xX])\]\s+(.*)$/);
    if (taskMatch) {
      if (listTag !== 'ul') {
        closeList();
        html.push('<ul class="md-list">');
        listTag = 'ul';
      }
      const indent = Math.min(Math.floor(taskMatch[1].length / 2), 3);
      const checked = taskMatch[2].toLowerCase() === 'x';
      const checkBtn =
        ctx.depth === 0
          ? `<button type="button" class="md-check-btn" data-task-line="${i}" aria-pressed="${checked}" aria-label="${checked ? '取消勾选' : '勾选完成'}">${checked ? '✓' : ''}</button>`
          : `<span class="md-check-btn is-static" aria-hidden="true">${checked ? '✓' : ''}</span>`;
      html.push(
        `<li class="md-task ${checked ? 'is-checked' : ''}" style="margin-left:${indent * 18}px">${checkBtn}<span class="md-task-text">${renderInlineRaw(taskMatch[3], options)}</span></li>`
      );
      continue;
    }

    const bulletMatch = line.match(/^(\s*)[-*+]\s+(.*)$/);
    if (bulletMatch) {
      if (listTag !== 'ul') {
        closeList();
        html.push('<ul class="md-list">');
        listTag = 'ul';
      }
      const indent = Math.min(Math.floor(bulletMatch[1].length / 2), 3);
      html.push(`<li style="margin-left:${indent * 18}px">${renderInlineRaw(bulletMatch[2], options)}</li>`);
      continue;
    }

    const orderedMatch = line.match(/^(\s*)\d+\.\s+(.*)$/);
    if (orderedMatch) {
      if (listTag !== 'ol') {
        closeList();
        html.push('<ol class="md-olist">');
        listTag = 'ol';
      }
      html.push(`<li>${renderInlineRaw(orderedMatch[2], options)}</li>`);
      continue;
    }

    closeList();
    html.push(`<p>${renderInlineRaw(trimmed, options)}</p>`);
  }

  closeList();
  flushQuote();
  if (codeFenceLen && codeLines.length) {
    html.push(`<div class="md-code-wrap"><pre><code>${escapeHtml(codeLines.join('\n'))}</code></pre></div>`);
  }

  return html.join('\n');
}

/**
 * XSS-safe Markdown + LaTeX renderer with heading anchors, interactive checklists,
 * multi-line blockquotes, GFM tables, and KaTeX math rendering.
 */
export function renderSafeMarkdown(source, options = {}) {
  const text = String(source || '').replace(/\r\n?/g, '\n');
  if (!text.trim()) {
    return '<p class="md-empty">这里还没有内容，点击右上角「编辑」开始书写…</p>';
  }
  return renderMarkdownBlocks(text.split('\n'), options, {
    headingIdx: { value: 0 },
    assignHeadingIds: true,
    depth: 0,
  });
}
