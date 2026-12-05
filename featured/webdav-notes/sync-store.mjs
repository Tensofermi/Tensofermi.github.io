/**
 * Dataset schema, multi-device conflict-free merge, safe Markdown renderer,
 * and JSON/Markdown export helpers. Pure ES module (browser + Node.js).
 */

export const SCHEMA_VERSION = 1;
export const DEFAULT_GROUP_ID = 'inbox';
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

export function createStarterDataset(now = Date.now()) {
  const defaultGroups = [
    {
      id: DEFAULT_GROUP_ID,
      name: '收件箱',
      color: '#2563eb',
      order: 0,
      createdAt: now,
      updatedAt: now,
      deleted: false,
    },
    {
      id: 'work',
      name: '工作与研究',
      color: '#0f766e',
      order: 1,
      createdAt: now,
      updatedAt: now,
      deleted: false,
    },
    {
      id: 'life',
      name: '日常清单',
      color: '#d97706',
      order: 2,
      createdAt: now,
      updatedAt: now,
      deleted: false,
    },
  ];

  const defaultItems = [
    {
      id: 'welcome_note',
      groupId: DEFAULT_GROUP_ID,
      title: '欢迎使用 WebDAV Cloud Notes',
      content: [
        '这是一个面向 PC 与手机浏览器的分组 Todo / 笔记工作台，所有内容保存在你自己的 WebDAV 网盘中（如坚果云、Nextcloud、自建 WebDAV）。',
        '',
        '- [x] 点击左上角「连接网盘」填入 WebDAV 账号与应用密码即可登录同步',
        '- [ ] 左侧创建不同分组（Group）整理待办与文字笔记',
        '- [ ] 支持多端离线编辑，联网时自动按条目时间戳合并，不互相覆盖',
        '',
        '提示：在手机浏览器中可以将本页「添加到主屏幕」，获得类似 App 的全屏体验。',
      ].join('\n'),
      isTodo: false,
      done: false,
      pinned: true,
      createdAt: now,
      updatedAt: now,
      deleted: false,
    },
    {
      id: 'welcome_todo',
      groupId: DEFAULT_GROUP_ID,
      title: '配置坚果云 WebDAV 应用密码并测试同步',
      content: '在坚果云网页端「账户信息 → 安全选项 → 第三方应用管理」添加应用密码后，在右上角连接网盘即可开始多端同步。',
      isTodo: true,
      done: false,
      pinned: false,
      createdAt: now - 1000,
      updatedAt: now - 1000,
      deleted: false,
    },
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
        name: '收件箱',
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
  const createdAt = Number.isFinite(Number(raw.createdAt)) ? Number(raw.createdAt) : fallbackTime;
  const updatedAt = Number.isFinite(Number(raw.updatedAt)) ? Number(raw.updatedAt) : createdAt;
  return {
    id: String(raw.id),
    name: String(raw.name || '未命名分组').slice(0, 60),
    color: typeof raw.color === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(raw.color) ? raw.color : GROUP_COLORS[index % GROUP_COLORS.length],
    order: Number.isFinite(Number(raw.order)) ? Number(raw.order) : index,
    createdAt,
    updatedAt,
    deleted: Boolean(raw.deleted),
  };
}

function sanitizeItem(raw, fallbackTime = Date.now()) {
  if (!raw || typeof raw !== 'object' || !raw.id) return null;
  const createdAt = Number.isFinite(Number(raw.createdAt)) ? Number(raw.createdAt) : fallbackTime;
  const updatedAt = Number.isFinite(Number(raw.updatedAt)) ? Number(raw.updatedAt) : createdAt;
  return {
    id: String(raw.id),
    groupId: String(raw.groupId || DEFAULT_GROUP_ID),
    title: String(raw.title ?? '').slice(0, 200),
    content: String(raw.content ?? ''),
    isTodo: Boolean(raw.isTodo),
    done: Boolean(raw.done),
    pinned: Boolean(raw.pinned),
    createdAt,
    updatedAt,
    deleted: Boolean(raw.deleted),
  };
}

export function normalizeDataset(raw, now = Date.now()) {
  if (!raw || typeof raw !== 'object') {
    return createEmptyDataset(now);
  }
  const groups = Array.isArray(raw.groups)
    ? raw.groups.map((g, i) => sanitizeGroup(g, now, i)).filter(Boolean)
    : [];
  const items = Array.isArray(raw.items)
    ? raw.items.map((it) => sanitizeItem(it, now)).filter(Boolean)
    : [];

  // Ensure at least one active inbox group exists if no active groups exist
  const hasActiveGroup = groups.some((g) => !g.deleted);
  if (!hasActiveGroup) {
    const existingInbox = groups.find((g) => g.id === DEFAULT_GROUP_ID);
    if (existingInbox) {
      existingInbox.deleted = false;
      existingInbox.updatedAt = Math.max(existingInbox.updatedAt, now);
    } else {
      groups.unshift({
        id: DEFAULT_GROUP_ID,
        name: '收件箱',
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

/**
 * Deterministic LWW (Last-Write-Wins) per-record merge with soft-delete tombstones.
 * Prevents PC & mobile edits from silently overwriting each other.
 */
function mergeRecords(localList, remoteList, { preferLocalOnTie = true } = {}) {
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

    if (rem.updatedAt > loc.updatedAt) {
      map.set(rem.id, rem);
      changedFromLocal = true;
    } else if (loc.updatedAt > rem.updatedAt) {
      changedFromRemote = true;
    } else {
      // Exact timestamp tie: compare serialized state; deterministic choice
      const same = JSON.stringify(loc) === JSON.stringify(rem);
      if (!same) {
        if (preferLocalOnTie) {
          changedFromRemote = true;
        } else {
          map.set(rem.id, rem);
          changedFromLocal = true;
        }
      }
    }
  }

  // Check if local has records remote doesn't have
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

export function mergeDatasets(localRaw, remoteRaw, now = Date.now()) {
  const local = normalizeDataset(localRaw, now);
  if (!remoteRaw) {
    return {
      dataset: local,
      changedFromLocal: false,
      changedFromRemote: true,
    };
  }
  const remote = normalizeDataset(remoteRaw, now);

  const groupMerge = mergeRecords(local.groups, remote.groups);
  const itemMerge = mergeRecords(local.items, remote.items);

  groupMerge.merged.sort((a, b) => a.order - b.order || a.createdAt - b.createdAt);

  // Repair orphan items whose group no longer exists or is deleted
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
    changedFromLocal: groupMerge.changedFromLocal || itemMerge.changedFromLocal || repairedOrphan,
    changedFromRemote: groupMerge.changedFromRemote || itemMerge.changedFromRemote || repairedOrphan,
  };
}

/**
 * Prune deleted tombstones older than maxAgeDays (default 30 days)
 * to keep JSON compact over time.
 */
export function pruneOldTombstones(dataset, now = Date.now(), maxAgeDays = 30) {
  const cutoff = now - maxAgeDays * 24 * 60 * 60 * 1000;
  return {
    version: SCHEMA_VERSION,
    groups: dataset.groups.filter((g) => !g.deleted || g.updatedAt >= cutoff),
    items: dataset.items.filter((it) => !it.deleted || it.updatedAt >= cutoff),
  };
}

/**
 * Export active groups & items as clean readable Markdown.
 */
export function exportDatasetToMarkdown(dataset) {
  const activeGroups = dataset.groups
    .filter((g) => !g.deleted)
    .sort((a, b) => a.order - b.order || a.createdAt - b.createdAt);
  const activeItems = dataset.items
    .filter((it) => !it.deleted)
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt);

  const lines = [
    '# WebDAV Cloud Notes 导出备份',
    '',
    `> 导出时间：${new Date().toLocaleString('zh-CN', { hour12: false })}`,
    '',
  ];

  for (const group of activeGroups) {
    const groupItems = activeItems.filter((it) => it.groupId === group.id);
    lines.push(`## ${group.name} (${groupItems.length})`, '');
    if (groupItems.length === 0) {
      lines.push('_暂无条目_', '');
      continue;
    }
    for (const item of groupItems) {
      const prefix = item.isTodo ? (item.done ? '[x] ' : '[ ] ') : '';
      const pinMark = item.pinned ? ' ★' : '';
      lines.push(`### ${prefix}${item.title || '无标题'}${pinMark}`, '');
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

function renderInlineMarkdown(escapedText) {
  let out = escapedText;
  // Inline code
  out = out.replace(/`([^`]+)`/g, '<code>$1</code>');
  // Bold
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  // Italic
  out = out.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
  // Strikethrough
  out = out.replace(/~~([^~]+)~~/g, '<del>$1</del>');
  // Safe links (http, https, mailto only)
  out = out.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, rawHref) => {
    const href = rawHref.replace(/&amp;/g, '&').trim();
    if (/^(https?:\/\/|mailto:)/i.test(href)) {
      return `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
    }
    return label;
  });
  return out;
}

/**
 * XSS-safe lightweight Markdown renderer for note preview.
 * Escapes all HTML first before applying formatting rules.
 */
export function renderSafeMarkdown(source) {
  const text = String(source || '').replace(/\r\n?/g, '\n');
  if (!text.trim()) {
    return '<p class="md-empty">暂无正文内容</p>';
  }

  const lines = text.split('\n');
  const html = [];
  let inCodeBlock = false;
  let codeLines = [];
  let inList = false;

  const closeList = () => {
    if (inList) {
      html.push('</ul>');
      inList = false;
    }
  };

  for (const line of lines) {
    if (line.trim().startsWith('```')) {
      closeList();
      if (!inCodeBlock) {
        inCodeBlock = true;
        codeLines = [];
      } else {
        html.push(`<pre><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
        inCodeBlock = false;
        codeLines = [];
      }
      continue;
    }

    if (inCodeBlock) {
      codeLines.push(line);
      continue;
    }

    const trimmed = line.trim();
    if (!trimmed) {
      closeList();
      continue;
    }

    // Headings
    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      closeList();
      const level = headingMatch[1].length;
      html.push(`<h${level}>${renderInlineMarkdown(escapeHtml(headingMatch[2]))}</h${level}>`);
      continue;
    }

    // Blockquote
    if (trimmed.startsWith('>')) {
      closeList();
      const quoteBody = trimmed.replace(/^>\s?/, '');
      html.push(`<blockquote>${renderInlineMarkdown(escapeHtml(quoteBody))}</blockquote>`);
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,})$/.test(trimmed)) {
      closeList();
      html.push('<hr>');
      continue;
    }

    // Task list item
    const taskMatch = trimmed.match(/^[-*]\s+\[([ xX])\]\s+(.*)$/);
    if (taskMatch) {
      if (!inList) {
        html.push('<ul class="md-list">');
        inList = true;
      }
      const checked = taskMatch[1].toLowerCase() === 'x';
      html.push(
        `<li class="md-task ${checked ? 'is-checked' : ''}"><span class="md-check">${checked ? '✓' : ''}</span><span>${renderInlineMarkdown(escapeHtml(taskMatch[2]))}</span></li>`
      );
      continue;
    }

    // Bullet list item
    const bulletMatch = trimmed.match(/^[-*+]\s+(.*)$/);
    if (bulletMatch) {
      if (!inList) {
        html.push('<ul class="md-list">');
        inList = true;
      }
      html.push(`<li>${renderInlineMarkdown(escapeHtml(bulletMatch[1]))}</li>`);
      continue;
    }

    closeList();
    html.push(`<p>${renderInlineMarkdown(escapeHtml(trimmed))}</p>`);
  }

  closeList();
  if (inCodeBlock && codeLines.length) {
    html.push(`<pre><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
  }

  return html.join('\n');
}
