// Turns structured engine events into plain Chinese, for the record and for model prompts.
import { ROLES } from './engine.mjs';

/** "林溪（3号）"; the human seat reads "你（1号）" for the human, "1号" for everyone else. */
export function label(cast, id, { you = true } = {}) {
  if (id === null || id === undefined) return '无人';
  const p = cast[id - 1];
  if (!p) return id + '号';
  if (p.human) return you ? `你（${id}号）` : `${id}号`;
  return `${p.name}（${id}号）`;
}

export const seatNo = id => id + '号';
const list = (cast, ids, o) => ids.map(id => label(cast, id, o)).join('、');
const CAUSE = { wolves: '被狼人刀死', poison: '被女巫毒死', shot: '被猎人带走' };
const DIRECTION = { clockwise: '顺时针', anticlockwise: '逆时针' };
const PHASE = {
  night: d => `第 ${d} 夜，天黑请闭眼。`,
  day: d => `第 ${d} 天，天亮了。`,
  vote: () => '放逐投票开始。',
};

export function tallyText(cast, votes, o = {}) {
  const groups = new Map();
  const abstain = [];
  for (const { from, target } of votes) {
    if (target === null) abstain.push(from);
    else groups.set(target, [...(groups.get(target) || []), from]);
  }
  const parts = [...groups].sort((a, b) => b[1].length - a[1].length || a[0] - b[0])
    .map(([t, fs]) => `${label(cast, t, o)}${fs.length} 票（${fs.map(seatNo).join(' ')}）`);
  if (abstain.length) parts.push(`弃票：${abstain.map(seatNo).join(' ')}`);
  return parts.join('；') || '无人投票';
}

/** One line of text for an event. Returns '' for events that carry no story. */
export function narrate(e, cast, o = {}) {
  switch (e.kind) {
    case 'phase':
      if (e.phase === 'runoff') return `${list(cast, e.candidates, o)}平票，进入 PK，每人再发言一次。`;
      if (e.phase === 'revote') return `在${list(cast, e.candidates, o)}之间重新投票，PK 台上的玩家不投票。`;
      return PHASE[e.phase]?.(e.day) ?? '';
    case 'dawn': {
      const deaths = e.deaths.length ? `昨晚${list(cast, e.deaths, o)}死亡。` : '昨晚是平安夜。';
      const shot = e.shot ? `${label(cast, e.shot.from, o)}是猎人，开枪带走了${label(cast, e.shot.target, o)}。` : '';
      return `${deaths}${shot}今天${DIRECTION[e.direction] || ''}发言：${e.order.map(seatNo).join(' → ')}。`;
    }
    case 'speech': return e.text || '（过）';
    case 'votes': return (e.round === 2 ? 'PK 投票：' : '投票：') + tallyText(cast, e.votes, o);
    case 'banish': return e.seat === null ? '今天无人被放逐。' : `${label(cast, e.seat, o)}被放逐。`;
    case 'shot': return e.target === null ? `${label(cast, e.seat, o)}（猎人）选择不开枪。` : `${label(cast, e.seat, o)}亮出猎人牌，开枪带走${label(cast, e.target, o)}。`;
    case 'wolf_kill': return `狼队决定刀${label(cast, e.target, o)}。票型：${tallyText(cast, e.votes, o)}。`;
    case 'inspect': return `查验：${label(cast, e.target, o)}${e.wolf ? '是狼人（查杀）' : '是好人（金水）'}。`;
    case 'witch_sees': return `今晚狼人刀的是${label(cast, e.target, o)}。`;
    case 'potion':
      if (e.potion === 'save') return `对${label(cast, e.target, o)}使用了解药。`;
      if (e.potion === 'poison') return `对${label(cast, e.target, o)}使用了毒药。`;
      return '今晚没有用药。';
    case 'death_cause': return `${label(cast, e.seat, o)}${CAUSE[e.cause] || e.cause}。`;
    case 'result': return e.winner === 'wolf' ? '狼人获胜。' : '好人获胜。';
    default: return '';
  }
}

/** Who is speaking or acting in an event, for the transcript's left column. */
export function actorOf(e) {
  return ['speech', 'inspect', 'witch_sees', 'potion', 'shot'].includes(e.kind) ? e.seat : null;
}

export const roleName = role => ROLES[role]?.name ?? role;
