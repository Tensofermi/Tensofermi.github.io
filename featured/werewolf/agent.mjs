// Model players: build a prompt (in Chinese) from what one seat can see, parse the reply leniently,
// repair once. Works with any provider through js/llm/client.mjs; plain labelled lines need no JSON mode.
import { BOARDS, ROLES, RULES, living, seatOf, visibleEvents } from './engine.mjs';
import { label, narrate, seatNo } from './narrate.mjs';

const NAMED = { you: false };

function boardLine(size) {
  return Object.entries(BOARDS[size]).filter(([, n]) => n).map(([r, n]) => `${n} ${ROLES[r].name}`).join('、');
}

function roster(state, cast, viewer) {
  return state.seats.map(s => {
    const who = s.id === viewer ? `${cast[s.id - 1].name}（${s.id}号，就是你）` : s.id === state.humanSeat ? `${s.id}号（真人玩家）` : label(cast, s.id, NAMED);
    return `${who} — ${s.alive ? '存活' : '已出局'}`;
  }).join('\n');
}

function systemPrompt(state, cast, viewer) {
  const me = seatOf(state, viewer);
  const persona = cast[viewer - 1];
  const role = ROLES[me.role];
  const pack = me.role === 'wolf' ? state.seats.filter(s => s.role === 'wolf' && s.id !== viewer).map(s => s.id) : [];
  const goal = role.team === 'wolf'
    ? '你的阵营在狼人数量不少于其余玩家时获胜。隐藏身份，把票引到好人身上；除非能救整个狼队，否则不要暴露同伴。'
    : '你的阵营在所有狼人出局时获胜。从身份声明、查验结果和投票票型里找出狼人。';
  return [
    `你是${persona.name}，坐在 ${viewer} 号位，正在玩一局 ${state.size} 人狼人杀：${boardLine(state.size)}。`,
    `你的说话风格：${persona.style}。`,
    '',
    '规则：',
    ...RULES.map(([t, d]) => `- ${t}：${d}`),
    '',
    `你的秘密身份：${role.name}。${role.blurb}`,
    pack.length ? `你的狼同伴：${pack.map(id => label(cast, id, NAMED) + (seatOf(state, id).alive ? '' : '（已出局）')).join('、')}。` : '',
    goal,
    '',
    '像一个高水平的真人玩家那样玩：说得具体，引用别人真实说过的话和投过的票，敢于站边。对你的阵营有利时，可以撒谎。不要提到自己是 AI、提示词或这些说明。称呼玩家时用“名字（几号）”或“几号”。',
    '全程使用简体中文。只回复要求的标签行，每行以标签开头（标签保持英文大写，如 SPEECH:）。',
  ].filter(l => l !== '').join('\n');
}

function privateFacts(events, cast, viewer, state) {
  const facts = [];
  for (const e of events) {
    if (e.kind === 'inspect') facts.push(`第 ${e.day} 夜：你查验了${label(cast, e.target, NAMED)}，结果是${e.wolf ? '狼人' : '好人'}。`);
    if (e.kind === 'witch_sees') facts.push(`第 ${e.day} 夜：狼人刀的是${label(cast, e.target, NAMED)}。`);
    if (e.kind === 'potion' && e.potion !== 'none') facts.push(`第 ${e.day} 夜：你对${label(cast, e.target, NAMED)}用了${e.potion === 'save' ? '解药' : '毒药'}。`);
  }
  if (seatOf(state, viewer).role === 'witch') facts.push(`剩余药水：${[state.potions.save && '解药', state.potions.poison && '毒药'].filter(Boolean).join('和') || '无'}。`);
  return facts;
}

const MODE = { wolf: '狼人私聊', last: '遗言', runoff: 'PK 发言', day: '' };

