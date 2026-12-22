import { MIN_PASSPHRASE_LENGTH, decryptSecret, encryptSecret } from './crypto-vault.mjs?v=20261210a';
import {
  DATA_FILENAME,
  DEFAULT_FOLDER,
  INDEX_FILENAME,
  JIANGUOYUN_BASE_URL,
  NOTES_DIR,
  WebDAVClient,
  activeNoteFilePath,
  isJianguoyunUrl,
  normalizeBaseUrl,
  normalizeFolder,
  noteFilePath,
  resolveNoteFilePaths,
} from './dav-client.mjs?v=20261210a';
import {
  loadDatasetFromStore,
  saveDatasetToStore,
  saveSingleBodyToStore,
} from './idb-store.mjs?v=20261210a';
import {
  DEFAULT_GROUP_ID,
  DEFAULT_PAGE_ICON,
  EMPTY_CONTENT_HASH,
  GROUP_COLORS,
  PAGE_ICONS,
  SPLIT_LAYOUT_TAG,
  STARTER_SEED_TS,
  buildSplitIndex,
  compareGroupItems,
  computeContentHash,
  createEmptyDataset,
  createStarterDataset,
  escapeHtml,
  exportDatasetToMarkdown,
  extractChecklistTasks,
  extractOutline,
  generateId,
  getItemTaskStats,
  hydrateDatasetFromIndex,
  materializeStarterRecords,
  mergeDatasets,
  mergeSplitDatasets,
  normalizeDataset,
  pruneOldTombstones,
  refreshItemContentFields,
  renderInlineRaw,
  renderSafeMarkdown,
  toggleChecklistLine,
} from './sync-store.mjs?v=20261210a';
import {
  allocateUniqueZipPath,
  createZipBlob,
  decodeUtf8Bytes,
  parseZipArrayBuffer,
  sanitizePathSegment,
} from './zip-util.mjs?v=20261210a';

const STORAGE_KEYS = {
  DATA: 'webdav_notes_dataset_v1',
  CONFIG: 'webdav_notes_config_v1',
  SESSION_SECRET: 'webdav_notes_session_secret_v1',
  SYNC_META: 'webdav_notes_sync_meta_v1',
  TRUSTED_HOSTS: 'webdav_notes_trusted_hosts_v1',
  UI_PREFS: 'webdav_notes_ui_v2',
  SITE_THEME: 'site-theme',
};

const SYNC_DEBOUNCE_MS = 1800;
const MAX_CONFLICT_RETRIES = 3;

const PLAN_TEMPLATE = [
  '## 目标与背景',
  '> 简述本阶段核心目标与预期产出。',
  '',
  '## 执行清单',
  '- [ ] 第一步：梳理核心问题与资料',
  '- [ ] 第二步：完成最小可验证原型',
  '- [ ] 第三步：复盘总结并沉淀笔记',
  '',
  '## 参考资料与记录',
  '- ',
].join('\n');

const SLASH_COMMANDS = [
  { id: 'h1', icon: 'H1', label: '一级标题', desc: '# 章节标题', insert: '# ' },
  { id: 'h2', icon: 'H2', label: '二级标题', desc: '## 小节标题', insert: '## ' },
  { id: 'h3', icon: 'H3', label: '三级标题', desc: '### 子标题', insert: '### ' },
  { id: 'todo', icon: '☑', label: '待办清单', desc: '- [ ] 可勾选任务项', insert: '- [ ] ' },
  { id: 'bullet', icon: '•', label: '无序列表', desc: '- 列表条目', insert: '- ' },
  { id: 'quote', icon: '❝', label: '引用 / 提示块', desc: '> 重点说明或摘录', insert: '> ' },
  { id: 'math', icon: '∑', label: 'LaTeX 公式块', desc: '$$ 独立数学公式', insert: '$$\n\n$$', cursorOffset: 3 },
  { id: 'code', icon: '{}', label: '代码块', desc: '``` 代码片段', insert: '```\n\n```', cursorOffset: 4 },
  {
    id: 'mermaid',
    icon: '◇',
    label: 'Mermaid 图表',
    desc: '```mermaid 时序图 / 流程图',
    insert: '```mermaid\nsequenceDiagram\n    A->>B: 示例消息\n```',
    cursorOffset: 27,
  },
  { id: 'hr', icon: '—', label: '分割线', desc: '--- 视觉分隔', insert: '---\n' },
  { id: 'plan', icon: '🧭', label: '插入计划模板', desc: '目标 + 执行清单 + 记录', insert: PLAN_TEMPLATE },
];

const PROXY_SNIPPETS = {
  cf: `const TARGET_ORIGIN = 'https://dav.jianguoyun.com';
const ALLOWED_METHODS = 'GET,HEAD,PUT,POST,DELETE,OPTIONS,PROPFIND,PROPPATCH,MKCOL,COPY,MOVE';

function isAllowedOrigin(origin) {
  return (
    origin === 'https://tensofermi.github.io' ||
    /^http:\\/\\/(localhost|127\\.0\\.0\\.1)(:\\d+)?$/i.test(origin)
  );
}

export default {
  async fetch(request) {
    const origin = request.headers.get('Origin') || '';
    const cors = {
      'Access-Control-Allow-Methods': ALLOWED_METHODS,
      'Access-Control-Allow-Headers': 'Authorization,Content-Type,Depth,Destination,If-Match,If-None-Match,Overwrite',
      'Access-Control-Expose-Headers': 'ETag,Last-Modified',
      'Access-Control-Max-Age': '86400',
      'Vary': 'Origin',
    };
    if (isAllowedOrigin(origin)) cors['Access-Control-Allow-Origin'] = origin;
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

    const inUrl = new URL(request.url);
    if (!inUrl.pathname.startsWith('/dav')) return new Response('Only /dav/* paths are proxied.', { status: 404, headers: cors });
    const targetUrl = new URL(inUrl.pathname + inUrl.search, TARGET_ORIGIN);
    const headers = new Headers(request.headers);
    headers.delete('Origin');
    headers.delete('Referer');

    const upstream = await fetch(targetUrl, {
      method: request.method,
      headers,
      body: ['GET', 'HEAD'].includes(request.method) ? undefined : request.body,
    });
    const outHeaders = new Headers(upstream.headers);
    Object.entries(cors).forEach(([k, v]) => outHeaders.set(k, v));
    if (upstream.status === 401) outHeaders.delete('WWW-Authenticate');
    return new Response(upstream.body, { status: upstream.status, headers: outHeaders });
  },
};`,
  nginx: `# 请将下方 https://your-site.github.io 替换为你实际的笔记页面来源（勿直接反射任意 $http_origin）
location /dav/ {
  if ($request_method = OPTIONS) {
    add_header Access-Control-Allow-Origin "https://your-site.github.io" always;
    add_header Access-Control-Allow-Methods "GET,HEAD,PUT,DELETE,OPTIONS,PROPFIND,MKCOL" always;
    add_header Access-Control-Allow-Headers "Authorization,Content-Type,Depth,If-Match,If-None-Match" always;
    add_header Access-Control-Max-Age 86400 always;
    return 204;
  }
  proxy_pass https://dav.jianguoyun.com/dav/;
  proxy_set_header Host dav.jianguoyun.com;
  proxy_ssl_server_name on;
  proxy_hide_header WWW-Authenticate;
  add_header Access-Control-Allow-Origin "https://your-site.github.io" always;
  add_header Access-Control-Expose-Headers "ETag,Last-Modified" always;
  access_log off;
}`,
  local: `# 仓库根目录运行零依赖本地代理（Node >= 18）
node featured/webdav-notes/proxy/local-proxy.mjs

# 代理地址填：http://127.0.0.1:8787/dav/`,
};

// ---------- State ----------
const uiPrefs = loadUiPrefs();

const state = {
  dataset: createEmptyDataset(),
  storageBackend: 'idb',
  config: loadConfig(),
  syncMeta: loadSyncMeta(),
  // Navigation route:
  // { type: 'home' } | { type: 'tasks' } | { type: 'starred' } | { type: 'project', groupId } | { type: 'page', itemId }
  route: { type: 'home' },
  docMode: uiPrefs.docMode || 'read', // 'read' | 'split' | 'edit'
  showOutline: uiPrefs.showOutline !== false,
  collapsedProjects: new Set(uiPrefs.collapsedProjects || []),
  taskFilter: 'open', // 'open' | 'all' | 'done'
  projectTagFilter: '',
  syncStatus: 'local', // 'local' | 'connected' | 'syncing' | 'pending' | 'locked' | 'error'
  syncMessage: '',
  dirty: false,
  localRevision: 0,
  resyncRequested: false,
  syncTimer: null,
  syncInFlight: null,
  bodyLoadPromises: new Map(),
  bodyLoadErrors: new Map(),
  bodyLoadBackoff: new Map(), // `${id}:${hash}:${bodyFile}` -> { failedAt, reason }
  bodyMismatchRecovery: new Map(), // id -> { filePath, text, actualHash, expectedHash, capturedAt }
  lastBodyMissRefreshAt: 0,
  hashMismatchNotified: new Set(),
  warmupActiveCount: 0,
  exportInFlight: false,
  exportMdSelection: new Set(),
  exportMdFilterGroup: 'all',
  exportMdSearch: '',
  exportMdCollapsedGroups: new Set(),
  importDraft: null,
  importInFlight: false,
  pendingPrefill: null, // { proxyUrl, baseUrl, hosts: [] }
  editingProjectId: null,
  selectedProjectColor: GROUP_COLORS[0],
  activePreset: 'jianguoyun',
  activeSnippet: 'cf',
  switcherIndex: 0,
  switcherMatches: [],
  slashOpen: false,
  slashIndex: 0,
  slashAnchorPos: 0,
  slashTextarea: null,
  pendingConfirmAction: null,
};

applyQueryPrefill();

// ---------- DOM References ----------
const els = {
  workspace: document.getElementById('workspace'),
  sidebarBackdrop: document.getElementById('sidebar-backdrop'),
  sidebarToggleBtn: document.getElementById('sidebar-toggle-btn'),
  quickSearchBtn: document.getElementById('quick-search-btn'),
  kbdShortcutHint: document.getElementById('kbd-shortcut-hint'),
  workspaceViews: document.getElementById('workspace-views'),
  newProjectBtn: document.getElementById('new-project-btn'),
  projectTree: document.getElementById('project-tree'),
  connectionBtn: document.getElementById('connection-btn'),
  connectionText: document.getElementById('connection-text'),
  exportMdBtn: document.getElementById('export-md-btn'),
  exportJsonBtn: document.getElementById('export-json-btn'),
  importJsonBtn: document.getElementById('import-json-btn'),
  importFileInput: document.getElementById('import-file-input'),

  breadcrumbs: document.getElementById('breadcrumbs'),
  modeSwitch: document.getElementById('mode-switch'),
  modeBtns: Array.from(document.querySelectorAll('[data-mode]')),
  docPinBtn: document.getElementById('doc-pin-btn'),
  docDeleteBtn: document.getElementById('doc-delete-btn'),
  outlineToggleBtn: document.getElementById('outline-toggle-btn'),
  syncNowBtn: document.getElementById('sync-now-btn'),
  themeToggleBtn: document.getElementById('theme-toggle-btn'),
  moreMenuBtn: document.getElementById('more-menu-btn'),
  moreMenuPopover: document.getElementById('more-menu-popover'),
  morePinBtn: document.getElementById('more-pin-btn'),
  moreExportPageBtn: document.getElementById('more-export-page-btn'),
  moreThemeBtn: document.getElementById('more-theme-btn'),
  moreDeleteBtn: document.getElementById('more-delete-btn'),

  canvasScroll: document.getElementById('canvas-scroll'),
  outlinePane: document.getElementById('outline-pane'),
  outlineList: document.getElementById('outline-list'),

  slashMenu: document.getElementById('slash-menu'),

  switcherModal: document.getElementById('switcher-modal'),
  switcherInput: document.getElementById('switcher-input'),
  switcherResults: document.getElementById('switcher-results'),

  configModal: document.getElementById('config-modal'),
  closeConfigBtn: document.getElementById('close-config-btn'),
  cancelConfigBtn: document.getElementById('cancel-config-btn'),
  configForm: document.getElementById('config-form'),
  presetTabs: Array.from(document.querySelectorAll('[data-preset]')),
  webdavFields: document.getElementById('webdav-fields'),
  localModeInfo: document.getElementById('local-mode-info'),
  cfgBaseUrl: document.getElementById('cfg-base-url'),
  cfgFolder: document.getElementById('cfg-folder'),
  cfgUsername: document.getElementById('cfg-username'),
  cfgPassword: document.getElementById('cfg-password'),
  togglePwBtn: document.getElementById('toggle-pw-btn'),
  cfgProxyUrl: document.getElementById('cfg-proxy-url'),
  prefillWarning: document.getElementById('prefill-warning'),
  prefillWarningText: document.getElementById('prefill-warning-text'),
  cfgTrustPrefill: document.getElementById('cfg-trust-prefill'),
  storageModeRadios: Array.from(document.querySelectorAll('input[name="storage-mode"]')),
  vaultPassphraseField: document.getElementById('vault-passphrase-field'),
  cfgVaultPassphrase: document.getElementById('cfg-vault-passphrase'),
  proxyGuide: document.getElementById('proxy-guide'),
  codeTabs: Array.from(document.querySelectorAll('[data-snippet]')),
  proxyCodeBox: document.getElementById('proxy-code-box'),
  copyProxyCodeBtn: document.getElementById('copy-proxy-code-btn'),
  configFeedback: document.getElementById('config-feedback'),
  disconnectBtn: document.getElementById('disconnect-btn'),
  connectSubmitBtn: document.getElementById('connect-submit-btn'),

  unlockModal: document.getElementById('unlock-modal'),
  closeUnlockBtn: document.getElementById('close-unlock-btn'),
  unlockForm: document.getElementById('unlock-form'),
  unlockPassphraseInput: document.getElementById('unlock-passphrase-input'),
  unlockError: document.getElementById('unlock-error'),
  unlockReconfigBtn: document.getElementById('unlock-reconfig-btn'),
  unlockSubmitBtn: document.getElementById('unlock-submit-btn'),

  projectModal: document.getElementById('project-modal'),
  projectModalTitle: document.getElementById('project-modal-title'),
  closeProjectBtn: document.getElementById('close-project-btn'),
  cancelProjectBtn: document.getElementById('cancel-project-btn'),
  projectForm: document.getElementById('project-form'),
  projectNameInput: document.getElementById('project-name-input'),
  projectColorPalette: document.getElementById('project-color-palette'),

  confirmModal: document.getElementById('confirm-modal'),
  confirmModalTitle: document.getElementById('confirm-modal-title'),
  confirmModalTarget: document.getElementById('confirm-modal-target'),
  confirmModalDesc: document.getElementById('confirm-modal-desc'),
  confirmModalNotice: document.getElementById('confirm-modal-notice'),
  closeConfirmBtn: document.getElementById('close-confirm-btn'),
  confirmCancelBtn: document.getElementById('confirm-cancel-btn'),
  confirmOkBtn: document.getElementById('confirm-ok-btn'),

  exportMdModal: document.getElementById('export-md-modal'),
  closeExportMdBtn: document.getElementById('close-export-md-btn'),
  exportMdCount: document.getElementById('export-md-count'),
  exportMdSearch: document.getElementById('export-md-search'),
  exportMdProjectPills: document.getElementById('export-md-project-pills'),
  exportMdSelectCurrent: document.getElementById('export-md-select-current'),
  exportMdSelectVisible: document.getElementById('export-md-select-visible'),
  exportMdSelectNone: document.getElementById('export-md-select-none'),
  exportMdTree: document.getElementById('export-md-tree'),
  exportMdModeSection: document.getElementById('export-md-mode-section'),
  exportMdSingleHint: document.getElementById('export-md-single-hint'),
  exportMdModeCards: document.getElementById('export-md-mode-cards'),
  exportMdNotice: document.getElementById('export-md-notice'),
  exportMdCancelBtn: document.getElementById('export-md-cancel-btn'),
  exportMdSubmitBtn: document.getElementById('export-md-submit-btn'),

  backupModal: document.getElementById('backup-modal'),
  closeBackupBtn: document.getElementById('close-backup-btn'),
  backupStatProjects: document.getElementById('backup-stat-projects'),
  backupStatNotes: document.getElementById('backup-stat-notes'),
  backupStatCached: document.getElementById('backup-stat-cached'),
  backupCacheNotice: document.getElementById('backup-cache-notice'),
  backupError: document.getElementById('backup-error'),
  backupCancelBtn: document.getElementById('backup-cancel-btn'),
  backupSubmitBtn: document.getElementById('backup-submit-btn'),

  importModal: document.getElementById('import-modal'),
  closeImportBtn: document.getElementById('close-import-btn'),
  importDropzone: document.getElementById('import-dropzone'),
  importPreviewCard: document.getElementById('import-preview-card'),
  importKindBadge: document.getElementById('import-kind-badge'),
  importSummaryText: document.getElementById('import-summary-text'),
  importPreviewList: document.getElementById('import-preview-list'),
  importClearBtn: document.getElementById('import-clear-btn'),
  importTargetSection: document.getElementById('import-target-section'),
  importStrategyField: document.getElementById('import-strategy-field'),
  importStrategyCards: document.getElementById('import-strategy-cards'),
  importDestBox: document.getElementById('import-dest-box'),
  importExistingWrap: document.getElementById('import-existing-wrap'),
  importNewWrap: document.getElementById('import-new-wrap'),
  importProjectSelect: document.getElementById('import-project-select'),
  importNewProjectInput: document.getElementById('import-new-project-input'),
  importError: document.getElementById('import-error'),
  importCancelBtn: document.getElementById('import-cancel-btn'),
  importSubmitBtn: document.getElementById('import-submit-btn'),

  toastContainer: document.getElementById('toast-container'),
};

// ---------- Persistence (IndexedDB with automatic legacy localStorage migration) ----------
let localSaveQueue = Promise.resolve();

function saveLocalDataset(dataset, { dirtyBodyIds = null, deletedBodyIds = [] } = {}) {
  const snapshot = {
    version: dataset.version,
    groups: dataset.groups.map((g) => ({ ...g })),
    items: dataset.items.map((it) => ({ ...it })),
  };
  localSaveQueue = localSaveQueue
    .then(() =>
      saveDatasetToStore(snapshot, {
        buildSplitIndex,
        legacyStorageKey: STORAGE_KEYS.DATA,
        dirtyBodyIds,
        deletedBodyIds,
      })
    )
    .catch((err) => {
      console.warn('Local dataset persist failed:', err);
    });
  return localSaveQueue;
}

function loadTrustedHosts() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.TRUSTED_HOSTS);
    const list = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(list) ? list.map(String) : []);
  } catch {
    return new Set();
  }
}

function addTrustedHost(urlStr) {
  const host = extractSafeHost(urlStr);
  if (!host) return;
  const set = loadTrustedHosts();
  set.add(host);
  try {
    localStorage.setItem(STORAGE_KEYS.TRUSTED_HOSTS, JSON.stringify(Array.from(set)));
  } catch {}
}

function extractSafeHost(urlStr) {
  try {
    const u = new URL(String(urlStr || '').trim());
    const isHttps = u.protocol === 'https:';
    const isLocalHttp = u.protocol === 'http:' && (u.hostname === '127.0.0.1' || u.hostname === 'localhost');
    if (!isHttps && !isLocalHttp) return null;
    return u.host.toLowerCase();
  } catch {
    return null;
  }
}

function loadConfig() {
  const defaults = {
    mode: 'local',
    baseUrl: JIANGUOYUN_BASE_URL,
    folder: DEFAULT_FOLDER,
    username: '',
    password: '',
    encryptedVault: null,
    proxyUrl: '',
    storageMode: 'session', // 'session' (default) | 'encrypted' | 'plain'
  };
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.CONFIG);
    const saved = raw ? JSON.parse(raw) : {};
    // Backward compatibility with v1/v2 `remember: true` plaintext configs
    let storageMode = saved.storageMode;
    if (!storageMode) {
      if (saved.encryptedVault) storageMode = 'encrypted';
      else if (saved.remember === true && saved.password) storageMode = 'plain';
      else storageMode = 'session';
    }
    let password = storageMode === 'plain' ? saved.password || '' : '';
    if (!password && storageMode === 'session') {
      password = sessionStorage.getItem(STORAGE_KEYS.SESSION_SECRET) || '';
    }
    return {
      ...defaults,
      ...saved,
      storageMode,
      encryptedVault: saved.encryptedVault || null,
      password,
    };
  } catch {
    return defaults;
  }
}

function saveConfig(cfg) {
  state.config = { ...cfg };
  const storageMode = cfg.storageMode || 'session';
  const persist = {
    mode: cfg.mode,
    baseUrl: cfg.baseUrl,
    folder: cfg.folder,
    username: cfg.username,
    proxyUrl: cfg.proxyUrl,
    storageMode,
    encryptedVault: storageMode === 'encrypted' ? cfg.encryptedVault || null : null,
    password: storageMode === 'plain' ? cfg.password : '',
  };
  try {
    localStorage.setItem(STORAGE_KEYS.CONFIG, JSON.stringify(persist));
    // Only persist to sessionStorage in explicit `session` mode; `encrypted` keeps secret strictly in JS memory.
    if (cfg.mode === 'webdav' && cfg.password && storageMode === 'session') {
      sessionStorage.setItem(STORAGE_KEYS.SESSION_SECRET, cfg.password);
    } else {
      sessionStorage.removeItem(STORAGE_KEYS.SESSION_SECRET);
    }
  } catch {}
}

function loadSyncMeta() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.SYNC_META);
    return raw ? JSON.parse(raw) : { etag: null, lastModified: null, lastSyncedAt: 0 };
  } catch {
    return { etag: null, lastModified: null, lastSyncedAt: 0 };
  }
}

function saveSyncMeta(meta) {
  state.syncMeta = { ...meta };
  try {
    localStorage.setItem(STORAGE_KEYS.SYNC_META, JSON.stringify(state.syncMeta));
  } catch {}
}

function loadUiPrefs() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.UI_PREFS);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function saveUiPrefs() {
  try {
    localStorage.setItem(
      STORAGE_KEYS.UI_PREFS,
      JSON.stringify({
        docMode: state.docMode,
        showOutline: state.showOutline,
        collapsedProjects: Array.from(state.collapsedProjects),
      })
    );
  } catch {}
}

/**
 * Safely parse ?proxy= / ?base= query params WITHOUT silently writing untrusted URLs
 * into active config. Requires explicit user domain confirmation before sending credentials.
 */
function applyQueryPrefill() {
  try {
    const params = new URLSearchParams(window.location.search);
    const rawProxy = (params.get('proxy') || '').trim();
    const rawBase = (params.get('base') || '').trim();
    if (!rawProxy && !rawBase) return;

    const proxyHost = rawProxy ? extractSafeHost(rawProxy) : null;
    const baseHost = rawBase ? extractSafeHost(rawBase) : null;
    if (!proxyHost && !baseHost) return;

    const trusted = loadTrustedHosts();
    const currentProxyHost = extractSafeHost(state.config.proxyUrl);
    const currentBaseHost = extractSafeHost(state.config.baseUrl);
    if (currentProxyHost) trusted.add(currentProxyHost);
    if (currentBaseHost) trusted.add(currentBaseHost);

    const untrustedHosts = [];
    if (proxyHost && !trusted.has(proxyHost)) untrustedHosts.push(proxyHost);
    if (baseHost && !isJianguoyunUrl(rawBase) && !trusted.has(baseHost)) untrustedHosts.push(baseHost);

    state.pendingPrefill = {
      proxyUrl: proxyHost ? rawProxy : '',
      baseUrl: baseHost ? rawBase : '',
      proxyHost,
      baseHost,
      untrustedHosts,
    };
  } catch {}
}

function needsUnlock() {
  return (
    state.config.mode === 'webdav' &&
    state.config.storageMode === 'encrypted' &&
    Boolean(state.config.encryptedVault) &&
    !state.config.password
  );
}

function isWebDAVReady() {
  return (
    state.config.mode === 'webdav' &&
    Boolean(state.config.baseUrl) &&
    Boolean(state.config.username) &&
    Boolean(state.config.password)
  );
}

// ---------- Data Helpers ----------
function nextMonotonicTs(...prevTimestamps) {
  let maxPrev = 0;
  for (const ts of prevTimestamps) {
    const n = Number(ts);
    if (Number.isFinite(n) && n > maxPrev) maxPrev = n;
  }
  return Math.max(Date.now(), maxPrev + 1);
}

function getActiveGroups() {
  return state.dataset.groups
    .filter((g) => !g.deleted)
    .sort((a, b) => a.order - b.order || a.createdAt - b.createdAt || a.id.localeCompare(b.id));
}

function getActiveItems() {
  return state.dataset.items.filter((it) => !it.deleted);
}

function getGroupById(id) {
  return state.dataset.groups.find((g) => g.id === id && !g.deleted) || null;
}

function getItemById(id) {
  return state.dataset.items.find((it) => it.id === id && !it.deleted) || null;
}

function getItemsInGroup(groupId) {
  return getActiveItems()
    .filter((it) => it.groupId === groupId)
    .sort(compareGroupItems);
}

function getNextTopOrderForGroup(groupId) {
  const existing = getItemsInGroup(groupId);
  const finiteOrders = existing.map((it) => it.order).filter((v) => Number.isFinite(v));
  if (finiteOrders.length === 0) return null;
  return Math.min(...finiteOrders) - 1;
}

function getPageIcon(item) {
  if (item.icon) return item.icon;
  if (item.isTodo) return item.done ? '✅' : '☑️';
  return DEFAULT_PAGE_ICON;
}

function countAllOpenTasks() {
  let open = 0;
  for (const item of getActiveItems()) {
    const st = getItemTaskStats(item);
    open += st.total - st.done;
  }
  return open;
}

