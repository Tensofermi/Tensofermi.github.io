import { CHARACTERS, HUMAN_AVATARS, SPECTATOR_HOST } from './characters.mjs'
import { BOARDS, PERSONALITIES, ROLES, SEAT_NAMES, SPEECH_LIMITS } from './roles.mjs'

const LEGACY_VERSION = 1
const SHUFFLED_VERSION = 2
const SAVE_VERSION = 3
const HUMAN = 1
const PENDING_ACTIONS = Object.freeze({
  wolf_chat: 'wolf_chat',
  wolf_kill: 'wolf_kill',
  seer: 'inspect',
  witch: 'use_potion',
  night_hunter: 'shoot',
  day_discussion: 'speak',
  day_pk: 'speak',
  day_vote: 'vote',
  day_revote: 'vote',
  last_words: 'last_words',
  day_hunter: 'shoot',
})
const SIMULTANEOUS = new Set(['wolf_kill', 'day_vote', 'day_revote'])

function shuffle(items, seed) {
  const result = [...items]
  let entropy = seed >>> 0
  for (let index = result.length - 1; index > 0; index--) {
    entropy = (entropy + 0x9e3779b9) >>> 0
    let sample = Math.imul(entropy ^ (entropy >>> 16), 0x21f0aaad)
    sample = Math.imul(sample ^ (sample >>> 15), 0x735a2d97)
    const random = (sample ^ (sample >>> 15)) >>> 0
    const other = Math.floor((random / 2 ** 32) * (index + 1))
    ;[result[index], result[other]] = [result[other], result[index]]
  }
  return result
}

function seat(state, id) {
  return state.seats[id - 1]
}

function alive(state, filter = () => true) {
  return state.seats.filter(player => player.alive && filter(player)).map(player => player.id)
}

function playerName(state, id) {
  return !state.spectator && id === HUMAN ? '#1 (you)' : '#' + id + ' ' + seat(state, id).name
}

function append(state, visibility, kind, text, fields = {}) {
  state.events.push({
    id: state.events.length + 1,
    day: state.day,
    kind,
    text,
    ...fields,
    visibility,
  })
}

function buildSeats(roles, seed, version, size, avatar, spectator = false) {
  if (version === LEGACY_VERSION) {
    const personalities = shuffle(PERSONALITIES, seed ^ 0x3917df20)
    return SEAT_NAMES.map((name, index) => ({
      id: index + 1, name, alive: true, role: roles[index],
      personality: { ...personalities[index] },
    }))
  }
  const pool = spectator
    ? shuffle(size <= CHARACTERS.length ? CHARACTERS : [...CHARACTERS, SPECTATOR_HOST], seed ^ 0x3917df20).slice(0, size)
    : [HUMAN_AVATARS[avatar], ...shuffle(CHARACTERS, seed ^ 0x3917df20).slice(0, size - 1)]
  return pool.map((character, index) => ({
    id: index + 1, name: character.name, alive: true, role: roles[index],
    characterId: character.id, personality: { ...character.personality },
  }))
}

function makeGame({ version, gameId, seed, humanRole, size, avatar, spectator = false }) {
  const deck = Object.entries(BOARDS[size]).flatMap(([role, count]) => Array(count).fill(role))
  const roles = shuffle(deck, seed ^ 0x7342eb01)
  if (humanRole && !spectator) {
    const selected = roles.indexOf(humanRole)
    ;[roles[0], roles[selected]] = [roles[selected], roles[0]]
  }
  const state = {
    version,
    gameId,
    seed,
    humanRole: spectator ? null : humanRole,
    ...(version !== LEGACY_VERSION ? { size, avatar } : {}),
    ...(spectator ? { spectator: true } : {}),
    day: 1,
    winner: null,
    seats: buildSeats(roles, seed, version, size, avatar, spectator),
    events: [],
    journal: [],
    potions: { save: true, poison: true },
    hunterUsed: false,
    phaseSerial: 0,
    phase: null,
    night: null,
    dayVote: { candidates: [], exile: null },
  }
  startNight(state)
  return state
}

function hasBoard(size) {
  return Number.isInteger(size) && Object.hasOwn(BOARDS, size)
}

