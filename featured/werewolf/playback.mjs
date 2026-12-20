const speechKinds = new Set(['speak', 'wolf_chat', 'last_words']);
const deathKinds = new Set(['death', 'shoot']);

function seatName(view, id) {
  const seat = view.seats.find(candidate => candidate.id === id);
  return seat ? '#' + id + ' ' + seat.name : '#' + id;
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
      return (name ? name + ' · ' : '') + '#' + target + ' · ' + count + (count === 1 ? ' vote' : ' votes');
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
  const order = event.order.map(id => '#' + id).join(' → ');
  if (event.phase === 'day_pk') return 'Run-off order ' + order;
  const direction = { clockwise: 'clockwise', counterclockwise: 'anticlockwise' }[event.direction];
  if (!direction) return 'Speaking order ' + order;
  const start = event.anchor == null ? '' : 'starting next to #' + event.anchor;
  return 'Speaking order: ' + direction + (start ? ', ' + start : '') + '\n' + order;
}

function cueFor(events, view, privateChannel = false) {
  const event = events[0];
  if (!event) return null;
  if (speechKinds.has(event.kind)) {
    const subject = seatName(view, event.seat);
    const type = event.kind === 'last_words' ? 'Last words' : privateChannel ? 'Wolf whisper' : event.pk ? 'Run-off speech' : 'Speak';
    const next = event.kind === 'last_words' ? 'Done listening' : event.pk ? 'Next run-off speech' : 'Next speaker';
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
    const labelMap = { wolf_kill: 'Wolves’ kill', inspect: 'Seer’s check', witch_target: 'Tonight’s victim', use_potion: 'Witch’s potion', shoot: 'Hunter’s choice' };
    const specTitle = labelMap[event.kind] ?? 'Night secret';
    const title = view.self?.spectator ? specTitle : 'Your night record';
    const detailText = events.map(item => item.text).join('\n');
    return {
      title,
      detail: detailText,
      kind: 'private',
      day: event.day,
      next: view.self?.spectator ? 'Next secret' : 'Understood',
      privateId: event.id,
      banner: {
        tone: 'private',
        icon: event.kind === 'inspect' ? '✦' : event.kind === 'wolf_kill' ? '☽' : '❖',
        kicker: `Night ${event.day} · ${view.self?.spectator ? 'All-seeing view' : 'For your eyes only'}`,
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
      ? 'A peaceful night'
      : casualties.map(id => seatName(view, id)).join(', ') + ' died last night';
    return {
      title: 'Day ' + event.day + ' · dawn',
      detail: notes.join('\n'),
      kind: 'dawn',
      day: event.day,
      peaceful,
      casualties,
      order: event.order,
      direction: event.direction,
      anchor: event.anchor,
      next: 'On to the day’s speeches',
      banner: {
        tone: peaceful ? 'peace' : 'blood',
        icon: peaceful ? '☀' : '✕',
        kicker: `Day ${event.day} · daybreak`,
        headline: casualtyHeadline,
        subtitle: [shotEvents.map(s => s.text).join(' '), orderNote.replace('\n', ' · ')].filter(Boolean).join('\n'),
      },
    };
  }
  if (event.phase === 'day_pk') {
    const orderText = speakingOrderLabel(event) || event.text;
    return {
      title: 'Run-off',
      detail: orderText,
      kind: 'vote',
      subkind: 'pk_start',
      day: event.day,
      candidates: event.candidates ?? [],
      order: event.order,
      next: 'Start the run-off',
      banner: {
        tone: 'pk',
        icon: '⚔',
        kicker: `Day ${event.day} · tied first round`,
        headline: `${(event.candidates ?? []).map(id => '#' + id).join(', ')} go to the run-off`,
        subtitle: orderText.replace('\n', ' · '),
      },
    };
  }
  if (event.phase === 'night') {
    const detail = event.day === 1
      ? (view.self?.spectator ? 'The Night Council begins. Everyone has received a role card, and the secret night actions start.' : 'First check your role card at the bottom left. In the dark, each player sees only the clues they are entitled to.')
      : 'The day’s debate is over, the candles at the table burn low, and the night actions begin.';
    return {
      title: 'Night ' + event.day + ' · nightfall',
      detail,
      kind: 'night',
      day: event.day,
      next: 'Continue',
      banner: {
        tone: 'night',
        icon: '☾',
        kicker: `Night ${event.day}`,
        headline: 'Night falls. Close your eyes.',
        subtitle: detail,
      },
    };
  }
  if (event.phase === 'day_vote' || event.phase === 'day_revote') {
    const isRevote = event.phase === 'day_revote';
    return {
      title: isRevote ? 'Revote' : 'Day vote',
      detail: event.text,
      kind: 'vote',
      subkind: 'vote_start',
      day: event.day,
      candidates: event.candidates,
      next: 'On to the vote',
      banner: {
        tone: 'vote',
        icon: '⚖',
        kicker: `Day ${event.day} · time to vote`,
        headline: isRevote ? 'Run-off speeches done · off-stage revote' : 'Everyone has spoken · banishment vote begins',
        subtitle: event.text,
      },
    };
  }
  if (event.kind === 'votes') {
    const summary = voteSummary(event, view) || event.text;
    return {
      title: event.revote ? 'Revote result' : 'First-round votes',
      detail: summary,
      kind: 'vote',
      subkind: 'ballots',
      day: event.day,
      revote: Boolean(event.revote),
      ballots: event.votes ?? [],
      tallies: tallyMap(event),
      next: 'See who is banished',
      banner: {
        tone: 'ballots',
        icon: '❖',
        kicker: `Day ${event.day} · the count`,
        headline: event.revote ? 'Revote result revealed' : 'First-round banishment votes revealed',
        subtitle: summary,
      },
    };
  }
  if (event.kind === 'result') {
    const wolfWin = event.winner === 'wolf';
    return {
      title: 'Game over',
      detail: event.text,
      kind: 'result',
      winner: event.winner,
      next: 'Reveal the final replay',
      banner: {
        tone: wolfWin ? 'wolf-win' : 'village-win',
        icon: wolfWin ? '☾' : '☀',
        kicker: 'The Night Council ends · the game is decided',
        headline: wolfWin ? 'The wolves win' : 'The good side wins',
        subtitle: 'Every true role and every night action is now revealed',
      },
    };
  }
  const casualties = events.filter(item => item.kind === 'death' && item.seat).map(item => item.seat);
  const isShot = event.kind === 'shoot';
  const spared = !isShot && casualties.length === 0;
  const detailText = events.map(item => item.text).join('\n');
  return {
    title: isShot ? 'The hunter’s shot' : 'Banishment result',
    detail: detailText,
    kind: 'resolution',
    day: event.day,
    casualties,
    spared,
    isShot,
    next: casualties.length && !isShot ? 'Hear the last words' : 'Continue',
    banner: {
      tone: spared ? 'peace' : 'blood',
      icon: isShot ? '⌖' : spared ? '—' : '✕',
      kicker: `Day ${event.day} · ${isShot ? 'The hunter fires' : 'The vote decides'}`,
      headline: spared
        ? 'Tied again · no one is banished this round'
        : isShot
          ? detailText.split('\n')[0]
          : `${casualties.map(id => seatName(view, id)).join(', ')} is banished by vote`,
      subtitle: spared ? 'All candidates stay at the table; night is about to fall' : (isShot ? '' : 'The banished player will now give their last public words'),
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
      // about 28 ms per character of typing, plus a 2200 ms pause to let it land
      return Math.min(24000, Math.max(4200, 2300 + chars * 95));
  }
}