function formatRelativeTime(ts) {
  if (!ts) return '';
  if (ts <= STARTER_SEED_TS) return '默认模板';
  const diff = Date.now() - ts;
  if (diff < 60_000) return '刚刚';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  const d = new Date(ts);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function plainSnippet(markdown) {
  return String(markdown || '')
    .replace(/```[\s\S]*?```/g, '')
    .replace(/^#{1,4}\s+/gm, '')
    .replace(/^>\s?/gm, '')
    .replace(/^[-*+]\s+\[[ xX]\]\s+/gm, '· ')
    .replace(/[*_`~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function showToast(message, { actionLabel = null, onAction = null, duration = 3500 } = {}) {
  const el = document.createElement('div');
  el.className = 'toast';
  const span = document.createElement('span');
  span.textContent = message;
  el.appendChild(span);

  if (actionLabel && typeof onAction === 'function') {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'toast-action';
    btn.textContent = actionLabel;
    btn.addEventListener('click', () => {
      onAction();
      el.remove();
    });
    el.appendChild(btn);
  }
  els.toastContainer.appendChild(el);
  setTimeout(() => el.remove(), duration);
}

// ---------- Sync Engine (v3 Split-File: index.json + notes/<id>.md + IndexedDB) ----------
const UPLOAD_CONCURRENCY = 3;
const WARMUP_CONCURRENCY = 2;

async function runWithConcurrency(items, limit, worker) {
  const list = Array.from(items || []);
  if (list.length === 0) return [];
  const results = new Array(list.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, list.length) }, async () => {
    while (cursor < list.length) {
      const idx = cursor;
      cursor += 1;
      results[idx] = await worker(list[idx], idx);
    }
  });
  await Promise.all(workers);
  return results;
}

function markLocalChanged({ dirtyBodyIds = [] } = {}) {
  state.localRevision += 1;
  saveLocalDataset(state.dataset, { dirtyBodyIds });
  state.dirty = true;
  if (isWebDAVReady()) {
    state.syncStatus = state.syncInFlight ? 'syncing' : 'pending';
    renderSyncStatus();
    clearTimeout(state.syncTimer);
    state.syncTimer = setTimeout(() => {
      syncWithCloud({ silent: true });
    }, SYNC_DEBOUNCE_MS);
  }
}

const DEFERRED_CLEANUP_MIN_TICKS = 2;
const DEFERRED_CLEANUP_MIN_AGE_MS = 10 * 60 * 1000;
const DEFERRED_CLEANUP_BATCH_LIMIT = 10;
const BODY_MISS_REFRESH_COOLDOWN_MS = 60 * 1000;
const BODY_LOAD_BACKOFF_MS = 5 * 60 * 1000;

function bodyFailureKey(item) {
  return `${item?.id || ''}:${item?.contentHash || ''}:${item?.bodyFile || ''}`;
}

function isBodyLoadBackedOff(item, nowTs = Date.now()) {
  const entry = state.bodyLoadBackoff.get(bodyFailureKey(item));
  if (!entry) return false;
  if (nowTs - entry.failedAt >= BODY_LOAD_BACKOFF_MS) {
    state.bodyLoadBackoff.delete(bodyFailureKey(item));
    return false;
  }
  return true;
}

/**
 * Throttled, HEAD-gated index refresh when a body fetch encounters 404 or hash mismatch:
 * - Prevents N missing/corrupted notes from triggering N full syncs during warmup (protecting Jianguoyun quota).
 * - First probes `HEAD index.json`: if ETag / Last-Modified is unchanged, skips full sync completely.
 */
async function maybeRefreshIndexOnBodyMiss(client, { interactive = false } = {}) {
  if (state.syncInFlight) {
    try {
      await state.syncInFlight;
    } catch {}
    return true;
  }
  const nowTs = Date.now();
  if (!interactive && nowTs - state.lastBodyMissRefreshAt < BODY_MISS_REFRESH_COOLDOWN_MS) {
    return false;
  }

  state.lastBodyMissRefreshAt = nowTs;
  try {
    if (state.syncMeta.layout === SPLIT_LAYOUT_TAG && (state.syncMeta.etag || state.syncMeta.lastModified)) {
      const meta = await client.headFile(INDEX_FILENAME);
      const sameEtag = Boolean(meta.etag && state.syncMeta.etag && meta.etag === state.syncMeta.etag);
      const sameMod = Boolean(
        !meta.etag &&
          meta.lastModified &&
          state.syncMeta.lastModified &&
          meta.lastModified === state.syncMeta.lastModified
      );
      if (meta.exists && (sameEtag || sameMod)) {
        return false;
      }
    }
  } catch {
    return false;
  }

  try {
    await syncWithCloud({ silent: true, forcePull: true });
    return true;
  } catch {
    return false;
  }
}

function normalizePendingCleanupList(rawList) {
  if (!Array.isArray(rawList)) return [];
  const dedup = new Map();
  for (const entry of rawList) {
    const p = typeof entry === 'string' ? entry.trim() : String(entry?.path || '').trim();
    if (!p || !p.startsWith(`${NOTES_DIR}/`) || !p.endsWith('.md')) continue;
    const ticks = Number.isFinite(Number(entry?.ticks)) ? Math.max(0, Math.floor(Number(entry.ticks))) : 0;
    const queuedAt = Number.isFinite(Number(entry?.queuedAt)) ? Number(entry.queuedAt) : Date.now();
    const prev = dedup.get(p);
    if (!prev || ticks > prev.ticks) {
      dedup.set(p, { path: p, queuedAt, ticks });
    }
  }
  return Array.from(dedup.values());
}

/**
 * Deferred garbage collection for superseded immutable body files:
 * - Immediate deletion ONLY for `immediateOrphans` (files uploaded during a lost 412 retry
 *   that were NEVER referenced by any committed `index.json`).
 * - Superseded old versions (`newlyObsolete`) stay alive for BOTH at least `DEFERRED_CLEANUP_MIN_TICKS`
 *   subsequent unreferenced syncs AND `DEFERRED_CLEANUP_MIN_AGE_MS` (10 min), so rapid typing autosyncs
 *   never prematurely delete files still referenced by concurrent peers.
 * - Liveness is checked strictly against `activeNoteFilePath(it)` (NEVER legacy fallbacks),
 *   so legacy `notes/<id>.md` files are properly reclaimed once superseded.
 */
async function processDeferredCleanup(client, dataset, { newlyObsolete = [], immediateOrphans = [] } = {}) {
  if (!dataset) return;
  const activeReferenced = new Set();
  for (const it of dataset.items || []) {
    if (it.deleted) continue;
    const activePath = activeNoteFilePath(it);
    if (activePath) activeReferenced.add(activePath);
  }

  const immediateTargets = Array.from(new Set(immediateOrphans || [])).filter(
    (p) => p && !activeReferenced.has(p)
  );
  if (immediateTargets.length > 0) {
    await runWithConcurrency(immediateTargets, UPLOAD_CONCURRENCY, async (orphanPath) => {
      try {
        await client.deleteFile(orphanPath);
      } catch {}
    });
  }

  const queue = normalizePendingCleanupList(state.syncMeta.pendingCleanup);
  const byPath = new Map();
  const readyToDelete = [];
  const nowTs = Date.now();

  for (const entry of queue) {
    if (activeReferenced.has(entry.path)) continue;
    const nextEntry = { ...entry, ticks: entry.ticks + 1 };
    const ageMs = nowTs - nextEntry.queuedAt;
    if (
      nextEntry.ticks >= DEFERRED_CLEANUP_MIN_TICKS &&
      ageMs >= DEFERRED_CLEANUP_MIN_AGE_MS &&
      readyToDelete.length < DEFERRED_CLEANUP_BATCH_LIMIT
    ) {
      readyToDelete.push(nextEntry);
    } else {
      byPath.set(nextEntry.path, nextEntry);
    }
  }

  for (const rawPath of newlyObsolete || []) {
    const p = String(rawPath || '').trim();
    if (!p || activeReferenced.has(p)) continue;
    if (!byPath.has(p) && !readyToDelete.some((e) => e.path === p)) {
      byPath.set(p, { path: p, queuedAt: nowTs, ticks: 0 });
    }
  }

  if (readyToDelete.length > 0) {
    await runWithConcurrency(readyToDelete, UPLOAD_CONCURRENCY, async (entry) => {
      try {
        await client.deleteFile(entry.path);
      } catch (err) {
        // 404 means already deleted; keep in queue on transient network/5xx errors
        if (err && err.status !== 404) {
          byPath.set(entry.path, { ...entry, ticks: DEFERRED_CLEANUP_MIN_TICKS - 1 });
        }
      }
    });
  }

  const nextQueue = Array.from(byPath.values());
  const prevSerialized = JSON.stringify(queue);
  const nextSerialized = JSON.stringify(nextQueue);
  if (prevSerialized !== nextSerialized) {
    saveSyncMeta({ ...state.syncMeta, pendingCleanup: nextQueue });
  }
}

/**
 * Safe escape hatch for legacy notes whose cloud body hash disagrees with index.json:
 * creates a brand-new "(冲突副本)" note with the actual cloud body without overwriting the original record.
 */
function openMismatchAsConflictCopy(itemId) {
  const original = getItemById(itemId);
  const recovery = state.bodyMismatchRecovery.get(itemId);
  if (!original || !recovery || typeof recovery.text !== 'string') {
    showToast('当前没有可恢复的冲突正文缓存，请先点击「重新加载正文」', { duration: 4000 });
    return;
  }
  const now = Date.now();
  const baseTitle = (original.title || '无标题页面').replace(/（冲突副本）$/, '');
  const copyTitle = `${baseTitle}（冲突副本）`.slice(0, 200);
  const copyItem = refreshItemContentFields(
    {
      id: generateId('note'),
      groupId: original.groupId,
      icon: original.icon || '',
      tags: Array.isArray(original.tags) ? [...original.tags] : [],
      title: copyTitle,
      isTodo: false,
      done: false,
      pinned: false,
      order: getNextTopOrderForGroup(original.groupId),
      createdAt: now,
      updatedAt: now,
      deleted: false,
    },
    recovery.text,
    now
  );
  state.dataset.items.unshift(copyItem);
  markLocalChanged({ dirtyBodyIds: [copyItem.id] });
  navigate({ type: 'page', itemId: copyItem.id });
  showToast(`已将云端正文另存为「${copyTitle}」，原记录未改动`, { duration: 4800 });
}

/**
 * Fetch a single note's Markdown body on demand from WebDAV, strictly hash-verified:
 * - Rejects stale/mismatched body files instead of marking them loaded (prevents writing old content back),
 *   while caching the mismatched text in memory so the user can inspect it safely as a conflict copy.
 * - On 404 or hash mismatch, probes `HEAD index.json` (throttled globally) and refreshes index once
 *   ONLY if the remote index actually changed.
 * - Records failed `(id, hash, bodyFile)` keys in a short backoff map so background warmup never loops.
 */
async function ensureItemBodyLoaded(itemId, { forceRefetch = false, silentError = false } = {}) {
  const item = getItemById(itemId);
  if (!item || item.deleted) return item;
  if (!forceRefetch && item.contentLoaded !== false) return item;
  if (!isWebDAVReady()) return item;

  if (silentError && !forceRefetch && isBodyLoadBackedOff(item)) {
    return item;
  }

  if (!forceRefetch && state.bodyLoadPromises.has(itemId)) {
    return state.bodyLoadPromises.get(itemId);
  }

  state.bodyLoadErrors.delete(itemId);
  const promise = (async () => {
    const client = new WebDAVClient(state.config);
    try {
      let matchedText = null;
      let matchedHash = '';
      let sawMismatch = false;
      let mismatchActual = '';
      let mismatchExpected = '';
      let mismatchSample = null;
      let currentTarget = item;

      for (let pass = 0; pass < 2; pass += 1) {
        currentTarget = getItemById(itemId);
        if (!currentTarget || currentTarget.deleted) return currentTarget;
        if (!forceRefetch && currentTarget.contentLoaded !== false) return currentTarget;

        const expectedHash = currentTarget.contentHash || '';
        if (
          (currentTarget.contentLength || 0) === 0 &&
          (!expectedHash || expectedHash === EMPTY_CONTENT_HASH)
        ) {
          currentTarget.content = '';
          currentTarget.contentLoaded = true;
          currentTarget.contentHash = EMPTY_CONTENT_HASH;
          await saveSingleBodyToStore(currentTarget).catch(() => {});
          matchedText = '';
          matchedHash = EMPTY_CONTENT_HASH;
          break;
        }

        const candidatePaths = resolveNoteFilePaths(currentTarget);
        sawMismatch = false;
        mismatchActual = '';
        mismatchExpected = expectedHash;
        mismatchSample = null;

        for (const filePath of candidatePaths) {
          const attempt = await client.readText(filePath);
          if (!attempt.exists) continue;
          const text = String(attempt.text ?? '');
          const actualHash = computeContentHash(text);
          if (!expectedHash || actualHash === expectedHash) {
            matchedText = text;
            matchedHash = actualHash;
            break;
          }
          sawMismatch = true;
          mismatchActual = actualHash;
          if (!mismatchSample) {
            mismatchSample = { filePath, text, actualHash, expectedHash, capturedAt: Date.now() };
          }
        }

        if (matchedText !== null) break;

        // First miss (404 or stale hash): HEAD-gated & throttled index refresh before retrying once
        if (pass === 0) {
          const prevHash = currentTarget.contentHash || '';
          const prevFile = currentTarget.bodyFile || '';
          const refreshedRemote = await maybeRefreshIndexOnBodyMiss(client, {
            interactive: !silentError || forceRefetch,
          });
          if (!refreshedRemote) break;
          const refreshed = getItemById(itemId);
          if (!refreshed || refreshed.deleted || refreshed.contentLoaded !== false) {
            return refreshed;
          }
          if (refreshed.contentHash !== prevHash || (refreshed.bodyFile || '') !== prevFile) {
            continue;
          }
        }
        break;
      }

      const latest = getItemById(itemId);
      if (!latest || latest.deleted) return latest;
      // Avoid overwriting if user loaded/edited while request was in flight
      if (!forceRefetch && latest.contentLoaded !== false && latest.contentHash !== matchedHash) {
        return latest;
      }

      if (matchedText === null) {
        state.bodyLoadBackoff.set(bodyFailureKey(latest), {
          failedAt: Date.now(),
          reason: sawMismatch ? 'hash_mismatch' : 'not_found',
        });
        if (sawMismatch) {
          if (mismatchSample) {
            state.bodyMismatchRecovery.set(latest.id, mismatchSample);
          }
          const warnKey = `${latest.id}:${mismatchExpected}:${mismatchActual}`;
          console.warn(
            `[webdav-notes] Rejected mismatched body for ${latest.id}: index=${mismatchExpected}, body=${mismatchActual}`
          );
          if (!state.hashMismatchNotified.has(warnKey)) {
            state.hashMismatchNotified.add(warnKey);
          }
          throw new Error(
            `《${latest.title || '未命名'}》云端正文版本与索引哈希不一致，已拒绝加载旧内容以防覆盖（可点击下方「以冲突副本打开云端正文」安全查看）`
          );
        }
        state.bodyMismatchRecovery.delete(latest.id);
        throw new Error('云端缺少该笔记正文文件（404）');
      }

      latest.content = matchedText;
      latest.contentLoaded = true;
      latest.contentLength = matchedText.length;
      latest.contentHash = matchedHash;
      state.bodyLoadBackoff.delete(bodyFailureKey(latest));
      state.bodyMismatchRecovery.delete(latest.id);
      await saveSingleBodyToStore(latest).catch(() => {});

      state.bodyLoadErrors.delete(itemId);
      const activeEl = document.activeElement;
      const isEditingThisPage =
        state.route.type === 'page' &&
        state.route.itemId === itemId &&
        Boolean(activeEl && (activeEl.id === 'doc-textarea' || activeEl.id === 'doc-title-input'));
      if (state.route.type === 'page' && state.route.itemId === itemId) {
        if (forceRefetch || !isEditingThisPage) {
          renderPageView(itemId);
          renderOutline(latest);
        }
      } else if (state.route.type === 'tasks') {
        renderTasksView();
      }
      renderSidebar();
      return latest;
    } catch (err) {
      const msg = err?.message || '正文加载失败';
      state.bodyLoadErrors.set(itemId, msg);
      if (!silentError) showToast(msg, { duration: 5200 });
      if (state.route.type === 'page' && state.route.itemId === itemId) {
        renderPageView(itemId);
      }
      return getItemById(itemId);
    } finally {
      state.bodyLoadPromises.delete(itemId);
    }
  })();

  state.bodyLoadPromises.set(itemId, promise);
  return promise;
}

/**
 * Quietly warm up unloaded active note bodies into IndexedDB in the background
 * so Cmd+K full-text search, Tasks view, and offline reading have 100% coverage.
 */
async function warmUpUnloadedBodies({ priorityIds = [], excludeIds = [], waitAll = false } = {}) {
  if (!isWebDAVReady()) return;
  if (state.warmupActiveCount > 0 && !waitAll) return;

  const prioritySet = new Set(priorityIds);
  const excludeSet = new Set(excludeIds);
  const nowTs = Date.now();
  const candidates = getActiveItems()
    .filter((it) => it.contentLoaded === false && !excludeSet.has(it.id) && !isBodyLoadBackedOff(it, nowTs))
    .sort((a, b) => {
      const pa = prioritySet.has(a.id) ? 0 : 1;
      const pb = prioritySet.has(b.id) ? 0 : 1;
      if (pa !== pb) return pa - pb;
      const ta = (a.taskStats?.total || 0) > 0 ? 0 : 1;
      const tb = (b.taskStats?.total || 0) > 0 ? 0 : 1;
      if (ta !== tb) return ta - tb;
      return b.updatedAt - a.updatedAt;
    });

  if (candidates.length === 0) return;

  state.warmupActiveCount += 1;
  try {
    await runWithConcurrency(candidates, WARMUP_CONCURRENCY, async (it) => {
      if (!isWebDAVReady()) return;
      await ensureItemBodyLoaded(it.id, { silentError: true });
    });
  } finally {
    state.warmupActiveCount = Math.max(0, state.warmupActiveCount - 1);
  }
}

async function ensureBodiesLoadedForIds(itemIds) {
  const idSet = new Set(itemIds || []);
  const targets = getActiveItems().filter((it) => idSet.has(it.id));
  const missing = targets.filter((it) => it.contentLoaded === false);
  if (missing.length === 0) {
    return { ok: true, missingCount: 0, offline: false };
  }
  if (!isWebDAVReady()) {
    return { ok: false, missingCount: missing.length, offline: true };
  }
  await runWithConcurrency(missing, WARMUP_CONCURRENCY, async (it) => {
    if (!isWebDAVReady()) return;
    await ensureItemBodyLoaded(it.id, { silentError: true });
  });
  const stillMissing = getActiveItems().filter((it) => idSet.has(it.id) && it.contentLoaded === false).length;
  return { ok: stillMissing === 0, missingCount: stillMissing, offline: false };
}

async function ensureAllActiveBodiesLoaded() {
  const ids = getActiveItems().map((it) => it.id);
  const res = await ensureBodiesLoadedForIds(ids);
  return res.ok;
}

function carryOverLoadedBodies(currentDataset, nextDataset) {
  if (!currentDataset || !nextDataset) return;
  const loadedById = new Map();
  for (const it of currentDataset.items || []) {
    if (!it.deleted && it.contentLoaded !== false && typeof it.content === 'string') {
      loadedById.set(it.id, it);
    }
  }
  for (const target of nextDataset.items || []) {
    if (target.deleted || target.contentLoaded !== false) continue;
    const cached = loadedById.get(target.id);
    if (cached && cached.contentHash && cached.contentHash === target.contentHash) {
      target.content = cached.content;
      target.contentLoaded = true;
      target.contentLength = cached.content.length;
    }
  }
}

/**
 * Race-safe, conflict-resilient v3 split-file sync:
 * - Content-addressed immutable note bodies (`notes/<id>.<hash8>.md`): concurrent writes
 *   NEVER overwrite a winning peer's body, and mid-flight crashes never tear existing index links.
 * - Two-phase write: PUT new `notes/<id>.<hash8>.md` FIRST, then PUT `index.json` with `If-Match`
 *   (or `If-None-Match: *` + pre-write recheck on empty-folder init).
 * - Phase 3 (post-commit): best-effort cleanup of superseded old body files and failed retry orphans.
 * - Tracks `localRevision` so edits typed while an upload is in flight are NEVER overwritten,
 *   and carries over bodies loaded by background warmup during sync to avoid redundant GETs.
 */
async function syncWithCloud({ silent = false, forcePull = false } = {}) {
  if (!isWebDAVReady()) return false;
  if (state.syncInFlight) {
    state.resyncRequested = true;
    return state.syncInFlight;
  }

  clearTimeout(state.syncTimer);
  state.resyncRequested = false;
  state.syncStatus = 'syncing';
  state.syncMessage = '';
  renderSyncStatus();

  const run = (async () => {
    const client = new WebDAVClient(state.config);
    let followUpNeeded = false;

    try {
      const startRev = state.localRevision;
      if (
        !state.dirty &&
        !forcePull &&
        state.syncMeta.layout === SPLIT_LAYOUT_TAG &&
        (state.syncMeta.etag || state.syncMeta.lastModified)
      ) {
        const meta = await client.headFile(INDEX_FILENAME);
        const sameEtag = Boolean(meta.etag && state.syncMeta.etag && meta.etag === state.syncMeta.etag);
        const sameMod = Boolean(
          !meta.etag &&
            meta.lastModified &&
            state.syncMeta.lastModified &&
            meta.lastModified === state.syncMeta.lastModified
        );
        if (meta.exists && (sameEtag || sameMod)) {
          saveSyncMeta({ ...state.syncMeta, lastSyncedAt: Date.now() });
          if (Array.isArray(state.syncMeta.pendingCleanup) && state.syncMeta.pendingCleanup.length > 0) {
            await processDeferredCleanup(client, state.dataset);
          }
          if (state.localRevision === startRev) {
            state.syncStatus = 'connected';
          } else {
            state.syncStatus = 'pending';
            followUpNeeded = true;
          }
          renderSyncStatus();
          warmUpUnloadedBodies();
          return true;
        }
      }

      let syncedDataset = null;
      let syncedFromRev = state.localRevision;
      let anyRemoteChange = false;
      let migratedFromLegacy = false;
      let downloadedBodyIds = [];
      let cleanedBodyIds = [];
      let strippedStarterIds = [];
      let obsoleteBodyFiles = [];
      const uploadedPathsThisSync = new Set();
      const isFirstEverCloudSync = !state.syncMeta.lastSyncedAt;

      for (let attempt = 0; attempt <= MAX_CONFLICT_RETRIES; attempt += 1) {
        const remoteIndex = await client.readJson(INDEX_FILENAME);
        syncedFromRev = state.localRevision;
        const localSnapshot = structuredClone(state.dataset);

        // First-time upgrade / empty cloud folder path
        if (!remoteIndex.exists) {
          const legacyRemote = await client.readJson(DATA_FILENAME);
          let merged;
          if (legacyRemote.exists && legacyRemote.data) {
            const legacyMerge = mergeDatasets(localSnapshot, legacyRemote.data, Date.now(), {
              stripLegacyStarter: isFirstEverCloudSync,
              materializeStarterOnEmptyRemote: true,
            });
            merged = pruneOldTombstones(legacyMerge.dataset);
            strippedStarterIds = legacyMerge.strippedStarterItemIds || [];
            if (legacyMerge.changedFromLocal) anyRemoteChange = true;
            migratedFromLegacy = true;
          } else {
            merged = materializeStarterRecords(pruneOldTombstones(localSnapshot), Date.now());
            strippedStarterIds = [];
          }

          await client.ensureSubfolder(NOTES_DIR);
          const activeBodies = merged.items.filter((it) => !it.deleted && it.contentLoaded !== false);
          await runWithConcurrency(activeBodies, UPLOAD_CONCURRENCY, async (it) => {
            const hash = computeContentHash(it.content ?? '');
            it.contentHash = hash;
            const targetPath = noteFilePath(it.id, hash);
            it.bodyFile = targetPath;
            await client.writeText(targetPath, it.content ?? '');
            uploadedPathsThisSync.add(targetPath);
          });

          // Narrow race window for servers (like Jianguoyun) that accept but do not enforce If-None-Match: *
          const recheckIdx = await client.readJson(INDEX_FILENAME);
          if (recheckIdx.exists && attempt < MAX_CONFLICT_RETRIES) {
            continue;
          }

          const indexPayload = buildSplitIndex(merged);
          try {
            const putRes = await client.writeJson(INDEX_FILENAME, indexPayload, {
              ifNoneMatch: '*',
            });
            syncedDataset = merged;
            obsoleteBodyFiles = [];
            saveSyncMeta({
              ...state.syncMeta,
              layout: SPLIT_LAYOUT_TAG,
              etag: putRes.etag || null,
              lastModified: putRes.lastModified || null,
              lastSyncedAt: Date.now(),
            });
            break;
          } catch (putErr) {
            if (putErr && putErr.status === 412 && attempt < MAX_CONFLICT_RETRIES) {
              continue;
            }
            throw putErr;
          }
        }

        // Standard v3 split-file merge (untouched local starter seeds never overwrite cloud)
        const mergeRes = mergeSplitDatasets(localSnapshot, remoteIndex.data, Date.now(), {
          stripLegacyStarter: isFirstEverCloudSync,
        });
        if (mergeRes.changedFromLocal) anyRemoteChange = true;
        downloadedBodyIds = mergeRes.bodiesToDownload;
        strippedStarterIds = mergeRes.strippedStarterItemIds || [];

        if (
          !mergeRes.changedFromRemote &&
          mergeRes.bodiesToUpload.length === 0 &&
          mergeRes.bodiesToDelete.length === 0 &&
          !state.dirty
        ) {
          syncedDataset = mergeRes.dataset;
          obsoleteBodyFiles = [];
          saveSyncMeta({
            ...state.syncMeta,
            layout: SPLIT_LAYOUT_TAG,
            etag: remoteIndex.etag || state.syncMeta.etag,
            lastModified: remoteIndex.lastModified || state.syncMeta.lastModified,
            lastSyncedAt: Date.now(),
          });
          break;
        }

        // Phase 1: upload new immutable content-addressed bodies BEFORE updating index.json
        if (mergeRes.bodiesToUpload.length > 0) {
          await client.ensureSubfolder(NOTES_DIR);
          await runWithConcurrency(mergeRes.bodiesToUpload, UPLOAD_CONCURRENCY, async (it) => {
            const hash = it.contentHash || computeContentHash(it.content ?? '');
            const targetPath = it.bodyFile || noteFilePath(it.id, hash);
            it.bodyFile = targetPath;
            await client.writeText(targetPath, it.content ?? '');
            uploadedPathsThisSync.add(targetPath);
          });
        }

        // Best-effort cleanup of >24h compacted tombstone body files
        cleanedBodyIds = [];
        const tombstoneJobs = mergeRes.tombstoneFilesToDelete || [];
        if (tombstoneJobs.length > 0) {
          await runWithConcurrency(tombstoneJobs, UPLOAD_CONCURRENCY, async (job) => {
            let allDeleted = true;
            for (const delPath of job.paths || []) {
              try {
                await client.deleteFile(delPath);
              } catch {
                allDeleted = false;
              }
            }
            if (allDeleted) {
              cleanedBodyIds.push(job.id);
            }
          });
          if (cleanedBodyIds.length > 0) {
            const cleanedSet = new Set(cleanedBodyIds);
            for (const it of mergeRes.dataset.items) {
              if (cleanedSet.has(it.id)) {
                it.bodyCleaned = true;
                it.bodyFile = '';
              }
            }
            for (const it of mergeRes.indexPayload.items) {
              if (cleanedSet.has(it.id)) {
                it.bodyCleaned = true;
                delete it.bodyFile;
              }
            }
          }
        }

        // Phase 2: atomically commit index.json with If-Match optimistic lock
        try {
          const putRes = await client.writeJson(INDEX_FILENAME, mergeRes.indexPayload, {
            ifMatch: remoteIndex.etag || null,
          });
          syncedDataset = mergeRes.dataset;
          obsoleteBodyFiles = mergeRes.obsoleteBodyFiles || [];
          saveSyncMeta({
            ...state.syncMeta,
            layout: SPLIT_LAYOUT_TAG,
            etag: putRes.etag || null,
            lastModified: putRes.lastModified || null,
            lastSyncedAt: Date.now(),
          });
          break;
        } catch (putErr) {
          if (putErr && putErr.status === 412 && attempt < MAX_CONFLICT_RETRIES) {
            continue;
          }
          throw putErr;
        }
      }

      // Phase 3 (post-commit): immediate cleanup of lost-retry orphan uploads + deferred GC of superseded old files
      if (
        syncedDataset &&
        (obsoleteBodyFiles.length > 0 ||
          uploadedPathsThisSync.size > 0 ||
          (Array.isArray(state.syncMeta.pendingCleanup) && state.syncMeta.pendingCleanup.length > 0))
      ) {
        await processDeferredCleanup(client, syncedDataset, {
          newlyObsolete: obsoleteBodyFiles,
          immediateOrphans: Array.from(uploadedPathsThisSync),
        });
      }

      // Preserve bodies loaded by background warmup or page opens while sync was in flight
      carryOverLoadedBodies(state.dataset, syncedDataset);

      const staleStarterBodyIds = strippedStarterIds.filter((id) => {
        const cur = syncedDataset.items.find((it) => it.id === id);
        return !cur || cur.deleted || cur.contentLoaded === false;
      });
      const idbDeletedBodyIds = Array.from(new Set([...cleanedBodyIds, ...staleStarterBodyIds]));

      // Critical race guard: if user typed/edited while upload was in flight, re-merge instead of clobbering!
      let skipWarmupPageId = null;
      if (state.localRevision !== syncedFromRev) {
        const postMerge = mergeDatasets(state.dataset, syncedDataset);
        carryOverLoadedBodies(state.dataset, postMerge.dataset);
        state.dataset = postMerge.dataset;
        state.dirty = true;
        state.syncStatus = 'pending';
        followUpNeeded = true;
        saveLocalDataset(state.dataset, { dirtyBodyIds: null, deletedBodyIds: idbDeletedBodyIds });
        renderSidebar();
        renderSyncStatus();
      } else {
        const isEditingText =
          document.activeElement &&
          (document.activeElement.id === 'doc-textarea' || document.activeElement.id === 'doc-title-input');
        const editingPageId = state.route.type === 'page' ? state.route.itemId : null;
        const prevEditingItem = editingPageId
          ? state.dataset.items.find((it) => it.id === editingPageId) || null
          : null;
        const nextEditingItem = editingPageId
          ? syncedDataset.items.find((it) => it.id === editingPageId) || null
          : null;
        const activePageChangedRemotely =
          Boolean(anyRemoteChange && isEditingText && prevEditingItem && nextEditingItem) &&
          (prevEditingItem.title !== nextEditingItem.title ||
            prevEditingItem.contentHash !== nextEditingItem.contentHash ||
            prevEditingItem.deleted !== nextEditingItem.deleted);

        state.dataset = syncedDataset;
        state.dirty = false;
        saveLocalDataset(state.dataset, {
          dirtyBodyIds: migratedFromLegacy ? null : [],
          deletedBodyIds: idbDeletedBodyIds,
        });
        state.syncStatus = 'connected';
        state.syncMessage = '';

        // Avoid disrupting active typing cursor if remote updated the currently edited page; notify instead.
        if (anyRemoteChange && !isEditingText) {
          renderAll();
          if (editingPageId && nextEditingItem && !nextEditingItem.deleted && nextEditingItem.contentLoaded === false) {
            ensureItemBodyLoaded(editingPageId);
          }
        } else {
          renderSidebar();
          renderSyncStatus();
          if (activePageChangedRemotely) {
            skipWarmupPageId = editingPageId;
            if (nextEditingItem.deleted) {
              showToast('云端已删除当前页面，继续编辑将在下次同步时重新保留', { duration: 8000 });
            } else {
              const remoteSnap = {
                title: nextEditingItem.title,
                contentHash: nextEditingItem.contentHash,
                contentLength: nextEditingItem.contentLength,
                contentUpdatedAt: nextEditingItem.contentUpdatedAt,
                bodyFile: nextEditingItem.bodyFile || '',
                snippet: nextEditingItem.snippet || '',
                taskStats: nextEditingItem.taskStats ? { ...nextEditingItem.taskStats } : { total: 0, done: 0 },
              };
              showToast('检测到云端更新了当前页面（继续输入将保留本地版）', {
                actionLabel: '加载云端版本',
                duration: 9000,
                onAction: async () => {
                  clearTimeout(state.syncTimer);
                  const cur = getItemById(editingPageId);
                  if (cur && !cur.deleted) {
                    cur.title = remoteSnap.title;
                    cur.content = '';
                    cur.contentLoaded = false;
                    cur.contentHash = remoteSnap.contentHash;
                    cur.contentLength = remoteSnap.contentLength;
                    cur.contentUpdatedAt = remoteSnap.contentUpdatedAt;
                    cur.bodyFile = remoteSnap.bodyFile;
                    cur.snippet = remoteSnap.snippet;
                    cur.taskStats = { ...remoteSnap.taskStats };
                    state.dirty = false;
                  }
                  await ensureItemBodyLoaded(editingPageId, { forceRefetch: true });
                  renderAll();
                  showToast('已加载云端最新版本');
                },
              });
            }
          }
        }
      }

      // Warm up any newly synced unloaded bodies in the background (prioritizing active page & tasks,
      // while skipping a page currently being actively typed into after a remote update).
      const priorityIds = [];
      const excludeIds = skipWarmupPageId ? [skipWarmupPageId] : [];
      if (state.route.type === 'page' && state.route.itemId && state.route.itemId !== skipWarmupPageId) {
        priorityIds.push(state.route.itemId);
      }
      if (downloadedBodyIds.length > 0 || getActiveItems().some((it) => it.contentLoaded === false)) {
        warmUpUnloadedBodies({ priorityIds, excludeIds });
      }

      if (migratedFromLegacy) {
        showToast('已自动升级为独立文件存储（旧备份 data.json 已保留）', { duration: 5000 });
      } else if (!silent) {
        showToast(anyRemoteChange ? '已从云端合并最新笔记' : '已与 WebDAV 同步');
      }
      return true;
    } catch (err) {
      state.syncStatus = 'error';
      state.syncMessage = err?.message || '同步失败';
      renderSyncStatus();
      if (!silent) showToast(state.syncMessage, { duration: 4800 });
      return false;
    } finally {
      state.syncInFlight = null;
      renderSyncStatus();
      if ((followUpNeeded || state.resyncRequested) && isWebDAVReady()) {
        state.resyncRequested = false;
        clearTimeout(state.syncTimer);
        state.syncTimer = setTimeout(() => {
          syncWithCloud({ silent: true });
        }, 500);
      }
    }
  })();

  state.syncInFlight = run;
  return run;
}

// ---------- Navigation & Mutations ----------
function navigate(route, { closeMobile = true } = {}) {
  state.route = route;
  state.projectTagFilter = '';
  closeSlashMenu();
  if (closeMobile) els.workspace.classList.remove('mobile-sidebar-open');

  if (route.type === 'page') {
    state.bodyLoadErrors.delete(route.itemId);
    const item = getItemById(route.itemId);
    if (item) state.collapsedProjects.delete(item.groupId);
  }
  renderAll();
  els.canvasScroll.scrollTop = 0;
}

function createPage(groupId, { title = '', content = '', icon = '📝', tags = [], openInEdit = true } = {}) {
  const targetGroup = getGroupById(groupId) || getActiveGroups()[0];
  const now = Date.now();
  const item = refreshItemContentFields(
    {
      id: generateId('note'),
      groupId: targetGroup.id,
      icon,
      tags,
      title,
      content: '',
      isTodo: false,
      done: false,
      pinned: false,
      order: getNextTopOrderForGroup(targetGroup.id),
      createdAt: now,
      updatedAt: now,
      deleted: false,
    },
    content,
    now
  );
  state.dataset.items.unshift(item);
  state.collapsedProjects.delete(targetGroup.id);
  if (openInEdit && state.docMode === 'read') {
    state.docMode = window.innerWidth > 1080 ? 'split' : 'edit';
    saveUiPrefs();
  }
  markLocalChanged({ dirtyBodyIds: [item.id] });
  navigate({ type: 'page', itemId: item.id });
  setTimeout(() => {
    const titleEl = document.getElementById('doc-title-input');
    if (titleEl && !title) titleEl.focus();
  }, 30);
  return item;
}

function updateItem(itemId, patch, { skipCanvasRender = false, fromLiveEditor = false } = {}) {
  const item = getItemById(itemId);
  if (!item) return;
  const hasContentPatch = Object.prototype.hasOwnProperty.call(patch, 'content');
  if (hasContentPatch && item.contentLoaded === false && !fromLiveEditor) {
    return;
  }
  const nextTs = nextMonotonicTs(item.updatedAt);
  const contentChanged = hasContentPatch && (patch.content !== item.content || item.contentLoaded === false);
  delete item.isStarterSeed;
  Object.assign(item, patch, { updatedAt: nextTs });
  if (contentChanged) {
    refreshItemContentFields(item, patch.content, nextTs);
  }
  markLocalChanged({ dirtyBodyIds: contentChanged ? [item.id] : [] });
  renderSidebar();
  renderTopbar();
  if (!skipCanvasRender) {
    renderCanvas();
  } else {
    renderOutline(item);
  }
}

function requestDeletePage(itemId) {
  const item = getItemById(itemId);
  if (!item) return;
  const pageTitle = item.title.trim() || '无标题页面';
  openConfirmModal({
    title: '确认永久删除页面',
    targetText: `${getPageIcon(item)} ${pageTitle}`,
    description: '确定要删除这篇笔记页面吗？',
    noticeText:
      '警告：删除后该页面将从当前知识库永久移除，并在同步后从云端删除，界面无法直接恢复，请谨慎操作。',
    noticeKind: 'warn',
    confirmLabel: '确认永久删除',
    onConfirm: () => deletePage(itemId),
  });
}

function deletePage(itemId) {
  const item = getItemById(itemId);
  if (!item) return;
  const snap = {
    ...item,
    taskStats: item.taskStats ? { ...item.taskStats } : { total: 0, done: 0 },
  };
  delete item.isStarterSeed;
  item.deleted = true;
  item.updatedAt = nextMonotonicTs(item.updatedAt);
  markLocalChanged();

  navigate({ type: 'project', groupId: snap.groupId });
  showToast(`已删除「${snap.title || '无标题页面'}」`, {
    actionLabel: '撤销',
    duration: 5500,
    onAction: () => {
      const target = state.dataset.items.find((it) => it.id === snap.id);
      if (target) {
        const nextTs = nextMonotonicTs(target.updatedAt);
        delete target.isStarterSeed;
        target.deleted = false;
        target.bodyCleaned = false;
        target.updatedAt = nextTs;
        if (snap.contentLoaded !== false) {
          refreshItemContentFields(target, snap.content || '', nextTs);
        } else {
          // Body was not loaded prior to deletion; restore its cloud pointer instead of uploading ''
          target.content = '';
          target.contentLoaded = false;
          target.contentHash = snap.contentHash || '';
          target.contentLength = snap.contentLength || 0;
          target.contentUpdatedAt = snap.contentUpdatedAt || snap.updatedAt || nextTs;
          target.bodyFile = snap.bodyFile || '';
          target.snippet = snap.snippet || '';
          target.taskStats = { ...snap.taskStats };
        }
        markLocalChanged({ dirtyBodyIds: target.contentLoaded !== false ? [target.id] : [] });
        navigate({ type: 'page', itemId: target.id });
      }
    },
  });
}

function requestDeleteProject(groupId) {
  const group = getGroupById(groupId);
  const active = getActiveGroups();
  if (!group || active.length <= 1 || group.id === DEFAULT_GROUP_ID) return;

  const fallback =
    active.find((g) => g.id !== groupId && g.id === DEFAULT_GROUP_ID) ||
    active.find((g) => g.id !== groupId);
  const itemsInGroup = getItemsInGroup(groupId);
  const noticeText =
    itemsInGroup.length > 0
      ? `该项目下的 ${itemsInGroup.length} 篇笔记页面不会被删除，将自动移入「${fallback.name}」中保留。`
      : '该项目空间当前没有页面，删除后仅移除此分组。';

  openConfirmModal({
    title: '确认删除项目空间',
    targetText: `📁 ${group.name}（${itemsInGroup.length} 篇页面）`,
    description: `确定要删除项目分组「${group.name}」吗？`,
    noticeText,
    noticeKind: 'info',
    confirmLabel: '确认删除项目',
    onConfirm: () => deleteProject(groupId),
  });
}

function deleteProject(groupId) {
  const group = getGroupById(groupId);
  const active = getActiveGroups();
  if (!group || active.length <= 1) return;

  const fallback =
    active.find((g) => g.id !== groupId && g.id === DEFAULT_GROUP_ID) ||
    active.find((g) => g.id !== groupId);

  const fallbackItems = getItemsInGroup(fallback.id);
  const fallbackHasManualOrder = fallbackItems.some((it) => Number.isFinite(it.order));
  let nextFallbackOrder = fallbackHasManualOrder
    ? fallbackItems.reduce((acc, it) => Math.max(acc, Number.isFinite(it.order) ? it.order : 0), -1) + 1
    : null;

  for (const item of getItemsInGroup(groupId)) {
    delete item.isStarterSeed;
    item.groupId = fallback.id;
    item.order = fallbackHasManualOrder ? nextFallbackOrder++ : null;
    item.updatedAt = nextMonotonicTs(item.updatedAt);
  }
  delete group.isStarterSeed;
  group.deleted = true;
  group.updatedAt = nextMonotonicTs(group.updatedAt);
  markLocalChanged();

  if (state.route.type === 'project' && state.route.groupId === groupId) {
    navigate({ type: 'home' });
  } else {
    renderAll();
  }
  showToast(`已删除项目「${group.name}」，页面已移入「${fallback.name}」`);
}

function reorderProjects(fromGroupId, targetSlotIndex) {
  const active = getActiveGroups();
  const fromIndex = active.findIndex((g) => g.id === fromGroupId);
  if (fromIndex === -1 || active.length <= 1) return false;

  const insertAt = Math.max(
    0,
    Math.min(active.length - 1, targetSlotIndex > fromIndex ? targetSlotIndex - 1 : targetSlotIndex)
  );
  if (insertAt === fromIndex) return false;

  const [moved] = active.splice(fromIndex, 1);
  active.splice(insertAt, 0, moved);

  let changed = false;
  active.forEach((g, idx) => {
    if (g.order !== idx) {
      delete g.isStarterSeed;
      g.order = idx;
      g.updatedAt = nextMonotonicTs(g.updatedAt);
      changed = true;
    }
  });
  if (!changed) return false;

  markLocalChanged();
  renderAll();
  showToast('已调整项目顺序');
  return true;
}

let activeProjectDragCleanup = null;
let suppressProjectClickUntil = 0;

function startProjectPointerDrag(e, group, wrap, fromHandle) {
  suppressProjectClickUntil = 0;
  if (e.button !== 0 && e.pointerType === 'mouse') return;
  if (!fromHandle && e.pointerType !== 'mouse') return;
  if (getActiveGroups().length <= 1) return;
  if (activeProjectDragCleanup) activeProjectDragCleanup(false);

  const startX = e.clientX;
  const startY = e.clientY;
  const pointerId = e.pointerId;
  const threshold = fromHandle ? 3 : 6;
  const sidebarScroll = els.projectTree.closest('.sidebar-scroll');

  const initialNodes = Array.from(els.projectTree.querySelectorAll('.tree-project'));
  const fromIndex = initialNodes.findIndex((n) => n.dataset.groupId === group.id);
  if (fromIndex === -1) return;

  if (fromHandle) {
    e.preventDefault();
    try {
      e.currentTarget?.setPointerCapture?.(pointerId);
    } catch {}
  }

  let active = false;
  let ghost = null;
  let targetSlot = null;

  const clearIndicators = () => {
    for (const node of els.projectTree.querySelectorAll('.tree-project')) {
      node.classList.remove('drop-before', 'drop-after');
    }
  };

  const updateTarget = (clientY) => {
    const nodes = Array.from(els.projectTree.querySelectorAll('.tree-project'));
    clearIndicators();
    if (!nodes.length) {
      targetSlot = null;
      return;
    }

    let slot = nodes.length;
    for (let idx = 0; idx < nodes.length; idx += 1) {
      const rect = nodes[idx].getBoundingClientRect();
      if (clientY < rect.top + rect.height / 2) {
        slot = idx;
        break;
      }
    }

    if (slot === fromIndex || slot === fromIndex + 1) {
      targetSlot = null;
      return;
    }

    targetSlot = slot;
    if (slot < nodes.length) {
      nodes[slot].classList.add('drop-before');
    } else {
      nodes[nodes.length - 1].classList.add('drop-after');
    }
  };

  const onMove = (ev) => {
    if (ev.pointerId !== pointerId) return;
    if (!active) {
      if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < threshold) return;
      active = true;
      document.body.classList.add('is-reordering-projects');
      wrap.classList.add('is-dragging');

      ghost = document.createElement('div');
      ghost.className = 'drag-ghost';
      const dot = document.createElement('span');
      dot.className = 'project-dot';
      dot.style.backgroundColor = group.color;
      const label = document.createElement('span');
      label.textContent = group.name;
      ghost.append(dot, label);
      document.body.appendChild(ghost);
    }

    ev.preventDefault();
    if (ghost) {
      ghost.style.transform = `translate3d(${Math.round(ev.clientX + 12)}px, ${Math.round(ev.clientY - 14)}px, 0)`;
    }

    if (sidebarScroll) {
      const sRect = sidebarScroll.getBoundingClientRect();
      if (ev.clientY < sRect.top + 36) sidebarScroll.scrollTop -= 8;
      else if (ev.clientY > sRect.bottom - 36) sidebarScroll.scrollTop += 8;
    }

    updateTarget(ev.clientY);
  };

  const finish = (commit) => {
    window.removeEventListener('pointermove', onMove, { passive: false });
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onCancel);
    window.removeEventListener('keydown', onKeyDown);
    activeProjectDragCleanup = null;

    clearIndicators();
    wrap.classList.remove('is-dragging');
    document.body.classList.remove('is-reordering-projects');
    if (ghost) {
      ghost.remove();
      ghost = null;
    }

    if (active) {
      suppressProjectClickUntil = Date.now() + 100;
      if (commit && targetSlot !== null) {
        reorderProjects(group.id, targetSlot);
      }
    }
  };

  const onUp = (ev) => {
    if (ev.pointerId !== pointerId) return;
    finish(true);
  };
  const onCancel = (ev) => {
    if (ev.pointerId !== pointerId) return;
    finish(false);
  };
  const onKeyDown = (ev) => {
    if (ev.key === 'Escape') {
      ev.preventDefault();
      finish(false);
    }
  };

  activeProjectDragCleanup = finish;
  window.addEventListener('pointermove', onMove, { passive: false });
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onCancel);
  window.addEventListener('keydown', onKeyDown);
}

function movePage(itemId, targetGroupId, targetSlotIndex = 0, { skipCanvasRender = false, silent = false } = {}) {
  const item = getItemById(itemId);
  const targetGroup = getGroupById(targetGroupId);
  if (!item || !targetGroup) return false;

  const sourceGroupId = item.groupId;

  if (sourceGroupId === targetGroupId) {
    const list = getItemsInGroup(targetGroupId);
    const fromIndex = list.findIndex((it) => it.id === itemId);
    if (fromIndex === -1 || list.length <= 1) return false;

    const rawSlot = Number.isFinite(targetSlotIndex) ? targetSlotIndex : 0;
    const insertAt = Math.max(
      0,
      Math.min(list.length - 1, rawSlot > fromIndex ? rawSlot - 1 : rawSlot)
    );
    if (insertAt === fromIndex) return false;

    const [moved] = list.splice(fromIndex, 1);
    list.splice(insertAt, 0, moved);

    let changed = false;
    list.forEach((it, idx) => {
      if (it.order !== idx) {
        delete it.isStarterSeed;
        it.order = idx;
        it.updatedAt = nextMonotonicTs(it.updatedAt);
        changed = true;
      }
    });
    if (!changed) return false;

    markLocalChanged();
    if (skipCanvasRender) {
      renderSidebar();
      renderTopbar();
    } else {
      renderAll();
    }
    if (!silent) showToast('已调整页面顺序');
    return true;
  }

  // Cross-project move + precise placement
  const sourceRemaining = getItemsInGroup(sourceGroupId).filter((it) => it.id !== itemId);
  const sourceHasManualOrder = sourceRemaining.some((it) => Number.isFinite(it.order));
  if (sourceHasManualOrder) {
    sourceRemaining.forEach((it, idx) => {
      if (it.order !== idx) {
        delete it.isStarterSeed;
        it.order = idx;
        it.updatedAt = nextMonotonicTs(it.updatedAt);
      }
    });
  }

  const destList = getItemsInGroup(targetGroupId).filter((it) => it.id !== itemId);
  const rawSlot = Number.isFinite(targetSlotIndex) ? targetSlotIndex : 0;
  const insertAt = Math.max(0, Math.min(destList.length, rawSlot));

  delete item.isStarterSeed;
  item.groupId = targetGroupId;
  item.updatedAt = nextMonotonicTs(item.updatedAt);
  destList.splice(insertAt, 0, item);

  destList.forEach((it, idx) => {
    if (it.order !== idx) {
      delete it.isStarterSeed;
      it.order = idx;
      it.updatedAt = nextMonotonicTs(it.updatedAt);
    }
  });

  state.collapsedProjects.delete(targetGroupId);
  saveUiPrefs();
  markLocalChanged();
  if (skipCanvasRender) {
    renderSidebar();
    renderTopbar();
  } else {
    renderAll();
  }
  if (!silent) showToast(`已移入「${targetGroup.name}」`);
  return true;
}

let activePageDragCleanup = null;
let suppressPageClickUntil = 0;

function startPagePointerDrag(e, item, pageRow, fromHandle) {
  suppressPageClickUntil = 0;
  if (e.button !== 0 && e.pointerType === 'mouse') return;
  if (!fromHandle && e.pointerType !== 'mouse') return;
  if (activePageDragCleanup) activePageDragCleanup(false);
  if (activeProjectDragCleanup) activeProjectDragCleanup(false);

  const startX = e.clientX;
  const startY = e.clientY;
  const pointerId = e.pointerId;
  const threshold = fromHandle ? 3 : 6;
  const sidebarScroll = els.projectTree.closest('.sidebar-scroll');
  const itemId = item.id;
  const sourceGroupId = item.groupId;

  if (fromHandle) {
    e.preventDefault();
    try {
      e.currentTarget?.setPointerCapture?.(pointerId);
    } catch {}
  }

  let active = false;
  let ghost = null;
  let dropTarget = null; // { groupId, slotIndex }
  let hoverCollapsedGroupId = null;
  let autoExpandTimer = null;

  const clearAutoExpand = () => {
    if (autoExpandTimer) {
      clearTimeout(autoExpandTimer);
      autoExpandTimer = null;
    }
    hoverCollapsedGroupId = null;
  };

  const clearIndicators = () => {
    for (const el of els.projectTree.querySelectorAll('.tree-page-row')) {
      el.classList.remove('drop-before', 'drop-after');
    }
    for (const el of els.projectTree.querySelectorAll('.tree-project-row')) {
      el.classList.remove('drop-into', 'drop-into-subtle');
    }
  };

  const syncDraggingClass = () => {
    const liveRow = els.projectTree.querySelector(`.tree-page-row[data-item-id="${CSS.escape(itemId)}"]`);
    if (liveRow) liveRow.classList.add('is-dragging');
  };

  const scheduleAutoExpand = (groupId) => {
    if (hoverCollapsedGroupId === groupId) return;
    clearAutoExpand();
    hoverCollapsedGroupId = groupId;
    autoExpandTimer = setTimeout(() => {
      if (!active) return;
      if (state.collapsedProjects.has(groupId)) {
        state.collapsedProjects.delete(groupId);
        saveUiPrefs();
        renderSidebar();
        syncDraggingClass();
      }
      hoverCollapsedGroupId = null;
      autoExpandTimer = null;
    }, 550);
  };

  const updateTarget = (clientY) => {
    clearIndicators();
    const projectEls = Array.from(els.projectTree.querySelectorAll('.tree-project'));
    if (!projectEls.length) {
      dropTarget = null;
      clearAutoExpand();
      return;
    }

    // 1. Check direct hit on any project header row first (supports collapsed & empty projects)
    for (const pEl of projectEls) {
      const gId = pEl.dataset.groupId;
      const pRow = pEl.querySelector('.tree-project-row');
      if (!pRow) continue;
      const rRect = pRow.getBoundingClientRect();
      if (clientY >= rRect.top && clientY <= rRect.bottom) {
        const isCollapsed = state.collapsedProjects.has(gId);
        if (isCollapsed) {
          scheduleAutoExpand(gId);
        } else {
          clearAutoExpand();
        }

        if (gId !== sourceGroupId) {
          pRow.classList.add('drop-into');
          dropTarget = { groupId: gId, slotIndex: 0 };
          return;
        }
        // Dragging onto own project header moves page to top of its project (if not already top)
        const ownRows = Array.from(pEl.querySelectorAll('.tree-page-row'));
        const ownFromIdx = ownRows.findIndex((r) => r.dataset.itemId === itemId);
        if (ownFromIdx > 0 && ownRows[0]) {
          ownRows[0].classList.add('drop-before');
          dropTarget = { groupId: gId, slotIndex: 0 };
        } else {
          dropTarget = null;
        }
        return;
      }
    }

    clearAutoExpand();

    // 2. Find which project container vertically owns clientY (or clamp to first/last)
    let matchedProject = null;
    for (const pEl of projectEls) {
      const rect = pEl.getBoundingClientRect();
      if (clientY >= rect.top && clientY <= rect.bottom) {
        matchedProject = pEl;
        break;
      }
    }
    if (!matchedProject) {
      const firstRect = projectEls[0].getBoundingClientRect();
      matchedProject = clientY < firstRect.top ? projectEls[0] : projectEls[projectEls.length - 1];
    }

    const gId = matchedProject.dataset.groupId;
    const pRow = matchedProject.querySelector('.tree-project-row');
    const pageRows = Array.from(matchedProject.querySelectorAll('.tree-page-row'));

    // Empty or collapsed project fallback
    if (pageRows.length === 0) {
      if (gId !== sourceGroupId) {
        if (pRow) pRow.classList.add('drop-into');
        dropTarget = { groupId: gId, slotIndex: 0 };
      } else {
        dropTarget = null;
      }
      return;
    }

    let slot = pageRows.length;
    for (let idx = 0; idx < pageRows.length; idx += 1) {
      const r = pageRows[idx].getBoundingClientRect();
      if (clientY < r.top + r.height / 2) {
        slot = idx;
        break;
      }
    }

    if (gId === sourceGroupId) {
      const fromIndex = pageRows.findIndex((r) => r.dataset.itemId === itemId);
      if (fromIndex !== -1 && (slot === fromIndex || slot === fromIndex + 1)) {
        dropTarget = null;
        return;
      }
    } else if (pRow) {
      pRow.classList.add('drop-into-subtle');
    }

    dropTarget = { groupId: gId, slotIndex: slot };
    if (slot < pageRows.length) {
      pageRows[slot].classList.add('drop-before');
    } else {
      pageRows[pageRows.length - 1].classList.add('drop-after');
    }
  };

  const onMove = (ev) => {
    if (ev.pointerId !== pointerId) return;
    if (!active) {
      if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < threshold) return;
      active = true;
      document.body.classList.add('is-reordering-projects');
      pageRow.classList.add('is-dragging');

      ghost = document.createElement('div');
      ghost.className = 'drag-ghost';
      const iconEl = document.createElement('span');
      iconEl.textContent = getPageIcon(item);
      const labelEl = document.createElement('span');
      labelEl.textContent = item.title.trim() || '无标题页面';
      ghost.append(iconEl, labelEl);
      document.body.appendChild(ghost);
    }

    ev.preventDefault();
    if (ghost) {
      ghost.style.transform = `translate3d(${Math.round(ev.clientX + 12)}px, ${Math.round(ev.clientY - 14)}px, 0)`;
    }

    if (sidebarScroll) {
      const sRect = sidebarScroll.getBoundingClientRect();
      if (ev.clientY < sRect.top + 36) sidebarScroll.scrollTop -= 8;
      else if (ev.clientY > sRect.bottom - 36) sidebarScroll.scrollTop += 8;
    }

    updateTarget(ev.clientY);
  };

  const finish = (commit) => {
    clearAutoExpand();
    window.removeEventListener('pointermove', onMove, { passive: false });
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onCancel);
    window.removeEventListener('keydown', onKeyDown);
    activePageDragCleanup = null;

    clearIndicators();
    for (const el of els.projectTree.querySelectorAll('.tree-page-row.is-dragging')) {
      el.classList.remove('is-dragging');
    }
    document.body.classList.remove('is-reordering-projects');
    if (ghost) {
      ghost.remove();
      ghost = null;
    }

    if (active) {
      suppressPageClickUntil = Date.now() + 100;
      if (commit && dropTarget) {
        movePage(itemId, dropTarget.groupId, dropTarget.slotIndex);
      }
    }
  };

  const onUp = (ev) => {
    if (ev.pointerId !== pointerId) return;
    finish(true);
  };
  const onCancel = (ev) => {
    if (ev.pointerId !== pointerId) return;
    finish(false);
  };
  const onKeyDown = (ev) => {
    if (ev.key === 'Escape') {
      ev.preventDefault();
      finish(false);
    }
  };

  activePageDragCleanup = finish;
  window.addEventListener('pointermove', onMove, { passive: false });
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onCancel);
  window.addEventListener('keydown', onKeyDown);
}

// ---------- Rendering: Sync Status, Sidebar, Topbar, Outline ----------
function renderSyncStatus() {
  const ready = isWebDAVReady();
  els.syncNowBtn.disabled = !ready || state.syncStatus === 'syncing';
  els.syncNowBtn.classList.toggle('spin', state.syncStatus === 'syncing');

  if (needsUnlock()) {
    const host = isJianguoyunUrl(state.config.baseUrl) ? '坚果云' : 'WebDAV';
    els.connectionBtn.dataset.state = 'pending';
    els.connectionText.textContent = `${host} · 点击输入口令解锁`;
    return;
  }

  if (!ready) {
    els.connectionBtn.dataset.state = 'local';
    els.connectionText.textContent = '连接 WebDAV · 本地模式';
    return;
  }

  const host = isJianguoyunUrl(state.config.baseUrl) ? '坚果云' : 'WebDAV';
  els.connectionBtn.dataset.state = state.syncStatus;

  if (state.syncStatus === 'syncing') {
    els.connectionText.textContent = `${host} · 同步中…`;
  } else if (state.syncStatus === 'pending') {
    els.connectionText.textContent = `${host} · 待同步`;
  } else if (state.syncStatus === 'error') {
    els.connectionText.textContent = `${host} · 同步异常（点击排查）`;
  } else {
    const ago = state.syncMeta.lastSyncedAt ? formatRelativeTime(state.syncMeta.lastSyncedAt) : '已连接';
    els.connectionText.textContent = `${host} · ${ago}`;
  }
}

function renderSidebar() {
  const activeItems = getActiveItems();
  const openTasks = countAllOpenTasks();
  const starredCount = activeItems.filter((i) => i.pinned).length;

  const views = [
    { type: 'home', icon: '⌂', label: '工作台总览', count: activeItems.length },
    { type: 'tasks', icon: '☑', label: '全部待办', count: openTasks },
    { type: 'starred', icon: '★', label: '星标收藏', count: starredCount },
  ];

  els.workspaceViews.innerHTML = '';
  for (const v of views) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `nav-row${state.route.type === v.type ? ' active' : ''}`;
    btn.innerHTML = `<span aria-hidden="true">${v.icon}</span><span class="nav-row-label"></span><span class="nav-badge">${v.count}</span>`;
    btn.querySelector('.nav-row-label').textContent = v.label;
    btn.addEventListener('click', () => navigate({ type: v.type }));
    els.workspaceViews.appendChild(btn);
  }

  const groups = getActiveGroups();
  els.projectTree.innerHTML = '';

  for (const group of groups) {
    const items = getItemsInGroup(group.id);
    const collapsed = state.collapsedProjects.has(group.id);

    const wrap = document.createElement('div');
    wrap.className = 'tree-project';
    wrap.dataset.groupId = group.id;

    const row = document.createElement('div');
    const isActiveProject = state.route.type === 'project' && state.route.groupId === group.id;
    row.className = `tree-project-row${isActiveProject ? ' active' : ''}`;

    const handle = document.createElement('span');
    handle.className = 'tree-drag-handle';
    handle.setAttribute('aria-label', `拖动调整「${group.name}」顺序`);
    handle.title = '拖动调整顺序';
    handle.innerHTML =
      '<svg viewBox="0 0 10 14" fill="currentColor" aria-hidden="true"><circle cx="3" cy="2.5" r="1.15"/><circle cx="7" cy="2.5" r="1.15"/><circle cx="3" cy="7" r="1.15"/><circle cx="7" cy="7" r="1.15"/><circle cx="3" cy="11.5" r="1.15"/><circle cx="7" cy="11.5" r="1.15"/></svg>';
    handle.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      startProjectPointerDrag(e, group, wrap, true);
    });
    row.appendChild(handle);

    const chev = document.createElement('button');
    chev.type = 'button';
    chev.className = 'tree-chevron';
    chev.setAttribute('aria-label', collapsed ? '展开项目' : '折叠项目');
    chev.textContent = collapsed ? '▸' : '▾';
    chev.addEventListener('click', (e) => {
      e.stopPropagation();
      if (state.collapsedProjects.has(group.id)) state.collapsedProjects.delete(group.id);
      else state.collapsedProjects.add(group.id);
      saveUiPrefs();
      renderSidebar();
    });
    row.appendChild(chev);

    const projBtn = document.createElement('button');
    projBtn.type = 'button';
    projBtn.className = 'tree-project-btn';
    projBtn.innerHTML = `<span class="project-dot"></span><span class="nav-row-label"></span><span class="nav-badge">${items.length}</span>`;
    projBtn.querySelector('.project-dot').style.backgroundColor = group.color;
    projBtn.querySelector('.nav-row-label').textContent = group.name;
    projBtn.addEventListener('pointerdown', (e) => {
      startProjectPointerDrag(e, group, wrap, false);
    });
    projBtn.addEventListener('click', () => {
      if (Date.now() < suppressProjectClickUntil) return;
      navigate({ type: 'project', groupId: group.id });
    });
    row.appendChild(projBtn);

    const actions = document.createElement('div');
    actions.className = 'tree-actions';

    const addPageBtn = document.createElement('button');
    addPageBtn.type = 'button';
    addPageBtn.className = 'tree-action-btn';
    addPageBtn.title = `在「${group.name}」下新建页面`;
    addPageBtn.textContent = '+';
    addPageBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      createPage(group.id);
    });
    actions.appendChild(addPageBtn);

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'tree-action-btn';
    editBtn.title = '编辑项目';
    editBtn.textContent = '✎';
    editBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      openProjectModal(group);
    });
    actions.appendChild(editBtn);

    if (groups.length > 1 && group.id !== DEFAULT_GROUP_ID) {
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'tree-action-btn danger';
      delBtn.title = '删除项目';
      delBtn.textContent = '×';
      delBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        requestDeleteProject(group.id);
      });
      actions.appendChild(delBtn);
    }

    row.appendChild(actions);
    wrap.appendChild(row);

    if (!collapsed) {
      const children = document.createElement('div');
      children.className = 'tree-children';
      if (items.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'tree-empty-hint';
        empty.textContent = '暂无页面，点 + 新建';
        children.appendChild(empty);
      } else {
        for (const item of items) {
          const pageRow = document.createElement('div');
          pageRow.className = 'tree-page-row';
          pageRow.dataset.itemId = item.id;
          pageRow.dataset.groupId = group.id;

          const pHandle = document.createElement('span');
          pHandle.className = 'tree-page-drag-handle';
          pHandle.setAttribute('aria-label', `拖动调整「${item.title.trim() || '无标题页面'}」顺序或项目归属`);
          pHandle.title = '拖动排序或跨项目移动';
          pHandle.innerHTML =
            '<svg viewBox="0 0 10 14" fill="currentColor" aria-hidden="true"><circle cx="3" cy="2.5" r="1.1"/><circle cx="7" cy="2.5" r="1.1"/><circle cx="3" cy="7" r="1.1"/><circle cx="7" cy="7" r="1.1"/><circle cx="3" cy="11.5" r="1.1"/><circle cx="7" cy="11.5" r="1.1"/></svg>';
          pHandle.addEventListener('pointerdown', (e) => {
            e.stopPropagation();
            startPagePointerDrag(e, item, pageRow, true);
          });
          pageRow.appendChild(pHandle);

          const pBtn = document.createElement('button');
          pBtn.type = 'button';
          const isCurrent = state.route.type === 'page' && state.route.itemId === item.id;
          pBtn.className = `tree-page-btn${isCurrent ? ' active' : ''}`;
          pBtn.innerHTML = `<span class="tree-page-icon"></span><span class="tree-page-title"></span>`;
          pBtn.querySelector('.tree-page-icon').textContent = getPageIcon(item);
          pBtn.querySelector('.tree-page-title').textContent = item.title.trim() || '无标题页面';
          pBtn.addEventListener('pointerdown', (e) => {
            startPagePointerDrag(e, item, pageRow, false);
          });
          pBtn.addEventListener('click', () => {
            if (Date.now() < suppressPageClickUntil) return;
            navigate({ type: 'page', itemId: item.id });
          });
          pageRow.appendChild(pBtn);
          children.appendChild(pageRow);
        }
      }
      wrap.appendChild(children);
    }

    els.projectTree.appendChild(wrap);
  }
}

function renderTopbar() {
  els.breadcrumbs.innerHTML = '';
  const isPage = state.route.type === 'page';
  const item = isPage ? getItemById(state.route.itemId) : null;

  els.modeSwitch.hidden = !item;
  els.docPinBtn.hidden = !item;
  els.docDeleteBtn.hidden = !item;
  els.outlineToggleBtn.hidden = !item;
  els.morePinBtn.hidden = !item;
  els.moreExportPageBtn.hidden = !item;
  els.moreDeleteBtn.hidden = !item;
  els.breadcrumbs.classList.toggle('is-page-crumb', Boolean(item));

  if (state.route.type === 'home') {
    els.breadcrumbs.innerHTML = '<span class="crumb-current">工作台总览</span>';
  } else if (state.route.type === 'tasks') {
    els.breadcrumbs.innerHTML = '<span class="crumb-current">全部待办汇总</span>';
  } else if (state.route.type === 'starred') {
    els.breadcrumbs.innerHTML = '<span class="crumb-current">星标收藏</span>';
  } else if (state.route.type === 'project') {
    const g = getGroupById(state.route.groupId);
    const span = document.createElement('span');
    span.className = 'crumb-current';
    span.textContent = g ? g.name : '项目';
    els.breadcrumbs.appendChild(span);
  } else if (item) {
    const g = getGroupById(item.groupId);
    if (g) {
      const gBtn = document.createElement('button');
      gBtn.type = 'button';
      gBtn.className = 'crumb-btn';
      gBtn.textContent = g.name;
      gBtn.addEventListener('click', () => navigate({ type: 'project', groupId: g.id }));
      els.breadcrumbs.appendChild(gBtn);

      const sep = document.createElement('span');
      sep.className = 'crumb-sep';
      sep.textContent = '/';
      els.breadcrumbs.appendChild(sep);
    }

    const cur = document.createElement('span');
    cur.className = 'crumb-current';
    cur.textContent = `${getPageIcon(item)} ${item.title.trim() || '无标题页面'}`;
    els.breadcrumbs.appendChild(cur);

    for (const btn of els.modeBtns) {
      btn.classList.toggle('active', btn.dataset.mode === state.docMode);
    }
    els.docPinBtn.textContent = item.pinned ? '★' : '☆';
    els.docPinBtn.classList.toggle('active', item.pinned);
    els.morePinBtn.textContent = item.pinned ? '★ 取消收藏' : '☆ 星标收藏';
    els.outlineToggleBtn.classList.toggle('active', state.showOutline);
  }
}

function renderOutline(item) {
  if (!item || !state.showOutline || state.route.type !== 'page') {
    els.outlinePane.hidden = true;
    return;
  }
  els.outlinePane.hidden = false;
  const headings = extractOutline(item.content);
  els.outlineList.innerHTML = '';

  if (headings.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'outline-empty';
    empty.textContent = '使用 # / ## 标题即可自动生成文档大纲。';
    els.outlineList.appendChild(empty);
    return;
  }

  for (const h of headings) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `outline-item level-${h.level}`;
    btn.textContent = h.text;
    btn.title = h.text;
    btn.addEventListener('click', () => {
      const target = document.getElementById(h.id);
      if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } else {
        // In edit mode, jump textarea cursor to heading line
        const ta = document.getElementById('doc-textarea');
        if (ta) {
          const lines = ta.value.split('\n');
          let offset = 0;
          for (let i = 0; i < h.lineIndex && i < lines.length; i += 1) {
            offset += lines[i].length + 1;
          }
          ta.focus();
          ta.setSelectionRange(offset, offset);
        }
      }
    });
    els.outlineList.appendChild(btn);
  }
}

// ---------- Rendering: Main Canvas Views ----------
function buildPageCard(item, { showGroup = false } = {}) {
  const card = document.createElement('article');
  card.className = 'page-card';
  const group = getGroupById(item.groupId);
  const stats = getItemTaskStats(item);
  const snippet = item.contentLoaded === false ? item.snippet || '' : plainSnippet(item.content);

  const head = document.createElement('div');
  head.className = 'page-card-head';
  head.innerHTML = `<span class="page-card-icon"></span><div class="page-card-title"></div>`;
  head.querySelector('.page-card-icon').textContent = getPageIcon(item);
  head.querySelector('.page-card-title').textContent = item.title.trim() || '无标题页面';
  if (item.pinned) {
    const star = document.createElement('span');
    star.style.color = '#eab308';
    star.textContent = '★';
    head.appendChild(star);
  }
  card.appendChild(head);

  if (snippet) {
    const snip = document.createElement('div');
    snip.className = 'page-card-snippet';
    snip.textContent = snippet;
    card.appendChild(snip);
  }

  const meta = document.createElement('div');
  meta.className = 'page-card-meta';
  if (showGroup && group) {
    const gTag = document.createElement('span');
    gTag.className = 'tag-chip';
    gTag.innerHTML = `<span class="project-dot" style="width:6px;height:6px;background:${group.color}"></span><span></span>`;
    gTag.querySelector('span:last-child').textContent = group.name;
    meta.appendChild(gTag);
  }
  for (const tag of (item.tags || []).slice(0, 3)) {
    const tEl = document.createElement('span');
    tEl.className = 'tag-chip';
    tEl.textContent = `#${tag}`;
    meta.appendChild(tEl);
  }
  if (stats.total > 0) {
    const pEl = document.createElement('span');
    pEl.className = 'progress-pill';
    pEl.textContent = `✓ ${stats.done}/${stats.total}`;
    meta.appendChild(pEl);
  }
  const time = document.createElement('span');
  time.style.marginLeft = 'auto';
  time.textContent = formatRelativeTime(item.updatedAt);
  meta.appendChild(time);

  card.appendChild(meta);
  card.addEventListener('click', () => navigate({ type: 'page', itemId: item.id }));
  return card;
}

function renderHomeView() {
  const groups = getActiveGroups();
  const items = getActiveItems().sort((a, b) => b.updatedAt - a.updatedAt);
  const openTasks = countAllOpenTasks();

  const container = document.createElement('div');
  container.className = 'view-container';

  const hero = document.createElement('div');
  hero.className = 'view-hero';
  hero.innerHTML = `
    <div>
      <h1>工作台总览</h1>
      <p class="view-hero-sub">${groups.length} 个项目 · ${items.length} 篇笔记 · ${openTasks} 项未完成待办</p>
    </div>
    <div class="view-hero-actions">
      <button class="secondary-btn" id="home-new-proj-btn" type="button">+ 新建项目</button>
      <button class="primary-btn" id="home-new-page-btn" type="button">+ 新建页面</button>
    </div>
  `;
  container.appendChild(hero);

  // Projects grid
  const projLabel = document.createElement('div');
  projLabel.className = 'section-label';
  projLabel.textContent = '项目空间';
  container.appendChild(projLabel);

  const projGrid = document.createElement('div');
  projGrid.className = 'card-grid';
  for (const g of groups) {
    const gItems = getItemsInGroup(g.id);
    let total = 0;
    let done = 0;
    for (const it of gItems) {
      const s = getItemTaskStats(it);
      total += s.total;
      done += s.done;
    }
    const pct = total > 0 ? Math.round((done / total) * 100) : 0;

    const card = document.createElement('article');
    card.className = 'page-card';
    card.innerHTML = `
      <div class="page-card-head">
        <span class="project-dot" style="width:11px;height:11px;margin-top:5px;background:${g.color}"></span>
        <div class="page-card-title"></div>
      </div>
      <div class="page-card-snippet">${gItems.length} 篇笔记${total > 0 ? ` · 待办完成 ${done}/${total} (${pct}%)` : ''}</div>
      ${total > 0 ? `<div class="progress-bar"><div class="progress-bar-fill" style="width:${pct}%"></div></div>` : ''}
    `;
    card.querySelector('.page-card-title').textContent = g.name;
    card.addEventListener('click', () => navigate({ type: 'project', groupId: g.id }));
    projGrid.appendChild(card);
  }
  container.appendChild(projGrid);

  // Recent pages
  const recentLabel = document.createElement('div');
  recentLabel.className = 'section-label';
  recentLabel.textContent = '最近更新';
  container.appendChild(recentLabel);

  if (items.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-box';
    empty.textContent = '还没有笔记页面，点击右上角「+ 新建页面」开始记录。';
    container.appendChild(empty);
  } else {
    const grid = document.createElement('div');
    grid.className = 'card-grid';
    for (const it of items.slice(0, 9)) {
      grid.appendChild(buildPageCard(it, { showGroup: true }));
    }
    container.appendChild(grid);
  }

  els.canvasScroll.innerHTML = '';
  els.canvasScroll.appendChild(container);

  document.getElementById('home-new-proj-btn').addEventListener('click', () => openProjectModal(null));
  document.getElementById('home-new-page-btn').addEventListener('click', () => {
    const preferred = groups.find((g) => g.id === DEFAULT_GROUP_ID) || groups[0];
    createPage(preferred.id);
  });
}

function renderProjectView(groupId) {
  const group = getGroupById(groupId);
  if (!group) {
    navigate({ type: 'home' });
    return;
  }

  const allItems = getItemsInGroup(group.id);
  let totalTasks = 0;
  let doneTasks = 0;
  const tagSet = new Set();
  for (const it of allItems) {
    const s = getItemTaskStats(it);
    totalTasks += s.total;
    doneTasks += s.done;
    for (const t of it.tags || []) tagSet.add(t);
  }

  const items = state.projectTagFilter
    ? allItems.filter((it) => (it.tags || []).includes(state.projectTagFilter))
    : allItems;

  const container = document.createElement('div');
  container.className = 'view-container';

  const hero = document.createElement('div');
  hero.className = 'view-hero';
  hero.innerHTML = `
    <div>
      <div class="view-hero-title">
        <span class="view-hero-dot" style="background:${group.color}"></span>
        <h1 id="proj-hero-name"></h1>
      </div>
      <p class="view-hero-sub">${allItems.length} 篇页面${
        totalTasks > 0 ? ` · 清单进度 ${doneTasks}/${totalTasks}` : ''
      }</p>
    </div>
    <div class="view-hero-actions">
      <button class="secondary-btn" id="proj-edit-btn" type="button">编辑项目</button>
      <button class="secondary-btn" id="proj-new-plan-btn" type="button">+ 新建计划模板</button>
      <button class="primary-btn" id="proj-new-page-btn" type="button">+ 新建页面</button>
    </div>
  `;
  hero.querySelector('#proj-hero-name').textContent = group.name;
  container.appendChild(hero);

  // Tag filter pills if tags exist
  if (tagSet.size > 0) {
    const tagRow = document.createElement('div');
    tagRow.style.cssText = 'display:flex;flex-wrap:wrap;gap:6px;margin-bottom:16px;';
    const allChip = document.createElement('button');
    allChip.type = 'button';
    allChip.className = `secondary-btn`;
    allChip.style.height = '28px';
    allChip.style.fontSize = '0.78rem';
    allChip.style.borderColor = !state.projectTagFilter ? 'var(--accent)' : '';
    allChip.textContent = '全部标签';
    allChip.addEventListener('click', () => {
      state.projectTagFilter = '';
      renderCanvas();
    });
    tagRow.appendChild(allChip);

    for (const tag of tagSet) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'secondary-btn';
      chip.style.height = '28px';
      chip.style.fontSize = '0.78rem';
      if (state.projectTagFilter === tag) {
        chip.style.borderColor = 'var(--accent)';
        chip.style.color = 'var(--accent)';
      }
      chip.textContent = `#${tag}`;
      chip.addEventListener('click', () => {
        state.projectTagFilter = state.projectTagFilter === tag ? '' : tag;
        renderCanvas();
      });
      tagRow.appendChild(chip);
    }
    container.appendChild(tagRow);
  }

  if (items.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-box';
    empty.textContent = '该项目下还没有页面，点击右上角「+ 新建页面」或「+ 新建计划模板」。';
    container.appendChild(empty);
  } else {
    const grid = document.createElement('div');
    grid.className = 'card-grid';
    for (const it of items) {
      grid.appendChild(buildPageCard(it));
    }
    container.appendChild(grid);
  }

  els.canvasScroll.innerHTML = '';
  els.canvasScroll.appendChild(container);

  document.getElementById('proj-edit-btn').addEventListener('click', () => openProjectModal(group));
  document.getElementById('proj-new-page-btn').addEventListener('click', () => createPage(group.id));
  document.getElementById('proj-new-plan-btn').addEventListener('click', () => {
    createPage(group.id, {
      icon: '🧭',
      title: `${group.name} 阶段计划`,
      tags: ['计划'],
      content: PLAN_TEMPLATE,
    });
  });
}

function renderStarredView() {
  const items = getActiveItems()
    .filter((i) => i.pinned)
    .sort((a, b) => b.updatedAt - a.updatedAt);

  const container = document.createElement('div');
  container.className = 'view-container';
  container.innerHTML = `
    <div class="view-hero">
      <div>
        <h1>★ 星标收藏</h1>
        <p class="view-hero-sub">置顶的重要计划与常用参考页面（${items.length} 篇）</p>
      </div>
    </div>
  `;

  if (items.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-box';
    empty.textContent = '还没有收藏页面，打开任意页面点击右上角「☆」即可置顶收藏。';
    container.appendChild(empty);
  } else {
    const grid = document.createElement('div');
    grid.className = 'card-grid';
    for (const it of items) grid.appendChild(buildPageCard(it, { showGroup: true }));
    container.appendChild(grid);
  }

  els.canvasScroll.innerHTML = '';
  els.canvasScroll.appendChild(container);
}

function renderTasksView() {
  const items = getActiveItems().sort((a, b) => b.updatedAt - a.updatedAt);
  const unloadedTaskIds = items
    .filter((it) => it.contentLoaded === false && (it.taskStats?.total || 0) > 0)
    .map((it) => it.id);
  if (unloadedTaskIds.length > 0 && isWebDAVReady()) {
    warmUpUnloadedBodies({ priorityIds: unloadedTaskIds });
  }
  const groupsWithTasks = [];
  let totalAll = 0;
  let openAll = 0;

  for (const item of items) {
    if (item.contentLoaded === false) {
      if (item.taskStats?.total > 0) {
        totalAll += item.taskStats.total;
        openAll += item.taskStats.total - (item.taskStats.done || 0);
      }
      continue;
    }
    const md = extractChecklistTasks(item.content);
    const entries = [];
    if (md.total > 0) {
      for (const t of md.tasks) {
        totalAll += 1;
        if (!t.checked) openAll += 1;
        if (state.taskFilter === 'open' && t.checked) continue;
        if (state.taskFilter === 'done' && !t.checked) continue;
        entries.push({ kind: 'md', lineIndex: t.lineIndex, checked: t.checked, text: t.text });
      }
    } else if (item.isTodo) {
      totalAll += 1;
      if (!item.done) openAll += 1;
      if (state.taskFilter === 'open' && item.done) continue;
      if (state.taskFilter === 'done' && !item.done) continue;
      entries.push({ kind: 'legacy', checked: item.done, text: item.title || '无标题待办' });
    }
    if (entries.length > 0) {
      groupsWithTasks.push({ item, group: getGroupById(item.groupId), entries });
    }
  }

  const container = document.createElement('div');
  container.className = 'view-container';

  const hero = document.createElement('div');
  hero.className = 'view-hero';
  hero.innerHTML = `
    <div>
      <h1>☑ 全部待办汇总</h1>
      <p class="view-hero-sub">自动聚合所有笔记中的 <code>- [ ]</code> 清单任务 · 待完成 ${openAll} / 总计 ${totalAll}</p>
    </div>
    <div class="mode-switch">
      <button class="mode-btn${state.taskFilter === 'open' ? ' active' : ''}" type="button" data-tf="open">待完成</button>
      <button class="mode-btn${state.taskFilter === 'all' ? ' active' : ''}" type="button" data-tf="all">全部</button>
      <button class="mode-btn${state.taskFilter === 'done' ? ' active' : ''}" type="button" data-tf="done">已完成</button>
    </div>
  `;
  for (const btn of hero.querySelectorAll('[data-tf]')) {
    btn.addEventListener('click', () => {
      state.taskFilter = btn.dataset.tf;
      renderCanvas();
    });
  }
  container.appendChild(hero);

  if (groupsWithTasks.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-box';
    empty.textContent =
      state.taskFilter === 'open'
        ? '太棒了，当前没有未完成的待办项！'
        : '在任意笔记正文中使用「- [ ] 任务内容」即可自动汇总到这里。';
    container.appendChild(empty);
  } else {
    for (const block of groupsWithTasks) {
      const card = document.createElement('div');
      card.className = 'task-group-card';

      const head = document.createElement('div');
      head.className = 'task-group-head';
      const linkBtn = document.createElement('button');
      linkBtn.type = 'button';
      linkBtn.className = 'task-group-link';
      linkBtn.textContent = `${getPageIcon(block.item)} ${block.item.title || '无标题页面'}`;
      linkBtn.addEventListener('click', () => navigate({ type: 'page', itemId: block.item.id }));
      head.appendChild(linkBtn);

      if (block.group) {
        const gBadge = document.createElement('span');
        gBadge.className = 'tag-chip';
        gBadge.innerHTML = `<span class="project-dot" style="width:6px;height:6px;background:${block.group.color}"></span><span></span>`;
        gBadge.querySelector('span:last-child').textContent = block.group.name;
        head.appendChild(gBadge);
      }
      card.appendChild(head);

      for (const entry of block.entries) {
        const row = document.createElement('div');
        row.className = `agg-task-row${entry.checked ? ' is-checked' : ''}`;
        const chk = document.createElement('button');
        chk.type = 'button';
        chk.className = 'md-check-btn';
        chk.textContent = entry.checked ? '✓' : '';
        chk.addEventListener('click', () => {
          if (entry.kind === 'md') {
            const nextMd = toggleChecklistLine(block.item.content, entry.lineIndex);
            updateItem(block.item.id, { content: nextMd });
          } else {
            updateItem(block.item.id, { done: !block.item.done });
          }
        });

        const txt = document.createElement('div');
        txt.className = 'agg-task-text';
        txt.innerHTML = renderInlineRaw(entry.text);

        row.append(chk, txt);
        card.appendChild(row);
      }
      container.appendChild(card);
    }
  }

  els.canvasScroll.innerHTML = '';
  els.canvasScroll.appendChild(container);
}

// ---------- Document Page View (Notion Header + Obsidian Editor/Reader) ----------
function buildDocHeaderElement(item) {
  const header = document.createElement('div');
  header.className = 'doc-header';

  const titleRow = document.createElement('div');
  titleRow.className = 'doc-title-row';

  const iconBtn = document.createElement('button');
  iconBtn.type = 'button';
  iconBtn.className = 'page-icon-btn';
  iconBtn.title = '更换页面图标';
  iconBtn.textContent = getPageIcon(item);

  const iconPopover = document.createElement('div');
  iconPopover.className = 'icon-popover';
  iconPopover.hidden = true;
  for (const emoji of PAGE_ICONS) {
    const opt = document.createElement('button');
    opt.type = 'button';
    opt.className = 'icon-option';
    opt.textContent = emoji;
    opt.addEventListener('click', (e) => {
      e.stopPropagation();
      iconPopover.hidden = true;
      iconBtn.textContent = emoji;
      updateItem(item.id, { icon: emoji }, { skipCanvasRender: true });
    });
    iconPopover.appendChild(opt);
  }
  iconBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const willOpen = iconPopover.hidden;
    iconPopover.hidden = !willOpen;
    if (willOpen) {
      document.addEventListener(
        'click',
        () => {
          iconPopover.hidden = true;
        },
        { once: true }
      );
    }
  });

  const titleInput = document.createElement('input');
  titleInput.id = 'doc-title-input';
  titleInput.className = 'doc-title-input';
  titleInput.type = 'text';
  titleInput.placeholder = '无标题页面';
  titleInput.value = item.title;
  titleInput.addEventListener('input', (e) => {
    updateItem(item.id, { title: e.target.value }, { skipCanvasRender: true });
  });
  titleInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing) {
      e.preventDefault();
      if (state.docMode === 'read') {
        state.docMode = 'edit';
        saveUiPrefs();
        renderAll();
      }
      setTimeout(() => document.getElementById('doc-textarea')?.focus(), 20);
    }
  });

  titleRow.append(iconBtn, iconPopover, titleInput);
  header.appendChild(titleRow);

  // Notion Property Grid
  const props = document.createElement('div');
  props.className = 'doc-props';

  // Row 1: Project
  const rowProj = document.createElement('div');
  rowProj.className = 'prop-row';
  rowProj.innerHTML = '<span class="prop-key">所属项目</span><div class="prop-val"></div>';
  const select = document.createElement('select');
  select.className = 'prop-select';
  select.setAttribute('aria-label', '所属项目');
  for (const g of getActiveGroups()) {
    const opt = document.createElement('option');
    opt.value = g.id;
    opt.textContent = g.name;
    if (g.id === item.groupId) opt.selected = true;
    select.appendChild(opt);
  }
  select.addEventListener('change', (e) => {
    const liveItem = getItemById(item.id);
    if (liveItem && e.target.value !== liveItem.groupId) {
      movePage(liveItem.id, e.target.value, 0, { skipCanvasRender: true, silent: true });
    }
  });
  rowProj.querySelector('.prop-val').appendChild(select);
  props.appendChild(rowProj);

  // Row 2: Tags
  const rowTags = document.createElement('div');
  rowTags.className = 'prop-row';
  rowTags.innerHTML = '<span class="prop-key">标签</span><div class="prop-val" id="doc-tags-wrap"></div>';
  const tagsWrap = rowTags.querySelector('#doc-tags-wrap');

  const renderTagsInner = () => {
    const liveItem = getItemById(item.id) || item;
    tagsWrap.innerHTML = '';
    for (const tag of liveItem.tags || []) {
      const chip = document.createElement('span');
      chip.className = 'tag-removable';
      chip.innerHTML = '<span></span><button type="button" class="tag-remove-btn" aria-label="移除标签">×</button>';
      chip.querySelector('span').textContent = `#${tag}`;
      chip.querySelector('.tag-remove-btn').addEventListener('click', () => {
        const cur = getItemById(item.id);
        if (!cur) return;
        const nextTags = (cur.tags || []).filter((t) => t !== tag);
        updateItem(cur.id, { tags: nextTags }, { skipCanvasRender: true });
        renderTagsInner();
      });
      tagsWrap.appendChild(chip);
    }

    const addInput = document.createElement('input');
    addInput.type = 'text';
    addInput.className = 'tag-add-input';
    addInput.placeholder = '+ 添加标签';
    addInput.maxLength = 24;
    addInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.isComposing) {
        e.preventDefault();
        const cur = getItemById(item.id);
        if (!cur) return;
        const val = addInput.value.trim().replace(/^#/, '');
        if (val && !(cur.tags || []).includes(val)) {
          const nextTags = [...(cur.tags || []), val];
          updateItem(cur.id, { tags: nextTags }, { skipCanvasRender: true });
          renderTagsInner();
        } else {
          addInput.value = '';
        }
      }
    });
    tagsWrap.appendChild(addInput);
  };
  renderTagsInner();
  props.appendChild(rowTags);

  // Row 3: Progress & Updated
  const stats = getItemTaskStats(item);
  const rowMeta = document.createElement('div');
  rowMeta.className = 'prop-row';
  rowMeta.innerHTML = '<span class="prop-key">状态信息</span><div class="prop-val" id="doc-meta-prop"></div>';
  const metaVal = rowMeta.querySelector('#doc-meta-prop');
  if (stats.total > 0) {
    const p = document.createElement('span');
    p.className = 'progress-pill';
    p.id = 'doc-progress-pill';
    p.textContent = `✓ 清单 ${stats.done}/${stats.total}`;
    metaVal.appendChild(p);
  }
  const timeEl = document.createElement('span');
  timeEl.style.color = 'var(--text-muted)';
  timeEl.style.fontSize = '0.8rem';
  const charCount = item.contentLoaded === false ? item.contentLength || 0 : item.content.length;
  timeEl.textContent = `更新于 ${formatRelativeTime(item.updatedAt)} · ${charCount} 字`;
  metaVal.appendChild(timeEl);
  props.appendChild(rowMeta);

  header.appendChild(props);

  return header;
}

