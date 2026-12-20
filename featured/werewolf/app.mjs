// AI Werewolf page controller: setup, the table, the record, the human seat, saves and exports.
import { BOARDS, ROLES, RULES, newGame, restore, saveData, seatOf, living, visibleEvents, shuffle, teamOf, pending } from './engine.mjs';
import { castFor } from './personas.mjs';
import { narrate, label, roleName } from './narrate.mjs';
import { createRunner } from './runner.mjs';
import { openConnectDialog, store, providerById } from '../../js/llm/connect.mjs?v=20261221a';

const $ = id => document.getElementById(id);
const SAVE_KEY = 'werewolf.save.v2';
const PREFS_KEY = 'werewolf.prefs.v2';

function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k === 'style') el.setAttribute('style', v);
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat().filter(c => c != null && c !== false));
  return el;
}

const dark = () => document.documentElement.dataset.theme === 'dark';
const colorOf = p => p.color[dark() ? 1 : 0];
const shortModel = m => (m || '').split('/').pop().replace(/-\d{8}$/, '').slice(0, 22);

// --- preferences & setup ------------------------------------------------------------------------
const prefs = Object.assign({ mode: 'play', size: 9, role: '', language: 'en', agents: 'model', perSeat: {} }, readJSON(PREFS_KEY));
function readJSON(key) { try { return JSON.parse(localStorage.getItem(key)) || {}; } catch { return {}; } }
function savePrefs() { try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch { /* private mode */ } }

let runner = null;
let session = null;   // { game, setup, agentSpec, allCards, picked, draft }

function seg(attr, value) {
  document.querySelectorAll(`[data-${attr}]`).forEach(b => b.setAttribute('aria-checked', String(b.dataset[attr] === String(value))));
}

function renderSetup() {
  seg('mode', prefs.mode); seg('size', prefs.size); seg('agents', prefs.agents);
  const board = BOARDS[prefs.size];
  $('board-line').textContent = Object.entries(board).filter(([, n]) => n).map(([r, n]) => `${n} ${ROLES[r].name}${n > 1 ? 's' : ''}`).join(' · ');
  $('role-field').hidden = prefs.mode !== 'play';
  $('role').replaceChildren(h('option', { value: '', text: 'Random' }), ...Object.keys(board).filter(r => board[r]).map(r => h('option', { value: r, text: ROLES[r].name })));
  $('role').value = board[prefs.role] ? prefs.role : '';
  $('language').value = prefs.language;

  const active = store.activeProfile();
  const ready = active && store.clientFor(active);
  $('conn-line').textContent = active ? store.describe(active) + (ready ? '' : ' — key needed') : 'No model connected';
  $('conn-line').classList.toggle('is-ready', !!ready);
  $('conn-change').textContent = active ? 'Change' : 'Connect a model';

  const profiles = store.listProfiles();
  const list = $('seat-models');
  list.hidden = prefs.agents !== 'mixed';
  if (!list.hidden) {
    const first = prefs.mode === 'play' ? 2 : 1;
    list.replaceChildren(...Array.from({ length: prefs.size - first + 1 }, (_, i) => {
      const seat = first + i;
      const sel = h('select', { 'aria-label': `Player for seat ${seat}` },
        h('option', { value: 'bot', text: 'Local bot' }),
        ...profiles.map(p => h('option', { value: p.id, text: store.describe(p) + (store.clientFor(p) ? '' : ' (key needed)') })));
      sel.value = prefs.perSeat[seat] && (prefs.perSeat[seat] === 'bot' || profiles.some(p => p.id === prefs.perSeat[seat])) ? prefs.perSeat[seat] : (active?.id || 'bot');
      sel.addEventListener('change', () => { prefs.perSeat[seat] = sel.value; savePrefs(); renderSetup(); });
      return h('li', {}, h('span', { text: '#' + seat }), sel);
    }));
  }
  const hint = {
    model: ready ? `Every AI seat plays with ${store.describe(active)}.` : 'Connect a model first, or choose local bots.',
    mixed: 'Give seats different connections to see how models play against each other. Add connections with “Change”.',
    bot: 'Rule-based players that run instantly in the page, with no API calls.',
  }[prefs.agents];
  $('players-hint').textContent = hint;
  const saved = readJSON(SAVE_KEY);
  $('resume').hidden = !saved.save || !!saved.over;
  if (!$('resume').hidden) $('resume').textContent = `Resume saved game (day ${saved.day}, ${saved.save.size} seats)`;
}

