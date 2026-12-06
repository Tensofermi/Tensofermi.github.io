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
  const hasOrder =
    raw.order !== null &&
    raw.order !== undefined &&
    raw.order !== '' &&
    Number.isFinite(Number(raw.order));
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
    order: hasOrder ? Number(raw.order) : null,
    createdAt,
    updatedAt,
    deleted: Boolean(raw.deleted),
  };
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
            `<div class="md-mermaid-wrap" data-mermaid-state="pending"><div class="md-mermaid-header"><span class="md-mermaid-badge">MERMAID</span><div class="md-mermaid-actions"><button type="button" class="md-mermaid-btn" data-mermaid-zoom>原始尺寸</button><button type="button" class="md-mermaid-btn" data-mermaid-toggle>查看源码</button></div></div><div class="md-mermaid-stage" aria-live="polite"><div class="md-mermaid-status">正在加载 Mermaid 图表…</div></div><pre class="md-mermaid-source"><code>${escapeHtml(rawCode)}</code></pre></div>`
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

    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      closeList();
      const level = headingMatch[1].length;
      if (ctx.assignHeadingIds) {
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
      html.push(
        `<li class="md-task ${checked ? 'is-checked' : ''}" style="margin-left:${indent * 18}px"><button type="button" class="md-check-btn" data-task-line="${i}" aria-pressed="${checked}" aria-label="${checked ? '取消勾选' : '勾选完成'}">${checked ? '✓' : ''}</button><span class="md-task-text">${renderInlineRaw(taskMatch[3], options)}</span></li>`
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