const MERMAID_SCRIPT_URL = './vendor/mermaid/mermaid.min.js?v=11.12.2';
const MERMAID_CACHE_MAX = 60;
const MERMAID_MAX_TEXT_SIZE = 50000;
const MERMAID_SECURE_KEYS = [
  'secure',
  'securityLevel',
  'startOnLoad',
  'maxTextSize',
  'suppressErrorRendering',
  'maxEdges',
  'htmlLabels',
  'dompurifyConfig',
];

let mermaidLoadPromise = null;
let mermaidConfiguredTheme = null;
let mermaidRenderQueue = Promise.resolve();
let mermaidIdCounter = 0;
let mermaidDebounceTimer = null;
const mermaidSvgCache = new Map();

function getCurrentMermaidTheme() {
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'default';
}

function loadMermaidLibrary() {
  if (typeof window !== 'undefined' && window.mermaid && typeof window.mermaid.render === 'function') {
    return Promise.resolve(window.mermaid);
  }
  if (mermaidLoadPromise) return mermaidLoadPromise;

  mermaidLoadPromise = new Promise((resolve, reject) => {
    const existing = document.querySelector('script[data-mermaid-vendor="1"]');
    if (existing) {
      if (window.mermaid && typeof window.mermaid.render === 'function') {
        resolve(window.mermaid);
        return;
      }
      existing.addEventListener('load', () => {
        if (window.mermaid && typeof window.mermaid.render === 'function') resolve(window.mermaid);
        else reject(new Error('Mermaid 脚本加载后未初始化'));
      }, { once: true });
      existing.addEventListener('error', () => reject(new Error('Mermaid 脚本加载失败')), { once: true });
      return;
    }

    const script = document.createElement('script');
    script.src = MERMAID_SCRIPT_URL;
    script.async = true;
    script.dataset.mermaidVendor = '1';
    script.addEventListener('load', () => {
      if (window.mermaid && typeof window.mermaid.render === 'function') {
        resolve(window.mermaid);
      } else {
        mermaidLoadPromise = null;
        reject(new Error('Mermaid 脚本加载后未暴露全局对象'));
      }
    }, { once: true });
    script.addEventListener('error', () => {
      mermaidLoadPromise = null;
      script.remove();
      reject(new Error('无法加载本地 Mermaid 图表引擎，请检查网络或刷新重试'));
    }, { once: true });
    document.head.appendChild(script);
  });

  return mermaidLoadPromise;
}

