// Rule-based players. They read the same events a seat can see, keep a suspicion score with the
// reasons behind it, and say only things that follow from the game so far. They read and speak Chinese
// (English claims such as "I am the seer" are still understood).
import { living, seatOf, visibleEvents, shuffle } from './engine.mjs';
import { label as baseLabel } from './narrate.mjs';

// Bots talk about the human seat as “1号”, never “你”.
const you = (cast, id) => baseLabel(cast, id, { you: false });

// --- reading speeches -----------------------------------------------------------------------------
const ROLE_OF = { 预言家: 'seer', 女巫: 'witch', 猎人: 'hunter', 村民: 'villager', 平民: 'villager', 民: 'villager', 狼人: 'wolf', 狼: 'wolf',
  seer: 'seer', witch: 'witch', hunter: 'hunter', villager: 'villager', wolf: 'wolf' };
const CLAIM_ZH = /(?:我|本人)(?:是|就是|才是|跳|起跳|报|亮)(?:真的?|一张|一个|个|身份)?(预言家|女巫|猎人|村民|平民|狼人|狼|民)/;
const CLAIM_EN = /\bI(?:'m|’m| am)\s+(?:the\s+|a\s+)?(seer|witch|hunter|villager|wolf)\b/i;
const CHECK = /查验|验了|查了|验的|查的|验出|查出|金水|查杀|\b(?:check(?:ed)?|inspect(?:ed)?)\b/i;
const GOOD = /金水|好人|不是狼|是好的|是民|\bnot (?:a |the )?wolf\b|\bgood\b|\bclear(?:ed)?\b/i;
const WOLF = /查杀|是狼|狼人|铁狼|\bwolf\b|\bwerewolf\b/i;
const NOT_WOLF = /不是狼|\bnot (?:a |the )?wolf\b/i;
const ACCUSE = /怀疑|可疑|投给?|出掉|放逐|踩|撒谎|说谎|悍跳|假预言家|假跳|狼面|像狼|是狼|铁狼|票出|\b(?:suspect|suspicious|vote|banish|lying|liar|fake)\b/i;
const NOT_ACCUSE = /别投|不要投|不投|不是狼|不怀疑/;
const DEFEND = /相信|信任|好人|金水|保|站边|清白|认好|\b(?:trust|believe|innocent)\b/i;

export function seatRefs(text, cast) {
  const ids = new Set();
  for (const m of text.matchAll(/(\d{1,2})\s*号/g)) ids.add(Number(m[1]));
  for (const m of text.matchAll(/[#＃]\s?(\d{1,2})/g)) ids.add(Number(m[1]));
  cast.forEach((p, i) => { if (!p.human && text.includes(p.name)) ids.add(i + 1); });
  return [...ids].filter(id => id >= 1 && id <= cast.length);
}

/** Extract a role claim, reported checks, accusations and defences from one speech. */
export function readSpeech(text, cast, speaker) {
  const out = { claim: null, checks: [], accuse: [], defend: [] };
  const zh = CLAIM_ZH.exec(text);
  const en = zh ? null : CLAIM_EN.exec(text);
  if (zh) out.claim = ROLE_OF[zh[1]];
  else if (en && !/\bnot\b/i.test(text.slice(Math.max(0, en.index - 8), en.index + en[0].length))) out.claim = ROLE_OF[en[1].toLowerCase()];
  for (const sentence of text.split(/(?<=[。！？；!?;])\s*|(?<=\.)\s+|\n+/)) {
    const refs = seatRefs(sentence, cast).filter(id => id !== speaker);
    if (!refs.length) continue;
    if (CHECK.test(sentence)) {
      const good = GOOD.test(sentence) && !/查杀/.test(sentence);
      const wolf = !good && WOLF.test(sentence) && !NOT_WOLF.test(sentence);
      if (wolf || good) for (const id of refs) out.checks.push({ target: id, wolf });
    }
    if ((ACCUSE.test(sentence) || (WOLF.test(sentence) && !NOT_WOLF.test(sentence))) && !NOT_ACCUSE.test(sentence)) out.accuse.push(...refs);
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
    if (realSeer) { add(claimant, 9, '跳了预言家，可我才是真预言家'); continue; }
    const contested = seerClaims.length > 1;
    const killedAtNight = table.deaths.includes(claimant);
    if (contested && !killedAtNight) add(claimant, 1.2, '在预言家对跳里');
    if (contested && killedAtNight) add(claimant, -2, '跳了预言家后当晚被刀');
    const weight = killedAtNight ? 5 : contested ? 1.4 : 4;
    for (const c of table.reports[claimant] || []) {
      if (c.target === viewer) {
        if (c.wolf && me?.role !== 'wolf') add(claimant, 6, '给我发了查杀，可我知道自己不是狼');
        continue;
      }
      add(c.target, c.wolf ? weight : -weight * 0.7, c.wolf ? `被预言家${you(cast, claimant)}报了查杀` : `是预言家${you(cast, claimant)}的金水`);
    }
  }
  if (realSeer) for (const c of table.myChecks) add(c.target, c.wolf ? 20 : -20, c.wolf ? '是我亲手验出的狼' : '是我验过的好人');
  if (me?.role === 'witch' && !asVillager) for (const w of table.witchSaw) if (w.target !== viewer) add(w.target, -2, '是狼人刀过的人，大概率是好人');
  for (const [id, by] of Object.entries(table.accusations)) {
    const others = by.filter(x => x !== Number(id));
    if (others.length) add(Number(id), Math.min(1.5, 0.35 * others.length), `被 ${others.length} 位玩家点过名`);
  }
  for (const [id, by] of Object.entries(table.defences)) add(Number(id), -Math.min(0.8, 0.2 * by.length), '有人替他担保过');
  // Votes against seats a trusted seer cleared look bad; so does voting a seer claimant.
  const trusted = seerClaims.length === 1 ? seerClaims[0] : null;
  const cleared = new Set((trusted && table.reports[trusted] || []).filter(c => !c.wolf).map(c => c.target));
  const calledWolves = new Set((trusted && table.reports[trusted] || []).filter(c => c.wolf).map(c => c.target));
  for (const round of table.votes) {
    const called = round.votes.some(v => calledWolves.has(v.target)) ? round.votes.find(v => calledWolves.has(v.target)).target : null;
    for (const { from, target } of round.votes) {
      if (called && target !== called && from !== called && from !== trusted) add(from, 0.9, `第 ${round.day} 天没投预言家查杀的${you(cast, called)}`);
      if (target !== null && cleared.has(target)) add(from, 0.8, `投了预言家的金水${you(cast, target)}`);
      if (target !== null && target === trusted) add(from, 1, `投了跳预言家的${you(cast, trusted)}`);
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
const ROLE_ZH = { seer: '预言家', witch: '女巫', hunter: '猎人' };

// --- decisions -------------------------------------------------------------------------------------
function wolfTarget(state, cast, viewer, table) {
  // Shared by every wolf so the pack agrees: claimed seer, then claimed witch, then whoever has
  // accused a wolf the most, then the lowest-suspicion (most trusted) good player.
  const goods = living(state, s => s.role !== 'wolf');
  const wolves = new Set(living(state, s => s.role === 'wolf'));
  for (const role of ['seer', 'witch']) {
    const claimed = goods.find(id => table.claims[id] === role);
    if (claimed) return { target: claimed, reason: `${you(cast, claimed)}跳了${ROLE_ZH[role]}` };
  }
  let best = null;
  for (const id of goods) {
    const hits = Object.entries(table.accusations).filter(([t, by]) => wolves.has(Number(t)) && by.includes(id)).length;
    if (hits && (!best || hits > best.hits)) best = { id, hits };
  }
  if (best) return { target: best.id, reason: `${you(cast, best.id)}一直在踩我们` };
  const { score } = suspicion(state, cast, null, table, { asVillager: true });
  const rnd = rngFor({ ...state, serial: 0 }, 0, 7);   // same draw for every wolf, all night
  const trusted = ranked(Object.fromEntries(goods.map(id => [id, -(score[id] || 0)])), goods, rnd)[0].id;
  return { target: trusted, reason: `${you(cast, trusted)}看起来最被大家信任` };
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
    return { payload: { target: action.targets.includes(target) ? target : action.targets[0] }, notes: reason + '。' };
  }
  if (action.kind === 'inspect') {
    const done = new Set(table.myChecks.map(c => c.target));
    const options = action.targets.filter(id => !done.has(id));
    const pool = options.length ? options : action.targets;
    const top = ranked(score, pool, rnd)[0].id;
    return { payload: { target: top }, notes: why[top] ? `${you(cast, top)}${why[top].reason}。` : `还没有关于${you(cast, top)}的信息。` };
  }
  if (action.kind === 'potion') {
    const victim = action.victim;
    if (action.canSave && victim !== null && (state.day === 1 || table.claims[victim] === 'seer' || rnd() < 0.35)) {
      return { payload: { potion: 'save' }, notes: `救${you(cast, victim)}${table.claims[victim] === 'seer' ? '，他跳了预言家' : ''}。` };
    }
    if (action.canPoison && state.day > 1) {
      const top = ranked(score, action.targets, rnd)[0];
      if (top.v >= 3.5) return { payload: { potion: 'poison', target: top.id }, notes: `毒${you(cast, top.id)}：${why[top.id]?.reason}。` };
    }
    return { payload: { potion: 'none' }, notes: '药先留着。' };
  }
  if (action.kind === 'shoot') {
    const pool = me.role === 'wolf' ? action.targets.filter(id => !wolves.has(id)) : action.targets;
    const top = ranked(score, pool, rnd)[0];
    if (!top || (me.role !== 'wolf' && top.v < 1)) return { payload: { target: null }, notes: '没有足够把握，不开枪。' };
    return { payload: { target: top.id }, notes: `带走${you(cast, top.id)}：${why[top.id]?.reason || '嫌疑最大'}。` };
  }
  if (action.kind === 'vote') {
    const pool = action.targets;
    if (me.role === 'wolf') {
      const nonWolves = pool.filter(id => !wolves.has(id));
      const village = suspicion(state, cast, null, table, { asVillager: true }).score;
      if (nonWolves.length) {
        const top = ranked(village, nonWolves, rnd)[0].id;
        return { payload: { target: top }, notes: `跟着场上的风向投${you(cast, top)}。` };
      }
    }
    const top = ranked(score, pool, rnd)[0];
    if (!top) return { payload: { target: null }, notes: '没有可投的人。' };
    return { payload: { target: top.id }, notes: why[top.id] ? `${you(cast, top.id)}${why[top.id].reason}。` : `对${you(cast, top.id)}只是弱怀疑。` };
  }
  return { payload: { text: botSpeech(state, cast, action, table, score, why, rnd) }, notes: '' };
}

// --- speeches -------------------------------------------------------------------------------------
function checksLine(cast, checks) {
  return checks.map(c => `第 ${c.day} 夜验了${you(cast, c.target)}，${c.wolf ? '是查杀' : '是金水'}`).join('；');
}

function suspectLine(cast, state, viewer, score, why, rnd, exclude = new Set(), min = 0.3) {
  const pool = living(state, s => s.id !== viewer && !exclude.has(s.id));
  const top = ranked(score, pool, rnd)[0];
  if (!top || top.v < min) return null;
  const reason = why[top.id]?.sign > 0 ? why[top.id].reason : '到现在没说出什么能验证的东西';
  return { id: top.id, text: `${you(cast, top.id)}，他${reason}` };
}

function botSpeech(state, cast, action, table, score, why, rnd) {
  const viewer = action.actor;
  const me = seatOf(state, viewer);
  const wolves = living(state, s => s.role === 'wolf');
  const mates = wolves.filter(id => id !== viewer);

  if (action.kind === 'wolf_chat') {
    const { target, reason } = wolfTarget(state, cast, viewer, table);
    const spoke = state.events.some(e => e.kind === 'speech' && e.mode === 'wolf' && e.day === state.day);
    const lines = [spoke
      ? pick(rnd, [`同意，刀${you(cast, target)}。`, `我也选${you(cast, target)}。`, `没问题，就${you(cast, target)}。`])
      : `今晚刀${you(cast, target)}吧，${reason}。`];
    if (state.day > 1 && mates.length) lines.push(pick(rnd, ['明天我少说话，跟票就行。', '明天我去踩一个好人，你们别替我辩护得太用力。', '投票分散一点，别让人看出我们是一伙的。']));
    return lines.join('');
  }

  const realSeer = me.role === 'seer';
  const foundWolf = table.myChecks.find(c => c.wolf && seatOf(state, c.target).alive);
  const someoneClaimedSeer = Object.entries(table.claims).some(([id, r]) => r === 'seer' && Number(id) !== viewer);

  if (action.kind === 'last_words') {
    if (realSeer && table.myChecks.length) return `我是预言家。${checksLine(cast, table.myChecks)}。不管接下来发生什么，请相信这些结果。`;
    if (me.role === 'witch') {
      const s = suspectLine(cast, state, viewer, score, why, rnd);
      const seen = table.witchSaw.filter(w => w.target !== viewer);
      const saw = seen.length ? `狼人刀过 ${seen.map(w => you(cast, w.target)).join('、')}，他们可以信。` : '';
      return `我是女巫。${saw}${s ? `重点看${s.text}。` : ''}`;
    }
    if (me.role === 'wolf') {
      const s = suspectLine(cast, state, viewer, suspicion(state, cast, null, table, { asVillager: true }).score, why, rnd, new Set(wolves));
      return `你们放逐了一个好人。${s ? `下一轮看看${you(cast, s.id)}。` : '祝你们好运。'}`;
    }
    const s = suspectLine(cast, state, viewer, score, why, rnd);
    return `我是${me.role === 'hunter' ? '猎人' : '村民'}。${s ? `我最怀疑的是${s.text}。` : '我一直没找到明确的狼。'}`;
  }

  if (action.phase === 'runoff') {
    const s = suspectLine(cast, state, viewer, score, why, rnd, new Set([viewer, ...(me.role === 'wolf' ? wolves : [])]));
    const claim = realSeer && table.myChecks.length ? `我是预言家：${checksLine(cast, table.myChecks)}。` : '';
    return `我不是狼。${claim}${s ? `要找狼，请看${s.text}。` : '把我放逐出去，只对狼人有好处。'}`;
  }

  // Day discussion.
  const parts = [];
  const firstToday = table.spokenToday.size === 0;
  if (firstToday && state.day === 1) {
    const dawn = state.events.findLast(e => e.kind === 'dawn');
    parts.push(dawn?.deaths.length ? `昨晚我们失去了 ${dawn.deaths.map(id => you(cast, id)).join('和')}。` : '第一晚是平安夜，女巫可能救了人。');
  }
  if (realSeer && (foundWolf || state.day >= 2 || someoneClaimedSeer || (table.myChecks.length && rnd() < 0.35))) {
    parts.push(`我是预言家。${checksLine(cast, table.myChecks)}。`);
    if (foundWolf) parts.push(`今天出${you(cast, foundWolf.target)}。`);
    else if (someoneClaimedSeer) parts.push('其他跳预言家的都是假的。');
    return parts.join('');
  }
  if (me.role === 'wolf') {
    const accusedMe = Object.entries(table.reports).find(([, list]) => list.some(c => c.target === viewer && c.wolf));
    if (accusedMe && rnd() < 0.6) {
      const fake = living(state, s => s.id !== viewer && !wolves.includes(s.id) && s.id !== Number(accusedMe[0]));
      const cleared = pick(rnd, fake);
      return `${you(cast, Number(accusedMe[0]))}是悍跳的假预言家。我才是预言家：我验了${you(cast, cleared)}，是金水，今晚我去验${you(cast, Number(accusedMe[0]))}。把这个骗子投出去。`;
    }
    const village = suspicion(state, cast, null, table, { asVillager: true }).score;
    const s = suspectLine(cast, state, viewer, village, why, rnd, new Set(wolves), state.day === 1 ? 0.3 : -Infinity);
    parts.push(s ? pick(rnd, [`我的判断是${s.text}。`, `我会重点看${s.text}。`]) : neutralLine(state, cast, viewer, table, rnd, new Set(wolves)));
    return parts.join('');
  }
  let s = suspectLine(cast, state, viewer, score, why, rnd);
  const seerClaims = Object.entries(table.claims).filter(([, r]) => r === 'seer').map(([id]) => Number(id));
  if (seerClaims.length === 1 && seerClaims[0] !== viewer) {
    const reports = table.reports[seerClaims[0]] || [];
    const wolf = reports.find(c => c.wolf && seatOf(state, c.target).alive);
    const seer = you(cast, seerClaims[0]);
    const dead = !seatOf(state, seerClaims[0]).alive;
    if (wolf && s?.id === wolf.target) s = null;
    if (wolf) parts.push(pick(rnd, [`我站边${seer}，除非有人对跳，我这票给${you(cast, wolf.target)}。`, `${seer}给${you(cast, wolf.target)}的查杀是目前最硬的信息，我跟这个票。`]));
    else if (dead && !table.spokenToday.has(viewer) && rnd() < 0.5) parts.push(pick(rnd, [`${seer}跳了预言家就被狼刀了，这个身份看起来是真的。`, `${seer}一跳预言家狼就刀他，我相信他的验人结果。`]));
  } else if (seerClaims.length > 1) {
    parts.push(`现在有 ${seerClaims.length} 个人跳预言家（${seerClaims.map(id => you(cast, id)).join('、')}），其中有狼在悍跳。`);
  }
  if (s) parts.push(pick(rnd, [`我的票倾向${s.text}。`, `我怀疑${s.text}。`, `大家看看${s.text}。他给不出好解释的话，我就投他。`]));
  else if (!parts.length) parts.push(neutralLine(state, cast, viewer, table, rnd));
  const vouch = table.witchSaw.filter(w => w.target !== viewer && seatOf(state, w.target).alive).at(-1);
  if (me.role === 'witch' && state.day > 1 && vouch && rnd() < 0.4) parts.push(`我有自己的理由相信${you(cast, vouch.target)}是好人。`);
  return parts.join('');
}

/** A day-one line with nothing hard to go on: varied, and when possible a soft read on someone. */
function neutralLine(state, cast, viewer, table, rnd, exclude = new Set()) {
  const spoken = [...table.spokenToday].filter(id => id !== viewer && !exclude.has(id) && seatOf(state, id).alive);
  const quiet = spoken.filter(id => {
    const e = state.events.findLast(x => x.kind === 'speech' && x.seat === id && x.day === state.day);
    return e && [...(e.text || '')].length < 40;
  });
  const lines = [
    '我暂时没有明确的怀疑对象。预言家如果验到了东西，现在该站出来了。',
    '信息太少，我先听完后面的发言再决定投票。',
    '第一天没有硬信息，我更看重待会儿的票型，谁乱投谁就有问题。',
    '我是好人，没什么可藏的。希望神职保护好自己，别急着暴露。',
  ];
  if (quiet.length) {
    const id = pick(rnd, quiet);
    lines.push(`${you(cast, id)}刚才的发言太空了，什么判断都没给，我先记一笔。`, `我想听${you(cast, id)}再多说两句，刚才那段等于没说。`);
  }
  if (spoken.length >= 2) {
    const [a, b] = [pick(rnd, spoken), pick(rnd, spoken)];
    if (a !== b) lines.push(`${you(cast, a)}和${you(cast, b)}的发言我都不太认同，但还没到要投的程度。`);
  }
  return pick(rnd, lines);
}

export { shuffle };
