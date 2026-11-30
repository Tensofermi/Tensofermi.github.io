const speechKinds = new Set(['speak', 'wolf_chat', 'last_words']);
const deathKinds = new Set(['death', 'shoot']);

function seatName(view, id) {
  const seat = view.seats.find(candidate => candidate.id === id);
  return seat ? id + ' 号 ' + seat.name : id + ' 号';
}

function voteSummary(event, view) {
  const votes = new Map();
  for (const { target } of event.votes ?? []) {
    if (target != null) votes.set(target, (votes.get(target) ?? 0) + 1);
  }
  return Array.from(votes, ([target, count]) => ({ target, count }))
    .sort((left, right) => right.count - left.count || left.target - right.target)
    .map(({ target, count }) => {
      const name = view?.seats?.find(seat => seat.id === target)?.name;
      return (name ? name + ' · ' : '') + target + ' 号 ' + count + ' 票';
    }).join('  |  ');
}

function tallyMap(event) {
  const counts = {};
  for (const { target } of event.votes ?? []) {
    if (target != null) counts[target] = (counts[target] ?? 0) + 1;
  }
  return counts;
}

export function speakingOrderLabel(event) {
  if (!event?.order?.length) return '';
  const order = event.order.map(id => id + ' 号').join(' → ');
  if (event.phase === 'day_pk') return 'PK 发言顺序 ' + order;
  const direction = { clockwise: '顺时针', counterclockwise: '逆时针' }[event.direction];
  if (!direction) return '发言顺序 ' + order;
  const start = event.anchor == null ? '' : '从 ' + event.anchor + ' 号旁起，';
  return start + direction + '发言\n' + order;
}

