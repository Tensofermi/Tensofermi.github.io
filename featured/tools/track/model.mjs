// Project Tracker: the .track format. Parse, schedule, edit and diff a plan.
// No DOM: the same module runs in the page, in the Node CLI (cli.mjs) and in the tests.
// The text is the single source of truth; every edit below takes text and returns new text,
// touching only the lines it has to, so comments, order and hand formatting survive.

export const STATUSES = ['todo', 'doing', 'blocked', 'done', 'dropped'];
export const PRIORITIES = ['P0', 'P1', 'P2', 'P3'];
export const LANE_STATES = ['active', 'parked', 'done', 'dropped'];
export const EVENT_KINDS = ['incident', 'request', 'change', 'external', 'note'];
export const COLORS = {
  blue: '#2f6fdf', teal: '#0f9488', violet: '#7c5cd6', amber: '#c7851a', rose: '#d0457a',
  green: '#3d9a50', cyan: '#1696b8', orange: '#d9692b', slate: '#5b6b82',
};
const COLOR_ORDER = ['blue', 'teal', 'violet', 'amber', 'rose', 'green', 'cyan', 'orange', 'slate'];
const KEYWORDS = { project: 'project', today: 'today', lane: 'lane', branch: 'lane', step: 'step', task: 'step',
  milestone: 'milestone', mile: 'milestone', block: 'block', blocker: 'block', event: 'event' };
const KNOWN_KEYS = {
  lane: ['color', 'state', 'note'],
  step: ['lane', 'start', 'end', 'days', 'after', 'status', 'pri', 'owner', 'progress', 'plan', 'note'],
  milestone: ['lane', 'date', 'after', 'status', 'pri', 'owner', 'plan', 'note'],
  block: ['on', 'since', 'until', 'owner', 'note'],
  event: ['date', 'kind', 'hits', 'note'],
};
const KEY_ORDER = ['lane', 'on', 'date', 'start', 'after', 'days', 'end', 'since', 'until', 'kind', 'hits',
  'status', 'pri', 'progress', 'owner', 'color', 'state', 'plan', 'note'];

// --- dates: whole days since 1970-01-01 (UTC) ------------------------------------------------
const DAY = 86400000;
export function toDay(text) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(text || '').trim());
  if (!m) return null;
  const t = Date.UTC(+m[1], +m[2] - 1, +m[3]);
  const d = new Date(t);
  if (d.getUTCFullYear() !== +m[1] || d.getUTCMonth() !== +m[2] - 1 || d.getUTCDate() !== +m[3]) return null;
  return Math.round(t / DAY);
}
export function fromDay(day) {
  return new Date(day * DAY).toISOString().slice(0, 10);
}
export function localToday(now = new Date()) {
  return Math.round(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / DAY);
}
export function weekday(day) { return new Date(day * DAY).getUTCDay(); }

// --- lines -----------------------------------------------------------------------------------
function readQuoted(line, i) {
  let out = '';
  let j = i + 1;
  while (j < line.length) {
    const c = line[j];
    if (c === '\\' && j + 1 < line.length) { out += line[j + 1]; j += 2; continue; }
    if (c === '"') return { value: out, end: j + 1, ok: true };
    out += c;
    j++;
  }
  return { value: out, end: j, ok: false };
}

// Splits one line into tokens: words, "quoted text" and key=value (value may be quoted).
// A # that starts a token begins a comment that runs to the end of the line.
export function tokenize(line) {
  const tokens = [];
  let comment = '';
  let error = null;
  let i = 0;
  const n = line.length;
  while (i < n) {
    const c = line[i];
    if (c === ' ' || c === '\t') { i++; continue; }
    if (c === '#') { comment = line.slice(i); break; }
    const at = i;
    if (c === '"') {
      const q = readQuoted(line, i);
      if (!q.ok) error = 'Unclosed quote.';
      tokens.push({ value: q.value, quoted: true, at });
      i = q.end;
      continue;
    }
    let j = i;
    let word = '';
    while (j < n && line[j] !== ' ' && line[j] !== '\t' && line[j] !== '=' && line[j] !== '"') word += line[j++];
    if (line[j] === '=') {
      j++;
      let value = '';
      let quoted = false;
      if (line[j] === '"') {
        const q = readQuoted(line, j);
        if (!q.ok) error = 'Unclosed quote.';
        value = q.value; quoted = true; j = q.end;
      } else {
        while (j < n && line[j] !== ' ' && line[j] !== '\t') value += line[j++];
      }
      tokens.push({ key: word.toLowerCase(), value, quoted, at });
    } else {
      if (j === i) j++;   // a stray quote inside a word: skip it
      tokens.push({ value: word, quoted: false, at });
    }
    i = j;
  }
  return { tokens, comment, error };
}

