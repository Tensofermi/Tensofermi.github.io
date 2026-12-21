// Drives a game: asks the right agent (human, local bot or model) for each pending action, runs
// simultaneous actions in parallel, streams model speeches, and records notes, usage and fallbacks.
import { pending, submit, validate, seatOf } from './engine.mjs';
import { botDecide } from './bot.mjs';
import { modelDecide } from './agent.mjs';

export const SPEEDS = Object.freeze({ slow: 2600, normal: 1300, fast: 300 });
const PUBLIC_PAUSE = new Set(['speak', 'last_words', 'vote']);

const NIGHT_KINDS = new Set(['wolf_chat', 'wolf_kill', 'inspect', 'potion']);
export const isNightAction = action => NIGHT_KINDS.has(action.kind) || action.phase === 'night_shot';

export function whenText(state, action) {
  const names = { wolf_chat: '狼人私聊', wolf_kill: '刀人投票', inspect: '查验', potion: '用药', shoot: '开枪', speak: action.phase === 'runoff' ? 'PK 发言' : '发言', vote: action.phase === 'revote' ? 'PK 投票' : '投票', last_words: '遗言' };
  return `第 ${state.day} ${isNightAction(action) ? '夜' : '天'}${names[action.kind]}`;
}

export function createRunner({ game, agents, concurrency = 3, onChange, onDraft, onHumanTurn, onTrouble }) {
  // game = { state, cast, notes: {seat: [{when, text}]}, trace: [], usage: {...} }
  let running = false;
  let paused = true;
  let speed = 'normal';
  let controller = null;
  let humanWaiter = null;
  const inflight = new Set();

  game.notes ||= {};
  game.trace ||= [];
  game.usage ||= { calls: 0, input: 0, output: 0, fallbacks: 0, byModel: {} };

  const agentOf = seat => agents[seat] || { type: 'bot' };
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  function commit(action, payload, meta) {
    if (!validate(game.state, action, payload)) return false;
    const when = whenText(game.state, action);
    const day = game.state.day;
    const phase = action.phase;
    game.state = submit(game.state, action, payload);
    if (meta?.notes) (game.notes[action.actor] ||= []).push({ when, text: meta.notes });
    game.trace.push({ id: action.id, seat: action.actor, when, day, phase, kind: action.kind, agent: meta?.agent || 'bot', model: meta?.model || null,
      notes: meta?.notes || '', thinking: meta?.thinking || '', ...(meta?.raw ? { raw: meta.raw } : {}), latencyMs: meta?.latencyMs ?? null, fallback: meta?.fallback || null, attempts: meta?.attempts ?? null });
    onChange?.();
    return true;
  }

  function countUsage(model, r) {
    const u = game.usage;
    u.calls++;
    u.input += r.usage?.input || 0;
    u.output += r.usage?.output || 0;
    const m = (u.byModel[model] ||= { calls: 0, input: 0, output: 0, ms: 0 });
    m.calls++; m.input += r.usage?.input || 0; m.output += r.usage?.output || 0; m.ms += r.latencyMs || 0;
  }

  async function act(action) {
    const agent = agentOf(action.actor);
    inflight.add(action.id);
    try {
      if (agent.type === 'model') {
        const label = agent.label;
        try {
          const r = await modelDecide(agent.client, game.state, game.cast, action, {
            notes: game.notes[action.actor] || [], signal: controller.signal,
            onSpeech: text => onDraft?.({ seat: action.actor, text, model: label }),
            onUsage: res => { countUsage(label, res); onChange?.(); },
          });
          if (r && !r.error) return commit(action, r.payload, { agent: 'model', model: label, notes: r.notes, thinking: r.thinking, latencyMs: r.latencyMs, attempts: r.attempts });
          const fb = botDecide(game.state, game.cast, action);
          game.usage.fallbacks++;
          return commit(action, fb.payload, { agent: 'bot', model: label, notes: fb.notes, raw: r?.raw?.slice(0, 2000) || '', fallback: `模型回复无法使用（${r?.error || '空回复'}），这一步由本地机器人代为决定。` });
        } catch (error) {
          if (error.code === 'cancelled') return false;
          paused = true;
          onTrouble?.({ seat: action.actor, model: label, error });
          return false;
        } finally {
          onDraft?.(null);
        }
      }
      const d = botDecide(game.state, game.cast, action);
      return commit(action, d.payload, { agent: 'bot', notes: d.notes });
    } finally {
      inflight.delete(action.id);
    }
  }

  async function loop() {
    if (running) return;
    running = true;
    controller = new AbortController();
    try {
      while (!paused && !game.state.winner) {
        const acts = pending(game.state);
        const machine = acts.filter(a => agentOf(a.actor).type !== 'human' && !inflight.has(a.id));
        const human = acts.find(a => agentOf(a.actor).type === 'human');
        if (machine.length) {
          const batch = machine.slice(0, concurrency);
          const results = await Promise.all(batch.map(act));
          const publicMove = batch.some((a, i) => results[i] && PUBLIC_PAUSE.has(a.kind) && !(a.kind === 'vote' && pending(game.state).some(p => p.kind === 'vote')));
          const allBots = batch.every(a => agentOf(a.actor).type === 'bot');
          if (!paused && publicMove) await sleep(allBots ? SPEEDS[speed] : Math.min(600, SPEEDS[speed]));
          continue;
        }
        if (human) {
          await new Promise(resolve => { humanWaiter = resolve; onHumanTurn?.(human); });
          continue;
        }
        break;
      }
    } finally {
      running = false;
      onChange?.();
    }
  }

  return {
    get game() { return game; },
    get paused() { return paused; },
    get running() { return running; },
    get speed() { return speed; },
    setSpeed(s) { if (SPEEDS[s]) speed = s; },
    play() { paused = false; loop(); onChange?.(); },
    pause() { paused = true; humanWaiter?.(); humanWaiter = null; onChange?.(); },
    stop() { paused = true; controller?.abort(); humanWaiter?.(); humanWaiter = null; },
    humanAction() { return pending(game.state).find(a => agentOf(a.actor).type === 'human') || null; },
    humanSubmit(action, payload) {
      const ok = commit(action, payload, { agent: 'human' });
      if (ok) { const w = humanWaiter; humanWaiter = null; w?.(); }
      return ok;
    },
    setAgent(seat, agent) { agents[seat] = agent; },
    agents,
    seatAlive: id => seatOf(game.state, id).alive,
  };
}
