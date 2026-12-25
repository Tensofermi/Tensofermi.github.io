// Project Tracker: page logic. The .track text is the only state that matters: every drag, button
// and field below becomes a text edit (model.mjs), and the map is drawn again from the parsed text.
// Projects are kept in this browser (localStorage), or in a file on this computer that is linked.
import * as M from './model.mjs';

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const STORE = 'track.v2.docs';
const CURRENT = 'track.v2.current';
const PREFS = 'track.v2.prefs';
const V = '20261225a';
const LABEL = { todo: 'To do', doing: 'Doing', blocked: 'Blocked', done: 'Done', dropped: 'Dropped' };
const COLOR = { todo: 'var(--tk-muted)', doing: 'var(--tk-accent)', blocked: 'var(--tk-danger)', done: 'var(--tk-ok)', dropped: 'var(--tk-faint)' };
const ICON = {
  todo: '<circle cx="12" cy="12" r="7"/>',
  doing: '<circle cx="12" cy="12" r="7"/><path d="M12 8.5V12l2.5 1.8"/>',
  blocked: '<circle cx="12" cy="12" r="7"/><path d="M7.5 16.5l9-9"/>',
  done: '<path d="M5 12.5l4.5 4.5L19 7"/>',
  dropped: '<path d="M7 7l10 10M17 7L7 17"/>',
};
const icon = s => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON[s]}</svg>`;
const SNAP = 10;
const snap = v => Math.round(v / SNAP) * SNAP;

const state = {
  docs: [], cur: null, text: '', doc: null, pos: new Map(), size: new Map(), sel: null, tab: 'details',
  undo: [], redo: [], lastFrom: '', lastAt: 0, file: null, view: { x: 40, y: 40, k: 1 },
};

// --- storage ------------------------------------------------------------------------------------
const local = (() => { try { const s = window.localStorage; s.setItem('track.t', '1'); s.removeItem('track.t'); return s; } catch { return null; } })();
function saveDocs() {
  if (!local) return;
  try { local.setItem(STORE, JSON.stringify(state.docs)); local.setItem(CURRENT, state.cur || ''); } catch { toast('This browser refused to save; download the .track file to keep your changes.'); }
}
const savePrefs = () => { try { local?.setItem(PREFS, JSON.stringify({ tab: state.tab })); } catch {} };
const curDoc = () => state.docs.find(d => d.id === state.cur);
function addDoc(name, text, extra = {}) {
  const d = { id: 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name, text, updated: Date.now(), ...extra };
  state.docs.unshift(d);
  return d;
}
async function fetchText(url) {
  const r = await fetch(url, { cache: 'no-store' });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.text();
}
const sampleText = () => fetchText('sample.track?v=' + V).catch(() => '# Sample\n\nstart: Kick-off [doing]\nbuild: Build [todo]\n\nstart -> build\n');
let formatCache = null;
const formatText = async () => (formatCache ||= await fetchText('FORMAT.md?v=' + V));

// --- edits --------------------------------------------------------------------------------------
// Typing in one field (or the source) within 1.5 s is one step of undo.
function commit(next, { from = 'ui', select } = {}) {
  if (next == null || next === state.text) { if (select !== undefined) setSel(select); return; }
  const now = Date.now();
  if (!(from !== 'ui' && from === state.lastFrom && now - state.lastAt < 1500)) {
    state.undo.push(state.text);
    if (state.undo.length > 300) state.undo.shift();
  }
  state.redo = [];
  state.lastFrom = from;
  state.lastAt = now;
  if (select !== undefined) state.sel = select;
  apply(next, from);
}
function apply(text, from) {
  state.text = text;
  const d = curDoc();
  if (d) { d.text = text; d.updated = Date.now(); }
  state.doc = M.parse(text);
  state.pos = M.layout(state.doc);
  if (d && state.doc.title) d.name = state.doc.title;
  if (!selExists()) state.sel = null;
  saveDocs();
  render({ editor: from !== 'source', panel: !from.startsWith('panel') });
  if (from !== 'file' && from !== 'switch') queueFileWrite();
}
function edit(fn, opts) {
  try { commit(fn(state.text), opts); } catch (e) { toast(e.message || String(e)); }
}
function undo() { if (!state.undo.length) return; state.redo.push(state.text); state.lastFrom = ''; apply(state.undo.pop(), 'undo'); }
function redo() { if (!state.redo.length) return; state.undo.push(state.text); state.lastFrom = ''; apply(state.redo.pop(), 'undo'); }

const selNode = () => state.sel?.type === 'node' ? state.doc.byId.get(state.sel.id) : null;
const selEdge = () => state.sel?.type === 'edge' ? state.doc.edges.find(e => e.from === state.sel.from && e.to === state.sel.to) : null;
const selExists = () => !state.sel || !!(selNode() || selEdge());
const isAuto = () => !state.doc.nodes.some(n => n.x != null);

// Write the places of every step that is drawn somewhere other than its text says (all of them
// while the layout is automatic), so that moving one step does not move the others.
function freeze(text, extra = new Map()) {
  const doc = M.parse(text);
  const pos = M.layout(doc);
  const out = new Map();
  for (const n of doc.nodes) {
    const p = extra.get(n.id) || pos.get(n.id);
    if (p && (n.x !== p.x || n.y !== p.y || n.implicit)) out.set(n.id, p);
  }
  return out.size ? M.setPositions(text, out) : text;
}

function addStep({ after = null, at = null, focus = true } = {}) {
  edit(t => {
    if (at) t = freeze(t);
    const r = M.addNode(t, { after, x: at ? snap(at.x) : null, y: at ? snap(at.y) : null });
    let next = r.text;
    // On a map that has places, the new step gets one too: beside the step before it.
    if (!at && !M.parse(t).nodes.every(n => n.x == null)) {
      const p = M.layout(M.parse(next)).get(r.id);
      next = M.setPositions(next, new Map([[r.id, p]]));
    }
    newId = r.id;
    return next;
  }, { select: null });
  if (!newId) return;
  setSel({ type: 'node', id: newId });
  ensureVisible(newId);
  if (focus) focusTitle();
  newId = null;
}
let newId = null;

function deleteSel() {
  const n = selNode(), e = selEdge();
  if (n) edit(t => M.removeNode(t, n.id), { select: null });
  else if (e) edit(t => M.removeEdge(t, e.from, e.to), { select: null });
}

// --- drawing ------------------------------------------------------------------------------------
const canvas = $('#canvas'), world = $('#world'), nodesEl = $('#nodes'), edgesEl = $('#edges'), labelsEl = $('#labels');

function render({ editor = true, panel = true } = {}) {
  renderDocs();
  renderMap();
  renderLegend();
  if (panel) renderPanel();
  if (editor) renderEditor();
  renderDiags();
  $('#undo').disabled = !state.undo.length;
  $('#redo').disabled = !state.redo.length;
}

function renderDocs() {
  $('#doc-select').innerHTML = state.docs.map(d => `<option value="${esc(d.id)}"${d.id === state.cur ? ' selected' : ''}>${esc(d.name)}${state.file?.docId === d.id ? ' (linked file)' : ''}</option>`).join('');
  $('#act-link').hidden = !('showOpenFilePicker' in window);
}

function renderMap() {
  const { doc } = state;
  nodesEl.innerHTML = doc.nodes.map(n => {
    const p = state.pos.get(n.id);
    const sel = state.sel?.type === 'node' && state.sel.id === n.id ? ' sel' : '';
    return `<div class="fl-node st-${n.status}${sel}" data-id="${esc(n.id)}" style="left:${p.x}px;top:${p.y}px">`
      + `<div class="fl-st">${icon(n.status)}${LABEL[n.status]}</div><div class="fl-title">${esc(n.title)}</div>`
      + (n.note.length ? `<div class="fl-note">${esc(n.note.join(' '))}</div>` : '')
      + `<span class="fl-handle" data-handle title="Drag to the step that comes next, or to an empty spot for a new one"></span></div>`;
  }).join('');
  state.size = new Map();
  for (const el of nodesEl.children) state.size.set(el.dataset.id, { w: el.offsetWidth, h: el.offsetHeight });
  drawEdges();
  applyView();
  $('#empty').hidden = doc.nodes.length > 0;
}

function box(id) {
  const p = state.pos.get(id), s = state.size.get(id) || { w: 180, h: 54 };
  return { x: p.x, y: p.y, w: s.w, h: s.h };
}
function curve(x1, y1, x2, y2) {
  const ex = x2 - 7;                                     // the line stops where the arrowhead starts
  const dx = Math.max(36, Math.abs(ex - x1) / 2);
  const c1 = [x1 + dx, y1], c2 = [ex - dx, y2];
  return {
    d: `M${x1},${y1} C${c1[0]},${c1[1]} ${c2[0]},${c2[1]} ${ex},${y2}`,
    head: `M${ex - 1},${y2 - 4.5} L${x2},${y2} L${ex - 1},${y2 + 4.5} Z`,
    mid: [0.125 * x1 + 0.375 * c1[0] + 0.375 * c2[0] + 0.125 * ex, 0.125 * y1 + 0.375 * c1[1] + 0.375 * c2[1] + 0.125 * y2],
  };
}
function drawEdges() {
  const { doc } = state;
  let svg = '', labels = '';
  for (const e of doc.edges) {
    const a = box(e.from), b = box(e.to);
    const c = curve(a.x + a.w, a.y + a.h / 2, b.x, b.y + b.h / 2);
    const from = doc.byId.get(e.from), to = doc.byId.get(e.to);
    const sel = state.sel?.type === 'edge' && state.sel.from === e.from && state.sel.to === e.to;
    const cls = [from.status === 'done' && to.status !== 'dropped' && 'walked', (from.status === 'dropped' || to.status === 'dropped') && 'dead', sel && 'sel'].filter(Boolean).join(' ');
    const data = `data-from="${esc(e.from)}" data-to="${esc(e.to)}"`;
    svg += `<path class="fl-edge ${cls}" d="${c.d}"/><path class="fl-arrow ${cls}" d="${c.head}"/><path class="fl-hit" ${data} d="${c.d}"/>`;
    if (e.label) labels += `<div class="fl-label${sel ? ' sel' : ''}" ${data} style="left:${c.mid[0]}px;top:${c.mid[1]}px" title="${esc(e.label)}">${esc(e.label)}</div>`;
  }
  edgesEl.innerHTML = svg + '<path class="fl-edge temp" id="temp-edge" d="" style="display:none"/><path class="fl-arrow temp" id="temp-head" d="" style="display:none"/>';
  labelsEl.innerHTML = labels;
}
function paintSel() {
  for (const el of nodesEl.children) el.classList.toggle('sel', state.sel?.type === 'node' && state.sel.id === el.dataset.id);
  drawEdges();
}
function renderLegend() {
  const { count, live, pct } = M.summary(state.doc);
  const parts = M.STATUSES.filter(s => count[s] || s === 'done').map(s => `<span><i style="--c:${COLOR[s]}"></i>${LABEL[s]} <b>${count[s]}</b></span>`);
  $('#legend').innerHTML = live ? parts.join('') + `<span><b>${pct}%</b> done</span>` : '<span>Double-click the map to add a step</span>';
}

// --- view: pan and zoom -----------------------------------------------------------------------------
function applyView() {
  const { x, y, k } = state.view;
  world.style.transform = `translate(${x}px, ${y}px) scale(${k})`;
  canvas.style.backgroundPosition = `${x}px ${y}px`;
  canvas.style.backgroundSize = `${24 * k}px ${24 * k}px`;
  $('#zoom-label').textContent = Math.round(k * 100) + '%';
}
function bounds() {
  if (!state.doc.nodes.length) return null;
  const bs = state.doc.nodes.map(n => box(n.id));
  const x0 = Math.min(...bs.map(b => b.x)), y0 = Math.min(...bs.map(b => b.y));
  return { x0, y0, x1: Math.max(...bs.map(b => b.x + b.w)), y1: Math.max(...bs.map(b => b.y + b.h)) };
}
// Show the whole map. When that would make it too small to read (a long map, a phone), keep a
// readable size and center on the steps in progress or blocked: that is where the project is.
function fit() {
  const b = bounds();
  const W = canvas.clientWidth, H = canvas.clientHeight - 48;   // keep the legend clear
  if (!b) { state.view = { x: 40, y: 40, k: 1 }; applyView(); return; }
  const bw = b.x1 - b.x0, bh = b.y1 - b.y0;
  const minK = W < 700 ? 0.7 : 0.5;
  let k = Math.min(1, (W - 64) / bw, (H - 48) / bh), c = [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2];
  if (k < minK) {
    k = minK;
    const now = state.doc.nodes.filter(n => n.status === 'doing' || n.status === 'blocked');
    if (now.length) {
      const bs = now.map(n => box(n.id));
      c = [(Math.min(...bs.map(q => q.x)) + Math.max(...bs.map(q => q.x + q.w))) / 2, (Math.min(...bs.map(q => q.y)) + Math.max(...bs.map(q => q.y + q.h))) / 2];
    }
  }
  state.view = { k, x: Math.round(W / 2 - c[0] * k), y: Math.round(H / 2 - c[1] * k) };
  applyView();
}
function zoomAt(f, cx = canvas.clientWidth / 2, cy = canvas.clientHeight / 2) {
  const v = state.view;
  const k = Math.max(0.25, Math.min(2, v.k * f));
  state.view = { k, x: cx - (cx - v.x) * (k / v.k), y: cy - (cy - v.y) * (k / v.k) };
  applyView();
}
function toWorld(e) {
  const r = canvas.getBoundingClientRect(), v = state.view;
  return { x: (e.clientX - r.left - v.x) / v.k, y: (e.clientY - r.top - v.y) / v.k };
}
function ensureVisible(id) {
  if (!state.pos.has(id)) return;
  const b = box(id), v = state.view, W = canvas.clientWidth, H = canvas.clientHeight;
  const sx = b.x * v.k + v.x, sy = b.y * v.k + v.y;
  if (sx < 20 || sy < 20 || sx + b.w * v.k > W - 20 || sy + b.h * v.k > H - 60) {
    state.view = { k: v.k, x: Math.round(W / 2 - (b.x + b.w / 2) * v.k), y: Math.round(H / 2 - (b.y + b.h / 2) * v.k) };
    applyView();
  }
}
$('#zoom-in').addEventListener('click', () => zoomAt(1.2));
$('#zoom-out').addEventListener('click', () => zoomAt(1 / 1.2));
$('#zoom-fit').addEventListener('click', fit);
// Scroll moves the map; Ctrl/⌘ + scroll (and a trackpad pinch) zooms.
canvas.addEventListener('wheel', e => {
  e.preventDefault();
  if (e.ctrlKey || e.metaKey) {
    const r = canvas.getBoundingClientRect();
    zoomAt(Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0025) * (e.ctrlKey && !e.metaKey && Math.abs(e.deltaY) < 50 ? 4 : 1)), e.clientX - r.left, e.clientY - r.top);
  } else {
    const f = e.deltaMode ? 16 : 1;
    state.view.x -= (e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX) * f;
    state.view.y -= (e.shiftKey && !e.deltaX ? 0 : e.deltaY) * f;
    applyView();
  }
}, { passive: false });

// Two fingers on a touch screen: pinch to zoom, move to pan. While they are down, the one-finger
// drag that started with the first finger stands still.
const touches = new Map();
let pinch = null, pinchAt = 0;
const mid = () => { const [a, b] = [...touches.values()]; return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) || 1 }; };
canvas.addEventListener('pointerdown', e => {
  if (e.pointerType !== 'touch') return;
  const r = canvas.getBoundingClientRect();
  touches.set(e.pointerId, { x: e.clientX - r.left, y: e.clientY - r.top });
  if (touches.size === 2) pinch = { m: mid(), v: { ...state.view } };
}, true);
window.addEventListener('pointermove', e => {
  if (!touches.has(e.pointerId)) return;
  const r = canvas.getBoundingClientRect();
  touches.set(e.pointerId, { x: e.clientX - r.left, y: e.clientY - r.top });
  if (!pinch || touches.size !== 2) return;
  const m = mid(), v = pinch.v;
  const k = Math.max(0.25, Math.min(2, v.k * m.d / pinch.m.d));
  state.view = { k, x: m.x - (pinch.m.x - v.x) * (k / v.k), y: m.y - (pinch.m.y - v.y) * (k / v.k) };
  pinchAt = Date.now();
  applyView();
});
const lift = e => { touches.delete(e.pointerId); if (touches.size < 2) pinch = null; };
window.addEventListener('pointerup', lift);
window.addEventListener('pointercancel', lift);

// --- pointer: select, drag, connect, pan --------------------------------------------------------------
function track(e, move, up) {
  const id = e.pointerId;
  const onMove = ev => { if (ev.pointerId === id) move(ev); };
  const onUp = ev => {
    if (ev.pointerId !== id) return;
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);
    up(ev, ev.type === 'pointercancel');
  };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);
}
canvas.addEventListener('pointerdown', e => {
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  if (e.target.closest('.fl-zoom, .fl-legend, .fl-empty > *')) return;
  canvas.focus({ preventScroll: true });
  const nodeEl = e.target.closest('.fl-node');
  const edge = e.target.closest('.fl-hit, .fl-label');
  if (e.target.closest('[data-handle]')) startConnect(e, nodeEl.dataset.id);
  else if (nodeEl) startDrag(e, nodeEl);
  else if (edge) setSel({ type: 'edge', from: edge.dataset.from, to: edge.dataset.to });
  else startPan(e);
  e.preventDefault();
});

function startDrag(e, el) {
  const id = el.dataset.id;
  if (!(state.sel?.type === 'node' && state.sel.id === id)) setSel({ type: 'node', id });
  const start = toWorld(e), p0 = { ...state.pos.get(id) };
  let moved = false;
  track(e, ev => {
    if (pinch) return;
    const w = toWorld(ev), dx = w.x - start.x, dy = w.y - start.y;
    if (!moved && Math.hypot(dx, dy) * state.view.k < 4) return;
    moved = true;
    el.classList.add('dragging');
    const p = { x: snap(p0.x + dx), y: snap(p0.y + dy) };
    state.pos.set(id, p);
    el.style.left = p.x + 'px';
    el.style.top = p.y + 'px';
    drawEdges();
  }, (ev, cancelled) => {
    el.classList.remove('dragging');
    if (!moved) return;
    if (cancelled) { state.pos.set(id, p0); renderMap(); return; }
    const p = state.pos.get(id);
    edit(t => freeze(t, new Map([[id, p]])));
  });
}

function startConnect(e, from) {
  setSel({ type: 'node', id: from });
  canvas.classList.add('connecting');
  const a = box(from);
  const x1 = a.x + a.w, y1 = a.y + a.h / 2;
  const path = $('#temp-edge'), head = $('#temp-head');
  let target = null, last = null;
  const over = ev => document.elementFromPoint(ev.clientX, ev.clientY)?.closest('.fl-node');
  track(e, ev => {
    if (pinch) return;
    last = toWorld(ev);
    const t = over(ev);
    if (target !== t) { target?.classList.remove('drop-target'); target = t && t.dataset.id !== from ? t : null; target?.classList.add('drop-target'); }
    const c = target ? (b => curve(x1, y1, b.x, b.y + b.h / 2))(box(target.dataset.id)) : curve(x1, y1, last.x, last.y);
    path.setAttribute('d', c.d);
    head.setAttribute('d', c.head);
    path.style.display = head.style.display = '';
  }, (ev, cancelled) => {
    canvas.classList.remove('connecting');
    target?.classList.remove('drop-target');
    path.style.display = head.style.display = 'none';
    if (cancelled || !last) return;
    if (target) {
      const to = target.dataset.id;
      if (state.doc.edges.some(x => x.from === from && x.to === to)) { toast('That arrow is already there.'); return; }
      edit(t => M.addEdge(t, from, to), { select: { type: 'edge', from, to } });
    } else if (Math.hypot(last.x - x1, last.y - y1) > 40) {
      addStep({ after: from, at: { x: last.x, y: last.y - (state.size.get(from)?.h || 54) / 2 } });
    }
  });
}

function startPan(e) {
  const x0 = e.clientX, y0 = e.clientY, v0 = { ...state.view };
  let moved = false;
  track(e, ev => {
    if (pinch) { moved = true; return; }
    if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 4) return;
    moved = true;
    canvas.classList.add('panning');
    state.view.x = v0.x + ev.clientX - x0;
    state.view.y = v0.y + ev.clientY - y0;
    applyView();
  }, () => {
    canvas.classList.remove('panning');
    if (!moved && state.sel && Date.now() - pinchAt > 300) setSel(null);
  });
}
canvas.addEventListener('dblclick', e => {
  if (e.target.closest('.fl-zoom, .fl-legend, .fl-empty > *, .fl-hit, .fl-label')) return;
  const nodeEl = e.target.closest('.fl-node');
  if (nodeEl) { setSel({ type: 'node', id: nodeEl.dataset.id }); focusTitle(); return; }
  const w = toWorld(e);
  addStep({ at: { x: w.x - 90, y: w.y - 27 } });
});

// --- selection ----------------------------------------------------------------------------------
function setSel(sel) {
  state.sel = sel;
  if (!selExists()) state.sel = null;
  paintSel();
  renderPanel();
  if (state.tab === 'source') scrollEditorToSel();
}
function focusTitle() {
  if (state.tab !== 'details') setTab('details');
  const el = $('#pane-details [data-f="title"]');
  if (el) { el.focus(); el.select(); }
}

// --- inspector ----------------------------------------------------------------------------------
const pane = $('#pane-details');
function renderPanel() {
  const n = selNode(), e = selEdge();
  pane.innerHTML = n ? nodeHtml(n) : e ? edgeHtml(e) : overviewHtml();
}
const dot = s => `<i style="--c:${COLOR[s]}"></i>`;
const goItem = n => `<li data-go="${esc(n.id)}">${dot(n.status)}<div><strong>${esc(n.title)}</strong>${n.note.length ? `<small>${esc(n.note.join(' '))}</small>` : ''}</div></li>`;

function overviewHtml() {
  const { doc } = state;
  const { count, live, pct } = M.summary(doc);
  const w = s => live ? (count[s] / live) * 100 : 0;
  const doing = doc.nodes.filter(n => n.status === 'doing'), blocked = doc.nodes.filter(n => n.status === 'blocked');
  const next = doc.nodes.filter(n => n.status === 'todo' && n.prev.every(p => doc.byId.get(p).status === 'done' || doc.byId.get(p).status === 'dropped') && n.prev.length);
  const list = (title, items, empty) => `<div class="tk-sec"><h4>${title}</h4>${items.length ? `<ul class="tk-list">${items.map(goItem).join('')}</ul>` : `<p class="tk-empty">${empty}</p>`}</div>`;
  return `<div class="tk-kicker">Project</div>
    <input class="tk-title" data-f="project-title" value="${esc(doc.title)}" placeholder="Name this project" aria-label="Project name">
    <div class="tk-sec"><h4>Progress</h4>
      <div class="tk-progress" aria-hidden="true"><i class="done" style="width:${w('done')}%"></i><i class="doing" style="width:${w('doing')}%"></i><i class="blocked" style="width:${w('blocked')}%"></i></div>
      <p class="tk-muted"><b>${count.done}</b> of ${live} steps done (${pct}%)${count.dropped ? ` · ${count.dropped} dropped, not counted` : ''}</p>
    </div>
    ${list('Doing now', doing, 'Nothing is in progress.')}
    ${list('Blocked', blocked, 'Nothing is blocked.')}
    ${next.length ? list('Ready to start', next, '') : ''}
    <div class="tk-sec"><h4>How to</h4><ul class="tk-tips">
      <li>Double-click the map to add a step; click a step to edit it here.</li>
      <li>Drag a step to move it. Drag the dot on its right edge to the next step to draw an arrow, or to an empty spot to add the next step there.</li>
      <li>Two arrows out of one step make a branch. A plan you gave up stays on the map as <b>Dropped</b>.</li>
      <li><kbd>Tab</kbd> adds the next step, <kbd>Delete</kbd> removes what is selected, <kbd>Ctrl</kbd>+<kbd>Z</kbd> undoes.</li>
      <li>Scroll to move around; <kbd>Ctrl</kbd> + scroll zooms.</li>
    </ul></div>`;
}

function nodeHtml(n) {
  const { doc } = state;
  const chip = (id, dir) => { const m = doc.byId.get(id); return `<span class="tk-chip" data-go="${esc(id)}">${dot(m.status)}<span>${esc(m.title)}</span><b data-unlink="${dir}" data-other="${esc(id)}" title="Remove this arrow" aria-label="Remove this arrow">×</b></span>`; };
  const others = doc.nodes.filter(m => m.id !== n.id && !n.next.includes(m.id));
  return `<div class="tk-kicker">${dot(n.status)}Step <code>${esc(n.id)}</code>${n.implicit ? '' : '<button type="button" data-act="show-source">Show in source</button>'}</div>
    <input class="tk-title" data-f="title" value="${esc(n.title)}" aria-label="Title">
    <div class="tk-sec"><h4>Status</h4><div class="tk-segs">${M.STATUSES.map(s => `<button type="button" data-status="${s}" style="--sc:${COLOR[s]}" aria-pressed="${n.status === s}">${LABEL[s]}</button>`).join('')}</div></div>
    <div class="tk-sec"><h4>Note</h4><textarea class="tk-input" data-f="note" rows="3" placeholder="What is going on, what it waits for, what changed…">${esc(n.note.join('\n'))}</textarea></div>
    <div class="tk-sec"><h4>Comes after</h4>${n.prev.length ? `<div class="tk-chips">${n.prev.map(id => chip(id, 'prev')).join('')}</div>` : '<p class="tk-empty">Nothing: this is where a line of work starts.</p>'}</div>
    <div class="tk-sec"><h4>Leads to</h4>${n.next.length ? `<div class="tk-chips">${n.next.map(id => chip(id, 'next')).join('')}</div>` : ''}
      ${others.length ? `<select class="tk-input" data-f="connect" style="margin-top:6px" aria-label="Draw an arrow to another step"><option value="">Draw an arrow to…</option>${others.map(m => `<option value="${esc(m.id)}">${esc(m.title)}</option>`).join('')}</select>` : ''}</div>
    <div class="tk-actions"><button type="button" class="tk-primary" data-act="next" title="Tab">+ Next step</button><button type="button" class="tk-btn tk-danger" data-act="delete">Delete step</button></div>`;
}

function edgeHtml(e) {
  const a = state.doc.byId.get(e.from), b = state.doc.byId.get(e.to);
  const chip = m => `<span class="tk-chip plain" data-go="${esc(m.id)}">${dot(m.status)}<span>${esc(m.title)}</span></span>`;
  return `<div class="tk-kicker">Arrow</div>
    <div class="tk-sec"><div class="tk-chips" style="align-items:center">${chip(a)}<span aria-hidden="true">→</span>${chip(b)}</div></div>
    <div class="tk-sec"><h4>Label</h4><input class="tk-input" data-f="label" value="${esc(e.label)}" placeholder="Optional, e.g. after QA" aria-label="Arrow label"></div>
    <div class="tk-actions"><button type="button" class="tk-btn" data-act="reverse">Reverse</button><button type="button" class="tk-btn tk-danger" data-act="delete">Delete arrow</button></div>`;
}

pane.addEventListener('input', e => {
  const f = e.target.dataset.f, n = selNode(), ed = selEdge();
  const v = e.target.value;
  if (f === 'project-title') edit(t => M.setTitle(t, v), { from: 'panel:project' });
  else if (f === 'title' && n) edit(t => M.updateNode(t, n.id, { title: v }), { from: 'panel:title:' + n.id });
  else if (f === 'note' && n) edit(t => M.updateNode(t, n.id, { note: v }), { from: 'panel:note:' + n.id });
  else if (f === 'label' && ed) edit(t => M.setEdgeLabel(t, ed.from, ed.to, v), { from: 'panel:label:' + ed.from + '>' + ed.to });
});
pane.addEventListener('change', e => {
  const n = selNode();
  if (e.target.dataset.f === 'connect' && n && e.target.value) edit(t => M.addEdge(t, n.id, e.target.value));
});
pane.addEventListener('keydown', e => {
  if (e.key === 'Enter' && e.target.dataset.f === 'title') { e.preventDefault(); e.target.blur(); canvas.focus({ preventScroll: true }); }
});
pane.addEventListener('click', e => {
  const n = selNode(), ed = selEdge();
  const unlink = e.target.closest('[data-unlink]');
  if (unlink && n) {
    const other = unlink.dataset.other;
    edit(t => unlink.dataset.unlink === 'prev' ? M.removeEdge(t, other, n.id) : M.removeEdge(t, n.id, other));
    return;
  }
  const status = e.target.closest('[data-status]');
  if (status && n) { edit(t => M.updateNode(t, n.id, { status: status.dataset.status })); return; }
  const go = e.target.closest('[data-go]');
  if (go) { setSel({ type: 'node', id: go.dataset.go }); ensureVisible(go.dataset.go); return; }
  const act = e.target.closest('[data-act]')?.dataset.act;
  if (act === 'next' && n) addStep({ after: n.id });
  else if (act === 'delete') deleteSel();
  else if (act === 'reverse' && ed) {
    if (state.doc.edges.some(x => x.from === ed.to && x.to === ed.from)) { toast('The other way is already there.'); return; }
    edit(t => M.addEdge(M.removeEdge(t, ed.from, ed.to), ed.to, ed.from, ed.label), { select: { type: 'edge', from: ed.to, to: ed.from } });
  } else if (act === 'show-source') { setTab('source'); scrollEditorToSel(true); }
});

// --- toolbar, keys ----------------------------------------------------------------------------------
$('#add-step').addEventListener('click', () => addStep({ after: selNode()?.id || null }));
$('#add-first').addEventListener('click', () => addStep());
$('#tidy').addEventListener('click', () => {
  if (isAuto()) { fit(); return; }
  edit(t => M.clearPositions(t));
  fit();
  toast('Laid out again from the arrows. Undo to go back.');
});
$('#undo').addEventListener('click', undo);
$('#redo').addEventListener('click', redo);
document.addEventListener('keydown', e => {
  const typing = e.target.closest?.('input, textarea, select, [contenteditable]');
  const mod = e.ctrlKey || e.metaKey;
  if (document.querySelector('dialog[open]')) return;
  if (mod && !typing && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
  if (mod && !typing && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }
  if (typing || mod || e.altKey) return;
  if (e.key === 'Delete' || e.key === 'Backspace') { if (state.sel) { e.preventDefault(); deleteSel(); } }
  else if (e.key === 'Tab' && selNode()) { e.preventDefault(); addStep({ after: selNode().id }); }
  else if (e.key === 'Enter' && selNode()) { e.preventDefault(); focusTitle(); }
  else if (e.key === 'Escape' && state.sel) setSel(null);
});

// --- tabs ---------------------------------------------------------------------------------------------
function setTab(tab) {
  state.tab = tab;
  for (const b of document.querySelectorAll('[data-tab]')) b.setAttribute('aria-selected', String(b.dataset.tab === tab));
  $('#pane-details').hidden = tab !== 'details';
  $('#pane-source').hidden = tab !== 'source';
  savePrefs();
  if (tab === 'source') scrollEditorToSel();
}
for (const b of document.querySelectorAll('[data-tab]')) b.addEventListener('click', () => setTab(b.dataset.tab));

// --- source ---------------------------------------------------------------------------------------------
const ta = $('#ed-text');
function renderEditor() { if (ta.value !== state.text) { const top = ta.scrollTop; ta.value = state.text; ta.scrollTop = top; } }
ta.addEventListener('input', () => commit(ta.value, { from: 'source' }));
const caretLine = () => ta.value.slice(0, ta.selectionStart).split('\n').length - 1;
function syncSelFromCaret() {
  const line = caretLine();
  const n = state.doc.nodes.find(x => !x.implicit && line >= x.line && line <= x.end);
  const e = !n && state.doc.edges.find(x => x.line === line);
  const sel = n ? { type: 'node', id: n.id } : e ? { type: 'edge', from: e.from, to: e.to } : null;
  if (JSON.stringify(sel) === JSON.stringify(state.sel)) return;
  state.sel = sel;
  paintSel();
  renderPanel();
  if (sel?.type === 'node') ensureVisible(sel.id);
}
ta.addEventListener('click', syncSelFromCaret);
ta.addEventListener('keyup', e => { if (e.key.startsWith('Arrow') || e.key === 'Home' || e.key === 'End' || e.key === 'PageUp' || e.key === 'PageDown') syncSelFromCaret(); });
function lineOfSel() {
  const n = selNode(), e = selEdge();
  return n && !n.implicit ? n.line : e ? e.line : -1;
}
function scrollEditorToSel(focus = false) {
  const line = lineOfSel();
  if (line < 0) return;
  const lh = parseFloat(getComputedStyle(ta).lineHeight) || 20;
  ta.scrollTop = Math.max(0, line * lh - ta.clientHeight / 3);
  if (focus) caretToLine(line);
}
function caretToLine(line) {
  const lines = ta.value.split('\n');
  const start = lines.slice(0, line).reduce((s, l) => s + l.length + 1, 0);
  ta.focus({ preventScroll: true });
  ta.setSelectionRange(start, start + (lines[line] || '').length);
}
function renderDiags() {
  const errs = state.doc.errors;
  const hard = errs.filter(e => !e.warn).length;
  const badge = $('#diag-badge');
  badge.hidden = !errs.length;
  badge.textContent = errs.length;
  badge.classList.toggle('warn', !hard);
  $('#diags').innerHTML = errs.length
    ? errs.map(e => `<button type="button" class="${e.warn ? 'warning' : 'error'}" data-line="${e.line}"><code>L${e.line + 1}</code><span>${esc(e.msg)}</span></button>`).join('')
    : `<div class="ok">No problems: ${state.doc.nodes.length} steps, ${state.doc.edges.length} arrows.</div>`;
}
$('#diags').addEventListener('click', e => {
  const b = e.target.closest('[data-line]');
  if (!b) return;
  const line = +b.dataset.line;
  const lh = parseFloat(getComputedStyle(ta).lineHeight) || 20;
  ta.scrollTop = Math.max(0, line * lh - ta.clientHeight / 3);
  caretToLine(line);
});
$('#copy-agent').addEventListener('click', copyForAgent);
$('#copy-format').addEventListener('click', copyForAgent);
async function copyForAgent() {
  const text = `${await formatText()}\n\n## Current map\n\n\`\`\`track\n${state.text.trimEnd()}\n\`\`\`\n`;
  try { await navigator.clipboard.writeText(text); toast('Copied the format and this map. Paste it into any agent.'); } catch { toast('Copy failed.'); }
}