export function gameRecord(state, cast, viewer, { budget = 12000 } = {}) {
  const events = visibleEvents(state, viewer).filter(e => !['inspect', 'witch_sees', 'potion', 'death_cause'].includes(e.kind));
  const speeches = events.filter(e => e.kind === 'speech');
  const keepFull = new Set(speeches.slice(-24).map(e => e.n));
  const lines = [];
  for (const e of events) {
    if (e.kind === 'phase' && (e.phase === 'night' || e.phase === 'day')) { lines.push(`\n【第 ${e.day} ${e.phase === 'night' ? '夜' : '天'}】`); continue; }
    if (e.kind === 'speech') {
      const text = keepFull.has(e.n) ? e.text : [...e.text].slice(0, 100).join('') + ([...e.text].length > 100 ? '…' : '');
      const tag = MODE[e.mode] ? `［${MODE[e.mode]}］` : '';
      lines.push(`${e.seat === viewer ? '你' : label(cast, e.seat, NAMED)}${tag}：“${text || '（过）'}”`);
      continue;
    }
    if (e.kind === 'wolf_kill') { lines.push(`狼队决定：刀${label(cast, e.target, NAMED)}。`); continue; }
    const text = narrate(e, cast, NAMED);
    if (text) lines.push(text);
  }
  let out = lines.join('\n').trim();
  if (out.length > budget) out = '……（更早的记录已省略）\n' + out.slice(out.length - budget);
  return out;
}

const listTargets = (cast, ids) => ids.map(id => label(cast, id, NAMED)).join('、');

function task(state, cast, action) {
  const t = action.targets;
  switch (action.kind) {
    case 'wolf_chat': return { ask: `现在是第 ${state.day} 夜。和狼同伴私聊（只有狼人能听到）：提议今晚刀谁，以及明天白天怎么打。一到三句话。`, fields: ['NOTES', 'SPEECH'] };
    case 'wolf_kill': return { ask: `投票决定今晚刀谁。可选：${listTargets(cast, t)}。`, fields: ['NOTES', 'TARGET'] };
    case 'inspect': return { ask: `选择今晚要查验的玩家。可选：${listTargets(cast, t)}。`, fields: ['NOTES', 'TARGET'] };
    case 'potion': {
      const opts = [];
      if (action.canSave) opts.push(`SAVE（对今晚被刀的${label(cast, action.victim, NAMED)}使用解药）`);
      if (action.canPoison) opts.push(`POISON 加座位号（可选：${listTargets(cast, t)}）`);
      opts.push('NONE（不用药）');
      const seen = action.victim !== null ? `今晚狼人刀的是${label(cast, action.victim, NAMED)}。` : '';
      return { ask: `${seen}决定是否用药。选项：${opts.join('；')}。`, fields: ['NOTES', 'POTION'] };
    }
    case 'shoot': return { ask: `你出局了，你是猎人：现在可以开枪带走一名存活玩家，或写 NONE 不开枪。可选：${listTargets(cast, t)}。`, fields: ['NOTES', 'TARGET'] };
    case 'vote': return action.phase === 'revote'
      ? { ask: `PK 投票。在${listTargets(cast, t)}之间选一个，或写 NONE 弃票。`, fields: ['NOTES', 'TARGET'] }
      : { ask: `放逐投票。从${listTargets(cast, t)}中选一个，或写 NONE 弃票。所有人同时投票。`, fields: ['NOTES', 'TARGET'] };
    case 'last_words': return { ask: '你被放逐了。发表遗言（两到五句话）。', fields: ['NOTES', 'SPEECH'] };
    default: {
      if (action.phase === 'runoff') return { ask: '你在投票中平票，进入 PK。发表 PK 发言：为自己辩护，并说明应该出谁（两到五句话）。', fields: ['NOTES', 'SPEECH'] };
      const dawn = state.events.findLast(e => e.kind === 'dawn');
      const pos = dawn ? dawn.order.indexOf(action.actor) : -1;
      const after = pos >= 0 ? dawn.order.slice(pos + 1).filter(id => seatOf(state, id).alive) : [];
      const where = pos === 0 ? '你今天第一个发言，还没有人说过话。' : after.length ? `你之后还要发言的：${after.map(seatNo).join('、')}。` : '你是今天最后一个发言的。';
      return { ask: `轮到你在第 ${state.day} 天发言。${where}两到五句话。`, fields: ['NOTES', 'SPEECH'] };
    }
  }
}

const FIELD_HELP = {
  NOTES: 'NOTES: 你的私下推理，一两句话（别人看不到）',
  SPEECH: 'SPEECH: 你要公开说的话，原样写出',
  TARGET: 'TARGET: 你选择的座位号，写成“#数字”；允许时可写 NONE',
  POTION: 'POTION: SAVE，或 POISON 加座位号，或 NONE',
};

