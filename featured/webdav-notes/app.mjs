import {
  DATA_FILENAME,
  DEFAULT_FOLDER,
  JIANGUOYUN_BASE_URL,
  WebDAVClient,
  isJianguoyunUrl,
  normalizeBaseUrl,
  normalizeFolder,
} from './dav-client.mjs';
import {
  DEFAULT_GROUP_ID,
  GROUP_COLORS,
  createStarterDataset,
  exportDatasetToMarkdown,
  generateId,
  mergeDatasets,
  normalizeDataset,
  pruneOldTombstones,
  renderSafeMarkdown,
} from './sync-store.mjs';

const STORAGE_KEYS = {
  DATA: 'webdav_notes_dataset_v1',
  CONFIG: 'webdav_notes_config_v1',
  SESSION_SECRET: 'webdav_notes_session_secret_v1',
  SYNC_META: 'webdav_notes_sync_meta_v1',
  SITE_THEME: 'site-theme',
};

const SYNC_DEBOUNCE_MS = 2000;

const PROXY_SNIPPETS = {
  cf: `// Cloudflare Worker (仅允许转发到坚果云，防止滥用)
const TARGET_ORIGIN = 'https://dav.jianguoyun.com';
const ALLOWED_METHODS = 'GET,HEAD,PUT,POST,DELETE,OPTIONS,PROPFIND,PROPPATCH,MKCOL,COPY,MOVE';

export default {
  async fetch(request) {
    const origin = request.headers.get('Origin') || '*';
    const cors = {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Methods': ALLOWED_METHODS,
      'Access-Control-Allow-Headers': 'Authorization,Content-Type,Depth,Destination,If-Match,If-None-Match,Overwrite',
      'Access-Control-Expose-Headers': 'ETag,Last-Modified',
      'Access-Control-Max-Age': '86400',
      'Vary': 'Origin',
    };
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

    const inUrl = new URL(request.url);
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
  nginx: `location /dav/ {
  if ($request_method = OPTIONS) {
    add_header Access-Control-Allow-Origin $http_origin always;
    add_header Access-Control-Allow-Methods "GET,HEAD,PUT,DELETE,OPTIONS,PROPFIND,MKCOL" always;
    add_header Access-Control-Allow-Headers "Authorization,Content-Type,Depth,If-Match" always;
    add_header Access-Control-Max-Age 86400 always;
    return 204;
  }
  proxy_pass https://dav.jianguoyun.com/dav/;
  proxy_set_header Host dav.jianguoyun.com;
  proxy_ssl_server_name on;
  add_header Access-Control-Allow-Origin $http_origin always;
  add_header Access-Control-Expose-Headers "ETag,Last-Modified" always;
  access_log off;
}`,
  local: `# 在仓库根目录运行内置零依赖本地代理（Node >= 18）
node featured/webdav-notes/proxy/local-proxy.mjs

# 启动后在上方「CORS 转发代理地址」填入：
# http://127.0.0.1:8787/dav/`,
};

// ---------- Application State ----------
const state = {
  dataset: loadLocalDataset(),
  config: loadConfig(),
  syncMeta: loadSyncMeta(),
  activeView: 'all', // 'all' | 'todo_open' | 'todo_done' | 'pinned' | `group:${id}`
  typeFilter: 'all', // 'all' | 'todo' | 'note'
  sortBy: 'updated', // 'updated' | 'created'
  searchQuery: '',
  selectedItemId: null,
  quickIsTodo: true,
  previewMode: false,
  syncStatus: 'local', // 'local' | 'connected' | 'syncing' | 'pending' | 'error'
  syncMessage: '',
  dirty: false,
  syncTimer: null,
  syncInFlight: null,
  editingGroupId: null,
  selectedGroupColor: GROUP_COLORS[0],
  activePreset: 'jianguoyun',
  activeSnippet: 'cf',
  lastDeletedItem: null,
};

// Optional URL ?proxy=... prefill for easy cross-device bookmarking (never stores passwords in URL)
applyQueryPrefill();

