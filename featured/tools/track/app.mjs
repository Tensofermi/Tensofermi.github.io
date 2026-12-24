// Project Tracker: page logic. The .track text is the only state that matters; every button,
// drag and field below turns into a text edit (model.mjs), and everything on screen is redrawn
// from the parsed text. Projects are kept in this browser (localStorage), or in a linked file.
import * as M from './model.mjs';
import { createTimeline, EVENT_COLORS, ZOOMS, dateRange, shortDate } from './timeline.mjs';

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const STORE = 'track.docs.v1';
const CURRENT = 'track.current.v1';
const PREFS = 'track.prefs.v1';
const V = '20261224a';
const STATUS_COLOR = { todo: 'var(--tk-muted)', doing: 'var(--tk-accent)', blocked: 'var(--tk-danger)', done: 'var(--tk-ok)', dropped: 'var(--tk-faint)' };
const STATUS_LABEL = { todo: 'To do', doing: 'Doing', blocked: 'Blocked', done: 'Done', dropped: 'Dropped' };
const COLOR_NAMES = Object.keys(M.COLORS);

const state = {
  docs: [], cur: null, text: '', doc: null, sel: null, view: 'timeline', dayW: 22, tab: 'details',
  undo: [], redo: [], lastFrom: '', lastAt: 0, file: null, agent: null, proposal: null,
};

// --- storage ------------------------------------------------------------------------------------
const local = (() => { try { const s = window.localStorage; s.setItem('track.t', '1'); s.removeItem('track.t'); return s; } catch { return null; } })();
function saveDocs() {
  if (!local) return;
  try { local.setItem(STORE, JSON.stringify(state.docs)); local.setItem(CURRENT, state.cur || ''); } catch { toast('This browser refused to save; download the .track file to keep your changes.'); }
}
function savePrefs() { try { local?.setItem(PREFS, JSON.stringify({ view: state.view, dayW: state.dayW, tab: state.tab })); } catch {} }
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
const sampleText = () => fetchText('sample.track?v=' + V).catch(() => 'project "Sample"\n\nlane main "Main"\nstep a "First step" start=' + M.fromDay(M.localToday()) + ' days=3\n');
let formatCache = null;
const formatText = async () => (formatCache ||= await fetchText('FORMAT.md?v=' + V));

