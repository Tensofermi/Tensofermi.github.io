/**
 * Dataset schema, commutative CRDT-like LWW merge, safe Markdown renderer
 * (with protected inline code/links, multi-line quotes, GFM tables, interactive checklists),
 * outline extractor, and export helpers. Pure ES module (browser + Node.js).
 */

export const SCHEMA_VERSION = 1;
export const DEFAULT_GROUP_ID = 'inbox';
export const DEFAULT_PAGE_ICON = '📄';
export const TOMBSTONE_RETENTION_DAYS = 365;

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
        '- [x] 点击左下角连接你的 WebDAV 网盘（推荐使用应用专用密码）',
        '- [ ] 左侧按项目建立文件夹，点击项目名查看卡片总览，点击 `+` 新建页面',
        '- [ ] 在阅读模式下**直接点击复选框**即可勾选待办，自动写回 Markdown 并同步',
        '- [ ] 写作时输入 `/` 呼出斜杠命令菜单，使用快速搜索跳转任意页面',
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
    changedFromLocal: groupMerge.changedFromLocal || itemMerge.changedFromLocal || repairedOrphan,
    changedFromRemote: groupMerge.changedFromRemote || itemMerge.changedFromRemote || repairedOrphan,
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
        if (it.deleted && it.updatedAt < compactCutoff && (it.content || it.title || it.tags?.length)) {
          return { ...it, title: '', content: '', tags: [] };
        }
        return it;
      }),
  };
}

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

/**
 * Inline Markdown formatter that protects inline `code` spans and link URLs
 * from being corrupted by bold/italic/strikethrough regexes.
 * Input MUST already be HTML-escaped via escapeHtml().
 */
export function renderInlineMarkdown(escapedText) {
  const slots = [];
  const stash = (html) => {
    const token = `\u0000MD${slots.length}\u0000`;
    slots.push(html);
    return token;
  };

  // 1. Protect inline code first so *, **, ~~ inside backticks stay verbatim
  let out = escapedText.replace(/`([^`\n]+)`/g, (_, code) => stash(`<code>${code}</code>`));

  // 2. Protect safe links (label stays literal text, URL never mangled by emphasis)
  out = out.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, rawHref) => {
    const href = rawHref.replace(/&amp;/g, '&').trim();
    if (/^(https?:\/\/|mailto:)/i.test(href)) {
      return stash(`<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${label}</a>`);
    }
    return stash(label);
  });

  // 3. Emphasis & strikethrough on remaining prose only
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
  out = out.replace(/~~([^~]+)~~/g, '<del>$1</del>');

  // 4. Restore protected tokens
  out = out.replace(/\u0000MD(\d+)\u0000/g, (_, idx) => slots[Number(idx)] ?? '');
  return out;
}

function splitTableRow(line) {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|')) trimmed = trimmed.slice(0, -1);
  return trimmed.split('|').map((cell) => cell.trim());
}

function isTableSeparator(line) {
  const cells = splitTableRow(line);
  return cells.length >= 2 && cells.every((c) => /^:?-{3,}:?$/.test(c));
}

/**
 * XSS-safe Markdown renderer with heading anchors, interactive checklists,
 * multi-line blockquotes, and GFM tables.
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
  let listTag = null;
  let quoteLines = [];
  let headingIdx = 0;

  const closeList = () => {
    if (listTag) {
      html.push(`</${listTag}>`);
      listTag = null;
    }
  };

  const flushQuote = () => {
    if (quoteLines.length > 0) {
      const inner = quoteLines.map((l) => renderInlineMarkdown(escapeHtml(l))).join('<br>');
      html.push(`<blockquote>${inner}</blockquote>`);
      quoteLines = [];
    }
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const trimmed = line.trim();

    if (trimmed.startsWith('```')) {
      closeList();
      flushQuote();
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
      flushQuote();
      continue;
    }

    // Multi-line blockquote
    if (trimmed.startsWith('>')) {
      closeList();
      quoteLines.push(trimmed.replace(/^>\s?/, ''));
      continue;
    }
    flushQuote();

    // GFM Table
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
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
        bodyRows.push(splitTableRow(lines[i]));
        i += 1;
      }
      i -= 1;

      const ths = headers
        .map((h, idx) => `<th style="text-align:${alignments[idx] || 'left'}">${renderInlineMarkdown(escapeHtml(h))}</th>`)
        .join('');
      const trs = bodyRows
        .map((row) => {
          const tds = headers
            .map((_, idx) => `<td style="text-align:${alignments[idx] || 'left'}">${renderInlineMarkdown(escapeHtml(row[idx] ?? ''))}</td>`)
            .join('');
          return `<tr>${tds}</tr>`;
        })
        .join('');
      html.push(`<div class="md-table-wrap"><table class="md-table"><thead><tr>${ths}</tr></thead><tbody>${trs}</tbody></table></div>`);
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
      html.push(
        `<li class="md-task ${checked ? 'is-checked' : ''}" style="margin-left:${indent * 18}px"><button type="button" class="md-check-btn" data-task-line="${i}" aria-pressed="${checked}" aria-label="${checked ? '取消勾选' : '勾选完成'}">${checked ? '✓' : ''}</button><span class="md-task-text">${renderInlineMarkdown(escapeHtml(taskMatch[3]))}</span></li>`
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
      html.push(`<li style="margin-left:${indent * 18}px">${renderInlineMarkdown(escapeHtml(bulletMatch[2]))}</li>`);
      continue;
    }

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
  flushQuote();
  if (inCodeBlock && codeLines.length) {
    html.push(`<div class="md-code-wrap"><pre><code>${escapeHtml(codeLines.join('\n'))}</code></pre></div>`);
  }

  return html.join('\n');
}