function hasRole(size, role) {
  return role === null || (typeof role === 'string' && Object.hasOwn(BOARDS[size], role) && BOARDS[size][role] > 0)
}

function hasAvatar(avatar) {
  return typeof avatar === 'string' && Object.hasOwn(HUMAN_AVATARS, avatar)
}

export function newGame({
  size = 9, humanRole = null, avatar = 'lumine', spectator = false,
  seed = crypto.getRandomValues(new Uint32Array(1))[0],
} = {}) {
  if (!hasBoard(size)) throw new Error('Unknown table size')
  if (typeof spectator !== 'boolean') throw new Error('Invalid spectator-mode setting')
  const role = spectator || humanRole === '' ? null : humanRole
  if (!hasRole(size, role)) throw new Error('This table size has no such role')
  if (!hasAvatar(avatar)) throw new Error('Unknown player character')
  if (!Number.isSafeInteger(seed) || seed < 0 || seed >= 2 ** 32) throw new Error('The random seed must be an unsigned 32-bit integer')
  return makeGame({ version: SAVE_VERSION, gameId: crypto.randomUUID(), seed, humanRole: role, size, avatar, spectator })
}

function setPhase(state, kind, actors = []) {
  state.phase = {
    id: state.gameId + ':' + ++state.phaseSerial,
    kind,
    actors,
    responses: {},
  }
  if (kind !== 'over' && !actors.length) finishPhase(state)
}

function startNight(state) {
  state.dayVote = { candidates: [], exile: null }
  state.night = { target: null, poison: null, saved: false, deaths: [] }
  append(state, 'public', 'phase', 'Night ' + state.day + '.', { phase: 'night' })
  const wolves = alive(state, player => player.role === 'wolf')
  const order = state.version === LEGACY_VERSION ? wolves : seededOrder(state, wolves, 0xd1b54a35)
  setPhase(state, 'wolf_chat', order)
}

function seededOrder(state, actors, salt) {
  return shuffle(actors, state.seed ^ salt ^ Math.imul(state.day, 0x9e3779b9))
}

function daySpeakingOrder(state, deaths) {
  const actors = alive(state)
  if (state.version === SHUFFLED_VERSION) return { order: seededOrder(state, actors, 0x85ebca6b) }
  const count = state.seats.length
  if (state.version === LEGACY_VERSION) {
    const firstSeat = (state.day - 1) % count + 1
    const order = actors.sort((left, right) => ((left - firstSeat + count) % count) - ((right - firstSeat + count) % count))
    return { order }
  }
  const anchor = deaths.length ? Math.min(...deaths.map(death => death.id)) : undefined
  const firstSeat = anchor ?? seededOrder(state, actors, 0x85ebca6b)[0]
  const [step] = seededOrder(state, [1, -1], 0x1b873593)
  const distance = id => ((id - firstSeat) * step + count) % count
  const order = actors.sort((left, right) => distance(left) - distance(right))
  return {
    order, direction: step === 1 ? 'clockwise' : 'counterclockwise',
    ...(anchor === undefined ? {} : { anchor }),
  }
}

function startDay(state) {
  const dawnIndex = state.events.length
  append(state, 'public', 'phase', 'Day ' + state.day + ': dawn breaks.', { phase: 'day_discussion' })
  const deaths = state.night.deaths
  if (!deaths.length) append(state, 'public', 'death', 'No one died last night.', { seats: [] })
  for (const death of deaths) {
    if (death.cause === 'shot') {
      append(state, 'public', 'shoot', playerName(state, death.from) + ' shot ' + playerName(state, death.id) + '.', {
        seat: death.from, target: death.id,
      })
    }
    append(state, 'public', 'death', playerName(state, death.id) + ' died last night.', { seat: death.id })
  }
  state.night = null
  if (finishIfWon(state)) return
  const speaking = daySpeakingOrder(state, deaths)
  const { order } = speaking
  if (state.version !== LEGACY_VERSION) Object.assign(state.events[dawnIndex], speaking, { order: [...order] })
  setPhase(state, 'day_discussion', order)
}

function finishDay(state) {
  if (finishIfWon(state)) return
  state.day++
  startNight(state)
}

