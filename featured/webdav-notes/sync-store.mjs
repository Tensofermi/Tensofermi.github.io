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
  '> A **personal notebook with no backend**, for desktop and mobile browsers: plain text, **Markdown, LaTeX and Mermaid diagrams**, stored over standard WebDAV on a drive you own (Jianguoyun, Nextcloud, Alist and others). It works offline, never locks your data in, and the whole app is static files you can host yourself.',
  '',
  '---',
  '',
  '## 1. Using it',
  '',
  '### Connecting a drive',
  '',
  'Click the status bar at the bottom left (**Connect WebDAV · local mode**) to open the connection dialog:',
  '',
  '| Mode | When to use | What to enter |',
  '| --- | --- | --- |',
  '| **Jianguoyun** | Sync across devices in China | Server `https://dav.jianguoyun.com/dav/` and **an app-specific password created in the Jianguoyun settings**. Jianguoyun sends no CORS headers, so you also need your own Cloudflare Worker proxy (`https://<worker>/dav/`) |',
  '| **Custom WebDAV** | Nextcloud, Alist, your own server | A standard WebDAV folder URL; leave the proxy empty if the server allows CORS |',
  '| **Local only** | Drafts, trying it out | Notes stay in this browser\'s IndexedDB; switch to WebDAV later and they are merged into the cloud |',
  '',
  '- **Bookmark prefill**: opening `...?proxy=https://<worker>/dav/` fills in the proxy. An unfamiliar host triggers an anti-phishing warning that must be confirmed by hand.',
  '- **Remembering credentials** (pick one):',
  '  - **This tab only (default)**: kept in `sessionStorage` and erased when the tab closes.',
  '  - **Encrypted**: encrypted with a local passphrase of at least 8 characters using Web Crypto `PBKDF2 (600,000 rounds) + AES-GCM-256`; once unlocked, the plain text lives only in this page\'s memory.',
  '  - **Without a passphrase**: plain text in `localStorage`, for fully trusted personal devices and revocable app passwords only.',
  '',
  '### Projects, views and shortcuts',
  '',
  '- **Projects and the page tree** on the left:',
  '  - Click a project for its card overview and checklist progress. Use `+` for a new page, `✎` to rename or recolour, `×` to delete (its notes move to "Quick notes" and are never lost).',
  '  - **Drag to reorder** projects and pages, or move a page to another project (hover over a collapsed project for 0.5 s and it opens).',
  '- **Three views**: **Read / Split (live preview) / Edit** on the desktop; narrow phones get **Read / Edit**, a `⋯` menu and a scrolling format bar.',
  '- **Shortcuts and writing aids**:',
  '',
  '| Action | Key | Notes |',
  '| --- | --- | --- |',
  '| Search / new page | `⌘K` / `Ctrl+K` | Searches titles, tags, projects and text (including cloud snippets); Enter opens or creates |',
  '| Sync now | `⌘S` / `Ctrl+S` | Pull and push changes; edits also sync automatically 1.8 s after you stop typing |',
  '| Focus mode | `⌘\\` / `Ctrl+\\` | Hide or show the sidebar |',
  '| Slash menu | `/` at the start of a line | Headings, to-dos, LaTeX blocks, code, Mermaid, plan template |',
  '| Lists and indent | `Enter` / `Tab` / `Shift+Tab` | Continues `- [ ]` and lists; Enter on an empty item ends the list |',
  '| Interactive to-dos | Click a checkbox in Read or Split | Rewrites the Markdown and syncs; "All to-dos" collects every `- [ ]` |',
  '',
  '### Maths (KaTeX) and diagrams (Mermaid)',
  '',
  '- **LaTeX**: self-hosted KaTeX `0.19.1` with every font cached for offline use. Inline `$E = mc^2$` and `\\( ... \\)`, display `$$ ... $$` and `\\[ ... \\]`, and top-level `align` / `equation` / `gather`. Table cells understand maths, so `$|\\psi\\rangle$` and $\\|x\\|_2$ do not split columns; prices like `$10–$20` and `$` inside code are left alone.',
  '- **Mermaid**: a ```` ```mermaid ```` block loads the self-hosted `mermaid@11.12.2` on demand, redraws for light and dark themes, and offers **actual size / fit width** and **view source**. Strict security mode is on (`securityLevel: \'strict\'` + `htmlLabels: false`), so:',
  '  - break lines inside nodes with `<br/>` (not `\\n`), and avoid raw `&`, `<` and `>` in labels;',
  '  - keep subgraph titles short; use `flowchart TB` for long pipelines.',
  '',
  '### Export, backup and import (bottom left)',
  '',
  '| Button | Purpose | What it does |',
  '| --- | --- | --- |',
  '| **Export MD** | Selected notes | Filter by project, search and tick notes; one note downloads as `.md`, several as a `.zip` of folders or one combined `.md` |',
  '| **Backup** | Archive or move everything | A `.zip` with `projects/<project>/*.md`, `manifest.json` and `README.txt`: unzip into Obsidian, or restore it here unchanged. A single `.json` file is also supported |',
  '| **Import** | Bring notes in | Drop `.md` files, a backup from this app (merged into the original projects or into one project), or a `.zip` of folders (one project per folder) |',
  '',
  '> **Completeness guard**: if you are offline or a note\'s text cannot be downloaded, export and backup stop with a message instead of silently producing an incomplete archive.',
  '',
  '---',
  '',
  '## 2. How it is built',
  '',
  'The app follows a few strict rules: **no backend, no build step, no external CDN, and a narrow, explicit security boundary**. All code is plain ES modules and CSS, served from a static site.',
  '',
  '### Topology and data flow',
  '',
  '```mermaid',
  'flowchart TB',
  '    subgraph FE["Static front end"]',
  '        UI["UI and rendering<br/>app.mjs · styles.css<br/>KaTeX · Mermaid"]',
  '        LOCAL["Browser storage<br/>IndexedDB (meta / bodies)<br/>AES-GCM credentials · offline SW"]',
  '        UI --- LOCAL',
  '    end',
  '',
  '    subgraph PROXY["Stateless proxy"]',
  '        CF["Cloudflare Worker / Nginx<br/>fixed target · Origin allow-list<br/>no logs · strips 401 prompt"]',
  '    end',
  '',
  '    subgraph DAV["WebDAV drive"]',
  '        IDX["WebDAVNotes/index.json<br/>project tree · metadata · tombstones<br/>SHA-256 hashes"]',
  '        FILES["WebDAVNotes/notes/id.md<br/>one UTF-8 Markdown file per note"]',
  '        IDX --- FILES',
  '    end',
  '',
  '    CLI["Local Node CLI / agent<br/>reuses dav-client · sync-store<br/>Keychain credentials, no CORS"]',
  '',
  '    FE -->|"two-phase write · If-Match"| PROXY',
  '    PROXY -->|"HTTPS Basic Auth"| DAV',
  '    CLI -->|"direct WebDAV"| DAV',
  '```',
  '',
  '### Modules',
  '',
  'The whole app is one static folder (`featured/webdav-notes/`) that deploys without npm:',
  '',
  '| File | Role |',
  '| --- | --- |',
  '| `index.html` + `theme-init.js` | Page skeleton, strict CSP (`script-src \'self\'`), theme restored before first paint |',
  '| `app.mjs` | State, views, sync scheduling, drag and drop, shortcuts, lazy Mermaid, dialogs |',
  '| `sync-store.mjs` | Data schema (v3), pure-JS SHA-256, commutative last-writer-wins merge, Markdown/LaTeX renderer |',
  '| `dav-client.mjs` | Dependency-free RFC 4918 WebDAV client (`PROPFIND`/`MKCOL`/`HEAD`/`GET`/`PUT`/`DELETE`, ETags, error types) |',
  '| `idb-store.mjs` | IndexedDB storage (`meta` for the index, `bodies` for text by `id`), beyond the 5 MB `localStorage` limit |',
  '| `crypto-vault.mjs` | Web Crypto `PBKDF2-SHA256 (600,000 rounds) + AES-GCM-256` passphrase encryption |',
  '| `zip-util.mjs` | Dependency-free PKZIP (native `CompressionStream` DEFLATE, UTF-8 names, CRC-32, path-traversal and zip-bomb limits) |',
  '| `sw.js` + `manifest.json` | Network-first offline service worker (precaches scripts and KaTeX fonts, never touches `/dav/`) and PWA manifest |',
  '| `vendor/` | Self-hosted `katex@0.19.1` (`.woff2` only) and on-demand `mermaid@11.12.2` |',
  '| `proxy/` | `cloudflare-worker.js` (free hosted proxy) and `local-proxy.mjs` (local Node proxy) |',
  '',
  '### Version 3 storage and sync protocol',
  '',
  'A single `data.json` had to be uploaded in full on every change and ran into the 5 MB `localStorage` limit, so notes are now **stored one file each (`split-v1`)**:',
  '',
  '- **Cloud layout**:',
  '  - `WebDAVNotes/index.json` holds only the projects and light metadata for each note (`id`, `groupId`, `title`, `tags`, `pinned`, `order`, `contentHash`, `contentLength`, `taskStats`, `snippet`, `updatedAt`, `deleted`), **no text**.',
  '  - `WebDAVNotes/notes/<id>.md` holds each active note as UTF-8 Markdown, readable in the drive\'s own app.',
  '- **Two-phase sync that never loses keystrokes**:',
  '  1. **Fast path**: with no local changes, a `HEAD index.json` compares the `ETag` and skips the download if nothing changed, saving the request quota.',
  '  2. **Text first, index second**: the merge computes which bodies changed (none for a rename or reorder), uploads `PUT notes/<id>.md` in parallel, then commits `index.json` with `If-Match: <remoteEtag>`. A `412` conflict triggers a fresh pull and merge, up to three times.',
  '  3. **Typing during upload**: a monotonically increasing `localRevision` detects edits made while uploading; they are merged with the latest memory state and synced again.',
  '  4. **Deterministic merge**: records with the same `id` merge by `updatedAt`; exact ties are broken by "deletion first, then canonical order", so `merge(A,B) === merge(B,A)`. Deleted notes keep a tombstone for 365 days so offline devices cannot resurrect them, and their `.md` files are removed after 24 hours.',
  '  5. **Instant start**: a new device downloads only `index.json` to show the full tree, fetches a note\'s `.md` when you open it, and warms the rest quietly in the background.',
  '',
  '### Security',
  '',
  '- **XSS**: the CSP is `script-src \'self\'; object-src \'none\'`. The Markdown lexer isolates code, maths and links before escaping HTML; KaTeX runs with `trust: false` and `maxExpand: 1000`; Mermaid runs with `securityLevel: \'strict\'` and `htmlLabels: false`, and its SVG is re-parsed with `DOMParser` before insertion.',
  '- **Least-privilege proxy**: `cloudflare-worker.js` forwards only to `https://dav.jianguoyun.com` (no open proxy), checks the `Origin` allow-list, serves only `/dav/*`, strips `WWW-Authenticate` from 401 responses to avoid the browser\'s login prompt, and logs nothing.',
  '- **Safety nets**: deleting a page or project goes through a confirmation dialog with Cancel focused, and a deleted page can be undone for 5.5 seconds. ZIP import is capped at 5,000 entries, 25 MiB per file and 150 MiB in total, and ignores `..` and `__MACOSX`.',
  '',
  '### Deploy your own in five steps',
  '',
  '1. **Host the front end**: copy `featured/webdav-notes/` to any static host (GitHub Pages, Cloudflare Pages, Vercel, Nginx) over HTTPS, which Web Crypto and service workers require.',
  '2. **Deploy the CORS proxy** (only for drives without CORS, such as Jianguoyun): create a Cloudflare Worker from `proxy/cloudflare-worker.js`, set `isAllowedOrigin` to your own domain, and note the `https://<your-worker>/dav/` address.',
  '3. **Enable WebDAV on the drive**: in Jianguoyun\'s web settings, under Security → Third-party apps, create an app and note its **app-specific password**.',
  '4. **Connect**: open your page, click the connection bar at the bottom left, enter the email, app password, folder (such as `WebDAVNotes`) and proxy, and preferably choose **Remember, encrypted**. The folder is created and the first sync runs.',
  '5. **Optional, scripts and agents**: `dav-client.mjs` and `sync-store.mjs` are plain ES modules that also run in Node.js, which has no CORS restriction, so command-line tools or agents can search, import and write notes directly.',
  '',
  '---',
  '',
  '## 3. Things to try',
  '',
  '- [x] Connect your own WebDAV drive (or start in local mode)',
  '- [x] Click this checkbox: it updates in Read mode and syncs',
  '- [x] Press `⌘K` / `Ctrl+K` to search, or type `/` at the start of a line while editing',
  '- [x] Open **Export MD** or **Backup** at the bottom left and look inside the `.zip`',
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
  [DEFAULT_GROUP_ID, 'Quick notes'],
  ['work', 'Work & research'],
  ['life', 'Daily plans'],
]);
// Names and title used by the Chinese starter set of earlier builds, still recognised as untouched starters.
const LEGACY_STARTER_GROUP_NAMES = new Map([
  [DEFAULT_GROUP_ID, '快速记录'],
  ['work', '工作与研究'],
  ['life', '日常计划'],
]);
const STARTER_WELCOME_TITLES = new Set(['Welcome to WebDAV Notes', '欢迎使用 WebDAV Notes 知识库']);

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
  if (!STARTER_WELCOME_TITLES.has(welcome.title || '')) return false;
  if (welcome.updatedAt !== welcome.createdAt) return false;

  const seedTs = welcome.createdAt;
  for (const g of activeGroups) {
    if (STARTER_GROUP_DEFAULTS.get(g.id) !== g.name && LEGACY_STARTER_GROUP_NAMES.get(g.id) !== g.name) return false;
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
      name: 'Quick notes',
      color: '#2563eb',
      order: 0,
      createdAt: now,
      updatedAt: now,
      deleted: false,
      ...seedFlag,
    },
    {
      id: 'work',
      name: 'Work & research',
      color: '#0f766e',
      order: 1,
      createdAt: now,
      updatedAt: now,
      deleted: false,
      ...seedFlag,
    },
    {
      id: 'life',
      name: 'Daily plans',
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
        tags: ['guide', 'architecture'],
        title: 'Welcome to WebDAV Notes',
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
        name: 'Quick notes',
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
    name: String(raw.name || 'Untitled project').slice(0, 60),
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
        name: 'Quick notes',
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
    '# WebDAV Notes export',
    '',
    `> Exported: ${new Date().toLocaleString('en-GB', { hour12: false })}`,
    '',
  ];

  for (const group of activeGroups) {
    const groupItems = activeItems.filter((it) => it.groupId === group.id);
    lines.push(`## ${group.name} (${groupItems.length})`, '');
    if (groupItems.length === 0) {
      lines.push('_No pages_', '');
      continue;
    }
    for (const item of groupItems) {
      const iconPrefix = item.icon ? `${item.icon} ` : '';
      const todoPrefix = item.isTodo ? (item.done ? '[x] ' : '[ ] ') : '';
      const pinMark = item.pinned ? ' ★' : '';
      lines.push(`### ${iconPrefix}${todoPrefix}${item.title || 'Untitled page'}${pinMark}`, '');
      if (item.tags?.length) {
        lines.push(`Tags: ${item.tags.map((t) => `#${t}`).join(' ')}`, '');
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
            `<div class="md-mermaid-wrap" data-mermaid-state="pending"><div class="md-mermaid-header"><span class="md-mermaid-badge">MERMAID</span><div class="md-mermaid-actions"><div class="md-mermaid-zoom-group" role="group" aria-label="Diagram zoom"><button type="button" class="md-mermaid-btn md-mermaid-icon-btn" data-mermaid-zoom-out title="Zoom out">−</button><button type="button" class="md-mermaid-btn md-mermaid-zoom-val" data-mermaid-zoom-reset title="Click to reset zoom and position">100%</button><button type="button" class="md-mermaid-btn md-mermaid-icon-btn" data-mermaid-zoom-in title="Zoom in">＋</button></div><button type="button" class="md-mermaid-btn" data-mermaid-fullscreen title="Full screen, with drag and scroll zoom">Full screen</button><button type="button" class="md-mermaid-btn" data-mermaid-toggle>View source</button></div></div><div class="md-mermaid-stage" aria-live="polite"><div class="md-mermaid-status">Loading the Mermaid diagram…</div></div><pre class="md-mermaid-source"><code>${escapeHtml(rawCode)}</code></pre></div>`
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
          ? `<button type="button" class="md-check-btn" data-task-line="${i}" aria-pressed="${checked}" aria-label="${checked ? 'Mark as not done' : 'Mark as done'}">${checked ? '✓' : ''}</button>`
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
    return '<p class="md-empty">Nothing here yet. Click Edit in the top bar to start writing…</p>';
  }
  return renderMarkdownBlocks(text.split('\n'), options, {
    headingIdx: { value: 0 },
    assignHeadingIds: true,
    depth: 0,
  });
}