// --- projects -----------------------------------------------------------------------------------------
function switchDoc(id) {
  state.cur = id;
  state.undo = [];
  state.redo = [];
  state.sel = null;
  apply(curDoc().text, 'switch');
  fit();
}
$('#doc-select').addEventListener('change', e => switchDoc(e.target.value));
const menu = $('#doc-menu');
document.addEventListener('click', e => { if (menu.open && !menu.contains(e.target)) menu.open = false; });
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-act]');
  if (!b || !(menu.contains(b) || b.closest('#pane-source'))) return;
  menu.open = false;
  const doc = curDoc();
  switch (b.dataset.act) {
    case 'new': {
      const name = prompt('Name of the new project', 'New project');
      if (name == null) return;
      const d = addDoc(name.trim() || 'New project', `# ${name.trim() || 'New project'}\n\nstart: Kick-off [doing]\n`);
      switchDoc(d.id);
      break;
    }
    case 'link': linkFile(); break;
    case 'import': $('#file-input').click(); break;
    case 'export': download(fileName(), state.text); break;
    case 'format': openFormat(); break;
    case 'sample': { const d = addDoc('Mobile app 1.0', await sampleText(), { sample: true }); switchDoc(d.id); break; }
    case 'delete': {
      if (!confirm(`Delete "${doc.name}" from this browser? Download it first if you want to keep it.`)) return;
      state.docs = state.docs.filter(d => d.id !== doc.id);
      if (state.file?.docId === doc.id) state.file = null;
      if (!state.docs.length) addDoc('Mobile app 1.0', await sampleText(), { sample: true });
      switchDoc(state.docs[0].id);
      break;
    }
  }
});
$('#file-input').addEventListener('change', async e => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  const text = await f.text();
  const d = addDoc(M.parse(text).title || f.name.replace(/\.\w+$/, ''), text);
  switchDoc(d.id);
  toast(`Imported ${f.name}`);
});
const fileName = () => (state.doc.title || 'plan').toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') + '.track';
function download(name, text) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// A linked file (Chrome, Edge): edits here are written to the file, and edits made to the file by
// you or an agent show up here within a second or two.
async function linkFile() {
  let handle;
  try { [handle] = await window.showOpenFilePicker({ types: [{ description: 'Project map', accept: { 'text/plain': ['.track', '.txt', '.md'] } }] }); } catch { return; }
  let writable = false;
  try { writable = (await handle.requestPermission({ mode: 'readwrite' })) === 'granted'; } catch {}
  const file = await handle.getFile();
  const text = await file.text();
  const d = addDoc(M.parse(text).title || file.name, text);
  state.file = { handle, name: file.name, docId: d.id, last: file.lastModified, writable };
  switchDoc(d.id);
  toast(writable ? `Linked to ${file.name}: changes go both ways.` : `Linked to ${file.name} read-only: changes to the file show up here.`);
}
let writeTimer;
function queueFileWrite() {
  const f = state.file;
  if (!f || !f.writable || f.docId !== state.cur) return;
  clearTimeout(writeTimer);
  writeTimer = setTimeout(async () => {
    try {
      const w = await f.handle.createWritable();
      await w.write(state.text);
      await w.close();
      f.last = (await f.handle.getFile()).lastModified;
    } catch (err) { toast('Could not write the file: ' + err.message); }
  }, 300);
}
setInterval(async () => {
  const f = state.file;
  if (!f || f.docId !== state.cur || document.hidden) return;
  try {
    const file = await f.handle.getFile();
    if (file.lastModified === f.last) return;
    f.last = file.lastModified;
    const text = await file.text();
    if (text !== state.text) { commit(text, { from: 'file' }); toast(`${f.name} changed on disk: reloaded.`); }
  } catch {}
}, 1200);