function agentSpecFromPrefs(size, humanSeat) {
  const spec = {};
  const active = store.activeProfile();
  for (let seat = 1; seat <= size; seat++) {
    if (seat === humanSeat) spec[seat] = { type: 'human' };
    else if (prefs.agents === 'bot') spec[seat] = { type: 'bot' };
    else if (prefs.agents === 'model') spec[seat] = { type: 'model', profileId: active?.id };
    else {
      const choice = prefs.perSeat[seat] || active?.id || 'bot';
      spec[seat] = choice === 'bot' ? { type: 'bot' } : { type: 'model', profileId: choice };
    }
  }
  return spec;
}

/** Turn a stored spec into live agents; returns the profiles that still need a key. */
function liveAgents(spec) {
  const agents = {};
  const missing = new Set();
  for (const [seat, a] of Object.entries(spec)) {
    if (a.type !== 'model') { agents[seat] = { ...a }; continue; }
    const profile = store.getProfile(a.profileId);
    const client = profile && store.clientFor(profile);
    if (!client) { missing.add(a.profileId); agents[seat] = { type: 'bot', wanted: a.profileId }; continue; }
    agents[seat] = { type: 'model', client, profileId: profile.id, label: `${providerById(profile.provider).label} · ${profile.model}`, short: shortModel(profile.model) };
  }
  return { agents, missing: [...missing] };
}

async function ensureKeys(spec) {
  let { missing } = liveAgents(spec);
  for (const id of missing) {
    const profile = store.getProfile(id);
    await openConnectDialog({ title: 'This game needs a key', purpose: profile ? `Enter the key for ${store.describe(profile)} to continue.` : 'A connection used by this game was removed.', skipLabel: 'Use local bots instead', profileId: profile ? id : undefined });
  }
  ({ missing } = liveAgents(spec));
  return missing;
}

async function startGame() {
  const size = prefs.size;
  const humanSeat = prefs.mode === 'play' ? 1 : null;
  if (prefs.agents === 'model' && !store.clientFor(store.activeProfile() || '')) {
    const conn = await openConnectDialog({ purpose: 'The AI seats need a model to play with.', skipLabel: 'Play with local bots' });
    if (!conn) { prefs.agents = 'bot'; savePrefs(); }
  }
  const spec = agentSpecFromPrefs(size, humanSeat);
  const missing = await ensureKeys(spec);
  if (missing.length) for (const a of Object.values(spec)) if (a.type === 'model' && missing.includes(a.profileId)) Object.assign(a, { type: 'bot', profileId: undefined });
  const state = newGame({ size, humanSeat, humanRole: humanSeat ? prefs.role || null : null });
  launch({ game: { state, cast: castFor(state, shuffle) }, spec, language: prefs.language });
}

async function resumeGame() {
  const saved = readJSON(SAVE_KEY);
  try {
    const state = restore(saved.save);
    const missing = await ensureKeys(saved.spec);
    for (const a of Object.values(saved.spec)) if (a.type === 'model' && missing.includes(a.profileId)) Object.assign(a, { type: 'bot', profileId: undefined });
    launch({ game: { state, cast: castFor(state, shuffle), notes: saved.notes, trace: saved.trace, usage: saved.usage }, spec: saved.spec, language: saved.language || 'en' });
  } catch (e) {
    $('setup-status').textContent = 'That save could not be read: ' + e.message;
  }
}

function launch({ game, spec, language }) {
  runner?.stop();
  const { agents } = liveAgents(spec);
  session = { game, spec, language, allCards: game.state.humanSeat === null, picked: null, draft: null, trouble: null, scrolledUp: false };
  runner = createRunner({
    game, agents, language,
    onChange: () => { persist(); render(); },
    onDraft: d => { session.draft = d; renderFeed(); },
    onHumanTurn: () => { session.picked = null; render(); },
    onTrouble: t => { session.trouble = t; render(); },
  });
  runner.setSpeed($('speed').value);
  $('setup').hidden = true;
  $('game').hidden = false;
  $('feed').replaceChildren();
  render();
  runner.play();
  $('game').scrollIntoView({ block: 'start', behavior: 'instant' });
}

