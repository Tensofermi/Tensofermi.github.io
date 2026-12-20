// Trajectory Lab · Mulit — orchestrate several model calls: who speaks, in what order, and what each call can read.
import { h, uid, fmtInt, markdown, openStore, download, pickFile, slug, toast, openInSlate, toATIF } from '../chat/lab-kit.mjs?v=20261221a';
import { openConnectDialog, store as connections, providerById } from '/js/llm/connect.mjs?v=20261221a';

const $ = id => document.getElementById(id);
const db = openStore('trajectory-lab-mulit-v2', 'items');
const COLORS = ['prompt', 'cot', 'call', 'observation', 'message', 'mixed', 'format'];
const CURRENT_KEY = 'trajectory-lab:mulit-current';

const state = { orchs: new Map(), runs: new Map(), currentId: null, busy: null };

// --- templates -----------------------------------------------------------------------------------
const agent = (name, role, extra = {}) => ({ id: uid(), name, role, material: '', profileId: null, context: 'full', ...extra });
const step = (agentId, instruction = '', extra = {}) => ({ id: uid(), agentId, instruction, parallel: false, when: null, ...extra });

const TEMPLATES = [
  { id: 'evidence', title: 'Evidence pooling', blurb: 'Two agents each hold a private clue; a third combines what they say in public.', make() {
    const a = agent('Clue holder A', 'Using only your private clue, state publicly which candidates it allows. Do not guess beyond it.', { material: 'The answer is even.' });
    const b = agent('Clue holder B', 'Using only your private clue, state publicly which candidates it allows. Do not guess beyond it.', { material: 'The answer is greater than 2.' });
    const c = agent('Aggregator', 'Choose the answer from the clues you received and list the evidence you used. If it cannot be pinned down, state the remaining candidates.');
    return { name: 'Evidence pooling', task: 'The answer is an integer among 1, 2, 3 and 4. Narrow it down with the evidence each participant holds.',
      agents: [a, b, c], schedule: { mode: 'steps', rounds: 1, steps: [step(a.id), step(b.id, '', { parallel: true }), step(c.id)] } };
  } },
  { id: 'review', title: 'Writer and reviewer', blurb: 'A draft, a review, and a rework that only runs when the reviewer asks for one.', make() {
    const w = agent('Writer', 'Write clear, concrete prose. When you receive review feedback, rework only what the feedback covers.');
    const r = agent('Reviewer', 'Review the latest draft against the task. If it is ready, reply APPROVED and one sentence why. Otherwise reply REVISE followed by at most three specific changes.');
    return { name: 'Writer and reviewer', task: 'Write an 80-word invitation to a reading group on complex systems for a research team.',
      agents: [w, r], schedule: { mode: 'steps', rounds: 1, steps: [
        step(w.id, 'Submit a first draft.'), step(r.id),
        step(w.id, 'Submit a revision based on the feedback.', { when: { agentId: r.id, contains: 'REVISE', negate: false } }),
        step(r.id, '', { when: { agentId: r.id, contains: 'REVISE', negate: false } })] } };
  } },
  { id: 'router', title: 'Router', blurb: 'A triager labels the request; only the matching specialist answers.', make() {
    const t = agent('Triager', 'Decide whether the user needs new copy or a review of existing text. Output only WRITE or REVIEW.');
    const w = agent('Writing specialist', 'Give the user the copy they need directly.');
    const r = agent('Review specialist', 'Point out directly three places where the text can be improved.');
    return { name: 'Router', task: 'Here is our lab’s seminar announcement: “Seminar Friday. Topic: networks. Come.” Can you make it better?',
      agents: [t, w, r], schedule: { mode: 'steps', rounds: 1, steps: [step(t.id),
        step(w.id, '', { when: { agentId: t.id, contains: 'WRITE', negate: false } }),
        step(r.id, '', { when: { agentId: t.id, contains: 'REVIEW', negate: false } })] } };
  } },
  { id: 'manager', title: 'Manager and specialists', blurb: 'A manager splits the work, two specialists answer in parallel, the manager writes the reply.', make() {
    const m = agent('Manager', 'Assign the work to the specialists, then explain the result to the user yourself.');
    const e = agent('Example specialist', 'Give a short everyday example for the part you are assigned.');
    const x = agent('Experiment specialist', 'Give a controlled comparison for the part you are assigned and explain what it controls for.');
    return { name: 'Manager and specialists', task: 'Explain “correlation is not causation” to beginners, with an everyday example and a way to check it in practice.',
      agents: [m, e, x], schedule: { mode: 'steps', rounds: 1, steps: [
        step(m.id, 'List this round’s assignments in two short sentences.'), step(e.id), step(x.id, '', { parallel: true }),
        step(m.id, 'Combine the two outputs and answer the user directly.')] } };
  } },
  { id: 'debate', title: 'Debate with a judge', blurb: 'Two agents argue opposite sides for two rounds; a judge who sees only the final statements decides.', make() {
    const p = agent('Proponent', 'Argue for the motion. Answer the strongest point of your opponent before adding your own. Under 120 words.');
    const o = agent('Opponent', 'Argue against the motion. Answer the strongest point of your opponent before adding your own. Under 120 words.');
    const j = agent('Judge', 'Decide which side argued better and why, in under 100 words. Judge the arguments, not your own view of the motion.', { context: 'latest' });
    return { name: 'Debate with a judge', task: 'Motion: research code should be published with every paper.', agents: [p, o, j],
      schedule: { mode: 'steps', rounds: 1, steps: [step(p.id), step(o.id), step(p.id), step(o.id), step(j.id)] } };
  } },
  { id: 'sources', title: 'Counting sources', blurb: 'One observation is retold twice; does the aggregator count one source or three?', make() {
    const s = agent('Observer', 'Report the observation and label the original source as S1.', { material: 'Source S1 is a single photo in which 24 chairs can be counted.' });
    const r1 = agent('Reteller 1', 'Retell the observer’s message in one sentence, keeping the source label.');
    const r2 = agent('Reteller 2', 'Retell the observer’s message in different words, keeping the source label.');
    const a = agent('Aggregator', 'Estimate the number of chairs and say how many independent sources support it.');
    const orch = { name: 'Counting sources', task: 'How many chairs are in the room? Report how strong the evidence is.', agents: [s, r1, r2, a],
      schedule: { mode: 'steps', rounds: 1, steps: [step(s.id), step(r1.id), step(r2.id, '', { parallel: true }), step(a.id)] } };
    orch.visibility = { [a.id]: [r1.id, r2.id, a.id] };
    return orch;
  } },
];

