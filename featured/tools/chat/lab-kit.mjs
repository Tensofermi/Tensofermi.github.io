// Shared helpers for the Chat and Mulit views of Trajectory Lab: DOM, safe Markdown, storage,
// downloads, ATIF export and the hand-off into Slate.

export const SLATE_HANDOFF_KEY = 'trajectory-lab:chat-draft';
export const SLATE_URL = '/featured/trajectory-lab/';
export const ARCHIVE_URL = '/featured/trajectory-lab/trajectory.html';

export function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k === 'value') el.value = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(Infinity).filter(c => c != null && c !== false));
  return el;
}

export const uid = () => (crypto.randomUUID?.() || Date.now().toString(36) + Math.random().toString(36).slice(2));
export const fmtInt = n => (n == null ? '–' : Number(n).toLocaleString('en-US'));
export function fmtTime(ms) {
  const d = new Date(ms);
  const today = new Date();
  return d.toDateString() === today.toDateString()
    ? d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

// --- Markdown (escaped first; only a safe subset becomes HTML) ----------------------------------
const esc = s => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function inline(src) {
  const codes = [];
  let s = src.replace(/`([^`\n]+)`/g, (_, c) => { codes.push(c); return `\u0000${codes.length - 1}\u0000`; });
  s = esc(s);
  s = s.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, t, u) => `<a href="${u}" target="_blank" rel="noopener noreferrer">${t}</a>`);
  s = s.replace(/(^|[\s(])(https?:\/\/[^\s<)]+?)([.,;:!?]*)(?=\s|$|\))/g, (_, pre, u, tail) => `${pre}<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>${tail}`);
  s = s.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>').replace(/__([^_\n]+)__/g, '<strong>$1</strong>');
  s = s.replace(/(^|[^*\w])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>').replace(/(^|[^_\w])_([^_\n]+)_(?!\w)/g, '$1<em>$2</em>');
  s = s.replace(/~~([^~\n]+)~~/g, '<del>$1</del>');
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${esc(codes[i])}</code>`);
}