function persist() {
  const g = session.game;
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify({ save: saveData(g.state), spec: session.spec, language: session.language, notes: g.notes, trace: g.trace, usage: g.usage, day: g.state.day, over: !!g.state.winner }));
  } catch { /* storage full or blocked */ }
}

// --- rendering ------------------------------------------------------------------------------------
const PHASE_TEXT = {
  wolf_chat: 'The wolves are talking', wolf_kill: 'The wolves are choosing a victim', seer: 'The seer is checking someone',
  witch: 'The witch is deciding', night_shot: 'The hunter takes aim', discussion: 'Discussion', vote: 'Banishment vote',
  runoff: 'Run-off speeches', revote: 'Run-off vote', last_words: 'Last words', day_shot: 'The hunter takes aim', over: 'Game over',
};
const isNight = kind => ['wolf_chat', 'wolf_kill', 'seer', 'witch', 'night_shot'].includes(kind);

function viewer() {
  const s = session.game.state;
  if (session.allCards || s.winner) return 'all-cards';
  return s.humanSeat;
}

function roleVisible(seatId) {
  const s = session.game.state;
  const v = viewer();
  if (v === 'all-cards') return true;
  if (v === null) return false;
  if (seatId === v) return true;
  return seatOf(s, v).role === 'wolf' && seatOf(s, seatId).role === 'wolf';
}

function render() {
  if (!session) return;
  const s = session.game.state;
  const kind = s.phase.kind;
  const human = runner.humanAction();
  // bar
  $('status-main').textContent = s.winner ? (s.winner === 'wolf' ? 'The wolves win' : 'The village wins') : `${isNight(kind) ? 'Night' : 'Day'} ${s.day}`;
  $('status-sub').textContent = s.winner ? `after ${s.day} day${s.day > 1 ? 's' : ''}` : `${PHASE_TEXT[kind]} · ${living(s).length} of ${s.size} alive`;
  $('play').textContent = runner.paused ? 'Resume' : 'Pause';
  $('play').setAttribute('aria-pressed', String(runner.paused));
  $('play').hidden = !!s.winner;
  const canReveal = s.humanSeat === null || !seatOf(s, s.humanSeat).alive;
  $('all-cards').hidden = !!s.winner || !canReveal;
  $('all-cards').setAttribute('aria-pressed', String(session.allCards));
  $('all-cards').textContent = session.allCards ? 'Hide cards' : 'Show all cards';
  // trouble
  $('trouble').hidden = !session.trouble;
  if (session.trouble) $('trouble-text').textContent = `${session.trouble.model} could not answer for #${session.trouble.seat}: ${session.trouble.error.message} The game is paused.`;
  // table
  $('table').dataset.night = String(isNight(kind) && !s.winner);
  $('center-icon').hidden = false;
  $('center-title').textContent = s.winner ? (s.winner === 'wolf' ? 'Wolves win' : 'Village wins') : `${isNight(kind) ? 'Night' : 'Day'} ${s.day}`;
  $('center-sub').textContent = s.winner ? 'All cards revealed' : PHASE_TEXT[kind];
  renderSeats(human);
  renderTurn(human);
  renderYou();
  renderFeed();
  renderStats();
}

function seatPositions(n, humanSeat) {
  const base = humanSeat ? humanSeat - 1 : 0;
  return Array.from({ length: n }, (_, i) => {
    const a = Math.PI / 2 + ((i - base) * 2 * Math.PI) / n;
    return { left: 50 + 41 * Math.cos(a), top: 50 + 39 * Math.sin(a) };
  });
}