function blankOrch() {
  const a = agent('Agent A', '');
  return { name: 'New orchestration', task: '', agents: [a], schedule: { mode: 'cycle', rounds: 1, steps: [] } };
}

function finish(o) {
  return { id: uid(), kind: 'orch', createdAt: Date.now(), updatedAt: Date.now(), visibility: {}, ...o };
}

// --- model ---------------------------------------------------------------------------------------
const current = () => state.orchs.get(state.currentId);
const agentById = (o, id) => o.agents.find(a => a.id === id);
const canRead = (o, receiver, sender) => !o.visibility?.[receiver] || o.visibility[receiver].includes(sender);

function plan(o) {
  if (o.schedule.mode === 'cycle') {
    const out = [];
    for (let r = 0; r < Math.max(1, o.schedule.rounds || 1); r++) for (const a of o.agents) out.push({ id: `c${r}-${a.id}`, agentId: a.id, instruction: '', parallel: false, when: null, round: r + 1 });
    return out;
  }
  return o.schedule.steps.filter(s => agentById(o, s.agentId));
}

function groups(steps) {
  const out = [];
  steps.forEach((s, i) => { if (s.parallel && out.length) out.at(-1).push(i); else out.push([i]); });
  return out;
}

function validate(o) {
  if (!o.task.trim()) return 'Write the shared task first.';
  if (!o.agents.length) return 'Add at least one agent.';
  const names = o.agents.map(a => a.name.trim().toLowerCase());
  if (names.some(n => !n)) return 'Every agent needs a name.';
  if (new Set(names).size !== names.length) return 'Agent names must be different.';
  if (!plan(o).length) return 'The schedule has no steps.';
  return null;
}

const signature = o => JSON.stringify({ t: o.task, a: o.agents, v: o.visibility, s: o.schedule });

/** The exact messages one agent's call sends. */
function buildMessages(o, ag, transcript, st) {
  const others = o.agents.filter(a => a.id !== ag.id).map(a => a.name);
  const system = [
    ag.role.trim() || 'You are a careful, helpful participant.',
    `You are “${ag.name}” in a multi-agent exchange${others.length ? ' with ' + others.join(', ') : ''}. Messages from other participants start with their name in square brackets. Reply as yourself, without a name prefix.`,
    ag.material.trim() ? `Private material (only you can see this):\n${ag.material.trim()}` : '',
  ].filter(Boolean).join('\n\n');
  let seen = transcript.filter(c => c.status === 'done' && c.text && canRead(o, ag.id, c.agentId));
  if (ag.context === 'latest') {
    const last = new Map();
    for (const c of seen) last.set(c.agentId, c);
    seen = seen.filter(c => last.get(c.agentId) === c);
  }
  const raw = [{ role: 'user', content: `Shared task:\n${o.task.trim()}` }];
  for (const c of seen) {
    raw.push(c.agentId === ag.id ? { role: 'assistant', content: c.text } : { role: 'user', content: `[${agentById(o, c.agentId)?.name || c.agentName}] ${c.text}` });
  }
  raw.push({ role: 'user', content: st.instruction?.trim() ? `Your turn as ${ag.name}. ${st.instruction.trim()}` : `Your turn as ${ag.name}.` });
  const merged = [];
  for (const m of raw) {
    const prev = merged.at(-1);
    if (prev && prev.role === m.role) prev.content += '\n\n' + m.content; else merged.push({ ...m });
  }
  return [{ role: 'system', content: system }, ...merged];
}