// --- edits --------------------------------------------------------------------------------------
function commit(next, { from = 'ui', select } = {}) {
  if (next == null || next === state.text) { if (select !== undefined) setSel(select); return; }
  const now = Date.now();
  if (!(from === 'source' && state.lastFrom === 'source' && now - state.lastAt < 1500)) {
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
  state.doc = M.load(text);
  if (d && state.doc.project.name) d.name = state.doc.project.name;
  if (state.sel && !findAny(state.sel)) state.sel = null;
  saveDocs();
  render({ editor: from !== 'source' });
  if (from !== 'file' && from !== 'switch') queueFileWrite();
}
function edit(fn, opts) {
  try { commit(fn(state.text), opts); } catch (e) { toast(e.message || String(e)); }
}
function undo() { if (!state.undo.length) return; state.redo.push(state.text); state.lastFrom = ''; apply(state.undo.pop(), 'undo'); }
function redo() { if (!state.redo.length) return; state.undo.push(state.text); state.lastFrom = ''; apply(state.redo.pop(), 'undo'); }
const findAny = id => state.doc.byId.get(id) || state.doc.lanes.find(l => l.id === id);
const T = () => state.doc.T;
const refStr = r => r.id + (r.lag ? (r.lag > 0 ? '+' : '') + r.lag : '');
const nextColor = () => COLOR_NAMES.find(c => !state.doc.lanes.some(l => l.color === c)) || COLOR_NAMES[state.doc.lanes.length % COLOR_NAMES.length];

// --- render ------------------------------------------------------------------------------------
const timeline = createTimeline($('#timeline'), {
  onSelect: id => setSel(id, 'chart'),
  onShift: (id, days) => edit(t => M.shiftNode(t, id, days, { today: T() }), { select: id }),
  onResize: (id, len) => edit(t => M.resizeStep(t, id, len, { today: T() }), { select: id }),
  onRedraw: () => renderView(),
  onZoom: zoomTo,
});
function zoomTo(dayW) {
  const g = timeline.geo;
  const sc = timeline.scroll;
  const centerDay = g ? g.from + (sc.scrollLeft + (sc.clientWidth - g.labelW) / 2) / g.dayW : T();
  state.dayW = dayW;
  savePrefs();
  renderView();
  timeline.scrollToDay(Math.round(centerDay), 0.5);
}

function render({ editor = true } = {}) {
  renderDocs();
  renderStrip();
  renderView();
  renderPanel();
  if (editor) renderEditor(true); else paintEditor();
  renderDiags();
  $('#undo').disabled = !state.undo.length;
  $('#redo').disabled = !state.redo.length;
}
function setSel(id, from = 'panel') {
  state.sel = id;
  renderView();
  if (from !== 'chart' && id && state.view === 'timeline') timeline.scrollToItem(id);
  renderPanel();
  paintEditor();
  if (from !== 'source' && state.tab === 'source') scrollEditorTo(findAny(id)?.line);
}

function renderDocs() {
  const sel = $('#doc-select');
  sel.innerHTML = state.docs.map(d => `<option value="${d.id}"${d.id === state.cur ? ' selected' : ''}>${esc(d.name || 'Untitled')}${state.file?.docId === d.id ? ' · linked' : d.src ? ' · URL' : ''}</option>`).join('');
  $('#act-reload-src').hidden = !curDoc()?.src;
  $('#act-link').hidden = !('showOpenFilePicker' in window);
}

function finishText(S) {
  if (S.finish == null) return { text: '—', delta: '' };
  const delta = S.hasPlan && S.planFinish != null ? S.finish - S.planFinish : 0;
  return { text: shortDate(S.finish), delta, plan: S.hasPlan ? shortDate(S.planFinish) : '' };
}
function renderStrip() {
  const d = state.doc;
  const S = d.summary;
  const c = S.counts;
  const total = Math.max(1, S.steps - c.dropped);
  const pct = k => (100 * c[k] / total).toFixed(1) + '%';
  const f = finishText(S);
  const parts = [];
  parts.push(`<span><span class="tk-meter" aria-hidden="true"><i class="done" style="width:${pct('done')}"></i><i class="doing" style="width:${pct('doing')}"></i><i class="blocked" style="width:${pct('blocked')}"></i></span><b>${c.done}</b> of ${S.steps - c.dropped} done</span>`);
  parts.push(`<span>Finish <b>${f.text}</b>${f.delta ? ` <span class="${f.delta > 0 ? 'late' : 'early'}">${f.delta > 0 ? '+' : ''}${f.delta} d</span> vs plan ${f.plan}` : ''}</span>`);
  if (S.openBlocks.length) parts.push(`<button type="button" data-goto="${esc(S.openBlocks[0].id)}"><span class="late">${S.openBlocks.length} blocked</span></button>`);
  if (S.overdue.length) parts.push(`<button type="button" data-goto="${esc(S.overdue[0].id)}"><span class="late">${S.overdue.length} overdue</span></button>`);
  if (d.conflicts.length) parts.push(`<button type="button" data-goto="${esc(d.conflicts[0].id)}"><span class="late">${d.conflicts.length} conflict${d.conflicts.length > 1 ? 's' : ''}</span></button>`);
  parts.push(`<span>Today <b>${shortDate(d.T)}</b>${d.today != null ? ' (pinned)' : ''}</span>`);
  const doc = curDoc();
  if (state.file?.docId === state.cur) parts.push(`<span class="tk-push"><span class="tk-link" title="Edits here are written to the file; changes to the file show up here">${esc(state.file.name)}${state.file.writable ? '' : ' · read only'}</span> <button type="button" data-act="unlink">Unlink</button></span>`);
  else if (doc?.src) parts.push(`<span class="tk-push tk-muted" title="${esc(doc.src)}">Loaded from URL · edits stay in this browser</span>`);
  $('#strip').innerHTML = parts.join('');
}

function renderView() {
  $('#timeline').hidden = state.view !== 'timeline';
  $('#board').hidden = state.view !== 'board';
  document.querySelectorAll('[data-view]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.view === state.view)));
  if (state.view === 'timeline') timeline.render(state.doc, { dayW: state.dayW, sel: state.sel, compact: innerWidth < 640 });
  else renderBoard();
}

function renderBoard() {
  const cols = [['todo', 'To do'], ['doing', 'Doing'], ['blocked', 'Blocked'], ['done', 'Done']];
  const rank = p => (p ? +p[1] : 2.5);
  const steps = state.doc.nodes.filter(n => n.kind === 'step');
  $('#board').innerHTML = cols.map(([k, label]) => {
    const list = steps.filter(n => (k === 'done' ? n.state === 'done' || n.state === 'dropped' : n.state === k))
      .sort((a, b) => (a.state === 'dropped') - (b.state === 'dropped') || rank(a.pri) - rank(b.pri) || a.s - b.s);
    return `<section class="tk-col" data-col="${k}"><h3><i style="background:${STATUS_COLOR[k]}"></i>${label}<span>${list.length}</span></h3>`
      + list.map(n => `<button type="button" class="tk-card st-${n.state}${state.sel === n.id ? ' tk-sel' : ''}" draggable="true" data-goto="${esc(n.id)}" style="--c:${n.laneObj.colorHex}">`
        + `<strong>${esc(n.title)}</strong><span class="meta">${n.pri ? `<span class="tk-pill ${n.pri}">${n.pri}</span>` : ''}<span>${esc(n.laneObj.title)}</span><span>${dateRange(n)}</span>`
        + `${n.owner ? `<span>${esc(n.owner)}</span>` : ''}${n.slip > 0 ? `<span class="late">+${n.slip} d</span>` : ''}${n.overdue ? '<span class="late">overdue</span>' : ''}`
        + `${n.openBlocks.length ? `<span class="blk">● ${esc(n.openBlocks[0].title)}</span>` : ''}</span>`
        + (n.state === 'doing' && n.progress != null ? `<span class="bar"><i style="width:${n.progress}%"></i></span>` : '') + `</button>`).join('')
      + (list.length ? '' : '<p class="tk-empty">Nothing here.</p>') + `</section>`;
  }).join('');
}

// --- inspector -----------------------------------------------------------------------------------
const kicker = (label, ent, color) => `<p class="tk-kicker" style="--c:${color || 'var(--tk-faint)'}"><i></i>${label}${ent ? ` <code>${esc(ent.id)}</code>` : ''}${ent && ent.line >= 0 ? `<button type="button" data-act="line" data-line="${ent.line}">Line ${ent.line + 1} in source</button>` : ''}</p>`;
const titleInput = (value, f = 'title', ph = 'Title') => `<input class="tk-title" data-f="${f}" value="${esc(value)}" placeholder="${ph}" aria-label="${ph}">`;
const sec = (title, body) => `<section class="tk-sec"><h4>${title}</h4>${body}</section>`;
const segs = (key, values, current, { labels = {}, colors = {} } = {}) => `<div class="tk-segs" role="group">${values.map(v => `<button type="button" data-set="${key}" data-v="${esc(v)}" aria-pressed="${String(v === current)}"${colors[v] ? ` style="--sc:${colors[v]}"` : ''}>${esc(labels[v] ?? v)}</button>`).join('')}</div>`;
const field = (label, input) => `<label class="tk-field">${label}${input}</label>`;
const dateInput = (f, day) => `<input type="date" data-f="${f}" value="${day != null ? M.fromDay(day) : ''}">`;
const chip = (ent, { del, act = 'goto' } = {}) => {
  const color = ent.kind === 'lane' ? ent.colorHex : ent.kind === 'event' ? EVENT_COLORS[ent.type] : ent.laneObj?.colorHex;
  return `<span class="tk-chip${del ? '' : ' plain'}" data-${act}="${esc(ent.id)}" style="--c:${color || 'var(--tk-faint)'}"><i></i><span>${esc(ent.title || ent.id)}</span>${del ? `<b role="button" aria-label="Remove" data-act="${del}" data-ref="${esc(ent.id)}">×</b>` : ''}</span>`;
};
function nodeOptions(exclude = new Set(), lanes = false) {
  const items = state.doc.nodes.filter(n => !exclude.has(n.id)).sort((a, b) => a.s - b.s);
  const groups = state.doc.lanes.map(l => {
    const opts = items.filter(n => n.lane === l.id).map(n => `<option value="${esc(n.id)}">${esc(n.title)}</option>`).join('');
    return opts ? `<optgroup label="${esc(l.title)}">${opts}</optgroup>` : '';
  }).join('');
  const laneOpts = lanes ? `<optgroup label="Lanes">${state.doc.lanes.filter(l => !exclude.has(l.id)).map(l => `<option value="${esc(l.id)}">${esc(l.title)}</option>`).join('')}</optgroup>` : '';
  return groups + laneOpts;
}
const ago = d => { const n = T() - d; return n === 0 ? 'today' : n === 1 ? '1 day' : n > 0 ? n + ' days' : 'in ' + -n + ' days'; };

function renderPanel() {
  document.querySelectorAll('.tk-tabs [data-tab]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.tab === state.tab)));
  $('#pane-details').hidden = state.tab !== 'details';
  $('#pane-source').hidden = state.tab !== 'source';
  $('#pane-agent').hidden = state.tab !== 'agent';
  if (state.tab === 'agent') renderAgent();
  const el = $('#pane-details');
  const ent = state.sel && findAny(state.sel);
  el.dataset.id = ent ? ent.id : '';
  if (!ent) el.innerHTML = summaryHtml();
  else if (ent.kind === 'step' || ent.kind === 'milestone') el.innerHTML = nodeHtml(ent);
  else if (ent.kind === 'block') el.innerHTML = blockHtml(ent);
  else if (ent.kind === 'event') el.innerHTML = eventHtml(ent);
  else if (ent.kind === 'lane') el.innerHTML = laneHtml(ent);
}

function summaryHtml() {
  const d = state.doc;
  const S = d.summary;
  const f = finishText(S);
  const attention = [
    ...S.openBlocks.map(b => ({ id: b.id, color: 'var(--tk-danger)', title: b.title, sub: `Blocks ${b.target?.title || b.on}${b.since != null ? ' · ' + ago(b.since) : ''}${b.owner ? ' · ' + b.owner : ''}` })),
    ...S.overdue.map(n => ({ id: n.id, color: 'var(--tk-danger)', title: n.title, sub: `Overdue: due ${shortDate(n.kind === 'milestone' ? n.s : n.e - 1)}, still ${n.state}` })),
    ...d.conflicts.map(c => ({ id: c.id, color: 'var(--tk-warn)', title: findAny(c.id)?.title, sub: `Starts before ${findAny(c.dep)?.title || c.dep} is finished` })),
    ...d.nodes.filter(n => n.lateStart).map(n => ({ id: n.id, color: 'var(--tk-warn)', title: n.title, sub: `Should have started ${shortDate(n.s)}` })),
  ];
  const errors = d.diags.filter(x => x.level === 'error').length;
  const events = d.events.slice().sort((a, b) => (b.date ?? 0) - (a.date ?? 0)).slice(0, 6);
  const slipMax = S.slipped.slice().sort((a, b) => b.slip - a.slip).slice(0, 4);
  return kicker('Project', null, 'var(--tk-accent)') + titleInput(d.project.name, 'project', 'Project name')
    + `<div class="tk-stats"><div class="tk-stat"><small>Finish</small><strong>${f.text}</strong><em class="${f.delta > 0 ? 'late' : f.delta < 0 ? 'early' : ''}">${f.delta ? `${f.delta > 0 ? '+' : ''}${f.delta} d vs plan` : S.hasPlan ? 'on plan' : 'no baseline'}</em></div>`
    + `<div class="tk-stat"><small>Done</small><strong>${S.counts.done}/${S.steps - S.counts.dropped}</strong><em>${S.counts.doing} in progress</em></div>`
    + `<div class="tk-stat"><small>Blockers</small><strong>${S.openBlocks.length}</strong><em>${d.blocks.length - S.openBlocks.length} resolved</em></div></div>`
    + sec('Needs attention', attention.length || errors ? `<ul class="tk-list">${attention.map(a => `<li data-goto="${esc(a.id)}"><i style="--c:${a.color}"></i><div><strong>${esc(a.title)}</strong><small>${esc(a.sub)}</small></div></li>`).join('')}${errors ? `<li data-act="tab-source"><i style="--c:var(--tk-danger)"></i><div><strong>${errors} error${errors > 1 ? 's' : ''} in the source</strong><small>Open the Source tab to fix</small></div></li>` : ''}</ul>` : '<p class="tk-empty">Nothing is blocked, late or in conflict.</p>')
    + (slipMax.length ? sec('Slipped most', `<ul class="tk-list">${slipMax.map(n => `<li data-goto="${esc(n.id)}"><i style="--c:${n.laneObj.colorHex}"></i><div><strong>${esc(n.title)}</strong><small>+${n.slip} days vs plan · ${n.state}</small></div></li>`).join('')}</ul>`) : '')
    + sec('Recent events', events.length ? `<ul class="tk-list">${events.map(e => `<li data-goto="${esc(e.id)}"><i style="--c:${EVENT_COLORS[e.type]}"></i><div><strong>${esc(e.title)}</strong><small>${e.date != null ? shortDate(e.date) : '?'} · ${e.type}${e.hits.length ? ' · hit ' + e.hits.map(h => findAny(h)?.title || h).join(', ') : ''}</small></div></li>`).join('')}</ul>` : '<p class="tk-empty">No events yet. Log one when something changes the plan.</p>')
    + sec('Lanes', `<div class="tk-chips">${d.lanes.map(l => chip(l)).join('')}</div>`)
    + sec('Baseline', `<p class="tk-note" style="margin:0 0 8px">${S.hasPlan ? 'Slips are measured against each item\'s <code>plan=</code>. Moving an item records its old dates the first time.' : 'No baseline yet. Set one to measure every later change against today\'s plan.'}</p><div class="tk-row"><button type="button" class="tk-btn" data-act="baseline-set">Set baseline to current dates</button>${S.hasPlan ? '<button type="button" class="tk-btn" data-act="baseline-clear">Clear</button>' : ''}</div>`)
    + sec('Today', `<div class="tk-row">${d.today != null ? `<span class="tk-muted">Pinned to ${M.fromDay(d.today)}</span><button type="button" class="tk-btn" data-act="today-real">Use the real date</button>` : `<span class="tk-muted">Real date (${M.fromDay(d.T)})</span><button type="button" class="tk-btn" data-act="today-pin">Pin</button>`}</div>`)
    + `<p class="tk-note">Click an item to edit it, drag a bar to move it, drag its right edge to change its length. Everything is written to the <a href="#" data-act="tab-source">source</a>, which is what agents read and edit.</p>`;
}

function nodeHtml(n) {
  const isStep = n.kind === 'step';
  const color = n.laneObj.colorHex;
  const statuses = isStep ? M.STATUSES : ['todo', 'done', 'dropped'];
  let why = '';
  if (n.state !== n.status) why = n.state === 'blocked' ? `Shown as blocked: ${n.openBlocks.map(b => esc(b.title)).join(', ')}.` : `Shown as dropped because its lane is dropped.`;
  const deps = n.after.map(r => findAny(r.id)).filter(Boolean);
  const pinned = isStep ? n.start != null : n.kv.date != null;
  const when = isStep
    ? `<div class="tk-fields">${field('Start', dateInput('start', n.s))}${field('End', dateInput('end', n.e - 1))}${field('Days', `<input type="number" min="1" max="999" data-f="days" value="${n.e - n.s}">`)}</div>`
    : `<div class="tk-fields two">${field('Date', dateInput('date', n.s))}</div>`;
  const whenNote = n.after.length
    ? (pinned ? `<p class="tk-note">Pinned to a fixed date. <a href="#" data-act="follow">Follow the steps it waits for instead</a></p>` : `<p class="tk-note">Placed automatically after ${deps.map(x => esc(x.title)).join(' and ')}${n.after.some(r => r.lag) ? ' (with waiting time)' : ''}.</p>`)
    : '';
  const conflicts = n.deps.filter(x => x.conflict).map(x => `<p class="tk-note bad">Starts before ${esc(findAny(x.id)?.title)} is finished (${shortDate(x.at)}).</p>`).join('');
  const dependents = n.dependents.map(id => findAny(id)).filter(Boolean);
  const exclude = new Set([n.id, ...n.after.map(r => r.id)]);
  const planText = n.plan
    ? `Planned ${n.kind === 'milestone' ? shortDate(n.plan.s) : shortDate(n.plan.s) + ' – ' + shortDate(n.plan.range ? n.plan.e - 1 : n.plan.s)}` + (n.slip ? ` · <b style="color:${n.slip > 0 ? 'var(--tk-danger)' : 'var(--tk-ok)'}">${n.slip > 0 ? '+' : ''}${n.slip} days</b>` : ' · on plan')
    : 'No plan recorded. Moving it records the current dates first.';
  const blocks = n.blocks.map(b => `<li data-goto="${esc(b.id)}" class="${b.open ? '' : 'resolved'}"><i style="--c:${b.open ? 'var(--tk-danger)' : 'var(--tk-faint)'}"></i><div><strong>${esc(b.title)}</strong><small>${b.open ? (b.since != null ? 'Since ' + shortDate(b.since) + ' · ' + ago(b.since) : 'Open') : 'Resolved' + (b.until != null ? ' ' + shortDate(b.until) : '')}${b.owner ? ' · ' + esc(b.owner) : ''}</small></div><button type="button" class="tk-mini" data-act="${b.open ? 'resolve' : 'reopen'}" data-ref="${esc(b.id)}">${b.open ? 'Resolve' : 'Reopen'}</button></li>`).join('');
  return kicker(isStep ? 'Step' : 'Milestone', n, color) + titleInput(n.title)
    + sec('Status', segs('status', statuses, n.status, { labels: STATUS_LABEL, colors: STATUS_COLOR }) + (why ? `<p class="tk-note bad">${why}</p>` : '') + (n.overdue ? `<p class="tk-note bad">Overdue: it was due ${shortDate(isStep ? n.e - 1 : n.s)}.</p>` : ''))
    + (isStep && (n.status === 'doing' || n.progress != null) ? sec(`Progress · ${n.progress ?? 0}%`, `<input type="range" min="0" max="100" step="5" data-f="progress" value="${n.progress ?? 0}" style="width:100%">`) : '')
    + sec('Priority', segs('pri', ['', ...M.PRIORITIES], n.pri || '', { labels: { '': 'None' }, colors: { P0: 'var(--tk-danger)', P1: 'var(--tk-warn)' } }))
    + sec('When', when + whenNote + conflicts)
    + sec('Starts after', `<div class="tk-chips">${n.after.map(r => { const t = findAny(r.id); return t ? chip({ ...t, title: t.title + (r.lag ? ` ${r.lag > 0 ? '+' : ''}${r.lag} d` : '') }, { del: 'dep-del' }) : `<span class="tk-chip"><span>${esc(r.id)} (missing)</span><b data-act="dep-del" data-ref="${esc(r.id)}">×</b></span>`; }).join('')}<select data-act="dep-add" aria-label="Add a step it waits for"><option value="">+ wait for…</option>${nodeOptions(exclude)}</select></div>`)
    + sec('Plan', `<p class="tk-note" style="margin:0 0 6px">${planText}</p><div class="tk-row">${n.plan ? '<button type="button" class="tk-btn" data-act="plan-clear">Forget plan</button>' : ''}<button type="button" class="tk-btn" data-act="plan-set">Plan = current dates</button></div>`)
    + sec('Blockers', `${blocks ? `<ul class="tk-list" style="margin-bottom:8px">${blocks}</ul>` : ''}<div class="tk-row"><input class="tk-input" id="new-block" placeholder="What is blocking it?"><button type="button" class="tk-btn" data-act="block-add">Add</button></div>`)
    + `<div class="tk-fields two" style="margin-bottom:16px">${field('Lane', `<select data-f="lane">${state.doc.lanes.map(l => `<option value="${esc(l.id)}"${l.id === n.lane ? ' selected' : ''}>${esc(l.title)}</option>`).join('')}</select>`)}${field('Owner', `<input data-f="owner" value="${esc(n.owner)}" placeholder="—">`)}</div>`
    + (n.events.length ? sec('Events that hit it', `<div class="tk-chips">${n.events.map(e => `<span class="tk-chip plain" data-goto="${esc(e.id)}" style="--c:${EVENT_COLORS[e.type]}"><i></i><span>${esc(e.title)}</span></span>`).join('')}</div>`) : '')
    + (dependents.length ? sec('Waiting for it', `<div class="tk-chips">${dependents.map(x => chip(x)).join('')}</div>`) : '')
    + sec('Note', `<textarea class="tk-input" data-f="note" rows="2" placeholder="Context, links, decisions">${esc(n.note)}</textarea>`)
    + `<div class="tk-actions"><div class="tk-row"><input type="number" class="tk-input" id="delay-n" value="1" min="-365" max="365" aria-label="Days"><button type="button" class="tk-btn" data-act="delay">Delay</button>${isStep ? '<button type="button" class="tk-btn" data-act="extend">Extend</button>' : ''}</div></div>`
    + `<div class="tk-actions" style="border:0;padding-top:8px"><button type="button" class="tk-btn" data-act="next">Next step</button><button type="button" class="tk-btn" data-act="branch">Branch from here</button><button type="button" class="tk-btn tk-danger" data-act="delete">Delete</button></div>`;
}

function blockHtml(b) {
  return kicker('Blocker', b, b.open ? 'var(--tk-danger)' : 'var(--tk-faint)') + titleInput(b.title)
    + sec('Status', `<div class="tk-segs"><button type="button" data-act="reopen" data-ref="${esc(b.id)}" aria-pressed="${b.open}" style="--sc:var(--tk-danger)">Open</button><button type="button" data-act="resolve" data-ref="${esc(b.id)}" aria-pressed="${!b.open}" style="--sc:var(--tk-ok)">Resolved</button></div>`)
    + sec('Blocks', `<div class="tk-chips">${b.target ? chip(b.target) : ''}<select data-f="on" aria-label="Blocked step"><option value="">${b.target ? 'Move to…' : 'Choose a step…'}</option>${nodeOptions(new Set([b.on]))}</select></div>`)
    + `<div class="tk-fields two" style="margin-bottom:16px">${field('Since', dateInput('since', b.since))}${field('Resolved on', dateInput('until', b.until))}</div>`
    + `<div class="tk-fields two" style="margin-bottom:16px">${field('Owner', `<input data-f="owner" value="${esc(b.owner)}" placeholder="Who is chasing it">`)}</div>`
    + sec('Note', `<textarea class="tk-input" data-f="note" rows="3" placeholder="What would unblock it">${esc(b.note)}</textarea>`)
    + `<div class="tk-actions"><button type="button" class="tk-btn tk-danger" data-act="delete">Delete</button></div>`;
}

function eventHtml(e) {
  const exclude = new Set(e.hits);
  return kicker('Event', e, EVENT_COLORS[e.type]) + titleInput(e.title)
    + sec('Kind', segs('kind', M.EVENT_KINDS, e.type, { colors: EVENT_COLORS }))
    + `<div class="tk-fields two" style="margin-bottom:16px">${field('Date', dateInput('date', e.date))}</div>`
    + sec('What it hit', `<div class="tk-chips">${e.targets.map(t => chip(t, { del: 'hit-del' })).join('')}<select data-act="hit-add" aria-label="Add an affected item"><option value="">+ add…</option>${nodeOptions(exclude, true)}</select></div><p class="tk-note">Then change what it caused: delay a step, swap priorities, add a branch or a blocker.</p>`)
    + sec('Note', `<textarea class="tk-input" data-f="note" rows="3" placeholder="What happened, and what was decided">${esc(e.note)}</textarea>`)
    + `<div class="tk-actions"><button type="button" class="tk-btn tk-danger" data-act="delete">Delete</button></div>`;
}

function laneHtml(l) {
  const items = state.doc.nodes.filter(n => n.lane === l.id).sort((a, b) => a.s - b.s);
  return kicker('Lane', l.virtual ? null : l, l.colorHex) + titleInput(l.title)
    + sec('Color', `<div class="tk-swatches">${COLOR_NAMES.map(c => `<button type="button" data-set="color" data-v="${c}" aria-pressed="${String(l.colorHex === M.COLORS[c])}" style="--sw:${M.COLORS[c]}" title="${c}" aria-label="${c}"></button>`).join('')}</div>`)
    + sec('State', segs('state', M.LANE_STATES, l.state, { labels: { active: 'Active', parked: 'Parked', done: 'Done', dropped: 'Dropped' } }) + '<p class="tk-note">Dropped lanes stay on the chart, greyed out, so abandoned plans remain on record.</p>')
    + sec(`Items · ${items.length}`, items.length ? `<ul class="tk-list">${items.map(n => `<li data-goto="${esc(n.id)}"><i style="--c:${STATUS_COLOR[n.state]}"></i><div><strong>${esc(n.title)}</strong><small>${dateRange(n)} · ${n.state}</small></div></li>`).join('')}</ul>` : '<p class="tk-empty">No steps yet.</p>')
    + sec('Note', `<textarea class="tk-input" data-f="note" rows="2" placeholder="Why this lane exists">${esc(l.note)}</textarea>`)
    + `<div class="tk-actions"><button type="button" class="tk-btn" data-act="lane-add-step">Add a step</button><button type="button" class="tk-btn tk-danger" data-act="delete">Delete lane${items.length ? ` and its ${items.length} item${items.length > 1 ? 's' : ''}` : ''}</button></div>`;
}

// --- inspector events -------------------------------------------------------------------------------
function setKv(id, kv, opts) { edit(t => M.updateEntity(t, id, { kv }), opts); }
function setField(id, f, v) {
  const ent = findAny(id);
  if (!ent) return;
  if (f === 'title') return edit(t => M.updateEntity(t, id, { title: v }));
  if (f === 'project') return edit(t => M.renameProject(t, v.trim() || 'Untitled project'));
  if (ent.kind === 'step') {
    if (f === 'start') return setKv(id, { start: v || null });
    if (f === 'end') return setKv(id, v ? { end: v, days: null } : { end: null });
    if (f === 'days') return setKv(id, { days: Math.max(1, parseInt(v, 10) || 1), end: null });
  }
  if (f === 'on' && !v) return;
  if (ent.kind === 'milestone' && f === 'date') return setKv(id, { date: v || null });
  if (f === 'status' && ent.kind === 'step' && v === 'done' && ent.progress != null) return setKv(id, { status: v, progress: null });
  if (f === 'status' && v === 'todo') return setKv(id, { status: ent.kv.status ? 'todo' : null });
  setKv(id, { [f]: v === '' ? null : v });
}

const details = $('#pane-details');
details.addEventListener('change', e => {
  const t = e.target;
  const id = details.dataset.id;
  if (t.dataset.f) setField(id, t.dataset.f, t.value);
  else if (t.dataset.act === 'dep-add' && t.value) {
    const n = findAny(id);
    setKv(id, { after: [...n.after.map(refStr), t.value].join(',') });
  } else if (t.dataset.act === 'hit-add' && t.value) {
    const ev = findAny(id);
    setKv(id, { hits: [...ev.hits, t.value].join(',') });
  }
});
details.addEventListener('keydown', e => {
  if (e.key === 'Enter' && e.target.matches('.tk-title')) e.target.blur();
  if (e.key === 'Enter' && e.target.id === 'new-block') { e.preventDefault(); act('block-add', e.target); }
  if (e.key === 'Enter' && e.target.id === 'delay-n') { e.preventDefault(); act('delay', e.target); }
});
details.addEventListener('input', e => {
  if (e.target.dataset.f === 'progress') e.target.closest('.tk-sec').querySelector('h4').textContent = `Progress · ${e.target.value}%`;
});
document.addEventListener('click', e => {
  const set = e.target.closest('[data-set]');
  if (set && details.contains(set)) return setField(details.dataset.id, set.dataset.set, set.dataset.v);
  const a = e.target.closest('[data-act]');
  if (a && a.tagName !== 'SELECT' && (details.contains(a) || $('#strip').contains(a) || a.closest('.tk-hint'))) { e.preventDefault(); return act(a.dataset.act, a); }
  const g = e.target.closest('[data-goto]');
  if (g && (details.contains(g) || $('#strip').contains(g) || $('#board').contains(g))) setSel(g.dataset.goto);
});

const blockAnchor = n => (n.blocks.filter(b => b.line >= 0).sort((a, b) => b.line - a.line)[0] || n).id;
function insert(kind, opts, { focus = true } = {}) {
  let id;
  edit(t => { const r = M.insertEntity(t, kind, opts); id = r.id; return r.text; });
  if (!id) return null;
  state.tab = 'details';
  setSel(id);
  if (focus) { const el = $('#pane-details .tk-title'); el?.focus(); el?.select(); }
  return id;
}
function nextStep(n) {
  return insert('step', { title: 'New step', kv: { lane: n.lane, after: n.id, days: 3 }, after: n.id });
}
function branchFrom(n) {
  let laneId;
  edit(t => { const r = M.insertEntity(t, 'lane', { title: 'New branch', kv: { color: nextColor() } }); laneId = r.id; return r.text; });
  if (!laneId) return;
  insert('step', { title: 'New step', kv: { lane: laneId, after: n.id, days: 3 } });
}
function addStepToLane(laneId) {
  const last = state.doc.nodes.filter(n => n.lane === laneId && n.active).sort((a, b) => b.e - a.e)[0];
  if (last) return nextStep(last);
  return insert('step', { title: 'New step', kv: { lane: laneId, start: M.fromDay(T()), days: 3 } });
}

async function act(name, el) {
  const id = details.dataset.id;
  const ent = id && findAny(id);
  const days = () => parseInt($('#delay-n')?.value, 10) || 0;
  switch (name) {
    case 'line': state.tab = 'source'; renderPanel(); renderEditor(true); caretToLine(+el.dataset.line); break;
    case 'tab-source': state.tab = 'source'; renderPanel(); renderEditor(true); break;
    case 'follow': setKv(id, ent.kind === 'step' ? { start: null, ...(ent.end != null ? { days: ent.e - ent.s, end: null } : {}) } : { date: null }); break;
    case 'dep-del': setKv(id, { after: ent.after.filter(r => r.id !== el.dataset.ref).map(refStr).join(',') || null }); break;
    case 'hit-del': setKv(id, { hits: ent.hits.filter(h => h !== el.dataset.ref).join(',') || null }); break;
    case 'plan-clear': setKv(id, { plan: null }); break;
    case 'plan-set': setKv(id, { plan: ent.kind === 'milestone' ? M.fromDay(ent.s) : `${M.fromDay(ent.s)}..${M.fromDay(ent.e - 1)}` }); break;
    case 'resolve': setKv(el.dataset.ref, { until: M.fromDay(T()) }); break;
    case 'reopen': setKv(el.dataset.ref, { until: null }); break;
    case 'block-add': {
      const title = $('#new-block')?.value.trim();
      if (!title) { $('#new-block')?.focus(); break; }
      edit(t => M.insertEntity(t, 'block', { title, kv: { on: id, since: M.fromDay(T()) }, after: blockAnchor(ent) }).text);
      break;
    }
    case 'delay': if (days()) edit(t => M.shiftNode(t, id, days(), { today: T() })); break;
    case 'extend': if (days()) edit(t => M.resizeStep(t, id, ent.e - ent.s + days(), { today: T() })); break;
    case 'next': nextStep(ent); break;
    case 'branch': branchFrom(ent); break;
    case 'lane-add-step': addStepToLane(id); break;
    case 'delete': {
      const what = ent.kind === 'lane' ? `the lane "${ent.title}" and everything in it` : `"${ent.title}"`;
      if (!confirm(`Delete ${what}? Steps that waited for it will wait for what it waited for. (Undo with Ctrl+Z.)`)) break;
      edit(t => M.removeEntity(t, id), { select: null });
      break;
    }
    case 'baseline-set': edit(t => M.setBaseline(t, { today: T() })); toast('Baseline set: later moves show as slips.'); break;
    case 'baseline-clear': edit(t => M.clearBaseline(t)); break;
    case 'today-pin': edit(t => M.setToday(t, T())); break;
    case 'today-real': edit(t => M.setToday(t, null)); break;
    case 'unlink': state.file = null; render(); toast('Unlinked. The project stays in this browser.'); break;
    case 'format': openFormat(); break;
  }
}

// --- toolbar -----------------------------------------------------------------------------------------
const selNode = () => { const e = state.sel && findAny(state.sel); return e && (e.kind === 'step' || e.kind === 'milestone') ? e : null; };
const selBlockTarget = () => { const e = state.sel && findAny(state.sel); return e?.kind === 'block' ? e.target : selNode(); };
const firstLane = () => {
  const e = state.sel && findAny(state.sel);
  if (e?.kind === 'lane') return e.id;
  return (state.doc.lanes.find(l => l.state === 'active') || state.doc.lanes[0])?.id || 'main';
};
$('#add-step').addEventListener('click', () => {
  const n = selNode();
  const e = state.sel && findAny(state.sel);
  if (n) nextStep(n);
  else if (e?.kind === 'lane') addStepToLane(e.id);
  else addStepToLane(firstLane());
});
$('#add-lane').addEventListener('click', () => insert('lane', { title: 'New lane', kv: { color: nextColor() } }));
$('#add-mile').addEventListener('click', () => {
  const n = selNode();
  if (n) insert('milestone', { title: 'New milestone', kv: { lane: n.lane, after: n.id }, after: n.id });
  else insert('milestone', { title: 'New milestone', kv: { lane: firstLane(), date: M.fromDay(T() + 7) } });
});
$('#add-block').addEventListener('click', () => {
  const n = selBlockTarget();
  if (!n) { toast('Select the step that is blocked first.'); return; }
  insert('block', { title: 'New blocker', kv: { on: n.id, since: M.fromDay(T()) }, after: blockAnchor(n) });
});
$('#add-event').addEventListener('click', () => {
  const e = state.sel && findAny(state.sel);
  const hits = e && (e.kind === 'step' || e.kind === 'milestone' || e.kind === 'lane') ? e.id : e?.kind === 'block' ? e.on : '';
  insert('event', { title: 'New event', kv: { date: M.fromDay(T()), kind: 'change', hits } });
});
document.querySelectorAll('[data-view]').forEach(b => b.addEventListener('click', () => { state.view = b.dataset.view; savePrefs(); renderView(); }));
$('#undo').addEventListener('click', undo);
$('#redo').addEventListener('click', redo);
document.querySelectorAll('.tk-tabs [data-tab]').forEach(b => b.addEventListener('click', () => {
  state.tab = b.dataset.tab;
  savePrefs();
  renderPanel();
  if (state.tab === 'source') { renderEditor(true); scrollEditorTo(findAny(state.sel)?.line); }
}));
document.addEventListener('keydown', e => {
  const typing = e.target.closest('input, textarea, select, [contenteditable]');
  if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'z' && !typing) { e.preventDefault(); e.shiftKey ? redo() : undo(); }
  else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y' && !typing) { e.preventDefault(); redo(); }
  else if (e.key === 'Escape' && !typing && state.sel) setSel(null);
});
let resizeTimer;
addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(renderView, 120); });

