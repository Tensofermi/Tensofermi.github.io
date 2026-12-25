// Project Tracker: the plain-text format and the edits made on it.
//
//   # Mobile app 1.0                    the project's name
//   brief: Product brief [done]         a step:   id: title [status] @x,y
//     Signed off by the client.         indented lines under a step are its note
//   brief -> design -> app              arrows: what comes after what
//   app -> beta: after QA               an arrow may carry a short label
//   // a comment
//
// The text is the single source of truth. parse() reads it; every edit below rewrites only the
// lines it has to, so whatever a person or an agent wrote elsewhere stays exactly as it was.

export const STATUSES = ['todo', 'doing', 'blocked', 'done', 'dropped'];
const ALIAS = {
  todo: 'todo', 'to do': 'todo', next: 'todo', 待办: 'todo', 未开始: 'todo',
  doing: 'doing', wip: 'doing', active: 'doing', 进行中: 'doing',
  blocked: 'blocked', stuck: 'blocked', 卡住: 'blocked', 阻塞: 'blocked', 卡点: 'blocked',
  done: 'done', complete: 'done', finished: 'done', 完成: 'done', 已完成: 'done',
  dropped: 'dropped', cancelled: 'dropped', canceled: 'dropped', 放弃: 'dropped', 取消: 'dropped',
};
export const statusOf = s => ALIAS[String(s || '').trim().toLowerCase()] || null;

// An id is one word: no spaces, colons, brackets, @ or >, and it does not start with "-".
const ID = /^[^\s:\[\]@>-][^\s:\[\]@>]*$/u;
const NODE = /^([^\s:\[\]@>-][^\s:\[\]@>]*)\s*:\s*(.*)$/u;
export const isId = s => ID.test(s);

