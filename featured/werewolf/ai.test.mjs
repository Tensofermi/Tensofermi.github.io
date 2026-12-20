import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { buildBoardLedger, buildRequest, compactBallotSummary, localDecision, parseDecision, stripSeatNumbersInSpeech, updateMemory } from './ai.mjs';
import { CHARACTER_FEWSHOTS, CHARACTERS, HUMAN_AVATARS, characterById, characterFewShots, characterLine } from './characters.mjs';
import { completionEndpoint, createModelAdapter } from './model.mjs';
import { BOARDS, ROLES } from './roles.mjs';
import { createMemory, createUsage, runAI } from './scheduler.mjs';
import { newGame, pending, submit, validate } from './rules.mjs';
import { observe } from './visibility.mjs';

function makeSession({ humanRole = 'villager', seed = 97, ...options } = {}) {
  let state = newGame({ humanRole, seed });
  const usage = createUsage();
  const memory = createMemory();
  const commits = [];
  const getState = () => state;
  return {
    usage, memory, commits, getState,
    step(payload) {
      const action = pending(state)[0];
      state = submit(state, action, payload ?? localDecision(observe(state, action.actor, action)));
    },
    run(extra = {}) {
      return runAI({
        getState, usage, memory, ...options,
        commit(action, payload, meta) {
          assert.match(meta.mode, /^(local|model|fallback)$/);
          assert.ok(validate(state, action, payload));
          state = submit(state, action, payload);
          commits.push({ action, payload, meta });
        },
        ...extra,
      });
    },
  };
}

test('validates structured response shape and keeps private decision fields out of payloads', () => {
  const vote = { kind: 'vote' };
  const text = '{"target":4,"suspect":3,"evidence":["e1"]}';
  assert.deepEqual(parseDecision(text, vote), { payload: { target: 4 }, suspect: 3, evidence: ['e1'] });
  assert.equal(parseDecision('{"target":4,"role":"wolf"}', vote), null);
  assert.equal(parseDecision('{"potion":"save","target":4}', { kind: 'use_potion' }), null);
  assert.equal(parseDecision('{"text":"a𠮷b"}', { kind: 'speak', maxLength: 2 }), null);
});

test('visibility controls every request and the evidence retained by each role', () => {
  const game = makeSession({ seed: 201 });
  const actions = new Set();
  for (let step = 0; !game.getState().winner && step < 200; step++) {
    const state = game.getState();
    const [action] = pending(state);
    const view = observe(state, action.actor, action);
    const messages = buildRequest(view, { facts: [{ id: '__foreign', summary: 'secret' }], judgement: { target: 5, sourceIds: ['__foreign'] } });
    const data = JSON.parse(messages[1].content);
    assert.equal(data.self.role, state.seats[action.actor - 1].role);
    const entitled = new Set([action.actor, ...(data.self.teammates ?? [])]);
    assert.deepEqual(data.seats.filter(seat => seat.role).map(seat => seat.id), data.seats.filter(seat => entitled.has(seat.id)).map(seat => seat.id));
    assert.ok(data.recentPrivate.every(event => {
      if (event.kind.startsWith('wolf_')) return data.self.role === 'wolf';
      if (event.kind === 'inspect') return data.self.role === 'seer' && event.seat === action.actor;
      return data.self.role === 'witch';
    }));
    assert.equal(messages[1].content.includes(action.id), false);
    assert.equal(messages[1].content.includes('__foreign'), false);
    assert.equal(messages.map(message => message.content).join('').length <= 24000, true);
    const memory = updateMemory(view, { suspect: 5, evidence: ['__foreign'] });
    assert.equal(JSON.stringify(memory).includes('__foreign'), false);
    actions.add(action.kind);
    game.step();
  }
  for (const kind of ['wolf_chat', 'wolf_kill', 'inspect', 'use_potion', 'speak', 'vote']) assert.ok(actions.has(kind), kind);
  assert.ok(game.getState().winner);
});

test('local bot reacts to repeated public suspicion from the human', () => {
  const state = newGame({ humanRole: 'villager', seed: 51 });
  const actor = state.seats.find(seat => seat.id > 1 && seat.role === 'villager');
  const view = observe(state, actor.id);
  const candidates = view.seats.filter(seat => seat.id > 1 && seat.id !== actor.id);
  view.legal = { kind: 'vote', targets: candidates.map(seat => seat.id), allowPass: false };
  const before = localDecision(view).target;
  const other = candidates.find(seat => seat.id !== before).id;
  view.events = Array.from({ length: 4 }, (_, index) => ({
    id: 'human-' + index, day: 1, kind: 'speak', seat: 1, text: 'I clearly suspect #' + other + ', whose reasoning contradicts last round.',
  }));
  assert.equal(localDecision(view).target, other);
});