function cueFor(events, view, privateChannel = false) {
  const event = events[0];
  if (!event) return null;
  if (speechKinds.has(event.kind)) {
    const subject = seatName(view, event.seat);
    const type = event.kind === 'last_words' ? '遗言' : privateChannel ? '狼队密语' : event.pk ? 'PK 发言' : '发言';
    const next = event.kind === 'last_words' ? '听完遗言' : event.pk ? '下一位 PK 发言' : '下一位发言';
    return {
      title: subject + ' · ' + type,
      detail: event.text,
      kind: 'speech',
      speechKind: event.kind === 'last_words' ? 'last_words' : privateChannel ? 'wolf_chat' : event.pk ? 'pk' : 'day',
      badge: type,
      day: event.day,
      seat: event.seat,
      next,
      privateId: privateChannel ? event.id : undefined,
    };
  }
  if (privateChannel) {
    const labelMap = { wolf_kill: '狼队落刀', inspect: '预言家查验', witch_target: '今夜刀口', use_potion: '女巫用药', shoot: '猎人抉择' };
    const specTitle = labelMap[event.kind] ?? '夜间暗线';
    const title = view.self?.spectator ? specTitle : '你的夜间记录';
    const detailText = events.map(item => item.text).join('\n');
    return {
      title,
      detail: detailText,
      kind: 'private',
      day: event.day,
      next: view.self?.spectator ? '下一条暗线' : '确认知悉',
      privateId: event.id,
      banner: {
        tone: 'private',
        icon: event.kind === 'inspect' ? '✦' : event.kind === 'wolf_kill' ? '☽' : '❖',
        kicker: `第 ${event.day} 夜 · ${view.self?.spectator ? '全知暗线' : '专属密报'}`,
        headline: specTitle,
        subtitle: detailText,
      },
    };
  }
  if (event.phase === 'day_discussion') {
    const casualties = events.filter(item => item.kind === 'death' && item.seat).map(item => item.seat);
    const shotEvents = events.filter(item => item.kind === 'shoot');
    const deathLines = events.slice(1).map(item => item.text).filter(Boolean);
    const orderNote = speakingOrderLabel(event);
    const notes = [orderNote, ...deathLines].filter(Boolean);
    const peaceful = casualties.length === 0;
    const casualtyHeadline = peaceful
      ? '昨夜平安无事'
      : casualties.map(id => seatName(view, id)).join('、') + ' 昨夜出局';
    return {
      title: '第 ' + event.day + ' 天 · 天亮',
      detail: notes.join('\n'),
      kind: 'dawn',
      day: event.day,
      peaceful,
      casualties,
      order: event.order,
      direction: event.direction,
      anchor: event.anchor,
      next: '进入白天发言',
      banner: {
        tone: peaceful ? 'peace' : 'blood',
        icon: peaceful ? '☀' : '✕',
        kicker: `第 ${event.day} 天 · 破晓天亮`,
        headline: casualtyHeadline,
        subtitle: [shotEvents.map(s => s.text).join(' '), orderNote.replace('\n', ' · ')].filter(Boolean).join('\n'),
      },
    };
  }
  if (event.phase === 'day_pk') {
    const orderText = speakingOrderLabel(event) || event.text;
    return {
      title: '平票 PK',
      detail: orderText,
      kind: 'vote',
      subkind: 'pk_start',
      day: event.day,
      candidates: event.candidates ?? [],
      order: event.order,
      next: '开始 PK 自辩',
      banner: {
        tone: 'pk',
        icon: '⚔',
        kicker: `第 ${event.day} 天 · 首轮平票`,
        headline: `${(event.candidates ?? []).map(id => id + ' 号').join('、')} 进入对决自辩`,
        subtitle: orderText.replace('\n', ' · '),
      },
    };
  }
  if (event.phase === 'night') {
    const detail = event.day === 1
      ? (view.self?.spectator ? '夜议启幕，各角色已领受身份牌，夜间暗中行动开始。' : '先确认左下方你的底牌身份。夜幕之中，每个人只看得到自己有权知晓的线索。')
      : '白昼争辩暂告段落，圆桌烛火渐暗，夜间行动开始。';
    return {
      title: '第 ' + event.day + ' 夜 · 入夜',
      detail,
      kind: 'night',
      day: event.day,
      next: '继续',
      banner: {
        tone: 'night',
        icon: '☾',
        kicker: `第 ${event.day} 夜`,
        headline: '天黑请闭眼',
        subtitle: detail,
      },
    };
  }
  if (event.phase === 'day_vote' || event.phase === 'day_revote') {
    const isRevote = event.phase === 'day_revote';
    return {
      title: isRevote ? '平票加投' : '白天投票',
      detail: event.text,
      kind: 'vote',
      subkind: 'vote_start',
      day: event.day,
      candidates: event.candidates,
      next: '进入投票',
      banner: {
        tone: 'vote',
        icon: '⚖',
        kicker: `第 ${event.day} 天 · 表决时刻`,
        headline: isRevote ? 'PK 发言完毕 · 台下加投' : '全员发言完毕 · 开始放逐投票',
        subtitle: event.text,
      },
    };
  }
  if (event.kind === 'votes') {
    const summary = voteSummary(event, view) || event.text;
    return {
      title: event.revote ? '加投结果' : '首轮票型',
      detail: summary,
      kind: 'vote',
      subkind: 'ballots',
      day: event.day,
      revote: Boolean(event.revote),
      ballots: event.votes ?? [],
      tallies: tallyMap(event),
      next: '查看放逐结果',
      banner: {
        tone: 'ballots',
        icon: '❖',
        kicker: `第 ${event.day} 天 · 唱票揭晓`,
        headline: event.revote ? '平票加投结果公开' : '首轮放逐票型公开',
        subtitle: summary,
      },
    };
  }
  if (event.kind === 'result') {
    const wolfWin = event.winner === 'wolf';
    return {
      title: '终局',
      detail: event.text,
      kind: 'result',
      winner: event.winner,
      next: '揭晓终局复盘',
      banner: {
        tone: wolfWin ? 'wolf-win' : 'village-win',
        icon: wolfWin ? '☾' : '☀',
        kicker: '夜议落幕 · 胜负已分',
        headline: wolfWin ? '狼人阵营获胜' : '好人阵营获胜',
        subtitle: '全场真实身份与暗夜轨迹已完整揭晓',
      },
    };
  }
  const casualties = events.filter(item => item.kind === 'death' && item.seat).map(item => item.seat);
  const isShot = event.kind === 'shoot';
  const spared = !isShot && casualties.length === 0;
  const detailText = events.map(item => item.text).join('\n');
  return {
    title: isShot ? '猎枪结算' : '放逐结果',
    detail: detailText,
    kind: 'resolution',
    day: event.day,
    casualties,
    spared,
    isShot,
    next: casualties.length && !isShot ? '听取放逐遗言' : '继续',
    banner: {
      tone: spared ? 'peace' : 'blood',
      icon: isShot ? '⌖' : spared ? '—' : '✕',
      kicker: `第 ${event.day} 天 · ${isShot ? '猎人技能发动' : '投票裁决'}`,
      headline: spared
        ? '再次平票 · 本轮无人放逐'
        : isShot
          ? detailText.split('\n')[0]
          : `${casualties.map(id => seatName(view, id)).join('、')} 被投票放逐`,
      subtitle: spared ? '所有候选人留在场上，即将入夜' : (isShot ? '' : '放逐者将留下最后一次公开遗言'),
    },
  };
}