// Board: drag a card to another column to change its status.
const board = $('#board');
board.addEventListener('dragstart', e => { const c = e.target.closest('.tk-card'); if (c) { e.dataTransfer.setData('text/plain', c.dataset.goto); e.dataTransfer.effectAllowed = 'move'; } });
board.addEventListener('dragover', e => { const col = e.target.closest('.tk-col'); if (col) { e.preventDefault(); board.querySelectorAll('.over').forEach(x => x !== col && x.classList.remove('over')); col.classList.add('over'); } });
board.addEventListener('dragleave', e => { const col = e.target.closest('.tk-col'); if (col && !col.contains(e.relatedTarget)) col.classList.remove('over'); });
board.addEventListener('drop', e => {
  const col = e.target.closest('.tk-col');
  if (!col) return;
  e.preventDefault();
  col.classList.remove('over');
  const id = e.dataTransfer.getData('text/plain');
  const n = findAny(id);
  if (!n || n.state === col.dataset.col) return;
  if (n.state === 'blocked' && col.dataset.col !== 'blocked' && n.openBlocks.length && col.dataset.col !== 'done') {
    toast(`Still blocked by "${n.openBlocks[0].title}". Resolve the blocker first.`);
    setSel(n.openBlocks[0].id);
    return;
  }
  state.sel = id;
  setField(id, 'status', col.dataset.col);
});