export function markdown(text) {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let i = 0;
  const isTableSep = l => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(l);
  const cells = l => l.trim().replace(/^\||\|$/g, '').split('|').map(c => inline(c.trim()));
  while (i < lines.length) {
    const line = lines[i];
    const fence = line.match(/^\s*(```+|~~~+)\s*([\w+-]*)/);
    if (fence) {
      const body = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith(fence[1])) body.push(lines[i++]);
      i++;
      out.push(`<pre class="md-code"${fence[2] ? ` data-lang="${esc(fence[2])}"` : ''}><code>${esc(body.join('\n'))}</code></pre>`);
      continue;
    }
    if (!line.trim()) { i++; continue; }
    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) { const n = Math.min(6, heading[1].length + 2); out.push(`<h${n}>${inline(heading[2])}</h${n}>`); i++; continue; }
    if (/^\s*([-*_])\s*(\1\s*){2,}$/.test(line)) { out.push('<hr>'); i++; continue; }
    if (line.includes('|') && i + 1 < lines.length && isTableSep(lines[i + 1])) {
      const head = cells(line);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) rows.push(cells(lines[i++]));
      out.push(`<div class="md-table"><table><thead><tr>${head.map(c => `<th>${c}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
      continue;
    }
    if (/^\s*>/.test(line)) {
      const body = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) body.push(lines[i++].replace(/^\s*>\s?/, ''));
      out.push(`<blockquote>${markdown(body.join('\n'))}</blockquote>`);
      continue;
    }
    const item = line.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
    if (item) {
      const ordered = /\d/.test(item[2]);
      const items = [];
      const baseIndent = item[1].length;
      while (i < lines.length) {
        const m = lines[i].match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
        if (m && m[1].length <= baseIndent + 1) {
          if (/\d/.test(m[2]) !== ordered) break;
          items.push([m[3]]); i++; continue;
        }
        if (lines[i].trim() && (/^\s{2,}/.test(lines[i]) || m)) { items.at(-1).push(lines[i].replace(/^\s{2,4}/, '')); i++; continue; }
        break;
      }
      const tag = ordered ? 'ol' : 'ul';
      out.push(`<${tag}>${items.map(parts => `<li>${parts.length > 1 ? markdown(parts.join('\n')) : inline(parts[0])}</li>`).join('')}</${tag}>`);
      continue;
    }
    const para = [];
    while (i < lines.length && lines[i].trim() && !/^\s*(```|~~~|#{1,6}\s|>|([-*+]|\d+[.)])\s)/.test(lines[i])) para.push(lines[i++]);
    if (!para.length) para.push(lines[i++]);
    out.push(`<p>${para.map(inline).join('<br>')}</p>`);
  }
  return out.join('');
}

// --- storage: one IndexedDB object store per app, with an in-memory fallback ---------------------
export function openStore(dbName, storeName) {
  const memory = new Map();
  let dbPromise = null;
  function db() {
    if (!dbPromise) dbPromise = new Promise(resolve => {
      try {
        const req = indexedDB.open(dbName, 1);
        req.onupgradeneeded = () => req.result.createObjectStore(storeName, { keyPath: 'id' });
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
        req.onblocked = () => resolve(null);
      } catch { resolve(null); }
    });
    return dbPromise;
  }
  async function tx(mode, fn) {
    const d = await db();
    if (!d) return fn(null);
    return new Promise((resolve, reject) => {
      const t = d.transaction(storeName, mode);
      const result = fn(t.objectStore(storeName));
      t.oncomplete = () => resolve(result?.result ?? result);
      t.onerror = () => reject(t.error);
    });
  }
  return {
    async all() {
      const d = await db();
      if (!d) return [...memory.values()];
      return new Promise((resolve, reject) => {
        const req = d.transaction(storeName).objectStore(storeName).getAll();
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    },
    put: item => tx('readwrite', s => (s ? s.put(structuredClone(item)) : memory.set(item.id, structuredClone(item)))),
    remove: id => tx('readwrite', s => (s ? s.delete(id) : memory.delete(id))),
    async persistent() { return !!(await db()); },
  };
}

/** Read records from the previous (React) build's Dexie database, if it still exists. */
export async function readLegacy(dbName, storeName, ids) {
  try {
    if (indexedDB.databases) {
      const list = await indexedDB.databases();
      if (!list.some(d => d.name === dbName)) return {};
    }
    const d = await new Promise((resolve, reject) => {
      const req = indexedDB.open(dbName);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
      req.onupgradeneeded = () => { req.transaction.abort(); };
    });
    if (!d.objectStoreNames.contains(storeName)) { d.close(); return {}; }
    const out = {};
    await Promise.all(ids.map(id => new Promise(resolve => {
      const req = d.transaction(storeName).objectStore(storeName).get(id);
      req.onsuccess = () => { if (req.result) out[id] = req.result.value; resolve(); };
      req.onerror = () => resolve();
    })));
    d.close();
    return out;
  } catch { return {}; }
}

// --- files ---------------------------------------------------------------------------------------
export function download(name, text, type = 'application/json') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = h('a', { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function pickFile(accept = '.json,application/json') {
  return new Promise(resolve => {
    const input = h('input', { type: 'file', accept });
    input.addEventListener('change', async () => {
      const file = input.files?.[0];
      if (!file) return resolve(null);
      if (file.size > 20 * 1024 * 1024) return resolve({ error: 'The file is over 20 MB.' });
      try { resolve({ name: file.name, data: JSON.parse(await file.text()) }); } catch (e) { resolve({ error: 'Not valid JSON: ' + e.message }); }
    }, { once: true });
    input.click();
  });
}

export const slug = s => String(s || 'untitled').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48) || 'untitled';

// --- toasts --------------------------------------------------------------------------------------
let toastBox = null;
export function toast(text, tone = '') {
  if (!toastBox) { toastBox = h('div', { class: 'wb-toasts', role: 'status', 'aria-live': 'polite' }); document.body.append(toastBox); }
  const t = h('div', { class: 'wb-toast' + (tone ? ' is-' + tone : ''), text });
  toastBox.append(t);
  setTimeout(() => t.remove(), tone === 'error' ? 7000 : 3500);
}

// --- Slate hand-off and ATIF -----------------------------------------------------------------------
/** Open a request's messages in Slate (stored for this tab only; no key). */
export function openInSlate({ title, model, provider, messages, tools = [], effort = 'default', from = 'chat' }) {
  const plain = messages.map(m => {
    const out = { role: m.role, content: m.content ?? '' };
    if (m.tool_calls) out.tool_calls = m.tool_calls;
    if (m.tool_call_id) out.tool_call_id = m.tool_call_id;
    if (m.reasoning_content) out.reasoning_content = m.reasoning_content;
    return out;
  });
  sessionStorage.setItem(SLATE_HANDOFF_KEY, JSON.stringify({ title, model, provider, messages: plain, tools, effort }));
  location.href = SLATE_URL + '?from=' + from;   // same tab: sessionStorage does not follow into a new one
}

/**
 * Build an ATIF (v1.4) document from a list of turns.
 * turns: [{ source: 'system'|'user'|'agent', message, reasoning?, toolCalls?, results?, model?, usage?, timestamp?, extra? }]
 */
export function toATIF({ sessionId, agentName, version = '2.0', modelName, tools = [], turns, notes, extra }) {
  const steps = turns.map((t, i) => {
    const step = { step_id: i + 1, source: t.source, message: t.message ?? '' };
    if (t.timestamp) step.timestamp = new Date(t.timestamp).toISOString();
    if (t.source === 'agent') {
      if (t.model) step.model_name = t.model;
      if (t.reasoning) step.reasoning_content = t.reasoning;
      if (t.toolCalls?.length) {
        step.tool_calls = t.toolCalls.map(c => {
          let args = c.arguments;
          try { args = JSON.parse(c.arguments || '{}'); } catch { /* keep the raw string */ }
          return { tool_call_id: c.id, function_name: c.name, arguments: args };
        });
        if (t.results?.length) step.observation = { results: t.results.map(r => ({ source_call_id: r.callId, content: r.content })) };
      }
      const m = {};
      if (t.usage?.input != null) m.prompt_tokens = t.usage.input;
      if (t.usage?.output != null) m.completion_tokens = t.usage.output;
      if (t.usage?.cachedInput != null) m.cached_tokens = t.usage.cachedInput;
      if (Object.keys(m).length) step.metrics = m;
    }
    if (t.extra) step.extra = t.extra;
    return step;
  });
  const doc = { schema_version: 'ATIF-v1.4', session_id: sessionId, agent: { name: agentName, version, model_name: modelName || 'unknown', tool_definitions: tools }, steps };
  if (notes) doc.notes = notes;
  if (extra) doc.extra = extra;
  return doc;
}
