export const ROLES = Object.freeze({
  wolf: {
    name: 'Wolf',
    description: 'Knows who the other wolves are. Each night talks it over with the pack, then picks a good player to attack.',
    count: 3,
    alignment: 'wolf',
  },
  villager: {
    name: 'Villager',
    description: 'Finds the wolves through speeches and votes.',
    count: 3,
    alignment: 'village',
  },
  seer: {
    name: 'Seer',
    description: 'Each night checks one other living player and learns whether they are good or a wolf.',
    count: 1,
    alignment: 'village',
  },
  witch: {
    name: 'Witch',
    description: 'Has one antidote and one poison for the whole game. The antidote saves that night’s wolf victim; the poison eliminates another living player.',
    count: 1,
    alignment: 'village',
  },
  hunter: {
    name: 'Hunter',
    description: 'If killed by the wolves or banished by vote, may shoot and take down one living player.',
    count: 1,
    alignment: 'village',
  },
})

export const BOARDS = Object.freeze({
  6: Object.freeze({ wolf: 2, villager: 2, seer: 1, witch: 1, hunter: 0 }),
  9: Object.freeze({ wolf: 3, villager: 3, seer: 1, witch: 1, hunter: 1 }),
  12: Object.freeze({ wolf: 4, villager: 5, seer: 1, witch: 1, hunter: 1 }),
})

export const RULES = [
  ['Setup', 'Choose a game of 6, 9 or 12. You take one seat and AI plays the others. Roles and characters are dealt independently. Older saves keep the rules they started with.'],
  ['Nightfall', 'The wolves speak in a random order, each living wolf once, then vote on a kill together. The good player with the most votes becomes the target; ties go to the lowest seat number. Then the seer checks, and the witch decides whether to use a potion.'],
  ['Potions', 'On the first night the witch may use the antidote on herself. At most one potion per night, and each potion only once per game. If the poison and the wolves hit the same player, it counts as poisoning.'],
  ['Dawn', 'The number and seats of the night’s deaths are announced together at dawn. Wolf kills and poisonings are recorded at the same time in seat order, and only then is the hunter’s shot resolved. A poisoned hunter cannot shoot.'],
  ['Day speeches', 'There is no sheriff. Each day the host draws a direction and the speeches go seat by seat around the table, skipping eliminated seats. If someone died last night, the first speaker is the first living player next to the lowest of those seats; after a peaceful night it is a randomly drawn living player.'],
  ['Banishment and ties', 'All living players vote at once; the votes are revealed together, and nobody may vote for themselves. If the top votes are tied in the first round, the candidates each speak once in the day’s original order, and the living off-stage players then vote among the candidates. If it ties again, or there are no off-stage voters, nobody is banished.'],
  ['Last words and the shot', 'A banished player gets one set of last words. A banished hunter then decides whether to shoot. Players who die at night or are shot get no last words.'],
  ['Winning', 'The winner is decided after deaths and ability chains are resolved. The good side wins when no wolves remain. The wolves win while any remain and their number reaches or exceeds the living good players.'],
  ['Hidden roles', 'An eliminated player’s seat is shown, but not their role. If the hunter shoots, the banishment or dawn announcement shows the shot. All roles and night actions are revealed at the end.'],
]

export const SPEECH_LIMITS = Object.freeze({ speak: 700, wolf_chat: 320, last_words: 520 })

const temperament = [
  ['Straight to the point', 'high', 'Names a suspicion first, then looks for counter-evidence'],
  ['Gentle and brief', 'low', 'Compares different people’s timelines'],
  ['Clear and orderly', 'medium', 'Values consistency between promises and votes'],
  ['Likes a rhetorical question', 'medium', 'Keeps chasing the same contradiction'],
  ['Careful and restrained', 'low', 'Keeps two explanations open in parallel'],
  ['Fast, with little preamble', 'high', 'Takes a clear stance before canvassing votes'],
  ['Loves a small example', 'medium', 'Compares different accounts of the same event'],
  ['Steady voice', 'low', 'Infers relationships from voting patterns'],
  ['Direct, and willing to change their mind', 'high', 'States a hypothesis first, then adjusts to new evidence'],
]

export const PERSONALITIES = temperament.map(([tone, risk, habit]) => ({ tone, risk, habit }))
export const SEAT_NAMES = ['You', 'Lan', 'Qinghe', 'Songsheng', 'Xiaoman', 'Yezhou', 'Lizi', 'Beichen', 'Bailu']