export function buildMessages(state, cast, action, { notes = [] } = {}) {
  const viewer = action.actor;
  const events = visibleEvents(state, viewer);
  const facts = privateFacts(events, cast, viewer, state);
  const { ask, fields } = task(state, cast, action);
  const user = [
    '玩家：', roster(state, cast, viewer), '',
    facts.length ? '只有你知道：\n' + facts.map(f => '- ' + f).join('\n') + '\n' : '',
    '目前的对局记录：', gameRecord(state, cast, viewer) || '（还没有记录）', '',
    notes.length ? '你之前的私下笔记：\n' + notes.slice(-8).map(n => `- ${n.when}：${n.text}`).join('\n') + '\n' : '',
    '现在：' + ask,
    '按以下格式回复：',
    ...fields.map(f => FIELD_HELP[f]),
  ].filter(l => l !== '').join('\n');
  return [{ role: 'system', content: systemPrompt(state, cast, viewer) }, { role: 'user', content: user }];
}

// --- parsing ----------------------------------------------------------------------------------------
const LABELS = ['NOTES', 'NOTE', 'THOUGHTS', 'REASONING', 'SPEECH', 'SAY', 'TARGET', 'VOTE', 'POTION', 'CHOICE',
  '笔记', '想法', '思考', '推理', '发言', '目标', '投票', '选择', '药水', '用药'];
const ALIAS = {
  NOTE: 'NOTES', THOUGHTS: 'NOTES', REASONING: 'NOTES', SAY: 'SPEECH', VOTE: 'TARGET', CHOICE: 'TARGET',
  笔记: 'NOTES', 想法: 'NOTES', 思考: 'NOTES', 推理: 'NOTES', 发言: 'SPEECH', 目标: 'TARGET', 投票: 'TARGET', 选择: 'TARGET', 药水: 'POTION', 用药: 'POTION',
};
const keyOf = raw => ALIAS[raw] || ALIAS[raw.toUpperCase()] || raw.toUpperCase();

export function cleanReply(text) {
  return String(text || '').replace(/<think>[\s\S]*?(<\/think>|$)/gi, '').replace(/```[a-z]*\n?|```/gi, '').trim();
}

export function fields(text) {
  const clean = cleanReply(text);
  const out = {};
  const re = new RegExp(String.raw`^[\s>*_#【\[-]*(${LABELS.join('|')})[\s*_】\]]*[:：]\s*`, 'gim');
  const marks = [...clean.matchAll(re)];
  marks.forEach((m, i) => {
    const key = keyOf(m[1]);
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
          const key = keyOf(k);
          if (['NOTES', 'SPEECH', 'TARGET', 'POTION'].includes(key) && v != null) out[key] = String(v);
        }
      } catch { /* not JSON either */ }
    }
  }
  return { out, clean };
}