function ensureMermaidTheme(mermaid, theme) {
  if (mermaidConfiguredTheme === theme) return;
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    secure: MERMAID_SECURE_KEYS,
    suppressErrorRendering: true,
    maxTextSize: MERMAID_MAX_TEXT_SIZE,
    htmlLabels: true,
    dompurifyConfig: {
      FORBID_TAGS: [
        'script',
        'iframe',
        'object',
        'embed',
        'img',
        'audio',
        'video',
        'source',
        'link',
        'meta',
        'base',
        'form',
        'input',
        'textarea',
        'select',
        'button',
        'template',
        'noscript',
      ],
      FORBID_ATTR: ['srcdoc', 'formaction'],
    },
    theme,
    fontFamily:
      '-apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Noto Sans SC", sans-serif',
    sequence: {
      useMaxWidth: false,
      wrap: true,
      wrapPadding: 16,
      width: 210,
      height: 50,
      actorMargin: 48,
      messageMargin: 36,
      mirrorActors: true,
    },
    flowchart: {
      useMaxWidth: true,
      htmlLabels: true,
      wrappingWidth: 300,
      padding: 18,
      subGraphTitleMargin: {
        top: 8,
        bottom: 16,
      },
    },
  });
  mermaidConfiguredTheme = theme;
}

