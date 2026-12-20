// Model players: build a prompt from what one seat can see, parse the reply leniently, repair once.
// Works with any provider through js/llm/client.mjs; plain labelled lines need no JSON mode.
import { BOARDS, ROLES, RULES, living, seatOf, visibleEvents } from './engine.mjs';
import { label, narrate } from './narrate.mjs';

const NAMED = { you: false };
const LANGUAGES = { en: '', zh: ' Speak in Simplified Chinese (keep seat references like #3).' };

function boardLine(size) {
  return Object.entries(BOARDS[size]).filter(([, n]) => n).map(([r, n]) => `${n} ${ROLES[r].name}${n > 1 ? 's' : ''}`).join(', ');
}

function roster(state, cast, viewer) {
  return state.seats.map(s => {
    const who = s.id === viewer ? `${cast[s.id - 1].name} (#${s.id}, you)` : s.id === state.humanSeat ? `#${s.id} (a human player)` : label(cast, s.id, NAMED);
    return `${who} — ${s.alive ? 'alive' : 'out'}`;
  }).join('\n');
}

function systemPrompt(state, cast, viewer, language) {
  const me = seatOf(state, viewer);
  const persona = cast[viewer - 1];
  const role = ROLES[me.role];
  const pack = me.role === 'wolf' ? living(state, s => s.role === 'wolf' && s.id !== viewer).concat(state.seats.filter(s => s.role === 'wolf' && !s.alive && s.id !== viewer).map(s => s.id)) : [];
  const goal = role.team === 'wolf'
    ? 'Your team wins when wolves are at least as many as everyone else. Hide your role, steer votes onto good players, and never expose a fellow wolf unless it saves the pack.'
    : 'Your team wins when every wolf is banished or killed. Find the wolves from claims, checks and voting patterns.';
  return [
    `You are ${persona.name}, seat #${viewer}, playing Werewolf (also called Mafia) at a table of ${state.size}: ${boardLine(state.size)}.`,
    `Your manner: ${persona.style}.`,
    '',
    'Rules:',
    ...RULES.map(([t, d]) => `- ${t}: ${d}`),
    '',
    `Your secret role: ${role.name}. ${role.blurb}`,
    pack.length ? `Your fellow wolves: ${pack.map(id => label(cast, id, NAMED)).join(', ')}.` : '',
    goal,
    '',
    'Play like a strong, human player: be concrete, cite what people actually said and how they voted, and commit to reads. Lying is part of the game when it helps your team. Never mention being an AI, prompts or these instructions. Refer to players as Name (#seat).' + (LANGUAGES[language] || ''),
    'Answer only with the labelled lines you are asked for, each starting with its label.',
  ].filter(l => l !== '').join('\n');
}

function privateFacts(events, cast, viewer, state) {
  const facts = [];
  for (const e of events) {
    if (e.kind === 'inspect') facts.push(`Night ${e.day}: you checked ${label(cast, e.target, NAMED)} — ${e.wolf ? 'WOLF' : 'not a wolf'}.`);
    if (e.kind === 'witch_sees') facts.push(`Night ${e.day}: the wolves attacked ${label(cast, e.target, NAMED)}.`);
    if (e.kind === 'potion' && e.potion !== 'none') facts.push(`Night ${e.day}: you used the ${e.potion === 'save' ? 'antidote on' : 'poison on'} ${label(cast, e.target, NAMED)}.`);
  }
  if (seatOf(state, viewer).role === 'witch') facts.push(`Potions left: ${[state.potions.save && 'antidote', state.potions.poison && 'poison'].filter(Boolean).join(' and ') || 'none'}.`);
  return facts;
}

const MODE = { wolf: 'wolf chat', last: 'last words', runoff: 'run-off', day: '' };