test('model instructions use the actual board and the human host frame', () => {
  for (const size of [6, 9, 12]) {
    const game = newGame({ size, seed: 52, humanRole: 'villager', avatar: 'lumine' });
    const [action] = pending(game);
    const view = observe(game, action.actor, action);
    const [system, data] = buildRequest(view);
    assert.match(system.content, /Lumine has invited a few friends to play Werewolf/);
    assert.ok(system.content.includes(size + '-player game of Werewolf'));
    for (const [role, count] of Object.entries(BOARDS[size])) {
      if (count) assert.ok(system.content.includes(count + ' × ' + ROLES[role].name));
      else assert.ok(!system.content.includes(ROLES[role].name));
    }
    assert.equal(JSON.parse(data.content).self.personality.voice, view.self.personality.voice);
  }
});

test('PK candidates and off-stage voters get different instructions and public context', () => {
  const state = newGame({ humanRole: 'villager', seed: 52 });
  const view = observe(state, 2);
  view.day = 1;
  view.speaker = 2;
  view.legal = { kind: 'speak', targets: [], maxLength: 320, allowPass: true };
  const dawn = {
    id: 'p:2', kind: 'phase', day: 1, phase: 'day_discussion', order: [3, 2, 1],
    direction: 'counterclockwise', anchor: 4, text: 'Dawn breaks.',
  };
  view.phase = 'day_discussion';
  view.events = [dawn];
  let data = JSON.parse(buildRequest(view)[1].content);
  assert.deepEqual(data.publicRound, { speaker: 2, order: [3, 2, 1], direction: 'counterclockwise', anchor: 4 });

  const preceding = { id: 'p:3', kind: 'speak', day: 1, seat: 3, text: 'This was the last speech. '.repeat(40) };
  view.events.push(preceding);
  const maxInputChars = buildRequest(view).reduce((count, message) => count + message.content.length, 0);
  const privateHistory = Array.from({ length: 12 }, (_, index) => ({
    id: 's:' + (index + 1), kind: 'inspect', day: 1, text: 'Old check record. '.repeat(50),
  }));
  const pressed = JSON.parse(buildRequest({ ...view, privateEvents: privateHistory }, null, { maxInputChars })[1].content);
  assert.equal(pressed.recentPublic.at(-1).id, preceding.id);

  const firstVotes = {
    id: 'p:6', kind: 'votes', day: 1, revote: false, text: 'First-round votes.',
    votes: [{ actor: 1, target: 2 }, { actor: 2, target: 3 }, { actor: 3, target: 2 }, { actor: 4, target: 3 }],
  };
  const tied = {
    id: 'p:7', kind: 'phase', day: 1, phase: 'day_pk', candidates: [2, 3], order: [3, 2], text: 'Tied candidates begin their defence.',
  };
  const earlierDefense = { id: 'p:8', kind: 'speak', day: 1, seat: 3, pk: true, text: 'In the first round I didn’t just follow other people’s votes.' };
  view.phase = 'day_pk';
  view.events = [dawn, firstVotes, tied, earlierDefense];
  data = JSON.parse(buildRequest(view)[1].content);
  assert.deepEqual(data.publicRound, { speaker: 2, order: [3, 2], candidates: [2, 3] });
  assert.match(data.task, /run-off/);
  assert.equal(data.recentPublic.at(-1).pk, true);
  assert.equal(data.recentPublic.at(-1).text, earlierDefense.text);
  assert.match(localDecision(view).text, /In the first round I voted for .*Off-stage voters, compare the candidates/);

  const revote = observe(state, 1);
  revote.phase = 'day_revote';
  revote.legal = { kind: 'vote', targets: [2, 3], allowPass: false };
  revote.events = view.events.concat(
    { id: 'p:9', kind: 'speak', day: 1, seat: 2, pk: true, text: 'Check #3’s speech again, please.' },
    { id: 'p:10', kind: 'phase', day: 1, phase: 'day_revote', candidates: [2, 3], text: 'Off-stage revote.' },
  );
  data = JSON.parse(buildRequest(revote)[1].content);
  assert.deepEqual(data.publicRound, { candidates: [2, 3], offStageRevote: true });
  assert.match(data.task, /off-stage voter.*run-off speeches/);
  assert.deepEqual(data.recentPublic.filter(event => event.pk).map(event => event.seat), [3, 2]);
  assert.deepEqual(data.recentPublic.filter(event => event.kind === 'votes').map(event => event.revote), [false]);
  assert.ok(revote.legal.targets.includes(localDecision(revote).target));
});