function finishIfWon(state) {
  const wolves = alive(state, player => player.role === 'wolf').length
  const villagers = alive(state).length - wolves
  if (wolves && wolves < villagers) return false
  state.winner = wolves ? 'wolf' : 'village'
  append(state, 'public', 'result', wolves ? 'The wolves win.' : 'The good side wins.', { winner: state.winner })
  setPhase(state, 'over')
  return true
}

function nextAction(state, actor) {
  const kind = PENDING_ACTIONS[state.phase.kind]
  const phaseId = state.phase.id
  const action = { id: phaseId + '/' + actor + '/' + kind, phaseId, actor, kind, targets: [], allowPass: false }
  if (Object.hasOwn(SPEECH_LIMITS, kind)) return { ...action, maxLength: SPEECH_LIMITS[kind], allowPass: true }
  if (kind === 'wolf_kill') return { ...action, targets: alive(state, player => player.role !== 'wolf') }
  if (kind === 'use_potion') {
    const victim = state.night.target
    return { ...action, allowPass: true, victim, canSave: state.potions.save && victim !== null && (actor !== victim || state.day === 1),
      canPoison: state.potions.poison && alive(state, player => player.id !== actor).length > 0,
      targets: state.potions.poison ? alive(state, player => player.id !== actor) : [],
    }
  }
  const eligible = kind === 'vote' && state.phase.kind === 'day_revote' ? state.dayVote.candidates : alive(state)
  const targets = eligible.filter(id => id !== actor)
  return { ...action, targets, allowPass: kind === 'shoot' || targets.length === 0 }
}

export function pending(state) {
  if (state.winner) return []
  const actors = state.phase.actors.filter(actor => !Object.hasOwn(state.phase.responses, actor))
  const open = SIMULTANEOUS.has(state.phase.kind) ? actors : actors.slice(0, 1)
  return open.map(actor => nextAction(state, actor))
}

function accepts(action, payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return false
  const keys = Object.keys(payload)
  if (action.maxLength) {
    return keys.length === 1 && keys[0] === 'text' && typeof payload.text === 'string'
      && Array.from(payload.text.trim()).length <= action.maxLength
  }
  if (action.kind === 'use_potion') {
    if (payload.potion === 'poison') {
      return keys.length === 2 && keys.includes('potion') && keys.includes('target')
        && action.canPoison && action.targets.includes(payload.target)
    }
    return keys.length === 1 && keys[0] === 'potion'
      && (payload.potion === 'pass' || (payload.potion === 'save' && action.canSave))
  }
  return keys.length === 1 && keys[0] === 'target'
    && (action.targets.includes(payload.target) || (payload.target === null && action.allowPass))
}

function currentAction(state, action) {
  if (!action || action.phaseId !== state.phase.id) return undefined
  return pending(state).find(candidate => candidate.id === action.id
    && candidate.actor === action.actor && candidate.kind === action.kind)
}

export function validate(state, action, payload) {
  const actual = currentAction(state, action)
  return actual ? accepts(actual, payload) : false
}

function recordSpeech(state, action, payload) {
  if (!action.maxLength) return
  const audience = action.kind === 'wolf_chat' ? alive(state, player => player.role === 'wolf') : 'public'
  const text = payload.text || '(Passed.)'
  append(state, audience, action.kind, text, {
    seat: action.actor,
    ...(state.phase.kind === 'day_pk' ? { pk: true } : {}),
  })
}

function applyAction(state, action, payload) {
  state.phase.responses[action.actor] = payload
  state.journal.push({ id: action.id, payload })
  recordSpeech(state, action, payload)
  if (state.phase.actors.length === Object.keys(state.phase.responses).length) finishPhase(state)
}

function canonicalPayload(action, payload) {
  return action.maxLength ? { text: payload.text.trim() } : { ...payload }
}

export function submit(state, action, payload) {
  const actual = currentAction(state, action)
  if (!actual || !accepts(actual, payload)) throw new Error('The action is stale, repeated or against the rules')
  const next = structuredClone(state)
  applyAction(next, actual, canonicalPayload(actual, payload))
  return next
}