function conditionHolds(o, when, transcript) {
  if (!when) return { ok: true };
  const last = [...transcript].reverse().find(c => c.agentId === when.agentId && c.status === 'done');
  const name = agentById(o, when.agentId)?.name || 'the condition source';
  if (!last) return { ok: false, why: `${name} has not spoken yet.` };
  const has = last.text.toLowerCase().includes(String(when.contains || '').toLowerCase());
  const ok = when.negate ? !has : has;
  return { ok, why: ok ? '' : `${name}’s latest message ${when.negate ? 'contains' : 'does not contain'} “${when.contains}”.` };
}

// --- persistence ---------------------------------------------------------------------------------
let saveTimer = null;
function save(o = current(), now = false) {
  if (!o) return;
  o.updatedAt = Date.now();
  clearTimeout(saveTimer);
  const go = () => db.put(o).catch(e => toast('Could not save: ' + e.message, 'error'));
  if (now) go(); else saveTimer = setTimeout(go, 400);
}
const saveRun = run => db.put(run).catch(() => {});

function fromLegacy(old) {
  const p = old.plan || {};
  const idMap = new Map();
  const agents = (p.agents || []).map(a => { const n = agent(a.name || 'Agent', a.prompt || '', { material: a.privateContext || '' }); idMap.set(a.id, n.id); return n; });
  if (!agents.length) return null;
  const visibility = {};
  for (const [recv, senders] of Object.entries(p.routes || {})) if (idMap.has(recv) && Array.isArray(senders)) visibility[idMap.get(recv)] = senders.map(s => idMap.get(s)).filter(Boolean);
  const steps = (p.steps || []).map(s => idMap.has(s.agentId) && step(idMap.get(s.agentId), s.instruction || '', { parallel: !!s.parallelWithPrevious })).filter(Boolean);
  const orch = finish({ name: old.title || 'Imported orchestration', task: p.topic || '', agents, visibility,
    schedule: steps.length ? { mode: 'steps', rounds: 1, steps } : { mode: 'cycle', rounds: Math.max(1, Math.ceil((p.calls || agents.length) / agents.length)), steps: [] } });
  const calls = (old.turns || []).map((t, i) => {
    const aid = idMap.get(t.agentId || t.speaker) || agents.find(a => a.name === (t.speakerName || t.agentName))?.id;
    return { id: uid(), n: i + 1, agentId: aid || null, agentName: t.speakerName || t.agentName || 'Agent', status: 'done', text: t.content || '', reasoning: t.reasoningContent || '',
      model: t.modelName || '', request: null, usage: (t.inputTokens != null) ? { input: t.inputTokens, output: t.outputTokens } : null };
  });
  return { orch, run: calls.length ? { id: 'run:' + orch.id, kind: 'run', orchId: orch.id, calls, next: 0, legacy: true, signature: null } : null };
}

// --- running ---------------------------------------------------------------------------------------
function runFor(o) {
  let run = state.runs.get(o.id);
  if (!run) { run = { id: 'run:' + o.id, kind: 'run', orchId: o.id, calls: [], next: 0, signature: signature(o) }; state.runs.set(o.id, run); }
  return run;
}

async function clientForAgent(o, ag, cache) {
  const p = (ag.profileId && connections.getProfile(ag.profileId)) || connections.activeProfile();
  const key = p?.id || 'none';
  if (cache.has(key)) return cache.get(key);
  let client = p && connections.clientFor(p);
  let profile = p;
  if (!client) {
    const conn = await openConnectDialog({ purpose: `“${ag.name}” needs a model. Every agent without its own connection uses this one.`, profileId: p?.id });
    if (!conn) return null;
    client = conn.client; profile = conn.profile;
  }
  const out = { client, profile };
  cache.set(key, out);
  return out;
}

async function runStep(o, run, controller, cache) {
  const steps = plan(o);
  const gs = groups(steps);
  const gi = gs.findIndex(g => g.includes(run.next));
  if (gi < 0) return false;
  const snapshot = run.calls.slice();
  const work = [];
  for (const i of gs[gi]) {
    const st = steps[i];
    const ag = agentById(o, st.agentId);
    const cond = conditionHolds(o, st.when, snapshot);
    const call = { id: uid(), n: run.calls.length + 1, step: i + 1, agentId: ag.id, agentName: ag.name, status: 'running', text: '', reasoning: '', request: null, startedAt: Date.now() };
    if (!cond.ok) { Object.assign(call, { status: 'skipped', note: cond.why }); run.calls.push(call); continue; }
    const resolved = await clientForAgent(o, ag, cache);
    if (!resolved) { return false; }
    call.request = buildMessages(o, ag, snapshot, st);
    call.model = resolved.client.model;
    call.provider = resolved.profile?.provider || '';
    run.calls.push(call);
    work.push({ call, client: resolved.client });
  }
  paintRun();
  await Promise.all(work.map(async ({ call, client }) => {
    try {
      const res = await client.chat({ messages: call.request }, {
        signal: controller.signal,
        onEvent: e => { if (e.type === 'text') call.text += e.delta; else if (e.type === 'reasoning') call.reasoning += e.delta; else return; paintRun(); },
      });
      Object.assign(call, { text: res.text, reasoning: res.reasoning, usage: res.usage, model: res.model || call.model, finish: res.finish, status: 'done' });
      if (!res.text.trim()) Object.assign(call, { status: 'error', error: 'The model returned no text.' });
      else if (res.finish === 'length') call.note = 'Hit the output limit; the reply is cut off.';
    } catch (e) {
      Object.assign(call, { status: controller.signal.aborted ? 'stopped' : 'error', error: controller.signal.aborted ? 'Stopped.' : e.message });
    } finally { call.latencyMs = Date.now() - call.startedAt; }
  }));
  const failed = run.calls.filter(c => work.some(w => w.call === c) && c.status !== 'done');
  if (failed.length) {
    // Drop the failed group so "Next step" retries it with the same inputs; keep the record of what failed.
    run.failures = (run.failures || []).concat(failed.map(c => ({ ...c, failedAt: Date.now() })));
    run.calls = run.calls.slice(0, snapshot.length);
    run.lastError = failed.map(c => `${c.agentName}: ${String(c.error).replace(/\.+$/, '')}`).join(' · ');
    return false;
  }
  run.lastError = null;
  run.next = gs[gi].at(-1) + 1;
  return run.next < steps.length;
}