// --- reading --------------------------------------------------------------------------------------
export function parse(text) {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
  const doc = { title: '', titleLine: -1, nodes: [], byId: new Map(), edges: [], errors: [] };
  let last = null;                                        // the step that indented lines belong to
  lines.forEach((raw, i) => {
    const line = raw.trim();
    if (!line) { last = null; return; }
    if (line.startsWith('//')) return;
    if (/^\s/.test(raw) && last) { last.note.push(line); last.end = i; return; }
    last = null;
    if (line.startsWith('#')) {
      if (doc.titleLine < 0) { doc.title = line.replace(/^#+\s*/, ''); doc.titleLine = i; }
      return;
    }
    const arrow = line.indexOf('->'), colon = line.indexOf(':');
    if (arrow >= 0 && (colon < 0 || colon > arrow)) {
      let chain = line, label = '';
      const lc = line.lastIndexOf(':');
      if (lc > line.lastIndexOf('->')) { chain = line.slice(0, lc); label = line.slice(lc + 1).trim(); }
      const ids = chain.split('->').map(s => s.trim());
      if (ids.some(x => !ID.test(x))) { doc.errors.push({ line: i, msg: 'An arrow joins ids: a -> b, or a -> b -> c.' }); return; }
      for (let k = 0; k + 1 < ids.length; k++) {
        const from = ids[k], to = ids[k + 1];
        if (from === to) { doc.errors.push({ line: i, msg: `${from} points to itself.` }); continue; }
        if (doc.edges.some(e => e.from === from && e.to === to)) { doc.errors.push({ line: i, msg: `${from} -> ${to} is already there.`, warn: true }); continue; }
        doc.edges.push({ from, to, label: k + 2 === ids.length ? label : '', line: i });
      }
      return;
    }
    const m = line.match(NODE);
    if (!m) { doc.errors.push({ line: i, msg: 'Not a step (id: title) or an arrow (a -> b).' }); return; }
    const [, id, rest] = m;
    if (doc.byId.has(id)) { doc.errors.push({ line: i, msg: `The id ${id} is used twice.` }); return; }
    let title = rest, status = 'todo', x = null, y = null;
    for (;;) {
      const pos = title.match(/\s*@\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/);
      if (pos) { x = Math.round(+pos[1]); y = Math.round(+pos[2]); title = title.slice(0, pos.index); continue; }
      const st = title.match(/\s*\[([^\]]*)\]\s*$/);
      if (st && statusOf(st[1])) { status = statusOf(st[1]); title = title.slice(0, st.index); continue; }
      if (st) doc.errors.push({ line: i, msg: `[${st[1]}] is not a status (${STATUSES.join(', ')}), so it is read as part of the title.`, warn: true });
      break;
    }
    const n = { id, title: title.trim() || id, status, x, y, note: [], line: i, end: i, implicit: false };
    doc.nodes.push(n);
    doc.byId.set(id, n);
    last = n;
  });
  // An arrow to an id with no line of its own still draws: the id stands in for the title.
  for (const e of doc.edges) for (const id of [e.from, e.to]) {
    if (doc.byId.has(id)) continue;
    const n = { id, title: id, status: 'todo', x: null, y: null, note: [], line: -1, end: -1, implicit: true };
    doc.nodes.push(n);
    doc.byId.set(id, n);
    doc.errors.push({ line: e.line, msg: `${id} has no line of its own (${id}: title), so its id is shown as the title.`, warn: true });
  }
  for (const n of doc.nodes) {
    n.next = doc.edges.filter(e => e.from === n.id).map(e => e.to);
    n.prev = doc.edges.filter(e => e.to === n.id).map(e => e.from);
  }
  return doc;
}

// --- layout ---------------------------------------------------------------------------------------
export const GAP_X = 260, GAP_Y = 116;
// Steps with @x,y stay where they are. With no places at all, steps go left to right in columns
// by the longest path that leads to them. When some steps have places, one without goes to the
// right of the step before it, in the first free row.
export function layout(doc) {
  const pos = new Map();
  if (!doc.nodes.length) return pos;
  if (!doc.nodes.some(n => n.x != null)) {
    const depth = new Map(), visiting = new Set();
    const d = n => {
      if (depth.has(n.id)) return depth.get(n.id);
      if (visiting.has(n.id)) return 0;                  // a loop: stop here
      visiting.add(n.id);
      const v = n.prev.length ? Math.max(...n.prev.map(p => d(doc.byId.get(p)) + 1)) : 0;
      visiting.delete(n.id);
      depth.set(n.id, v);
      return v;
    };
    const cols = [];
    for (const n of doc.nodes) (cols[d(n)] ||= []).push(n);
    const row = new Map();
    cols.forEach((col = [], c) => {
      const avg = n => { const ps = n.prev.filter(p => row.has(p)); return ps.length ? ps.reduce((s, p) => s + row.get(p), 0) / ps.length : 1e9; };
      if (c) col.sort((a, b) => avg(a) - avg(b));
      // Rows are spread around the parents' rows, so a branch sits next to where it starts.
      let r = -Infinity;
      for (const n of col) { r = Math.max(r + 1, Math.round(avg(n) < 1e9 ? avg(n) : r + 1)); if (!isFinite(r)) r = 0; row.set(n.id, r); }
    });
    for (const n of doc.nodes) pos.set(n.id, { x: depth.get(n.id) * GAP_X, y: row.get(n.id) * GAP_Y });
    return pos;
  }
  for (const n of doc.nodes) if (n.x != null) pos.set(n.id, { x: n.x, y: n.y });
  const free = (x, y) => [...pos.values()].every(p => Math.abs(p.x - x) > GAP_X * 0.7 || Math.abs(p.y - y) > GAP_Y * 0.7);
  const place = n => {
    if (pos.has(n.id)) return;
    const parent = n.prev.map(p => doc.byId.get(p)).find(p => pos.has(p.id));
    let x, y;
    if (parent) { ({ x, y } = pos.get(parent.id)); x += GAP_X; }
    else { const ps = [...pos.values()]; x = Math.min(...ps.map(p => p.x)); y = Math.max(...ps.map(p => p.y)) + GAP_Y; }
    for (let k = 0; k < 500 && !free(x, y); k++) y += GAP_Y;
    pos.set(n.id, { x, y });
  };
  const seen = new Set();
  const visit = n => { if (seen.has(n.id)) return; seen.add(n.id); n.prev.forEach(p => visit(doc.byId.get(p))); place(n); };
  doc.nodes.forEach(visit);
  return pos;
}

// --- writing --------------------------------------------------------------------------------------
const split = text => String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
const oneLine = s => String(s ?? '').replace(/\s+/g, ' ').trim();

export function nodeLine(n) {
  const title = oneLine(n.title).replace(/\s*@\s*-?\d+\s*,\s*-?\d+$/, '') || n.id;
  return `${n.id}: ${title} [${n.status || 'todo'}]` + (n.x != null && n.y != null ? ` @${Math.round(n.x)},${Math.round(n.y)}` : '');
}
const noteLines = note => String(note ?? '').split('\n').map(s => s.trim()).filter(Boolean).map(s => '  ' + s);

// New step lines go after the last step and its note, else after the title.
function nodeInsertAt(doc) {
  const real = doc.nodes.filter(n => !n.implicit);
  if (real.length) return Math.max(...real.map(n => n.end)) + 1;
  return doc.titleLine >= 0 ? doc.titleLine + 1 : 0;
}

/** Change one step: title, status, note, x, y. A step known only from arrows gets its own line. */
export function updateNode(text, id, patch) {
  const doc = parse(text);
  const n = doc.byId.get(id);
  if (!n) throw new Error(`No step ${id}.`);
  const lines = split(text);
  const out = [nodeLine({ ...n, ...patch }), ...noteLines(patch.note !== undefined ? patch.note : n.note.join('\n'))];
  if (n.implicit) lines.splice(nodeInsertAt(doc), 0, ...out);
  else lines.splice(n.line, n.end - n.line + 1, ...out);
  return lines.join('\n');
}

/** Set many places at once: a drag, or fixing an automatic layout before one step moves. */
export function setPositions(text, pos) {
  const doc = parse(text);
  const lines = split(text);
  const extra = [];
  for (const [id, p] of pos) {
    const n = doc.byId.get(id);
    if (!n) continue;
    const line = nodeLine({ ...n, x: p.x, y: p.y });
    if (n.implicit) extra.push(line);
    else lines[n.line] = line;
  }
  if (extra.length) lines.splice(nodeInsertAt(doc), 0, ...extra);
  return lines.join('\n');
}

/** Drop every @x,y so the layout is automatic again. */
export function clearPositions(text) {
  const doc = parse(text);
  const lines = split(text);
  for (const n of doc.nodes) if (!n.implicit && n.x != null) lines[n.line] = nodeLine({ ...n, x: null, y: null });
  return lines.join('\n');
}

export function newId(text, title) {
  const doc = parse(text);
  const base = oneLine(title).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').split('-').filter(Boolean).slice(0, 2).join('-');
  const stem = /^[a-z]/.test(base) && base !== 'new-step' ? base : 's';
  if (stem !== 's' && !doc.byId.has(stem)) return stem;
  for (let k = 1; ; k++) if (!doc.byId.has(stem + k)) return stem + k;
}

/** Add a step; with after, also an arrow from that step to the new one. Returns { text, id }. */
export function addNode(text, { title = 'New step', status = 'todo', x = null, y = null, note = '', after = null, id } = {}) {
  id ||= newId(text, title);
  if (!ID.test(id)) throw new Error(`"${id}" cannot be an id: use one word without spaces, colons, brackets, @ or >.`);
  const doc = parse(text);
  if (doc.byId.has(id)) throw new Error(`The id ${id} is taken.`);
  let lines = split(text);
  if (lines.length === 1 && !lines[0]) lines = [];
  const at = nodeInsertAt(doc);
  const block = [nodeLine({ id, title, status, x, y }), ...noteLines(note)];
  if (!doc.nodes.some(n => !n.implicit) && doc.titleLine >= 0 && lines[at] !== '') block.unshift('');
  lines.splice(at, 0, ...block);
  let t = lines.join('\n');
  if (after) t = addEdge(t, after, id);
  return { text: t, id };
}

/** Add an arrow from -> to, after the last arrow (or below the steps). */
export function addEdge(text, from, to, label = '') {
  if (from === to) throw new Error('A step cannot come after itself.');
  const doc = parse(text);
  if (!doc.byId.has(from) || !doc.byId.has(to)) throw new Error('Both ends of an arrow must be steps.');
  if (doc.edges.some(e => e.from === from && e.to === to)) return text;
  const lines = split(text);
  const line = `${from} -> ${to}` + (oneLine(label) ? `: ${oneLine(label)}` : '');
  if (doc.edges.length) lines.splice(Math.max(...doc.edges.map(e => e.line)) + 1, 0, line);
  else {
    while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
    lines.push('', line, '');
  }
  return lines.join('\n');
}

// Rewrite the arrow lines that hold a changed arrow. keep(e) returns true (as it was), false
// (remove it) or { label }. A chain line (a -> b -> c) with a change becomes one line per arrow;
// lines without a change are not touched.
function rewriteArrows(text, keep) {
  const doc = parse(text);
  const lines = split(text);
  const byLine = new Map();
  for (const e of doc.edges) { if (!byLine.has(e.line)) byLine.set(e.line, []); byLine.get(e.line).push(e); }
  const changed = [...byLine.keys()].filter(l => byLine.get(l).some(e => keep(e) !== true)).sort((a, b) => b - a);
  for (const l of changed) {
    const out = [];
    for (const e of byLine.get(l)) {
      const r = keep(e);
      if (r === false) continue;
      const label = r === true ? e.label : r.label;
      out.push(`${e.from} -> ${e.to}` + (label ? `: ${label}` : ''));
    }
    lines.splice(l, 1, ...out);
  }
  return lines.join('\n');
}

export const removeEdge = (text, from, to) => rewriteArrows(text, e => !(e.from === from && e.to === to));

export function setEdgeLabel(text, from, to, label) {
  const clean = oneLine(label);
  return rewriteArrows(text, e => (e.from === from && e.to === to && clean !== e.label) ? { label: clean } : true);
}

/** Remove a step, its note and its arrows. What came after it now comes after what came before
 *  it, so a -> b -> c becomes a -> c when b goes. */
export function removeNode(text, id, { reconnect = true } = {}) {
  const n = parse(text).byId.get(id);
  if (!n) return text;
  let t = rewriteArrows(text, e => e.from !== id && e.to !== id);
  const n2 = parse(t).byId.get(id);
  if (n2 && !n2.implicit) { const lines = split(t); lines.splice(n2.line, n2.end - n2.line + 1); t = lines.join('\n'); }
  if (reconnect) for (const p of n.prev) for (const q of n.next) if (p !== q) t = addEdge(t, p, q);
  return t;
}

export function setTitle(text, title) {
  const doc = parse(text);
  const lines = split(text);
  const line = '# ' + (oneLine(title) || 'Untitled project');
  if (doc.titleLine >= 0) lines[doc.titleLine] = line;
  else lines.unshift(line, '');
  return lines.join('\n');
}

// --- summary --------------------------------------------------------------------------------------
export function summary(doc) {
  const count = Object.fromEntries(STATUSES.map(s => [s, 0]));
  for (const n of doc.nodes) count[n.status]++;
  const live = doc.nodes.length - count.dropped;
  return { count, total: doc.nodes.length, live, pct: live ? Math.round((count.done / live) * 100) : 0 };
}

export function toJSON(doc) {
  return {
    format: 'project-track/2',
    title: doc.title,
    steps: doc.nodes.map(n => ({ id: n.id, title: n.title, status: n.status, note: n.note.join('\n'), x: n.x, y: n.y, next: n.next, prev: n.prev })),
    arrows: doc.edges.map(e => ({ from: e.from, to: e.to, label: e.label })),
    problems: doc.errors.map(e => ({ line: e.line + 1, message: e.msg, warning: !!e.warn })),
  };
}