function setMermaidCache(key, svg) {
  if (mermaidSvgCache.has(key)) mermaidSvgCache.delete(key);
  mermaidSvgCache.set(key, svg);
  if (mermaidSvgCache.size > MERMAID_CACHE_MAX) {
    const oldestKey = mermaidSvgCache.keys().next().value;
    mermaidSvgCache.delete(oldestKey);
  }
}

function setMermaidBlockError(wrap, message) {
  const stage = wrap.querySelector('.md-mermaid-stage');
  wrap.dataset.mermaidState = 'error';
  wrap.classList.add('is-showing-source');
  const toggleBtn = wrap.querySelector('[data-mermaid-toggle]');
  if (toggleBtn) toggleBtn.textContent = '隐藏源码';
  if (!stage) return;
  stage.textContent = '';
  const errEl = document.createElement('div');
  errEl.className = 'md-mermaid-error';
  errEl.textContent = `Mermaid 渲染失败：${message}`;
  stage.appendChild(errEl);
}

const MERMAID_FORBIDDEN_SELECTOR =
  'script, iframe, object, embed, img, audio, video, source, link, meta, base, form, input, textarea, select, button, template, noscript';

function sanitizeMermaidSvgTree(root) {
  for (const el of Array.from(root.querySelectorAll(MERMAID_FORBIDDEN_SELECTOR))) {
    el.remove();
  }
  for (const el of Array.from(root.querySelectorAll('*'))) {
    const tag = el.tagName.toLowerCase();
    if (tag === 'style') {
      const css = String(el.textContent || '');
      if (/@import|javascript:|expression\s*\(/i.test(css)) {
        el.textContent = css
          .replace(/@import[^;]*;?/gi, '')
          .replace(/expression\s*\([^)]*\)/gi, '')
          .replace(/javascript\s*:/gi, '');
      }
    }
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      const val = String(attr.value || '').trim();
      if (name.startsWith('on') || name === 'srcdoc' || name === 'formaction') {
        el.removeAttribute(attr.name);
        continue;
      }
      if (name === 'style' && /(?:url\s*\(|@import|expression\s*\(|javascript\s*:)/i.test(val)) {
        el.removeAttribute(attr.name);
        continue;
      }
      if (name === 'href' || name === 'xlink:href') {
        const safeHref =
          val.startsWith('#') || /^https?:\/\//i.test(val) || val === '';
        if (!safeHref) {
          el.removeAttribute(attr.name);
        } else if (/^https?:\/\//i.test(val) && tag === 'a') {
          el.setAttribute('target', '_blank');
          el.setAttribute('rel', 'noopener noreferrer');
        }
      }
    }
  }
}

function parseAndSanitizeMermaidSvg(svgText) {
  const parser = new DOMParser();
  let svgEl = null;
  const xmlDoc = parser.parseFromString(svgText, 'image/svg+xml');
  if (
    xmlDoc.documentElement &&
    xmlDoc.documentElement.tagName.toLowerCase() === 'svg' &&
    !xmlDoc.querySelector('parsererror')
  ) {
    svgEl = xmlDoc.documentElement;
  } else {
    // Fallback to inert HTML parser when <foreignObject> contains non-XML self-closing HTML tags (e.g. <br>)
    const htmlDoc = parser.parseFromString(svgText, 'text/html');
    svgEl = htmlDoc.body?.querySelector('svg') || null;
  }
  if (!svgEl || svgEl.tagName.toLowerCase() !== 'svg') return null;
  sanitizeMermaidSvgTree(svgEl);
  return document.importNode(svgEl, true);
}

// ---------- Interactive Pan & Zoom for Mermaid Diagrams (Inline + Fullscreen Lightbox) ----------
const mermaidPanZoomMap = new WeakMap();
const MERMAID_INLINE_MIN_SCALE = 0.4;
const MERMAID_INLINE_MAX_SCALE = 5;
const MERMAID_LIGHTBOX_MIN_SCALE = 0.25;
const MERMAID_LIGHTBOX_MAX_SCALE = 6;
let mermaidLightboxController = null;

function createPanZoomController(stageEl, canvasEl, {
  minScale = MERMAID_INLINE_MIN_SCALE,
  maxScale = MERMAID_INLINE_MAX_SCALE,
  requireModifierForWheel = true,
  onTransformChange = null,
} = {}) {
  const pz = {
    scale: 1,
    tx: 0,
    ty: 0,
    dragging: false,
    pointers: new Map(),
    pinchStartDist: 0,
    pinchStartScale: 1,
    pinchCenter: null,
    dragStartX: 0,
    dragStartY: 0,
    dragOriginTx: 0,
    dragOriginTy: 0,
  };

  const clampScale = (s) => Math.min(maxScale, Math.max(minScale, Math.round(s * 1000) / 1000));

  const apply = () => {
    canvasEl.style.transform = `translate(${pz.tx.toFixed(2)}px, ${pz.ty.toFixed(2)}px) scale(${pz.scale})`;
    const isTransformed = Math.abs(pz.scale - 1) > 0.005 || Math.abs(pz.tx) > 0.5 || Math.abs(pz.ty) > 0.5;
    stageEl.classList.toggle('is-zoomed', isTransformed);
    stageEl.classList.toggle('is-dragging', pz.dragging);
    if (onTransformChange) onTransformChange(pz);
  };

  const zoomAt = (nextScale, clientX, clientY) => {
    const clamped = clampScale(nextScale);
    if (Math.abs(clamped - pz.scale) < 0.001) return;
    const rect = stageEl.getBoundingClientRect();
    // Anchor relative to stage center (matches transform-origin: center center on canvasEl)
    const dx = clientX != null ? clientX - rect.left - rect.width / 2 : 0;
    const dy = clientY != null ? clientY - rect.top - rect.height / 2 : 0;
    const ratio = clamped / pz.scale;
    pz.tx = dx - (dx - pz.tx) * ratio;
    pz.ty = dy - (dy - pz.ty) * ratio;
    pz.scale = clamped;
    apply();
  };

  const reset = () => {
    pz.scale = 1;
    pz.tx = 0;
    pz.ty = 0;
    apply();
  };

  const onWheel = (e) => {
    if (requireModifierForWheel && !e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    const factor = Math.exp(-e.deltaY * 0.0022);
    zoomAt(pz.scale * factor, e.clientX, e.clientY);
  };

  const getPinchMetrics = () => {
    const pts = Array.from(pz.pointers.values());
    if (pts.length < 2) return null;
    const dx = pts[1].x - pts[0].x;
    const dy = pts[1].y - pts[0].y;
    return {
      dist: Math.hypot(dx, dy) || 1,
      midX: (pts[0].x + pts[1].x) / 2,
      midY: (pts[0].y + pts[1].y) / 2,
    };
  };

  const onPointerDown = (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (e.target.closest('a, button')) return;
    // On mobile inline view at 100%, let single-finger touch scroll the page naturally until zoomed in
    if (
      requireModifierForWheel &&
      e.pointerType === 'touch' &&
      pz.pointers.size === 0 &&
      Math.abs(pz.scale - 1) <= 0.005 &&
      Math.abs(pz.tx) <= 0.5 &&
      Math.abs(pz.ty) <= 0.5
    ) {
      return;
    }

    pz.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try {
      stageEl.setPointerCapture(e.pointerId);
    } catch {}

    if (pz.pointers.size === 1) {
      pz.dragging = true;
      pz.dragStartX = e.clientX;
      pz.dragStartY = e.clientY;
      pz.dragOriginTx = pz.tx;
      pz.dragOriginTy = pz.ty;
      apply();
    } else if (pz.pointers.size === 2) {
      const m = getPinchMetrics();
      if (m) {
        pz.pinchStartDist = m.dist;
        pz.pinchStartScale = pz.scale;
        pz.pinchCenter = { x: m.midX, y: m.midY };
      }
    }
  };

  const onPointerMove = (e) => {
    if (!pz.pointers.has(e.pointerId)) return;
    pz.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pz.pointers.size >= 2 && pz.pinchStartDist > 0) {
      const m = getPinchMetrics();
      if (m) {
        const nextScale = pz.pinchStartScale * (m.dist / pz.pinchStartDist);
        zoomAt(nextScale, m.midX, m.midY);
      }
      return;
    }

    if (pz.dragging && pz.pointers.size === 1) {
      pz.tx = pz.dragOriginTx + (e.clientX - pz.dragStartX);
      pz.ty = pz.dragOriginTy + (e.clientY - pz.dragStartY);
      apply();
    }
  };

  const endPointer = (e) => {
    if (!pz.pointers.has(e.pointerId)) return;
    pz.pointers.delete(e.pointerId);
    try {
      if (stageEl.hasPointerCapture(e.pointerId)) stageEl.releasePointerCapture(e.pointerId);
    } catch {}
    if (pz.pointers.size < 2) {
      pz.pinchStartDist = 0;
    }
    if (pz.pointers.size === 1) {
      const remaining = Array.from(pz.pointers.values())[0];
      pz.dragging = true;
      pz.dragStartX = remaining.x;
      pz.dragStartY = remaining.y;
      pz.dragOriginTx = pz.tx;
      pz.dragOriginTy = pz.ty;
    } else if (pz.pointers.size === 0) {
      pz.dragging = false;
    }
    apply();
  };

  const onDblClick = (e) => {
    if (e.target.closest('a, button')) return;
    const isTransformed = Math.abs(pz.scale - 1) > 0.01 || Math.abs(pz.tx) > 2 || Math.abs(pz.ty) > 2;
    if (isTransformed) {
      reset();
    } else {
      zoomAt(1.8, e.clientX, e.clientY);
    }
  };

  stageEl.addEventListener('wheel', onWheel, { passive: false });
  stageEl.addEventListener('pointerdown', onPointerDown);
  stageEl.addEventListener('pointermove', onPointerMove);
  stageEl.addEventListener('pointerup', endPointer);
  stageEl.addEventListener('pointercancel', endPointer);
  stageEl.addEventListener('dblclick', onDblClick);

  const destroy = () => {
    stageEl.removeEventListener('wheel', onWheel);
    stageEl.removeEventListener('pointerdown', onPointerDown);
    stageEl.removeEventListener('pointermove', onPointerMove);
    stageEl.removeEventListener('pointerup', endPointer);
    stageEl.removeEventListener('pointercancel', endPointer);
    stageEl.removeEventListener('dblclick', onDblClick);
  };

  apply();
  return {
    getState: () => ({ scale: pz.scale, tx: pz.tx, ty: pz.ty }),
    zoomIn: () => zoomAt(pz.scale * 1.25),
    zoomOut: () => zoomAt(pz.scale / 1.25),
    zoomAt,
    reset,
    destroy,
  };
}

function closeMermaidLightbox() {
  if (!mermaidLightboxController) return;
  mermaidLightboxController.close();
  mermaidLightboxController = null;
}

function openMermaidLightbox(wrap) {
  const sourceSvg = wrap?.querySelector('.md-mermaid-stage svg');
  if (!sourceSvg) return;
  closeMermaidLightbox();

  const overlay = document.createElement('div');
  overlay.className = 'mermaid-lightbox-overlay';
  overlay.id = 'mermaid-lightbox';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', 'Mermaid 图表全屏预览');

  const stage = document.createElement('div');
  stage.className = 'mermaid-lightbox-stage';

  const canvas = document.createElement('div');
  canvas.className = 'mermaid-lightbox-canvas';
  const clonedSvg = sourceSvg.cloneNode(true);
  clonedSvg.removeAttribute('style');
  // Use natural viewBox dimensions if available so vector scaling stays razor sharp
  const vb = clonedSvg.viewBox?.baseVal;
  if (vb && vb.width > 0 && vb.height > 0) {
    clonedSvg.style.width = `${Math.min(vb.width, 1600)}px`;
    clonedSvg.style.height = 'auto';
  }
  canvas.appendChild(clonedSvg);
  stage.appendChild(canvas);

  const toolbar = document.createElement('div');
  toolbar.className = 'mermaid-lightbox-toolbar';
  toolbar.innerHTML =
    '<button type="button" class="mermaid-lb-btn" data-lb-out title="缩小 (-)">−</button>' +
    '<button type="button" class="mermaid-lb-btn mermaid-lb-val" data-lb-reset title="重置 (0)">100%</button>' +
    '<button type="button" class="mermaid-lb-btn" data-lb-in title="放大 (+)">＋</button>' +
    '<span class="mermaid-lb-sep" aria-hidden="true"></span>' +
    '<span class="mermaid-lb-hint">拖拽移动 · 滚轮缩放 · 双击复位</span>' +
    '<span class="mermaid-lb-sep" aria-hidden="true"></span>' +
    '<button type="button" class="mermaid-lb-btn mermaid-lb-close" data-lb-close title="关闭 (Esc)">关闭</button>';

  overlay.append(stage, toolbar);
  document.body.appendChild(overlay);

  const valBtn = toolbar.querySelector('[data-lb-reset]');
  const ctrl = createPanZoomController(stage, canvas, {
    minScale: MERMAID_LIGHTBOX_MIN_SCALE,
    maxScale: MERMAID_LIGHTBOX_MAX_SCALE,
    requireModifierForWheel: false,
    onTransformChange: (pz) => {
      if (valBtn) valBtn.textContent = `${Math.round(pz.scale * 100)}%`;
    },
  });

  const onKeyDown = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      closeMermaidLightbox();
    } else if (e.key === '+' || e.key === '=') {
      e.preventDefault();
      ctrl.zoomIn();
    } else if (e.key === '-' || e.key === '_') {
      e.preventDefault();
      ctrl.zoomOut();
    } else if (e.key === '0') {
      e.preventDefault();
      ctrl.reset();
    }
  };

  toolbar.addEventListener('click', (e) => {
    if (e.target.closest('[data-lb-in]')) ctrl.zoomIn();
    else if (e.target.closest('[data-lb-out]')) ctrl.zoomOut();
    else if (e.target.closest('[data-lb-reset]')) ctrl.reset();
    else if (e.target.closest('[data-lb-close]')) closeMermaidLightbox();
  });

  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) closeMermaidLightbox();
  });
  document.addEventListener('keydown', onKeyDown);

  mermaidLightboxController = {
    ctrl,
    close: () => {
      document.removeEventListener('keydown', onKeyDown);
      ctrl.destroy();
      overlay.remove();
    },
  };
}

function setMermaidBlockSvg(wrap, svg, theme) {
  const stage = wrap.querySelector('.md-mermaid-stage');
  if (!stage) return;
  const importedSvg = parseAndSanitizeMermaidSvg(svg);
  if (!importedSvg) {
    setMermaidBlockError(wrap, '生成的 SVG 结构异常');
    return;
  }

  const prevCtrl = mermaidPanZoomMap.get(wrap);
  if (prevCtrl) {
    prevCtrl.destroy();
    mermaidPanZoomMap.delete(wrap);
  }

  stage.textContent = '';
  const canvas = document.createElement('div');
  canvas.className = 'md-mermaid-canvas';
  canvas.appendChild(importedSvg);

  const hint = document.createElement('div');
  hint.className = 'md-mermaid-hint';
  hint.textContent = '拖拽移动 · ⌘/Ctrl+滚轮缩放 · 双击放大';

  stage.append(canvas, hint);

  const zoomValBtn = wrap.querySelector('[data-mermaid-zoom-reset]');
  const ctrl = createPanZoomController(stage, canvas, {
    minScale: MERMAID_INLINE_MIN_SCALE,
    maxScale: MERMAID_INLINE_MAX_SCALE,
    requireModifierForWheel: true,
    onTransformChange: (pz) => {
      if (zoomValBtn) zoomValBtn.textContent = `${Math.round(pz.scale * 100)}%`;
    },
  });
  mermaidPanZoomMap.set(wrap, ctrl);

  wrap.dataset.mermaidState = 'ready';
  wrap.dataset.mermaidTheme = theme;
}

function scheduleMermaidHydrate(container, delayMs = 320) {
  if (!container) return;
  if (mermaidDebounceTimer) clearTimeout(mermaidDebounceTimer);
  mermaidDebounceTimer = setTimeout(() => {
    mermaidDebounceTimer = null;
    hydrateMermaidBlocks(container);
  }, delayMs);
}

function hydrateMermaidBlocks(container, { forceRerender = false } = {}) {
  if (!container) return;
  const wraps = Array.from(container.querySelectorAll('.md-mermaid-wrap'));
  if (wraps.length === 0) return;

  const theme = getCurrentMermaidTheme();
  const pending = [];

  for (const wrap of wraps) {
    const codeEl = wrap.querySelector('.md-mermaid-source code');
    const source = codeEl ? codeEl.textContent.trim() : '';
    if (!source) continue;

    if (!forceRerender && wrap.dataset.mermaidState === 'ready' && wrap.dataset.mermaidTheme === theme) {
      continue;
    }

    const cacheKey = `${theme}::${source}`;
    const cachedSvg = mermaidSvgCache.get(cacheKey);
    if (cachedSvg) {
      setMermaidBlockSvg(wrap, cachedSvg, theme);
      continue;
    }

    const token = String(++mermaidIdCounter);
    wrap.dataset.mermaidToken = token;
    wrap.dataset.mermaidState = 'loading';
    pending.push({ wrap, source, cacheKey, token });
  }

  if (pending.length === 0) return;

  mermaidRenderQueue = mermaidRenderQueue.then(async () => {
    let mermaid;
    try {
      mermaid = await loadMermaidLibrary();
    } catch (err) {
      const msg = err && err.message ? err.message : '加载图表引擎失败';
      for (const job of pending) {
        if (job.wrap.isConnected && job.wrap.dataset.mermaidToken === job.token) {
          setMermaidBlockError(job.wrap, msg);
        }
      }
      return;
    }

    ensureMermaidTheme(mermaid, theme);

    for (const job of pending) {
      if (!job.wrap.isConnected || job.wrap.dataset.mermaidToken !== job.token) continue;

      const freshCached = mermaidSvgCache.get(job.cacheKey);
      if (freshCached) {
        setMermaidBlockSvg(job.wrap, freshCached, theme);
        continue;
      }

      const renderId = `webdav-mmd-${++mermaidIdCounter}`;
      try {
        const result = await mermaid.render(renderId, job.source);
        const svg = typeof result === 'string' ? result : result?.svg || '';
        if (!svg) throw new Error('未生成有效 SVG');
        setMermaidCache(job.cacheKey, svg);
        if (job.wrap.isConnected && job.wrap.dataset.mermaidToken === job.token) {
          setMermaidBlockSvg(job.wrap, svg, theme);
        }
      } catch (err) {
        // Clean up any temporary error DOM element Mermaid may leave behind
        const stray = document.getElementById(`d${renderId}`) || document.getElementById(renderId);
        if (stray && stray.parentNode === document.body) stray.remove();
        const rawMsg = (err && (err.str || err.message)) || '语法错误';
        const shortMsg = String(rawMsg).replace(/\s+/g, ' ').trim().slice(0, 180);
        if (job.wrap.isConnected && job.wrap.dataset.mermaidToken === job.token) {
          setMermaidBlockError(job.wrap, shortMsg);
        }
      }
    }
  });
}

function attachInteractiveChecklistHandler(articleEl, itemIdOrObj, onUpdated = null) {
  const itemId = typeof itemIdOrObj === 'string' ? itemIdOrObj : itemIdOrObj?.id;
  articleEl.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-task-line]');
    if (!btn) return;
    e.stopPropagation();
    const liveItem = getItemById(itemId);
    if (!liveItem || liveItem.contentLoaded === false) return;
    const lineIdx = Number(btn.dataset.taskLine);
    const nextContent = toggleChecklistLine(liveItem.content, lineIdx);
    if (nextContent !== liveItem.content) {
      updateItem(liveItem.id, { content: nextContent }, { skipCanvasRender: Boolean(onUpdated) });
      if (onUpdated) onUpdated(nextContent, getItemById(itemId) || liveItem);
    }
  });
}

function buildEditorBlock(item, { livePreviewEl = null } = {}) {
  const wrap = document.createElement('div');
  wrap.className = 'editor-container';

  const bar = document.createElement('div');
  bar.className = 'format-bar';
  const tools = [
    { label: 'H1', action: () => insertLinePrefix(ta, '# ') },
    { label: 'H2', action: () => insertLinePrefix(ta, '## ') },
    { label: 'H3', action: () => insertLinePrefix(ta, '### ') },
    { sep: true },
    { label: 'B', action: () => wrapSelection(ta, '**', '**') },
    { label: 'I', action: () => wrapSelection(ta, '*', '*') },
    { label: '`代码`', action: () => wrapSelection(ta, '`', '`') },
    { label: '$公式$', action: () => wrapSelection(ta, '$', '$', 'E = mc^2') },
    { label: '∑ 公式块', action: () => insertMathBlock(ta) },
    { sep: true },
    { label: '☑ 清单', action: () => insertLinePrefix(ta, '- [ ] ') },
    { label: '• 列表', action: () => insertLinePrefix(ta, '- ') },
    { label: '❝ 引用', action: () => insertLinePrefix(ta, '> ') },
    { label: '🧭 计划模板', action: () => insertBlockText(ta, PLAN_TEMPLATE) },
  ];

  const ta = document.createElement('textarea');
  ta.id = 'doc-textarea';
  ta.className = 'doc-textarea';
  ta.placeholder = '输入正文内容…（支持 Markdown 与 $ / $$ LaTeX 公式，输入 / 呼出命令菜单，回车自动续写待办清单）';
  ta.value = item.content;

  for (const t of tools) {
    if (t.sep) {
      const sep = document.createElement('span');
      sep.className = 'fmt-divider';
      bar.appendChild(sep);
    } else {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'fmt-btn';
      btn.textContent = t.label;
      btn.addEventListener('click', () => t.action());
      bar.appendChild(btn);
    }
  }
  const hint = document.createElement('span');
  hint.className = 'fmt-hint';
  hint.textContent = '输入 / 呼出命令 · Tab 缩进';
  bar.appendChild(hint);

  const syncFromTextarea = () => {
    updateItem(item.id, { content: ta.value }, { skipCanvasRender: true, fromLiveEditor: true });
    if (livePreviewEl) {
      livePreviewEl.innerHTML = renderSafeMarkdown(ta.value);
      scheduleMermaidHydrate(livePreviewEl, 320);
    }
    const pill = document.getElementById('doc-progress-pill');
    const liveItem = getItemById(item.id);
    const st = liveItem ? getItemTaskStats(liveItem) : { total: 0, done: 0 };
    if (pill && st.total > 0) {
      pill.textContent = `✓ 清单 ${st.done}/${st.total}`;
    }
    if (!livePreviewEl) autoSizeTextarea(ta);
  };

  ta.addEventListener('input', () => {
    syncFromTextarea();
    maybeTriggerSlashMenu(ta);
  });

  ta.addEventListener('keydown', (e) => {
    if (state.slashOpen) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        state.slashIndex = (state.slashIndex + 1) % SLASH_COMMANDS.length;
        renderSlashMenu();
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        state.slashIndex = (state.slashIndex - 1 + SLASH_COMMANDS.length) % SLASH_COMMANDS.length;
        renderSlashMenu();
        return;
      }
      if (e.key === 'Enter' && !e.isComposing) {
        e.preventDefault();
        applySlashCommand(SLASH_COMMANDS[state.slashIndex]);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        closeSlashMenu();
        return;
      }
    }

    // Obsidian-style Tab indentation
    if (e.key === 'Tab') {
      e.preventDefault();
      const start = ta.selectionStart;
      const end = ta.selectionEnd;
      const val = ta.value;
      const lineStart = start === 0 ? 0 : val.lastIndexOf('\n', start - 1) + 1;
      if (e.shiftKey) {
        if (val.slice(lineStart, lineStart + 2) === '  ') {
          ta.value = val.slice(0, lineStart) + val.slice(lineStart + 2);
          ta.setSelectionRange(Math.max(lineStart, start - 2), Math.max(lineStart, end - 2));
          syncFromTextarea();
        }
      } else {
        ta.value = val.slice(0, start) + '  ' + val.slice(end);
        ta.setSelectionRange(start + 2, start + 2);
        syncFromTextarea();
      }
      return;
    }

    // Obsidian-style Enter auto-continuation for checklists & lists
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      const pos = ta.selectionStart;
      if (pos === ta.selectionEnd) {
        const val = ta.value;
        const lineStart = pos === 0 ? 0 : val.lastIndexOf('\n', pos - 1) + 1;
        const nextNl = val.indexOf('\n', pos);
        const lineEnd = nextNl === -1 ? val.length : nextNl;
        const currentLine = val.slice(lineStart, pos);
        const trailingText = val.slice(pos, lineEnd);

        const taskMatch = currentLine.match(/^(\s*[-*+]\s+)\[[ xX]\]\s+(.*)$/);
        if (taskMatch) {
          e.preventDefault();
          if (!taskMatch[2].trim() && !trailingText.trim()) {
            // Empty checklist line -> exit list cleanly
            ta.value = val.slice(0, lineStart) + val.slice(lineEnd);
            ta.setSelectionRange(lineStart, lineStart);
          } else {
            const insert = `\n${taskMatch[1]}[ ] `;
            ta.value = val.slice(0, pos) + insert + val.slice(pos);
            ta.setSelectionRange(pos + insert.length, pos + insert.length);
          }
          syncFromTextarea();
          return;
        }

        const bulletMatch = currentLine.match(/^(\s*[-*+]\s+)(.*)$/);
        if (bulletMatch) {
          e.preventDefault();
          if (!bulletMatch[2].trim() && !trailingText.trim()) {
            ta.value = val.slice(0, lineStart) + val.slice(lineEnd);
            ta.setSelectionRange(lineStart, lineStart);
          } else {
            const insert = `\n${bulletMatch[1]}`;
            ta.value = val.slice(0, pos) + insert + val.slice(pos);
            ta.setSelectionRange(pos + insert.length, pos + insert.length);
          }
          syncFromTextarea();
          return;
        }

        const numMatch = currentLine.match(/^(\s*)(\d+)\.\s+(.*)$/);
        if (numMatch) {
          e.preventDefault();
          if (!numMatch[3].trim() && !trailingText.trim()) {
            ta.value = val.slice(0, lineStart) + val.slice(lineEnd);
            ta.setSelectionRange(lineStart, lineStart);
          } else {
            const insert = `\n${numMatch[1]}${Number(numMatch[2]) + 1}. `;
            ta.value = val.slice(0, pos) + insert + val.slice(pos);
            ta.setSelectionRange(pos + insert.length, pos + insert.length);
          }
          syncFromTextarea();
        }
      }
    }
  });

  wrap.append(bar, ta);
  if (!livePreviewEl) {
    setTimeout(() => autoSizeTextarea(ta), 0);
  }
  return { wrap, textarea: ta };
}