function groupTimeline(publicEvents, privateEvents = []) {
  const items = [
    ...publicEvents.map(event => ({ event, privateChannel: false })),
    ...privateEvents.map(event => ({ event, privateChannel: true })),
  ];
  if (items.every(({ event }) => Number.isSafeInteger(event.sequence))) {
    items.sort((left, right) => left.event.sequence - right.event.sequence);
  } else {
    const stage = ({ event, privateChannel }) => event.phase === 'night' ? 0 : privateChannel ? 1 : 2;
    items.sort((left, right) => left.event.day - right.event.day || stage(left) - stage(right));
  }
  const units = [];
  for (const { event, privateChannel } of items) {
    const last = units.at(-1);
    const first = last?.events[0];
    if (!privateChannel && !last?.privateChannel && first?.day === event.day && deathKinds.has(event.kind)
      && (first.phase === 'day_discussion' || (first.kind === 'shoot' && last.events.length === 1))) {
      last.events.push(event);
    } else units.push({ events: [event], privateChannel });
  }
  return units;
}

function applyPublic(view, events) {
  const mark = events[0];
  const removed = new Set(events.filter(event => event.kind === 'death' && event.seat).map(event => event.seat));
  const seats = view.seats.map(seat => removed.has(seat.id) ? { ...seat, alive: false } : seat);
  const phase = mark.kind === 'result' ? 'over' : mark.phase ?? (mark.kind === 'last_words' ? 'last_words' : view.phase);
  return {
    ...view, seats, self: { ...view.self, alive: seats.find(seat => seat.id === view.self.id)?.alive ?? view.self.alive },
    phase, day: mark.day, speaker: speechKinds.has(mark.kind) ? mark.seat : undefined, legal: null,
    events: view.events.concat(events),
  };
}

function filterToSeen(view, checkpoint) {
  const publicEvents = view.events.slice(0, checkpoint.publicCount);
  const seenPrivate = new Set(checkpoint.privateIds);
  const privateEvents = view.privateEvents.filter(event => seenPrivate.has(event.id));
  const knownDead = new Set(publicEvents.filter(event => event.kind === 'death' && event.seat).map(event => event.seat));
  const allies = new Set(view.self.teammates ?? []);
  const seats = view.seats.map(({ role, ...seat }) => ({
    ...seat, alive: !knownDead.has(seat.id),
    ...((seat.id === view.self.id || allies.has(seat.id) || view.self.omniscient) && role ? { role } : {}),
  }));
  const marker = publicEvents.at(-1);
  return {
    ...view, seats, self: { ...view.self, alive: !knownDead.has(view.self.id) },
    events: publicEvents, privateEvents, legal: null, speaker: undefined, winner: null,
    phase: checkpoint.phase, day: marker?.day ?? 1,
  };
}