// --- format reference -----------------------------------------------------------------------------------
function md(text) {
  const inline = s => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');
  const out = [];
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (l.startsWith('```')) { const buf = []; while (++i < lines.length && !lines[i].startsWith('```')) buf.push(lines[i]); out.push(`<pre><code>${esc(buf.join('\n'))}</code></pre>`); continue; }
    if (/^#{1,3} /.test(l)) { const n = l.match(/^#+/)[0].length; out.push(`<h${n}>${inline(l.slice(n + 1))}</h${n}>`); continue; }
    if (l.startsWith('|')) {
      const rows = [];
      while (i < lines.length && lines[i].startsWith('|')) rows.push(lines[i++]);
      i--;
      const cells = r => r.slice(1, -1).split(/(?<!\\)\|/).map(c => c.trim());
      out.push(`<table><thead><tr>${cells(rows[0]).map(c => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${rows.slice(2).map(r => `<tr>${cells(r).map(c => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`);
      continue;
    }
    if (/^(\d+\.|-) /.test(l)) {
      const ordered = /^\d/.test(l);
      const items = [];
      while (i < lines.length && /^(\d+\.|-) /.test(lines[i])) items.push(lines[i++].replace(/^(\d+\.|-) /, ''));
      i--;
      out.push(`<${ordered ? 'ol' : 'ul'}>${items.map(x => `<li>${inline(x)}</li>`).join('')}</${ordered ? 'ol' : 'ul'}>`);
      continue;
    }
    if (l.trim()) { const buf = [l]; while (i + 1 < lines.length && lines[i + 1].trim() && !/^(```|#|\||\d+\.|- )/.test(lines[i + 1])) buf.push(lines[++i]); out.push(`<p>${inline(buf.join(' '))}</p>`); }
  }
  return out.join('');
}
async function openFormat() {
  try { $('#format-text').innerHTML = md(await formatText()); } catch { $('#format-text').textContent = 'Could not load FORMAT.md.'; }
  $('#format-dialog').showModal();
}

// --- toast ----------------------------------------------------------------------------------------------
let toastTimer;
function toast(text) {
  const el = $('#toast');
  el.textContent = text;
  el.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('on'), 3200);
}

// --- start ----------------------------------------------------------------------------------------------
async function start() {
  try { state.docs = JSON.parse(local?.getItem(STORE) || '[]').filter(d => d && typeof d.text === 'string'); } catch { state.docs = []; }
  try { const p = JSON.parse(local?.getItem(PREFS) || '{}'); if (p.tab === 'source') state.tab = 'source'; } catch {}
  state.cur = local?.getItem(CURRENT);
  if (!state.docs.length) addDoc('Mobile app 1.0', await sampleText(), { sample: true });
  if (!curDoc()) state.cur = state.docs[0].id;
  state.text = curDoc().text;
  state.doc = M.parse(state.text);
  state.pos = M.layout(state.doc);
  render();
  setTab(state.tab);
  fit();
  window.__track = { state, M, commit: t => commit(t, { from: 'test' }), fit };
}
start();