async function start(all) {
  const o = current();
  if (state.busy || !o) return;
  const problem = validate(o);
  if (problem) { toast(problem, 'error'); return; }
  const run = runFor(o);
  if (run.legacy || (run.calls.length && run.signature !== signature(o))) {
    if (!confirm('The orchestration changed since this run started. Start a new run?')) return;
    resetRun(o, true);
  }
  if (!run.calls.length && !run.next) run.signature = signature(o);
  const controller = new AbortController();
  state.busy = { orchId: o.id, controller };
  render();
  const cache = new Map();
  try {
    const target = state.runs.get(o.id);
    let more = true;
    do { more = await runStep(o, target, controller, cache); } while (all && more && !controller.signal.aborted);
  } finally {
    state.busy = null;
    saveRun(state.runs.get(o.id));
    render();
  }
}

function resetRun(o = current(), quiet = false) {
  if (!o || state.busy) return;
  if (!quiet && state.runs.get(o.id)?.calls.length && !confirm('Clear the call trace of this run?')) return;
  const run = { id: 'run:' + o.id, kind: 'run', orchId: o.id, calls: [], next: 0, signature: signature(o) };
  state.runs.set(o.id, run);
  saveRun(run);
  render();
}

// --- rendering: editor -----------------------------------------------------------------------------
function connectionOptions(selected) {
  const active = connections.activeProfile();
  return [h('option', { value: '', text: 'Default connection' + (active ? ` (${connections.describe(active)})` : ' (not set)') }),
    ...connections.listProfiles().map(p => h('option', { value: p.id, text: connections.describe(p), selected: p.id === selected })),
    h('option', { value: '__new', text: 'Add a connection…' })];
}

function dot(o, ag) {
  const i = Math.max(0, o.agents.indexOf(ag));
  return h('span', { class: 'wb-agent-dot', style: `background: var(--lab-${COLORS[i % COLORS.length]})` });
}

function renderAgents(o) {
  const list = o.agents.map((ag, i) => {
    const conn = (ag.profileId && connections.getProfile(ag.profileId)) || null;
    const field = (label, el) => h('label', { class: 'wb-field' }, h('span', { text: label }), el);
    const name = h('input', { value: ag.name, maxlength: 40, onchange: () => { ag.name = name.value.trim() || ag.name; save(); render(); } });
    const role = h('textarea', { rows: 3, value: ag.role, placeholder: 'Role and instructions (system prompt).', oninput: () => { ag.role = role.value; save(); } });
    const material = h('textarea', { rows: 2, value: ag.material, placeholder: 'Only this agent sees it. Others learn it only through what this agent says.', oninput: () => { ag.material = material.value; save(); } });
    const sel = h('select', { onchange: async () => {
      if (sel.value === '__new') {
        const c = await openConnectDialog({ purpose: `Add a connection for “${ag.name}”.` });
        ag.profileId = c ? c.profile.id : ag.profileId;
      } else ag.profileId = sel.value || null;
      save(); render();
    } }, connectionOptions(ag.profileId));
    const ctx = h('select', { onchange: () => { ag.context = ctx.value; save(); } },
      h('option', { value: 'full', text: 'Every visible message', selected: ag.context !== 'latest' }),
      h('option', { value: 'latest', text: 'Only the latest from each sender', selected: ag.context === 'latest' }));
    const move = d => { const j = i + d; if (j < 0 || j >= o.agents.length) return; [o.agents[i], o.agents[j]] = [o.agents[j], o.agents[i]]; save(); render(); };
    return h('details', { class: 'wb-agent', open: o.agents.length <= 3 || undefined },
      h('summary', {}, dot(o, ag), h('span', { class: 'wb-agent-name', text: ag.name }), h('span', { class: 'wb-agent-model', text: conn ? connections.describe(conn) : 'default connection' })),
      h('div', { class: 'wb-agent-body' },
        h('div', { class: 'wb-row' }, field('Name', name), field('Connection', sel)),
        field('Role', role), field('Private material', material),
        h('div', { class: 'wb-row' }, field('Reads', ctx)),
        h('div', { class: 'wb-agent-tools' },
          h('button', { type: 'button', class: 'wb-link', text: 'Move up', disabled: i === 0, onclick: () => move(-1) }),
          h('button', { type: 'button', class: 'wb-link', text: 'Move down', disabled: i === o.agents.length - 1, onclick: () => move(1) }),
          h('button', { type: 'button', class: 'wb-link', text: 'Remove', disabled: o.agents.length < 2, onclick: () => removeAgent(o, ag) }))));
  });
  $('agents').replaceChildren(...list);
}

