import { BOARDS, ROLES, RULES, SPEECH_LIMITS } from './roles.mjs'
import { CHARACTERS, HUMAN_AVATARS, SPECTATOR_HOST, characterById } from './characters.mjs'
import { completionEndpoint, DEFAULT_MODEL_SETTINGS, MODEL_PRESETS } from './model.mjs'
import { speakingOrderLabel } from './playback.mjs'
import { PORTRAITS } from './portraits.mjs'

const PHASE_NAMES = {
    night: 'Nightfall', day_discussion: 'Day speeches', day_vote: 'Banishment vote', day_pk: 'Run-off', day_revote: 'Revote',
    shoot: 'Abilities', last_words: 'Last words', over: 'Game over',
}

const EVENT_NAMES = {
    phase: 'Host', death: 'Death notice', votes: 'Votes', speak: 'Table talk', last_words: 'Last words',
    wolf_chat: 'Wolf council', wolf_kill: 'Wolves’ kill', inspect: 'Check result', witch_target: 'Wolf target',
    use_potion: 'Witch’s potion', night_death: 'Night result', shoot: 'Hunter’s action', result: 'Game over',
}
const ACTION_NAMES = {
    speak: 'Your turn to speak in public', wolf_chat: 'Plot with your wolf teammates', last_words: 'Leave your last words',
    vote: 'Cast your banishment vote', wolf_kill: 'Choose tonight’s attack target', inspect: 'Choose tonight’s check', use_potion: 'The witch decides on a potion', shoot: 'The hunter decides whether to shoot',
}
const THINKING_KIND_LABELS = {
    speak: 'prepare a speech', wolf_chat: 'plot with the wolves', last_words: 'compose last words',
    vote: 'weigh the vote', wolf_kill: 'agree on a kill', inspect: 'check a seat', use_potion: 'weigh the potions', shoot: 'choose a shot',
}
const ACTION_HELP = {
    speak: 'You can question, defend, claim a role, or persuade other seats to vote with you.',
    wolf_chat: 'Only the wolves hear this. The kill is chosen after the talk.',
    last_words: 'This is your last public speech.',
    vote: 'Click a portrait at the table above or pick from the list below; all votes are revealed together once everyone has voted.',
    wolf_kill: 'Click a good player’s seat at the table; the pack’s picks are tallied together.',
    inspect: 'Pick a living player; you alone will learn which side they are on.',
    shoot: 'Choose a living seat to take down, or hold your fire.',
}
const TARGET_CTA = { vote: 'Confirm vote', wolf_kill: 'Confirm kill', inspect: 'Confirm check', shoot: 'Shoot', use_potion: 'Use poison' }
const NIGHT_EVENTS = new Set(['wolf_chat', 'wolf_kill', 'inspect', 'witch_target', 'use_potion', 'night_death'])
const PUBLIC_THINKING_KINDS = new Set(['speak', 'last_words', 'vote'])
const SPEECH_EVENTS = new Set(['speak', 'wolf_chat', 'last_words'])
const BOARD_ROLE_NAMES = { wolf: 'wolves', villager: 'villagers' }
const MARK_CYCLE = ['', 'good', 'wolf', 'god', 'trusted']
const MARK_LABELS = { good: 'good?', wolf: 'wolf!', god: 'power?', trusted: 'trusted' }
const AVATAR_STORAGE = 'featured.werewolf.portraits-v1'
const AVATAR_FILE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp'])
const MAX_AVATAR_SIZE = 4 * 1024 * 1024
const allPortraits = [...Object.values(HUMAN_AVATARS), ...CHARACTERS]

function readPortraits() {
    try {
        const saved = JSON.parse(localStorage.getItem(AVATAR_STORAGE) ?? '{}')
        return new Map(allPortraits.flatMap(({ id }) => {
            const url = saved?.[id]
            return typeof url === 'string' && url.length <= 120000 && /^data:image\/(?:webp|png|jpeg);base64,[a-z\d+/]+=*$/i.test(url)
                ? [[id, url]] : []
        }))
    } catch { return new Map() }
}

async function decodePortrait(file) {
    if (!AVATAR_FILE_TYPES.has(file.type) || !file.size || file.size > MAX_AVATAR_SIZE) {
        throw new Error('Choose a PNG, JPG or WebP image under 4 MB.')
    }
    const url = URL.createObjectURL(file)
    try {
        const image = new Image()
        image.src = url
        await image.decode()
        const { naturalWidth: width, naturalHeight: height } = image
        if (!width || !height || width * height > 16000000) throw new Error('Choose a lower-resolution image.')
        const crop = Math.min(width, height)
        const canvas = document.createElement('canvas')
        canvas.width = canvas.height = 128
        canvas.getContext('2d').drawImage(image, (width - crop) / 2, (height - crop) / 2, crop, crop, 0, 0, 128, 128)
        return canvas.toDataURL('image/webp', 0.86)
    } finally { URL.revokeObjectURL(url) }
}

function lobbySeats(size, avatar, spectate = false) {
    const pool = spectate
        ? (size <= CHARACTERS.length ? CHARACTERS : [SPECTATOR_HOST, ...CHARACTERS])
        : [HUMAN_AVATARS[avatar], ...CHARACTERS]
    return Array.from({ length: size }, (_, index) => {
        const profile = pool[index]
        return { id: index + 1, name: profile.name, alive: true, characterId: profile.id }
    })
}

function element(tag, content, className) {
    const node = document.createElement(tag)
    if (content !== undefined) node.textContent = content
    if (className) node.className = className
    return node
}

function text(node, content) {
    if (!node) return
    const value = String(content ?? '')
    if (node.textContent !== value) node.textContent = value
}

function option(label, value) {
    const node = element('option', label)
    node.value = value
    return node
}

function titleOf(role) {
    return ROLES[role]?.name ?? 'Unknown role'
}

function seatLabel(seats, id) {
    const player = seats.find(seat => seat.id === id)
    if (!player) return id == null ? 'abstain' : '#' + id
    return '#' + player.id + ' ' + player.name
}

function actionTitle(view) {
    if (view.legal?.kind === 'speak' && view.phase === 'day_pk') return 'Your run-off defence'
    return ACTION_NAMES[view.legal?.kind]
}

function timelineEntry(event, seats, privately, drawPortrait) {
    const row = element('article', undefined, 'feed-entry')
    if (privately) row.dataset.kind = 'private'
    const heading = element('div', undefined, 'event-heading')
    const speaker = SPEECH_EVENTS.has(event.kind) && seats.find(seat => seat.id === event.seat)
    const byline = element('div', undefined, 'event-byline')
    if (speaker) {
        const portrait = element('div', undefined, 'avatar')
        portrait.setAttribute('aria-hidden', 'true')
        drawPortrait(portrait, speaker)
        byline.append(portrait)
    }
    byline.append(element('strong', speaker ? seatLabel(seats, event.seat) : EVENT_NAMES[event.kind] ?? 'Game record'))
    heading.append(byline)
    const category = NIGHT_EVENTS.has(event.kind) || event.phase === 'night' ? 'Night' : 'Day'
    const stage = event.pk ? ' · run-off' : privately ? ' · private' : ''
    heading.append(element('span', event.day ? category + ' ' + event.day + stage : ''))
    row.append(heading, element('p', event.text))
    const order = speakingOrderLabel(event)
    if (order) row.append(element('p', order.replace('\n', ' · ')))
    if (Array.isArray(event.votes) && event.votes.length) {
        const ballots = element('ul', undefined, 'vote-grid')
        ballots.setAttribute('aria-label', 'Vote by vote')
        for (const vote of event.votes) {
            const actorPlayer = seats.find(seat => seat.id === vote.actor)
            const targetPlayer = vote.target == null ? null : seats.find(seat => seat.id === vote.target)
            const actorText = actorPlayer?.name || ('#' + vote.actor)
            const targetText = vote.target == null ? 'abstain' : (targetPlayer?.name || ('#' + vote.target))
            const item = element('li', actorText + ' → ' + targetText)
            item.title = seatLabel(seats, vote.actor) + ' voted for ' + seatLabel(seats, vote.target)
            ballots.append(item)
        }
        row.append(ballots)
    }
    return row
}