function ballots(state) {
  return state.phase.actors.map(actor => ({ actor, target: state.phase.responses[actor].target }))
}

function leaders(votes) {
  const counts = new Map()
  for (const { target } of votes) {
    if (target !== null) counts.set(target, (counts.get(target) || 0) + 1)
  }
  const top = Math.max(0, ...counts.values())
  return [...counts.keys()].filter(id => counts.get(id) === top).sort((left, right) => left - right)
}

function wolfVote(state) {
  const votes = ballots(state)
  const target = leaders(votes)[0]
  state.night.target = target
  append(state, [...state.phase.actors], 'wolf_kill', 'The wolves chose ' + playerName(state, target) + '.', { target, votes })
  setPhase(state, 'seer', alive(state, player => player.role === 'seer'))
}

function checkSeer(state) {
  const actor = state.phase.actors[0]
  if (actor) {
    const target = state.phase.responses[actor].target
    const alignment = ROLES[seat(state, target).role].alignment
    append(state, [actor], 'inspect', 'Checked ' + playerName(state, target) + ': they are on the ' + (alignment === 'wolf' ? 'wolf' : 'good') + ' side.', {
      seat: actor, target, alignment,
    })
  }
  const witches = alive(state, player => player.role === 'witch' && (state.potions.poison
    || (state.potions.save && (state.day === 1 || player.id !== state.night.target))))
  setPhase(state, 'witch', witches)
}

function usePotion(state) {
  const actor = state.phase.actors[0]
  if (!actor) return
  const response = state.phase.responses[actor]
  const victim = state.night.target
  append(state, 'recap', 'witch_target', 'The witch learns the wolves’ target: ' + playerName(state, victim) + '.', { seat: actor, target: victim })
  if (response.potion === 'save') {
    state.potions.save = false
    state.night.saved = true
    append(state, [actor], 'use_potion', 'The antidote saved ' + playerName(state, victim) + '.', { seat: actor, target: victim, potion: 'save' })
  }
  if (response.potion === 'poison') {
    state.potions.poison = false
    state.night.poison = response.target
    append(state, [actor], 'use_potion', 'Poison used on ' + playerName(state, response.target) + '.', {
      seat: actor, target: response.target, potion: 'poison',
    })
  }
  if (response.potion === 'pass') append(state, [actor], 'use_potion', 'No potion used tonight.', { seat: actor, potion: 'pass' })
}

function resolveNight(state) {
  const { saved, target, poison } = state.night
  const casualties = new Map()
  if (target !== null && !saved) casualties.set(target, 'wolf')
  if (poison !== null) casualties.set(poison, 'poison')
  const entries = [...casualties.entries()].sort(([left], [right]) => left - right)
  for (const [id, cause] of entries) {
    seat(state, id).alive = false
    state.night.deaths.push({ id, cause })
    append(state, 'recap', 'night_death', playerName(state, id) + (cause === 'poison' ? ' was poisoned.' : ' was killed by the wolves.'), { seat: id, cause })
  }
  const hunter = entries.find(([id, cause]) => cause === 'wolf' && seat(state, id).role === 'hunter')
  if (hunter && !state.hunterUsed) setPhase(state, 'night_hunter', [hunter[0]])
  else startDay(state)
}

function resolveShot(state, night) {
  const actor = state.phase.actors[0]
  const target = state.phase.responses[actor].target
  state.hunterUsed = true
  if (target === null) {
    append(state, [actor], 'shoot', 'The hunter chose not to shoot.', { seat: actor, target })
    return
  }
  seat(state, target).alive = false
  if (night) state.night.deaths.push({ id: target, cause: 'shot', from: actor })
  else {
    append(state, 'public', 'shoot', playerName(state, actor) + ' shot ' + playerName(state, target) + '.', { seat: actor, target })
    append(state, 'public', 'death', playerName(state, target) + ' was shot by the hunter.', { seat: target })
  }
}