const displayPhases = new Set(['night', 'day_discussion', 'day_vote', 'day_pk', 'day_revote', 'last_words', 'shoot', 'over']);

export function validateCheckpoint(value) {
  return value && Number.isSafeInteger(value.publicCount) && value.publicCount >= 1
    && Array.isArray(value.privateIds) && value.privateIds.every(id => typeof id === 'string')
    && displayPhases.has(value.phase)
    ? {
      publicCount: value.publicCount, privateIds: value.privateIds, phase: value.phase,
      privateCueId: value.privateIds.includes(value.privateCueId) ? value.privateCueId : undefined,
    } : null;
}

export class Playback {
  constructor(view = null, checkpoint = null) {
    this.queue = [];
    this.latest = view;
    this.view = view;
    this.cue = null;
    if (!view) return;
    const seen = validateCheckpoint(checkpoint);
    if (seen && (seen.publicCount < view.events.length || view.privateEvents.some(event => !seen.privateIds.includes(event.id)))) {
      this.view = filterToSeen(view, { ...seen, publicCount: Math.min(seen.publicCount, view.events.length) });
      this.latest = this.view;
      this.push(view);
    }
    const privateCue = this.view.privateEvents.find(event => event.id === seen?.privateCueId);
    const unit = groupTimeline(this.view.events).at(-1);
    this.cue = privateCue ? cueFor([privateCue], this.view, true) : cueFor(unit?.events ?? [], this.view);
  }

  push(view, ownAction = false) {
    if (!this.latest) {
      this.latest = this.view = view;
      return;
    }
    const previous = this.latest;
    const seenPrivate = new Set(previous.privateEvents.map(event => event.id));
    const publicEvents = view.events.slice(previous.events.length);
    const privateEvents = view.privateEvents.filter(event => !seenPrivate.has(event.id));
    let snapshot = { ...previous, legal: null };
    for (const { events, privateChannel } of groupTimeline(publicEvents, privateEvents)) {
      snapshot = privateChannel
        ? { ...snapshot, privateEvents: snapshot.privateEvents.concat(events) }
        : applyPublic(snapshot, events);
      this.queue.push({ view: snapshot, cue: cueFor(events, view, privateChannel) });
    }
    this.latest = view;
    const first = this.queue[0];
    if (ownAction && first?.cue.kind === 'speech' && first.cue.seat === view.self.id) this.advance();
    if (!this.queue.length) this.view = view;
  }

  advance() {
    const frame = this.queue.shift();
    if (!frame) return;
    this.view = this.queue.length ? frame.view : this.latest;
    this.cue = frame.cue;
  }

  skip() {
    if (this.queue.length) this.cue = this.queue.at(-1).cue;
    this.queue = [];
    this.view = this.latest;
  }

  checkpoint() {
    if (!this.view) return null;
    return {
      publicCount: this.view.events.length,
      privateIds: this.view.privateEvents.map(event => event.id),
      phase: this.view.phase,
      privateCueId: this.cue?.privateId,
    };
  }
}

export function readingTime(cue) {
  if (!cue) return 2200;
  const chars = Array.from(cue.detail ?? '').length;
  switch (cue.kind) {
    case 'night':
      return 2700;
    case 'dawn':
      return cue.peaceful ? 3100 : 3900;
    case 'resolution':
      return 3500;
    case 'vote':
      return cue.subkind === 'ballots' ? 3900 : 2800;
    case 'private':
      return Math.min(8000, Math.max(3000, 2000 + chars * 65));
    case 'result':
      return 4200;
    case 'speech':
    default:
      // 约 28ms/字 打字浮现 + 2200ms 停顿思考余韵
      return Math.min(24000, Math.max(4200, 2300 + chars * 95));
  }
}