// --- projects menu ---------------------------------------------------------------------------------
$('#doc-select').addEventListener('change', e => switchDoc(e.target.value));
function switchDoc(id) {
  state.cur = id;
  state.undo = [];
  state.redo = [];
  state.sel = null;
  state.proposal = null;
  apply(curDoc().text, 'switch');
  timeline.home();
}
const menu = $('#doc-menu');
document.addEventListener('click', e => { if (menu.open && !menu.contains(e.target)) menu.open = false; });
menu.addEventListener('click', async e => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  menu.open = false;
  const doc = curDoc();
  switch (b.dataset.act) {
    case 'new': {
      const name = prompt('Name of the new project', 'New project');
      if (name == null) return;
      const t0 = M.fromDay(T());
      const text = `project ${M.quote(name.trim() || 'New project')}\n\nlane main "Main" color=blue\nstep kickoff "Kick-off" start=${t0} days=2\nstep build "Build" after=kickoff days=7\nmilestone done "Done" after=build\n`;
      const d = addDoc(name, text);
      switchDoc(d.id);
      break;
    }
    case 'duplicate': { const d = addDoc(doc.name + ' (copy)', M.renameProject(doc.text, (state.doc.project.name || doc.name) + ' (copy)')); switchDoc(d.id); break; }
    case 'link': linkFile(); break;
    case 'import': $('#file-input').click(); break;
    case 'reload-src': loadSrc(doc.src).catch(err => toast('Could not load: ' + err.message)); break;
    case 'export': download(fileName('track'), state.text, 'text/plain'); break;
    case 'json': download(fileName('json'), JSON.stringify(M.toJSON(state.doc), null, 2), 'application/json'); break;
    case 'format': openFormat(); break;
    case 'sample': { const d = addDoc('Atlas 1.0 launch', await sampleText(), { sample: true }); switchDoc(d.id); break; }
    case 'delete': {
      if (!confirm(`Delete "${doc.name}" from this browser? Download it first if you want to keep it.`)) return;
      state.docs = state.docs.filter(d => d.id !== doc.id);
      if (state.file?.docId === doc.id) state.file = null;
      if (!state.docs.length) addDoc('Atlas 1.0 launch', await sampleText(), { sample: true });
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
  const d = addDoc(M.parse(text).project.name || f.name.replace(/\.\w+$/, ''), text);
  switchDoc(d.id);
  toast(`Imported ${f.name}`);
});
const fileName = ext => (state.doc.project.name || 'plan').toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') + '.' + ext;
function download(name, text, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: type + ';charset=utf-8' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// ?src=<url>: load a plan from a URL (a raw file in a repository, a gist…). The URL stays the
// source of truth: each visit loads it again.
async function loadSrc(src) {
  const url = new URL(src, location.href).href;
  const text = await fetchText(url);
  let d = state.docs.find(x => x.src === url);
  if (d) d.text = text;
  else d = addDoc(M.parse(text).project.name || url.split('/').pop(), text, { src: url });
  state.cur = d.id;
  if (state.doc) switchDoc(d.id);
  return d;
}

// Linked file (Chrome, Edge): edits here are written to the file, edits to the file show up here.
async function linkFile() {
  let handle;
  try { [handle] = await window.showOpenFilePicker({ types: [{ description: 'Project plan', accept: { 'text/plain': ['.track', '.txt', '.md'] } }] }); } catch { return; }
  let writable = false;
  try { writable = (await handle.requestPermission({ mode: 'readwrite' })) === 'granted'; } catch {}
  const file = await handle.getFile();
  const text = await file.text();
  const d = addDoc(M.parse(text).project.name || file.name, text);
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

// --- source editor ---------------------------------------------------------------------------------
const ta = $('#ed-text');
const hl = $('#ed-hl');
const editorBox = $('#editor');
const KW = /^(project|today|lane|branch|step|task|milestone|mile|block|blocker|event)$/i;
const RX = /(\s+)|(#.*$)|("(?:[^"\\]|\\.)*"?)|([^\s="#][^\s="]*)=("(?:[^"\\]|\\.)*"?|\S*)|(\S+)/g;
function hlLine(line) {
  let out = '';
  let n = 0;
  for (const m of line.matchAll(RX)) {
    if (m[1]) { out += m[1]; continue; }
    if (m[2]) { out += `<span class="hc">${esc(m[2])}</span>`; continue; }
    n++;
    if (m[3]) out += `<span class="hs">${esc(m[3])}</span>`;
    else if (m[4] != null) out += `<span class="hkey">${esc(m[4])}=</span><span class="${/^\d{4}-\d{2}-\d{2}/.test(m[5]) ? 'hd' : m[5].startsWith('"') ? 'hs' : 'hv'}">${esc(m[5])}</span>`;
    else out += n === 1 && KW.test(m[6]) ? `<span class="hk">${esc(m[6])}</span>` : n === 2 ? `<span class="hi">${esc(m[6])}</span>` : `<span class="hv">${esc(m[6])}</span>`;
  }
  return out;
}
function renderEditor(full) {
  if (full && ta.value !== state.text) {
    const focused = document.activeElement === ta;
    const pos = ta.selectionStart;
    ta.value = state.text;
    if (focused) ta.setSelectionRange(pos, pos);
  }
  paintEditor();
}
function paintEditor() {
  if (state.tab !== 'source') return;
  const level = new Map();
  if (ta.value === state.text) for (const d of state.doc.diags) if (d.level !== 'info' && level.get(d.line) !== 'error') level.set(d.line, d.level);
  const selLine = findAny(state.sel)?.line;
  hl.innerHTML = ta.value.split('\n').map((l, i) => `<span class="ln${level.has(i) ? ' ' + level.get(i) : ''}${i === selLine ? ' sel' : ''}" data-n="${i + 1}">${hlLine(l) || ' '}</span>`).join('');
}
function renderDiags() {
  const ds = state.doc.diags.filter(d => d.level !== 'info');
  const errors = ds.filter(d => d.level === 'error').length;
  const badge = $('#diag-badge');
  badge.hidden = !ds.length;
  badge.textContent = ds.length;
  badge.className = 'tk-badge' + (errors ? '' : ' warn');
  const all = state.doc.diags;
  $('#diags').innerHTML = all.length
    ? all.map(d => `<button type="button" class="${d.level}" data-line="${d.line}"><code>${d.line >= 0 ? 'L' + (d.line + 1) : ''} ${d.level}</code><span>${esc(d.message)}</span></button>`).join('')
    : `<div class="ok">✓ Parsed: ${state.doc.all.length} items, no problems.</div>`;
}
$('#diags').addEventListener('click', e => { const b = e.target.closest('[data-line]'); if (b && +b.dataset.line >= 0) caretToLine(+b.dataset.line); });
function scrollEditorTo(line) {
  if (line == null || line < 0 || state.tab !== 'source') return;
  const el = hl.children[line];
  if (!el) return;
  const top = el.offsetTop;
  if (top < editorBox.scrollTop + 20 || top > editorBox.scrollTop + editorBox.clientHeight - 40) editorBox.scrollTop = Math.max(0, top - editorBox.clientHeight / 3);
}
function caretToLine(line) {
  const lines = ta.value.split('\n');
  let pos = 0;
  for (let i = 0; i < line && i < lines.length; i++) pos += lines[i].length + 1;
  ta.focus({ preventScroll: true });
  ta.setSelectionRange(pos, pos + (lines[line] || '').length);
  scrollEditorTo(line);
  syncSelFromCaret();
}
let srcTimer;
ta.addEventListener('input', () => {
  paintEditor();
  clearTimeout(srcTimer);
  srcTimer = setTimeout(() => commit(ta.value, { from: 'source' }), 220);
});
function syncSelFromCaret() {
  const line = ta.value.slice(0, ta.selectionStart).split('\n').length - 1;
  const doc = ta.value === state.text ? state.doc : null;
  const ent = doc?.all.find(x => x.line === line);
  if (ent && ent.id !== state.sel) setSel(ent.id, 'source');
}
ta.addEventListener('click', syncSelFromCaret);
ta.addEventListener('keyup', e => { if (e.key.startsWith('Arrow') || e.key === 'Home' || e.key === 'End' || e.key.startsWith('Page')) syncSelFromCaret(); });
ta.addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); clearTimeout(srcTimer); commit(ta.value, { from: 'source' }); toast(state.file?.writable ? 'Written to ' + state.file.name : 'Saved in this browser'); }
});

