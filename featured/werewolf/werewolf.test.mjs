// node --test featured/werewolf/werewolf.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { newGame, pending, submit, restore, saveData, visibleEvents, shuffle, BOARDS, living } from './engine.mjs';
import { castFor } from './personas.mjs';
import { botDecide, readSpeech, readTable } from './bot.mjs';
import { buildMessages, parseReply, speechSoFar, fields } from './agent.mjs';
import { createRunner } from './runner.mjs';
import { narrate } from './narrate.mjs';

function play(state, choose) {
  let s = state;
  for (let i = 0; i < 4000 && !s.winner; i++) {
    const a = pending(s)[0];
    s = submit(s, a, choose(s, a));
  }
  return s;
}

function roleSeat(s, role) { return s.seats.find(x => x.role === role).id; }

/** Advance with a scripted chooser until `stop(state)` is true. */
function until(s, stop, choose) {
  for (let i = 0; i < 400 && !stop(s); i++) { const a = pending(s)[0]; s = submit(s, a, choose(s, a)); }
  return s;
}

const talk = { text: 'ok' };

test('boards deal the right roles and the human gets the requested role and seat', () => {
  for (const size of [6, 9, 12]) {
    const s = newGame({ size, seed: 42, humanSeat: 3, humanRole: 'seer' });
    const counts = {};
    for (const seat of s.seats) counts[seat.role] = (counts[seat.role] || 0) + 1;
    for (const [role, n] of Object.entries(BOARDS[size])) assert.equal(counts[role] || 0, n, `${size} ${role}`);
    assert.equal(s.seats[2].role, 'seer');
  }
});

test('witch: self-save only on night 1, one potion a night, poison beats the wolf kill and silences the hunter', () => {
  // Find a 9-seat seed; force the wolves to attack the witch on night 1.
  let s = newGame({ size: 9, seed: 7, humanSeat: null });
  const witch = roleSeat(s, 'witch');
  const hunter = roleSeat(s, 'hunter');
  s = until(s, x => pending(x)[0]?.kind === 'potion', (x, a) => a.maxLength ? talk : { target: a.kind === 'wolf_kill' ? witch : a.targets[0] });
  const potion = pending(s)[0];
  assert.equal(potion.victim, witch);
  assert.equal(potion.canSave, true, 'self-save allowed on night 1');
  assert.throws(() => submit(s, potion, { potion: 'save', target: 2 }) && submit(submit(s, potion, { potion: 'save' }), potion, { potion: 'none' }));
  s = submit(s, potion, { potion: 'save' });
  assert.ok(s.seats[witch - 1].alive);
  // Night 2: the wolves attack the hunter; the witch has no antidote and poisons the hunter.
  s = until(s, x => x.day === 2 && pending(x)[0]?.kind === 'potion', (x, a) => {
    if (a.maxLength) return talk;
    if (a.kind === 'vote') return { target: null };
    if (a.kind === 'wolf_kill') return { target: hunter };
    return { target: a.targets[0] };
  });
  const p2 = pending(s)[0];
  assert.equal(p2.canSave, false);
  assert.equal(p2.victim, null, 'the witch no longer sees the victim once the antidote is gone');
  s = submit(s, p2, { potion: 'poison', target: hunter });
  assert.ok(!s.seats[hunter - 1].alive);
  assert.notEqual(pending(s)[0]?.kind, 'shoot', 'a poisoned hunter cannot shoot');
  const cause = s.events.findLast(e => e.kind === 'death_cause' && e.seat === hunter);
  assert.equal(cause.cause, 'poison');
  assert.equal(cause.to, 'end');
});

test('a hunter killed at night shoots before dawn and the shot is announced at dawn', () => {
  let s = newGame({ size: 9, seed: 11, humanSeat: null });
  const hunter = roleSeat(s, 'hunter');
  s = until(s, x => pending(x)[0]?.kind === 'shoot', (x, a) => a.maxLength ? talk : a.kind === 'potion' ? { potion: 'none' } : { target: a.kind === 'wolf_kill' ? hunter : a.targets[0] });
  const shot = pending(s)[0];
  const victim = shot.targets.find(id => id !== hunter);
  s = submit(s, shot, { target: victim });
  const dawn = s.events.findLast(e => e.kind === 'dawn');
  assert.deepEqual(dawn.shot, { from: hunter, target: victim });
  assert.ok(dawn.deaths.includes(hunter) && dawn.deaths.includes(victim));
});