function autoSizeTextarea(ta) {
  const scroller = els.canvasScroll;
  const prevCanvasTop = scroller ? scroller.scrollTop : 0;
  const prevWinX = window.scrollX;
  const prevWinY = window.scrollY;
  const minH = Math.ceil(window.innerHeight * 0.52);

  // Lock parent wrapper minHeight while measuring so els.canvasScroll never collapses & clamps scrollTop to 0
  const parent = ta.parentElement;
  const prevParentMinH = parent ? parent.style.minHeight : '';
  if (parent && parent.offsetHeight > 0) {
    parent.style.minHeight = `${parent.offsetHeight}px`;
  }

  ta.style.height = 'auto';
  const nextHeight = Math.max(ta.scrollHeight + 40, minH);
  ta.style.height = `${nextHeight}px`;

  if (parent) {
    parent.style.minHeight = prevParentMinH;
  }

  if (scroller && scroller.scrollTop !== prevCanvasTop) {
    scroller.scrollTop = prevCanvasTop;
  }
  if (window.scrollX !== prevWinX || window.scrollY !== prevWinY) {
    window.scrollTo(prevWinX, prevWinY);
  }
}

function insertLinePrefix(ta, prefix) {
  const pos = ta.selectionStart;
  const val = ta.value;
  const lineStart = pos === 0 ? 0 : val.lastIndexOf('\n', pos - 1) + 1;
  ta.value = val.slice(0, lineStart) + prefix + val.slice(lineStart);
  ta.focus();
  ta.setSelectionRange(pos + prefix.length, pos + prefix.length);
  ta.dispatchEvent(new Event('input', { bubbles: true }));
}

function wrapSelection(ta, before, after, placeholder = '文本') {
  const start = ta.selectionStart;
  const end = ta.selectionEnd;
  const selected = ta.value.slice(start, end) || placeholder;
  ta.value = ta.value.slice(0, start) + before + selected + after + ta.value.slice(end);
  ta.focus();
  ta.setSelectionRange(start + before.length, start + before.length + selected.length);
  ta.dispatchEvent(new Event('input', { bubbles: true }));
}

function insertMathBlock(ta) {
  const start = ta.selectionStart;
  const end = ta.selectionEnd;
  const val = ta.value;
  const selected = val.slice(start, end).trim();
  const prefix = start > 0 && val[start - 1] !== '\n' ? '\n\n' : '';
  const suffix = end < val.length && val[end] !== '\n' ? '\n\n' : '\n';
  const body = selected || '';
  const block = `$$\n${body}\n$$`;
  ta.value = val.slice(0, start) + prefix + block + suffix + val.slice(end);
  ta.focus();
  const cursorStart = start + prefix.length + 3;
  ta.setSelectionRange(cursorStart, cursorStart + body.length);
  ta.dispatchEvent(new Event('input', { bubbles: true }));
}

function insertBlockText(ta, block) {
  const pos = ta.selectionStart;
  const val = ta.value;
  const prefix = pos > 0 && val[pos - 1] !== '\n' ? '\n\n' : '';
  ta.value = val.slice(0, pos) + prefix + block + '\n' + val.slice(pos);
  ta.focus();
  const nextPos = pos + prefix.length + block.length + 1;
  ta.setSelectionRange(nextPos, nextPos);
  ta.dispatchEvent(new Event('input', { bubbles: true }));
}

function maybeTriggerSlashMenu(ta) {
  const pos = ta.selectionStart;
  const val = ta.value;
  const lineStart = val.lastIndexOf('\n', pos - 1) + 1;
  const lineBefore = val.slice(lineStart, pos);
  if (lineBefore === '/') {
    state.slashOpen = true;
    state.slashIndex = 0;
    state.slashAnchorPos = pos - 1;
    state.slashTextarea = ta;
    const rect = ta.getBoundingClientRect();
    els.slashMenu.style.left = `${Math.min(rect.left + 20, window.innerWidth - 268)}px`;
    els.slashMenu.style.top = `${Math.min(rect.top + 48, window.innerHeight - 360)}px`;
    renderSlashMenu();
    els.slashMenu.hidden = false;
  } else if (state.slashOpen) {
    closeSlashMenu();
  }
}

function renderSlashMenu() {
  els.slashMenu.innerHTML = '';
  SLASH_COMMANDS.forEach((cmd, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `slash-item${idx === state.slashIndex ? ' active' : ''}`;
    btn.innerHTML = `<span class="slash-icon">${cmd.icon}</span><span><strong>${cmd.label}</strong><span class="slash-desc">${cmd.desc}</span></span>`;
    btn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      applySlashCommand(cmd);
    });
    els.slashMenu.appendChild(btn);
  });
}

function applySlashCommand(cmd) {
  const ta = state.slashTextarea;
  if (!ta) return;
  const start = state.slashAnchorPos;
  const end = ta.selectionStart;
  ta.value = ta.value.slice(0, start) + cmd.insert + ta.value.slice(end);
  const nextCursor = start + (cmd.cursorOffset ?? cmd.insert.length);
  closeSlashMenu();
  ta.focus();
  ta.setSelectionRange(nextCursor, nextCursor);
  ta.dispatchEvent(new Event('input', { bubbles: true }));
}

function closeSlashMenu() {
  state.slashOpen = false;
  state.slashTextarea = null;
  els.slashMenu.hidden = true;
}

function renderPageView(itemId) {
  const item = getItemById(itemId);
  if (!item) {
    navigate({ type: 'home' });
    return;
  }

  const effectiveMode = window.innerWidth <= 860 && state.docMode === 'split' ? 'edit' : state.docMode;
  els.canvasScroll.classList.toggle('is-split', effectiveMode === 'split' && item.contentLoaded !== false);
  els.canvasScroll.innerHTML = '';

  if (item.contentLoaded === false && !item.deleted) {
    const shell = document.createElement('div');
    shell.className = 'doc-shell';
    shell.appendChild(buildDocHeaderElement(item));

    const loadingBox = document.createElement('div');
    loadingBox.className = 'body-loading-box';
    const loadErr = state.bodyLoadErrors.get(item.id);
    if (loadErr) {
      const msg = document.createElement('p');
      msg.className = 'body-loading-err';
      msg.textContent = `正文加载失败：${loadErr}`;
      const actions = document.createElement('div');
      actions.className = 'body-loading-actions';
      actions.style.display = 'flex';
      actions.style.flexWrap = 'wrap';
      actions.style.gap = '10px';
      actions.style.justifyContent = 'center';
      const retryBtn = document.createElement('button');
      retryBtn.type = 'button';
      retryBtn.className = 'secondary-btn';
      retryBtn.textContent = '重新加载正文';
      retryBtn.addEventListener('click', () => {
        ensureItemBodyLoaded(item.id, { forceRefetch: true });
        renderPageView(item.id);
      });
      actions.appendChild(retryBtn);
      if (state.bodyMismatchRecovery.has(item.id)) {
        const recoverBtn = document.createElement('button');
        recoverBtn.type = 'button';
        recoverBtn.className = 'primary-btn';
        recoverBtn.textContent = '以冲突副本打开云端正文';
        recoverBtn.addEventListener('click', () => {
          openMismatchAsConflictCopy(item.id);
        });
        actions.appendChild(recoverBtn);
      }
      loadingBox.append(msg, actions);
    } else if (!isWebDAVReady()) {
      const msg = document.createElement('p');
      msg.textContent = '该页面正文尚未缓存到本地，请先连接或解锁 WebDAV 网盘以加载。';
      loadingBox.appendChild(msg);
    } else {
      const msg = document.createElement('p');
      msg.textContent = '正在从云端加载独立正文文件…';
      loadingBox.appendChild(msg);
      ensureItemBodyLoaded(item.id);
    }
    shell.appendChild(loadingBox);
    els.canvasScroll.appendChild(shell);
    renderOutline(item);
    return;
  }

  if (effectiveMode === 'split') {
    const splitLayout = document.createElement('div');
    splitLayout.className = 'split-layout';

    const topHeader = document.createElement('div');
    topHeader.className = 'split-top-header';
    topHeader.appendChild(buildDocHeaderElement(item));
    splitLayout.appendChild(topHeader);

    const panes = document.createElement('div');
    panes.className = 'split-panes';

    const previewCol = document.createElement('div');
    previewCol.className = 'split-preview-col';
    const article = document.createElement('article');
    article.className = 'md-article';
    article.innerHTML = renderSafeMarkdown(item.content);
    previewCol.appendChild(article);

    const editorCol = document.createElement('div');
    editorCol.className = 'split-editor-col';
    const { wrap, textarea } = buildEditorBlock(item, { livePreviewEl: article });
    textarea.style.height = '100%';
    textarea.style.minHeight = '400px';
    editorCol.appendChild(wrap);

    attachInteractiveChecklistHandler(article, item.id, (nextContent, liveItem) => {
      textarea.value = nextContent;
      article.innerHTML = renderSafeMarkdown(nextContent);
      hydrateMermaidBlocks(article);
      renderOutline(liveItem);
    });

    panes.append(editorCol, previewCol);
    splitLayout.appendChild(panes);
    els.canvasScroll.appendChild(splitLayout);
    hydrateMermaidBlocks(article);
  } else {
    const shell = document.createElement('div');
    shell.className = 'doc-shell';
    shell.appendChild(buildDocHeaderElement(item));

    if (effectiveMode === 'read') {
      const article = document.createElement('article');
      article.className = 'md-article';
      article.id = 'md-read-article';
      article.innerHTML = renderSafeMarkdown(item.content);
      attachInteractiveChecklistHandler(article, item);
      shell.appendChild(article);
      els.canvasScroll.appendChild(shell);
      hydrateMermaidBlocks(article);
    } else {
      const { wrap } = buildEditorBlock(item);
      shell.appendChild(wrap);
      els.canvasScroll.appendChild(shell);
    }
  }

  renderOutline(item);
}

function renderCanvas() {
  els.canvasScroll.classList.remove('is-split');
  if (state.route.type === 'home') {
    els.outlinePane.hidden = true;
    renderHomeView();
  } else if (state.route.type === 'tasks') {
    els.outlinePane.hidden = true;
    renderTasksView();
  } else if (state.route.type === 'starred') {
    els.outlinePane.hidden = true;
    renderStarredView();
  } else if (state.route.type === 'project') {
    els.outlinePane.hidden = true;
    renderProjectView(state.route.groupId);
  } else if (state.route.type === 'page') {
    renderPageView(state.route.itemId);
  }
}

function renderAll() {
  // Validate current route
  if (state.route.type === 'page' && !getItemById(state.route.itemId)) {
    state.route = { type: 'home' };
  }
  if (state.route.type === 'project' && !getGroupById(state.route.groupId)) {
    state.route = { type: 'home' };
  }
  renderSyncStatus();
  renderSidebar();
  renderTopbar();
  renderCanvas();
}

// ---------- Quick Switcher (Cmd/Ctrl + K) ----------
function openSwitcher() {
  els.switcherModal.hidden = false;
  els.switcherInput.value = '';
  state.switcherIndex = 0;
  renderSwitcherResults();
  setTimeout(() => els.switcherInput.focus(), 20);
}

function closeSwitcher() {
  els.switcherModal.hidden = true;
}

function renderSwitcherResults() {
  const q = els.switcherInput.value.trim().toLowerCase();
  const items = getActiveItems().sort((a, b) => b.updatedAt - a.updatedAt);
  const matches = [];

  for (const it of items) {
    const group = getGroupById(it.groupId);
    const bodyText = it.contentLoaded === false ? it.snippet || '' : it.content || '';
    const hay = `${it.title} ${(it.tags || []).join(' ')} ${group?.name || ''} ${bodyText}`.toLowerCase();
    if (!q || hay.includes(q)) {
      matches.push({ kind: 'page', item: it, group });
    }
    if (matches.length >= 12) break;
  }

  if (q) {
    const targetGroupId =
      state.route.type === 'project'
        ? state.route.groupId
        : state.route.type === 'page'
        ? getItemById(state.route.itemId)?.groupId || getActiveGroups()[0].id
        : getActiveGroups()[0].id;
    matches.push({ kind: 'create', title: els.switcherInput.value.trim(), groupId: targetGroupId });
  }

  state.switcherMatches = matches;
  if (state.switcherIndex >= matches.length) state.switcherIndex = 0;

  els.switcherResults.innerHTML = '';
  if (matches.length === 0) {
    els.switcherResults.innerHTML = '<div style="padding:20px;text-align:center;color:var(--text-muted);font-size:0.85rem;">没有匹配结果</div>';
    return;
  }

  matches.forEach((m, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `switcher-item${idx === state.switcherIndex ? ' active' : ''}`;
    if (m.kind === 'page') {
      btn.innerHTML = '<span class="switcher-item-icon"></span><div class="switcher-item-main"><div class="switcher-item-title"></div><div class="switcher-item-sub"></div></div>';
      btn.querySelector('.switcher-item-icon').textContent = getPageIcon(m.item);
      btn.querySelector('.switcher-item-title').textContent = m.item.title.trim() || '无标题页面';
      btn.querySelector('.switcher-item-sub').textContent = `${m.group?.name || ''}${
        m.item.tags?.length ? ` · ${m.item.tags.map((t) => `#${t}`).join(' ')}` : ''
      }`;
      btn.addEventListener('click', () => {
        closeSwitcher();
        navigate({ type: 'page', itemId: m.item.id });
      });
    } else {
      const g = getGroupById(m.groupId);
      btn.innerHTML = '<span>＋</span><div class="switcher-item-main"><div class="switcher-item-title"></div><div class="switcher-item-sub"></div></div>';
      btn.querySelector('.switcher-item-title').textContent = `新建页面「${m.title}」`;
      btn.querySelector('.switcher-item-sub').textContent = `在「${g?.name || '默认项目'}」中创建新页面`;
      btn.addEventListener('click', () => {
        closeSwitcher();
        createPage(m.groupId, { title: m.title });
      });
    }
    els.switcherResults.appendChild(btn);
  });
}

// ---------- Project Modal ----------
function renderProjectPalette() {
  els.projectColorPalette.innerHTML = '';
  for (const color of GROUP_COLORS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `color-swatch${state.selectedProjectColor === color ? ' selected' : ''}`;
    btn.style.backgroundColor = color;
    btn.addEventListener('click', () => {
      state.selectedProjectColor = color;
      renderProjectPalette();
    });
    els.projectColorPalette.appendChild(btn);
  }
}

function openProjectModal(group = null) {
  state.editingProjectId = group ? group.id : null;
  state.selectedProjectColor = group ? group.color : GROUP_COLORS[getActiveGroups().length % GROUP_COLORS.length];
  els.projectModalTitle.textContent = group ? '编辑项目' : '新建项目';
  els.projectNameInput.value = group ? group.name : '';
  renderProjectPalette();
  els.projectModal.hidden = false;
  setTimeout(() => els.projectNameInput.focus(), 20);
}

function closeProjectModal() {
  els.projectModal.hidden = true;
}

// ---------- Confirm Destructive Action Modal ----------
function openConfirmModal({
  title = '确认操作',
  targetText = '',
  description = '',
  noticeText = '',
  noticeKind = 'warn',
  confirmLabel = '确认删除',
  onConfirm = null,
}) {
  state.pendingConfirmAction = typeof onConfirm === 'function' ? onConfirm : null;
  els.confirmModalTitle.textContent = title;
  if (targetText) {
    els.confirmModalTarget.hidden = false;
    els.confirmModalTarget.textContent = targetText;
  } else {
    els.confirmModalTarget.hidden = true;
    els.confirmModalTarget.textContent = '';
  }
  els.confirmModalDesc.textContent = description;
  if (noticeText) {
    els.confirmModalNotice.hidden = false;
    els.confirmModalNotice.className = `alert-box ${noticeKind}`;
    els.confirmModalNotice.textContent = noticeText;
  } else {
    els.confirmModalNotice.hidden = true;
    els.confirmModalNotice.textContent = '';
  }
  els.confirmOkBtn.textContent = confirmLabel;
  els.confirmModal.hidden = false;
  // Focus Cancel button by default to prevent accidental Enter confirmation
  setTimeout(() => els.confirmCancelBtn.focus(), 20);
}

function closeConfirmModal() {
  els.confirmModal.hidden = true;
  state.pendingConfirmAction = null;
}

// ---------- WebDAV Config Modal ----------
function setConfigFeedback(msg, type = 'info') {
  if (!msg) {
    els.configFeedback.hidden = true;
    return;
  }
  els.configFeedback.hidden = false;
  els.configFeedback.className = `alert-box ${type}`;
  els.configFeedback.textContent = msg;
}

function applyPresetUI(preset) {
  state.activePreset = preset;
  for (const tab of els.presetTabs) {
    tab.classList.toggle('active', tab.dataset.preset === preset);
  }
  const isLocal = preset === 'local';
  els.webdavFields.hidden = isLocal;
  els.localModeInfo.hidden = !isLocal;
  els.connectSubmitBtn.textContent = isLocal ? '切换为仅本地模式' : '验证并登录同步';

  if (preset === 'jianguoyun' && (!els.cfgBaseUrl.value || !isJianguoyunUrl(els.cfgBaseUrl.value))) {
    els.cfgBaseUrl.value = JIANGUOYUN_BASE_URL;
  } else if (preset === 'custom' && isJianguoyunUrl(els.cfgBaseUrl.value)) {
    els.cfgBaseUrl.value = '';
  }
}

function renderProxySnippet() {
  for (const tab of els.codeTabs) {
    tab.classList.toggle('active', tab.dataset.snippet === state.activeSnippet);
  }
  els.proxyCodeBox.textContent = PROXY_SNIPPETS[state.activeSnippet];
}

function getSelectedStorageMode() {
  const checked = els.storageModeRadios.find((r) => r.checked);
  return checked ? checked.value : 'session';
}

function updateStorageModeUI() {
  const mode = getSelectedStorageMode();
  els.vaultPassphraseField.hidden = mode !== 'encrypted';
}

function openUnlockModal() {
  els.unlockPassphraseInput.value = '';
  els.unlockError.hidden = true;
  els.unlockModal.hidden = false;
  setTimeout(() => els.unlockPassphraseInput.focus(), 20);
}

function closeUnlockModal() {
  els.unlockModal.hidden = true;
}

function openConfigModal() {
  const prefill = state.pendingPrefill;
  const effectiveBaseUrl = prefill?.baseUrl || state.config.baseUrl || JIANGUOYUN_BASE_URL;
  const effectiveProxyUrl = prefill?.proxyUrl || state.config.proxyUrl || '';

  els.cfgBaseUrl.value = effectiveBaseUrl;
  els.cfgFolder.value = state.config.folder ?? DEFAULT_FOLDER;
  els.cfgUsername.value = state.config.username || '';
  els.cfgPassword.value = state.config.password || '';
  els.cfgPassword.type = 'password';
  els.togglePwBtn.textContent = '显示';
  els.cfgProxyUrl.value = effectiveProxyUrl;
  els.cfgVaultPassphrase.value = '';

  const mode = state.config.storageMode || 'session';
  for (const r of els.storageModeRadios) {
    r.checked = r.value === mode;
  }
  updateStorageModeUI();

  // Anti-phishing warning if URL query prefilled an untrusted proxy or base host
  if (prefill && prefill.untrustedHosts.length > 0) {
    els.prefillWarning.hidden = false;
    els.cfgTrustPrefill.checked = false;
    els.prefillWarningText.textContent = `注意：当前网址参数试图将连接目标预填为「${prefill.untrustedHosts.join(' / ')}」。你的网盘账号与应用密码将经由此域名发送，请核对确为你本人信任的服务器再勾选确认。`;
  } else {
    els.prefillWarning.hidden = true;
    els.cfgTrustPrefill.checked = true;
  }

  const preset =
    state.config.mode === 'local' && !prefill?.baseUrl
      ? 'jianguoyun'
      : isJianguoyunUrl(effectiveBaseUrl)
      ? 'jianguoyun'
      : 'custom';
  applyPresetUI(preset);

  els.disconnectBtn.hidden = state.config.mode !== 'webdav';
  setConfigFeedback(
    state.syncStatus === 'error' ? state.syncMessage : '',
    state.syncStatus === 'error' ? 'error' : 'info'
  );
  renderProxySnippet();
  els.configModal.hidden = false;
}

function closeConfigModal() {
  els.configModal.hidden = true;
}

async function handleConfigSubmit(e) {
  e.preventDefault();
  if (state.activePreset === 'local') {
    clearTimeout(state.syncTimer);
    saveConfig({ ...state.config, mode: 'local', password: '', encryptedVault: null });
    state.syncStatus = 'local';
    state.syncMessage = '';
    renderSyncStatus();
    closeConfigModal();
    showToast('已切换为仅本地模式');
    return;
  }

  // Enforce explicit trust confirmation if untrusted query prefill was shown
  if (!els.prefillWarning.hidden && !els.cfgTrustPrefill.checked) {
    setConfigFeedback('请先核对链接预填的域名并勾选确认，或手动清空代理地址。', 'error');
    return;
  }

  const storageMode = getSelectedStorageMode();
  const baseUrl = normalizeBaseUrl(els.cfgBaseUrl.value);
  const proxyUrl = els.cfgProxyUrl.value.trim();

  // Validate URLs to prevent non-HTTPS remote leaks (allow localhost/127.0.0.1 HTTP for local testing)
  if (!extractSafeHost(baseUrl)) {
    setConfigFeedback('WebDAV 地址必须使用 https://（仅本机 127.0.0.1/localhost 允许 http://）。', 'error');
    return;
  }
  if (proxyUrl && !extractSafeHost(proxyUrl)) {
    setConfigFeedback('代理地址必须使用 https://（仅本机 127.0.0.1/localhost 允许 http://）。', 'error');
    return;
  }

  const candidate = {
    mode: 'webdav',
    baseUrl,
    folder: normalizeFolder(els.cfgFolder.value || DEFAULT_FOLDER),
    username: els.cfgUsername.value.trim(),
    password: els.cfgPassword.value,
    proxyUrl,
    storageMode,
    encryptedVault: null,
  };

  if (!candidate.baseUrl || !candidate.username || !candidate.password) {
    setConfigFeedback('请填写服务器地址、账号与应用密码。', 'error');
    return;
  }

  if (storageMode === 'encrypted') {
    const pass = els.cfgVaultPassphrase.value;
    if (!pass || pass.length < MIN_PASSPHRASE_LENGTH) {
      setConfigFeedback(`加密保存模式请设置至少 ${MIN_PASSPHRASE_LENGTH} 位的本地解锁口令。`, 'error');
      return;
    }
    try {
      candidate.encryptedVault = await encryptSecret(candidate.password, pass);
    } catch (encErr) {
      setConfigFeedback(encErr?.message || '本地加密失败。', 'error');
      return;
    }
  }

  els.connectSubmitBtn.disabled = true;
  setConfigFeedback('正在验证账号并检查云端目录…', 'info');

  try {
    const client = new WebDAVClient(candidate);
    const { created } = await client.connectAndEnsureFolder();
    if (proxyUrl) addTrustedHost(proxyUrl);
    addTrustedHost(baseUrl);
    state.pendingPrefill = null;

    saveConfig(candidate);
    saveSyncMeta({ etag: null, lastModified: null, lastSyncedAt: 0 });
    setConfigFeedback(created ? `连接成功，已创建目录 ${candidate.folder}，正在同步…` : '验证通过，正在合并同步…', 'success');

    const ok = await syncWithCloud({ silent: true, forcePull: true });
    if (ok) {
      closeConfigModal();
      showToast(created ? `已登录并创建目录「${candidate.folder}」` : '已登录 WebDAV 并同步完成');
    } else {
      setConfigFeedback(state.syncMessage || '同步失败', 'error');
    }
  } catch (err) {
    setConfigFeedback(err?.message || '连接失败', 'error');
    if (err?.code === 'CORS_BLOCKED') els.proxyGuide.open = true;
  } finally {
    els.connectSubmitBtn.disabled = false;
  }
}

// ---------- Import / Export / Backup Modals & Theme ----------
const ZIP_BACKUP_FORMAT = 'webdav-notes-zip-backup-v1';

function triggerDownload(filename, content, mimeType) {
  const blob = content instanceof Blob ? content : new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function getDefaultTargetGroupId() {
  if (state.route.type === 'project') {
    const g = getGroupById(state.route.groupId);
    if (g && !g.deleted) return g.id;
  }
  if (state.route.type === 'page') {
    const it = getItemById(state.route.itemId);
    if (it && !it.deleted) {
      const g = getGroupById(it.groupId);
      if (g && !g.deleted) return g.id;
    }
  }
  const active = getActiveGroups();
  const inbox = active.find((g) => g.id === DEFAULT_GROUP_ID);
  return (inbox || active[0])?.id || DEFAULT_GROUP_ID;
}

function createProjectRecord(name, preferredColor = null) {
  const now = Date.now();
  const active = getActiveGroups();
  const maxOrder = active.reduce((acc, g) => Math.max(acc, Number.isFinite(g.order) ? g.order : 0), -1);
  const color = preferredColor || GROUP_COLORS[active.length % GROUP_COLORS.length];
  const group = {
    id: generateId('grp'),
    name: String(name || '').trim() || '新建项目',
    color,
    order: maxOrder + 1,
    createdAt: now,
    updatedAt: now,
    deleted: false,
  };
  state.dataset.groups.push(group);
  return group;
}

function findOrCreateProjectByName(rawName) {
  const clean = String(rawName || '').trim();
  if (!clean) return getGroupById(getDefaultTargetGroupId()) || getActiveGroups()[0];
  const lower = clean.toLowerCase();
  const existing = getActiveGroups().find((g) => g.name.trim().toLowerCase() === lower);
  if (existing) return existing;
  return createProjectRecord(clean);
}

function getSelectedRadioValue(name, fallback = '') {
  const checked = document.querySelector(`input[name="${name}"]:checked`);
  return checked ? checked.value : fallback;
}

// ----- 1. Export Markdown Modal -----
function getGroupedActiveNotesForExport() {
  const groups = getActiveGroups();
  const items = getActiveItems();
  const groupIds = new Set(groups.map((g) => g.id));
  const fallbackGroupId = groups[0]?.id || DEFAULT_GROUP_ID;

  const grouped = [];
  for (const g of groups) {
    const list = items
      .filter((it) => (groupIds.has(it.groupId) ? it.groupId === g.id : g.id === fallbackGroupId))
      .sort(compareGroupItems);
    if (list.length > 0) {
      grouped.push({ group: g, items: list });
    }
  }
  return grouped;
}

function getFilteredExportGroups() {
  const allGrouped = getGroupedActiveNotesForExport();
  const filterGroup = state.exportMdFilterGroup || 'all';
  const q = String(state.exportMdSearch || '').trim().toLowerCase();

  const out = [];
  for (const entry of allGrouped) {
    if (filterGroup !== 'all' && entry.group.id !== filterGroup) continue;
    if (!q) {
      out.push(entry);
      continue;
    }
    const groupHit = entry.group.name.toLowerCase().includes(q);
    const matchedItems = groupHit
      ? entry.items
      : entry.items.filter((it) => (it.title || '未命名页面').toLowerCase().includes(q));
    if (matchedItems.length > 0) {
      out.push({ group: entry.group, items: matchedItems });
    }
  }
  return out;
}

function renderExportMdProjectPills() {
  const allGrouped = getGroupedActiveNotesForExport();
  const totalNotes = allGrouped.reduce((acc, g) => acc + g.items.length, 0);
  const totalSelected = state.exportMdSelection.size;

  // Reset filter if previously selected group no longer has notes
  if (
    state.exportMdFilterGroup !== 'all' &&
    !allGrouped.some((entry) => entry.group.id === state.exportMdFilterGroup)
  ) {
    state.exportMdFilterGroup = 'all';
  }

  els.exportMdProjectPills.textContent = '';

  const makePill = ({ id, label, color = null, total, selected }) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `export-pill${state.exportMdFilterGroup === id ? ' active' : ''}`;
    btn.setAttribute('role', 'tab');
    btn.setAttribute('aria-selected', state.exportMdFilterGroup === id ? 'true' : 'false');
    btn.dataset.groupFilter = id;

    if (color) {
      const dot = document.createElement('span');
      dot.className = 'export-group-dot';
      dot.style.backgroundColor = color;
      btn.appendChild(dot);
    }

    const nameSpan = document.createElement('span');
    nameSpan.textContent = label;
    btn.appendChild(nameSpan);

    if (selected > 0) {
      const selBadge = document.createElement('span');
      selBadge.className = 'export-pill-selected';
      selBadge.textContent = String(selected);
      btn.appendChild(selBadge);
    } else {
      const cntSpan = document.createElement('span');
      cntSpan.className = 'export-pill-count';
      cntSpan.textContent = String(total);
      btn.appendChild(cntSpan);
    }

    btn.addEventListener('click', () => {
      state.exportMdFilterGroup = id;
      renderExportMdTree();
      els.exportMdTree.scrollTop = 0;
    });
    return btn;
  };

  els.exportMdProjectPills.appendChild(
    makePill({ id: 'all', label: '全部项目', total: totalNotes, selected: totalSelected })
  );

  for (const { group, items } of allGrouped) {
    const selectedInGroup = items.filter((it) => state.exportMdSelection.has(it.id)).length;
    els.exportMdProjectPills.appendChild(
      makePill({
        id: group.id,
        label: group.name,
        color: group.color || GROUP_COLORS[0],
        total: items.length,
        selected: selectedInGroup,
      })
    );
  }
}