function renderSeats(human) {
  const s = session.game.state;
  const cast = session.game.cast;
  const pos = seatPositions(s.size, s.humanSeat);
  const acting = new Set(pending(s).map(a => a.actor));
  const pickable = human && !human.maxLength ? new Set(human.targets) : new Set();
  $('seats').replaceChildren(...s.seats.map((seat, i) => {
    const p = cast[i];
    const agent = runner.agents[seat.id] || {};
    const showRole = roleVisible(seat.id);
    const isActing = acting.has(seat.id) && (!isNight(s.phase.kind) || viewer() === 'all-cards' || roleVisible(seat.id));
    const meta = seat.id === s.humanSeat ? 'you' : agent.type === 'model' ? agent.short : 'local bot';
    const btn = h('button', {
      type: 'button', class: 'ww-seat', 'data-alive': String(seat.alive), 'data-active': String(isActing), 'data-you': String(seat.id === s.humanSeat),
      'data-pickable': String(pickable.has(seat.id)), 'data-picked': String(session.picked === seat.id),
      'aria-label': `${label(cast, seat.id)}${seat.alive ? '' : ', out'}${showRole ? ', ' + roleName(seat.role) : ''}`,
      onclick: () => { if (pickable.has(seat.id)) { session.picked = seat.id; render(); } },
    },
    h('span', { class: 'ww-avatar', style: `--c:${colorOf(p)}`, text: p.name[0] }),
    h('span', { class: 'ww-name' }, p.name, h('small', { text: '#' + seat.id })),
    h('span', { class: 'ww-meta', title: agent.label || '' }, isActing && seat.id !== s.humanSeat ? h('span', { class: 'ww-dots', 'aria-label': 'thinking' }, h('i'), h('i'), h('i')) : null, isActing && seat.id !== s.humanSeat ? ' ' : '', seat.alive ? meta : 'out'),
    showRole ? h('span', { class: 'ww-role', 'data-team': teamOf(seat.role), text: roleName(seat.role) }) : null);
    return h('li', { style: `left:${pos[i].left}%;top:${pos[i].top}%` }, btn);
  }));
}

function renderTurn(human) {
  const panel = $('turn');
  panel.hidden = !human;
  if (!human) return;
  const s = session.game.state;
  const cast = session.game.cast;
  const titles = {
    speak: human.phase === 'runoff' ? 'Your run-off speech' : 'Your turn to speak', last_words: 'Your last words', wolf_chat: 'Talk to your pack',
    vote: human.phase === 'revote' ? 'Run-off vote' : 'Your vote', wolf_kill: 'Choose tonight’s victim', inspect: 'Choose someone to check',
    potion: 'Your potions', shoot: 'Take your shot',
  };
  $('turn-title').textContent = titles[human.kind];
  const help = {
    speak: 'Everyone hears this. Claims, accusations and reads all count — the bots and models read what you say.',
    last_words: 'You were banished. Leave the table something useful.',
    wolf_chat: 'Only the wolves hear this.',
    vote: 'Votes are revealed together. Click a seat, or abstain.',
    wolf_kill: 'The pack’s most-voted target dies unless the witch saves them.',
    inspect: 'You will learn whether they are a wolf.',
    potion: human.victim !== null ? `The wolves attacked ${label(cast, human.victim)} tonight.` : 'You no longer see the wolves’ victim.',
    shoot: 'You may take one living player with you, or hold your fire.',
  };
  $('turn-help').textContent = help[human.kind];
  $('speech-form').hidden = !human.maxLength;
  $('choice').hidden = !!human.maxLength;
  if (human.maxLength) {
    $('speech').maxLength = human.maxLength;
    $('speech-count').textContent = `${$('speech').value.length} / ${human.maxLength}`;
    if (document.activeElement !== $('speech')) $('speech').focus({ preventScroll: true });
    return;
  }
  const choices = [];
  if (human.kind === 'potion') {
    if (human.canSave) choices.push(h('button', { type: 'button', 'aria-pressed': String(session.picked === 'save'), onclick: () => { session.picked = 'save'; render(); }, text: `Save ${label(cast, human.victim)}` }));
    if (human.canPoison) choices.push(...human.targets.map(id => h('button', { type: 'button', 'aria-pressed': String(session.picked === id), onclick: () => { session.picked = id; render(); }, text: `Poison ${label(cast, id)}` })));
  } else {
    choices.push(...human.targets.map(id => h('button', { type: 'button', 'aria-pressed': String(session.picked === id), onclick: () => { session.picked = id; render(); }, text: label(cast, id) })));
  }
  $('choices').replaceChildren(...choices);
  $('choice-none').hidden = !human.allowNone;
  $('choice-none').textContent = human.kind === 'potion' ? 'No potion' : human.kind === 'shoot' ? 'Hold fire' : 'Abstain';
  $('choice-ok').disabled = session.picked == null;
}

function submitHuman(payload) {
  const action = runner.humanAction();
  if (!action) return;
  if (runner.humanSubmit(action, payload)) {
    session.picked = null;
    $('speech').value = '';
    if (runner.paused && !session.trouble) runner.play();
  }
}