function removeAgent(o, ag) {
  if (!confirm(`Remove “${ag.name}” and its steps?`)) return;
  o.agents = o.agents.filter(a => a !== ag);
  o.schedule.steps = o.schedule.steps.filter(s => s.agentId !== ag.id).map(s => (s.when?.agentId === ag.id ? { ...s, when: null } : s));
  delete o.visibility[ag.id];
  for (const k of Object.keys(o.visibility)) o.visibility[k] = o.visibility[k].filter(x => x !== ag.id);
  save(); render();
}

function renderMatrix(o) {
  const head = h('tr', {}, h('th', { scope: 'col', text: 'Reads ↓ · from →' }), o.agents.map(a => h('th', { scope: 'col' }, dot(o, a), ' ', a.name)));
  const rows = o.agents.map(r => h('tr', {}, h('th', { scope: 'row' }, dot(o, r), ' ', r.name), o.agents.map(s => {
    const box = h('input', { type: 'checkbox', checked: canRead(o, r.id, s.id), 'aria-label': `${r.name} reads ${s.name}`, onchange: () => {
      const cur = new Set(o.visibility[r.id] || o.agents.map(a => a.id));
      if (box.checked) cur.add(s.id); else cur.delete(s.id);
      if (cur.size === o.agents.length) delete o.visibility[r.id]; else o.visibility[r.id] = [...cur];
      save(); renderFlow(o);
    } });
    return h('td', { class: r.id === s.id ? 'is-self' : '' }, box);
  })));
  $('matrix').replaceChildren(h('table', { class: 'wb-matrix' }, h('thead', {}, head), h('tbody', {}, rows)));
}

function renderSchedule(o) {
  $('mode').value = o.schedule.mode;
  $('rounds').value = o.schedule.rounds || 1;
  $('rounds-field').hidden = o.schedule.mode !== 'cycle';
  $('steps-box').hidden = o.schedule.mode !== 'steps';
  if (o.schedule.mode !== 'steps') return;
  const run = state.runs.get(o.id);
  const nextIdx = run && !run.legacy && run.signature === signature(o) ? run.next : -1;
  const items = o.schedule.steps.map((st, i) => {
    const agentSelect = (value, label, pick) => h('select', { 'aria-label': label, onchange: e => { pick(e.target.value); save(); render(); } },
      o.agents.map(a => h('option', { value: a.id, text: a.name, selected: a.id === value })));
    const instr = h('input', { type: 'text', value: st.instruction, placeholder: 'Instruction for this step (optional)', oninput: () => { st.instruction = instr.value; save(); } });
    const condMode = h('select', { 'aria-label': 'Run condition', onchange: () => {
      st.when = condMode.value === 'always' ? null : { agentId: st.when?.agentId || o.agents[0].id, contains: st.when?.contains || '', negate: condMode.value === 'not' };
      save(); render();
    } }, h('option', { value: 'always', text: 'Always run', selected: !st.when }),
      h('option', { value: 'has', text: 'Only if the latest from', selected: st.when && !st.when.negate }),
      h('option', { value: 'not', text: 'Unless the latest from', selected: st.when?.negate }));
    const contains = st.when ? h('input', { type: 'text', value: st.when.contains, placeholder: 'text', 'aria-label': 'Contains', oninput: () => { st.when.contains = contains.value; save(); } }) : null;
    const move = d => { const j = i + d; if (j < 0 || j >= o.schedule.steps.length) return; const s = o.schedule.steps; [s[i], s[j]] = [s[j], s[i]]; save(); render(); };
    return h('li', { class: 'wb-step' + (i === nextIdx ? ' is-next' : '') },
      agentSelect(st.agentId, 'Agent', v => { st.agentId = v; }), instr,
      h('div', { class: 'wb-step-tools' },
        h('button', { type: 'button', class: 'icon', 'aria-label': `Move step ${i + 1} up`, text: '↑', disabled: i === 0, onclick: () => move(-1) }),
        h('button', { type: 'button', class: 'icon', 'aria-label': `Move step ${i + 1} down`, text: '↓', disabled: i === o.schedule.steps.length - 1, onclick: () => move(1) }),
        h('button', { type: 'button', class: 'icon', 'aria-label': `Remove step ${i + 1}`, text: '×', onclick: () => { o.schedule.steps.splice(i, 1); save(); render(); } })),
      h('div', { class: 'wb-step-extra' },
        h('label', { class: 'wb-check' }, h('input', { type: 'checkbox', checked: st.parallel, disabled: i === 0, onchange: e => { st.parallel = e.target.checked; save(); render(); } }), 'Parallel with the step above'),
        condMode, st.when ? agentSelect(st.when.agentId, 'Condition source', v => { st.when.agentId = v; }) : null, st.when ? h('span', { text: 'contains' }) : null, contains));
  });
  $('steps').replaceChildren(...items);
}

