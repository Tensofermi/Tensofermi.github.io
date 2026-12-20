// Rule-based players. They read the same events a seat can see, keep a suspicion score with the
// reasons behind it, and say only things that follow from the game so far.
import { living, seatOf, visibleEvents, shuffle } from './engine.mjs';
import { label as baseLabel } from './narrate.mjs';

// Bots talk about the human seat as “#n”, never “you”.
const label = (cast, id) => baseLabel(cast, id, { you: false });

// --- reading speeches -----------------------------------------------------------------------------
const ROLE_WORDS = 'seer|witch|hunter|villager|wolf';
const CLAIM = new RegExp(String.raw`\bI(?:'m|’m| am)\s+(?:the\s+|a\s+)?(${ROLE_WORDS})\b`, 'i');
const NOT_WOLF = /\bnot (?:a |the )?(?:wolf|werewolf)\b|\b(?:good|clear(?:ed)?|innocent|village(?:r)?)\b/i;
const WOLF = /\b(?:wolf|wolves|werewolf)\b/i;
const ACCUSE = /\b(?:suspect|suspicious|sus|vote(?: for)?|banish|lying|liar|fake|scum)\b/i;
const DEFEND = /\b(?:trust|believe|clear(?:ed)?|innocent|town)\b/i;

export function seatRefs(text, cast) {
  const ids = new Set();
  for (const m of text.matchAll(/#\s?(\d{1,2})\b/g)) ids.add(Number(m[1]));
  cast.forEach((p, i) => {
    if (p.name !== 'You' && new RegExp(`\\b${p.name}\\b`, 'i').test(text)) ids.add(i + 1);
  });
  return [...ids].filter(id => id >= 1 && id <= cast.length);
}

/** Extract a role claim, reported checks, accusations and defences from one speech. */
export function readSpeech(text, cast, speaker) {
  const out = { claim: null, checks: [], accuse: [], defend: [] };
  const claim = CLAIM.exec(text);
  if (claim && !/\bnot\b/i.test(text.slice(Math.max(0, claim.index - 8), claim.index + claim[0].length))) out.claim = claim[1].toLowerCase();
  for (const sentence of text.split(/(?<=[.!?;])\s+|\n+/)) {
    const refs = seatRefs(sentence, cast).filter(id => id !== speaker);
    if (!refs.length) continue;
    const checked = /\b(?:check(?:ed)?|inspect(?:ed)?|looked at|saw)\b/i.test(sentence);
    if (checked) {
      const wolf = WOLF.test(sentence) && !/\bnot (?:a |the )?(?:wolf|werewolf)\b/i.test(sentence);
      const good = !wolf && NOT_WOLF.test(sentence);
      if (wolf || good) for (const id of refs) out.checks.push({ target: id, wolf });
    }
    if (ACCUSE.test(sentence) || (WOLF.test(sentence) && !NOT_WOLF.test(sentence))) out.accuse.push(...refs);
    else if (DEFEND.test(sentence)) out.defend.push(...refs);
  }
  return out;
}

// --- the table as one seat sees it ----------------------------------------------------------------
export function readTable(state, cast, viewer) {
  const events = visibleEvents(state, viewer);
  const t = {
    claims: {}, reports: {}, accusations: {}, defences: {}, votes: [], myChecks: [], witchSaw: [], deaths: [], banished: [],
    spokenToday: new Set(),
  };
  for (const e of events) {
    if (e.kind === 'speech' && e.mode !== 'wolf') {
      if (e.day === state.day) t.spokenToday.add(e.seat);
      const r = readSpeech(e.text, cast, e.seat);
      if (r.claim) t.claims[e.seat] = r.claim;
      if (r.checks.length && (r.claim === 'seer' || t.claims[e.seat] === 'seer')) {
        t.claims[e.seat] = 'seer';
        const list = (t.reports[e.seat] ||= []);
        for (const c of r.checks) if (!list.some(x => x.target === c.target)) list.push(c);
      }
      for (const id of r.accuse) (t.accusations[id] ||= []).push(e.seat);
      for (const id of r.defend) (t.defences[id] ||= []).push(e.seat);
    }
    if (e.kind === 'votes') t.votes.push(e);
    if (e.kind === 'inspect') t.myChecks.push({ target: e.target, wolf: e.wolf, day: e.day });
    if (e.kind === 'witch_sees') t.witchSaw.push({ target: e.target, day: e.day });
    if (e.kind === 'dawn') t.deaths.push(...e.deaths);
    if (e.kind === 'banish' && e.seat !== null) t.banished.push(e.seat);
  }
  return t;
}

/** Suspicion (higher = more wolf-like) for each living seat, with the strongest reason. */
export function suspicion(state, cast, viewer, table = readTable(state, cast, viewer), { asVillager = false } = {}) {
  const me = viewer ? seatOf(state, viewer) : null;
  const score = {};
  const why = {};
  const add = (id, v, reason) => {
    score[id] = (score[id] || 0) + v;
    if (!why[id] || Math.abs(v) > why[id].w) why[id] = { w: Math.abs(v), reason, sign: Math.sign(v) };
  };
  for (const id of living(state)) score[id] = 0;
  const seerClaims = Object.entries(table.claims).filter(([, r]) => r === 'seer').map(([id]) => Number(id));
  const realSeer = me?.role === 'seer' && !asVillager;
  for (const claimant of seerClaims) {
    if (claimant === viewer) continue;
    if (realSeer) { add(claimant, 9, 'is claiming my role — I am the real seer'); continue; }
    const contested = seerClaims.length > 1;
    const killedAtNight = table.deaths.includes(claimant);
    if (contested && !killedAtNight) add(claimant, 1.2, 'is in a seer counter-claim');
    if (contested && killedAtNight) add(claimant, -2, 'claimed seer and was killed at night');
    const weight = killedAtNight ? 5 : contested ? 1.4 : 4;
    for (const c of table.reports[claimant] || []) {
      if (c.target === viewer) {
        if (c.wolf && me?.role !== 'wolf') add(claimant, 6, `called me a wolf, and I know I am not`);
        continue;
      }
      add(c.target, c.wolf ? weight : -weight * 0.7, c.wolf ? `was named a wolf by seer claim ${label(cast, claimant)}` : `was cleared by seer claim ${label(cast, claimant)}`);
    }
  }
  if (realSeer) for (const c of table.myChecks) add(c.target, c.wolf ? 20 : -20, c.wolf ? 'is a wolf by my own check' : 'is good by my own check');
  if (me?.role === 'witch' && !asVillager) for (const w of table.witchSaw) if (w.target !== viewer) add(w.target, -2, 'was the wolves’ target, so probably good');
  for (const [id, by] of Object.entries(table.accusations)) {
    const others = by.filter(x => x !== Number(id));
    if (others.length) add(Number(id), Math.min(1.5, 0.35 * others.length), `has been accused by ${others.length} player${others.length > 1 ? 's' : ''}`);
  }
  for (const [id, by] of Object.entries(table.defences)) add(Number(id), -Math.min(0.8, 0.2 * by.length), 'has been vouched for');
  // Votes against seats a trusted seer cleared look bad; so does voting a seer claimant.
  const trusted = seerClaims.length === 1 ? seerClaims[0] : null;
  const cleared = new Set((trusted && table.reports[trusted] || []).filter(c => !c.wolf).map(c => c.target));
  const calledWolves = new Set((trusted && table.reports[trusted] || []).filter(c => c.wolf).map(c => c.target));
  for (const round of table.votes) {
    const called = round.votes.some(v => calledWolves.has(v.target)) ? round.votes.find(v => calledWolves.has(v.target)).target : null;
    for (const { from, target } of round.votes) {
      if (called && target !== called && from !== called && from !== trusted) add(from, 0.9, `did not vote ${label(cast, called)}, the seer’s wolf call, on day ${round.day}`);
      if (target !== null && cleared.has(target)) add(from, 0.8, `voted against ${label(cast, target)}, whom the seer cleared`);
      if (target !== null && target === trusted) add(from, 1, `voted against the seer claim ${label(cast, trusted)}`);
    }
  }
  return { score, why };
}

// --- small helpers -------------------------------------------------------------------------------
function rngFor(state, viewer, salt) {
  let s = (state.seed ^ Math.imul(viewer || 99, 0x9e3779b1) ^ Math.imul(state.serial + salt, 0x85ebca6b)) >>> 0;
  return () => { s = (Math.imul(s ^ (s >>> 15), 0x2c1b3c6d) + 0x6d2b79f5) >>> 0; return s / 2 ** 32; };
}

function ranked(scores, ids, rnd) {
  return ids.map(id => ({ id, v: (scores[id] || 0) + rnd() * 0.3 })).sort((a, b) => b.v - a.v);
}

const pick = (rnd, items) => items[Math.floor(rnd() * items.length)];
const you = (cast, id) => label(cast, id, { you: false });

// --- decisions -------------------------------------------------------------------------------------
function wolfTarget(state, cast, viewer, table) {
  // Shared by every wolf so the pack agrees: claimed seer, then claimed witch, then whoever has
  // accused a wolf the most, then the lowest-suspicion (most trusted) good player.
  const goods = living(state, s => s.role !== 'wolf');
  const wolves = new Set(living(state, s => s.role === 'wolf'));
  for (const role of ['seer', 'witch', 'hunter']) {
    const claimed = goods.find(id => table.claims[id] === role);
    if (claimed && role !== 'hunter') return { target: claimed, reason: `${you(cast, claimed)} claimed ${role}` };
  }
  let best = null;
  for (const id of goods) {
    const hits = Object.entries(table.accusations).filter(([t, by]) => wolves.has(Number(t)) && by.includes(id)).length;
    if (hits && (!best || hits > best.hits)) best = { id, hits };
  }
  if (best) return { target: best.id, reason: `${you(cast, best.id)} keeps pointing at us` };
  const { score } = suspicion(state, cast, null, table, { asVillager: true });
  const rnd = rngFor({ ...state, serial: 0 }, 0, 7);   // same draw for every wolf, all night
  const trusted = ranked(Object.fromEntries(goods.map(id => [id, -(score[id] || 0)])), goods, rnd)[0].id;
  return { target: trusted, reason: `${you(cast, trusted)} looks trusted by the table` };
}

export function botDecide(state, cast, action) {
  const viewer = action.actor;
  const me = seatOf(state, viewer);
  const table = readTable(state, cast, viewer);
  const rnd = rngFor(state, viewer, 1);
  const wolves = new Set(living(state, s => s.role === 'wolf'));
  const { score, why } = suspicion(state, cast, viewer, table);

  if (action.kind === 'wolf_kill') {
    const { target, reason } = wolfTarget(state, cast, viewer, table);
    return { payload: { target: action.targets.includes(target) ? target : action.targets[0] }, notes: reason };
  }
  if (action.kind === 'inspect') {
    const done = new Set(table.myChecks.map(c => c.target));
    const options = action.targets.filter(id => !done.has(id));
    const pool = options.length ? options : action.targets;
    const top = ranked(score, pool, rnd)[0].id;
    return { payload: { target: top }, notes: why[top] ? `${you(cast, top)} ${why[top].reason}.` : `No information on ${you(cast, top)} yet.` };
  }
  if (action.kind === 'potion') {
    const victim = action.victim;
    if (action.canSave && victim !== null && (state.day === 1 || table.claims[victim] === 'seer' || rnd() < 0.35)) {
      return { payload: { potion: 'save' }, notes: `Saving ${you(cast, victim)}${table.claims[victim] === 'seer' ? ', the claimed seer' : ''}.` };
    }
    if (action.canPoison && state.day > 1) {
      const top = ranked(score, action.targets, rnd)[0];
      if (top.v >= 3.5) return { payload: { potion: 'poison', target: top.id }, notes: `Poisoning ${you(cast, top.id)}: ${why[top.id]?.reason}.` };
    }
    return { payload: { potion: 'none' }, notes: 'Keeping the potions.' };
  }
  if (action.kind === 'shoot') {
    const pool = me.role === 'wolf' ? action.targets.filter(id => !wolves.has(id)) : action.targets;
    const top = ranked(score, pool, rnd)[0];
    if (!top || (me.role !== 'wolf' && top.v < 1)) return { payload: { target: null }, notes: 'Not sure enough to shoot.' };
    return { payload: { target: top.id }, notes: `Shooting ${you(cast, top.id)}: ${why[top.id]?.reason || 'top suspect'}.` };
  }
  if (action.kind === 'vote') {
    const pool = action.targets;
    if (me.role === 'wolf') {
      const nonWolves = pool.filter(id => !wolves.has(id));
      const village = suspicion(state, cast, null, table, { asVillager: true }).score;
      if (nonWolves.length) {
        const top = ranked(village, nonWolves, rnd)[0].id;
        return { payload: { target: top }, notes: `Voting with the table's lean: ${you(cast, top)}.` };
      }
    }
    const top = ranked(score, pool, rnd)[0];
    if (!top) return { payload: { target: null }, notes: 'No one to vote for.' };
    return { payload: { target: top.id }, notes: why[top.id] ? `${you(cast, top.id)} ${why[top.id].reason}.` : `Weak read on ${you(cast, top.id)}.` };
  }
  return { payload: { text: botSpeech(state, cast, action, table, score, why, rnd) }, notes: '' };
}

// --- speeches -------------------------------------------------------------------------------------
function checksLine(cast, checks) {
  return checks.map(c => `night ${c.day} I checked ${you(cast, c.target)}: ${c.wolf ? 'wolf' : 'good'}`).join('; ');
}

function suspectLine(cast, state, viewer, score, why, rnd, exclude = new Set(), min = 0.3) {
  const pool = living(state, s => s.id !== viewer && !exclude.has(s.id));
  const top = ranked(score, pool, rnd)[0];
  if (!top || top.v < min) return null;
  const reason = why[top.id]?.sign > 0 ? why[top.id].reason : 'has said little that I can check';
  return { id: top.id, text: `${you(cast, top.id)}, who ${reason}` };
}

function botSpeech(state, cast, action, table, score, why, rnd) {
  const viewer = action.actor;
  const me = seatOf(state, viewer);
  const wolves = living(state, s => s.role === 'wolf');
  const mates = wolves.filter(id => id !== viewer);

  if (action.kind === 'wolf_chat') {
    const { target, reason } = wolfTarget(state, cast, viewer, table);
    const lines = [`Tonight let's take ${you(cast, target)} — ${reason}.`];
    if (state.day > 1 && mates.length) lines.push(pick(rnd, ['Tomorrow I will stay quiet and follow the vote.', 'I will push a villager tomorrow; do not defend me too hard.', 'Spread your votes so we do not look like a block.']));
    return lines.join(' ');
  }

  const realSeer = me.role === 'seer';
  const foundWolf = table.myChecks.find(c => c.wolf && seatOf(state, c.target).alive);
  const someoneClaimedSeer = Object.entries(table.claims).some(([id, r]) => r === 'seer' && Number(id) !== viewer);

  if (action.kind === 'last_words') {
    if (realSeer && table.myChecks.length) return `I was the seer. ${capital(checksLine(cast, table.myChecks))}. Believe that, whatever happens next.`;
    if (me.role === 'witch') {
      const s = suspectLine(cast, state, viewer, score, why, rnd);
      const seen = table.witchSaw.filter(w => w.target !== viewer);
      const saw = seen.length ? ` The wolves went for ${seen.map(w => you(cast, w.target)).join(', ')}, so trust them.` : '';
      return `I was the witch.${saw}${s ? ` Look hard at ${s.text}.` : ''}`;
    }
    if (me.role === 'wolf') {
      const s = suspectLine(cast, state, viewer, suspicion(state, cast, null, table, { asVillager: true }).score, why, rnd, new Set(wolves));
      return `You banished a villager. ${s ? `Next time look at ${you(cast, s.id)}.` : 'Good luck.'}`;
    }
    const s = suspectLine(cast, state, viewer, score, why, rnd);
    return `I was a ${me.role === 'hunter' ? 'hunter' : 'villager'}. ${s ? `My strongest read is ${s.text}.` : 'I never got a clear read.'}`;
  }

  if (action.phase === 'runoff') {
    const s = suspectLine(cast, state, viewer, score, why, rnd, new Set([viewer, ...(me.role === 'wolf' ? wolves : [])]));
    const claim = realSeer && table.myChecks.length ? ` I am the seer: ${checksLine(cast, table.myChecks)}.` : '';
    return `I am not a wolf.${claim} ${s ? `If you want a wolf, look at ${s.text}.` : 'Banishing me helps nobody but the wolves.'}`.trim();
  }

  // Day discussion.
  const parts = [];
  const firstToday = table.spokenToday.size === 0;
  if (firstToday && state.day === 1) {
    const dawn = state.events.findLast(e => e.kind === 'dawn');
    parts.push(dawn?.deaths.length ? `We lost ${dawn.deaths.map(id => you(cast, id)).join(' and ')} last night.` : 'A quiet first night — maybe the witch saved someone.');
  }
  if (realSeer && (foundWolf || state.day >= 2 || someoneClaimedSeer)) {
    parts.push(`I'm the seer. ${capital(checksLine(cast, table.myChecks))}.`);
    if (foundWolf) parts.push(`Vote ${you(cast, foundWolf.target)} today.`);
    else if (someoneClaimedSeer) parts.push('Anyone else claiming seer is lying.');
    return parts.join(' ');
  }
  if (me.role === 'wolf') {
    const accusedMe = Object.entries(table.reports).find(([seer, list]) => list.some(c => c.target === viewer && c.wolf));
    if (accusedMe && rnd() < 0.6) {
      const fake = living(state, s => s.id !== viewer && !wolves.includes(s.id) && s.id !== Number(accusedMe[0]));
      const cleared = pick(rnd, fake);
      return `${you(cast, Number(accusedMe[0]))} is a fake seer. I'm the seer: I checked ${you(cast, cleared)} and they are good, and I'm checking ${you(cast, Number(accusedMe[0]))} next. Vote the liar.`;
    }
    const village = suspicion(state, cast, null, table, { asVillager: true }).score;
    const s = suspectLine(cast, state, viewer, village, why, rnd, new Set(wolves), state.day === 1 ? 0.3 : -Infinity);
    parts.push(s ? pick(rnd, [`My read is ${s.text}.`, `I would look at ${s.text}.`]) : 'Nothing solid yet; I would like to hear more from the quiet seats.');
    return parts.join(' ');
  }
  let s = suspectLine(cast, state, viewer, score, why, rnd);
  const seerClaims = Object.entries(table.claims).filter(([, r]) => r === 'seer').map(([id]) => Number(id));
  if (seerClaims.length === 1 && seerClaims[0] !== viewer) {
    const reports = table.reports[seerClaims[0]] || [];
    const wolf = reports.find(c => c.wolf && seatOf(state, c.target).alive);
    const seer = you(cast, seerClaims[0]);
    const dead = !seatOf(state, seerClaims[0]).alive;
    if (wolf && s?.id === wolf.target) s = null;
    if (wolf) parts.push(pick(rnd, [`I believe ${seer}; ${you(cast, wolf.target)} gets my vote unless someone counter-claims.`, `${seer}'s check on ${you(cast, wolf.target)} is the best information we have. I'm voting it.`]));
    else if (dead && !table.spokenToday.has(viewer) && rnd() < 0.5) parts.push(pick(rnd, [`${seer} claimed seer and the wolves killed them — that claim looks real.`, `The wolves took ${seer} right after the seer claim. I trust those checks.`]));
  } else if (seerClaims.length > 1) {
    parts.push(`We have ${seerClaims.length} seer claims (${seerClaims.map(id => you(cast, id)).join(', ')}); one of them is a wolf.`);
  }
  if (s) parts.push(pick(rnd, [`My vote leans to ${s.text}.`, `My suspect is ${s.text}.`, `Look at ${s.text}. That is my vote unless I hear a good answer.`]));
  else if (!parts.length) parts.push(pick(rnd, ['I have no strong read yet. Seer, if you found anything, now is the time.', 'Nothing stands out to me yet; I will decide on the vote after the last speeches.']));
  const vouch = table.witchSaw.filter(w => w.target !== viewer && seatOf(state, w.target).alive).at(-1);
  if (me.role === 'witch' && state.day > 1 && vouch && rnd() < 0.4) parts.push(`I have private reasons to trust ${you(cast, vouch.target)}.`);
  return parts.join(' ');
}

const capital = s => s.charAt(0).toUpperCase() + s.slice(1);

export { shuffle };