// --- format reference -----------------------------------------------------------------------------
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
  const dlg = $('#format-dialog');
  try { $('#format-text').innerHTML = md(await formatText()); } catch { $('#format-text').textContent = 'Could not load FORMAT.md.'; }
  dlg.showModal();
}
$('#copy-format').addEventListener('click', async () => {
  const text = `${await formatText()}\n\n## Current plan\n\n\`\`\`track\n${state.text.trimEnd()}\n\`\`\`\n`;
  try { await navigator.clipboard.writeText(text); toast('Copied the format and this plan. Paste it into any agent.'); } catch { toast('Copy failed.'); }
});

// --- agent ------------------------------------------------------------------------------------------
const EXAMPLES = [
  'CI is working again since today.',
  'Store review was rejected: it needs a privacy form. Add a blocker and 3 more days.',
  'Northwind wants the audit log by Dec 28; make the load test wait until after the launch.',
  'Start a plan B lane for an Android release after the public beta.',
];
let llmMod = null;
const llm = async () => (llmMod ||= await import('../../../js/llm/connect.mjs?v=20261220b'));
async function renderAgent() {
  const ex = $('#agent-examples');
  if (!ex.children.length) ex.innerHTML = EXAMPLES.map(x => `<button type="button" class="tk-chip plain" data-example="${esc(x)}"><span>${esc(x)}</span></button>`).join('');
  const conn = $('#agent-conn');
  try {
    const { store } = await llm();
    const p = store.activeProfile();
    const ready = p && store.clientFor(p);
    conn.innerHTML = `<span>${ready ? `Model: <b>${esc(store.describe(p))}</b>` : 'No model connected yet'}</span><button type="button" class="tk-btn" id="agent-connect">${ready ? 'Change' : 'Connect'}</button>`;
  } catch { conn.innerHTML = '<span>The model connector could not be loaded.</span>'; }
  renderProposal();
}
$('#agent-examples').addEventListener('click', e => { const b = e.target.closest('[data-example]'); if (b) { $('#agent-input').value = b.dataset.example; $('#agent-input').focus(); } });
$('#agent-conn').addEventListener('click', async e => {
  if (!e.target.closest('#agent-connect')) return;
  const { openConnectDialog } = await llm();
  await openConnectDialog({ purpose: 'The agent edits the plan source for you. Requests go from this page straight to the provider.' });
  renderAgent();
});
$('#agent-send').addEventListener('click', agentSend);
$('#agent-input').addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) agentSend(); });
$('#agent-stop').addEventListener('click', () => state.agent?.abort());