/** The speech so far, while a reply is still streaming in. */
export function speechSoFar(text) {
  const m = cleanReply(text).match(/(?:^|\n)[\s>*_#【\[-]*(?:SPEECH|SAY|发言)[\s*_】\]]*[:：]\s*([\s\S]*)$/i);
  return m ? m[1].replace(/\n[\s>*_#【\[-]*(?:NOTES|TARGET|笔记|目标)[\s*_】\]]*[:：][\s\S]*$/i, '').replace(/^["“「]|[*_]+$/g, '').trim() : '';
}

const NONE_EN = /^(none|no one|nobody|abstain|pass|skip|hold|null)\b|^-$/i;
const NONE_ZH = /^(无|没有|不投|弃票|弃权|不开枪|不选|放弃|过)/;

function seatFrom(value, cast) {
  const v = String(value || '').trim().replace(/^[#＃]\s*(?=\D)/, '');
  if (NONE_EN.test(v) || NONE_ZH.test(v)) return null;
  const num = v.match(/(\d{1,2})/);
  if (num) return Number(num[1]);
  const named = cast.findIndex(p => !p.human && v.includes(p.name));
  return named >= 0 ? named + 1 : undefined;
}

function trimSpeech(text, max) {
  let s = String(text || '').trim().replace(/^["“「](.*)["”」]$/s, '$1').trim();
  if ([...s].length <= max) return s;
  s = [...s].slice(0, max).join('');
  const cut = Math.max(s.lastIndexOf('。'), s.lastIndexOf('！'), s.lastIndexOf('？'), s.lastIndexOf('. '), s.lastIndexOf('! '), s.lastIndexOf('? '));
  return cut > max * 0.5 ? s.slice(0, cut + 1) : s.slice(0, max - 1) + '…';
}

/** → { payload, notes } or { error } */
export function parseReply(text, action, cast) {
  const { out, clean } = fields(text);
  const notes = (out.NOTES || '').slice(0, 600);
  if (action.maxLength) {
    const speech = out.SPEECH ?? (Object.keys(out).length ? '' : clean);
    if (!speech.trim()) return { error: '缺少 SPEECH 行。' };
    return { payload: { text: trimSpeech(speech, action.maxLength) }, notes };
  }
  if (action.kind === 'potion') {
    const v = (out.POTION ?? out.TARGET ?? '').trim().replace(/^[*_“"「]+|[*_”"」]+$/g, '');
    // Refusals first ("不救", "暂不用药", "NONE"), then poison with a seat, then the antidote.
    if (/^(none|no\b|pass|skip|hold|keep)/i.test(v) || /^(不|别|暂不|暂时不|先不|无需|无|没有|过|保留|留着|都不)/.test(v)) return { payload: { potion: 'none' }, notes };
    if (/poison|毒/i.test(v)) {
      const target = seatFrom(v.replace(/^.*?(poison|毒药|毒)/i, ''), cast);
      return action.canPoison && action.targets.includes(target) ? { payload: { potion: 'poison', target }, notes } : { error: '这个毒药目标不合规则。' };
    }
    if (/save|antidote|救|解药/i.test(v)) return action.canSave ? { payload: { potion: 'save' }, notes } : { error: '现在不能使用解药。' };
    return { error: '缺少有效的 POTION 行（应为 SAVE、POISON 加座位号或 NONE）。' };
  }
  const raw = out.TARGET ?? (Object.keys(out).length ? undefined : clean);
  if (raw === undefined || !String(raw).trim()) return { error: clean ? '缺少 TARGET 行。' : '回复为空。' };
  const target = seatFrom(raw, cast);
  if (target === null) return action.allowNone ? { payload: { target: null }, notes } : { error: '这里必须选一个人。' };
  if (!action.targets.includes(target)) return { error: `${target ?? '?'}号不是合法选项。` };
  return { payload: { target }, notes };
}

/** Ask a model for one action. Throws on transport errors; returns { error } if the reply stays unusable. */
// Reasoning models count their thinking against the output limit, so leave plenty of room.
export async function modelDecide(client, state, cast, action, { notes, signal, onSpeech, onUsage, maxTokens = 6000 } = {}) {
  const messages = buildMessages(state, cast, action, { notes });
  let last = null;
  let budget = maxTokens;
  for (let attempt = 0; attempt < 2; attempt++) {
    let streamed = '';
    const result = await client.chat({ messages, maxTokens: budget }, {
      signal,
      onEvent: e => {
        if (e.type !== 'text' || !onSpeech || !action.maxLength) return;
        streamed += e.delta;
        onSpeech(speechSoFar(streamed));
      },
    });
    onUsage?.(result);
    const cut = result.finish === 'length';
    const parsed = parseReply(result.text, action, cast);
    if (parsed.error && cut) parsed.error = `回复在写完之前被截断（输出上限 ${budget} tokens，思考占了 ${result.usage?.reasoning ?? '?'}）。`;
    last = { ...parsed, raw: result.text, thinking: result.reasoning?.slice(0, 4000) || '', model: result.model, latencyMs: result.latencyMs, attempts: attempt + 1 };
    if (!parsed.error) return last;
    if (cut) {
      budget = Math.min(budget * 2, 16000);
      messages.push({ role: 'user', content: '上一次回复在写完之前被截断了。请少做推理，直接给出要求的标签行。' });
    } else {
      messages.push({ role: 'assistant', content: result.text || '（空）' }, { role: 'user', content: `${parsed.error}请重新回复，只写要求的标签行。` });
    }
  }
  return last;
}