function resolveDayVote(state, revote) {
  const votes = ballots(state)
  const summary = revote ? votes.length ? 'Revote result.' : 'No eligible revoters.' : 'First-round votes.'
  append(state, 'public', 'votes', summary, { votes, revote })
  const top = leaders(votes)
  if (top.length > 1 && !revote) {
    state.dayVote.candidates = top
    if (state.version !== SAVE_VERSION) startRevote(state)
    else {
      const dawn = state.events.findLast(event => event.day === state.day && event.phase === 'day_discussion')
      const order = dawn.order.filter(actor => top.includes(actor))
      append(state, 'public', 'phase', 'Tied candidates ' + top.map(id => '#' + id).join(', ') + ' give run-off speeches in turn.', {
        phase: 'day_pk', candidates: top, order: [...order],
      })
      setPhase(state, 'day_pk', order)
    }
    return
  }
  if (top.length !== 1) {
    append(state, 'public', 'death', 'No one is banished this round.', { seats: [] })
    finishDay(state)
    return
  }
  const exile = top[0]
  seat(state, exile).alive = false
  state.dayVote.exile = exile
  append(state, 'public', 'death', playerName(state, exile) + ' was banished by vote.', { seat: exile })
  setPhase(state, 'last_words', [exile])
}

function startRevote(state) {
  const candidates = state.dayVote.candidates
  const voters = alive(state, player => state.version !== SAVE_VERSION || !candidates.includes(player.id))
  append(state, 'public', 'phase', 'Tied candidates ' + candidates.map(id => '#' + id).join(', ') + ' go to the revote.', {
    phase: 'day_revote', candidates,
  })
  setPhase(state, 'day_revote', voters)
}

function finishPhase(state) {
  switch (state.phase.kind) {
    case 'wolf_chat':
      setPhase(state, 'wolf_kill', alive(state, player => player.role === 'wolf'))
      return
    case 'wolf_kill':
      wolfVote(state)
      return
    case 'seer':
      checkSeer(state)
      return
    case 'witch':
      usePotion(state)
      resolveNight(state)
      return
    case 'night_hunter':
      resolveShot(state, true)
      startDay(state)
      return
    case 'day_discussion':
      append(state, 'public', 'phase', 'Banishment vote begins.', { phase: 'day_vote' })
      setPhase(state, 'day_vote', alive(state))
      return
    case 'day_vote':
      resolveDayVote(state, false)
      return
    case 'day_pk':
      startRevote(state)
      return
    case 'day_revote':
      resolveDayVote(state, true)
      return
    case 'last_words': {
      const exile = state.dayVote.exile
      if (seat(state, exile).role === 'hunter' && !state.hunterUsed) setPhase(state, 'day_hunter', [exile])
      else finishDay(state)
      return
    }
    case 'day_hunter':
      resolveShot(state, false)
      finishDay(state)
      return
    default:
      throw new Error('Cannot resolve this phase')
  }
}

/** Recreate authoritative state from the deal and validated actions. */
export function restoreState(raw) {
  if (!raw || ![LEGACY_VERSION, SHUFFLED_VERSION, SAVE_VERSION].includes(raw.version) || typeof raw.gameId !== 'string'
    || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(raw.gameId)
    || !Number.isSafeInteger(raw.seed) || raw.seed < 0 || raw.seed >= 2 ** 32
    || !Array.isArray(raw.journal)) throw new Error('Cannot read a save from this version')
  const legacy = raw.version === LEGACY_VERSION
  const size = legacy ? 9 : raw.size
  const avatar = legacy ? 'plain' : raw.avatar
  const spectator = raw.version === SAVE_VERSION && raw.spectator === true
  if (raw.spectator !== undefined && typeof raw.spectator !== 'boolean') throw new Error('Invalid spectator flag in the save')
  if (!hasBoard(size) || !hasRole(size, raw.humanRole) || !hasAvatar(avatar)) throw new Error('Invalid table size, roles or characters in the save')
  const state = makeGame({ version: raw.version, gameId: raw.gameId, seed: raw.seed, humanRole: raw.humanRole, size, avatar, spectator })
  for (const record of raw.journal) {
    const action = pending(state).find(candidate => candidate.id === record?.id)
    if (!action || !accepts(action, record.payload)) throw new Error('The save contains an invalid action')
    applyAction(state, action, canonicalPayload(action, record.payload))
  }
  return state
}