function updateExportMdSummaryUI({ preserveError = false } = {}) {
  const activeItems = getActiveItems();
  const activeIdSet = new Set(activeItems.map((it) => it.id));
  for (const id of Array.from(state.exportMdSelection)) {
    if (!activeIdSet.has(id)) state.exportMdSelection.delete(id);
  }
  const selectedCount = state.exportMdSelection.size;
  const totalCount = activeItems.length;

  els.exportMdCount.textContent = `已选 ${selectedCount} / ${totalCount} 篇`;
  els.exportMdSubmitBtn.disabled = selectedCount === 0 || state.exportInFlight;

  const isFiltered = state.exportMdFilterGroup !== 'all' || Boolean(String(state.exportMdSearch || '').trim());
  els.exportMdSelectVisible.textContent = isFiltered ? '全选当前筛选' : '全选全部';
  els.exportMdSelectNone.disabled = selectedCount === 0;

  const isSingle = selectedCount === 1;
  els.exportMdModeSection.hidden = selectedCount === 0;
  els.exportMdSingleHint.hidden = !isSingle;
  els.exportMdModeCards.hidden = isSingle;

  if (selectedCount === 0) {
    els.exportMdSubmitBtn.textContent = '请选择笔记';
  } else if (isSingle) {
    els.exportMdSubmitBtn.textContent = '导出 .md 文件';
  } else {
    const mode = getSelectedRadioValue('export-md-mode', 'zip');
    els.exportMdSubmitBtn.textContent = mode === 'zip' ? `打包导出 ZIP (${selectedCount} 篇)` : `合并导出 MD (${selectedCount} 篇)`;
  }

  // Sync group header checkboxes (checked + indeterminate) and selected row highlights
  for (const groupEl of els.exportMdTree.querySelectorAll('.export-group')) {
    const groupCb = groupEl.querySelector('.export-group-cb');
    const groupBadge = groupEl.querySelector('.export-group-badge');
    const noteCbs = Array.from(groupEl.querySelectorAll('.export-note-cb'));
    if (!groupCb || noteCbs.length === 0) continue;
    let checkedNum = 0;
    for (const cb of noteCbs) {
      const checked = state.exportMdSelection.has(cb.value);
      cb.checked = checked;
      cb.closest('.export-note-row')?.classList.toggle('is-selected', checked);
      if (checked) checkedNum += 1;
    }
    groupCb.checked = checkedNum === noteCbs.length;
    groupCb.indeterminate = checkedNum > 0 && checkedNum < noteCbs.length;
    if (groupBadge) {
      groupBadge.textContent = checkedNum > 0 ? `已选 ${checkedNum}/${noteCbs.length}` : `${noteCbs.length} 篇`;
    }
  }

  renderExportMdProjectPills();

  if (preserveError) return;

  // Surface notice if selected notes include uncached cloud bodies
  const uncachedSelected = activeItems.filter(
    (it) => state.exportMdSelection.has(it.id) && it.contentLoaded === false
  ).length;
  if (uncachedSelected > 0) {
    els.exportMdNotice.hidden = false;
    els.exportMdNotice.className = isWebDAVReady() ? 'alert-box info' : 'alert-box warn';
    els.exportMdNotice.textContent = isWebDAVReady()
      ? `所选笔记中有 ${uncachedSelected} 篇正文位于云端，导出前将自动拉取完整内容。`
      : `所选笔记中有 ${uncachedSelected} 篇正文尚未缓存到本地，请先联网并连接云端后再导出。`;
  } else {
    els.exportMdNotice.hidden = true;
  }
}

function renderExportMdTree({ preserveError = false } = {}) {
  const allGrouped = getGroupedActiveNotesForExport();
  if (
    state.exportMdFilterGroup !== 'all' &&
    !allGrouped.some((entry) => entry.group.id === state.exportMdFilterGroup)
  ) {
    state.exportMdFilterGroup = 'all';
  }
  const filteredGroups = getFilteredExportGroups();
  const hasSearch = Boolean(String(state.exportMdSearch || '').trim());
  const singleGroupView = state.exportMdFilterGroup !== 'all';

  els.exportMdTree.textContent = '';

  if (filteredGroups.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'export-tree-empty';
    empty.textContent = hasSearch ? '未找到匹配的笔记，请尝试其他关键词。' : '当前没有可导出的活跃笔记。';
    els.exportMdTree.appendChild(empty);
    updateExportMdSummaryUI({ preserveError });
    return;
  }

  for (const { group, items } of filteredGroups) {
    const collapsed = !hasSearch && !singleGroupView && state.exportMdCollapsedGroups.has(group.id);
    const groupBox = document.createElement('div');
    groupBox.className = `export-group${collapsed ? ' is-collapsed' : ''}`;

    const head = document.createElement('div');
    head.className = 'export-group-head';

    const groupCb = document.createElement('input');
    groupCb.type = 'checkbox';
    groupCb.className = 'export-group-cb';
    groupCb.setAttribute('aria-label', `全选项目 ${group.name}`);
    groupCb.addEventListener('change', () => {
      for (const it of items) {
        if (groupCb.checked) state.exportMdSelection.add(it.id);
        else state.exportMdSelection.delete(it.id);
      }
      updateExportMdSummaryUI();
    });

    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = 'export-group-toggle';
    toggleBtn.setAttribute('aria-expanded', collapsed ? 'false' : 'true');

    const caret = document.createElement('span');
    caret.className = 'export-group-caret';
    caret.textContent = collapsed ? '▸' : '▾';

    const dot = document.createElement('span');
    dot.className = 'export-group-dot';
    dot.style.backgroundColor = group.color || GROUP_COLORS[0];

    const gName = document.createElement('span');
    gName.className = 'export-group-name';
    gName.textContent = group.name;

    const badge = document.createElement('span');
    badge.className = 'export-group-badge';
    badge.textContent = `${items.length} 篇`;

    toggleBtn.append(caret, dot, gName, badge);
    toggleBtn.addEventListener('click', () => {
      if (singleGroupView || hasSearch) return;
      if (state.exportMdCollapsedGroups.has(group.id)) {
        state.exportMdCollapsedGroups.delete(group.id);
        groupBox.classList.remove('is-collapsed');
        caret.textContent = '▾';
        toggleBtn.setAttribute('aria-expanded', 'true');
      } else {
        state.exportMdCollapsedGroups.add(group.id);
        groupBox.classList.add('is-collapsed');
        caret.textContent = '▸';
        toggleBtn.setAttribute('aria-expanded', 'false');
      }
    });

    head.append(groupCb, toggleBtn);

    const listEl = document.createElement('div');
    listEl.className = 'export-group-list';

    for (const it of items) {
      const row = document.createElement('label');
      row.className = 'export-note-row';

      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.className = 'export-note-cb';
      cb.value = it.id;
      cb.checked = state.exportMdSelection.has(it.id);
      cb.addEventListener('change', () => {
        if (cb.checked) state.exportMdSelection.add(it.id);
        else state.exportMdSelection.delete(it.id);
        updateExportMdSummaryUI();
      });

      const icon = document.createElement('span');
      icon.className = 'export-note-icon';
      icon.textContent = it.icon || DEFAULT_PAGE_ICON;

      const title = document.createElement('span');
      title.className = 'export-note-title';
      title.textContent = it.title || '未命名页面';

      const meta = document.createElement('span');
      meta.className = 'export-note-meta';
      if (it.contentLoaded === false) {
        const tag = document.createElement('span');
        tag.className = 'export-cloud-tag';
        tag.textContent = '云端';
        meta.appendChild(tag);
      }
      const len = it.contentLoaded === false ? (it.contentLength || 0) : (it.content || '').length;
      const lenSpan = document.createElement('span');
      lenSpan.textContent = `${len} 字`;
      meta.appendChild(lenSpan);

      row.append(cb, icon, title, meta);
      listEl.appendChild(row);
    }

    groupBox.append(head, listEl);
    els.exportMdTree.appendChild(groupBox);
  }

  updateExportMdSummaryUI({ preserveError });
}

function openExportMdModal() {
  const activeItems = getActiveItems();
  const currentPage =
    state.route.type === 'page'
      ? activeItems.find((it) => it.id === state.route.itemId) || null
      : null;

  // Never auto-select all notes: select only the current page if viewing one, otherwise start clean (0 selected)
  state.exportMdSelection = currentPage ? new Set([currentPage.id]) : new Set();
  state.exportMdSearch = '';
  state.exportMdCollapsedGroups = new Set();
  els.exportMdSearch.value = '';

  // Focus the active project tab when viewing a project or page; otherwise show all projects
  if (currentPage) {
    state.exportMdFilterGroup = currentPage.groupId || 'all';
  } else if (state.route.type === 'project' && state.route.groupId) {
    state.exportMdFilterGroup = state.route.groupId;
  } else {
    state.exportMdFilterGroup = 'all';
  }

  els.exportMdSelectCurrent.hidden = !currentPage;

  const zipRadio = document.querySelector('input[name="export-md-mode"][value="zip"]');
  if (zipRadio) zipRadio.checked = true;

  renderExportMdTree();
  els.exportMdTree.scrollTop = 0;
  els.exportMdModal.hidden = false;
  els.workspace.classList.remove('mobile-sidebar-open');
}

function closeExportMdModal() {
  if (state.exportInFlight) return;
  els.exportMdModal.hidden = true;
}

async function runExportMd() {
  if (state.exportInFlight) return;
  const selectedIds = Array.from(state.exportMdSelection);
  if (selectedIds.length === 0) return;

  state.exportInFlight = true;
  els.exportMdSubmitBtn.disabled = true;
  let hadError = false;
  try {
    const missingCount = getActiveItems().filter(
      (it) => state.exportMdSelection.has(it.id) && it.contentLoaded === false
    ).length;
    if (missingCount > 0) {
      els.exportMdSubmitBtn.textContent = `正在拉取正文 (${missingCount})…`;
      const loadRes = await ensureBodiesLoadedForIds(selectedIds);
      if (!loadRes.ok) {
        hadError = true;
        els.exportMdNotice.hidden = false;
        els.exportMdNotice.className = 'alert-box error';
        els.exportMdNotice.textContent = loadRes.offline
          ? `有 ${loadRes.missingCount} 篇所选笔记尚未缓存到本地，请先联网并连接云端后再导出。`
          : `有 ${loadRes.missingCount} 篇正文未能拉取，Markdown 导出不完整已取消，请联网后重试。`;
        showToast(`有 ${loadRes.missingCount} 篇正文未能拉取，Markdown 导出不完整已取消，请联网后重试`, { duration: 6000 });
        renderExportMdTree({ preserveError: true });
        return;
      }
    }

    const selectedItems = getActiveItems().filter((it) => state.exportMdSelection.has(it.id));
    if (selectedItems.length === 0) return;
    const stamp = new Date().toISOString().slice(0, 10);

    if (selectedItems.length === 1) {
      const only = selectedItems[0];
      const fname = `${sanitizePathSegment(only.title || '未命名页面', 'note')}.md`;
      triggerDownload(fname, only.content ?? '', 'text/markdown;charset=utf-8');
      els.exportMdModal.hidden = true;
      showToast(`已导出 ${fname}`);
      return;
    }

    const mode = getSelectedRadioValue('export-md-mode', 'zip');
    if (mode === 'single') {
      const subDataset = {
        ...state.dataset,
        groups: getActiveGroups(),
        items: selectedItems,
      };
      triggerDownload(
        `webdav-notes-${stamp}.md`,
        exportDatasetToMarkdown(subDataset),
        'text/markdown;charset=utf-8'
      );
      els.exportMdModal.hidden = true;
      showToast(`已合并导出 ${selectedItems.length} 篇 Markdown`);
      return;
    }

    els.exportMdSubmitBtn.textContent = '正在打包 ZIP…';
    const groupsById = new Map(getActiveGroups().map((g) => [g.id, g]));
    const fallbackGroup = getActiveGroups()[0] || { name: '快速记录' };
    const usedPaths = new Set();
    const entries = [];
    for (const it of selectedItems) {
      const g = groupsById.get(it.groupId) || fallbackGroup;
      const folder = sanitizePathSegment(g.name, '未分类');
      const filePath = allocateUniqueZipPath(usedPaths, folder, it.title || '未命名页面', '.md');
      entries.push({
        path: filePath,
        content: it.content ?? '',
        mtime: it.updatedAt || Date.now(),
      });
    }
    const zipBlob = await createZipBlob(entries);
    triggerDownload(`webdav-notes-md-${stamp}.zip`, zipBlob, 'application/zip');
    els.exportMdModal.hidden = true;
    showToast(`已打包导出 ${selectedItems.length} 篇 Markdown (.zip)`);
  } catch (err) {
    hadError = true;
    els.exportMdNotice.hidden = false;
    els.exportMdNotice.className = 'alert-box error';
    els.exportMdNotice.textContent = err?.message || '导出失败，请稍后重试';
  } finally {
    state.exportInFlight = false;
    updateExportMdSummaryUI({ preserveError: hadError });
  }
}

// ----- 2. Full Backup Modal -----
function refreshBackupModalStats({ preserveError = false } = {}) {
  const groups = getActiveGroups();
  const activeItems = getActiveItems();
  const cachedCount = activeItems.filter((it) => it.contentLoaded !== false).length;
  const missingCount = activeItems.length - cachedCount;

  els.backupStatProjects.textContent = String(groups.length);
  els.backupStatNotes.textContent = String(activeItems.length);
  els.backupStatCached.textContent = `${cachedCount}/${activeItems.length}`;
  if (!preserveError) els.backupError.hidden = true;

  if (missingCount > 0) {
    els.backupCacheNotice.hidden = false;
    els.backupCacheNotice.className = isWebDAVReady() ? 'alert-box info' : 'alert-box warn';
    els.backupCacheNotice.textContent = isWebDAVReady()
      ? `尚有 ${missingCount} 篇正文位于云端，点击「开始备份」后会自动拉取完整正文再打包。`
      : `尚有 ${missingCount} 篇正文尚未缓存到本地，离线状态下无法生成完整备份，请先联网并连接云端。`;
  } else {
    els.backupCacheNotice.hidden = true;
  }
}

function openBackupModal() {
  const zipRadio = document.querySelector('input[name="backup-format"][value="zip"]');
  if (zipRadio) zipRadio.checked = true;
  refreshBackupModalStats();
  els.backupModal.hidden = false;
  els.workspace.classList.remove('mobile-sidebar-open');
}

function closeBackupModal() {
  if (state.exportInFlight) return;
  els.backupModal.hidden = true;
}

async function buildFullBackupZipBlob(stamp) {
  const rootDir = `webdav-notes-backup-${stamp}`;
  const activeGroups = getActiveGroups();
  const groupsById = new Map(activeGroups.map((g) => [g.id, g]));
  const fallbackGroup = activeGroups[0] || { id: DEFAULT_GROUP_ID, name: '快速记录' };

  const usedPaths = new Set();
  const entries = [];
  const manifestItems = [];

  for (const it of state.dataset.items) {
    if (it.deleted) {
      manifestItems.push({
        id: it.id,
        groupId: it.groupId,
        title: it.title || '',
        createdAt: it.createdAt,
        updatedAt: it.updatedAt,
        deleted: true,
        bodyCleaned: Boolean(it.bodyCleaned),
      });
      continue;
    }
    const g = groupsById.get(it.groupId) || fallbackGroup;
    const folder = sanitizePathSegment(g.name, '未分类');
    const relPath = allocateUniqueZipPath(usedPaths, `projects/${folder}`, it.title || '未命名页面', '.md');
    const content = it.content ?? '';
    entries.push({
      path: `${rootDir}/${relPath}`,
      content,
      mtime: it.updatedAt || Date.now(),
    });
    manifestItems.push({
      id: it.id,
      groupId: it.groupId,
      icon: it.icon || DEFAULT_PAGE_ICON,
      tags: Array.isArray(it.tags) ? [...it.tags] : [],
      title: it.title || '',
      isTodo: Boolean(it.isTodo),
      done: Boolean(it.done),
      pinned: Boolean(it.pinned),
      order: Number.isFinite(it.order) ? it.order : null,
      createdAt: it.createdAt,
      updatedAt: it.updatedAt,
      deleted: false,
      contentHash: computeContentHash(content),
      contentLength: content.length,
      filePath: relPath,
    });
  }

  const activeCount = manifestItems.filter((it) => !it.deleted).length;
  const manifest = {
    format: ZIP_BACKUP_FORMAT,
    version: 3,
    exportedAt: new Date().toISOString(),
    groups: state.dataset.groups,
    items: manifestItems,
  };

  const readme = [
    'WebDAV Notes 完整备份包',
    '========================',
    `导出时间：${manifest.exportedAt}`,
    `包含内容：${activeGroups.length} 个项目，${activeCount} 篇活跃 Markdown 笔记`,
    '',
    '目录说明：',
    '- projects/<项目名>/*.md  每篇笔记的独立 UTF-8 Markdown 文件，可直接阅读或导入 Obsidian 等工具',
    '- manifest.json           项目颜色/顺序、笔记标签、星标与时间戳索引（用于一键无损恢复回 WebDAV Notes）',
    '',
    '恢复方式：打开 WebDAV Notes 左下角「导入」，直接选择本 .zip 压缩包即可。',
    '',
  ].join('\n');

  entries.unshift(
    { path: `${rootDir}/README.txt`, content: readme, mtime: Date.now() },
    { path: `${rootDir}/manifest.json`, content: JSON.stringify(manifest, null, 2), mtime: Date.now() }
  );

  return createZipBlob(entries);
}

async function runFullBackup() {
  if (state.exportInFlight) return;
  state.exportInFlight = true;
  els.backupSubmitBtn.disabled = true;
  els.backupError.hidden = true;
  const format = getSelectedRadioValue('backup-format', 'zip');
  const kindLabel = format === 'zip' ? 'ZIP 完整备份' : 'JSON 备份';

  try {
    const activeIds = getActiveItems().map((it) => it.id);
    const missingCount = getActiveItems().filter((it) => it.contentLoaded === false).length;
    if (missingCount > 0) {
      els.backupSubmitBtn.textContent = `正在拉取正文 (${missingCount})…`;
      const loadRes = await ensureBodiesLoadedForIds(activeIds);
      if (!loadRes.ok) {
        const errMsg = loadRes.offline
          ? `有 ${loadRes.missingCount} 篇笔记正文尚未缓存到本地，无法生成完整${kindLabel}，请先联网并连接云端后重试`
          : `有 ${loadRes.missingCount} 篇正文未能拉取，${kindLabel}不完整已取消，请联网后重试`;
        els.backupError.textContent = errMsg;
        els.backupError.hidden = false;
        showToast(errMsg, { duration: 6000 });
        refreshBackupModalStats({ preserveError: true });
        return;
      }
    }

    const stamp = new Date().toISOString().slice(0, 10);
    if (format === 'zip') {
      els.backupSubmitBtn.textContent = '正在打包 ZIP…';
      const zipBlob = await buildFullBackupZipBlob(stamp);
      triggerDownload(`webdav-notes-backup-${stamp}.zip`, zipBlob, 'application/zip');
      els.backupModal.hidden = true;
      showToast(`已导出完整 ZIP 备份（${activeIds.length} 篇笔记）`);
    } else {
      triggerDownload(
        `webdav-notes-backup-${stamp}.json`,
        JSON.stringify(state.dataset, null, 2),
        'application/json;charset=utf-8'
      );
      els.backupModal.hidden = true;
      showToast(`已导出 JSON 备份（${activeIds.length} 篇笔记）`);
    }
  } catch (err) {
    els.backupError.textContent = err?.message || '备份失败，请稍后重试';
    els.backupError.hidden = false;
  } finally {
    state.exportInFlight = false;
    els.backupSubmitBtn.disabled = false;
    els.backupSubmitBtn.textContent = '开始备份';
  }
}

// ----- 3. Import Notes / Backup Modal -----
function populateImportProjectSelect() {
  const activeGroups = getActiveGroups();
  const defaultId = getDefaultTargetGroupId();
  els.importProjectSelect.textContent = '';
  for (const g of activeGroups) {
    const opt = document.createElement('option');
    opt.value = g.id;
    opt.textContent = g.name;
    if (g.id === defaultId) opt.selected = true;
    els.importProjectSelect.appendChild(opt);
  }
}

function resetImportModalState() {
  state.importDraft = null;
  els.importFileInput.value = '';
  els.importPreviewCard.hidden = true;
  els.importTargetSection.hidden = true;
  els.importStrategyField.hidden = true;
  els.importStrategyCards.textContent = '';
  els.importDestBox.hidden = true;
  els.importError.hidden = true;
  els.importSubmitBtn.disabled = true;
  els.importSubmitBtn.textContent = '确认导入';
  els.importNewProjectInput.value = '';
  const existingRadio = document.querySelector('input[name="import-dest-type"][value="existing"]');
  if (existingRadio) existingRadio.checked = true;
  els.importExistingWrap.hidden = false;
  els.importNewWrap.hidden = true;
}

function openImportModal() {
  resetImportModalState();
  populateImportProjectSelect();
  els.importModal.hidden = false;
  els.workspace.classList.remove('mobile-sidebar-open');
}

function closeImportModal() {
  if (state.importInFlight) return;
  els.importModal.hidden = true;
}

function updateImportDestVisibility() {
  const draft = state.importDraft;
  if (!draft) {
    els.importTargetSection.hidden = true;
    els.importSubmitBtn.disabled = true;
    return;
  }

  els.importTargetSection.hidden = false;
  let needDest = false;
  if (draft.kind === 'md-files') {
    needDest = true;
  } else if (draft.kind === 'zip-backup' || draft.kind === 'json-backup') {
    needDest = getSelectedRadioValue('import-strategy', 'merge') === 'target';
  } else if (draft.kind === 'zip-plain') {
    needDest = !draft.hasSubfolders || getSelectedRadioValue('import-strategy', 'folders') === 'target';
  }

  els.importDestBox.hidden = !needDest;
  if (needDest) {
    const destType = getSelectedRadioValue('import-dest-type', 'existing');
    els.importExistingWrap.hidden = destType !== 'existing';
    els.importNewWrap.hidden = destType !== 'new';
  }
  els.importSubmitBtn.disabled = state.importInFlight;
}

function renderImportStrategyCards(options) {
  els.importStrategyCards.textContent = '';
  if (!options || options.length === 0) {
    els.importStrategyField.hidden = true;
    return;
  }
  els.importStrategyField.hidden = false;
  options.forEach((opt, idx) => {
    const label = document.createElement('label');
    label.className = 'choice-card';
    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'import-strategy';
    radio.value = opt.value;
    radio.checked = idx === 0;
    radio.addEventListener('change', updateImportDestVisibility);

    const body = document.createElement('span');
    body.className = 'choice-card-body';
    const title = document.createElement('strong');
    title.textContent = opt.title;
    const desc = document.createElement('span');
    desc.textContent = opt.desc;
    body.append(title, desc);

    label.append(radio, body);
    els.importStrategyCards.appendChild(label);
  });
}

function renderImportDraftUI() {
  const draft = state.importDraft;
  if (!draft) {
    resetImportModalState();
    return;
  }
  els.importError.hidden = true;
  els.importPreviewCard.hidden = false;
  els.importPreviewList.textContent = '';

  const previewRows = [];
  if (draft.kind === 'md-files') {
    els.importKindBadge.textContent = 'Markdown';
    els.importSummaryText.textContent = `已选择 ${draft.files.length} 个 Markdown 文件`;
    for (const f of draft.files.slice(0, 6)) {
      previewRows.push({ name: f.title, meta: `${f.chars} 字` });
    }
    if (draft.files.length > 6) {
      previewRows.push({ name: `… 以及其余 ${draft.files.length - 6} 个文件`, meta: '' });
    }
    renderImportStrategyCards([]);
  } else if (draft.kind === 'zip-backup' || draft.kind === 'json-backup') {
    els.importKindBadge.textContent = draft.kind === 'zip-backup' ? 'ZIP 备份' : 'JSON 备份';
    els.importSummaryText.textContent = `${draft.fileName} · ${draft.groupCount} 个项目 · ${draft.noteCount} 篇笔记`;
    for (const row of draft.previewRows.slice(0, 6)) {
      previewRows.push(row);
    }
    if (draft.noteCount > 6) {
      previewRows.push({ name: `… 共 ${draft.noteCount} 篇活跃笔记`, meta: '' });
    }
    renderImportStrategyCards([
      {
        value: 'merge',
        title: '按原项目结构合并还原（推荐）',
        desc: '保留原有项目分类、颜色、标签与置顶，与当前数据智能合并，不覆盖无关笔记。',
      },
      {
        value: 'target',
        title: '全部作为新笔记导入到指定项目',
        desc: '忽略原项目归属，把包内所有活跃笔记复制到你选择的项目中。',
      },
    ]);
  } else if (draft.kind === 'zip-plain') {
    els.importKindBadge.textContent = 'ZIP 笔记包';
    els.importSummaryText.textContent = `${draft.fileName} · 发现 ${draft.files.length} 个 Markdown 文件`;
    for (const f of draft.files.slice(0, 6)) {
      previewRows.push({
        name: f.folder ? `${f.folder} / ${f.title}` : f.title,
        meta: `${f.chars} 字`,
      });
    }
    if (draft.files.length > 6) {
      previewRows.push({ name: `… 共 ${draft.files.length} 个 Markdown 文件`, meta: '' });
    }
    if (draft.hasSubfolders) {
      renderImportStrategyCards([
        {
          value: 'folders',
          title: '按压缩包内子文件夹自动匹配/创建项目（推荐）',
          desc: '每个子目录对应一个同名项目，不存在的项目将自动新建。',
        },
        {
          value: 'target',
          title: '全部导入到同一个指定项目',
          desc: '将压缩包内的全部 Markdown 文件统一放入指定项目。',
        },
      ]);
    } else {
      renderImportStrategyCards([]);
    }
  }

  for (const row of previewRows) {
    const li = document.createElement('li');
    const nameSpan = document.createElement('span');
    nameSpan.className = 'import-preview-name';
    nameSpan.textContent = row.name;
    const metaSpan = document.createElement('span');
    metaSpan.className = 'import-preview-meta';
    metaSpan.textContent = row.meta;
    li.append(nameSpan, metaSpan);
    els.importPreviewList.appendChild(li);
  }

  updateImportDestVisibility();
}

function stripMdExt(filename) {
  return String(filename || '')
    .replace(/\.(markdown|md|txt)$/i, '')
    .trim() || '未命名导入';
}

function stripCommonTopFolder(paths) {
  if (paths.length === 0) return '';
  const firstSegs = paths.map((p) => {
    const parts = p.split('/');
    return parts.length > 1 ? parts[0] : '';
  });
  if (!firstSegs[0]) return '';
  const candidate = firstSegs[0];
  if (firstSegs.every((s) => s === candidate)) {
    return `${candidate}/`;
  }
  return '';
}