function resultLabel(winner) {
    if (winner === 'wolf') return 'The wolves win'
    if (winner === 'village') return 'The good side wins'
    return 'Developer mode · current game'
}

export function mount(root, handlers) {
    const get = id => root.querySelector('#' + id)
    const nodes = Object.fromEntries([
        'playback-speed', 'speed-control', 'sound-toggle', 'table', 'phase-label', 'phase-count', 'seats',
        'stage-curtain', 'stage-banner', 'stage-banner-icon', 'stage-banner-kicker', 'stage-banner-headline',
        'stage-banner-subtitle', 'role-panel', 'role-capture', 'role-name', 'role-state', 'role-desc', 'role-tools',
        'spectator-controls', 'spectator-mystery', 'spectator-omniscient', 'mark-bar', 'mark-hint', 'clear-marks',
        'turn-panel', 'your-turn-pill', 'turn-title', 'turn-help', 'turn-actions', 'speech-form', 'speech',
        'speech-count', 'speak', 'skip-speech', 'target-form', 'target', 'target-submit', 'target-pass', 'potions',
        'potion-save', 'potion-poison', 'out-actions', 'peek-roles', 'auto-watch', 'skip', 'cancel', 'retry',
        'use-local', 'wait-actions', 'setup', 'setup-title', 'setup-form', 'seat-mode-options', 'mode-options',
        'connection', 'preset-bar', 'base-url', 'model', 'key', 'remember-session-key', 'test', 'test-status',
        'destination', 'setup-role', 'human-role-field', 'human-avatar-field', 'human-role', 'start', 'saved-controls',
        'resume', 'clear', 'back-setup', 'setup-status', 'archive', 'mode-label', 'archive-tabs', 'feed-private',
        'feed-recap', 'feed', 'archive-footer', 'stats', 'developer', 'developer-check', 'observations',
        'rules-dialog', 'rules-title', 'rules-list', 'clear-dialog', 'new-game', 'reconnect', 'replace-notice',
        'board-size', 'lineup', 'human-avatar', 'human-avatar-preview', 'role-avatar', 'avatar-character', 'avatar-file',
        'avatar-image-preview', 'avatar-status', 'avatar-customize', 'restore-avatar', 'advance-playback',
        'playback-avatar', 'playback', 'playback-stage-click', 'playback-pill', 'playback-title', 'playback-paused-hint',
        'playback-detail', 'playback-actions', 'playback-count', 'playback-progress', 'playback-progress-bar',
        'invitation', 'friends-dialog', 'friend-profile', 'friend-avatar', 'friend-name', 'friend-traits',
        'friend-voice', 'friend-source',
    ].map(id => [id, get(id)]))
    const $ = id => nodes[id]
    let displayed = {}
    let activeFeed = 'public'
    let feedKey
    let observationKey
    let lastLegal
    let acceptedAction
    let selectedTarget
    let choosingPoison = false
    let pendingResume = false
    let configuringNew = false
    let previousView
    let lastWolfAction
    let friendChoices = []
    let renderedSize = 0
    let seatElements = []
    let typingTimer = 0
    let typingTargetText = ''
    let typingSourceSignature = ''
    let isTypingNow = false
    let bannerAnimKey = ''

    const portraits = readPortraits()
    const portraitSnapshots = new WeakMap()
    const portraitById = new Map(allPortraits.map(profile => [profile.id, profile]))

    const radio = value => root.querySelector('input[name=mode][value=' + value + ']')
    const seatRadio = value => root.querySelector('input[name=seat-mode][value=' + value + ']')

    const initialPref = handlers.initialModelPref ?? DEFAULT_MODEL_SETTINGS
    $('base-url').value = initialPref.baseUrl || DEFAULT_MODEL_SETTINGS.baseUrl
    $('model').value = initialPref.model || DEFAULT_MODEL_SETTINGS.model
    if ($('remember-session-key')) $('remember-session-key').checked = initialPref.rememberSessionKey !== false
    if (initialPref.sessionKey) $('key').value = initialPref.sessionKey

    if ($('preset-bar')) {
        for (const preset of MODEL_PRESETS) {
            const btn = element('button', preset.label, 'preset-chip')
            btn.type = 'button'
            btn.dataset.preset = preset.id
            $('preset-bar').append(btn)
        }
    }

    for (const profile of Object.values(HUMAN_AVATARS)) $('human-avatar').append(option(profile.name, profile.id))
    $('human-avatar').value = 'lumine'
    for (const profile of allPortraits) $('avatar-character').append(option(profile.name, profile.id))
    for (const [heading, explanation] of RULES) $('rules-list').append(element('dt', heading), element('dd', explanation))

    function stopTyping(completeImmediately = false) {
        if (typingTimer) {
            clearInterval(typingTimer)
            typingTimer = 0
        }
        isTypingNow = false
        delete $('playback').dataset.typing
        if (completeImmediately && typingTargetText) {
            text($('playback-detail'), typingTargetText)
        }
    }

    function runTypewriter(fullText, signature, animate) {
        if (signature === typingSourceSignature) return
        typingSourceSignature = signature
        typingTargetText = fullText
        stopTyping(false)

        const prefersReduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches
        if (!animate || !fullText || prefersReduced) {
            text($('playback-detail'), fullText)
            $('playback-detail').scrollTop = 0
            return
        }

        const chars = Array.from(fullText)
        let index = 0
        isTypingNow = true
        $('playback').dataset.typing = 'true'
        text($('playback-detail'), '')
        $('playback-detail').scrollTop = 0

        const stepMs = chars.length > 140 ? 18 : 26
        typingTimer = setInterval(() => {
            index = Math.min(chars.length, index + (chars.length > 180 ? 2 : 1))
            text($('playback-detail'), chars.slice(0, index).join(''))
            if (index >= chars.length) {
                stopTyping(false)
            }
        }, stepMs)
    }

    function handleStageAdvanceOrComplete() {
        if (isTypingNow) {
            stopTyping(true)
            return
        }
        if (displayed.playing) {
            handlers.advancePlayback?.()
        }
    }

    function drawPortrait(node, profile) {
        const custom = portraits.get(profile.id)
        const artwork = PORTRAITS[profile.id]
        const key = [profile.id, profile.icon, profile.accent, custom, artwork]
        const previous = portraitSnapshots.get(node)
        if (previous?.every((value, index) => value === key[index])) return
        portraitSnapshots.set(node, key)
        node.style.setProperty('--portrait', profile.accent || '#d9b987')
        delete node.dataset.portrait
        node.replaceChildren(profile.icon)
        const imageUrl = custom || artwork?.image
        if (!imageUrl) return
        const image = element('img')
        image.alt = ''
        if (!custom && artwork.position) {
            image.style.objectPosition = artwork.position
            image.style.transformOrigin = artwork.position
        }
        if (!custom && artwork.zoom) image.style.transform = 'scale(' + artwork.zoom + ')'
        const placeholder = node.firstChild
        image.addEventListener('load', () => {
            if (image.parentNode !== node) return
            node.dataset.portrait = 'ready'
            placeholder.remove()
        }, { once: true })
        image.addEventListener('error', () => image.remove(), { once: true })
        node.append(image)
        image.src = imageUrl
    }

    function drawSeatPortrait(node, seat) {
        const profile = seat.characterId && (portraitById.get(seat.characterId) ?? characterById(seat.characterId))
        drawPortrait(node, profile || { id: '', icon: Array.from(seat.name)[0] ?? 'S' })
    }

    function allocateSeats(size) {
        if (size === renderedSize) return
        renderedSize = size
        $('table').dataset.size = size
        const seats = document.createDocumentFragment()
        seatElements = Array.from({ length: size }, (_, index) => {
            const id = index + 1
            const item = element('li', undefined, 'seat')
            const angle = Math.PI / 2 + index * Math.PI * 2 / size
            item.style.setProperty('--x', (50 + 38 * Math.cos(angle)) + '%')
            item.style.setProperty('--y', (50 + 39 * Math.sin(angle)) + '%')
            const button = element('button', undefined, 'seat-button')
            button.type = 'button'
            button.dataset.seat = id
            const orderBadge = element('span', undefined, 'seat-order-badge')
            orderBadge.hidden = true
            orderBadge.setAttribute('aria-hidden', 'true')
            const mark = element('span', undefined, 'seat-mark')
            mark.hidden = true
            mark.setAttribute('aria-hidden', 'true')
            const token = element('span', undefined, 'seat-token')
            const portrait = element('span', undefined, 'avatar')
            const number = element('span', id, 'seat-number')
            token.setAttribute('aria-hidden', 'true')
            token.append(portrait, number)
            const copy = element('span', undefined, 'seat-content')
            const name = element('span', undefined, 'seat-name')
            const note = element('span', undefined, 'seat-note')
            note.setAttribute('aria-hidden', 'true')
            copy.append(name, note)
            button.append(orderBadge, mark, token, copy)
            item.append(button)
            seats.append(item)
            return { item, button, name, note, portrait, mark, orderBadge }
        })
        $('seats').replaceChildren(seats)
    }

    function isSpectateSelected() {
        return Boolean(seatRadio('spectate')?.checked)
    }

    function updateBoardSetup() {
        const size = Number($('board-size').value)
        const role = $('human-role').value
        const choices = Object.entries(BOARDS[size]).filter(([, count]) => count > 0)
        $('human-role').replaceChildren(option('Random', ''), ...choices.map(([id]) => option(titleOf(id), id)))
        $('human-role').value = choices.some(([id]) => id === role) ? role : ''
        drawPortrait($('human-avatar-preview'), HUMAN_AVATARS[$('human-avatar').value])
    }

    function lineup(size) {
        return Object.entries(BOARDS[size]).filter(([, count]) => count > 0)
            .map(([role, count]) => BOARD_ROLE_NAMES[role] ? count + ' ' + BOARD_ROLE_NAMES[role] : titleOf(role))
            .join(' · ')
    }

    function updateAvatarSetup() {
        const profile = portraitById.get($('avatar-character').value)
        if (!profile) return
        drawPortrait($('avatar-image-preview'), profile)
        $('restore-avatar').disabled = !portraits.has(profile.id)
    }

    function storePortrait(profile, data) {
        const next = new Map(portraits)
        if (data) next.set(profile.id, data)
        else next.delete(profile.id)
        localStorage.setItem(AVATAR_STORAGE, JSON.stringify(Object.fromEntries(next)))
        if (data) portraits.set(profile.id, data)
        else portraits.delete(profile.id)
        updateAvatarSetup()
        updateBoardSetup()
        render(displayed)
    }

    function showFriend() {
        const profile = friendChoices[Number($('friend-profile').value)]
        const artwork = profile && PORTRAITS[profile.id]
        const source = $('friend-source')
        source.hidden = !artwork
        $('friend-traits').replaceChildren()
        $('friend-voice').hidden = !profile?.personality.voice
        $('friend-avatar').hidden = !profile
        text($('friend-name'), profile?.name)
        if (!profile) return
        drawPortrait($('friend-avatar'), profile)
        const { tone, risk, habit, voice } = profile.personality
        for (const [heading, detail] of [['Tone', tone], ['Risk', risk], ['Habit', habit]]) {
            if (detail) $('friend-traits').append(element('dt', heading), element('dd', detail))
        }
        if (voice) text($('friend-voice'), voice.replaceAll('{target}', '#3'))
        if (artwork) {
            source.href = artwork.source
            text(source, 'Original artwork · ' + artwork.author)
        }
    }

    function openFriends() {
        const seats = configuringNew ? null : displayed.view?.seats
        const startIdx = displayed.spectator ? 0 : 1
        friendChoices = seats ? seats.slice(startIdx).map(seat => {
            return portraitById.get(seat.characterId) ?? {
                id: '', name: seat.name, icon: Array.from(seat.name)[0], personality: {},
            }
        }) : CHARACTERS
        const host = HUMAN_AVATARS.lumine
        if (!seats || (!displayed.spectator && seats[0]?.characterId === host.id)) friendChoices = [...friendChoices, host]
        $('friend-profile').replaceChildren(...friendChoices.map((person, index) => option(person.name, index)))
        showFriend()
        $('friends-dialog').showModal()
    }

    function settings() {
        return {
            spectator: isSpectateSelected(),
            mode: radio('model').checked ? 'model' : 'local',
            size: Number($('board-size').value),
            avatar: $('human-avatar').value,
            humanRole: $('human-role').value || undefined,
            baseUrl: $('base-url').value,
            model: $('model').value,
            key: $('key').value,
            rememberSessionKey: Boolean($('remember-session-key')?.checked),
        }
    }

    function updateSettings() {
        const model = radio('model').checked || pendingResume
        const spectate = isSpectateSelected()
        $('connection').hidden = !model
        for (const input of $('connection').querySelectorAll('input')) input.disabled = !model
        if ($('seat-mode-options')) $('seat-mode-options').hidden = pendingResume
        $('mode-options').hidden = pendingResume
        $('setup-role').hidden = pendingResume
        if ($('human-role-field')) $('human-role-field').hidden = spectate
        if ($('human-avatar-field')) $('human-avatar-field').hidden = spectate
        $('avatar-customize').hidden = pendingResume
        $('resume').hidden = !displayed.canResume || pendingResume || configuringNew
        $('clear').hidden = !displayed.hasSave || pendingResume
        $('back-setup').hidden = !(pendingResume || configuringNew)
        $('saved-controls').hidden = $('resume').hidden && $('clear').hidden && $('back-setup').hidden
        $('replace-notice').hidden = !displayed.hasSave || pendingResume
        text($('back-setup'), configuringNew ? 'Back to the current game' : 'Back to new game')
        text($('setup-title'), pendingResume ? 'Reconnect the model' : 'Set up your game')
        text($('start'), pendingResume ? 'Connect and continue' : spectate ? 'Start all-AI spectating' : 'Take my seat')
        if (model) {
            try { text($('destination'), completionEndpoint($('base-url').value.trim())) }
            catch { text($('destination'), 'Enter the full compatible API URL.') }
        } else text($('destination'), '')
    }

    function availableTargets(legal) {
        if (!legal || !['vote', 'wolf_kill', 'inspect', 'shoot', 'use_potion'].includes(legal.kind)) return []
        if (legal.kind === 'use_potion' && !choosingPoison) return []
        return legal.targets ?? []
    }

    function actionDisabled() {
        return Boolean(displayed.busy || displayed.paused || displayed.playing
            || !displayed.view?.legal || acceptedAction === displayed.view.legal.id)
    }

    function canSeeThinkingActors(view, model) {
        if (!model.busy || !model.thinking?.actors?.length) return false
        const kind = model.thinking.kind
        if (PUBLIC_THINKING_KINDS.has(kind)) return true
        if ((model.spectator && model.omniscient) || model.developer) return true
        if (kind === 'wolf_chat' || kind === 'wolf_kill') return view?.self?.role === 'wolf'
        return false
    }

    function cycleSeatMark(seatId) {
        const view = displayed.view
        if (!view || view.winner) return
        if (!displayed.spectator && seatId === view.self.id) return
        const current = displayed.seatMarks?.[seatId] ?? ''
        const nextIndex = (MARK_CYCLE.indexOf(current) + 1) % MARK_CYCLE.length
        handlers.toggleMark?.(seatId, MARK_CYCLE[nextIndex])
    }

    function showStageCurtain(view, model) {
        const curtain = $('stage-curtain')
        const bannerNode = $('stage-banner')
        if (!curtain || !bannerNode) return
        const cue = model.playbackCue
        const banner = cue?.banner
        const showDuringPlay = Boolean(model.playing && banner)
        const showTerminal = Boolean(!model.playing && view?.winner && banner && !model.bannerDismissed)
        if (!view || (!showDuringPlay && !showTerminal)) {
            curtain.hidden = true
            bannerAnimKey = ''
            return
        }
        curtain.hidden = false
        bannerNode.dataset.tone = banner.tone || ''
        text($('stage-banner-icon'), banner.icon || '✦')
        text($('stage-banner-kicker'), banner.kicker || '')
        text($('stage-banner-headline'), banner.headline || '')
        text($('stage-banner-subtitle'), banner.subtitle || '')
        $('stage-banner-subtitle').hidden = !banner.subtitle

        const nextKey = [banner.tone, banner.kicker, banner.headline, banner.subtitle].join('|')
        if (nextKey !== bannerAnimKey) {
            bannerAnimKey = nextKey
            bannerNode.style.animation = 'none'
            void bannerNode.offsetWidth
            bannerNode.style.animation = ''
        }
    }

    function showSeats(view) {
        const spectate = view ? Boolean(displayed.spectator) : isSpectateSelected()
        const list = view?.seats ?? lobbySeats(Number($('board-size').value), $('human-avatar').value, spectate)
        allocateSeats(list.length)
        const cue = displayed.playbackCue
        const playing = Boolean(displayed.playing)
        const speaker = playing ? (cue?.kind === 'speech' ? cue.seat : undefined) : view?.speaker
        const speakerStatus = playing ? 'Speaking' : 'Current speaker'
        const available = availableTargets(view?.legal)
        const disabled = actionDisabled()
        const showThinking = view ? canSeeThinkingActors(view, displayed) : false
        const thinkingSet = new Set(showThinking ? displayed.thinking.actors : [])
        const recapRoles = (displayed.developer && displayed.recap?.seats)
            ? new Map(displayed.recap.seats.map(s => [s.id, s.role]))
            : null

        const activeCasualties = new Set(
            playing && (cue?.kind === 'dawn' || cue?.kind === 'resolution') && Array.isArray(cue?.casualties)
                ? cue.casualties : []
        )
        const activePkSet = new Set(
            view?.phase === 'day_pk'
                ? (cue?.candidates ?? view.events.findLast(e => e.day === view.day && e.phase === 'day_pk')?.candidates ?? [])
                : []
        )

        // Speaking-order badge for the current round (day talk or run-off)
        const roundMarker = view && (view.phase === 'day_discussion' || view.phase === 'day_pk')
            ? view.events.findLast(e => e.day === view.day && e.kind === 'phase' && e.phase === view.phase)
            : null
        const roundOrder = Array.isArray(roundMarker?.order) ? roundMarker.order : null
        const spokenInPhase = new Set()
        if (roundMarker && roundOrder) {
            const idx = view.events.indexOf(roundMarker)
            for (const ev of view.events.slice(idx + 1)) {
                if (ev.kind === 'speak' && ev.day === view.day) spokenInPhase.add(ev.seat)
            }
        }

        // Vote count, or the latest round of votes
        const ballotSource = (playing && cue?.subkind === 'ballots')
            ? { votes: cue.ballots, tallies: cue.tallies }
            : (() => {
                const last = view?.events?.findLast(e => e.day === view.day && e.kind === 'votes')
                return last ? { votes: last.votes, tallies: null } : null
            })()
        const voteMap = ballotSource?.votes
            ? new Map(ballotSource.votes.map(v => [v.actor, v.target]))
            : null
        const liveTallies = ballotSource?.tallies ?? null
        const marks = displayed.seatMarks ?? {}

        $('table').dataset.hasSpeaker = Boolean(speaker)

        list.forEach((seat, index) => {
            const { item, button, name, note, portrait, mark, orderBadge } = seatElements[index]
            const isSelf = !spectate && (seat.id === view?.self.id || (!view && seat.id === 1))
            const isHumanTurn = Boolean(!playing && isSelf && view?.legal && !displayed.paused)
            const target = !disabled && available.includes(seat.id)
            const canMark = Boolean(view && !view.winner && !isSelf && !(spectate && displayed.omniscient))
            const effectiveRole = seat.role ?? recapRoles?.get(seat.id)
            const isThinking = thinkingSet.has(seat.id)
            const isSpeaking = speaker === seat.id
            const justFallen = activeCasualties.has(seat.id)
            const votedFor = voteMap?.has(seat.id) ? voteMap.get(seat.id) : undefined
            const voteTag = votedFor !== undefined ? (votedFor === null ? 'abstain' : '→ #' + votedFor) : ''

            let statusText = ''
            if (justFallen) statusText = 'Just out'
            else if (!seat.alive) statusText = 'Out'
            else if (isSpeaking) statusText = cue?.badge || 'Speaking'
            else if (isThinking) statusText = 'Thinking…'
            else if (voteTag) statusText = voteTag

            const labels = [
                isSelf ? 'You' : '',
                effectiveRole ? titleOf(effectiveRole) : '',
                statusText,
            ].filter(Boolean)
            text(name, seat.name)
            text(note, labels.join(' · ') || (view ? 'Seated' : 'Waiting'))
            drawSeatPortrait(portrait, seat)

            // Top-left: speaking-order badge
            const orderIdx = roundOrder ? roundOrder.indexOf(seat.id) : -1
            if (orderIdx !== -1 && seat.alive) {
                orderBadge.hidden = false
                const isCurrent = speaker === seat.id
                const isDone = !isCurrent && spokenInPhase.has(seat.id)
                orderBadge.dataset.current = isCurrent
                orderBadge.dataset.done = isDone
                text(orderBadge, isDone ? '✓' : '#' + (orderIdx + 1))
            } else {
                orderBadge.hidden = true
                delete orderBadge.dataset.current
                delete orderBadge.dataset.done
            }

            // Top-right: status / vote-count / guess-mark badge
            const tallyCount = liveTallies?.[seat.id] ?? 0
            const userMark = canMark ? marks[seat.id] : ''
            if (justFallen) {
                mark.hidden = false
                mark.dataset.mark = 'fallen'
                text(mark, '✕ Out')
            } else if (tallyCount > 0) {
                mark.hidden = false
                mark.dataset.mark = 'tally'
                text(mark, tallyCount + ' votes')
            } else if (isSpeaking) {
                mark.hidden = false
                mark.dataset.mark = 'speaking'
                text(mark, cue?.badge || 'Speaking')
            } else if (userMark && MARK_LABELS[userMark]) {
                mark.hidden = false
                mark.dataset.mark = userMark
                text(mark, MARK_LABELS[userMark])
            } else {
                mark.hidden = true
                delete mark.dataset.mark
                text(mark, '')
            }

            item.dataset.speaking = isSpeaking
            button.setAttribute('aria-label', [
                '#' + seat.id + ' ' + seat.name,
                ...labels,
                userMark ? 'marked ' + MARK_LABELS[userMark] : '',
                isSpeaking ? speakerStatus : '',
            ].filter(Boolean).join(', '))
            button.disabled = !(target || (canMark && available.length === 0))
            button.dataset.target = target
            button.dataset.markable = canMark
            button.dataset.thinking = isThinking
            button.dataset.speaking = isSpeaking
            button.dataset.yourTurn = isHumanTurn
            button.dataset.justFallen = justFallen
            button.dataset.pk = activePkSet.has(seat.id)
            button.dataset.self = isSelf
            button.dataset.out = !seat.alive
            button.dataset.active = view?.legal?.actor === seat.id || isSpeaking
            if (target) button.setAttribute('aria-pressed', String(seat.id === selectedTarget))
            else button.removeAttribute('aria-pressed')
        })
    }

    function showRole(view, model) {
        if (!view) return
        const { self } = view
        const marksCount = Object.keys(model.seatMarks ?? {}).length
        if ($('clear-marks')) $('clear-marks').hidden = marksCount === 0
        if ($('mark-bar')) $('mark-bar').hidden = Boolean(view.winner || (model.spectator && model.omniscient))
        if ($('mark-hint')) {
            const choosing = availableTargets(view.legal).length > 0 && !actionDisabled()
            text($('mark-hint'), choosing
                ? 'Left-click to choose an action target; right-click a seat to mark a guess (good? / wolf! / power? / trusted).'
                : 'Click any seat to cycle through role guesses (good? / wolf! / power? / trusted).')
        }

        if (model.spectator) {
            drawPortrait($('role-avatar'), SPECTATOR_HOST)
            text($('role-capture'), 'All-AI spectator seat')
            text($('role-name'), model.omniscient ? 'All-cards view' : 'Mystery view')
            text($('role-state'), view.winner ? 'Finished' : 'Watching')
            text($('role-desc'), model.omniscient
                ? 'Every true role is shown, and the wolves’ night whispers, checks and potions play along.'
                : 'All cards and night actions are hidden: follow the public clues and work out who the wolves are.')
            $('role-tools').hidden = true
            if ($('spectator-controls')) {
                $('spectator-controls').hidden = Boolean(view.winner)
                $('spectator-mystery').setAttribute('aria-pressed', String(!model.omniscient))
                $('spectator-omniscient').setAttribute('aria-pressed', String(Boolean(model.omniscient)))
            }
            return
        }

        if ($('spectator-controls')) $('spectator-controls').hidden = true
        text($('role-capture'), 'Your role card')
        drawSeatPortrait($('role-avatar'), self)
        text($('role-name'), titleOf(self.role))
        text($('role-state'), self.alive ? 'Seated' : 'Out')
        text($('role-desc'), ROLES[self.role]?.description)
        let tools = ''
        if (self.potions) {
            tools = 'Antidote ' + (self.potions.save ? 'available' : 'used') + ' · Poison ' + (self.potions.poison ? 'available' : 'used')
        } else if (self.teammates?.length) {
            tools = 'Your wolf teammates · ' + self.teammates.map(id => seatLabel(view.seats, id)).join(', ')
        } else if (self.role === 'seer') {
            const latest = view.privateEvents.findLast(event => event.kind === 'inspect')
            if (latest) tools = 'Latest check · ' + latest.text
        }
        $('role-tools').hidden = !tools
        text($('role-tools'), tools)
    }

    function showTargets(view) {
        const legal = view.legal
        const target = $('target')
        const available = availableTargets(legal)
        const key = JSON.stringify([legal?.id, available])
        if (target.dataset.options !== key) {
            target.replaceChildren(option('Choose a seat', ''), ...available.map(id => option(seatLabel(view.seats, id), id)))
            target.dataset.options = key
        }
        target.value = available.includes(selectedTarget) ? String(selectedTarget) : ''
        target.disabled = actionDisabled()
        $('target-submit').disabled = actionDisabled() || !target.value
        $('target-submit').textContent = TARGET_CTA[legal?.kind] ?? 'Confirm'
        $('target-pass').hidden = !legal?.allowPass || legal.kind === 'use_potion'
        $('target-pass').disabled = actionDisabled()
    }

    function updateSpeech() {
        const speech = $('speech')
        const limit = displayed.view?.legal?.maxLength ?? SPEECH_LIMITS[displayed.view?.legal?.kind]
        if (!limit) return
        const codePoints = Array.from(speech.value)
        if (codePoints.length > limit) speech.value = codePoints.slice(0, limit).join('')
        text($('speech-count'), Math.min(codePoints.length, limit) + ' / ' + limit)
        $('speak').disabled = actionDisabled() || !speech.value.trim()
    }

    function thinkingDescription(view, model) {
        if (!model.busy) return ''
        if (canSeeThinkingActors(view, model)) {
            const names = model.thinking.actors.map(id => seatLabel(view.seats, id))
            const verb = THINKING_KIND_LABELS[model.thinking.kind] ?? 'decide'
            if (names.length === 1) return `Waiting for ${names[0]} to ${verb}…`
            if (names.length > 1) return `Waiting for ${model.thinking.actors.map(id => '#' + id).join(', ')} to ${verb}…`
        }
        if (view.phase === 'night') return 'Night has fallen; secret actions are under way…'
        return 'Waiting for the seats at the table…'
    }

    function showTurn(view, model) {
        const legal = view.legal
        const winner = view.winner
        const isYourTurn = Boolean(legal && !model.playing && !model.paused && !winner)
        $('turn-panel').dataset.yourTurn = isYourTurn
        if ($('your-turn-pill')) $('your-turn-pill').hidden = !isYourTurn

        if (lastLegal !== legal?.id) {
            lastLegal = legal?.id
            acceptedAction = undefined
            $('speech').value = ''
            selectedTarget = undefined
            choosingPoison = false
        }
        const speaking = Boolean(legal && Object.hasOwn(SPEECH_LIMITS, legal.kind))
        const potion = legal?.kind === 'use_potion'
        $('speech-form').hidden = !speaking
        $('target-form').hidden = !legal || speaking || (potion && !choosingPoison)
        $('potions').hidden = !potion
        $('turn-actions').hidden = !legal

        const humanEliminated = !model.spectator && !view.self.alive && !winner && !legal
        if ($('out-actions')) {
            $('out-actions').hidden = !humanEliminated
            if (humanEliminated) {
                text($('peek-roles'), model.developer ? 'Hide the spoilers' : 'Reveal all cards')
                text($('auto-watch'), model.speed === 'auto' ? 'Switch to fast' : 'Switch to auto')
            }
        }

        $('cancel').hidden = !model.busy || model.paused || Boolean(winner)
        $('retry').hidden = !model.paused || model.busy || model.resumeNeedsKey || Boolean(winner)
        $('reconnect').hidden = !model.paused || model.busy || !model.canResume || Boolean(winner)
        text($('reconnect'), model.resumeNeedsKey ? 'Reconnect the model' : 'Resume from save')
        $('use-local').hidden = !(handlers.useLocal && model.paused && !model.busy && model.mode === 'model' && !winner)
        $('new-game').hidden = model.busy || model.playing || (!winner && !model.paused)
        $('wait-actions').hidden = [...$('wait-actions').children].every(child => child.hidden)
        const wait = model.playing
            ? 'The current scene is playing…'
            : model.spectator ? 'The game is under way' : view.self.alive ? 'Waiting for the other seats' : 'You are out · watching the rest of the game'
        text($('turn-title'), winner ? resultLabel(winner) : model.paused ? 'The game is paused'
            : legal ? actionTitle(view) ?? 'Your turn' : wait)
        let help = legal ? ACTION_HELP[legal.kind] : ''
        if (legal?.kind === 'speak' && view.phase === 'day_pk') help = 'You can answer the first-round votes and make your case to the players waiting to revote.'
        if (potion) help = legal.victim ? seatLabel(view.seats, legal.victim) + ' is tonight’s wolf target. You may use at most one potion per night.' : 'You may use at most one potion per night.'
        const liveThinking = !legal && !winner && !model.paused && !model.playing ? thinkingDescription(view, model) : ''
        if (winner) help = 'The replay reveals every role, night action and vote.'
        else if (model.playing) help = 'Hover over the stage to pause the auto-advance; click the stage or press Space for the next scene.'
        else if (liveThinking) help = liveThinking
        else if (!help && view.phase === 'night') help = 'The night’s results are announced together at dawn.'
        else if (!help) help = model.spectator ? 'Adjust the pacing at the top, or switch between the mystery and all-cards views at any time.' : 'You can read the public speeches and votes.'
        text($('turn-help'), model.status || help)
        if (speaking) {
            $('speech').maxLength = 2 * (legal.maxLength ?? SPEECH_LIMITS[legal.kind])
            $('speech').placeholder = legal.kind === 'wolf_chat'
                ? 'What do you suggest to the pack? (Ctrl/Cmd + Enter to send)'
                : 'What do you want the table to hear? (Ctrl/Cmd + Enter to speak)'
            $('speech').disabled = actionDisabled()
            text($('speak'), legal.kind === 'last_words' ? 'Leave last words' : legal.kind === 'wolf_chat' ? 'Tell the wolves'
                : view.phase === 'day_pk' ? 'Submit run-off speech' : 'Speak in public')
            $('skip-speech').hidden = !legal.allowPass
            $('skip-speech').disabled = actionDisabled()
            updateSpeech()
        }
        if (potion) {
            $('potion-save').disabled = actionDisabled() || !legal.canSave
            $('potion-poison').disabled = actionDisabled() || !legal.canPoison
            $('potions').querySelector('[data-command=pass]').disabled = actionDisabled()
            $('potion-poison').setAttribute('aria-expanded', String(choosingPoison))
        }
        showTargets(view)
    }

    function showArchive(view, model) {
        const canReview = Boolean(model.recap && (view.winner || model.developer))
        const hasPrivate = Boolean(view.privateEvents?.length || view.legal?.kind === 'wolf_chat')
        $('feed-private').hidden = !hasPrivate
        const privateTitle = model.spectator ? 'Night secret' : 'My private record'
        text($('feed-private'), privateTitle + (view.privateEvents.length ? ' · ' + view.privateEvents.length : ''))
        $('feed-recap').hidden = !canReview
        if (view.legal?.kind === 'wolf_chat' && lastWolfAction !== view.legal.id) {
            lastWolfAction = view.legal.id
            activeFeed = 'private'
        }
        if (view.winner && !previousView?.winner && canReview) activeFeed = 'recap'
        if ((activeFeed === 'recap' && !canReview) || (activeFeed === 'private' && !hasPrivate)) activeFeed = 'public'
        for (const tab of $('archive-tabs').querySelectorAll('[data-feed]')) {
            tab.setAttribute('aria-pressed', String(tab.dataset.feed === activeFeed))
        }

        const modePrefix = model.spectator ? 'All-AI spectator · ' : ''
        text($('mode-label'), modePrefix + (model.mode === 'model' ? 'Model game' : 'Rule-based bots'))
        const feed = $('feed')
        const recap = activeFeed === 'recap'
        const events = recap ? model.recap.events.filter(event => event.kind !== 'speak') : activeFeed === 'private' ? view.privateEvents : view.events
        const key = JSON.stringify([activeFeed, recap ? model.recap.seats : null, events])
        if (feedKey !== key) {
            const changedTab = feed.dataset.active !== activeFeed
            const followLatest = feed.scrollHeight - feed.scrollTop - feed.clientHeight <= 52
            const currentScroll = feed.scrollTop
            feed.dataset.active = activeFeed
            feedKey = key
            const content = document.createDocumentFragment()
            if (recap) {
                content.append(element('h3', resultLabel(model.recap.winner), 'recap-summary'))
                const seats = element('ul', undefined, 'recap-seats')
                seats.setAttribute('aria-label', 'All roles')
                for (const seat of model.recap.seats) seats.append(element('li', seatLabel(model.recap.seats, seat.id) + ' · ' + titleOf(seat.role)))
                content.append(seats)
            }
            if (events.length) {
                for (const event of events) content.append(timelineEntry(event, view.seats,
                    activeFeed === 'private' || (recap && !event.public), drawSeatPortrait))
            } else {
                content.append(element('p', activeFeed === 'private' ? 'Private and secret messages will appear here.' : 'Public speeches and vote results will appear here.', 'feed-empty'))
            }
            feed.replaceChildren(content)
            feed.scrollTop = changedTab && recap ? 0 : (changedTab || followLatest ? feed.scrollHeight : currentScroll)
        }

        $('archive-footer').hidden = false
        $('developer').hidden = false
        $('developer-check').checked = model.developer
        const showStats = canReview || (model.spectator && model.omniscient)
        const usage = showStats ? model.usage : null
        $('stats').hidden = !usage
        if (usage) {
            const count = usage.calls ?? 0
            const tokens = [
                ['Input', usage.inputTokens, usage.reportedInputCalls],
                ['Output', usage.outputTokens, usage.reportedOutputCalls],
                ['Total', usage.totalTokens, usage.reportedTotalCalls],
            ].filter(([, value, reports]) => reports || (reports == null && value > 0))
              .map(([name, value]) => name + ' ' + value.toLocaleString() + ' tokens')
            const tokenSummary = tokens.length ? ' · ' + tokens.join(' · ') : ''
            const coverage = usage.reportedCalls && usage.reportedCalls !== count
                ? ' (' + usage.reportedCalls + ' with usage reported)'
                : count && !usage.reportedCalls ? ' · the service returned no token usage' : ''
            const fallbacks = usage.fallbacks ? ' · fallbacks: ' + usage.fallbacks + '' : ''
            text($('stats'), 'Model calls: ' + count + '' + tokenSummary + coverage + fallbacks)
        }
        const observations = showStats ? model.observations : null
        const observationsKey = JSON.stringify(observations)
        if (observationKey !== observationsKey) {
            observationKey = observationsKey
            $('observations').replaceChildren()
            for (const [id, record] of Object.entries(observations ?? {})) {
                const info = element('details')
                const notePreview = record.privateNote ? ` (note: ${record.privateNote})` : ''
                info.append(element('summary', seatLabel(view.seats, Number(id)) + ' · model memory and observations' + notePreview))
                info.addEventListener('toggle', () => {
                    const existing = info.querySelector('pre')
                    if (info.open && !existing) info.append(element('pre', JSON.stringify(record, null, 2)))
                    else if (!info.open) existing?.remove()
                })
                $('observations').append(info)
            }
        }
    }

    function showPlayback(view, model) {
        const cue = model.playbackCue
        const playing = Boolean(model.playing)
        const pending = Number(model.pendingFrames) || 0
        $('playback').dataset.running = playing
        $('playback').dataset.kind = playing ? cue?.kind ?? '' : view.winner ? 'result'
            : view.phase === 'night' ? 'night' : view.speaker ? 'speech' : ''
        $('playback-actions').hidden = !playing
        text($('advance-playback'), model.nextLabel || 'Next')
        text($('playback-count'), pending > 1 ? `${pending - 1} more` : '')

        const pill = $('playback-pill')
        if (pill) {
            if (playing && cue) {
                pill.hidden = false
                if (cue.kind === 'speech') {
                    pill.dataset.tone = 'speech'
                    text(pill, cue.badge || 'Speak')
                } else if (cue.kind === 'night') {
                    pill.dataset.tone = 'night'
                    text(pill, 'Nightfall')
                } else if (cue.kind === 'dawn') {
                    pill.dataset.tone = cue.peaceful ? 'peace' : 'blood'
                    text(pill, cue.peaceful ? 'Peaceful night' : 'Dawn deaths')
                } else if (cue.kind === 'resolution') {
                    pill.dataset.tone = cue.spared ? 'peace' : 'blood'
                    text(pill, cue.isShot ? 'The hunter fires' : 'The vote decides')
                } else {
                    pill.dataset.tone = 'speech'
                    text(pill, cue.kind === 'result' ? 'Final reveal' : 'Phase')
                }
            } else if (view.legal) {
                pill.hidden = false
                pill.dataset.tone = 'speech'
                text(pill, 'Your turn')
            } else {
                pill.hidden = true
            }
        }

        const speakerId = playing ? (cue?.kind === 'speech' ? cue.seat : undefined) : view.speaker
        const speaker = view.seats.find(seat => seat.id === speakerId)
        $('playback-avatar').hidden = !speaker
        if (speaker) drawSeatPortrait($('playback-avatar'), speaker)
        const stage = PHASE_NAMES[view.phase]
        const currentSpeaker = speaker && 'Now speaking: ' + seatLabel(view.seats, speaker.id) + (view.phase === 'last_words'
            ? ' · last words' : view.phase === 'day_pk' ? ' · run-off speech' : view.phase === 'night' ? ' · wolf talk' : ' · speaking')
        const thinkingText = !playing && !view.winner && !model.paused ? thinkingDescription(view, model) : ''
        const title = playing ? cue?.title || stage : view.winner ? resultLabel(view.winner)
            : actionTitle(view) || thinkingText || currentSpeaker || stage
        text($('playback-title'), title || 'Waiting for the table')

        const order = playing ? '' : speakingOrderLabel(view.events.findLast(event => event.day === view.day && event.phase === view.phase))
        let detail = cue?.detail || ''
        if (!playing && cue) {
            const stageCue = (cue.kind === 'dawn' && view.phase === 'day_discussion')
                || (cue.kind === 'night' && view.phase === 'night') || (cue.kind === 'result' && view.winner)
            if (!stageCue) {
                const history = detail && 'Previous: ' + cue.title + '\n' + detail
                detail = [order, history].filter(Boolean).join('\n\n')
            }
        } else if (!playing) detail = order

        $('playback-detail').hidden = !detail
        const shouldType = Boolean(playing && cue?.kind === 'speech' && model.speed !== 'fast')
        const sig = [playing ? 'play' : 'idle', cue?.kind ?? '', cue?.seat ?? '', cue?.title ?? '', detail].join('|')
        runTypewriter(detail, sig, shouldType)
    }

    function updateProgress({ active, ratio, hoverPaused: isHoverPaused }) {
        const wrap = $('playback-progress')
        const bar = $('playback-progress-bar')
        const badge = $('playback-paused-hint')
        if (badge) badge.hidden = !(active && isHoverPaused)
        if (!wrap || !bar) return
        if (!active || ratio == null) {
            wrap.hidden = true
            return
        }
        wrap.hidden = false
        bar.style.transform = `scaleX(${ratio.toFixed(3)})`
    }

    function render(model) {
        displayed = model
        const view = model.view
        const active = Boolean(view && !configuringNew)
        $('setup').hidden = active
        $('archive').hidden = !active
        $('role-panel').hidden = !active
        $('turn-panel').hidden = !active
        $('speed-control').hidden = false
        $('playback-speed').value = model.speed ?? 'auto'
        if ($('sound-toggle')) {
            const soundOn = model.soundEnabled !== false
            $('sound-toggle').setAttribute('aria-pressed', String(soundOn))
            text($('sound-toggle'), soundOn ? 'Sound · on' : 'Sound · off')
        }
        $('playback').hidden = !active
        const size = active ? view.seats.length : Number($('board-size').value)
        text($('lineup'), size + '-player game · ' + lineup(size))
        text($('rules-title'), size + '-player rules')
        const spectate = active ? Boolean(model.spectator) : isSpectateSelected()
        const avatarId = active ? view.self.characterId : $('human-avatar').value
        text($('invitation'), spectate
            ? 'Every seat is an AI character. Switch between the mystery and all-cards views at any time while you watch.'
            : avatarId === 'lumine' ? 'Lumine has invited friends to play Werewolf. Once the game starts, each player sees only the cards they are entitled to know.' : 'You have invited friends to play Werewolf. Once the game starts, each player sees only the cards they are entitled to know.')
        if (active) {
            if (!previousView) {
                if (!$('remember-session-key')?.checked) $('key').value = ''
                activeFeed = 'public'
                lastWolfAction = undefined
                if (view.winner && model.recap) activeFeed = 'recap'
            }
            pendingResume = false
            const cueIsNight = model.playing && (model.playbackCue?.kind === 'night' || model.playbackCue?.kind === 'private')
            const night = cueIsNight || view.phase === 'night' || (view.phase === 'shoot' && view.legal?.kind === 'shoot'
                && !view.events.some(event => event.day === view.day && event.phase === 'day_discussion'))
            $('table').dataset.light = night ? 'night' : 'day'
            const marker = night ? 'Night ' + view.day : PHASE_NAMES[view.phase] ?? 'Resolving'
            text($('phase-label'), marker)
            text($('phase-count'), (night ? 'Night · ' : 'Day ' + view.day + ' · ') + view.seats.filter(seat => seat.alive).length + ' alive')
            showStageCurtain(view, model)
            showRole(view, model)
            showTurn(view, model)
            showArchive(view, model)
            showPlayback(view, model)
        } else {
            stopTyping(false)
            typingSourceSignature = ''
            if ($('stage-curtain')) $('stage-curtain').hidden = true
            if (previousView && !view) {
                configuringNew = false
                activeFeed = 'public'
                acceptedAction = undefined
                lastLegal = undefined
                $('speech').value = ''
                if (!$('remember-session-key')?.checked) $('key').value = ''
                $('observations').replaceChildren()
                $('feed').replaceChildren()
                observationKey = undefined
                feedKey = undefined
            }
            $('table').dataset.light = 'lobby'
            $('table').dataset.hasSpeaker = 'false'
            text($('phase-label'), spectate ? 'All-AI spectator' : 'Waiting to be seated')
            text($('phase-count'), size + ' seats')
            text($('setup-status'), model.status)
            text($('test-status'), model.testStatus)
            $('test').disabled = Boolean(model.testing)
            text($('test'), model.testing ? 'Testing the connection…' : 'Test connection')
            updateSettings()
        }
        showSeats(active ? view : null)
        previousView = active ? view : null
    }

    function submit(payload) {
        const legal = displayed.view?.legal
        if (!legal || actionDisabled()) return
        acceptedAction = legal.id
        showTurn(displayed.view, displayed)
        showSeats(displayed.view)
        const reject = () => {
            if (acceptedAction !== legal.id) return
            acceptedAction = undefined
            render(displayed)
        }
        try {
            const result = handlers.action(payload, legal.id)
            if (result === false) reject()
            else if (result?.then) result.then(value => { if (value === false) reject() }, reject)
        } catch {
            reject()
        }
    }

    $('setup-form').addEventListener('submit', event => {
        event.preventDefault()
        const config = settings()
        const before = displayed.view
        const wasChoosing = configuringNew
        const wasResuming = pendingResume
        configuringNew = false
        if (wasResuming) handlers.resume(config)
        else handlers.start(config)
        if (wasChoosing && displayed.view === before && displayed.status) {
            configuringNew = true
            pendingResume = wasResuming
            $('key').value = config.key
            render(displayed)
        }
    })
    $('mode-options').addEventListener('change', updateSettings)
    $('seat-mode-options')?.addEventListener('change', () => { updateSettings(); render(displayed) })
    $('base-url').addEventListener('input', updateSettings)
    $('board-size').addEventListener('change', () => { updateBoardSetup(); render(displayed) })
    $('human-avatar').addEventListener('change', () => { updateBoardSetup(); render(displayed) })
    $('avatar-character').addEventListener('change', () => { updateAvatarSetup(); text($('avatar-status'), '') })
    $('avatar-file').addEventListener('change', async event => {
        const file = event.target.files[0]
        if (!file) return
        const profile = portraitById.get($('avatar-character').value)
        event.target.value = ''
        try {
            storePortrait(profile, await decodePortrait(file))
            text($('avatar-status'), 'Updated ' + profile.name + '’s portrait on this device.')
        } catch (error) {
            text($('avatar-status'), error instanceof Error && error.name === 'Error' ? error.message : 'The image cannot be read or saved.')
        }
    })
    $('friend-profile').addEventListener('change', showFriend)
    $('speech').addEventListener('input', updateSpeech)
    $('speech').addEventListener('keydown', event => {
        if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
            event.preventDefault()
            const value = $('speech').value.trim()
            if (value && !actionDisabled()) submit({ text: value })
        }
    })
    $('speech-form').addEventListener('submit', event => {
        event.preventDefault()
        const value = $('speech').value.trim()
        if (value) submit({ text: value })
    })
    $('target').addEventListener('change', () => {
        selectedTarget = Number($('target').value) || undefined
        showTargets(displayed.view)
        showSeats(displayed.view)
    })
    $('target-form').addEventListener('submit', event => {
        event.preventDefault()
        if (!selectedTarget) return
        submit(displayed.view?.legal?.kind === 'use_potion' ? { potion: 'poison', target: selectedTarget } : { target: selectedTarget })
    })
    $('playback-speed').addEventListener('change', event => handlers.setSpeed(event.target.value))
    $('developer-check').addEventListener('change', event => handlers.setDeveloper(event.target.checked))
    $('clear-dialog').addEventListener('close', event => {
        if (event.target.returnValue === 'clear') {
            configuringNew = false
            pendingResume = false
            handlers.clear()
        }
    })

    for (const hoverArea of [$('playback'), $('stage-curtain')]) {
        hoverArea?.addEventListener('mouseenter', () => handlers.setHoverPause?.(true))
        hoverArea?.addEventListener('mouseleave', () => handlers.setHoverPause?.(false))
    }

    $('playback-stage-click')?.addEventListener('click', () => {
        if (window.getSelection?.()?.toString()) return
        handleStageAdvanceOrComplete()
    })

    $('stage-curtain')?.addEventListener('click', () => {
        if (isTypingNow) {
            stopTyping(true)
            return
        }
        handlers.dismissBanner?.()
    })

    $('seats').addEventListener('contextmenu', event => {
        const button = event.target.closest?.('button[data-seat]')
        if (!button || !displayed.view || displayed.view.winner) return
        event.preventDefault()
        cycleSeatMark(Number(button.dataset.seat))
    })

    document.addEventListener('keydown', event => {
        if (event.key !== ' ' || event.metaKey || event.ctrlKey || event.altKey) return
        const tag = document.activeElement?.tagName
        if (tag && ['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(tag)) return
        if (document.querySelector('dialog[open]')) return
        if (displayed.playing || isTypingNow) {
            event.preventDefault()
            handleStageAdvanceOrComplete()
        }
    })

    root.addEventListener('click', event => {
        const button = event.target.closest?.('button')
        if (!button || button.disabled) return
        if (button.dataset.preset) {
            const preset = MODEL_PRESETS.find(item => item.id === button.dataset.preset)
            if (preset) {
                $('base-url').value = preset.baseUrl
                $('model').value = preset.model
                updateSettings()
                $('key').focus()
            }
            return
        }
        if (button.dataset.feed) {
            activeFeed = button.dataset.feed
            render(displayed)
        }
        if (button.dataset.seat && displayed.view) {
            const id = Number(button.dataset.seat)
            const available = availableTargets(displayed.view.legal)
            if (!actionDisabled() && available.includes(id)) {
                selectedTarget = id
                showTargets(displayed.view)
                showSeats(displayed.view)
            } else if (available.length === 0 || actionDisabled()) {
                cycleSeatMark(id)
            }
        }
        switch (button.dataset.command) {
            case 'skip-speech': submit({ text: '' }); break
            case 'pass': submit(displayed.view?.legal?.kind === 'use_potion' ? { potion: 'pass' } : { target: null }); break
            case 'save-potion': submit({ potion: 'save' }); break
            case 'choose-poison':
                choosingPoison = !choosingPoison
                selectedTarget = undefined
                showTurn(displayed.view, displayed)
                showSeats(displayed.view)
                if (choosingPoison) $('target').focus()
                break
            case 'toggle-sound': handlers.toggleSound?.(); break
            case 'view-mystery': handlers.setOmniscient?.(false); break
            case 'view-omniscient': handlers.setOmniscient?.(true); break
            case 'clear-marks': handlers.clearMarks?.(); break
            case 'toggle-peek': handlers.setDeveloper?.(!displayed.developer); break
            case 'auto-watch': handlers.setSpeed?.(displayed.speed === 'auto' ? 'fast' : 'auto'); break
            case 'rules': $('rules-dialog').showModal(); break
            case 'friends': openFriends(); break
            case 'restore-avatar': {
                const profile = portraitById.get($('avatar-character').value)
                try { storePortrait(profile, null); text($('avatar-status'), 'Restored ' + profile.name + '’s default portrait.') }
                catch { text($('avatar-status'), 'The browser cannot clear this portrait.') }
                break
            }
            case 'clear':
                $('clear-dialog').returnValue = ''
                $('clear-dialog').showModal()
                break
            case 'test': handlers.test(settings()); break
            case 'retry': handlers.retry(); break
            case 'cancel': handlers.cancel(); break
            case 'skip':
                stopTyping(false)
                handlers.skipPlayback?.()
                break
            case 'advance-playback':
                handleStageAdvanceOrComplete()
                break
            case 'use-local': handlers.useLocal?.(); break
            case 'new-game':
                configuringNew = true
                radio(displayed.mode === 'model' ? 'model' : 'local').checked = true
                if (seatRadio(displayed.spectator ? 'spectate' : 'play')) {
                    seatRadio(displayed.spectator ? 'spectate' : 'play').checked = true
                }
                render(displayed)
                $('start').focus()
                break
            case 'resume':
                if (displayed.resumeNeedsKey) {
                    pendingResume = true
                    configuringNew = Boolean(displayed.view)
                    radio('model').checked = true
                    $('base-url').value = displayed.savedConnection?.baseUrl ?? DEFAULT_MODEL_SETTINGS.baseUrl
                    $('model').value = displayed.savedConnection?.model ?? DEFAULT_MODEL_SETTINGS.model
                    render(displayed)
                    $('key').focus()
                } else handlers.resume()
                break
            case 'back-setup':
                pendingResume = false
                configuringNew = false
                if (!$('remember-session-key')?.checked) $('key').value = ''
                render(displayed)
                break
        }
    })

    updateBoardSetup()
    updateAvatarSetup()
    showSeats(null)
    return { render, updateProgress }
}