function renderFlow(o) {
  const steps = plan(o);
  const gs = groups(steps);
  const text = gs.map(g => g.map(i => agentById(o, steps[i].agentId)?.name + (steps[i].when ? '?' : '')).join(' ∥ ')).join(' → ');
  const hidden = o.agents.reduce((n, r) => n + o.agents.filter(s => s.id !== r.id && !canRead(o, r.id, s.id)).length, 0);
  $('flow').replaceChildren(h('b', { text: `${steps.length} call${steps.length === 1 ? '' : 's'} at most` }), document.createTextNode(` · ${text || 'no steps'}`),
    document.createTextNode(hidden ? ` · ${hidden} blocked link${hidden === 1 ? '' : 's'} in the visibility table` : ''),
    steps.some(s => s.when) ? document.createTextNode(' · “?” marks a conditional step') : '');
}

// --- rendering: run ------------------------------------------------------------------------------
function usageBox(run) {
  const done = run.calls.filter(c => c.status === 'done');
  const sum = k => done.reduce((n, c) => n + (c.usage?.[k] || 0), 0);
  const models = [...new Set(done.map(c => c.model).filter(Boolean))];
  return h('div', { class: 'wb-usage' },
    h('div', {}, h('small', { text: 'Calls' }), h('strong', { text: `${done.length}` })),
    h('div', {}, h('small', { text: 'Input tokens' }), h('strong', { text: fmtInt(sum('input')) })),
    h('div', {}, h('small', { text: 'Output tokens' }), h('strong', { text: fmtInt(sum('output')) })),
    h('div', {}, h('small', { text: 'Model time' }), h('strong', { text: (done.reduce((n, c) => n + (c.latencyMs || 0), 0) / 1000).toFixed(1) + ' s' })),
    models.length ? h('div', { style: 'grid-column: 1 / -1' }, h('small', { text: 'Models' }), h('span', { class: 'wb-meta', text: models.join(', ') })) : null);
}

function callEl(o, c) {
  const ag = agentById(o, c.agentId);
  const meta = [c.model, c.usage ? `${fmtInt(c.usage.input)} in · ${fmtInt(c.usage.output)} out` : '', c.latencyMs ? (c.latencyMs / 1000).toFixed(1) + ' s' : ''].filter(Boolean).join(' · ');
  const head = h('div', { class: 'wb-call-head' }, h('span', { class: 'wb-call-n', text: `#${c.n}` }), ag ? dot(o, ag) : null, h('b', { text: c.agentName }),
    c.step ? h('span', { class: 'wb-faint', text: `step ${c.step}` }) : null, h('span', { class: 'wb-meta', text: c.status === 'running' ? (c.model || '') + ' · writing…' : meta }));
  if (c.status === 'skipped') return h('article', { class: 'wb-call is-skipped' }, head, h('div', { class: 'wb-call-body', text: 'Skipped: ' + c.note }));
  const body = h('div', { class: 'wb-md' });
  body.innerHTML = markdown(c.text) || '';
  return h('article', { class: 'wb-call' + (c.status === 'running' ? ' is-live' : '') + (c.status === 'error' ? ' is-error' : '') },
    head,
    h('div', { class: 'wb-call-body' },
      c.reasoning ? h('details', { class: 'wb-reasoning' }, h('summary', { text: 'Reasoning' }), h('div', { class: 'wb-reasoning-text', text: c.reasoning })) : null,
      body,
      c.note ? h('p', { class: 'wb-warn', text: c.note }) : null,
      c.request ? h('details', { class: 'wb-request' }, h('summary', { text: `Request · ${c.request.length} messages` }),
        c.request.map(m => h('div', { class: 'wb-request-msg', 'data-role': m.role }, h('b', { text: m.role }), h('pre', { text: m.content })))) : (c.status === 'done' ? h('p', { class: 'wb-faint', text: 'The previous version did not save the request for this call.' }) : null),
      c.status === 'done' && c.request ? h('div', { class: 'wb-call-actions' },
        h('button', { type: 'button', class: 'wb-link', text: 'Copy reply', onclick: () => navigator.clipboard?.writeText(c.text).then(() => toast('Reply copied.')) }),
        h('button', { type: 'button', class: 'wb-link', text: 'Open request in Slate', onclick: () => openInSlate({ title: `${o.name} · #${c.n} ${c.agentName}`, model: c.model, provider: c.provider || 'unknown', messages: [...c.request, { role: 'assistant', content: c.text }], from: 'mulit' }) })) : null));
}

let runPending = false;
function paintRun() {
  if (runPending) return;
  runPending = true;
  requestAnimationFrame(() => { runPending = false; renderRun(); });
}