async function agentSend() {
  const request = $('#agent-input').value.trim();
  if (!request || state.agent) return;
  const status = $('#agent-status');
  const { store, openConnectDialog, errorText } = await llm();
  let profile = store.activeProfile();
  let client = profile && store.clientFor(profile);
  if (!client) {
    const c = await openConnectDialog({ purpose: 'The agent edits the plan source for you. Requests go from this page straight to the provider.' });
    if (!c) return;
    ({ client, profile } = c);
    renderAgent();
  }
  const spec = await formatText();
  const base = state.text;
  const system = `You keep a project plan written in the .track format. The format and the rules for agents follow.\n\n${spec}\n\n`
    + 'Reply with one or two short sentences, in the language of the request, saying what you changed. Then give the complete updated file in a single ```track code block. '
    + 'Keep every line you do not need to change exactly as it is. If the request is unclear, or needs a fact you do not have (such as a date that cannot be worked out), ask one short question instead and give no code block.';
  const messages = [
    { role: 'system', content: system },
    { role: 'user', content: `Today is ${M.fromDay(T())}.\n\nCurrent file:\n\`\`\`track\n${base.trimEnd()}\n\`\`\`\n\nWhat happened, or what to change:\n${request}` },
  ];
  const controller = new AbortController();
  state.agent = controller;
  state.proposal = null;
  renderProposal();
  $('#agent-send').disabled = true;
  $('#agent-stop').hidden = false;
  status.textContent = 'Asking ' + (client.model || 'the model') + '…';
  const usage = { input: 0, output: 0 };
  try {
    // One repair round: if the new file has errors, they go back to the model once.
    let result, next, prose;
    for (let round = 0; round < 2; round++) {
      let chars = 0;
      result = await client.chat({ messages, maxTokens: 16000 }, {
        signal: controller.signal,
        onEvent: e => {
          if (e.type === 'text') { chars += e.delta.length; status.textContent = `${round ? 'Fixing' : 'Writing'}… ${chars} characters`; }
          else if (e.type === 'reasoning' && !chars) status.textContent = round ? 'Fixing errors…' : 'Thinking…';
        },
      });
      usage.input += result.usage?.input || 0;
      usage.output += result.usage?.output || 0;
      next = M.extractTrack(result.text);
      prose = (prose || result.text.replace(/```[\s\S]*?(```|$)/g, '').trim());
      if (!next && result.finish === 'length') { prose = 'The reply was cut off before the plan was complete. Try a smaller request.'; break; }
      const errors = next ? M.load(next, { today: T() }).diags.filter(d => d.level === 'error') : [];
      if (!errors.length || round) break;
      messages.push({ role: 'assistant', content: result.text });
      messages.push({ role: 'user', content: 'The file you returned has errors:\n' + errors.map(d => `line ${d.line + 1}: ${d.message}`).join('\n') + '\nFix them and return the complete file again in one ```track block.' });
    }
    state.proposal = { base, next, prose, raw: result.text, finish: result.finish, request, model: client.model, usage };
    status.textContent = '';
  } catch (err) {
    status.textContent = controller.signal.aborted ? 'Stopped.' : errorText(err);
  } finally {
    state.agent = null;
    $('#agent-send').disabled = false;
    $('#agent-stop').hidden = true;
    renderProposal();
  }
}
function renderProposal() {
  const box = $('#agent-result');
  const p = state.proposal;
  if (!p) { box.innerHTML = ''; return; }
  let html = p.prose ? `<div class="tk-reply">${esc(p.prose)}</div>` : '';
  if (!p.next) { box.innerHTML = html || '<div class="tk-reply">The model returned no plan.</div>'; return; }
  if (p.next.trimEnd() === p.base.trimEnd()) { box.innerHTML = html + '<p class="tk-note">No change to the plan.</p>'; return; }
  const diff = M.diffLines(p.base.trimEnd(), p.next.trimEnd());
  const keep = new Set();
  diff.forEach((d, i) => { if (d.type !== 'same') for (let k = i - 2; k <= i + 2; k++) keep.add(k); });
  let rows = '';
  let gap = 0;
  diff.forEach((d, i) => {
    if (d.type === 'same' && !keep.has(i)) { gap++; return; }
    if (gap) { rows += `<div class="gap">⋯ ${gap} unchanged line${gap > 1 ? 's' : ''}</div>`; gap = 0; }
    rows += `<div class="${d.type}">${esc(d.text) || ' '}</div>`;
  });
  if (gap) rows += `<div class="gap">⋯ ${gap} unchanged line${gap > 1 ? 's' : ''}</div>`;
  const check = M.load(p.next, { today: T() });
  const errors = check.diags.filter(d => d.level === 'error');
  const added = diff.filter(d => d.type === 'add').length;
  const removed = diff.filter(d => d.type === 'del').length;
  html += `<p class="tk-note" style="margin:0 0 6px">${added} line${added === 1 ? '' : 's'} added, ${removed} removed${p.usage ? ` · ${p.usage.input ?? '?'} in / ${p.usage.output ?? '?'} out tokens` : ''}${errors.length ? ` · <span style="color:var(--tk-danger)">${errors.length} error${errors.length > 1 ? 's' : ''}: ${esc(errors[0].message)}</span>` : ''}</p>`;
  html += `<div class="tk-diff">${rows}</div><div class="tk-row"><button type="button" class="tk-primary" id="agent-apply">Apply</button><button type="button" class="tk-btn" id="agent-discard">Discard</button></div>`;
  box.innerHTML = html;
}
$('#agent-result').addEventListener('click', e => {
  const p = state.proposal;
  if (e.target.id === 'agent-discard') { state.proposal = null; renderProposal(); }
  if (e.target.id === 'agent-apply' && p) {
    if (state.text !== p.base && !confirm('The plan changed after this proposal was made. Apply it anyway (your newer edits are replaced)?')) return;
    commit(p.next, { from: 'agent' });
    state.proposal = null;
    $('#agent-input').value = '';
    renderProposal();
    toast('Applied. Undo with Ctrl+Z.');
  }
});