test('every named character produces a distinct original line in each speech phase', () => {
  assert.equal(CHARACTERS.length, 11);
  assert.equal(HUMAN_AVATARS.lumine.name, 'Lumine');
  assert.equal(characterById('retired'), null);
  for (const kind of ['speak', 'wolf_chat', 'last_words']) {
    for (const turn of [1, 2]) {
      const lines = CHARACTERS.map(character => characterLine({ characterId: character.id }, '#4', kind, turn));
      assert.equal(new Set(lines).size, 11);
      assert.ok(lines.every(line => line.includes('#4') && !line.includes('{target}')));
    }
  }
});

test('repairs one bad JSON action, counts requests immediately, and falls back once budget is spent', async () => {
  let requests = 0;
  const moment = [];
  const game = makeSession({ adapter: { async generate() {
    requests++;
    moment.push(game.usage.calls);
    return { text: requests === 1 ? '{broken' : '{"text":"Let’s pick a target tonight."}', usage: { inputTokens: 9, outputTokens: 3, totalTokens: 12 } };
  } }, limits: { calls: 2, concurrency: 1 } });
  await game.run();
  assert.deepEqual(moment, [1, 2]);
  assert.equal(game.usage.calls, 2);
  assert.equal(game.usage.reportedCalls, 2);
  assert.equal(game.usage.totalTokens, 24);
  assert.equal(game.commits[0].meta.mode, 'model');
  assert.ok(game.commits.slice(1).some(entry => entry.meta.reason === 'budget'));
  const diagnostic = game.memory.bySeat[game.commits[0].action.actor].observation;
  assert.match(diagnostic.messages[0].content, /The previous action had an invalid format or target/);
});

test('human votes first, AI ballots remain sealed, and concurrency is bounded', async () => {
  const game = makeSession();
  while (!pending(game.getState()).some(action => action.actor === 1 && action.kind === 'vote')) game.step();
  let requests = 0;
  let active = 0;
  let maxActive = 0;
  const controller = new AbortController();
  const adapter = { async generate(messages) {
    active++;
    requests++;
    maxActive = Math.max(maxActive, active);
    const data = JSON.parse(messages[1].content);
    assert.ok(data.recentPublic.every(event => event.kind !== 'votes'));
    await new Promise(resolve => setTimeout(resolve, 6));
    active--;
    return { text: JSON.stringify({ target: data.targets[0] ?? null }) };
  } };
  await game.run({ adapter, limits: { concurrency: 2 } });
  assert.equal(requests, 0);
  const first = pending(game.getState()).find(action => action.actor === 1);
  let state = submit(game.getState(), first, { target: first.targets[0] });
  const startPhase = state.phase.id;
  await game.run({ getState: () => state, signal: controller.signal, adapter, limits: { concurrency: 2 }, commit(action, payload) {
    state = submit(state, action, payload);
    if (state.phase.id !== startPhase) controller.abort();
  } });
  assert.equal(maxActive, 2);
  assert.ok(requests > 2);
});