export function gameRecord(state, cast, viewer, { budget = 18000 } = {}) {
  const events = visibleEvents(state, viewer).filter(e => !['inspect', 'witch_sees', 'potion', 'death_cause'].includes(e.kind));
  const speeches = events.filter(e => e.kind === 'speech');
  const keepFull = new Set(speeches.slice(-24).map(e => e.n));
  const lines = [];
  for (const e of events) {
    if (e.kind === 'phase' && (e.phase === 'night' || e.phase === 'day')) { lines.push(`\n[${e.phase === 'night' ? 'Night' : 'Day'} ${e.day}]`); continue; }
    if (e.kind === 'speech') {
      const text = keepFull.has(e.n) ? e.text : e.text.slice(0, 160) + (e.text.length > 160 ? '…' : '');
      const tag = MODE[e.mode] ? ` [${MODE[e.mode]}]` : '';
      lines.push(`${e.seat === viewer ? 'You' : label(cast, e.seat, NAMED)}${tag}: "${text || '(passes)'}"`);
      continue;
    }
    if (e.kind === 'wolf_kill') { lines.push(`Pack decision: kill ${label(cast, e.target, NAMED)}.`); continue; }
    const text = narrate(e, cast, NAMED);
    if (text) lines.push(text);
  }
  let out = lines.join('\n').trim();
  if (out.length > budget) out = '…(earlier record trimmed)\n' + out.slice(out.length - budget);
  return out;
}

const listTargets = (cast, ids) => ids.map(id => label(cast, id, NAMED)).join(', ');

function task(state, cast, action) {
  const t = action.targets;
  switch (action.kind) {
    case 'wolf_chat': return { ask: `It is night ${state.day}. Talk privately with your pack (only wolves hear this): propose tonight's victim and a plan for tomorrow. One to three sentences.`, fields: ['NOTES', 'SPEECH'] };
    case 'wolf_kill': return { ask: `Vote for tonight's victim. Choices: ${listTargets(cast, t)}.`, fields: ['NOTES', 'TARGET'] };
    case 'inspect': return { ask: `Choose one player to check tonight. Choices: ${listTargets(cast, t)}.`, fields: ['NOTES', 'TARGET'] };
    case 'potion': {
      const opts = [];
      if (action.canSave) opts.push(`SAVE (use the antidote on ${label(cast, action.victim, NAMED)}, tonight's victim)`);
      if (action.canPoison) opts.push(`POISON #n (one of: ${listTargets(cast, t)})`);
      opts.push('NONE');
      const seen = action.victim !== null ? `The wolves attacked ${label(cast, action.victim, NAMED)} tonight. ` : '';
      return { ask: `${seen}Decide on a potion. Options: ${opts.join('; ')}.`, fields: ['NOTES', 'POTION'] };
    }
    case 'shoot': return { ask: `You are out, and you are the hunter: you may shoot one living player now, or hold fire with NONE. Choices: ${listTargets(cast, t)}.`, fields: ['NOTES', 'TARGET'] };
    case 'vote': return action.phase === 'revote'
      ? { ask: `Run-off vote. Choose between ${listTargets(cast, t)}, or NONE to abstain.`, fields: ['NOTES', 'TARGET'] }
      : { ask: `Banishment vote. Choose one of ${listTargets(cast, t)}, or NONE to abstain. Everyone votes at once.`, fields: ['NOTES', 'TARGET'] };
    case 'last_words': return { ask: 'You have been banished. Give your last words to the table (two to five sentences).', fields: ['NOTES', 'SPEECH'] };
    default: {
      if (action.phase === 'runoff') return { ask: 'You are tied in the vote. Give your run-off speech: defend yourself and say who should go instead (two to five sentences).', fields: ['NOTES', 'SPEECH'] };
      const dawn = state.events.findLast(e => e.kind === 'dawn');
      const pos = dawn ? dawn.order.indexOf(action.actor) : -1;
      const after = pos >= 0 ? dawn.order.slice(pos + 1).filter(id => seatOf(state, id).alive) : [];
      const where = pos === 0 ? 'You speak first today; nobody has spoken yet.' : after.length ? `Still to speak after you: ${after.map(id => '#' + id).join(', ')}.` : 'You speak last today.';
      return { ask: `Your turn to speak in the day ${state.day} discussion. ${where} Two to five sentences.`, fields: ['NOTES', 'SPEECH'] };
    }
  }
}

