// Turns structured engine events into plain English, for the transcript and for model prompts.
import { ROLES } from './engine.mjs';

export function label(cast, id, { you = true } = {}) {
  if (id === null || id === undefined) return 'nobody';
  const p = cast[id - 1];
  if (!p) return '#' + id;
  if (p.name === 'You') return you ? `you (#${id})` : `#${id}`;
  return `${p.name} (#${id})`;
}

const list = (cast, ids, o) => ids.map(id => label(cast, id, o)).join(', ');
const CAUSE = { wolves: 'killed by the wolves', poison: 'poisoned by the witch', shot: 'shot by the hunter' };
const PHASE = {
  night: d => `Night ${d} falls.`,
  day: d => `Day ${d} begins.`,
  vote: () => 'The banishment vote opens.',
};

export function tallyText(cast, votes, o = {}) {
  const groups = new Map();
  const abstain = [];
  for (const { from, target } of votes) {
    if (target === null) abstain.push(from);
    else groups.set(target, [...(groups.get(target) || []), from]);
  }
  const parts = [...groups].sort((a, b) => b[1].length - a[1].length || a[0] - b[0])
    .map(([t, fs]) => `${label(cast, t, o)} ${fs.length} (${fs.map(f => '#' + f).join(' ')})`);
  if (abstain.length) parts.push(`abstained: ${abstain.map(f => '#' + f).join(' ')}`);
  return parts.join('; ') || 'no votes';
}

/** One line of text for an event. Returns '' for events that carry no story. */
export function narrate(e, cast, o = {}) {
  switch (e.kind) {
    case 'phase':
      if (e.phase === 'runoff') return `Tie between ${list(cast, e.candidates, o)}: each gives a run-off speech.`;
      if (e.phase === 'revote') return `Run-off vote between ${list(cast, e.candidates, o)}; the candidates do not vote.`;
      return PHASE[e.phase]?.(e.day) ?? '';
    case 'dawn': {
      const deaths = e.deaths.length ? `${list(cast, e.deaths, o)} died in the night.` : 'Nobody died in the night.';
      const shot = e.shot ? ` ${label(cast, e.shot.from, o)} was the hunter and shot ${label(cast, e.shot.target, o)}.` : '';
      return `${deaths}${shot} Speeches go ${e.direction}: ${e.order.map(id => '#' + id).join(' → ')}.`;
    }
    case 'speech': return e.text || '(passes)';
    case 'votes': return (e.round === 2 ? 'Run-off votes: ' : 'Votes: ') + tallyText(cast, e.votes, o);
    case 'banish': return e.seat === null ? 'Nobody is banished today.' : `${label(cast, e.seat, o)} is banished.`;
    case 'shot': return e.target === null ? `${label(cast, e.seat, o)} (hunter) chose not to shoot.` : `${label(cast, e.seat, o)} reveals the hunter card and shoots ${label(cast, e.target, o)}.`;
    case 'wolf_kill': return `The pack chose ${label(cast, e.target, o)}. Votes: ${tallyText(cast, e.votes, o)}.`;
    case 'inspect': return `Check: ${label(cast, e.target, o)} is ${e.wolf ? 'a WOLF' : 'not a wolf'}.`;
    case 'witch_sees': return `The wolves are attacking ${label(cast, e.target, o)}.`;
    case 'potion':
      if (e.potion === 'save') return `Antidote used on ${label(cast, e.target, o)}.`;
      if (e.potion === 'poison') return `Poison used on ${label(cast, e.target, o)}.`;
      return 'No potion tonight.';
    case 'death_cause': return `${label(cast, e.seat, o)} was ${CAUSE[e.cause] || e.cause}.`;
    case 'result': return e.winner === 'wolf' ? 'The wolves win.' : 'The village wins.';
    default: return '';
  }
}

/** Who is speaking or acting in an event, for the transcript's left column. */
export function actorOf(e) {
  return ['speech', 'inspect', 'witch_sees', 'potion', 'shot'].includes(e.kind) ? e.seat : null;
}

export const roleName = role => ROLES[role]?.name ?? role;