test('model speeches follow table order and observe the preceding human or model speech', async () => {
  let game;
  for (let seed = 1; seed < 30; seed++) {
    const candidate = makeSession({ seed });
    while (!candidate.getState().winner && candidate.getState().phase.kind !== 'day_discussion') candidate.step();
    const { actors } = candidate.getState().phase;
    if (actors.indexOf(1) > 0 && actors.indexOf(1) < actors.length - 1) {
      game = candidate;
      break;
    }
  }
  assert.ok(game);
  const order = [...game.getState().phase.actors];
  const received = [];
  let active = 0;
  let maxActive = 0;
  const adapter = { async generate(messages) {
    const data = JSON.parse(messages[1].content);
    received.push({
      speaker: data.publicRound.speaker,
      before: data.recentPublic.filter(event => event.kind === 'speak').map(event => event.seat),
      lastText: data.recentPublic.at(-1)?.text,
    });
    active++;
    maxActive = Math.max(maxActive, active);
    await Promise.resolve();
    active--;
    return { text: JSON.stringify({ text: 'Seat ' + data.self.id + '’s speech' }) };
  } };
  await game.run({ adapter, limits: { concurrency: 8 } });
  assert.equal(pending(game.getState())[0].actor, 1);
  assert.deepEqual(game.commits.map(({ action }) => action.actor), order.slice(0, order.indexOf(1)));
  game.step({ text: 'The human speaks on their own turn.' });
  await game.run({ adapter, limits: { concurrency: 8 } });
  assert.equal(maxActive, 1);
  assert.deepEqual(received.map(({ speaker }) => speaker), order.filter(id => id !== 1));
  for (const { speaker, before } of received) assert.deepEqual(before, order.slice(0, order.indexOf(speaker)));
  assert.equal(received.find(({ speaker }) => speaker === order[order.indexOf(1) + 1]).lastText, 'The human speaks on their own turn.');
  assert.ok(game.commits.every(({ meta }) => meta.mode === 'model'));
});

test('late replies from a cancelled, already-resolved action cannot commit', async () => {
  for (const invalidate of ['abort', 'resolve']) {
    const controller = new AbortController();
    const game = makeSession({ signal: controller.signal });
    let deliver;
    const response = new Promise(resolve => { deliver = resolve; });
    const running = game.run({ adapter: { generate: () => response } });
    assert.equal(game.usage.calls, 1);
    if (invalidate === 'abort') controller.abort();
    else game.step();
    deliver({ text: '{"text":"Late speech"}' });
    await running;
    assert.equal(game.commits.length, 0);
    assert.ok(!game.getState().events.some(event => event.text === 'Late speech'));
  }
});

test('connection test uses Chat Completions, avoids redirects and reports real tokens', async () => {
  const seen = [];
  const adapter = createModelAdapter({
    baseUrl: 'https://service.example/v1/',
    model: 'demo',
    key: 'only-in-header',
    fetchImpl: async (url, init) => {
      seen.push({ url, init });
      return new Response(JSON.stringify({
        choices: [{ message: { content: '{"ok":true}', reasoning_content: 'discard' } }],
        usage: { prompt_tokens: 10, completion_tokens: 2 },
      }));
    },
  });
  const outcome = await adapter.test();
  assert.equal(seen[0].url, 'https://service.example/v1/chat/completions');
  assert.equal(seen[0].init.redirect, 'error');
  assert.equal(seen[0].init.headers.Authorization, 'Bearer only-in-header');
  assert.ok(!seen[0].init.body.includes('only-in-header'));
  assert.deepEqual(outcome.usage, { inputTokens: 10, outputTokens: 2, totalTokens: 12 });
  assert.equal(JSON.stringify(outcome).includes('discard'), false);
  assert.throws(() => completionEndpoint('https://user:password@service.example/v1'));
});

test('hung transport times out, and rate-limited bodies with credentials stay out of errors', async () => {
  const settings = { baseUrl: 'https://service.example', model: 'demo', key: 'private-use-only' };
  const hung = createModelAdapter({ ...settings, timeoutMs: 5, fetchImpl: () => new Promise(() => {}) });
  await assert.rejects(hung.generate([]), { code: 'timeout' });
  const rateLimited = createModelAdapter({ ...settings, fetchImpl: () => new Response(settings.key, { status: 429 }) });
  await assert.rejects(rateLimited.generate([]), error => error.code === 'rate_limit' && !error.message.includes(settings.key));
  const game = makeSession({ adapter: hung });
  await game.run();
  assert.equal(game.usage.calls, 1);
  assert.ok(game.commits.every(entry => entry.meta.reason === 'timeout'));
});