function renderYou() {
  const s = session.game.state;
  const card = $('you');
  if (s.humanSeat === null) { card.hidden = true; return; }
  card.hidden = false;
  const cast = session.game.cast;
  const me = seatOf(s, s.humanSeat);
  const events = visibleEvents(s, s.humanSeat);
  const rows = [];
  if (me.role === 'wolf') rows.push(['Pack', s.seats.filter(x => x.role === 'wolf' && x.id !== me.id).map(x => label(cast, x.id) + (x.alive ? '' : ' (out)')).join(', ')]);
  const checks = events.filter(e => e.kind === 'inspect');
  if (me.role === 'seer') rows.push(['Checks', checks.length ? checks.map(c => `N${c.day} ${label(cast, c.target)}: ${c.wolf ? 'wolf' : 'good'}`).join(' · ') : 'none yet']);
  if (me.role === 'witch') rows.push(['Potions', [s.potions.save && 'antidote', s.potions.poison && 'poison'].filter(Boolean).join(', ') || 'used up']);
  card.replaceChildren(
    h('div', { class: 'ww-card-head' }, h('h2', { text: 'Your card' }), h('span', { class: 'ww-role', 'data-team': teamOf(me.role), text: roleName(me.role) }), me.alive ? null : h('span', { class: 'ww-tag', text: 'Out' })),
    h('p', { text: ROLES[me.role].blurb }),
    rows.length ? h('dl', {}, rows.flatMap(([k, v]) => [h('dt', { text: k }), h('dd', { text: v })])) : null);
}

function traceOf(seat, kind, day) {
  return session.game.trace.findLast(t => t.seat === seat && t.kind === kind && t.when.includes(` ${day} `)) || null;
}

function reasonsBlock(title, pairs) {
  const rows = pairs.filter(([, t]) => t && (t.notes || t.fallback));
  if (!rows.length) return null;
  return h('details', { class: 'ww-note' }, h('summary', { text: title }),
    ...rows.map(([head, t]) => h('div', {}, h('b', { text: head + ': ' }), t.fallback ? 'fallback — ' + (t.notes || '') : t.notes)));
}

function noteLine(t) {
  if (!t) return null;
  const bits = [];
  if (t.fallback) return h('p', { class: 'ww-note is-fallback' }, h('b', { text: 'Fallback: ' }), t.fallback + (t.notes ? ' ' + t.notes : ''));
  if (t.notes) bits.push(h('b', { text: 'Notes: ' }), t.notes);
  const out = bits.length ? h('p', { class: 'ww-note' }, ...bits) : null;
  if (t.thinking) {
    const d = h('details', { class: 'ww-note' }, h('summary', { text: 'Model reasoning' }), h('div', { text: t.thinking }));
    return h('div', {}, out, d);
  }
  return out;
}

