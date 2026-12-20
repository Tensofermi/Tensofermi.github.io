// Werewolf rules engine: a deterministic state machine. Pure data in, pure data out.
// A game is fully described by { seed, size, humanSeat, humanRole } plus the journal of accepted
// actions, so saves replay exactly. Events are structured; narrate.mjs turns them into text.

export const ROLES = Object.freeze({
  wolf: { name: 'Wolf', team: 'wolf', blurb: 'Knows the other wolves. Each night the pack talks, then picks someone to kill.' },
  villager: { name: 'Villager', team: 'village', blurb: 'No power. Finds the wolves through speeches and votes.' },
  seer: { name: 'Seer', team: 'village', blurb: 'Each night checks one living player and learns whether they are a wolf.' },
  witch: { name: 'Witch', team: 'village', blurb: 'One antidote and one poison per game, at most one potion a night. Sees the wolves’ victim while the antidote is unused.' },
  hunter: { name: 'Hunter', team: 'village', blurb: 'When killed by the wolves or banished, may shoot one living player. A poisoned hunter cannot shoot.' },
});

export const BOARDS = Object.freeze({
  6: Object.freeze({ wolf: 2, villager: 2, seer: 1, witch: 1, hunter: 0 }),
  9: Object.freeze({ wolf: 3, villager: 3, seer: 1, witch: 1, hunter: 1 }),
  12: Object.freeze({ wolf: 4, villager: 5, seer: 1, witch: 1, hunter: 1 }),
});

export const RULES = Object.freeze([
  ['Night', 'The wolves talk privately, each living wolf once, then vote on a victim; ties go to the lower seat. The seer then checks one player. The witch, who sees the victim while her antidote is unused, may save them or poison someone — one potion per night. She may save herself only on the first night.'],
  ['Dawn', 'The host announces who died, without saying how. A hunter killed by the wolves shoots before dawn; the shot is announced with the deaths.'],
  ['Day', 'Speeches go around the table from a seat next to the lowest night death (or a random seat after a quiet night), in a direction the host draws.'],
  ['Vote', 'Everyone votes at once and may abstain. A tie sends the leaders to a run-off: each gives one more speech, then the other players vote between them. A second tie means nobody leaves.'],
  ['Banishment', 'The banished player gives last words; a banished hunter may then shoot. Roles stay hidden until the end.'],
  ['Winning', 'The village wins when every wolf is gone. The wolves win once they are at least as many as everyone else.'],
]);

export const SPEECH_LIMIT = Object.freeze({ speak: 900, wolf_chat: 500, last_words: 700 });
const SIMULTANEOUS = new Set(['wolf_kill', 'vote', 'revote']);
const ACTION_OF = Object.freeze({
  wolf_chat: 'wolf_chat', wolf_kill: 'wolf_kill', seer: 'inspect', witch: 'potion', night_shot: 'shoot',
  discussion: 'speak', vote: 'vote', runoff: 'speak', revote: 'vote', last_words: 'last_words', day_shot: 'shoot',
});

// --- deterministic randomness -----------------------------------------------------------------
function mix(seed) {
  let x = seed >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x21f0aaad);
  x = Math.imul(x ^ (x >>> 15), 0x735a2d97);
  return (x ^ (x >>> 15)) >>> 0;
}

