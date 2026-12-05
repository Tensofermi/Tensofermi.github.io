/**
 * Dataset schema, multi-device conflict-free merge, interactive Markdown parser/renderer,
 * outline extractor, task aggregator, and export helpers. Pure ES module (browser + Node.js).
 */

export const SCHEMA_VERSION = 1;
export const DEFAULT_GROUP_ID = 'inbox';
export const DEFAULT_PAGE_ICON = '📄';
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

export function createStarterDataset(now = Date.now()) {
  const defaultGroups = [
    {
      id: DEFAULT_GROUP_ID,
      name: '快速记录',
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
      name: '日常计划',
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
      icon: '✨',
      tags: ['指南'],
      title: '欢迎使用 WebDAV Notes 知识库',
      content: [
        '> 基于 WebDAV（坚果云 / 自建网盘）的多端个人笔记空间，支持 PC 与手机浏览器实时同步。',
        '',
        '## 快速上手',
        '- [x] 点击左下角或右上角连接你的 WebDAV 网盘',
        '- [ ] 左侧按项目建立文件夹，点击项目名查看卡片总览，点击 `+` 新建页面',
        '- [ ] 在阅读模式下**直接点击复选框**即可勾选待办，自动写回 Markdown 并同步',
        '- [ ] 写作时输入 `/` 呼出斜杠命令菜单，按 `Ctrl/Cmd + K` 快速搜索跳转任意页面',
      ].join('\n'),
      isTodo: false,
      done: false,
      pinned: true,
      createdAt: now,
      updatedAt: now,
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
  const createdAt = Number.isFinite(Number(raw.createdAt)) ? Number(raw.createdAt) : fallbackTime;
  const updatedAt = Number.isFinite(Number(raw.updatedAt)) ? Number(raw.updatedAt) : createdAt;
  return {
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

function sanitizeItem(raw, fallbackTime = Date.now()) {
  if (!raw || typeof raw !== 'object' || !raw.id) return null;
  const createdAt = Number.isFinite(Number(raw.createdAt)) ? Number(raw.createdAt) : fallbackTime;
  const updatedAt = Number.isFinite(Number(raw.updatedAt)) ? Number(raw.updatedAt) : createdAt;
  const icon = typeof raw.icon === 'string' && raw.icon.trim() ? raw.icon.trim().slice(0, 8) : '';
  return {
    id: String(raw.id),
    groupId: String(raw.groupId || DEFAULT_GROUP_ID),
    icon,
    tags: sanitizeTags(raw.tags),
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

export function pruneOldTombstones(dataset, now = Date.now(), maxAgeDays = 30) {
  const cutoff = now - maxAgeDays * 24 * 60 * 60 * 1000;
  return {
    version: SCHEMA_VERSION,
    groups: dataset.groups.filter((g) => !g.deleted || g.updatedAt >= cutoff),
    items: dataset.items.filter((it) => !it.deleted || it.updatedAt >= cutoff),
  };
}

/**
 * Extract Markdown checklist tasks (`- [ ]` / `- [x]`) outside fenced code blocks.
 * Returns { tasks: [{ lineIndex, checked, text }], total, done }.
 */
export function extractChecklistTasks(markdown) {
  const lines = String(markdown || '').replace(/\r\n?/g, '\n').split('\n');
  const tasks = [];
  let inCode = false;

  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (trimmed.startsWith('```')) {
      inCode = !inCode;
      continue;
    }
    if (inCode) continue;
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

/**
 * Toggle a single Markdown checklist item by 0-based line index.
 */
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

/**
 * Extract document headings (#..####) for Obsidian-style right Outline TOC.
 */
export function extractOutline(markdown) {
  const lines = String(markdown || '').replace(/\r\n?/g, '\n').split('\n');
  const headings = [];
  let inCode = false;
  let headingIdx = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (trimmed.startsWith('```')) {
      inCode = !inCode;
      continue;
    }
    if (inCode) continue;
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

/**
 * Compute aggregate task stats for an item (combines Markdown checklists + standalone isTodo flag).
 */
export function getItemTaskStats(item) {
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
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt);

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

export function renderInlineMarkdown(escapedText) {
  let out = escapedText;
  out = out.replace(/`([^`]+)`/g, '<code>$1</code>');
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
  out = out.replace(/~~([^~]+)~~/g, '<del>$1</del>');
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
 * XSS-safe Markdown renderer with heading anchors and interactive checkbox line bindings.
 */
export function renderSafeMarkdown(source) {
  const text = String(source || '').replace(/\r\n?/g, '\n');
  if (!text.trim()) {
    return '<p class="md-empty">这里还没有内容，点击右上角「编辑」或直接双击此处开始书写…</p>';
  }

  const lines = text.split('\n');
  const html = [];
  let inCodeBlock = false;
  let codeLang = '';
  let codeLines = [];
  let listTag = null; // 'ul' | 'ol' | null
  let headingIdx = 0;

  const closeList = () => {
    if (listTag) {
      html.push(`</${listTag}>`);
      listTag = null;
    }
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const trimmed = line.trim();

    if (trimmed.startsWith('```')) {
      closeList();
      if (!inCodeBlock) {
        inCodeBlock = true;
        codeLang = trimmed.slice(3).trim().slice(0, 24);
        codeLines = [];
      } else {
        const langBadge = codeLang ? `<span class="md-code-lang">${escapeHtml(codeLang)}</span>` : '';
        html.push(`<div class="md-code-wrap">${langBadge}<pre><code>${escapeHtml(codeLines.join('\n'))}</code></pre></div>`);
        inCodeBlock = false;
        codeLang = '';
        codeLines = [];
      }
      continue;
    }

    if (inCodeBlock) {
      codeLines.push(line);
      continue;
    }

    if (!trimmed) {
      closeList();
      continue;
    }

    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      closeList();
      const level = headingMatch[1].length;
      const anchor = `doc-h-${headingIdx}`;
      headingIdx += 1;
      html.push(`<h${level} id="${anchor}">${renderInlineMarkdown(escapeHtml(headingMatch[2]))}</h${level}>`);
      continue;
    }

    if (trimmed.startsWith('>')) {
      closeList();
      const quoteBody = trimmed.replace(/^>\s?/, '');
      html.push(`<blockquote>${renderInlineMarkdown(escapeHtml(quoteBody))}</blockquote>`);
      continue;
    }

    if (/^(-{3,}|\*{3,})$/.test(trimmed)) {
      closeList();
      html.push('<hr>');
      continue;
    }

    // Interactive Task List item
    const taskMatch = line.match(/^(\s*)[-*+]\s+\[([ xX])\]\s+(.*)$/);
    if (taskMatch) {
      if (listTag !== 'ul') {
        closeList();
        html.push('<ul class="md-list">');
        listTag = 'ul';
      }
      const indent = Math.min(Math.floor(taskMatch[1].length / 2), 3);
      const checked = taskMatch[2].toLowerCase() === 'x';
      html.push(
        `<li class="md-task ${checked ? 'is-checked' : ''}" style="margin-left:${indent * 18}px"><button type="button" class="md-check-btn" data-task-line="${i}" aria-pressed="${checked}" aria-label="${checked ? '取消勾选' : '勾选完成'}">${checked ? '✓' : ''}</button><span class="md-task-text">${renderInlineMarkdown(escapeHtml(taskMatch[3]))}</span></li>`
      );
      continue;
    }

    // Unordered list
    const bulletMatch = line.match(/^(\s*)[-*+]\s+(.*)$/);
    if (bulletMatch) {
      if (listTag !== 'ul') {
        closeList();
        html.push('<ul class="md-list">');
        listTag = 'ul';
      }
      const indent = Math.min(Math.floor(bulletMatch[1].length / 2), 3);
      html.push(`<li style="margin-left:${indent * 18}px">${renderInlineMarkdown(escapeHtml(bulletMatch[2]))}</li>`);
      continue;
    }

    // Ordered list
    const orderedMatch = line.match(/^(\s*)\d+\.\s+(.*)$/);
    if (orderedMatch) {
      if (listTag !== 'ol') {
        closeList();
        html.push('<ol class="md-olist">');
        listTag = 'ol';
      }
      html.push(`<li>${renderInlineMarkdown(escapeHtml(orderedMatch[2]))}</li>`);
      continue;
    }

    closeList();
    html.push(`<p>${renderInlineMarkdown(escapeHtml(trimmed))}</p>`);
  }

  closeList();
  if (inCodeBlock && codeLines.length) {
    html.push(`<div class="md-code-wrap"><pre><code>${escapeHtml(codeLines.join('\n'))}</code></pre></div>`);
  }

  return html.join('\n');
}