test('a whole game runs through a real HTTP connection to a simulated provider', async () => {
  const requestBodies = [];
  const syntheticKey = 'test-fixture-key-no-live-service';
  const server = createServer(async (request, response) => {
    if (request.method !== 'POST' || request.url !== '/v1/chat/completions'
      || request.headers.authorization !== 'Bearer ' + syntheticKey) {
      response.writeHead(400).end();
      return;
    }
    let body = '';
    for await (const piece of request) body += piece;
    const parsed = JSON.parse(body);
    requestBodies.push(parsed);
    const observation = JSON.parse(parsed.messages[1].content);
    const payload = observation.maxTextLength ? { text: 'This round I’ll judge from the public information so far.' }
      : observation.canSave !== undefined ? { potion: observation.canSave ? 'save' : 'pass' }
        : { target: observation.targets[0] ?? null };
    response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
      choices: [{ message: { content: JSON.stringify(payload) } }],
      usage: { prompt_tokens: 7, completion_tokens: 4, total_tokens: 11 },
    }));
  });
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    const adapter = createModelAdapter({ baseUrl: 'http://127.0.0.1:' + port + '/v1', model: 'mock-werewolf', key: syntheticKey });
    const game = makeSession({ humanRole: 'wolf', seed: 18, adapter, limits: { calls: 100 } });
    for (let cycle = 0; !game.getState().winner && cycle < 80; cycle++) {
      await game.run();
      if (game.getState().winner) break;
      assert.equal(pending(game.getState())[0].actor, 1);
      game.step();
    }
    assert.ok(game.getState().winner);
    assert.ok(requestBodies.length > 10);
    assert.equal(game.usage.calls, requestBodies.length);
    assert.equal(game.usage.totalTokens, requestBodies.length * 11);
    assert.equal(game.usage.fallbacks, 0);
    assert.equal(JSON.stringify({ game: game.getState(), memory: game.memory, requestBodies }).includes(syntheticKey), false);
    assert.ok(game.commits.every(entry => entry.meta.mode === 'model'));
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('extracts JSON from reasoning wrappers, softly trims slightly long speeches, and carries private notes & board ledger', () => {
  const speakAction = { kind: 'speak', maxLength: 30 };
  const wrapped = '<think>I need to go over yesterday’s votes first.</think>\nOK, here is my speech:\n```json\n{"text":"I think #4 contradicted themselves; I suggest we vote #4 today.","suspect":4,"evidence":["p:2"],"note":"Keep watching #4’s partner tomorrow"}\n```';
  const parsed = parseDecision(wrapped, { kind: 'speak', maxLength: 120 }, { allowTrim: true });
  assert.deepEqual(parsed, {
    payload: { text: 'I think #4 contradicted themselves; I suggest we vote #4 today.' },
    suspect: 4,
    evidence: ['p:2'],
    note: 'Keep watching #4’s partner tomorrow',
  });

  const slightlyLong = JSON.stringify({ text: 'First point is complete. The second runs over the limit.' });
  const trimmed = parseDecision(slightlyLong, speakAction, { allowTrim: true });
  assert.ok(trimmed);
  assert.ok(Array.from(trimmed.payload.text).length <= 30);
  assert.equal(trimmed.payload.text, 'First point is complete.');

  const state = newGame({ humanRole: 'villager', seed: 88 });
  const view = observe(state, 2);
  view.day = 2;
  view.phase = 'day_discussion';
  view.legal = { kind: 'speak', targets: [], maxLength: 320, allowPass: true };
  view.events = [
    { id: 'p:1', day: 1, kind: 'death', seat: 3, text: '#3 died last night.' },
    { id: 'p:2', day: 1, kind: 'speak', seat: 5, text: 'I claim seer: last night I checked #4 and they are a wolf.' },
    { id: 'p:2b', day: 1, kind: 'speak', seat: 2, text: '#5 claims seer and calls #4 a wolf. Do you believe #5 is the seer?' },
    { id: 'p:3', day: 1, kind: 'votes', revote: false, text: 'First-round votes.', votes: [{ actor: 1, target: 4 }, { actor: 2, target: 4 }, { actor: 4, target: 5 }] },
    { id: 'p:4', day: 1, kind: 'death', seat: 4, text: '#4 was banished by vote.' },
  ];
  assert.equal(compactBallotSummary(view.events[3]), 'D1 first round: 1,2→#4(2); 4→#5(1)');
  const n1 = view.seats[0].name;
  const n2 = view.seats[1].name;
  const n3 = view.seats[2].name;
  const n4 = view.seats[3].name;
  const n5 = view.seats[4].name;
  assert.equal(compactBallotSummary(view.events[3], view.seats), `D1 first round: ${n1},${n2}→${n4}(2); ${n4}→${n5}(1)`);
  const ledger = buildBoardLedger(view);
  assert.deepEqual(ledger.casualties, [`D1 died at night: ${n3}`, `D1 banished: ${n4}`]);
  assert.deepEqual(ledger.ballots, [`D1 first round: ${n1},${n2}→${n4}(2); ${n4}→${n5}(1)`]);
  assert.deepEqual(ledger.roleClaims, [`D1 ${n5} claimed seer`]);

  const mem = updateMemory(view, parsed, null);
  assert.equal(mem.note, 'Keep watching #4’s partner tomorrow');
  const [, userMsg] = buildRequest(view, mem);
  const reqData = JSON.parse(userMsg.content);
  assert.deepEqual(reqData.boardLedger, ledger);
  assert.equal(reqData.previousJudgement.note, 'Keep watching #4’s partner tomorrow');
});