export function shuffle(items, seed) {
  const out = [...items];
  let s = seed >>> 0;
  for (let i = out.length - 1; i > 0; i--) {
    s = (s + 0x9e3779b9) >>> 0;
    const j = Math.floor((mix(s) / 2 ** 32) * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

const salted = (state, salt) => (state.seed ^ salt ^ Math.imul(state.day, 0x9e3779b9)) >>> 0;

// --- helpers ------------------------------------------------------------------------------------
export const seatOf = (state, id) => state.seats[id - 1];
export const living = (state, test = () => true) => state.seats.filter(s => s.alive && test(s)).map(s => s.id);
export const teamOf = role => ROLES[role].team;

function log(state, kind, to, fields = {}) {
  state.events.push({ n: state.events.length + 1, day: state.day, kind, to, ...fields });
}

// --- setup ----------------------------------------------------------------------------------------
export function newGame({ size = 9, humanSeat = 1, humanRole = null, seed } = {}) {
  if (!BOARDS[size]) throw new Error('Unknown table size.');
  if (seed === undefined) seed = globalThis.crypto.getRandomValues(new Uint32Array(1))[0];
  if (!Number.isSafeInteger(seed) || seed < 0 || seed >= 2 ** 32) throw new Error('The seed must be a 32-bit unsigned integer.');
  if (humanSeat !== null && !(Number.isInteger(humanSeat) && humanSeat >= 1 && humanSeat <= size)) throw new Error('Invalid seat.');
  if (humanRole && !(BOARDS[size][humanRole] > 0)) throw new Error('This table has no such role.');
  const deck = Object.entries(BOARDS[size]).flatMap(([role, count]) => Array(count).fill(role));
  const roles = shuffle(deck, seed ^ 0x7342eb01);
  if (humanSeat !== null && humanRole) {
    const from = roles.indexOf(humanRole);
    [roles[humanSeat - 1], roles[from]] = [roles[from], roles[humanSeat - 1]];
  }
  const state = {
    v: 1, seed, size, humanSeat, humanRole: humanSeat !== null ? humanRole || null : null,
    seats: roles.map((role, i) => ({ id: i + 1, role, alive: true })),
    day: 1, winner: null, serial: 0, phase: null, night: null,
    potions: { save: true, poison: true }, hunterUsed: false, vote: { candidates: [], banished: null },
    events: [], journal: [],
  };
  startNight(state);
  return state;
}

function setPhase(state, kind, actors = []) {
  state.phase = { id: `${state.day}:${++state.serial}:${kind}`, kind, actors, responses: {} };
  if (kind !== 'over' && !actors.length) finishPhase(state);
}

function startNight(state) {
  state.vote = { candidates: [], banished: null };
  state.night = { target: null, saved: false, poison: null, deaths: [] };
  log(state, 'phase', 'all', { phase: 'night' });
  setPhase(state, 'wolf_chat', shuffle(living(state, s => s.role === 'wolf'), salted(state, 0xd1b54a35)));
}

function speakingOrder(state, deaths) {
  const actors = living(state);
  const n = state.size;
  const anchor = deaths.length ? Math.min(...deaths) : shuffle(actors, salted(state, 0x85ebca6b))[0];
  const step = shuffle([1, -1], salted(state, 0x1b873593))[0];
  const distance = id => (((id - anchor) * step) % n + n) % n;
  // A dead anchor speaks never, so its neighbour opens; a living anchor (quiet night) opens itself.
  const order = actors.sort((a, b) => distance(a) - distance(b));
  return { order, direction: step === 1 ? 'clockwise' : 'anticlockwise' };
}

function startDay(state) {
  const deaths = state.night.deaths;
  log(state, 'phase', 'all', { phase: 'day' });
  for (const d of deaths) log(state, 'death_cause', 'end', { seat: d.seat, cause: d.cause, from: d.from });
  const { order, direction } = speakingOrder(state, deaths.map(d => d.seat));
  const shot = deaths.find(d => d.cause === 'shot');
  log(state, 'dawn', 'all', { deaths: deaths.map(d => d.seat), shot: shot ? { from: shot.from, target: shot.seat } : null, order, direction });
  state.night = null;
  if (checkWinner(state)) return;
  setPhase(state, 'discussion', order);
}

function endDay(state) {
  if (checkWinner(state)) return;
  state.day++;
  startNight(state);
}

function checkWinner(state) {
  const wolves = living(state, s => s.role === 'wolf').length;
  const others = living(state).length - wolves;
  if (wolves && wolves < others) return false;
  state.winner = wolves ? 'wolf' : 'village';
  log(state, 'result', 'all', { winner: state.winner, roles: state.seats.map(s => s.role) });
  setPhase(state, 'over');
  return true;
}

// --- actions --------------------------------------------------------------------------------------
function actionFor(state, actor) {
  const kind = ACTION_OF[state.phase.kind];
  const base = { id: `${state.phase.id}/${actor}`, phaseId: state.phase.id, phase: state.phase.kind, actor, kind, targets: [], allowNone: false };
  if (SPEECH_LIMIT[kind]) return { ...base, maxLength: SPEECH_LIMIT[kind], allowNone: true };
  if (kind === 'wolf_kill') return { ...base, targets: living(state, s => s.role !== 'wolf') };
  if (kind === 'inspect') return { ...base, targets: living(state, s => s.id !== actor) };
  if (kind === 'potion') {
    const victim = state.potions.save ? state.night.target : null;
    const canSave = state.potions.save && victim !== null && (victim !== actor || state.day === 1);
    const poisonTargets = state.potions.poison ? living(state, s => s.id !== actor) : [];
    return { ...base, allowNone: true, victim, canSave, canPoison: poisonTargets.length > 0, targets: poisonTargets };
  }
  if (kind === 'shoot') return { ...base, allowNone: true, targets: living(state, s => s.id !== actor) };
  if (kind === 'vote') {
    const pool = state.phase.kind === 'revote' ? state.vote.candidates : living(state);
    return { ...base, allowNone: true, targets: pool.filter(id => id !== actor) };
  }
  throw new Error('No action for phase ' + state.phase.kind);
}

export function pending(state) {
  if (state.winner) return [];
  const waiting = state.phase.actors.filter(a => !(a in state.phase.responses));
  return (SIMULTANEOUS.has(state.phase.kind) ? waiting : waiting.slice(0, 1)).map(a => actionFor(state, a));
}

export function accepts(action, payload) {
  if (!payload || typeof payload !== 'object') return false;
  if (action.maxLength) return typeof payload.text === 'string' && [...payload.text.trim()].length <= action.maxLength;
  if (action.kind === 'potion') {
    if (payload.potion === 'save') return !!action.canSave;
    if (payload.potion === 'poison') return action.canPoison && action.targets.includes(payload.target);
    return payload.potion === 'none';
  }
  if (payload.target === null) return action.allowNone;
  return action.targets.includes(payload.target);
}

function canonical(action, payload) {
  if (action.maxLength) return { text: payload.text.trim() };
  if (action.kind === 'potion') return payload.potion === 'poison' ? { potion: 'poison', target: payload.target } : { potion: payload.potion };
  return { target: payload.target };
}

function live(state, action) {
  return pending(state).find(a => a.id === action?.id) || null;
}

export function validate(state, action, payload) {
  const current = live(state, action);
  return !!current && accepts(current, payload);
}

/** Returns the next state; the input is not modified. */
export function submit(state, action, payload) {
  const current = live(state, action);
  if (!current || !accepts(current, payload)) throw new Error('That action is stale, repeated or not allowed.');
  const next = structuredClone(state);
  apply(next, current, canonical(current, payload));
  return next;
}

function apply(state, action, payload) {
  state.phase.responses[action.actor] = payload;
  state.journal.push([action.id, payload]);
  if (action.maxLength) {
    const to = action.kind === 'wolf_chat' ? living(state, s => s.role === 'wolf') : 'all';
    log(state, 'speech', to, { seat: action.actor, mode: action.kind === 'wolf_chat' ? 'wolf' : action.kind === 'last_words' ? 'last' : state.phase.kind === 'runoff' ? 'runoff' : 'day', text: payload.text });
  }
  if (state.phase.actors.every(a => a in state.phase.responses)) finishPhase(state);
}

// --- resolution -----------------------------------------------------------------------------------
function tally(state) {
  const votes = state.phase.actors.map(actor => ({ from: actor, target: state.phase.responses[actor].target ?? null }));
  const counts = new Map();
  for (const { target } of votes) if (target !== null) counts.set(target, (counts.get(target) || 0) + 1);
  const top = Math.max(0, ...counts.values());
  const leaders = top ? [...counts.keys()].filter(id => counts.get(id) === top).sort((a, b) => a - b) : [];
  return { votes, leaders };
}

function finishPhase(state) {
  const kind = state.phase.kind;
  if (kind === 'wolf_chat') return setPhase(state, 'wolf_kill', living(state, s => s.role === 'wolf'));
  if (kind === 'wolf_kill') {
    const { votes, leaders } = tally(state);
    state.night.target = leaders[0] ?? null;
    log(state, 'wolf_kill', living(state, s => s.role === 'wolf'), { target: state.night.target, votes });
    return setPhase(state, 'seer', living(state, s => s.role === 'seer'));
  }
  if (kind === 'seer') {
    const actor = state.phase.actors[0];
    if (actor) {
      const target = state.phase.responses[actor].target;
      log(state, 'inspect', [actor], { seat: actor, target, wolf: seatOf(state, target).role === 'wolf' });
    }
    const witch = living(state, s => s.role === 'witch')[0];
    const usable = witch && (state.potions.poison || (state.potions.save && state.night.target !== null && (state.night.target !== witch || state.day === 1)));
    if (witch && state.potions.save) log(state, 'witch_sees', [witch], { seat: witch, target: state.night.target });
    return setPhase(state, 'witch', usable ? [witch] : []);
  }
  if (kind === 'witch') {
    const actor = state.phase.actors[0];
    if (actor) {
      const r = state.phase.responses[actor];
      if (r.potion === 'save') { state.potions.save = false; state.night.saved = true; }
      if (r.potion === 'poison') { state.potions.poison = false; state.night.poison = r.target; }
      log(state, 'potion', [actor], { seat: actor, potion: r.potion, target: r.potion === 'save' ? state.night.target : r.target ?? null });
    }
    return resolveNight(state);
  }
  if (kind === 'night_shot') {
    shoot(state, true);
    return startDay(state);
  }
  if (kind === 'discussion') {
    log(state, 'phase', 'all', { phase: 'vote' });
    return setPhase(state, 'vote', living(state));
  }
  if (kind === 'vote' || kind === 'revote') {
    const runoff = kind === 'revote';
    const { votes, leaders } = tally(state);
    log(state, 'votes', 'all', { votes, round: runoff ? 2 : 1, leaders });
    if (leaders.length > 1 && !runoff) {
      state.vote.candidates = leaders;
      const dawn = state.events.findLast(e => e.kind === 'dawn');
      const order = dawn.order.filter(id => leaders.includes(id));
      log(state, 'phase', 'all', { phase: 'runoff', candidates: leaders });
      return setPhase(state, 'runoff', order);
    }
    if (leaders.length !== 1) {
      log(state, 'banish', 'all', { seat: null });
      return endDay(state);
    }
    const banished = leaders[0];
    seatOf(state, banished).alive = false;
    state.vote.banished = banished;
    log(state, 'banish', 'all', { seat: banished });
    return setPhase(state, 'last_words', [banished]);
  }
  if (kind === 'runoff') {
    log(state, 'phase', 'all', { phase: 'revote', candidates: state.vote.candidates });
    return setPhase(state, 'revote', living(state, s => !state.vote.candidates.includes(s.id)));
  }
  if (kind === 'last_words') {
    const b = state.vote.banished;
    if (seatOf(state, b).role === 'hunter' && !state.hunterUsed) return setPhase(state, 'day_shot', [b]);
    return endDay(state);
  }
  if (kind === 'day_shot') {
    shoot(state, false);
    return endDay(state);
  }
  throw new Error('Cannot resolve phase ' + kind);
}

function resolveNight(state) {
  const { target, saved, poison } = state.night;
  const deaths = new Map();
  if (target !== null && !saved) deaths.set(target, 'wolves');
  if (poison !== null) deaths.set(poison, 'poison');   // poison wins if both hit the same seat
  for (const [seat, cause] of [...deaths].sort((a, b) => a[0] - b[0])) {
    seatOf(state, seat).alive = false;
    state.night.deaths.push({ seat, cause });
  }
  const hunter = state.night.deaths.find(d => d.cause === 'wolves' && seatOf(state, d.seat).role === 'hunter');
  if (hunter && !state.hunterUsed) return setPhase(state, 'night_shot', [hunter.seat]);
  return startDay(state);
}

function shoot(state, atNight) {
  const actor = state.phase.actors[0];
  const target = state.phase.responses[actor].target;
  state.hunterUsed = true;
  if (target === null) { log(state, 'shot', [actor], { seat: actor, target: null }); return; }
  seatOf(state, target).alive = false;
  if (atNight) state.night.deaths.push({ seat: target, cause: 'shot', from: actor });
  else log(state, 'shot', 'all', { seat: actor, target });
}

// --- saves ----------------------------------------------------------------------------------------
export function saveData(state) {
  return { v: state.v, seed: state.seed, size: state.size, humanSeat: state.humanSeat, humanRole: state.humanRole, journal: state.journal };
}

export function restore(data) {
  if (!data || data.v !== 1 || !Array.isArray(data.journal)) throw new Error('This save is from another version.');
  const state = newGame({ size: data.size, humanSeat: data.humanSeat, humanRole: data.humanRole, seed: data.seed });
  for (const [id, payload] of data.journal) {
    const action = pending(state).find(a => a.id === id);
    if (!action || !accepts(action, payload)) throw new Error('The save contains an invalid action.');
    apply(state, action, canonical(action, payload));
  }
  return state;
}

// --- what a seat may see ----------------------------------------------------------------------------
export function canSee(event, viewer) {
  if (viewer === 'all-cards') return true;
  if (event.to === 'all') return true;
  if (event.to === 'end') return false;
  return viewer !== null && Array.isArray(event.to) && event.to.includes(viewer);
}

export function visibleEvents(state, viewer) {
  const over = !!state.winner;
  return state.events.filter(e => canSee(e, viewer) || (over && e.to === 'end'));
}

/** What `viewer` (a seat id) privately knows about other seats' roles. */
export function knowledge(state, viewer) {
  const me = seatOf(state, viewer);
  const known = { [viewer]: me.role };
  if (me.role === 'wolf') for (const s of state.seats) if (s.role === 'wolf') known[s.id] = 'wolf';
  return known;
}