// ---------- DOM Elements ----------
const els = {
  workspace: document.getElementById('workspace'),
  mobileMenuBtn: document.getElementById('mobile-menu-btn'),
  sidebarBackdrop: document.getElementById('sidebar-backdrop'),
  connectionBtn: document.getElementById('connection-btn'),
  connectionLabel: document.getElementById('connection-label'),
  connectionSub: document.getElementById('connection-sub'),
  syncNowBtn: document.getElementById('sync-now-btn'),
  themeToggleBtn: document.getElementById('theme-toggle-btn'),

  smartViews: document.getElementById('smart-views'),
  groupList: document.getElementById('group-list'),
  newGroupBtn: document.getElementById('new-group-btn'),
  exportMdBtn: document.getElementById('export-md-btn'),
  exportJsonBtn: document.getElementById('export-json-btn'),
  importJsonBtn: document.getElementById('import-json-btn'),
  importFileInput: document.getElementById('import-file-input'),
  openConfigBtn: document.getElementById('open-config-btn'),

  listHeading: document.getElementById('list-heading'),
  listCount: document.getElementById('list-count'),
  searchInput: document.getElementById('search-input'),
  sortSelect: document.getElementById('sort-select'),
  typeFilterBtns: Array.from(document.querySelectorAll('[data-type-filter]')),
  quickAddForm: document.getElementById('quick-add-form'),
  quickTypeBtn: document.getElementById('quick-type-btn'),
  quickInput: document.getElementById('quick-input'),
  itemList: document.getElementById('item-list'),

  editorEmpty: document.getElementById('editor-empty'),
  emptyNewBtn: document.getElementById('empty-new-btn'),
  editorWrap: document.getElementById('editor-wrap'),
  mobileBackBtn: document.getElementById('mobile-back-btn'),
  toggleTodoBtn: document.getElementById('toggle-todo-btn'),
  toggleDoneBtn: document.getElementById('toggle-done-btn'),
  editorGroupSelect: document.getElementById('editor-group-select'),
  togglePinBtn: document.getElementById('toggle-pin-btn'),
  togglePreviewBtn: document.getElementById('toggle-preview-btn'),
  deleteItemBtn: document.getElementById('delete-item-btn'),
  editorTitle: document.getElementById('editor-title'),
  editorContent: document.getElementById('editor-content'),
  markdownPreview: document.getElementById('markdown-preview'),
  editorMetaLeft: document.getElementById('editor-meta-left'),
  editorMetaRight: document.getElementById('editor-meta-right'),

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
  cfgRemember: document.getElementById('cfg-remember'),
  proxyGuide: document.getElementById('proxy-guide'),
  codeTabs: Array.from(document.querySelectorAll('[data-snippet]')),
  proxyCodeBox: document.getElementById('proxy-code-box'),
  copyProxyCodeBtn: document.getElementById('copy-proxy-code-btn'),
  configFeedback: document.getElementById('config-feedback'),
  disconnectBtn: document.getElementById('disconnect-btn'),
  connectSubmitBtn: document.getElementById('connect-submit-btn'),

  groupModal: document.getElementById('group-modal'),
  groupModalTitle: document.getElementById('group-modal-title'),
  closeGroupBtn: document.getElementById('close-group-btn'),
  cancelGroupBtn: document.getElementById('cancel-group-btn'),
  groupForm: document.getElementById('group-form'),
  groupNameInput: document.getElementById('group-name-input'),
  groupColorPalette: document.getElementById('group-color-palette'),

  toastContainer: document.getElementById('toast-container'),
};

// ---------- Storage Helpers ----------
function loadLocalDataset() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.DATA);
    if (raw) {
      return normalizeDataset(JSON.parse(raw));
    }
  } catch (err) {
    console.warn('Failed to parse local dataset, creating starter dataset:', err);
  }
  const starter = createStarterDataset();
  saveLocalDataset(starter);
  return starter;
}

function saveLocalDataset(dataset) {
  try {
    localStorage.setItem(STORAGE_KEYS.DATA, JSON.stringify(dataset));
  } catch (err) {
    console.warn('Failed to write local dataset:', err);
  }
}

function loadConfig() {
  const defaults = {
    mode: 'local', // 'local' | 'webdav'
    baseUrl: JIANGUOYUN_BASE_URL,
    folder: DEFAULT_FOLDER,
    username: '',
    password: '',
    proxyUrl: '',
    remember: true,
  };
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.CONFIG);
    const saved = raw ? JSON.parse(raw) : {};
    let password = saved.password || '';
    if (!password) {
      password = sessionStorage.getItem(STORAGE_KEYS.SESSION_SECRET) || '';
    }
    return { ...defaults, ...saved, password };
  } catch {
    return defaults;
  }
}