async function parseZipImportFile(file) {
  const buf = await file.arrayBuffer();
  const entries = await parseZipArrayBuffer(buf);
  if (entries.size === 0) {
    throw new Error('ZIP 压缩包为空，未找到可导入的文件');
  }

  // Detect WebDAV Notes manifest.json (at root or inside single wrapper directory)
  let manifestPath = null;
  for (const p of entries.keys()) {
    const parts = p.split('/');
    if (parts[parts.length - 1].toLowerCase() === 'manifest.json' && parts.length <= 2) {
      manifestPath = p;
      break;
    }
  }

  if (manifestPath) {
    const manifestDir = manifestPath.includes('/')
      ? manifestPath.slice(0, manifestPath.lastIndexOf('/') + 1)
      : '';
    let manifest = null;
    try {
      manifest = JSON.parse(decodeUtf8Bytes(entries.get(manifestPath)));
    } catch {
      manifest = null;
    }
    if (manifest && Array.isArray(manifest.groups) && Array.isArray(manifest.items)) {
      const hydratedItems = manifest.items.map((it) => {
        if (it.deleted) return it;
        let content = typeof it.content === 'string' ? it.content : '';
        if (it.filePath) {
          const cleanRel = String(it.filePath).replace(/^\/+/, '');
          const exactBytes = entries.get(`${manifestDir}${cleanRel}`) || entries.get(cleanRel);
          if (exactBytes) {
            content = decodeUtf8Bytes(exactBytes);
          }
        }
        return { ...it, content };
      });
      const ds = normalizeDataset({
        version: manifest.version || 3,
        groups: manifest.groups,
        items: hydratedItems,
      });
      const activeGroups = ds.groups.filter((g) => !g.deleted);
      const activeItems = ds.items.filter((it) => !it.deleted);
      const groupMap = new Map(activeGroups.map((g) => [g.id, g.name]));
      return {
        kind: 'zip-backup',
        fileName: file.name,
        dataset: ds,
        groupCount: activeGroups.length,
        noteCount: activeItems.length,
        previewRows: activeItems.map((it) => ({
          name: `${groupMap.get(it.groupId) || '快速记录'} / ${it.title || '未命名页面'}`,
          meta: `${(it.content || '').length} 字`,
        })),
      };
    }
  }

  // Otherwise treat as a plain Markdown ZIP archive (e.g. Obsidian vault or exported folder)
  const mdPaths = Array.from(entries.keys()).filter((p) => /\.(md|markdown|txt)$/i.test(p) && !/(^|\/)readme\.txt$/i.test(p));
  if (mdPaths.length === 0) {
    throw new Error('该 ZIP 中未找到任何 .md / .markdown 文件或 manifest.json 备份索引');
  }
  const commonPrefix = stripCommonTopFolder(mdPaths);
  const files = mdPaths.map((p) => {
    const rel = commonPrefix && p.startsWith(commonPrefix) ? p.slice(commonPrefix.length) : p;
    const parts = rel.split('/');
    const baseName = parts[parts.length - 1];
    const folder = parts.length > 1 ? parts[0] : '';
    const content = decodeUtf8Bytes(entries.get(p));
    return {
      path: rel,
      folder,
      title: stripMdExt(baseName),
      content,
      chars: content.length,
    };
  });
  const hasSubfolders = files.some((f) => Boolean(f.folder));
  return {
    kind: 'zip-plain',
    fileName: file.name,
    files,
    hasSubfolders,
  };
}

async function handleImportFileList(fileList) {
  const files = Array.from(fileList || []);
  if (files.length === 0) return;

  els.importError.hidden = true;
  try {
    const lowerNames = files.map((f) => f.name.toLowerCase());
    const hasArchiveOrJson = lowerNames.some((n) => n.endsWith('.zip') || n.endsWith('.json'));

    if (files.length > 1 && hasArchiveOrJson) {
      throw new Error('一次只能导入单个 .zip / .json 备份包，或多个 .md 文件，请分开选择');
    }

    if (files.length === 1 && lowerNames[0].endsWith('.zip')) {
      state.importDraft = await parseZipImportFile(files[0]);
      renderImportDraftUI();
      return;
    }

    if (files.length === 1 && lowerNames[0].endsWith('.json')) {
      const parsed = JSON.parse(await files[0].text());
      if (!parsed || (!Array.isArray(parsed.items) && !Array.isArray(parsed.groups))) {
        throw new Error('JSON 文件缺少有效的 notes / groups 结构');
      }
      const ds = normalizeDataset(parsed);
      const activeGroups = ds.groups.filter((g) => !g.deleted);
      const activeItems = ds.items.filter((it) => !it.deleted);
      const groupMap = new Map(activeGroups.map((g) => [g.id, g.name]));
      state.importDraft = {
        kind: 'json-backup',
        fileName: files[0].name,
        dataset: ds,
        groupCount: activeGroups.length,
        noteCount: activeItems.length,
        previewRows: activeItems.map((it) => ({
          name: `${groupMap.get(it.groupId) || '快速记录'} / ${it.title || '未命名页面'}`,
          meta: `${(it.content || '').length} 字`,
        })),
      };
      renderImportDraftUI();
      return;
    }

    const mdFiles = [];
    for (const f of files) {
      if (!/\.(md|markdown|txt)$/i.test(f.name)) {
        throw new Error(`不支持的文件格式：${f.name}（仅支持 .md / .markdown / .txt / .zip / .json）`);
      }
      const content = await f.text();
      mdFiles.push({
        name: f.name,
        title: stripMdExt(f.name),
        content,
        chars: content.length,
      });
    }
    state.importDraft = { kind: 'md-files', files: mdFiles };
    renderImportDraftUI();
  } catch (err) {
    state.importDraft = null;
    els.importPreviewCard.hidden = true;
    els.importTargetSection.hidden = true;
    els.importSubmitBtn.disabled = true;
    els.importError.textContent = err?.message || '解析导入文件失败';
    els.importError.hidden = false;
  }
}

function resolveChosenTargetGroup() {
  const destType = getSelectedRadioValue('import-dest-type', 'existing');
  if (destType === 'new') {
    const newName = els.importNewProjectInput.value.trim();
    if (!newName) {
      throw new Error('请输入新项目名称');
    }
    return findOrCreateProjectByName(newName);
  }
  const selectedId = els.importProjectSelect.value;
  return getGroupById(selectedId) || getGroupById(getDefaultTargetGroupId()) || getActiveGroups()[0];
}

function appendImportedNoteToGroup(groupId, { title, content, icon = DEFAULT_PAGE_ICON, tags = [], pinned = false }) {
  const now = Date.now();
  const item = refreshItemContentFields(
    {
      id: generateId('note'),
      groupId,
      icon: icon || DEFAULT_PAGE_ICON,
      tags: Array.isArray(tags) ? [...tags] : [],
      title: title || '未命名导入',
      content: '',
      isTodo: false,
      done: false,
      pinned: Boolean(pinned),
      order: getNextTopOrderForGroup(groupId),
      createdAt: now,
      updatedAt: now,
      deleted: false,
    },
    content ?? '',
    now
  );
  state.dataset.items.unshift(item);
  state.collapsedProjects.delete(groupId);
  return item;
}

async function runImport() {
  const draft = state.importDraft;
  if (!draft || state.importInFlight) return;

  state.importInFlight = true;
  els.importSubmitBtn.disabled = true;
  els.importError.hidden = true;
  try {
    if (draft.kind === 'md-files') {
      const targetGroup = resolveChosenTargetGroup();
      const created = [];
      for (let i = draft.files.length - 1; i >= 0; i -= 1) {
        const f = draft.files[i];
        created.push(appendImportedNoteToGroup(targetGroup.id, { title: f.title, content: f.content }));
      }
      const createdIds = created.map((it) => it.id);
      markLocalChanged({ dirtyBodyIds: createdIds });
      els.importModal.hidden = true;
      if (created.length === 1) {
        navigate({ type: 'page', itemId: created[0].id });
      } else {
        navigate({ type: 'project', groupId: targetGroup.id });
      }
      showToast(`已导入 ${created.length} 篇笔记到「${targetGroup.name}」`);
      return;
    }

    if (draft.kind === 'zip-backup' || draft.kind === 'json-backup') {
      const activeImportItems = (draft.dataset?.items || []).filter((it) => !it.deleted);
      const activeImportGroups = (draft.dataset?.groups || []).filter((g) => !g.deleted);
      if (activeImportItems.length === 0 && activeImportGroups.length === 0) {
        throw new Error('该备份文件中不包含可导入的笔记或项目');
      }
      const strategy = getSelectedRadioValue('import-strategy', 'merge');
      if (strategy === 'merge') {
        const { dataset } = mergeDatasets(state.dataset, draft.dataset);
        state.dataset = dataset;
        markLocalChanged({ dirtyBodyIds: null });
        els.importModal.hidden = true;
        renderAll();
        showToast(`已按原项目结构合并恢复备份（${draft.noteCount} 篇笔记）`);
      } else {
        const targetGroup = resolveChosenTargetGroup();
        const activeItems = draft.dataset.items.filter((it) => !it.deleted);
        const createdIds = [];
        for (let i = activeItems.length - 1; i >= 0; i -= 1) {
          const src = activeItems[i];
          const item = appendImportedNoteToGroup(targetGroup.id, {
            title: src.title || '未命名导入',
            content: src.content ?? '',
            icon: src.icon,
            tags: src.tags,
            pinned: src.pinned,
          });
          createdIds.push(item.id);
        }
        markLocalChanged({ dirtyBodyIds: createdIds });
        els.importModal.hidden = true;
        navigate({ type: 'project', groupId: targetGroup.id });
        showToast(`已将 ${createdIds.length} 篇笔记导入到「${targetGroup.name}」`);
      }
      return;
    }

    if (draft.kind === 'zip-plain') {
      const strategy = draft.hasSubfolders ? getSelectedRadioValue('import-strategy', 'folders') : 'target';
      const createdIds = [];
      let firstGroupId = null;

      if (strategy === 'folders') {
        const defaultGroup = getGroupById(getDefaultTargetGroupId()) || getActiveGroups()[0];
        for (let i = draft.files.length - 1; i >= 0; i -= 1) {
          const f = draft.files[i];
          const group = f.folder ? findOrCreateProjectByName(f.folder) : defaultGroup;
          if (!firstGroupId) firstGroupId = group.id;
          const item = appendImportedNoteToGroup(group.id, { title: f.title, content: f.content });
          createdIds.push(item.id);
        }
        markLocalChanged({ dirtyBodyIds: createdIds });
        els.importModal.hidden = true;
        if (firstGroupId) navigate({ type: 'project', groupId: firstGroupId });
        else renderAll();
        showToast(`已按文件夹归类导入 ${createdIds.length} 篇 Markdown`);
      } else {
        const targetGroup = resolveChosenTargetGroup();
        for (let i = draft.files.length - 1; i >= 0; i -= 1) {
          const f = draft.files[i];
          const item = appendImportedNoteToGroup(targetGroup.id, { title: f.title, content: f.content });
          createdIds.push(item.id);
        }
        markLocalChanged({ dirtyBodyIds: createdIds });
        els.importModal.hidden = true;
        navigate({ type: 'project', groupId: targetGroup.id });
        showToast(`已导入 ${createdIds.length} 篇笔记到「${targetGroup.name}」`);
      }
    }
  } catch (err) {
    els.importError.textContent = err?.message || '导入失败，请检查文件或目标项目';
    els.importError.hidden = false;
  } finally {
    state.importInFlight = false;
    updateImportDestVisibility();
  }
}

function toggleTheme() {
  const isDark = document.documentElement.dataset.theme === 'dark';
  const next = isDark ? 'light' : 'dark';
  if (next === 'dark') document.documentElement.dataset.theme = 'dark';
  else delete document.documentElement.dataset.theme;
  try {
    localStorage.setItem(STORAGE_KEYS.SITE_THEME, next);
  } catch {}
  closeMermaidLightbox();
  hydrateMermaidBlocks(els.canvasScroll, { forceRerender: true });
}

function toggleSidebar() {
  if (window.innerWidth <= 860) {
    els.workspace.classList.toggle('mobile-sidebar-open');
  } else {
    els.workspace.classList.toggle('sidebar-collapsed');
  }
}

// ---------- Bind Events ----------
function bindEvents() {
  els.sidebarToggleBtn.addEventListener('click', toggleSidebar);
  els.sidebarBackdrop.addEventListener('click', () => els.workspace.classList.remove('mobile-sidebar-open'));
  els.quickSearchBtn.addEventListener('click', openSwitcher);
  els.newProjectBtn.addEventListener('click', () => openProjectModal(null));
  els.connectionBtn.addEventListener('click', () => {
    if (needsUnlock()) openUnlockModal();
    else openConfigModal();
  });
  els.syncNowBtn.addEventListener('click', () => syncWithCloud({ silent: false, forcePull: true }));
  els.themeToggleBtn.addEventListener('click', toggleTheme);

  // Delegated Mermaid block controls (zoom in/out/reset, fullscreen lightbox, source toggle)
  els.canvasScroll.addEventListener('click', (e) => {
    const toggleBtn = e.target.closest('[data-mermaid-toggle]');
    if (toggleBtn) {
      const wrap = toggleBtn.closest('.md-mermaid-wrap');
      if (!wrap) return;
      const showing = wrap.classList.toggle('is-showing-source');
      toggleBtn.textContent = showing ? '隐藏源码' : '查看源码';
      return;
    }
    const zoomInBtn = e.target.closest('[data-mermaid-zoom-in]');
    if (zoomInBtn) {
      const wrap = zoomInBtn.closest('.md-mermaid-wrap');
      mermaidPanZoomMap.get(wrap)?.zoomIn();
      return;
    }
    const zoomOutBtn = e.target.closest('[data-mermaid-zoom-out]');
    if (zoomOutBtn) {
      const wrap = zoomOutBtn.closest('.md-mermaid-wrap');
      mermaidPanZoomMap.get(wrap)?.zoomOut();
      return;
    }
    const zoomResetBtn = e.target.closest('[data-mermaid-zoom-reset]');
    if (zoomResetBtn) {
      const wrap = zoomResetBtn.closest('.md-mermaid-wrap');
      mermaidPanZoomMap.get(wrap)?.reset();
      return;
    }
    const fullBtn = e.target.closest('[data-mermaid-fullscreen]');
    if (fullBtn) {
      const wrap = fullBtn.closest('.md-mermaid-wrap');
      openMermaidLightbox(wrap);
    }
  });

  // Document topbar controls
  for (const btn of els.modeBtns) {
    btn.addEventListener('click', () => {
      state.docMode = btn.dataset.mode;
      saveUiPrefs();
      renderTopbar();
      renderCanvas();
    });
  }

  els.docPinBtn.addEventListener('click', () => {
    if (state.route.type !== 'page') return;
    const item = getItemById(state.route.itemId);
    if (!item) return;
    updateItem(item.id, { pinned: !item.pinned }, { skipCanvasRender: true });
    showToast(item.pinned ? '已加入星标收藏' : '已取消收藏');
  });

  els.docDeleteBtn.addEventListener('click', () => {
    if (state.route.type === 'page') requestDeletePage(state.route.itemId);
  });

  // Mobile "More" menu popover
  els.moreMenuBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const willOpen = els.moreMenuPopover.hidden;
    els.moreMenuPopover.hidden = !willOpen;
    if (willOpen) {
      document.addEventListener(
        'click',
        () => {
          els.moreMenuPopover.hidden = true;
        },
        { once: true }
      );
    }
  });
  els.morePinBtn.addEventListener('click', () => {
    els.moreMenuPopover.hidden = true;
    els.docPinBtn.click();
  });
  els.moreExportPageBtn.addEventListener('click', async () => {
    els.moreMenuPopover.hidden = true;
    if (state.route.type !== 'page') return;
    const item = getItemById(state.route.itemId);
    if (!item) return;
    if (item.contentLoaded === false) {
      if (!isWebDAVReady()) {
        showToast('该页面正文尚未缓存到本地，请先联网并连接云端后再导出', { duration: 4800 });
        return;
      }
      await ensureItemBodyLoaded(item.id);
    }
    const live = getItemById(item.id);
    if (!live || live.contentLoaded === false) {
      showToast('正文拉取失败，已取消导出以防生成空文件', { duration: 4800 });
      return;
    }
    const safeName = sanitizePathSegment(live.title || '未命名页面', 'note');
    triggerDownload(`${safeName}.md`, live.content ?? '', 'text/markdown;charset=utf-8');
    showToast(`已导出 ${safeName}.md`);
  });
  els.moreThemeBtn.addEventListener('click', () => {
    els.moreMenuPopover.hidden = true;
    toggleTheme();
  });
  els.moreDeleteBtn.addEventListener('click', () => {
    els.moreMenuPopover.hidden = true;
    if (state.route.type === 'page') requestDeletePage(state.route.itemId);
  });

  els.outlineToggleBtn.addEventListener('click', () => {
    state.showOutline = !state.showOutline;
    saveUiPrefs();
    renderTopbar();
    if (state.route.type === 'page') renderOutline(getItemById(state.route.itemId));
  });

  // Switcher modal
  els.switcherModal.addEventListener('click', (e) => {
    if (e.target === els.switcherModal) closeSwitcher();
  });
  els.switcherInput.addEventListener('input', () => {
    state.switcherIndex = 0;
    renderSwitcherResults();
  });
  els.switcherInput.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (state.switcherMatches.length) {
        state.switcherIndex = (state.switcherIndex + 1) % state.switcherMatches.length;
        renderSwitcherResults();
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (state.switcherMatches.length) {
        state.switcherIndex = (state.switcherIndex - 1 + state.switcherMatches.length) % state.switcherMatches.length;
        renderSwitcherResults();
      }
    } else if (e.key === 'Enter' && !e.isComposing) {
      e.preventDefault();
      const target = els.switcherResults.querySelectorAll('.switcher-item')[state.switcherIndex];
      if (target) target.click();
    } else if (e.key === 'Escape') {
      closeSwitcher();
    }
  });

  // Project modal
  els.closeProjectBtn.addEventListener('click', closeProjectModal);
  els.cancelProjectBtn.addEventListener('click', closeProjectModal);
  els.projectModal.addEventListener('click', (e) => {
    if (e.target === els.projectModal) closeProjectModal();
  });

  // Confirm destructive action modal
  els.closeConfirmBtn.addEventListener('click', closeConfirmModal);
  els.confirmCancelBtn.addEventListener('click', closeConfirmModal);
  els.confirmModal.addEventListener('click', (e) => {
    if (e.target === els.confirmModal) closeConfirmModal();
  });
  els.confirmOkBtn.addEventListener('click', () => {
    const action = state.pendingConfirmAction;
    closeConfirmModal();
    if (typeof action === 'function') action();
  });
  els.projectForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const name = els.projectNameInput.value.trim();
    if (!name) return;
    const now = Date.now();
    if (state.editingProjectId) {
      const target = getGroupById(state.editingProjectId);
      if (target) {
        delete target.isStarterSeed;
        target.name = name;
        target.color = state.selectedProjectColor;
        target.updatedAt = nextMonotonicTs(target.updatedAt);
      }
      closeProjectModal();
      markLocalChanged();
      renderAll();
    } else {
      const active = getActiveGroups();
      const maxOrder = active.reduce((acc, g) => Math.max(acc, Number.isFinite(g.order) ? g.order : 0), -1);
      const group = {
        id: generateId('grp'),
        name,
        color: state.selectedProjectColor,
        order: maxOrder + 1,
        createdAt: now,
        updatedAt: now,
        deleted: false,
      };
      state.dataset.groups.push(group);
      closeProjectModal();
      markLocalChanged();
      navigate({ type: 'project', groupId: group.id });
    }
  });

  // Config modal
  els.closeConfigBtn.addEventListener('click', closeConfigModal);
  els.cancelConfigBtn.addEventListener('click', closeConfigModal);
  els.configModal.addEventListener('click', (e) => {
    if (e.target === els.configModal) closeConfigModal();
  });
  for (const tab of els.presetTabs) {
    tab.addEventListener('click', () => applyPresetUI(tab.dataset.preset));
  }
  els.togglePwBtn.addEventListener('click', () => {
    const show = els.cfgPassword.type === 'password';
    els.cfgPassword.type = show ? 'text' : 'password';
    els.togglePwBtn.textContent = show ? '隐藏' : '显示';
  });
  for (const tab of els.codeTabs) {
    tab.addEventListener('click', () => {
      state.activeSnippet = tab.dataset.snippet;
      renderProxySnippet();
    });
  }
  els.copyProxyCodeBtn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(PROXY_SNIPPETS[state.activeSnippet]);
      els.copyProxyCodeBtn.textContent = '已复制';
      setTimeout(() => {
        els.copyProxyCodeBtn.textContent = '复制';
      }, 1500);
    } catch {
      showToast('请手动选中代码复制');
    }
  });
  for (const r of els.storageModeRadios) {
    r.addEventListener('change', updateStorageModeUI);
  }
  els.disconnectBtn.addEventListener('click', () => {
    clearTimeout(state.syncTimer);
    saveConfig({ ...state.config, mode: 'local', password: '', encryptedVault: null });
    saveSyncMeta({ etag: null, lastModified: null, lastSyncedAt: 0 });
    state.syncStatus = 'local';
    state.syncMessage = '';
    renderSyncStatus();
    closeConfigModal();
    showToast('已退出 WebDAV 登录');
  });
  els.configForm.addEventListener('submit', handleConfigSubmit);

  // Unlock modal
  els.closeUnlockBtn.addEventListener('click', closeUnlockModal);
  els.unlockModal.addEventListener('click', (e) => {
    if (e.target === els.unlockModal) closeUnlockModal();
  });
  els.unlockReconfigBtn.addEventListener('click', () => {
    closeUnlockModal();
    openConfigModal();
  });
  els.unlockForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    els.unlockError.hidden = true;
    els.unlockSubmitBtn.disabled = true;
    try {
      const secret = await decryptSecret(state.config.encryptedVault, els.unlockPassphraseInput.value);
      state.config.password = secret;
      // Keep decrypted secret strictly in JS memory; never write plaintext to sessionStorage in encrypted mode.
      try {
        sessionStorage.removeItem(STORAGE_KEYS.SESSION_SECRET);
      } catch {}
      closeUnlockModal();
      state.syncStatus = 'connected';
      renderSyncStatus();
      await syncWithCloud({ silent: false, forcePull: true });
    } catch (err) {
      els.unlockError.textContent = err?.message || '解锁失败';
      els.unlockError.hidden = false;
    } finally {
      els.unlockSubmitBtn.disabled = false;
    }
  });

  // Export MD, Full Backup & Import Modals
  els.exportMdBtn.addEventListener('click', openExportMdModal);
  els.closeExportMdBtn.addEventListener('click', closeExportMdModal);
  els.exportMdCancelBtn.addEventListener('click', closeExportMdModal);
  els.exportMdModal.addEventListener('click', (e) => {
    if (e.target === els.exportMdModal) closeExportMdModal();
  });
  els.exportMdSearch.addEventListener('input', () => {
    state.exportMdSearch = els.exportMdSearch.value;
    renderExportMdTree();
    els.exportMdTree.scrollTop = 0;
  });
  els.exportMdSelectVisible.addEventListener('click', () => {
    const visibleGroups = getFilteredExportGroups();
    for (const { items } of visibleGroups) {
      for (const it of items) state.exportMdSelection.add(it.id);
    }
    updateExportMdSummaryUI();
  });
  els.exportMdSelectNone.addEventListener('click', () => {
    state.exportMdSelection.clear();
    updateExportMdSummaryUI();
  });
  els.exportMdSelectCurrent.addEventListener('click', () => {
    if (state.route.type === 'page') {
      const current = getItemById(state.route.itemId);
      state.exportMdSelection = new Set([state.route.itemId]);
      if (current && !current.deleted) {
        state.exportMdFilterGroup = current.groupId || 'all';
      }
      state.exportMdSearch = '';
      els.exportMdSearch.value = '';
      renderExportMdTree();
    }
  });
  for (const radio of document.querySelectorAll('input[name="export-md-mode"]')) {
    radio.addEventListener('change', updateExportMdSummaryUI);
  }
  els.exportMdSubmitBtn.addEventListener('click', runExportMd);

  els.exportJsonBtn.addEventListener('click', openBackupModal);
  els.closeBackupBtn.addEventListener('click', closeBackupModal);
  els.backupCancelBtn.addEventListener('click', closeBackupModal);
  els.backupModal.addEventListener('click', (e) => {
    if (e.target === els.backupModal) closeBackupModal();
  });
  els.backupSubmitBtn.addEventListener('click', runFullBackup);

  els.importJsonBtn.addEventListener('click', openImportModal);
  els.closeImportBtn.addEventListener('click', closeImportModal);
  els.importCancelBtn.addEventListener('click', closeImportModal);
  els.importModal.addEventListener('click', (e) => {
    if (e.target === els.importModal) closeImportModal();
  });
  els.importDropzone.addEventListener('click', (e) => {
    if (e.target === els.importFileInput) return;
    els.importFileInput.click();
  });
  els.importFileInput.addEventListener('click', (e) => e.stopPropagation());
  els.importDropzone.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      els.importFileInput.click();
    }
  });
  els.importDropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    els.importDropzone.classList.add('is-dragover');
  });
  els.importDropzone.addEventListener('dragleave', () => {
    els.importDropzone.classList.remove('is-dragover');
  });
  els.importDropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    els.importDropzone.classList.remove('is-dragover');
    if (e.dataTransfer?.files?.length) {
      handleImportFileList(e.dataTransfer.files);
    }
  });
  els.importFileInput.addEventListener('change', (e) => {
    const list = e.target.files;
    if (list && list.length > 0) handleImportFileList(list);
    e.target.value = '';
  });
  els.importClearBtn.addEventListener('click', resetImportModalState);
  for (const radio of document.querySelectorAll('input[name="import-dest-type"]')) {
    radio.addEventListener('change', () => {
      updateImportDestVisibility();
      if (radio.value === 'new' && radio.checked) {
        els.importNewProjectInput.focus();
      }
    });
  }
  els.importSubmitBtn.addEventListener('click', runImport);

  // Global keyboard shortcuts
  document.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      if (els.switcherModal.hidden) openSwitcher();
      else closeSwitcher();
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key === '\\') {
      e.preventDefault();
      toggleSidebar();
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      if (isWebDAVReady()) syncWithCloud({ silent: false, forcePull: true });
      else {
        saveLocalDataset(state.dataset);
        showToast('已保存本地');
      }
      return;
    }
    if (e.key === 'Escape') {
      if (!els.confirmModal.hidden) closeConfirmModal();
      else if (!els.exportMdModal.hidden) closeExportMdModal();
      else if (!els.backupModal.hidden) closeBackupModal();
      else if (!els.importModal.hidden) closeImportModal();
      else if (state.slashOpen) closeSlashMenu();
      else if (!els.moreMenuPopover.hidden) els.moreMenuPopover.hidden = true;
      else if (!els.switcherModal.hidden) closeSwitcher();
      else if (!els.unlockModal.hidden) closeUnlockModal();
      else if (!els.configModal.hidden) closeConfigModal();
      else if (!els.projectModal.hidden) closeProjectModal();
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (!isWebDAVReady()) return;
    if (document.visibilityState === 'hidden' && state.dirty) {
      syncWithCloud({ silent: true });
    } else if (document.visibilityState === 'visible') {
      syncWithCloud({ silent: true });
    }
  });
}

// ---------- Boot ----------
function updatePlatformShortcuts() {
  const platform = navigator.userAgentData?.platform || navigator.platform || navigator.userAgent || '';
  const isApple = /mac|iphone|ipad|ipod/i.test(platform);
  if (els.kbdShortcutHint) {
    els.kbdShortcutHint.textContent = isApple ? '⌘K' : 'Ctrl+K';
  }
}

function registerOfflineServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  const isSecure = window.location.protocol === 'https:' || window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost';
  if (!isSecure) return;
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}

async function init() {
  updatePlatformShortcuts();
  bindEvents();
  registerOfflineServiceWorker();

  const loaded = await loadDatasetFromStore({
    legacyStorageKey: STORAGE_KEYS.DATA,
    normalizeDataset,
    buildSplitIndex,
    hydrateDatasetFromIndex,
    createStarterDataset,
  });
  state.dataset = loaded.dataset;
  state.storageBackend = loaded.backend;

  if (isWebDAVReady()) {
    state.syncStatus = 'connected';
    renderAll();
    syncWithCloud({ silent: true, forcePull: true });
  } else if (needsUnlock()) {
    state.syncStatus = 'locked';
    renderAll();
    openUnlockModal();
  } else {
    state.syncStatus = 'local';
    renderAll();
    if (state.pendingPrefill) {
      openConfigModal();
    }
  }
}

init();