test('vote ties go to a run-off between the leaders, voted on by everyone else', () => {
  let s = newGame({ size: 9, seed: 5, humanSeat: null });
  s = until(s, x => pending(x)[0]?.kind === 'vote', (x, a) => a.maxLength ? talk : a.kind === 'potion' ? { potion: 'save' } : { target: a.targets[0] });
  const voters = pending(s);
  const [a, b] = living(s).slice(0, 2);
  for (const v of voters) s = submit(s, v, { target: v.actor === a ? b : v.actor === b ? a : (v.actor % 2 ? a : b) === v.actor ? null : (v.actor % 2 ? a : b) });
  const votes = s.events.findLast(e => e.kind === 'votes');
  if (votes.leaders.length === 2) {
    assert.equal(s.phase.kind, 'runoff');
    s = until(s, x => x.phase.kind !== 'runoff', () => talk);
    assert.equal(s.phase.kind, 'revote');
    assert.ok(pending(s).every(p => !votes.leaders.includes(p.actor)));
    assert.deepEqual(pending(s)[0].targets.sort(), [...votes.leaders].sort());
  }
});

test('random legal play always ends and saves replay exactly', () => {
  let r = 9;
  const rnd = () => (r = (r * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
  for (let g = 0; g < 120; g++) {
    const s = play(newGame({ size: [6, 9, 12][g % 3], seed: g * 31 + 1, humanSeat: g % 2 ? 1 : null }), (x, a) => {
      if (a.maxLength) return { text: 'x' };
      if (a.kind === 'potion') return a.canSave && rnd() < 0.5 ? { potion: 'save' } : { potion: 'none' };
      return { target: a.targets.length && rnd() < 0.9 ? a.targets[Math.floor(rnd() * a.targets.length)] : (a.allowNone ? null : a.targets[0]) };
    });
    assert.ok(s.winner);
    assert.deepEqual(restore(JSON.parse(JSON.stringify(saveData(s)))).events, s.events);
  }
});

test('a seat never sees other seats’ private events before the end', () => {
  const s = play(newGame({ size: 12, seed: 3, humanSeat: null }), (x, a) => a.maxLength ? talk : a.kind === 'potion' ? { potion: 'none' } : { target: a.targets[0] });
  const halfway = restore({ ...saveData(s), journal: saveData(s).journal.slice(0, 30) });
  const villager = halfway.seats.find(x => x.role === 'villager').id;
  for (const e of visibleEvents(halfway, villager)) assert.ok(e.to === 'all' || (Array.isArray(e.to) && e.to.includes(villager)), e.kind);
});

test('local bots finish games, and both sides win a fair share', () => {
  const wins = { wolf: 0, village: 0 };
  for (let g = 0; g < 90; g++) {
    let s = newGame({ size: [6, 9, 12][g % 3], seed: g * 7919 + 13, humanSeat: null });
    const cast = castFor(s, shuffle);
    s = play(s, (x, a) => botDecide(x, cast, a).payload);
    wins[s.winner]++;
  }
  assert.ok(wins.village > 25 && wins.wolf > 25, JSON.stringify(wins));
});

test('speech reading picks up claims, checks and accusations (Chinese and English)', () => {
  const s = newGame({ size: 9, seed: 1, humanSeat: null });
  const cast = castFor(s, shuffle);
  const r = readSpeech(`我是预言家。昨晚我验了${cast[3].name}，是查杀。我还验了6号，是金水。今天投4号。`, cast, 1);
  assert.equal(r.claim, 'seer');
  assert.deepEqual(r.checks, [{ target: 4, wolf: true }, { target: 6, wolf: false }]);
  assert.ok(r.accuse.includes(4));
  assert.ok(!r.accuse.includes(6));
  assert.equal(readSpeech('我不是预言家，我是村民。', cast, 1).claim, 'villager');
  assert.equal(readSpeech('我跳女巫，昨晚救了人。', cast, 1).claim, 'witch');
  assert.equal(readSpeech('我是好人，相信我。', cast, 1).claim, null);
  assert.ok(readSpeech('我怀疑5号，他一直在划水。', cast, 1).accuse.includes(5));
  assert.ok(readSpeech('我相信7号是好人。', cast, 1).defend.includes(7));
  assert.ok(!readSpeech('别投7号，他不是狼。', cast, 1).accuse.includes(7));
  const en = readSpeech(`I'm the seer. Last night I checked ${cast[3].name}: wolf. I also checked #6 and they are good.`, cast, 1);
  assert.equal(en.claim, 'seer');
  assert.deepEqual(en.checks, [{ target: 4, wolf: true }, { target: 6, wolf: false }]);
});

test('bots speak Chinese and understand each other: a bot seer’s claim is read by the table', () => {
  let seen = 0;
  for (let g = 0; g < 30; g++) {
    let s = newGame({ size: 9, seed: g * 31 + 5, humanSeat: null });
    const cast = castFor(s, shuffle);
    s = play(s, (x, a) => botDecide(x, cast, a).payload);
    for (const e of s.events.filter(x => x.kind === 'speech' && x.text)) {
      assert.match(e.text, /[\u4e00-\u9fff]/, e.text);
      assert.doesNotMatch(e.text, /\b(?:the|and|is|wolf|seer|vote)\b/i, e.text);
    }
    const seer = s.seats.find(x => x.role === 'seer').id;
    const claimed = s.events.some(e => e.kind === 'speech' && e.seat === seer && e.mode === 'day' && /我是预言家/.test(e.text));
    if (claimed) {
      const other = s.seats.find(x => x.role === 'villager').id;
      const t = readTable(s, cast, other);
      assert.equal(t.claims[seer], 'seer', `game ${g}`);
      seen++;
    }
  }
  assert.ok(seen >= 5, `bot seer claimed in ${seen} games`);
});

test('replies parse leniently: labels, markdown, JSON, names, NONE', () => {
  const s = newGame({ size: 9, seed: 1, humanSeat: null });
  const cast = castFor(s, shuffle);
  const vote = { kind: 'vote', targets: [2, 3, 4], allowNone: true };
  assert.deepEqual(parseReply('NOTES: hmm\nTARGET: #3', vote, cast).payload, { target: 3 });
  assert.deepEqual(parseReply('**Notes:** hmm\n**Target:** 4 (they lied)', vote, cast).payload, { target: 4 });
  assert.deepEqual(parseReply('<think>long</think>{"notes":"x","target":"#2"}', vote, cast).payload, { target: 2 });
  assert.deepEqual(parseReply(`TARGET: ${cast[1].name}`, vote, cast).payload, { target: 2 });
  assert.deepEqual(parseReply('TARGET: none', vote, cast).payload, { target: null });
  assert.match(parseReply('TARGET: #9', vote, cast).error, /不是合法选项/);
  assert.deepEqual(parseReply('笔记：他在划水\n目标：3号', vote, cast).payload, { target: 3 });
  assert.deepEqual(parseReply(`TARGET: ${cast[2].name}（3号）`, vote, cast).payload, { target: 3 });
  assert.deepEqual(parseReply('TARGET: 弃票', vote, cast).payload, { target: null });
  assert.deepEqual(parseReply(`TARGET: ${cast[3].name}`, vote, cast).payload, { target: 4 });
  const potion = { kind: 'potion', canSave: false, canPoison: true, targets: [5, 6] };
  assert.deepEqual(parseReply('POTION: POISON #6', potion, cast).payload, { potion: 'poison', target: 6 });
  assert.match(parseReply('POTION: SAVE', potion, cast).error, /解药/);
  assert.deepEqual(parseReply('POTION: 毒 5号', potion, cast).payload, { potion: 'poison', target: 5 });
  assert.deepEqual(parseReply('POTION: 不用', potion, cast).payload, { potion: 'none' });
  const speak = { kind: 'speak', maxLength: 40, allowNone: true };
  assert.equal(parseReply('NOTES: a\nSPEECH: "Hello table."', speak, cast).payload.text, 'Hello table.');
  assert.equal(parseReply('Just talking without labels.', speak, cast).payload.text, 'Just talking without labels.');
  assert.ok([...parseReply('SPEECH: ' + 'word '.repeat(40), speak, cast).payload.text].length <= 40);
  assert.equal(speechSoFar('NOTES: secret plan\nSPEECH: I think #3'), 'I think #3');
  assert.equal(speechSoFar('NOTES: still thinking'), '');
  assert.equal(fields('SPEECH: hi\nNOTES: later').out.NOTES, 'later');
  assert.equal(parseReply('NOTES: 先观察\nSPEECH: “我觉得3号有问题。”', speak, cast).payload.text, '我觉得3号有问题。');
  assert.equal(speechSoFar('NOTES: 秘密\nSPEECH: 我怀疑'), '我怀疑');
  const long = parseReply('SPEECH: ' + '这是一句很长的话。'.repeat(10), speak, cast).payload.text;
  assert.ok([...long].length <= 40 && long.endsWith('。'), long);
});

test('prompts contain only what the seat may know', () => {
  let s = newGame({ size: 9, seed: 21, humanSeat: null });
  const cast = castFor(s, shuffle);
  s = until(s, x => x.phase.kind === 'discussion', (x, a) => botDecide(x, cast, a).payload);
  const villager = living(s, x => x.role === 'villager')[0];
  const wolf = living(s, x => x.role === 'wolf')[0];
  const action = { kind: 'speak', actor: villager, phase: 'discussion', maxLength: 900, targets: [] };
  const [sys, user] = buildMessages(s, cast, action);
  assert.match(sys.content, /你的秘密身份：村民/);
  assert.match(sys.content, /简体中文/);
  assert.doesNotMatch(sys.content + user.content, /狼同伴|狼队决定|［狼人私聊］/);
  const [wsys, wuser] = buildMessages(s, cast, { ...action, actor: wolf });
  assert.match(wsys.content, /你的狼同伴/);
  assert.match(wuser.content, /狼队决定/);
});

function mockClient({ bad = 0, fail = false } = {}) {
  let calls = 0;
  return {
    get calls() { return calls; },
    async chat(req, { onEvent } = {}) {
      calls++;
      if (fail) { const e = new Error('The service rejected the API key.'); e.code = 'auth'; throw e; }
      const user = req.messages.at(-1).content;
      const prompt = req.messages[1].content;
      let text;
      if (calls <= bad) text = 'I refuse to follow the format.';
      else if (/SPEECH:/.test(prompt) && !/请重新回复/.test(user)) text = 'NOTES: 保持冷静\nSPEECH: 我对2号有怀疑，这轮我投他。';
      else if (/POTION:/.test(prompt)) text = 'NOTES: keep them\nPOTION: NONE';
      else {
        const choices = [...prompt.split('现在：').at(-1).matchAll(/（(\d+)号）/g)].map(m => m[1]);
        text = `NOTES: picking\nTARGET: #${choices[0]}`;
      }
      for (const ch of text.match(/.{1,8}/gs)) onEvent?.({ type: 'text', delta: ch });
      return { text, reasoning: '', toolCalls: [], usage: { input: 1000, output: 30 }, model: 'mock-1', latencyMs: 5 };
    },
  };
}

test('runner plays a whole game with model seats, streams drafts and records usage', async () => {
  const state = newGame({ size: 6, seed: 99, humanSeat: null });
  const cast = castFor(state, shuffle);
  const client = mockClient();
  const agents = {};
  for (const seat of state.seats) agents[seat.id] = seat.id % 2 ? { type: 'model', client, label: 'mock-1' } : { type: 'bot' };
  const drafts = [];
  const game = { state, cast };
  let done;
  const finished = new Promise(r => { done = r; });
  const runner = createRunner({ game, agents, onDraft: d => d && drafts.push(d.text), onChange: () => { if (game.state.winner) done(); } });
  runner.setSpeed('fast');
  const { SPEEDS } = await import('./runner.mjs');
  SPEEDS.fast; // speed constants are frozen; the fast delay keeps this test short
  runner.play();
  await finished;
  assert.ok(game.state.winner);
  assert.ok(game.usage.calls > 5);
  assert.equal(game.usage.byModel['mock-1'].calls, game.usage.calls);
  assert.ok(drafts.some(t => t.startsWith('我对2号有怀疑')));
  assert.ok(game.trace.some(t => t.agent === 'model' && t.notes));
  assert.equal(game.usage.fallbacks, 0);
});

test('an unusable reply is repaired once, then the bot steps in; transport errors pause the game', async () => {
  const state = newGame({ size: 6, seed: 4, humanSeat: null });
  const cast = castFor(state, shuffle);
  const agents = Object.fromEntries(state.seats.map(s => [s.id, { type: 'model', client: mockClient({ bad: 2 }), label: 'mock' }]));
  const game = { state, cast };
  const runner = createRunner({ game, agents });
  runner.play();
  await new Promise(r => setTimeout(r, 50));
  runner.pause();
  assert.ok(game.usage.fallbacks >= 1);
  assert.ok(game.trace.find(t => t.fallback));

  const s2 = newGame({ size: 6, seed: 4, humanSeat: null });
  const failing = Object.fromEntries(s2.seats.map(s => [s.id, { type: 'model', client: mockClient({ fail: true }), label: 'broken' }]));
  let trouble = null;
  const g2 = { state: s2, cast };
  const r2 = createRunner({ game: g2, agents: failing, onTrouble: t => { trouble = t; } });
  r2.play();
  await new Promise(r => setTimeout(r, 30));
  assert.equal(trouble?.error.code, 'auth');
  assert.equal(r2.paused, true);
  assert.equal(g2.state.journal.length, 0);
});

test('the human seat waits for input while machines act', async () => {
  const state = newGame({ size: 6, seed: 8, humanSeat: 1 });
  const cast = castFor(state, shuffle);
  const agents = { 1: { type: 'human' } };
  const game = { state, cast };
  let turn = null;
  const runner = createRunner({ game, agents, onHumanTurn: a => { turn = a; } });
  runner.setSpeed('fast');
  runner.play();
  for (let i = 0; i < 200 && !turn; i++) await new Promise(r => setTimeout(r, 5));
  assert.equal(turn.actor, 1);
  const payload = turn.maxLength ? { text: '大家好。' } : turn.kind === 'potion' ? { potion: 'none' } : { target: turn.targets[0] ?? null };
  assert.ok(runner.humanSubmit(turn, payload));
  assert.ok(game.state.journal.some(([id]) => id === turn.id));
  runner.stop();
  assert.ok(narrate(game.state.events[0], cast));
});

test('potion replies: refusals, poison with a seat, antidote', () => {
  const s = newGame({ size: 9, seed: 1, humanSeat: null });
  const cast = castFor(s, shuffle);
  const both = { kind: 'potion', canSave: true, canPoison: true, victim: 3, targets: [2, 4, 5] };
  const pr = t => parseReply('NOTES: x\nPOTION: ' + t, both, cast).payload;
  assert.deepEqual(pr('不救'), { potion: 'none' });
  assert.deepEqual(pr('暂不用药'), { potion: 'none' });
  assert.deepEqual(pr('NONE（不用药）'), { potion: 'none' });
  assert.deepEqual(pr('**NONE**'), { potion: 'none' });
  assert.deepEqual(pr('毒4号'), { potion: 'poison', target: 4 });
  assert.deepEqual(pr('POISON #5'), { potion: 'poison', target: 5 });
  assert.deepEqual(pr('使用毒药，目标 2号'), { potion: 'poison', target: 2 });
  assert.deepEqual(pr('SAVE'), { potion: 'save' });
  assert.deepEqual(pr('救人'), { potion: 'save' });
  assert.deepEqual(pr('用解药'), { potion: 'save' });
});