test('injects canon per-character few-shots and strips seat numbers into character names', () => {
  const state = newGame({ spectator: true, size: 6, seed: 303 });
  const seats = state.seats.map(seat => ({ id: seat.id, name: seat.name }));
  const sampleRaw = JSON.stringify({
    text: `I think #2 ${seats[1].name} and player 4 contradict each other, so vote seat 4.`,
    note: `Watch #2 and #4`,
  });
  const parsed = parseDecision(sampleRaw, { kind: 'speak', maxLength: 120 }, { allowTrim: true, seats });
  assert.equal(parsed.payload.text, `I think ${seats[1].name} and ${seats[3].name} contradict each other, so vote ${seats[3].name}.`);
  assert.equal(parsed.note, `Watch ${seats[1].name} and ${seats[3].name}`);
  assert.equal(/(?:#|seat |player )\d/i.test(parsed.payload.text), false);

  for (const ch of [...CHARACTERS, HUMAN_AVATARS.lumine]) {
    const shots = characterFewShots({ characterId: ch.id, name: ch.name });
    assert.ok(shots.canon.length >= 2, ch.id);
    assert.ok(shots.day.length >= 2, ch.id);
    assert.ok(shots.wolfChat.length > 10, ch.id);
    const allLines = [...shots.canon, ...shots.day, shots.wolfChat].join('\n');
    assert.equal(/(?:#|seat |player )\d/i.test(allLines), false, `${ch.id} few-shots should not use numeric seat labels`);
    assert.equal(allLines.includes('Hunter'), false, `${ch.id} few-shots must not leak hunter role into 6-seat boards`);
  }

  const view = observe(state, 2);
  view.phase = 'day_discussion';
  view.legal = { kind: 'speak', targets: [], maxLength: 320, allowPass: true };
  const [sysMsg] = buildRequest(view);
  const expectedShots = CHARACTER_FEWSHOTS[view.self.characterId];
  assert.ok(sysMsg.content.includes(expectedShots.canon[0]));
  assert.ok(sysMsg.content.includes(expectedShots.day[0]));
  assert.ok(sysMsg.content.includes('Never use seat numbers'));
});

test('adapter retries transient 429 rate limits and scheduler stopOnError surfaces real failures with live progress', async () => {
  let attempts = 0;
  const adapter = createModelAdapter({
    baseUrl: 'https://service.example/v1',
    model: 'deepseek-chat',
    key: 'ephemeral-key',
    retries: 2,
    retryDelayMs: 5,
    fetchImpl: async () => {
      attempts++;
      if (attempts < 3) return new Response('rate limit', { status: 429 });
      return new Response(JSON.stringify({ choices: [{ message: { content: '{"ok":true}' } }] }));
    },
  });
  const ok = await adapter.test();
  assert.equal(ok.ok, true);
  assert.equal(attempts, 3);

  const progressUpdates = [];
  const failingAdapter = {
    async generate() {
      const err = new Error('The model service refused authorisation.');
      err.code = 'authorization';
      throw err;
    },
  };
  let state = newGame({ spectator: true, size: 6, seed: 19 });
  await assert.rejects(
    runAI({
      getState: () => state,
      adapter: failingAdapter,
      memory: createMemory(),
      usage: createUsage(),
      stopOnError: true,
      onProgress: info => progressUpdates.push(info),
      commit(action, payload) { state = submit(state, action, payload); },
    }),
    { code: 'authorization' },
  );
  assert.ok(progressUpdates.some(item => item.busy && item.actors.length > 0));
  assert.deepEqual(progressUpdates.at(-1), { busy: false, actors: [], kind: null });
});