function parseRefs(value) {
  return String(value || '').split(',').map(s => s.trim()).filter(Boolean).map(s => {
    const m = /^(.*?)([+-]\d+)d?$/.exec(s);
    return m && m[1] ? { id: m[1], lag: parseInt(m[2], 10) } : { id: s, lag: 0 };
  });
}
function parsePlan(value) {
  const m = /^(\d{4}-\d{2}-\d{2})(?:\.\.(\d{4}-\d{2}-\d{2}))?$/.exec(String(value || '').trim());
  if (!m) return null;
  const s = toDay(m[1]);
  const e = m[2] ? toDay(m[2]) : s;
  if (s == null || e == null || e < s) return null;
  return { s, e: m[2] ? e + 1 : e, range: !!m[2] };   // e is exclusive for ranges, equal to s for a single date
}

// --- parse -----------------------------------------------------------------------------------
export function parse(text) {
  const lines = String(text ?? '').split(/\r?\n/);
  const doc = {
    project: { name: '', line: -1 }, today: null, todayLine: -1,
    lanes: [], nodes: [], blocks: [], events: [], all: [], byId: new Map(), lines, diags: [],
  };
  const diag = (line, level, message, id) => doc.diags.push({ line, level, message, id });
  let currentLane = null;

  lines.forEach((raw, li) => {
    const { tokens, comment, error } = tokenize(raw);
    if (error) diag(li, 'error', error);
    if (!tokens.length) return;
    const head = tokens[0];
    const keyword = head.key == null && !head.quoted ? head.value : '';
    const kind = KEYWORDS[keyword.toLowerCase()];
    if (!kind) { diag(li, 'warning', `Unknown line "${raw.trim().slice(0, 40)}": it starts with neither ${Object.keys(KNOWN_KEYS).join(', ')}, project nor today. Kept as is.`); return; }
    const pos = [];
    const kv = {};
    for (const t of tokens.slice(1)) {
      if (t.key == null) pos.push(t);
      else {
        if (t.key in kv) diag(li, 'warning', `"${t.key}" is given twice; the last one counts.`);
        kv[t.key] = t.value;
      }
    }
    if (kind === 'project') {
      doc.project = { name: pos.map(p => p.value).join(' '), line: li, kv };
      return;
    }
    if (kind === 'today') {
      const d = toDay(pos[0]?.value);
      if (d == null) diag(li, 'error', `"today" needs a date like 2026-12-24.`);
      else { doc.today = d; doc.todayLine = li; }
      return;
    }
    const idTok = pos[0];
    if (!idTok || idTok.quoted) { diag(li, 'error', `A ${kind} needs an id right after "${keyword}", e.g. ${kind} api "API spec".`); return; }
    const id = idTok.value;
    if (/[,#=+"]/.test(id)) diag(li, 'error', `Id "${id}" may not contain , # = + or quotes.`);
    const titleTok = pos[1];
    const ent = { kind, keyword, id, title: titleTok ? titleTok.value : '', line: li, kv, comment, extra: pos.slice(2).map(p => p.value) };
    for (const k of Object.keys(kv)) if (!KNOWN_KEYS[kind].includes(k)) diag(li, 'info', `"${k}" is not a ${kind} field; it is kept but not used.`, id);
    if (doc.byId.has(id)) { diag(li, 'error', `Id "${id}" is already used on line ${doc.byId.get(id).line + 1}.`, id); return; }
    doc.byId.set(id, ent);
    doc.all.push(ent);

    const date = (key, required) => {
      if (kv[key] == null || kv[key] === '') { if (required) diag(li, 'error', `${kind} "${id}" needs ${key}=YYYY-MM-DD.`, id); return null; }
      const d = toDay(kv[key]);
      if (d == null) diag(li, 'error', `${key}=${kv[key]} is not a date (use YYYY-MM-DD).`, id);
      return d;
    };
    const status = (allowed, fallback) => {
      let s = (kv.status || '').toLowerCase();
      for (const x of ent.extra) if (STATUSES.includes(x.toLowerCase())) s ||= x.toLowerCase();
      if (!s) return fallback;
      if (!allowed.includes(s)) { diag(li, 'warning', `status=${s} is not one of ${allowed.join(', ')}.`, id); return fallback; }
      return s;
    };
    const pri = () => {
      if (!kv.pri) return null;
      const p = kv.pri.toUpperCase();
      if (!PRIORITIES.includes(p)) { diag(li, 'warning', `pri=${kv.pri} is not one of P0–P3.`, id); return null; }
      return p;
    };

    if (kind === 'lane') {
      Object.assign(ent, { color: kv.color || '', state: (kv.state || 'active').toLowerCase(), note: kv.note || '', index: doc.lanes.length });
      if (!LANE_STATES.includes(ent.state)) { diag(li, 'warning', `state=${kv.state} is not one of ${LANE_STATES.join(', ')}.`, id); ent.state = 'active'; }
      doc.lanes.push(ent);
      currentLane = id;
    } else if (kind === 'step' || kind === 'milestone') {
      Object.assign(ent, {
        lane: kv.lane || currentLane, laneImplicit: !kv.lane, after: parseRefs(kv.after), pri: pri(), owner: kv.owner || '', note: kv.note || '',
        plan: null,
      });
      if (kv.plan) { ent.plan = parsePlan(kv.plan); if (!ent.plan) diag(li, 'warning', `plan=${kv.plan} is not a date or a range like 2026-12-01..2026-12-05.`, id); }
      if (kind === 'step') {
        ent.status = status(STATUSES, 'todo');
        ent.start = date('start');
        ent.end = date('end');
        ent.days = null;
        if (kv.days != null && kv.days !== '') {
          const n = Number(kv.days);
          if (!Number.isInteger(n) || n < 1) diag(li, 'error', `days=${kv.days} must be a whole number of at least 1.`, id);
          else ent.days = n;
        }
        ent.progress = null;
        if (kv.progress != null && kv.progress !== '') {
          const p = Number(String(kv.progress).replace('%', ''));
          if (!Number.isFinite(p) || p < 0 || p > 100) diag(li, 'warning', `progress=${kv.progress} should be 0–100.`, id);
          else ent.progress = p;
        }
      } else {
        ent.status = status(['todo', 'done', 'dropped'], 'todo');
        ent.start = date('date');
        if (ent.start == null && !ent.after.length && kv.date == null) diag(li, 'warning', `Milestone "${id}" has neither date= nor after=.`, id);
      }
      doc.nodes.push(ent);
    } else if (kind === 'block') {
      Object.assign(ent, { on: kv.on || '', since: date('since'), until: date('until'), owner: kv.owner || '', note: kv.note || '' });
      if (!ent.on) diag(li, 'error', `Blocker "${id}" needs on=<step id>.`, id);
      ent.open = ent.until == null;
      doc.blocks.push(ent);
    } else if (kind === 'event') {
      Object.assign(ent, { date: date('date', true), type: (kv.kind || 'note').toLowerCase(), hits: parseRefs(kv.hits).map(r => r.id), note: kv.note || '' });
      if (!EVENT_KINDS.includes(ent.type)) { diag(li, 'warning', `kind=${kv.kind} is not one of ${EVENT_KINDS.join(', ')}.`, id); ent.type = 'note'; }
      doc.events.push(ent);
    }
  });

  // Lanes: steps with no lane go to an automatic "Main" lane; unknown lanes are reported.
  const used = new Set(doc.lanes.map(l => l.id));
  for (const n of doc.nodes) {
    if (n.lane && !used.has(n.lane)) {
      diag(n.line, 'error', `lane=${n.lane} is not declared; add a line: lane ${n.lane} "…"`, n.id);
      n.lane = null;
    }
    if (!n.lane) {
      if (!doc.lanes.some(l => l.id === 'main')) {
        doc.lanes.unshift({ kind: 'lane', keyword: 'lane', id: 'main', title: 'Main', line: -1, kv: {}, color: '', state: 'active', note: '', virtual: true, extra: [], comment: '' });
      }
      n.lane = 'main';
    }
  }
  doc.lanes.forEach((l, i) => { l.index = i; l.colorHex = COLORS[l.color] || (/^#[0-9a-f]{3,8}$/i.test(l.color) ? l.color : COLORS[COLOR_ORDER[i % COLOR_ORDER.length]]); });
  return doc;
}

// --- schedule --------------------------------------------------------------------------------
// Fills in n.s (first day) and n.e (day after the last) for every step and milestone, works out
// each item's effective state, and lists what needs attention. Days are calendar days.
export function schedule(doc, { today } = {}) {
  const T = doc.today ?? today ?? localToday();
  doc.T = T;
  const diag = (line, level, message, id) => doc.diags.push({ line, level, message, id });
  const node = id => { const e = doc.byId.get(id); return e && (e.kind === 'step' || e.kind === 'milestone') ? e : null; };
  const explicit = doc.nodes.map(n => n.start ?? n.end).filter(d => d != null);
  const anchor = explicit.length ? Math.min(...explicit) : T;
  const visiting = new Set();
  doc.conflicts = [];

  function resolve(n) {
    if (n.s != null) return true;
    if (visiting.has(n.id)) return false;
    visiting.add(n.id);
    let depEnd = null;
    n.deps = [];
    for (const ref of n.after) {
      const d = node(ref.id);
      if (!d) { diag(n.line, 'error', `after=${ref.id}: no step or milestone has that id.`, n.id); continue; }
      if (!resolve(d)) { diag(n.line, 'error', `after=${ref.id} makes a loop; that link is ignored.`, n.id); continue; }
      const at = d.e + ref.lag;
      n.deps.push({ id: d.id, lag: ref.lag, at });
      depEnd = depEnd == null ? at : Math.max(depEnd, at);
    }
    let s = n.start;
    n.derived = s == null && depEnd != null;
    if (s == null && n.kind === 'step' && n.end != null && n.days != null) s = n.end - n.days + 1;
    if (s == null) {
      s = depEnd ?? anchor;
      if (depEnd == null && n.end == null) diag(n.line, 'info', `${n.id} has no start, date or after; it is placed at ${fromDay(s)}.`, n.id);
      if (depEnd == null && n.end != null) s = n.end - (n.days ?? 1) + 1;
    }
    let e;
    if (n.kind === 'milestone') e = s;
    else if (n.end != null) {
      e = n.end + 1;
      if (e <= s) { diag(n.line, 'error', `${n.id} ends before it starts.`, n.id); e = s + 1; }
    } else e = s + (n.days ?? 1);
    n.s = s;
    n.e = e;
    for (const dep of n.deps) if (dep.at > s) {
      dep.conflict = true;
      doc.conflicts.push({ id: n.id, dep: dep.id });
      diag(n.line, 'warning', `${n.id} starts ${fromDay(s)}, before ${dep.id} is finished (${fromDay(dep.at)}).`, n.id);
    }
    visiting.delete(n.id);
    return true;
  }
  for (const n of doc.nodes) if (!resolve(n)) { n.s = anchor; n.e = anchor + 1; n.deps ||= []; }

  const lane = id => doc.lanes.find(l => l.id === id);
  for (const b of doc.blocks) {
    const n = node(b.on);
    if (b.on && !n) diag(b.line, 'error', `on=${b.on}: no step or milestone has that id.`, b.id);
    b.target = n;
  }
  for (const ev of doc.events) {
    ev.targets = [];
    for (const h of ev.hits) {
      const t = doc.byId.get(h) || lane(h);
      if (!t || t.kind === 'event' || t.kind === 'block') diag(ev.line, 'warning', `hits=${h}: no step, milestone or lane has that id.`, ev.id);
      else ev.targets.push(t);
    }
  }
  for (const n of doc.nodes) {
    const l = doc.lanes.find(x => x.id === n.lane);
    n.laneObj = l;
    n.blocks = doc.blocks.filter(b => b.on === n.id);
    n.openBlocks = n.blocks.filter(b => b.open);
    n.events = doc.events.filter(ev => ev.hits.includes(n.id));
    const closed = n.status === 'done' || n.status === 'dropped';
    n.state = l?.state === 'dropped' && !closed ? 'dropped' : (!closed && n.openBlocks.length ? 'blocked' : n.status);
    n.active = n.state !== 'dropped';
    n.overdue = n.active && n.state !== 'done' && (n.kind === 'milestone' ? n.s < T : n.e <= T);
    n.lateStart = n.active && n.state === 'todo' && n.kind === 'step' && n.s < T && !n.overdue;
    n.slip = n.plan ? (n.kind === 'milestone' ? n.s - n.plan.s : n.e - (n.plan.range ? n.plan.e : n.plan.s + 1)) : 0;
    n.dependents = [];
  }
  for (const n of doc.nodes) for (const d of n.deps) node(d.id)?.dependents.push(n.id);

  const active = doc.nodes.filter(n => n.active);
  const last = n => (n.kind === 'milestone' ? n.s : n.e - 1);
  const ends = active.map(last);
  const planEnds = active.map(n => n.plan ? (n.plan.range ? n.plan.e - 1 : n.plan.s) : last(n));
  doc.summary = {
    today: T,
    start: doc.nodes.length ? Math.min(...doc.nodes.map(n => n.s)) : T,
    finish: ends.length ? Math.max(...ends) : null,
    planFinish: planEnds.length ? Math.max(...planEnds) : null,
    counts: Object.fromEntries(STATUSES.map(s => [s, doc.nodes.filter(n => n.kind === 'step' && n.state === s).length])),
    steps: doc.nodes.filter(n => n.kind === 'step').length,
    openBlocks: doc.blocks.filter(b => b.open && b.target?.active !== false),
    overdue: active.filter(n => n.overdue),
    slipped: active.filter(n => n.slip > 0),
    hasPlan: doc.nodes.some(n => n.plan),
  };
  doc.diags.sort((a, b) => a.line - b.line);
  return doc;
}

export function load(text, options) { return schedule(parse(text), options); }

// --- writing lines ---------------------------------------------------------------------------
export function quote(text) { return '"' + String(text).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"'; }
function value(v) {
  const s = String(v);
  return s === '' || /[\s"]/.test(s) || s.startsWith('#') ? quote(s) : s;
}
export function formatLine(ent) {
  const parts = [ent.keyword || ent.kind, ent.id];
  if (ent.title !== '' && ent.title != null) parts.push(quote(ent.title));
  else if (ent.extra?.length) parts.push(quote(ent.id));
  for (const x of ent.extra || []) parts.push(value(x));
  for (const [k, v] of Object.entries(ent.kv)) if (v != null && v !== '') parts.push(k + '=' + value(v));
  return parts.join(' ') + (ent.comment ? '  ' + ent.comment : '');
}
function orderedKv(existing, patch) {
  const kv = { ...existing };
  for (const [k, v] of Object.entries(patch)) {
    if (v == null || v === '') delete kv[k];
    else kv[k] = String(v);
  }
  const keep = Object.keys(existing).filter(k => k in kv);
  const added = Object.keys(kv).filter(k => !(k in existing)).sort((a, b) => rank(a) - rank(b));
  const out = {};
  for (const k of [...keep, ...added]) out[k] = kv[k];
  return out;
}
const rank = k => { const i = KEY_ORDER.indexOf(k); return i < 0 ? 99 : i; };

function splice(text, index, remove, ...insert) {
  const lines = String(text).split(/\r?\n/);
  lines.splice(index, remove, ...insert);
  return lines.join('\n');
}
function entityOf(text, id) {
  const doc = parse(text);
  const ent = doc.byId.get(id) || doc.lanes.find(l => l.id === id);
  if (!ent) throw new Error(`No item with id "${id}".`);
  return { doc, ent };
}

// patch: { title?, kv: { key: value | null } }  (null or '' removes the key)
export function updateEntity(text, id, patch) {
  const { ent } = entityOf(text, id);
  const next = { ...ent, extra: patch.kv && 'status' in patch.kv ? ent.extra.filter(x => !STATUSES.includes(x.toLowerCase())) : ent.extra };
  if (patch.title != null) next.title = patch.title;
  next.kv = orderedKv(ent.kv, patch.kv || {});
  if (ent.line < 0) {   // the automatic Main lane: write it down first
    return insertLine(text, formatLine({ ...next, keyword: 'lane' }), { top: true });
  }
  return splice(text, ent.line, 1, formatLine(next));
}

export function renameProject(text, name) {
  const doc = parse(text);
  const line = 'project ' + quote(name);
  if (doc.project.line >= 0) return splice(text, doc.project.line, 1, line + (tokenize(doc.lines[doc.project.line]).comment ? '  ' + tokenize(doc.lines[doc.project.line]).comment : ''));
  return line + '\n' + text;
}

export function setToday(text, day) {
  const doc = parse(text);
  if (day == null) return doc.todayLine >= 0 ? splice(text, doc.todayLine, 1) : text;
  const line = 'today ' + fromDay(day);
  if (doc.todayLine >= 0) return splice(text, doc.todayLine, 1, line);
  return insertLine(text, line, { top: true });
}

function insertLine(text, line, { after = null, top = false } = {}) {
  const doc = parse(text);
  if (top) {
    // after the project/today header and any leading comments
    let i = 0;
    while (i < doc.lines.length && (doc.lines[i].trim() === '' || doc.lines[i].trim().startsWith('#') || i === doc.project.line || i === doc.todayLine)) i++;
    while (i > 0 && doc.lines[i - 1].trim() === '') i--;
    return splice(text, i, 0, line);
  }
  if (after != null) {
    const ent = doc.byId.get(after);
    if (ent && ent.line >= 0) return splice(text, ent.line + 1, 0, line);
  }
  const lines = String(text).split(/\r?\n/);
  while (lines.length && lines[lines.length - 1].trim() === '') lines.pop();
  lines.push(line);
  return lines.join('\n') + '\n';
}

export function newId(text, kind, title = '') {
  const doc = typeof text === 'string' ? parse(text) : text;
  const ascii = String(title).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').split('-').slice(0, 3).join('-').slice(0, 24);
  const named = !!ascii && !/^(new|untitled)(-|$)/.test(ascii);
  const base = named ? ascii : ({ step: 's', milestone: 'm', block: 'b', event: 'e', lane: 'lane' }[kind] || 'x');
  const taken = id => doc.byId.has(id) || doc.lanes.some(l => l.id === id);
  if (named && !taken(base)) return base;
  for (let i = 1; ; i++) { const id = (named ? base + '-' : base) + i; if (!taken(id)) return id; }
}

// Insert a new item. where: { after: id } puts the line after that item's line, else after the
// last line of its lane, else at the end. Lanes always go at the end, so they never capture
// lane-less steps written below them.
export function insertEntity(text, kind, { id, title = '', kv = {}, after = null } = {}) {
  const doc = parse(text);
  id ||= newId(doc, kind, title);
  const ent = { kind, keyword: kind, id, title, kv: orderedKv({}, kv), extra: [], comment: '' };
  let anchor = after;
  if (anchor == null && kind !== 'lane' && kind !== 'event') {
    const laneId = kv.lane || doc.byId.get(kv.on)?.lane;
    const inLane = doc.all.filter(e => e.line >= 0 && ((e.kind === 'lane' && e.id === laneId) || e.lane === laneId || (e.kind === 'block' && doc.byId.get(e.on)?.lane === laneId)));
    if (inLane.length) anchor = inLane.reduce((a, b) => (b.line > a.line ? b : a)).id;
  }
  if (kind === 'lane') anchor = null;
  if (doc.lanes.some(l => l.id === kv.lane && l.virtual)) text = insertLine(text, 'lane main "Main"', { top: true });
  return { text: insertLine(text, formatLine(ent), { after: anchor }), id };
}

// Remove an item. Steps that waited for it now wait for what it waited for, so chains hold.
// Blockers on it go with it; a lane takes its steps, milestones and their blockers along.
export function removeEntity(text, id) {
  let doc = parse(text);
  const ent = doc.byId.get(id);
  if (!ent) return text;
  const gone = new Set([id]);
  if (ent.kind === 'lane') for (const n of doc.nodes) if (n.lane === id) gone.add(n.id);
  for (const b of doc.blocks) if (gone.has(b.on)) gone.add(b.id);
  const inherit = new Map();
  for (const g of gone) { const e = doc.byId.get(g); if (e?.after) inherit.set(g, e.after); }
  const lines = doc.lines.slice();
  const drop = new Set([...gone].map(g => doc.byId.get(g)?.line).filter(l => l >= 0));
  for (const e of doc.all) {
    if (gone.has(e.id) || e.line < 0) continue;
    const patch = {};
    if (e.kv.after) {
      const refs = [];
      const seen = new Set();
      const add = r => { const key = r.id; if (!seen.has(key) && !gone.has(r.id)) { seen.add(key); refs.push(r); } };
      for (const r of parseRefs(e.kv.after)) {
        if (gone.has(r.id)) for (const up of resolveInherited(r.id, inherit, gone)) add({ id: up.id, lag: up.lag + r.lag });
        else add(r);
      }
      const v = refs.map(r => r.id + (r.lag ? (r.lag > 0 ? '+' : '') + r.lag : '')).join(',');
      if (v !== e.kv.after) patch.after = v || null;
    }
    if (e.kv.hits) {
      const v = parseRefs(e.kv.hits).map(r => r.id).filter(h => !gone.has(h)).join(',');
      if (v !== e.kv.hits) patch.hits = v || null;
    }
    if (Object.keys(patch).length) lines[e.line] = formatLine({ ...e, kv: orderedKv(e.kv, patch) });
  }
  return lines.filter((_, i) => !drop.has(i)).join('\n');
}
function resolveInherited(id, inherit, gone, depth = 0) {
  if (depth > 50) return [];
  const out = [];
  for (const r of inherit.get(id) || []) {
    if (gone.has(r.id)) out.push(...resolveInherited(r.id, inherit, gone, depth + 1).map(x => ({ id: x.id, lag: x.lag + r.lag })));
    else out.push(r);
  }
  return out;
}

function planValue(n) {
  if (n.kind === 'milestone') return fromDay(n.s);
  return fromDay(n.s) + '..' + fromDay(n.e - 1);
}
// Move an item by `days` (dragging, or "Delay"). The first move records the old dates as plan=,
// so the slip stays visible. Steps that follow it via after= move by themselves. An item that is
// itself placed by after= keeps following: the move becomes waiting time (after=a+2).
export function shiftNode(text, id, days, { today } = {}) {
  const doc = load(text, { today });
  const n = doc.byId.get(id);
  if (!n || n.s == null || !days) return text;
  const kv = {};
  if (!n.plan) kv.plan = planValue(n);
  if (n.derived && n.deps.length) {
    const lag = new Map(n.deps.map(d => [d.id, d.lag]));
    kv.after = n.after.map(r => { const l = (lag.has(r.id) ? lag.get(r.id) : r.lag) + days; return r.id + (l ? (l > 0 ? '+' : '') + l : ''); }).join(',');
  } else if (n.kind === 'milestone') kv.date = fromDay(n.s + days);
  else {
    kv.start = fromDay(n.s + days);
    if (n.end != null) kv.end = fromDay(n.e - 1 + days);
    else if (n.days == null && n.e - n.s !== 1) kv.days = n.e - n.s;
  }
  return updateEntity(text, id, { kv });
}
// Change a step's length to `length` days (dragging its right edge, or "Extend").
export function resizeStep(text, id, length, { today } = {}) {
  const doc = load(text, { today });
  const n = doc.byId.get(id);
  if (!n || n.kind !== 'step') return text;
  length = Math.max(1, Math.round(length));
  if (length === n.e - n.s) return text;
  const kv = { days: length, end: null };
  if (!n.plan) kv.plan = planValue(n);
  if (n.start == null && !n.derived) kv.start = fromDay(n.s);
  return updateEntity(text, id, { kv });
}
// Record every item's current dates as its plan (the baseline that slips are measured from).
export function setBaseline(text, { today } = {}) {
  const doc = load(text, { today });
  const lines = doc.lines.slice();
  for (const n of doc.nodes) if (n.line >= 0) lines[n.line] = formatLine({ ...n, kv: orderedKv(n.kv, { plan: planValue(n) }) });
  return lines.join('\n');
}
export function clearBaseline(text) {
  const doc = parse(text);
  const lines = doc.lines.slice();
  for (const n of doc.nodes) if (n.line >= 0 && n.kv.plan) lines[n.line] = formatLine({ ...n, kv: orderedKv(n.kv, { plan: null }) });
  return lines.join('\n');
}

// --- export ----------------------------------------------------------------------------------
// The resolved plan as plain data, for agents and scripts (cli.mjs json prints this).
export function toJSON(doc) {
  const d = x => (x == null ? null : fromDay(x));
  const S = doc.summary;
  return {
    format: 'project-track/1',
    project: doc.project.name,
    today: d(doc.T),
    finish: d(S.finish),
    planFinish: S.hasPlan && S.planFinish != null ? d(S.planFinish) : null,
    counts: S.counts,
    lanes: doc.lanes.map(l => ({ id: l.id, title: l.title, state: l.state, color: l.colorHex, items: doc.nodes.filter(n => n.lane === l.id).map(n => n.id) })),
    items: doc.nodes.map(n => ({
      id: n.id, kind: n.kind, title: n.title, lane: n.lane, status: n.status, state: n.state,
      start: d(n.s), end: n.kind === 'milestone' ? d(n.s) : d(n.e - 1), days: n.kind === 'milestone' ? 0 : n.e - n.s,
      after: n.deps.map(x => x.id + (x.lag ? (x.lag > 0 ? '+' : '') + x.lag : '')), dependents: n.dependents,
      pri: n.pri, owner: n.owner || null, progress: n.progress ?? null, note: n.note || null,
      plan: n.plan ? { start: d(n.plan.s), end: d(n.plan.range ? n.plan.e - 1 : n.plan.s) } : null, slipDays: n.slip,
      overdue: n.overdue, openBlockers: n.openBlocks.map(b => b.id), line: n.line + 1,
    })),
    blockers: doc.blocks.map(b => ({ id: b.id, title: b.title, on: b.on, since: d(b.since), until: d(b.until), open: b.open, owner: b.owner || null, note: b.note || null, line: b.line + 1 })),
    events: doc.events.map(e => ({ id: e.id, title: e.title, date: d(e.date), kind: e.type, hits: e.hits, note: e.note || null, line: e.line + 1 })),
    diagnostics: doc.diags.map(x => ({ line: x.line + 1, level: x.level, message: x.message, id: x.id || null })),
  };
}

// --- diff ------------------------------------------------------------------------------------
// Line diff (LCS) for previewing an agent's edit: [{ type: 'same'|'add'|'del', text }]
export function diffLines(a, b) {
  const A = String(a).split(/\r?\n/);
  const B = String(b).split(/\r?\n/);
  let lo = 0;
  while (lo < A.length && lo < B.length && A[lo] === B[lo]) lo++;
  let ha = A.length, hb = B.length;
  while (ha > lo && hb > lo && A[ha - 1] === B[hb - 1]) { ha--; hb--; }
  const a2 = A.slice(lo, ha), b2 = B.slice(lo, hb);
  const m = a2.length, n = b2.length;
  const L = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));
  for (let i = m - 1; i >= 0; i--) for (let j = n - 1; j >= 0; j--) L[i][j] = a2[i] === b2[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out = A.slice(0, lo).map(text => ({ type: 'same', text }));
  let i = 0, j = 0;
  while (i < m || j < n) {
    if (i < m && j < n && a2[i] === b2[j]) { out.push({ type: 'same', text: a2[i] }); i++; j++; }
    else if (j < n && (i === m || L[i][j + 1] >= L[i + 1][j])) out.push({ type: 'add', text: b2[j++] });
    else out.push({ type: 'del', text: a2[i++] });
  }
  for (const text of A.slice(ha)) out.push({ type: 'same', text });
  return out;
}

// Pulls the plan out of a model reply: the last ```track (or untagged) fenced block.
export function extractTrack(reply) {
  const blocks = [...String(reply).matchAll(/```([\w-]*)[^\n]*\n([\s\S]*?)```/g)];
  const pick = blocks.filter(b => /^(track|plan|text|)$/i.test(b[1])).pop() || blocks.pop();
  return pick ? pick[2].replace(/\s+$/, '') + '\n' : null;
}