function renderRun() {
  const o = current();
  if (!o) return;
  const run = runFor(o);
  const steps = plan(o);
  const busy = state.busy?.orchId === o.id;
  const stale = run.calls.length && (run.legacy || run.signature !== signature(o));
  const finished = !run.legacy && run.next >= steps.length && run.calls.length;
  $('run-all').disabled = busy || (finished && !stale);
  $('run-next').disabled = busy || (finished && !stale);
  $('run-stop').hidden = !busy;
  $('run-reset').disabled = busy || !run.calls.length;
  $('export-run').disabled = !run.calls.some(c => c.status === 'done');
  $('run-status').textContent = busy ? 'Running…' : run.legacy ? 'Imported from the previous version.'
    : stale ? 'The orchestration changed; the next run starts fresh.' : finished ? 'Finished.' : run.calls.length ? `Next: step ${run.next + 1} of ${steps.length}.` : `${steps.length} step${steps.length === 1 ? '' : 's'} ready.`;
  $('run-error').hidden = !run.lastError;
  $('run-error').textContent = run.lastError ? `The last step failed and was not recorded — ${run.lastError}. “Next step” retries it.` : '';
  $('usage').replaceChildren(usageBox(run));
  $('calls').replaceChildren(...(run.calls.length ? run.calls.map(c => callEl(o, c)) : [h('p', { class: 'wb-faint', text: 'Calls appear here as they run, each with the exact messages it sent.' })]));
}

function render() {
  const o = current();
  $('orch-select').replaceChildren(...[...state.orchs.values()].sort((a, b) => b.updatedAt - a.updatedAt).map(x => h('option', { value: x.id, text: x.name, selected: x.id === state.currentId })));
  if (!o) return;
  $('name').value = o.name;
  if (document.activeElement !== $('task')) $('task').value = o.task;
  renderAgents(o);
  renderMatrix(o);
  renderSchedule(o);
  renderFlow(o);
  renderRun();
  $('editor').inert = !!state.busy;
  $('editor').classList.toggle('is-locked', !!state.busy);
  ['templates', 'orch-select', 'more-summary'].forEach(id => { $(id).toggleAttribute('disabled', !!state.busy); });
}

// --- exports -------------------------------------------------------------------------------------
function runATIF(o, run) {
  const turns = [{ source: 'user', message: o.task }];
  for (const c of run.calls) {
    if (c.status !== 'done') continue;
    turns.push({ source: 'agent', message: c.text, reasoning: c.reasoning, model: c.model, usage: c.usage, timestamp: c.startedAt,
      extra: { agent_name: c.agentName, schedule_step: c.step ?? null, request_messages: c.request } });
  }
  const models = [...new Set(run.calls.map(c => c.model).filter(Boolean))];
  return toATIF({ sessionId: run.id + ':' + Date.now(), agentName: 'Trajectory Lab Mulit', modelName: models.join(', '), turns,
    notes: 'A multi-agent run. Each agent step is one model call; extra.request_messages holds the exact messages that call sent. API keys are not included.',
    extra: { orchestration: { name: o.name, agents: o.agents.map(a => ({ name: a.name, role: a.role, has_private_material: !!a.material.trim(), reads: a.context })), visibility: o.visibility } } });
}

const portable = o => ({ ...o, agents: o.agents.map(a => ({ ...a, profileId: null })) });

// --- wiring ----------------------------------------------------------------------------------------
function select(id) {
  if (state.busy) return;
  state.currentId = id;
  try { localStorage.setItem(CURRENT_KEY, id); } catch { /* ignore */ }
  render();
}

function add(o, run = null) {
  state.orchs.set(o.id, o);
  if (run) { state.runs.set(o.id, run); saveRun(run); }
  save(o, true);
  select(o.id);
}

function openTemplates() {
  $('template-list').replaceChildren(...[{ id: 'blank', title: 'Blank', blurb: 'One agent, one round. Build from scratch.', make: blankOrch }, ...TEMPLATES].map(t =>
    h('button', { type: 'button', class: 'wb-template', onclick: () => { $('templates-dialog').close(); add(finish(t.make())); toast(`Created “${t.title}”.`); } },
      h('b', { text: t.title }), h('span', { text: t.blurb }))));
  $('templates-dialog').showModal();
}