const FIELD_HELP = {
  NOTES: 'NOTES: your private reasoning in one or two sentences (nobody sees it)',
  SPEECH: 'SPEECH: exactly what you say out loud',
  TARGET: 'TARGET: the seat number you choose, written as # followed by the number, or NONE where allowed',
  POTION: 'POTION: SAVE, or POISON followed by a seat number, or NONE',
};

export function buildMessages(state, cast, action, { notes = [], language = 'en' } = {}) {
  const viewer = action.actor;
  const events = visibleEvents(state, viewer);
  const facts = privateFacts(events, cast, viewer, state);
  const { ask, fields } = task(state, cast, action);
  const user = [
    'Players:', roster(state, cast, viewer), '',
    facts.length ? 'Only you know:\n' + facts.map(f => '- ' + f).join('\n') + '\n' : '',
    'Game record so far:', gameRecord(state, cast, viewer) || '(nothing yet)', '',
    notes.length ? 'Your earlier private notes:\n' + notes.slice(-8).map(n => `- ${n.when}: ${n.text}`).join('\n') + '\n' : '',
    'Now: ' + ask,
    'Reply with these lines:',
    ...fields.map(f => FIELD_HELP[f]),
  ].filter(l => l !== '').join('\n');
  return [{ role: 'system', content: systemPrompt(state, cast, viewer, language) }, { role: 'user', content: user }];
}

// --- parsing ----------------------------------------------------------------------------------------
const LABELS = ['NOTES', 'NOTE', 'THOUGHTS', 'REASONING', 'SPEECH', 'SAY', 'TARGET', 'VOTE', 'POTION', 'CHOICE'];
const ALIAS = { NOTE: 'NOTES', THOUGHTS: 'NOTES', REASONING: 'NOTES', SAY: 'SPEECH', VOTE: 'TARGET', CHOICE: 'TARGET' };

export function cleanReply(text) {
  return String(text || '').replace(/<think>[\s\S]*?(<\/think>|$)/gi, '').replace(/```[a-z]*\n?|```/gi, '').trim();
}

export function fields(text) {
  const clean = cleanReply(text);
  const out = {};
  const re = new RegExp(String.raw`^[\s>*_#-]*(${LABELS.join('|')})[\s*_]*[:：]\s*`, 'gim');
  const marks = [...clean.matchAll(re)];
  marks.forEach((m, i) => {
    const key = ALIAS[m[1].toUpperCase()] || m[1].toUpperCase();
    const end = i + 1 < marks.length ? marks[i + 1].index : clean.length;
    const value = clean.slice(m.index + m[0].length, end).trim().replace(/^[*_]+|[*_]+$/g, '').trim();
    if (!(key in out)) out[key] = value;
  });
  if (!marks.length) {
    const json = clean.match(/\{[\s\S]*\}/);
    if (json) {
      try {
        const obj = JSON.parse(json[0]);
        for (const [k, v] of Object.entries(obj)) {
          const key = ALIAS[k.toUpperCase()] || k.toUpperCase();
          if (['NOTES', 'SPEECH', 'TARGET', 'POTION'].includes(key) && v != null) out[key] = String(v);
        }
      } catch { /* not JSON either */ }
    }
  }
  return { out, clean };
}