function renderFeed() {
  if (!session) return;
  const s = session.game.state;
  const cast = session.game.cast;
  const v = viewer();
  const all = v === 'all-cards';
  const feed = $('feed');
  const nearBottom = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 80;
  // Every speech event has exactly one trace entry, in the same order.
  const speechTrace = session.game.trace.filter(t => ['speak', 'last_words', 'wolf_chat'].includes(t.kind));
  const speechIndex = new Map(s.events.filter(e => e.kind === 'speech').map((e, i) => [e.n, i]));
  const items = [];
  for (const e of visibleEvents(s, v)) {
    const priv = Array.isArray(e.to) || e.to === 'end';
    if (e.kind === 'phase' && (e.phase === 'night' || e.phase === 'day')) { items.push(h('li', { class: 'ww-divider', text: `${e.phase === 'night' ? 'Night' : 'Day'} ${e.day}` })); continue; }
    if (e.kind === 'speech') {
      const p = cast[e.seat - 1];
      const t = speechTrace[speechIndex.get(e.n)] || null;
      const tag = { wolf: ['Wolf chat', 'is-wolf'], last: ['Last words', ''], runoff: ['Run-off', ''], day: null }[e.mode];
      items.push(h('li', { class: 'ww-say' + (e.mode === 'wolf' ? ' is-wolf ww-private' : '') },
        h('span', { class: 'ww-avatar', style: `--c:${colorOf(p)}`, text: p.name[0] }),
        h('div', {},
          h('div', { class: 'ww-say-who' }, h('b', { text: e.seat === s.humanSeat ? 'You' : p.name }), h('small', { text: '#' + e.seat }), tag ? h('span', { class: 'ww-tag ' + tag[1], text: tag[0] }) : null,
            all && runner.agents[e.seat]?.short ? h('small', { text: runner.agents[e.seat].short }) : null),
          h('p', { class: 'ww-say-text', text: e.text || '(passes)' }),
          all ? noteLine(t) : null)));
      continue;
    }
    if (e.kind === 'votes') {
      const groups = new Map();
      const abstain = [];
      for (const x of e.votes) x.target === null ? abstain.push(x.from) : groups.set(x.target, [...(groups.get(x.target) || []), x.from]);
      const top = Math.max(0, ...[...groups.values()].map(g => g.length));
      const rows = [...groups].sort((a, b) => b[1].length - a[1].length || a[0] - b[0]).map(([t, fs]) =>
        h('div', { class: 'ww-vote-row' + (fs.length === top ? ' is-top' : '') }, h('b', {}, label(cast, t), h('em', { text: '×' + fs.length })), h('span', { text: '← ' + fs.map(f => '#' + f).join(' ') })));
      if (abstain.length) rows.push(h('div', { class: 'ww-vote-row' }, h('b', { text: 'Abstained' }), h('span', { text: abstain.map(f => '#' + f).join(' ') })));
      const why = all ? reasonsBlock('Why they voted', e.votes.map(x => [`#${x.from} → ${x.target === null ? 'abstain' : '#' + x.target}`,
        session.game.trace.findLast(t => t.seat === x.from && t.kind === 'vote' && t.when.startsWith(`Day ${e.day} `) && (e.round === 2) === t.when.includes('run-off'))])) : null;
      items.push(h('li', { class: 'ww-sys' }, h('strong', { text: e.round === 2 ? 'Run-off votes' : 'Votes' }), h('div', { class: 'ww-votes' }, rows), why));
      continue;
    }
    if (e.kind === 'result') {
      items.push(h('li', { class: 'ww-result' + (e.winner === 'wolf' ? ' is-wolf' : ''), text: `${narrate(e, cast)} Roles: ${s.seats.map(x => `#${x.id} ${roleName(x.role)}`).join(', ')}.` }));
      continue;
    }
    const text = narrate(e, cast, { you: s.humanSeat !== null && !all });
    if (!text) continue;
    const actorTrace = all && ['inspect', 'potion', 'shot'].includes(e.kind) ? traceOf(e.seat, { inspect: 'inspect', potion: 'potion', shot: 'shoot' }[e.kind], e.day) : null;
    const packWhy = all && e.kind === 'wolf_kill' ? reasonsBlock('Why', e.votes.map(x => [`#${x.from} → #${x.target}`, traceOf(x.from, 'wolf_kill', e.day)])) : null;
    const whose = { inspect: 'Seer', witch_sees: 'Witch', potion: 'Witch', wolf_kill: 'Wolves', death_cause: 'Revealed', shot: priv ? 'Hunter' : null }[e.kind];
    items.push(h('li', { class: 'ww-sys' + (priv ? ' ww-private' + (e.kind === 'wolf_kill' ? ' is-wolf' : '') : '') },
      priv && whose ? h('span', { class: 'ww-tag ' + (e.kind === 'wolf_kill' ? 'is-wolf' : 'is-private'), text: all ? whose : 'Only you' }) : null, priv ? ' ' : null,
      ['banish', 'dawn'].includes(e.kind) ? h('strong', { text }) : text,
      actorTrace ? noteLine(actorTrace) : null, packWhy));
  }
  if (session.draft && session.draft.text) {
    const p = cast[session.draft.seat - 1];
    if (s.phase.kind !== 'wolf_chat' || all || roleVisible(session.draft.seat)) items.push(h('li', { class: 'ww-say is-draft' }, h('span', { class: 'ww-avatar', style: `--c:${colorOf(p)}`, text: p.name[0] }),
      h('div', {}, h('div', { class: 'ww-say-who' }, h('b', { text: p.name }), h('small', { text: '#' + session.draft.seat }), h('small', { text: 'speaking…' })), h('p', { class: 'ww-say-text', text: session.draft.text }))));
  }
  feed.replaceChildren(...items);
  if (nearBottom) feed.scrollTop = feed.scrollHeight;
  // working line
  const pend = pending(s).map(a => a.actor).filter(a => a !== s.humanSeat);
  const visibleWork = pend.filter(a => !isNight(s.phase.kind) || all || roleVisible(a));
  const w = $('working');
  w.hidden = !visibleWork.length || runner.paused || !!runner.humanAction() && !pend.length;
  if (!w.hidden) {
    const names = visibleWork.slice(0, 4).map(a => cast[a - 1].name).join(', ') + (visibleWork.length > 4 ? ` +${visibleWork.length - 4}` : '');
    w.replaceChildren(h('span', { class: 'ww-dots' }, h('i'), h('i'), h('i')), `${names} ${visibleWork.length > 1 ? 'are' : 'is'} deciding…`);
  } else if (!s.winner && isNight(s.phase.kind) && !all && !runner.paused) {
    w.hidden = false;
    w.replaceChildren(h('span', { class: 'ww-dots' }, h('i'), h('i'), h('i')), 'The night goes on…');
  }
}

function renderStats() {
  const u = session.game.usage;
  const rows = Object.entries(u.byModel);
  if (!rows.length) { $('stats').replaceChildren(); return; }
  const fallbacksBy = {};
  for (const t of session.game.trace) if (t.fallback) fallbacksBy[t.model] = (fallbacksBy[t.model] || 0) + 1;
  $('stats').replaceChildren(h('table', {},
    h('caption', { text: `Model usage · ${u.calls} calls · ${fmt(u.input)} input / ${fmt(u.output)} output tokens` }),
    h('thead', {}, h('tr', {}, ...['Model', 'Calls', 'Input tokens', 'Output tokens', 'Avg. latency', 'Fallbacks'].map(t => h('th', { text: t })))),
    h('tbody', {}, ...rows.map(([m, r]) => h('tr', {}, h('td', { text: m }), h('td', { text: r.calls }), h('td', { text: fmt(r.input) }), h('td', { text: fmt(r.output) }),
      h('td', { text: r.calls ? (r.ms / r.calls / 1000).toFixed(1) + ' s' : '–' }), h('td', { text: fallbacksBy[m] || 0 }))))));
}
const fmt = n => (n || 0).toLocaleString('en-US');

// --- export ---------------------------------------------------------------------------------------
function download(name, text, type) {
  const a = h('a', { href: URL.createObjectURL(new Blob([text], { type })), download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function exportMarkdown() {
  const s = session.game.state;
  const cast = session.game.cast;
  const over = !!s.winner;
  const v = over || session.allCards ? 'all-cards' : s.humanSeat;
  const lines = [`# AI Werewolf — ${s.size} seats`, ''];
  lines.push('| Seat | Player | Plays as' + (over ? ' | Role' : '') + ' |', '|---|---|---' + (over ? '|---' : '') + '|');
  for (const seat of s.seats) {
    const a = runner.agents[seat.id] || {};
    lines.push(`| #${seat.id} | ${cast[seat.id - 1].name} | ${seat.id === s.humanSeat ? 'human' : a.label || 'local bot'}${over ? ' | ' + roleName(seat.role) : ''} |`);
  }
  for (const e of visibleEvents(s, v)) {
    if (e.kind === 'phase' && (e.phase === 'night' || e.phase === 'day')) { lines.push('', `## ${e.phase === 'night' ? 'Night' : 'Day'} ${e.day}`, ''); continue; }
    const text = narrate(e, cast, { you: false });
    if (!text) continue;
    if (e.kind === 'speech') lines.push(`**${cast[e.seat - 1].name} (#${e.seat})**${e.mode !== 'day' ? ` _[${e.mode}]_` : ''}: ${text}`, '');
    else lines.push(`- ${text}`);
  }
  download('werewolf-transcript.md', lines.join('\n'), 'text/markdown');
}

function exportJSON() {
  const g = session.game;
  const agents = Object.fromEntries(Object.entries(runner.agents).map(([k, a]) => [k, a.type === 'model' ? { type: 'model', model: a.label } : { type: a.type }]));
  const data = { format: 'tensofermi-werewolf/1', save: saveData(g.state), cast: g.cast.map(p => p.name), agents, events: g.state.winner ? g.state.events : visibleEvents(g.state, viewer()), trace: g.state.winner ? g.trace : [], usage: g.usage };
  download('werewolf-game.json', JSON.stringify(data, null, 2), 'application/json');
}

// --- wiring ---------------------------------------------------------------------------------------
function bind() {
  document.querySelectorAll('[data-mode]').forEach(b => b.addEventListener('click', () => { prefs.mode = b.dataset.mode; savePrefs(); renderSetup(); }));
  document.querySelectorAll('[data-size]').forEach(b => b.addEventListener('click', () => { prefs.size = Number(b.dataset.size); savePrefs(); renderSetup(); }));
  document.querySelectorAll('[data-agents]').forEach(b => b.addEventListener('click', () => { prefs.agents = b.dataset.agents; savePrefs(); renderSetup(); }));
  $('role').addEventListener('change', () => { prefs.role = $('role').value; savePrefs(); });
  $('language').addEventListener('change', () => { prefs.language = $('language').value; savePrefs(); });
  $('conn-change').addEventListener('click', async () => { await openConnectDialog({ purpose: 'Choose the model the AI seats play with.' }); renderSetup(); });
  $('start').addEventListener('click', startGame);
  $('resume').addEventListener('click', resumeGame);
  $('play').addEventListener('click', () => { if (runner.paused) { session.trouble = null; runner.play(); } else runner.pause(); render(); });
  $('speed').addEventListener('change', () => runner?.setSpeed($('speed').value));
  $('all-cards').addEventListener('click', () => { session.allCards = !session.allCards; render(); });
  $('new-game').addEventListener('click', () => {
    if (session && !session.game.state.winner && !confirm('Leave this game? It stays saved until you start another.')) return;
    runner?.stop(); runner = null; session = null;
    $('game').hidden = true; $('setup').hidden = false; renderSetup();
    $('setup').scrollIntoView({ block: 'start', behavior: 'instant' });
  });
  $('trouble-retry').addEventListener('click', () => { session.trouble = null; runner.play(); render(); });
  $('trouble-connect').addEventListener('click', async () => {
    const t = session.trouble;
    const profileId = runner.agents[t.seat]?.profileId;
    await openConnectDialog({ title: 'Fix the connection', purpose: `${t.model} failed: ${t.error.message}`, profileId });
    for (const [seat, a] of Object.entries(session.spec)) if (a.type === 'model') runner.setAgent(Number(seat), liveAgents({ [seat]: a }).agents[seat]);
    session.trouble = null; runner.play(); render();
  });
  $('trouble-bots').addEventListener('click', () => {
    const failed = runner.agents[session.trouble.seat]?.profileId;
    for (const [seat, a] of Object.entries(session.spec)) if (a.type === 'model' && a.profileId === failed) { a.type = 'bot'; delete a.profileId; runner.setAgent(Number(seat), { type: 'bot' }); }
    session.trouble = null; runner.play(); render();
  });
  $('speech-form').addEventListener('submit', e => { e.preventDefault(); submitHuman({ text: $('speech').value.trim() }); });
  $('speech').addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); $('speech-form').requestSubmit(); } });
  $('speech').addEventListener('input', () => { const a = runner?.humanAction(); if (a?.maxLength) $('speech-count').textContent = `${$('speech').value.length} / ${a.maxLength}`; });
  $('speech-pass').addEventListener('click', () => submitHuman({ text: '' }));
  $('choice-ok').addEventListener('click', () => {
    const a = runner.humanAction();
    if (!a || session.picked == null) return;
    if (a.kind === 'potion') submitHuman(session.picked === 'save' ? { potion: 'save' } : { potion: 'poison', target: session.picked });
    else submitHuman({ target: session.picked });
  });
  $('choice-none').addEventListener('click', () => {
    const a = runner.humanAction();
    submitHuman(a?.kind === 'potion' ? { potion: 'none' } : { target: null });
  });
  $('export-md').addEventListener('click', exportMarkdown);
  $('export-json').addEventListener('click', exportJSON);
  window.addEventListener('site-theme-change', () => { if (session) render(); });
  store.onChange(() => { if (!session) renderSetup(); });
  $('rules').replaceChildren(...RULES.map(([t, d]) => h('li', {}, h('strong', { text: t + '. ' }), d)));
}

async function init() {
  bind();
  renderSetup();
  $('setup').hidden = false;
  const active = store.activeProfile();
  const saved = readJSON(SAVE_KEY);
  if (!(active && store.clientFor(active)) && !(saved.save && !saved.over) && prefs.agents !== 'bot') {
    const conn = await openConnectDialog({ purpose: 'The other players at this table are language models. Connect one to play, or use the local bots.', skipLabel: 'Use local bots' });
    if (!conn) { prefs.agents = 'bot'; savePrefs(); }
    renderSetup();
  }
}

init();