function bind() {
  $('orch-select').addEventListener('change', e => select(e.target.value));
  $('name').addEventListener('change', () => { current().name = $('name').value.trim() || 'Untitled'; save(); render(); });
  $('task').addEventListener('input', () => { current().task = $('task').value; save(); renderRun(); });
  $('add-agent').addEventListener('click', () => {
    const o = current();
    let n = o.agents.length + 1;
    while (o.agents.some(a => a.name === `Agent ${String.fromCharCode(64 + n)}`)) n++;
    o.agents.push(agent(`Agent ${String.fromCharCode(64 + Math.min(n, 26))}`, ''));
    save(); render();
  });
  $('mode').addEventListener('change', () => {
    const o = current();
    if ($('mode').value === 'steps' && !o.schedule.steps.length) o.schedule.steps = plan(o).map(s => step(s.agentId));
    o.schedule.mode = $('mode').value; save(); render();
  });
  $('rounds').addEventListener('change', () => { current().schedule.rounds = Math.max(1, Math.min(20, Number($('rounds').value) || 1)); save(); render(); });
  $('add-step').addEventListener('click', () => { const o = current(); o.schedule.steps.push(step(o.agents[0].id)); save(); render(); });
  $('run-all').addEventListener('click', () => start(true));
  $('run-next').addEventListener('click', () => start(false));
  $('run-stop').addEventListener('click', () => state.busy?.controller.abort());
  $('run-reset').addEventListener('click', () => resetRun());
  $('export-run').addEventListener('click', () => { const o = current(); download(`${slug(o.name)}.atif.json`, JSON.stringify(runATIF(o, runFor(o)), null, 2)); });
  $('templates').addEventListener('click', openTemplates);
  $('templates-close').addEventListener('click', () => $('templates-dialog').close());
  $('duplicate').addEventListener('click', () => { const o = current(); add(finish({ ...structuredClone(o), id: undefined, name: o.name + ' (copy)' })); closeMenus(); });
  $('delete').addEventListener('click', async () => {
    closeMenus();
    const o = current();
    if (!confirm(`Delete “${o.name}” and its run?`)) return;
    state.orchs.delete(o.id); state.runs.delete(o.id);
    await db.remove(o.id); await db.remove('run:' + o.id);
    if (!state.orchs.size) add(finish(TEMPLATES[0].make())); else select([...state.orchs.values()].sort((a, b) => b.updatedAt - a.updatedAt)[0].id);
  });
  $('export').addEventListener('click', () => {
    closeMenus();
    const o = current();
    download(`${slug(o.name)}.mulit.json`, JSON.stringify({ format: 'trajectory-lab-mulit/2', orchestrations: [portable(o)] }, null, 2));
    toast('Exported without connections or keys.');
  });
  $('import').addEventListener('click', async () => {
    closeMenus();
    const file = await pickFile();
    if (!file) return;
    if (file.error) return toast(file.error, 'error');
    const d = file.data;
    let list = [];
    if (d?.format === 'trajectory-lab-mulit/2') list = (d.orchestrations || []).filter(x => x && Array.isArray(x.agents) && x.schedule).map(x => ({ orch: finish({ ...x, id: undefined }) }));
    else if (d?.plan || Array.isArray(d?.runs)) list = (d.runs || [d]).map(fromLegacy).filter(Boolean);
    if (!list.length) return toast('No orchestration found in that file.', 'error');
    for (const { orch, run } of list) { if (run) run.id = 'run:' + orch.id, run.orchId = orch.id; add(orch, run || null); }
    toast(`Imported ${list.length} orchestration${list.length > 1 ? 's' : ''}.`);
  });
  document.addEventListener('click', e => { if (!e.target.closest('.wb-menu')) closeMenus(); });
  connections.onChange(() => render());
}

function closeMenus() { document.querySelectorAll('.wb-menu[open]').forEach(m => m.removeAttribute('open')); }

async function init() {
  bind();
  const items = await db.all().catch(() => []);
  for (const it of items) {
    if (it.kind === 'orch') state.orchs.set(it.id, it);
    else if (it.kind === 'run') state.runs.set(it.orchId, it);
  }
  if (!state.orchs.size) {
    const old = await readLegacyRuns();
    for (const r of old) { const m = fromLegacy(r); if (m) { state.orchs.set(m.orch.id, m.orch); await db.put(m.orch); if (m.run) { state.runs.set(m.orch.id, m.run); await db.put(m.run); } } }
    if (old.length) toast(`Brought over ${old.length} orchestration${old.length > 1 ? 's' : ''} from the previous version.`);
  }
  if (!state.orchs.size) { const o = finish(TEMPLATES[0].make()); state.orchs.set(o.id, o); await db.put(o); }
  for (const run of state.runs.values()) for (const c of run.calls) if (c.status === 'running') c.status = 'stopped';
  let saved = null;
  try { saved = localStorage.getItem(CURRENT_KEY); } catch { /* ignore */ }
  state.currentId = state.orchs.has(saved) ? saved : [...state.orchs.values()].sort((a, b) => b.updatedAt - a.updatedAt)[0].id;
  render();
  if (!connections.activeProfile()) openConnectDialog({ purpose: 'Mulit sends each agent’s call to the model you connect. Agents can also use different connections.', skipLabel: 'Not now' }).then(render);
}

/** Old Mulit kept each orchestration as a "mulit:run:<id>" record in the Chat database. */
async function readLegacyRuns() {
  try {
    if (indexedDB.databases && !(await indexedDB.databases()).some(d => d.name === 'llm-app-chat-v1')) return [];
    const d = await new Promise((resolve, reject) => { const r = indexedDB.open('llm-app-chat-v1'); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); r.onupgradeneeded = () => r.transaction.abort(); });
    if (!d.objectStoreNames.contains('records')) { d.close(); return []; }
    const all = await new Promise(resolve => { const q = d.transaction('records').objectStore('records').getAll(IDBKeyRange.bound('mulit:run:', 'mulit:run:\uffff')); q.onsuccess = () => resolve(q.result); q.onerror = () => resolve([]); });
    d.close();
    return all.map(r => r.value).filter(v => v && v.plan);
  } catch { return []; }
}

init();