// --- toast --------------------------------------------------------------------------------------
let toastTimer;
function toast(text) {
  const el = $('#toast');
  el.textContent = text;
  el.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('on'), 3200);
}

// --- start ---------------------------------------------------------------------------------------
async function start() {
  try { state.docs = JSON.parse(local?.getItem(STORE) || '[]').filter(d => d && typeof d.text === 'string'); } catch { state.docs = []; }
  try { Object.assign(state, (({ view, dayW, tab }) => ({ ...(view && { view }), ...(dayW && { dayW }), ...(tab && { tab }) }))(JSON.parse(local?.getItem(PREFS) || '{}'))); } catch {}
  if (!ZOOMS.some(z => z[0] === state.dayW)) state.dayW = 22;
  if (!['details', 'source', 'agent'].includes(state.tab)) state.tab = 'details';
  state.cur = local?.getItem(CURRENT);
  const src = new URLSearchParams(location.search).get('src');
  if (src) { try { await loadSrc(src); } catch (err) { toast('Could not load ' + src + ': ' + err.message); } }
  if (!state.docs.length) addDoc('Atlas 1.0 launch', await sampleText(), { sample: true });
  if (!curDoc()) state.cur = state.docs[0].id;
  state.text = curDoc().text;
  state.doc = M.load(state.text);
  render();
  timeline.home();
  window.__track = { state, M, commit: t => commit(t, { from: 'test' }) };
}
start();