function saveConfig(cfg) {
  state.config = { ...cfg };
  const toPersist = {
    mode: cfg.mode,
    baseUrl: cfg.baseUrl,
    folder: cfg.folder,
    username: cfg.username,
    proxyUrl: cfg.proxyUrl,
    remember: Boolean(cfg.remember),
    password: cfg.remember ? cfg.password : '',
  };
  try {
    localStorage.setItem(STORAGE_KEYS.CONFIG, JSON.stringify(toPersist));
    if (cfg.remember) {
      sessionStorage.removeItem(STORAGE_KEYS.SESSION_SECRET);
    } else if (cfg.password) {
      sessionStorage.setItem(STORAGE_KEYS.SESSION_SECRET, cfg.password);
    } else {
      sessionStorage.removeItem(STORAGE_KEYS.SESSION_SECRET);
    }
  } catch (err) {
    console.warn('Failed to persist config:', err);
  }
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

function applyQueryPrefill() {
  try {
    const params = new URLSearchParams(window.location.search);
    const proxy = params.get('proxy');
    if (proxy && !state.config.proxyUrl) {
      state.config.proxyUrl = proxy.trim();
    }
    const base = params.get('base');
    if (base && state.config.mode === 'local') {
      state.config.baseUrl = base.trim();
    }
  } catch {}
}

function isWebDAVReady() {
  return (
    state.config.mode === 'webdav' &&
    Boolean(state.config.baseUrl) &&
    Boolean(state.config.username) &&
    Boolean(state.config.password)
  );
}

// ---------- Utility Helpers ----------
function getActiveGroups() {
  return state.dataset.groups
    .filter((g) => !g.deleted)
    .sort((a, b) => a.order - b.order || a.createdAt - b.createdAt);
}

function getActiveItems() {
  return state.dataset.items.filter((it) => !it.deleted);
}

function getGroupById(id) {
  return state.dataset.groups.find((g) => g.id === id && !g.deleted) || getActiveGroups()[0] || null;
}

function getSelectedItem() {
  if (!state.selectedItemId) return null;
  return state.dataset.items.find((it) => it.id === state.selectedItemId && !it.deleted) || null;
}

function getTargetGroupForNewItem() {
  if (state.activeView.startsWith('group:')) {
    const id = state.activeView.slice(6);
    if (getGroupById(id)) return id;
  }
  const inbox = getActiveGroups().find((g) => g.id === DEFAULT_GROUP_ID);
  return inbox ? inbox.id : getActiveGroups()[0]?.id || DEFAULT_GROUP_ID;
}

function formatRelativeTime(ts) {
  if (!ts) return '';
  const diff = Date.now() - ts;
  if (diff < 60_000) return '刚刚';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  const d = new Date(ts);
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  if (d.getFullYear() === now.getFullYear()) {
    return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function showToast(message, { actionLabel = null, onAction = null, duration = 3600 } = {}) {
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
  setTimeout(() => {
    el.remove();
  }, duration);
}

// ---------- Data Mutations & Sync Scheduling ----------
function markLocalChanged() {
  saveLocalDataset(state.dataset);
  state.dirty = true;
  if (isWebDAVReady()) {
    state.syncStatus = 'pending';
    renderSyncStatus();
    clearTimeout(state.syncTimer);
    state.syncTimer = setTimeout(() => {
      syncWithCloud({ silent: true });
    }, SYNC_DEBOUNCE_MS);
  } else {
    renderEditorStatus();
  }
}

/**
 * Conflict-safe bidirectional sync:
 * 1. Optional HEAD check to skip unnecessary download when unchanged & no local edits.
 * 2. GET remote data.json and deterministically merge per-record by updatedAt.
 * 3. PUT merged JSON back if local has changes or remote did not exist yet (with 412 retry).
 */
async function syncWithCloud({ silent = false, forcePull = false } = {}) {
  if (!isWebDAVReady()) return false;
  if (state.syncInFlight) return state.syncInFlight;

  clearTimeout(state.syncTimer);
  state.syncStatus = 'syncing';
  state.syncMessage = '';
  renderSyncStatus();

  const run = (async () => {
    const client = new WebDAVClient(state.config);
    try {
      // Fast path: nothing modified locally and not forcing a pull -> HEAD check first
      if (!state.dirty && !forcePull && (state.syncMeta.etag || state.syncMeta.lastModified)) {
        const meta = await client.headFile(DATA_FILENAME);
        const sameEtag = Boolean(meta.etag && state.syncMeta.etag && meta.etag === state.syncMeta.etag);
        const sameMod = Boolean(
          !meta.etag &&
          meta.lastModified &&
          state.syncMeta.lastModified &&
          meta.lastModified === state.syncMeta.lastModified
        );
        if (meta.exists && (sameEtag || sameMod)) {
          saveSyncMeta({ ...state.syncMeta, lastSyncedAt: Date.now() });
          state.syncStatus = 'connected';
          renderSyncStatus();
          return true;
        }
      }

      let remote = await client.readJson(DATA_FILENAME);
      let { dataset: merged, changedFromLocal, changedFromRemote } = mergeDatasets(
        state.dataset,
        remote.exists ? remote.data : null
      );

      // Clean tombstones older than 30 days on upload
      if (changedFromRemote || !remote.exists || state.dirty) {
        const cleaned = pruneOldTombstones(merged);
        try {
          const putRes = await client.writeJson(DATA_FILENAME, cleaned, {
            ifMatch: remote.exists && remote.etag ? remote.etag : null,
          });
          merged = cleaned;
          saveSyncMeta({
            etag: putRes.etag || null,
            lastModified: putRes.lastModified || null,
            lastSyncedAt: Date.now(),
          });
        } catch (putErr) {
          if (putErr && putErr.status === 412) {
            // Another device modified the file right before our PUT; re-fetch, merge, and retry once
            remote = await client.readJson(DATA_FILENAME);
            const retryMerge = mergeDatasets(cleaned, remote.exists ? remote.data : null);
            const putRetry = await client.writeJson(DATA_FILENAME, retryMerge.dataset);
            merged = retryMerge.dataset;
            changedFromLocal = true;
            saveSyncMeta({
              etag: putRetry.etag || null,
              lastModified: putRetry.lastModified || null,
              lastSyncedAt: Date.now(),
            });
          } else {
            throw putErr;
          }
        }
      } else {
        saveSyncMeta({
          etag: remote.etag || state.syncMeta.etag,
          lastModified: remote.lastModified || state.syncMeta.lastModified,
          lastSyncedAt: Date.now(),
        });
      }

      state.dataset = merged;
      state.dirty = false;
      saveLocalDataset(state.dataset);
      state.syncStatus = 'connected';
      state.syncMessage = '';

      renderAll();
      if (!silent) {
        showToast(changedFromLocal ? '已从云端合并最新变更' : '已与 WebDAV 同步完成');
      }
      return true;
    } catch (err) {
      state.syncStatus = 'error';
      state.syncMessage = err?.message || '同步失败';
      renderSyncStatus();
      if (!silent) {
        showToast(state.syncMessage, { duration: 5000 });
      }
      return false;
    } finally {
      state.syncInFlight = null;
      renderSyncStatus();
    }
  })();

  state.syncInFlight = run;
  return run;
}

// ---------- Filtering & Sorting ----------
function getFilteredItems() {
  const all = getActiveItems();
  const q = state.searchQuery.trim().toLowerCase();

  const filtered = all.filter((item) => {
    if (state.activeView === 'todo_open' && !(item.isTodo && !item.done)) return false;
    if (state.activeView === 'todo_done' && !(item.isTodo && item.done)) return false;
    if (state.activeView === 'pinned' && !item.pinned) return false;
    if (state.activeView.startsWith('group:')) {
      const gid = state.activeView.slice(6);
      if (item.groupId !== gid) return false;
    }

    if (state.typeFilter === 'todo' && !item.isTodo) return false;
    if (state.typeFilter === 'note' && item.isTodo) return false;

    if (q) {
      const hay = `${item.title}\n${item.content}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  filtered.sort((a, b) => {
    if (a.pinned !== b.pinned) return Number(b.pinned) - Number(a.pinned);
    if (state.activeView !== 'todo_done' && a.isTodo && b.isTodo && a.done !== b.done) {
      return Number(a.done) - Number(b.done);
    }
    if (state.sortBy === 'created') return b.createdAt - a.createdAt;
    return b.updatedAt - a.updatedAt;
  });

  return filtered;
}

// ---------- Rendering ----------
function renderSyncStatus() {
  const connected = isWebDAVReady();
  els.syncNowBtn.disabled = !connected || state.syncStatus === 'syncing';
  els.syncNowBtn.classList.toggle('spin', state.syncStatus === 'syncing');

  if (!connected) {
    els.connectionBtn.dataset.state = 'local';
    els.connectionLabel.textContent = '连接网盘';
    els.connectionSub.textContent = '· 本地模式';
    renderEditorStatus();
    return;
  }

  const hostLabel = isJianguoyunUrl(state.config.baseUrl) ? '坚果云' : 'WebDAV';
  els.connectionBtn.dataset.state = state.syncStatus;

  if (state.syncStatus === 'syncing') {
    els.connectionLabel.textContent = '同步中…';
    els.connectionSub.textContent = `· ${hostLabel}`;
  } else if (state.syncStatus === 'pending') {
    els.connectionLabel.textContent = hostLabel;
    els.connectionSub.textContent = '· 待同步';
  } else if (state.syncStatus === 'error') {
    els.connectionLabel.textContent = '同步异常';
    els.connectionSub.textContent = '· 点击排查';
  } else {
    els.connectionLabel.textContent = hostLabel;
    const ago = state.syncMeta.lastSyncedAt ? formatRelativeTime(state.syncMeta.lastSyncedAt) : '已连接';
    els.connectionSub.textContent = `· ${ago}`;
  }
  renderEditorStatus();
}

function renderSidebar() {
  const activeItems = getActiveItems();
  const views = [
    { id: 'all', icon: '▤', label: '全部内容', count: activeItems.length },
    { id: 'todo_open', icon: '☐', label: '未完成待办', count: activeItems.filter((i) => i.isTodo && !i.done).length },
    { id: 'todo_done', icon: '☑', label: '已完成待办', count: activeItems.filter((i) => i.isTodo && i.done).length },
    { id: 'pinned', icon: '★', label: '星标置顶', count: activeItems.filter((i) => i.pinned).length },
  ];

  els.smartViews.innerHTML = '';
  for (const v of views) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `nav-item${state.activeView === v.id ? ' active' : ''}`;
    btn.innerHTML = `<span aria-hidden="true">${v.icon}</span><span class="nav-item-label"></span><span class="nav-count">${v.count}</span>`;
    btn.querySelector('.nav-item-label').textContent = v.label;
    btn.addEventListener('click', () => {
      state.activeView = v.id;
      closeMobileSidebar();
      renderAll();
    });
    els.smartViews.appendChild(btn);
  }

  const groups = getActiveGroups();
  els.groupList.innerHTML = '';
  for (const g of groups) {
    const count = activeItems.filter((i) => i.groupId === g.id).length;
    const row = document.createElement('div');
    row.className = 'group-row';

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `nav-item${state.activeView === `group:${g.id}` ? ' active' : ''}`;
    btn.innerHTML = `<span class="group-dot"></span><span class="nav-item-label"></span><span class="nav-count">${count}</span>`;
    btn.querySelector('.group-dot').style.backgroundColor = g.color;
    btn.querySelector('.nav-item-label').textContent = g.name;
    btn.addEventListener('click', () => {
      state.activeView = `group:${g.id}`;
      closeMobileSidebar();
      renderAll();
    });
    row.appendChild(btn);

    const actions = document.createElement('div');
    actions.className = 'group-actions';

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'mini-action';
    editBtn.title = '编辑分组';
    editBtn.textContent = '✎';
    editBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      openGroupModal(g);
    });
    actions.appendChild(editBtn);

    if (groups.length > 1 && g.id !== DEFAULT_GROUP_ID) {
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'mini-action danger';
      delBtn.title = '删除分组（条目将移入收件箱）';
      delBtn.textContent = '×';
      delBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        deleteGroup(g.id);
      });
      actions.appendChild(delBtn);
    }

    row.appendChild(actions);
    els.groupList.appendChild(row);
  }
}

function getCurrentHeading() {
  if (state.activeView === 'all') return '全部内容';
  if (state.activeView === 'todo_open') return '未完成待办';
  if (state.activeView === 'todo_done') return '已完成待办';
  if (state.activeView === 'pinned') return '星标置顶';
  if (state.activeView.startsWith('group:')) {
    const g = getGroupById(state.activeView.slice(6));
    return g ? g.name : '分组';
  }
  return '全部内容';
}

function renderList() {
  const items = getFilteredItems();
  els.listHeading.textContent = getCurrentHeading();
  els.listCount.textContent = `${items.length} 项`;

  els.quickTypeBtn.textContent = state.quickIsTodo ? '☐ 待办' : '✎ 笔记';
  els.quickTypeBtn.classList.toggle('is-todo', state.quickIsTodo);

  els.itemList.innerHTML = '';
  if (items.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.innerHTML = `<strong>这里还是空的</strong><p>${
      state.searchQuery.trim()
        ? '没有找到匹配的条目，试试切换关键词或分组。'
        : '在上方输入框回车即可快速添加一条待办或笔记。'
    }</p>`;
    els.itemList.appendChild(empty);
    return;
  }

  for (const item of items) {
    const group = getGroupById(item.groupId);
    const card = document.createElement('div');
    card.className = `item-card${state.selectedItemId === item.id ? ' selected' : ''}${
      item.isTodo && item.done ? ' is-done' : ''
    }`;
    card.dataset.itemId = item.id;

    if (item.isTodo) {
      const checkBtn = document.createElement('button');
      checkBtn.type = 'button';
      checkBtn.className = `item-check${item.done ? ' checked' : ''}`;
      checkBtn.setAttribute('aria-label', item.done ? '标记为未完成' : '标记为已完成');
      checkBtn.textContent = item.done ? '✓' : '';
      checkBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        toggleItemDone(item.id);
      });
      card.appendChild(checkBtn);
    } else {
      const glyph = document.createElement('span');
      glyph.className = 'item-note-glyph';
      glyph.setAttribute('aria-hidden', 'true');
      glyph.textContent = '文';
      card.appendChild(glyph);
    }

    const body = document.createElement('div');
    body.className = 'item-body';

    const titleLine = document.createElement('div');
    titleLine.className = 'item-title-line';
    const titleEl = document.createElement('span');
    titleEl.className = 'item-title';
    titleEl.textContent = item.title.trim() || '无标题';
    titleLine.appendChild(titleEl);
    if (item.pinned) {
      const pin = document.createElement('span');
      pin.className = 'pin-badge';
      pin.textContent = '★';
      titleLine.appendChild(pin);
    }
    body.appendChild(titleLine);

    if (item.content.trim()) {
      const preview = document.createElement('div');
      preview.className = 'item-preview';
      preview.textContent = item.content.replace(/\s+/g, ' ').trim();
      body.appendChild(preview);
    }

    const footer = document.createElement('div');
    footer.className = 'item-footer';
    if (group) {
      const pill = document.createElement('span');
      pill.className = 'item-group-pill';
      const dot = document.createElement('span');
      dot.className = 'group-dot';
      dot.style.backgroundColor = group.color;
      dot.style.width = '7px';
      dot.style.height = '7px';
      const gName = document.createElement('span');
      gName.textContent = group.name;
      pill.append(dot, gName);
      footer.appendChild(pill);
    }
    const timeEl = document.createElement('span');
    timeEl.textContent = formatRelativeTime(item.updatedAt);
    footer.appendChild(timeEl);
    body.appendChild(footer);

    card.appendChild(body);
    card.addEventListener('click', () => {
      selectItem(item.id, { openMobileEditor: true });
    });

    els.itemList.appendChild(card);
  }
}

function renderEditorStatus() {
  const item = getSelectedItem();
  if (!item) return;
  const chars = item.content.length;
  els.editorMetaLeft.textContent = `更新于 ${formatRelativeTime(item.updatedAt)} · ${chars} 字`;

  if (!isWebDAVReady()) {
    els.editorMetaRight.textContent = '已保存本地（未连接网盘）';
  } else if (state.syncStatus === 'syncing') {
    els.editorMetaRight.textContent = '正在同步至云端…';
  } else if (state.syncStatus === 'pending' || state.dirty) {
    els.editorMetaRight.textContent = '已存本地 · 即将同步云端';
  } else if (state.syncStatus === 'error') {
    els.editorMetaRight.textContent = '已存本地 · 云端同步失败';
  } else {
    els.editorMetaRight.textContent = '已同步至 WebDAV';
  }
}

function renderEditor() {
  const item = getSelectedItem();
  if (!item) {
    els.editorEmpty.hidden = false;
    els.editorWrap.hidden = true;
    return;
  }

  els.editorEmpty.hidden = true;
  els.editorWrap.hidden = false;

  els.toggleTodoBtn.textContent = item.isTodo ? '☐ 待办' : '✎ 笔记';
  els.toggleTodoBtn.classList.toggle('active', item.isTodo);

  els.toggleDoneBtn.hidden = !item.isTodo;
  els.toggleDoneBtn.textContent = item.done ? '✓ 已完成' : '○ 未完成';
  els.toggleDoneBtn.classList.toggle('done-active', item.done);

  els.togglePinBtn.classList.toggle('active', item.pinned);
  els.togglePinBtn.textContent = item.pinned ? '★ 已置顶' : '☆ 置顶';

  els.togglePreviewBtn.classList.toggle('active', state.previewMode);
  els.togglePreviewBtn.textContent = state.previewMode ? '编辑' : '预览';

  // Populate group selector
  const groups = getActiveGroups();
  els.editorGroupSelect.innerHTML = '';
  for (const g of groups) {
    const opt = document.createElement('option');
    opt.value = g.id;
    opt.textContent = g.name;
    if (g.id === item.groupId) opt.selected = true;
    els.editorGroupSelect.appendChild(opt);
  }

  if (document.activeElement !== els.editorTitle) {
    els.editorTitle.value = item.title;
  }
  if (document.activeElement !== els.editorContent) {
    els.editorContent.value = item.content;
  }

  els.editorContent.hidden = state.previewMode;
  els.markdownPreview.hidden = !state.previewMode;
  if (state.previewMode) {
    els.markdownPreview.innerHTML = renderSafeMarkdown(item.content);
  }

  renderEditorStatus();
}

function renderAll() {
  // Ensure selected item still exists
  if (state.selectedItemId && !getSelectedItem()) {
    state.selectedItemId = null;
  }
  // On desktop, auto-select first visible item if nothing selected
  if (!state.selectedItemId && window.innerWidth > 900) {
    const first = getFilteredItems()[0];
    if (first) state.selectedItemId = first.id;
  }

  renderSyncStatus();
  renderSidebar();
  renderList();
  renderEditor();
}

// ---------- Item & Group Actions ----------
function selectItem(id, { openMobileEditor = false } = {}) {
  state.selectedItemId = id;
  state.previewMode = false;
  if (openMobileEditor && window.innerWidth <= 900) {
    els.workspace.classList.add('mobile-editor-open');
  }
  renderList();
  renderEditor();
}

function createItem({ title = '', content = '', isTodo = state.quickIsTodo } = {}) {
  const now = Date.now();
  const item = {
    id: generateId('note'),
    groupId: getTargetGroupForNewItem(),
    title: title.trim(),
    content,
    isTodo: Boolean(isTodo),
    done: false,
    pinned: state.activeView === 'pinned',
    createdAt: now,
    updatedAt: now,
    deleted: false,
  };
  state.dataset.items.unshift(item);
  state.selectedItemId = item.id;
  state.previewMode = false;
  markLocalChanged();

  if (window.innerWidth <= 900) {
    els.workspace.classList.add('mobile-editor-open');
  }
  renderAll();
  return item;
}

function updateSelectedItem(patch, { reRenderList = true } = {}) {
  const item = getSelectedItem();
  if (!item) return;
  Object.assign(item, patch, { updatedAt: Date.now() });
  markLocalChanged();
  if (reRenderList) {
    renderSidebar();
    renderList();
  }
  renderEditor();
}

function toggleItemDone(id) {
  const item = state.dataset.items.find((it) => it.id === id && !it.deleted);
  if (!item) return;
  item.done = !item.done;
  item.updatedAt = Date.now();
  markLocalChanged();
  renderSidebar();
  renderList();
  if (state.selectedItemId === id) renderEditor();
}

function deleteSelectedItem() {
  const item = getSelectedItem();
  if (!item) return;
  const snapshot = { ...item };
  item.deleted = true;
  item.updatedAt = Date.now();
  state.lastDeletedItem = snapshot;

  const remaining = getFilteredItems();
  state.selectedItemId = window.innerWidth > 900 ? remaining[0]?.id || null : null;
  els.workspace.classList.remove('mobile-editor-open');

  markLocalChanged();
  renderAll();

  showToast(`已删除「${snapshot.title || '无标题'}」`, {
    actionLabel: '撤销',
    duration: 5500,
    onAction: () => {
      const target = state.dataset.items.find((it) => it.id === snapshot.id);
      if (target) {
        target.deleted = false;
        target.updatedAt = Date.now();
        state.selectedItemId = target.id;
        markLocalChanged();
        renderAll();
      }
    },
  });
}

function deleteGroup(groupId) {
  const group = state.dataset.groups.find((g) => g.id === groupId && !g.deleted);
  if (!group) return;
  const activeGroups = getActiveGroups();
  if (activeGroups.length <= 1) return;

  const fallback = activeGroups.find((g) => g.id !== groupId && g.id === DEFAULT_GROUP_ID) ||
    activeGroups.find((g) => g.id !== groupId);
  const now = Date.now();

  for (const item of state.dataset.items) {
    if (!item.deleted && item.groupId === groupId) {
      item.groupId = fallback.id;
      item.updatedAt = now;
    }
  }
  group.deleted = true;
  group.updatedAt = now;

  if (state.activeView === `group:${groupId}`) {
    state.activeView = 'all';
  }
  markLocalChanged();
  renderAll();
  showToast(`已删除分组「${group.name}」，条目已移至「${fallback.name}」`);
}

// ---------- Group Modal ----------
function renderColorPalette() {
  els.groupColorPalette.innerHTML = '';
  for (const color of GROUP_COLORS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `color-swatch${state.selectedGroupColor === color ? ' selected' : ''}`;
    btn.style.backgroundColor = color;
    btn.setAttribute('aria-label', color);
    btn.addEventListener('click', () => {
      state.selectedGroupColor = color;
      renderColorPalette();
    });
    els.groupColorPalette.appendChild(btn);
  }
}

function openGroupModal(group = null) {
  state.editingGroupId = group ? group.id : null;
  state.selectedGroupColor = group ? group.color : GROUP_COLORS[getActiveGroups().length % GROUP_COLORS.length];
  els.groupModalTitle.textContent = group ? '编辑分组' : '新建分组';
  els.groupNameInput.value = group ? group.name : '';
  renderColorPalette();
  els.groupModal.hidden = false;
  setTimeout(() => els.groupNameInput.focus(), 30);
}

function closeGroupModal() {
  els.groupModal.hidden = true;
}

// ---------- Config / Login Modal ----------
function setConfigFeedback(message, type = 'info') {
  if (!message) {
    els.configFeedback.hidden = true;
    return;
  }
  els.configFeedback.hidden = false;
  els.configFeedback.className = `alert-box ${type}`;
  els.configFeedback.textContent = message;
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

  if (preset === 'jianguoyun') {
    if (!els.cfgBaseUrl.value || !isJianguoyunUrl(els.cfgBaseUrl.value)) {
      els.cfgBaseUrl.value = JIANGUOYUN_BASE_URL;
    }
    els.cfgPassword.placeholder = '坚果云第三方应用密码（非主密码）';
  } else if (preset === 'custom') {
    if (isJianguoyunUrl(els.cfgBaseUrl.value)) {
      els.cfgBaseUrl.value = '';
    }
    els.cfgBaseUrl.placeholder = 'https://your-webdav-host/dav/';
    els.cfgPassword.placeholder = 'WebDAV 密码或应用 Token';
  }
}

function renderProxySnippet() {
  for (const tab of els.codeTabs) {
    tab.classList.toggle('active', tab.dataset.snippet === state.activeSnippet);
  }
  els.proxyCodeBox.textContent = PROXY_SNIPPETS[state.activeSnippet];
}

function openConfigModal() {
  els.cfgBaseUrl.value = state.config.baseUrl || JIANGUOYUN_BASE_URL;
  els.cfgFolder.value = state.config.folder ?? DEFAULT_FOLDER;
  els.cfgUsername.value = state.config.username || '';
  els.cfgPassword.value = state.config.password || '';
  els.cfgPassword.type = 'password';
  els.togglePwBtn.textContent = '显示';
  els.cfgProxyUrl.value = state.config.proxyUrl || '';
  els.cfgRemember.checked = state.config.remember !== false;

  const initialPreset =
    state.config.mode === 'local'
      ? 'jianguoyun'
      : isJianguoyunUrl(state.config.baseUrl)
      ? 'jianguoyun'
      : 'custom';
  applyPresetUI(initialPreset);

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
    saveConfig({
      ...state.config,
      mode: 'local',
      password: '',
    });
    state.syncStatus = 'local';
    state.syncMessage = '';
    renderSyncStatus();
    closeConfigModal();
    showToast('已切换为仅本地模式');
    return;
  }

  const candidate = {
    mode: 'webdav',
    baseUrl: normalizeBaseUrl(els.cfgBaseUrl.value),
    folder: normalizeFolder(els.cfgFolder.value || DEFAULT_FOLDER),
    username: els.cfgUsername.value.trim(),
    password: els.cfgPassword.value,
    proxyUrl: els.cfgProxyUrl.value.trim(),
    remember: els.cfgRemember.checked,
  };

  if (!candidate.baseUrl) {
    setConfigFeedback('请填写 WebDAV 服务器地址。', 'error');
    return;
  }
  if (!candidate.username || !candidate.password) {
    setConfigFeedback('请填写账号与应用密码。', 'error');
    return;
  }

  els.connectSubmitBtn.disabled = true;
  setConfigFeedback('正在验证账号并检查云端目录…', 'info');

  try {
    const client = new WebDAVClient(candidate);
    const { created } = await client.connectAndEnsureFolder();

    saveConfig(candidate);
    saveSyncMeta({ etag: null, lastModified: null, lastSyncedAt: 0 });
    setConfigFeedback(
      created ? `连接成功，已自动创建目录 ${candidate.folder}，正在合并同步数据…` : '验证通过，正在合并同步数据…',
      'success'
    );

    const ok = await syncWithCloud({ silent: true, forcePull: true });
    if (ok) {
      closeConfigModal();
      showToast(created ? `已登录并创建目录「${candidate.folder}」` : '已登录 WebDAV 并完成云端同步');
    } else {
      setConfigFeedback(state.syncMessage || '目录校验通过，但同步数据失败。', 'error');
    }
  } catch (err) {
    setConfigFeedback(err?.message || '连接失败，请检查配置。', 'error');
    if (err && err.code === 'CORS_BLOCKED') {
      els.proxyGuide.open = true;
    }
  } finally {
    els.connectSubmitBtn.disabled = false;
  }
}

// ---------- Import & Export ----------
function triggerDownload(filename, content, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

// ---------- Mobile Drawer & Theme ----------
function closeMobileSidebar() {
  els.workspace.classList.remove('sidebar-open');
}

function toggleTheme() {
  const isDark = document.documentElement.dataset.theme === 'dark';
  const next = isDark ? 'light' : 'dark';
  if (next === 'dark') {
    document.documentElement.dataset.theme = 'dark';
  } else {
    delete document.documentElement.dataset.theme;
  }
  try {
    localStorage.setItem(STORAGE_KEYS.SITE_THEME, next);
  } catch {}
}

// ---------- Event Bindings ----------
function bindEvents() {
  els.mobileMenuBtn.addEventListener('click', () => {
    els.workspace.classList.toggle('sidebar-open');
  });
  els.sidebarBackdrop.addEventListener('click', closeMobileSidebar);
  els.mobileBackBtn.addEventListener('click', () => {
    els.workspace.classList.remove('mobile-editor-open');
  });

  els.themeToggleBtn.addEventListener('click', toggleTheme);
  els.connectionBtn.addEventListener('click', openConfigModal);
  els.openConfigBtn.addEventListener('click', () => {
    closeMobileSidebar();
    openConfigModal();
  });
  els.syncNowBtn.addEventListener('click', () => {
    syncWithCloud({ silent: false, forcePull: true });
  });

  // Search, Filter & Sort
  els.searchInput.addEventListener('input', (e) => {
    state.searchQuery = e.target.value;
    renderList();
  });

  for (const btn of els.typeFilterBtns) {
    btn.addEventListener('click', () => {
      state.typeFilter = btn.dataset.typeFilter;
      for (const b of els.typeFilterBtns) {
        b.classList.toggle('active', b === btn);
      }
      renderList();
    });
  }

  els.sortSelect.addEventListener('change', (e) => {
    state.sortBy = e.target.value;
    renderList();
  });

  // Quick Add
  els.quickTypeBtn.addEventListener('click', () => {
    state.quickIsTodo = !state.quickIsTodo;
    renderList();
  });

  els.quickAddForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = els.quickInput.value.trim();
    if (!text) return;
    els.quickInput.value = '';
    createItem({ title: text, content: '', isTodo: state.quickIsTodo });
  });

  els.emptyNewBtn.addEventListener('click', () => {
    createItem({ title: '', content: '', isTodo: false });
    els.editorTitle.focus();
  });

  // Editor Events
  els.editorTitle.addEventListener('input', (e) => {
    updateSelectedItem({ title: e.target.value });
  });

  els.editorContent.addEventListener('input', (e) => {
    updateSelectedItem({ content: e.target.value });
  });

  els.toggleTodoBtn.addEventListener('click', () => {
    const item = getSelectedItem();
    if (!item) return;
    updateSelectedItem({ isTodo: !item.isTodo, done: item.isTodo ? false : item.done });
  });

  els.toggleDoneBtn.addEventListener('click', () => {
    const item = getSelectedItem();
    if (!item) return;
    updateSelectedItem({ done: !item.done });
  });

  els.togglePinBtn.addEventListener('click', () => {
    const item = getSelectedItem();
    if (!item) return;
    updateSelectedItem({ pinned: !item.pinned });
  });

  els.editorGroupSelect.addEventListener('change', (e) => {
    updateSelectedItem({ groupId: e.target.value });
  });

  els.togglePreviewBtn.addEventListener('click', () => {
    state.previewMode = !state.previewMode;
    renderEditor();
  });

  els.deleteItemBtn.addEventListener('click', deleteSelectedItem);

  // Group Modal
  els.newGroupBtn.addEventListener('click', () => openGroupModal(null));
  els.closeGroupBtn.addEventListener('click', closeGroupModal);
  els.cancelGroupBtn.addEventListener('click', closeGroupModal);
  els.groupModal.addEventListener('click', (e) => {
    if (e.target === els.groupModal) closeGroupModal();
  });

  els.groupForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const name = els.groupNameInput.value.trim();
    if (!name) return;
    const now = Date.now();

    if (state.editingGroupId) {
      const target = state.dataset.groups.find((g) => g.id === state.editingGroupId);
      if (target) {
        target.name = name;
        target.color = state.selectedGroupColor;
        target.updatedAt = now;
      }
    } else {
      const newGroup = {
        id: generateId('grp'),
        name,
        color: state.selectedGroupColor,
        order: getActiveGroups().length,
        createdAt: now,
        updatedAt: now,
        deleted: false,
      };
      state.dataset.groups.push(newGroup);
      state.activeView = `group:${newGroup.id}`;
    }

    closeGroupModal();
    markLocalChanged();
    renderAll();
  });

  // Config Modal
  els.closeConfigBtn.addEventListener('click', closeConfigModal);
  els.cancelConfigBtn.addEventListener('click', closeConfigModal);
  els.configModal.addEventListener('click', (e) => {
    if (e.target === els.configModal) closeConfigModal();
  });

  for (const tab of els.presetTabs) {
    tab.addEventListener('click', () => applyPresetUI(tab.dataset.preset));
  }

  els.togglePwBtn.addEventListener('click', () => {
    const showing = els.cfgPassword.type === 'text';
    els.cfgPassword.type = showing ? 'password' : 'text';
    els.togglePwBtn.textContent = showing ? '显示' : '隐藏';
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
      showToast('复制失败，请手动选中代码复制');
    }
  });

  els.disconnectBtn.addEventListener('click', () => {
    clearTimeout(state.syncTimer);
    saveConfig({
      ...state.config,
      mode: 'local',
      password: '',
    });
    saveSyncMeta({ etag: null, lastModified: null, lastSyncedAt: 0 });
    state.syncStatus = 'local';
    state.syncMessage = '';
    renderSyncStatus();
    closeConfigModal();
    showToast('已退出 WebDAV 登录（本地缓存保留）');
  });

  els.configForm.addEventListener('submit', handleConfigSubmit);

  // Import & Export
  els.exportMdBtn.addEventListener('click', () => {
    const md = exportDatasetToMarkdown(state.dataset);
    const stamp = new Date().toISOString().slice(0, 10);
    triggerDownload(`webdav-notes-${stamp}.md`, md, 'text/markdown;charset=utf-8');
    showToast('已导出 Markdown 文件');
  });

  els.exportJsonBtn.addEventListener('click', () => {
    const stamp = new Date().toISOString().slice(0, 10);
    triggerDownload(
      `webdav-notes-backup-${stamp}.json`,
      JSON.stringify(state.dataset, null, 2),
      'application/json;charset=utf-8'
    );
    showToast('已导出 JSON 备份');
  });

  els.importJsonBtn.addEventListener('click', () => {
    els.importFileInput.click();
  });

  els.importFileInput.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const { dataset } = mergeDatasets(state.dataset, parsed);
      state.dataset = dataset;
      markLocalChanged();
      renderAll();
      showToast('导入并合并成功');
    } catch {
      showToast('导入失败：请选择合法的备份 JSON 文件');
    }
  });

  // Keyboard shortcuts
  document.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      if (isWebDAVReady()) {
        syncWithCloud({ silent: false, forcePull: true });
      } else {
        saveLocalDataset(state.dataset);
        showToast('已保存本地');
      }
      return;
    }

    if (e.key === 'Escape') {
      if (!els.configModal.hidden) closeConfigModal();
      if (!els.groupModal.hidden) closeGroupModal();
      return;
    }

    const activeTag = document.activeElement?.tagName;
    const isTyping = activeTag === 'INPUT' || activeTag === 'TEXTAREA' || activeTag === 'SELECT';
    if (!isTyping && e.key === '/') {
      e.preventDefault();
      els.searchInput.focus();
    }
  });

  // Flush pending sync when switching away on mobile/desktop
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && state.dirty && isWebDAVReady()) {
      syncWithCloud({ silent: true });
    } else if (document.visibilityState === 'visible' && isWebDAVReady()) {
      syncWithCloud({ silent: true });
    }
  });
}

// ---------- Boot ----------
function init() {
  bindEvents();
  if (isWebDAVReady()) {
    state.syncStatus = 'connected';
    renderAll();
    syncWithCloud({ silent: true, forcePull: true });
  } else {
    state.syncStatus = 'local';
    renderAll();
  }
}

init();