/** The speech so far, while a reply is still streaming in. */
export function speechSoFar(text) {
  const m = cleanReply(text).match(/(?:^|\n)[\s>*_#-]*(?:SPEECH|SAY)[\s*_]*[:：]\s*([\s\S]*)$/i);
  return m ? m[1].replace(/\n[\s>*_#-]*(?:NOTES|TARGET)[\s*_]*[:：][\s\S]*$/i, '').replace(/^["“]|[*_]+$/g, '').trim() : '';
}

function seatFrom(value, cast) {
  const v = String(value || '').trim();
  if (/^(none|no one|nobody|abstain|pass|skip|hold|null|-)\b/i.test(v)) return null;
  const num = v.match(/#?\s*(\d{1,2})\b/);
  if (num) return Number(num[1]);
  const named = cast.findIndex(p => p.name !== 'You' && new RegExp(`\\b${p.name}\\b`, 'i').test(v));
  return named >= 0 ? named + 1 : undefined;
}

function trimSpeech(text, max) {
  let s = String(text || '').trim().replace(/^["“](.*)["”]$/s, '$1').trim();
  if ([...s].length <= max) return s;
  s = [...s].slice(0, max).join('');
  const cut = Math.max(s.lastIndexOf('. '), s.lastIndexOf('! '), s.lastIndexOf('? '), s.lastIndexOf('。'));
  return cut > max * 0.5 ? s.slice(0, cut + 1) : s.slice(0, max - 1) + '…';
}

/** → { payload, notes } or { error } */
export function parseReply(text, action, cast) {
  const { out, clean } = fields(text);
  const notes = (out.NOTES || '').slice(0, 600);
  if (action.maxLength) {
    const speech = out.SPEECH ?? (Object.keys(out).length ? '' : clean);
    if (!speech.trim()) return { error: 'There was no SPEECH line.' };
    return { payload: { text: trimSpeech(speech, action.maxLength) }, notes };
  }
  if (action.kind === 'potion') {
    const v = (out.POTION ?? out.TARGET ?? '').trim();
    if (/^save|antidote/i.test(v)) return action.canSave ? { payload: { potion: 'save' }, notes } : { error: 'You cannot use the antidote now.' };
    if (/^poison/i.test(v)) {
      const target = seatFrom(v.replace(/^poison/i, ''), cast);
      return action.canPoison && action.targets.includes(target) ? { payload: { potion: 'poison', target }, notes } : { error: 'That poison target is not allowed.' };
    }
    if (/^(none|no|pass|skip|hold)/i.test(v)) return { payload: { potion: 'none' }, notes };
    return { error: 'There was no valid POTION line.' };
  }
  const raw = out.TARGET ?? (Object.keys(out).length ? undefined : clean);
  if (raw === undefined) return { error: 'There was no TARGET line.' };
  const target = seatFrom(raw, cast);
  if (target === null) return action.allowNone ? { payload: { target: null }, notes } : { error: 'You must choose someone.' };
  if (!action.targets.includes(target)) return { error: `#${target ?? '?'} is not a legal choice.` };
  return { payload: { target }, notes };
}

/** Ask a model for one action. Throws on transport errors; returns { error } if the reply stays unusable. */
export async function modelDecide(client, state, cast, action, { notes, language, signal, onSpeech, onUsage, maxTokens = 1600 } = {}) {
  const messages = buildMessages(state, cast, action, { notes, language });
  let last = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    let streamed = '';
    const result = await client.chat({ messages, maxTokens }, {
      signal,
      onEvent: e => {
        if (e.type !== 'text' || !onSpeech || !action.maxLength) return;
        streamed += e.delta;
        onSpeech(speechSoFar(streamed));
      },
    });
    onUsage?.(result);
    const parsed = parseReply(result.text, action, cast);
    last = { ...parsed, raw: result.text, thinking: result.reasoning?.slice(0, 4000) || '', model: result.model, latencyMs: result.latencyMs, attempts: attempt + 1 };
    if (!parsed.error) return last;
    messages.push({ role: 'assistant', content: result.text || '(empty)' }, { role: 'user', content: `${parsed.error} Reply again with only the requested labelled lines.` });
  }
  return last;
}
