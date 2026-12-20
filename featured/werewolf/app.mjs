import { newGame, pending, submit, validate } from './rules.mjs';
import { observe, observeSpectator, reveal } from './visibility.mjs';
import { createMemory, createUsage, isHumanAction, runAI } from './scheduler.mjs';
import { createModelAdapter, DEFAULT_MODEL_SETTINGS } from './model.mjs';
import { SAVE_KEY, clearSave, readSave, writeSave } from './save.mjs';
import { mount } from './view.mjs';
import { Playback, readingTime } from './playback.mjs';
import { createTheaterAudio } from './sound.mjs';

const HUMAN = 1;
const SPEED_KEY = 'featured.werewolf.theater-speed-v2';
const MODEL_PREF_KEY = 'featured.werewolf.model-pref';
const SESSION_KEY_STORAGE = 'featured.werewolf.session-key';
const MARKS_KEY = 'featured.werewolf.seat-marks';
const OMNISCIENT_KEY = 'featured.werewolf.spectator-omniscient';
const SPEEDS = ['auto', 'manual', 'fast'];

const audio = createTheaterAudio();

let state;
let memory;
let usage;
let adapter;
let connection = null;
let mode = 'local';
let revision = null;
let saved = null;
let saveExists = false;
let saveError = '';
let displaced = false;
let request;
let testRequest;
let testStatus = '';
let status = '';
let paused = false;
let speed = readingPreference();
let developer = false;
let omniscient = omniscientPreference();
let thinking = { actors: [], kind: null };
let seatMarks = readMarks();
let playback = new Playback();
let openingHold = false;
let bannerDismissed = false;
let hoverPaused = false;
let autoFrameDuration = 0;
let autoFrameRemaining = 0;
let lastTickAt = 0;
let rafId = 0;
let lastSoundCueKey = '';
let lastPromptedLegalId = '';

function readModelPref() {
  try {
    const raw = JSON.parse(localStorage.getItem(MODEL_PREF_KEY) ?? 'null');
    const rememberKey = raw?.rememberSessionKey !== false;
    const sessionKey = rememberKey ? (sessionStorage.getItem(SESSION_KEY_STORAGE) ?? '') : '';
    return {
      baseUrl: typeof raw?.baseUrl === 'string' && raw.baseUrl.trim() ? raw.baseUrl : DEFAULT_MODEL_SETTINGS.baseUrl,
      model: typeof raw?.model === 'string' && raw.model.trim() ? raw.model : DEFAULT_MODEL_SETTINGS.model,
      rememberSessionKey: rememberKey,
      sessionKey,
    };
  } catch {
    return { ...DEFAULT_MODEL_SETTINGS, rememberSessionKey: true, sessionKey: '' };
  }
}

function saveModelPref({ baseUrl, model, key, rememberSessionKey }) {
  try {
    localStorage.setItem(MODEL_PREF_KEY, JSON.stringify({
      baseUrl: baseUrl.trim(),
      model: model.trim(),
      rememberSessionKey: Boolean(rememberSessionKey),
    }));
  } catch {}
  try {
    if (rememberSessionKey && key?.trim()) sessionStorage.setItem(SESSION_KEY_STORAGE, key.trim());
    else sessionStorage.removeItem(SESSION_KEY_STORAGE);
  } catch {}
}

function omniscientPreference() {
  try {
    return localStorage.getItem(OMNISCIENT_KEY) !== 'false';
  } catch { return true; }
}

function readMarks() {
  try {
    const parsed = JSON.parse(localStorage.getItem(MARKS_KEY) ?? 'null');
    return parsed && typeof parsed === 'object' ? parsed : { gameId: '', bySeat: {} };
  } catch {
    return { gameId: '', bySeat: {} };
  }
}

function writeMarks(gameId, bySeat) {
  seatMarks = { gameId, bySeat };
  try {
    localStorage.setItem(MARKS_KEY, JSON.stringify(seatMarks));
  } catch {}
}

function currentMarks() {
  if (!state || seatMarks.gameId !== state.gameId) return {};
  return seatMarks.bySeat ?? {};
}

function toggleMark(seatId, nextMark) {
  if (!state) return;
  const marks = { ...currentMarks() };
  if (!nextMark) delete marks[seatId];
  else marks[seatId] = nextMark;
  writeMarks(state.gameId, marks);
  render();
}

function clearMarks() {
  if (!state) return;
  writeMarks(state.gameId, {});
  render();
}

function currentProjection() {
  if (!state) return null;
  return state.spectator ? observeSpectator(state, { omniscient }) : observe(state, HUMAN);
}

const ui = mount(document.getElementById('game'), {
  start, resume, clear, action: humanAction, cancel, retry, test: testConnection,
  setSpeed, advancePlayback, skipPlayback,
  dismissBanner() {
    if (isStagePlaying()) advancePlayback();
    else { bannerDismissed = true; render(); }
  },
  setHoverPause(value) {
    const next = Boolean(value);
    if (hoverPaused === next) return;
    hoverPaused = next;
    lastTickAt = performance.now();
    renderProgressOnly();
  },
  toggleSound() {
    audio.setEnabled(!audio.isEnabled());
    render();
  },
  setDeveloper(value) { developer = Boolean(value); render(); },
  setOmniscient(value) {
    omniscient = Boolean(value);
    try { localStorage.setItem(OMNISCIENT_KEY, String(omniscient)); } catch {}
    if (state?.spectator) {
      resetPlayback(playback.checkpoint());
      skipPlayback();
    } else render();
  },
  toggleMark,
  clearMarks,
  useLocal,
  initialModelPref: readModelPref(),
});

function isStagePlaying() {
  return openingHold || playback.queue.length > 0;
}

function stopAutoTicker() {
  if (rafId) {
    cancelAnimationFrame(rafId);
    rafId = 0;
  }
  autoFrameDuration = 0;
  autoFrameRemaining = 0;
}

function renderProgressOnly() {
  const ratio = autoFrameDuration > 0
    ? Math.max(0, Math.min(1, 1 - autoFrameRemaining / autoFrameDuration))
    : null;
  ui.updateProgress?.({
    active: speed === 'auto' && isStagePlaying() && autoFrameDuration > 0,
    ratio,
    hoverPaused,
  });
}

function tickAutoPlayback(now) {
  rafId = 0;
  if (speed !== 'auto' || !isStagePlaying() || document.hidden) {
    renderProgressOnly();
    return;
  }
  const delta = Math.max(0, Math.min(200, now - lastTickAt));
  lastTickAt = now;
  if (!hoverPaused) {
    autoFrameRemaining -= delta;
    if (autoFrameRemaining <= 0) {
      advancePlayback();
      return;
    }
  }
  renderProgressOnly();
  rafId = requestAnimationFrame(tickAutoPlayback);
}

function schedulePlayback(resetTimer = false) {
  if (speed !== 'auto' || !isStagePlaying() || document.hidden) {
    stopAutoTicker();
    renderProgressOnly();
    return;
  }
  if (resetTimer || autoFrameDuration <= 0) {
    autoFrameDuration = readingTime(playback.cue);
    autoFrameRemaining = autoFrameDuration;
  }
  lastTickAt = performance.now();
  if (!rafId) rafId = requestAnimationFrame(tickAutoPlayback);
  renderProgressOnly();
}

function playCueSound(cue, visible) {
  if (!state) return;
  const cueKey = cue
    ? [state.gameId, cue.kind, cue.subkind ?? '', cue.day ?? '', cue.seat ?? '', cue.title, cue.detail].join('|')
    : '';
  if (cue && cueKey !== lastSoundCueKey) {
    lastSoundCueKey = cueKey;
    bannerDismissed = false;
    audio.play(cue.kind, {
      hasCasualties: Array.isArray(cue.casualties) && cue.casualties.length > 0,
      ballots: cue.subkind === 'ballots',
    });
  }
  const legalId = visible?.legal?.id ?? '';
  if (legalId && legalId !== lastPromptedLegalId) {
    lastPromptedLegalId = legalId;
    audio.play('your_turn');
  }
}

function refreshSave() {
  try {
    saveExists = localStorage.getItem(SAVE_KEY) !== null;
    saved = readSave();
    saveError = '';
  } catch {
    saved = null;
    saveError = 'The local save cannot be read. You can clear it or start a new game.';
  }
}

function persist() {
  if (!state || displaced) return;
  try {
    const presentation = playback.checkpoint();
    revision = writeSave({ state, mode, connection, memory, usage, presentation }, revision);
    saved = { revision, state, mode, connection, memory, usage, presentation };
    saveExists = true;
    saveError = '';
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('The save was updated')) {
      displaced = true;
      paused = true;
      request?.abort();
      refreshSave();
      saveError = 'Another tab has updated the save. Resume from the save to continue.';
    } else saveError = 'You can still play this game, but the browser cannot save it right now.';
  }
}

function readingPreference() {
  try {
    const stored = localStorage.getItem(SPEED_KEY);
    return SPEEDS.includes(stored) ? stored : 'auto';
  } catch { return 'auto'; }
}

function setSpeed(value) {
  if (!SPEEDS.includes(value)) return;
  speed = value;
  try { localStorage.setItem(SPEED_KEY, speed); } catch {}
  if (speed === 'fast') skipPlayback();
  else {
    stopAutoTicker();
    schedulePlayback(true);
    render();
  }
}

function resetPlayback(checkpoint = null, { opening = false } = {}) {
  stopAutoTicker();
  openingHold = false;
  bannerDismissed = false;
  const proj = currentProjection();
  playback = new Playback(proj, checkpoint);
  if (speed === 'fast') {
    playback.skip();
  } else if (opening && proj && !checkpoint) {
    openingHold = true;
  }
  schedulePlayback(true);
}

function skipPlayback() {
  stopAutoTicker();
  openingHold = false;
  bannerDismissed = true;
  if (playback.queue.length) {
    playback.skip();
    persist();
  }
  render();
}

function advancePlayback() {
  stopAutoTicker();
  if (openingHold) {
    openingHold = false;
    if (playback.queue.length) {
      playback.advance();
      persist();
    }
  } else if (playback.queue.length) {
    playback.advance();
    persist();
  }
  schedulePlayback(true);
  render();
}

function updatePlayback(ownAction = false) {
  const wasPlaying = isStagePlaying();
  playback.push(currentProjection(), ownAction);
  if (speed === 'fast') {
    openingHold = false;
    playback.skip();
  } else {
    schedulePlayback(!wasPlaying);
  }
}

function render() {
  const playing = isStagePlaying();
  const visible = playing && playback.view ? { ...playback.view, legal: null } : playback.view;
  const canReview = Boolean(state?.winner && !playing) || developer || Boolean(state?.spectator && omniscient && state?.winner);
  const feedback = saveError || status || (playing && speed === 'manual' ? 'Manual mode: click the stage or press Space for the next scene.' : '');
  const observations = (canReview || (state?.spectator && omniscient)) && memory
    ? Object.fromEntries(Object.entries(memory.bySeat)
      .filter(([, seat]) => seat.observation || seat.note)
      .map(([id, seat]) => [id, {
        ...(seat.note ? { privateNote: seat.note } : {}),
        ...(seat.judgement ? { judgement: seat.judgement } : {}),
        ...(seat.observation ?? {}),
      }]))
    : null;

  if (visible) playCueSound(playback.cue, visible);

  const sessionKey = readModelPref().sessionKey;
  const nextLabel = openingHold && !playback.queue.length
    ? (state?.spectator ? 'Raise the curtain' : 'Got my role · Start')
    : (playback.queue[0]?.cue.next ?? 'Next');
  const pendingCount = playback.queue.length + (openingHold ? 1 : 0);

  ui.render({
    view: visible,
    recap: state && (canReview || (state.spectator && omniscient)) ? reveal(state, { developer: true }) : null,
    observations,
    busy: Boolean(request),
    thinking,
    paused,
    hasSave: saveExists,
    canResume: Boolean(saved),
    mode,
    spectator: Boolean(state?.spectator),
    omniscient,
    soundEnabled: audio.isEnabled(),
    seatMarks: currentMarks(),
    bannerDismissed,
    resumeNeedsKey: Boolean(
      (!state && saved?.mode === 'model' && !saved.state.winner && !sessionKey)
      || (state && paused && mode === 'model' && !adapter && !sessionKey)
    ),
    savedConnection: saved?.connection ?? null,
    status: feedback,
    testStatus,
    testing: Boolean(testRequest),
    usage: (canReview || (state?.spectator && omniscient)) ? usage : null,
    speed,
    developer,
    playing,
    playbackCue: playback.cue,
    nextLabel,
    pendingFrames: pendingCount,
  });
  renderProgressOnly();
}

function configure(config) {
  const baseUrl = new URL(config.baseUrl.trim());
  if (baseUrl.username || baseUrl.password || baseUrl.search || baseUrl.hash) throw new Error('Enter a service URL without credentials or query parameters.');
  const modelName = config.model.trim();
  const key = config.key.trim();
  const adapterInstance = createModelAdapter({
    baseUrl: baseUrl.href,
    model: modelName,
    key,
    timeoutMs: 32000,
    retries: 2,
    retryDelayMs: 900,
  });
  saveModelPref({ baseUrl: baseUrl.href, model: modelName, key, rememberSessionKey: config.rememberSessionKey });
  return {
    connection: { baseUrl: baseUrl.href, model: modelName },
    adapter: adapterInstance,
  };
}

function start(config) {
  audio.unlock();
  try {
    const chosen = config.mode === 'model' ? configure(config) : { adapter: undefined, connection: null };
    const isSpectator = Boolean(config.spectator);
    const started = newGame({
      humanRole: isSpectator ? null : (config.humanRole || undefined),
      size: config.size,
      avatar: config.avatar,
      spectator: isSpectator,
    });
    cancelRequests();
    state = started;
    mode = config.mode === 'model' ? 'model' : 'local';
    ({ adapter, connection } = chosen);
    usage = createUsage();
    memory = createMemory();
    revision = null;
    paused = false;
    displaced = false;
    developer = false;
    status = '';
    lastSoundCueKey = '';
    lastPromptedLegalId = '';
    writeMarks(started.gameId, {});
    resetPlayback(null, { opening: true });
    persist();
    render();
    void drive();
  } catch (error) {
    status = configError(error);
    render();
  }
}

function resume(config) {
  audio.unlock();
  refreshSave();
  if (!saved) { render(); return; }
  let restoredAdapter;
  let restoredConnection = saved.connection;
  const fallbackSessionKey = readModelPref().sessionKey;
  const candidateKey = config?.key?.trim() || fallbackSessionKey;
  if (saved.mode === 'model' && candidateKey) {
    try {
      const chosen = configure({
        ...saved.connection,
        rememberSessionKey: readModelPref().rememberSessionKey,
        ...config,
        key: candidateKey,
      });
      restoredAdapter = chosen.adapter;
      restoredConnection = chosen.connection;
    } catch (error) {
      status = configError(error);
      render();
      return;
    }
  } else if (saved.mode === 'model' && mode === 'model' && adapter
    && saved.connection?.baseUrl === connection?.baseUrl && saved.connection?.model === connection?.model) {
    restoredAdapter = adapter;
  }
  cancelRequests();
  ({ state, mode, memory, usage, revision } = saved);
  connection = restoredConnection;
  adapter = restoredAdapter;
  paused = Boolean(!state.winner && mode === 'model' && !adapter);
  displaced = false;
  developer = false;
  lastSoundCueKey = '';
  lastPromptedLegalId = '';
  status = paused ? 'Reconnect the model, or switch to the local bots to continue.' : '';
  resetPlayback(saved.presentation);
  render();
  if (!paused) void drive();
}

function cancelRequests() {
  request?.abort();
  request = undefined;
  thinking = { actors: [], kind: null };
  testRequest?.abort();
  testRequest = undefined;
  testStatus = '';
}

function clear() {
  try {
    clearSave();
    cancelRequests();
    state = undefined;
    memory = undefined;
    usage = undefined;
    adapter = undefined;
    connection = null;
    mode = 'local';
    revision = null;
    paused = false;
    displaced = false;
    developer = false;
    status = '';
    lastSoundCueKey = '';
    lastPromptedLegalId = '';
    refreshSave();
    resetPlayback();
  } catch {
    saveError = 'The browser cannot clear the local save right now.';
  }
  render();
}

function humanAction(payload, expectedActionId) {
  audio.unlock();
  if (!state || state.spectator || state.winner || request || displaced || isStagePlaying() || paused) return false;
  const option = pending(state).find(action => isHumanAction(state, action));
  if (!option || expectedActionId !== option.id) return false;
  if (!validate(state, option, payload)) {
    status = 'This action does not apply to the current turn.';
    render();
    return false;
  }
  state = submit(state, option, payload);
  status = '';
  updatePlayback(true);
  persist();
  render();
  void drive();
  return true;
}

function cancel() {
  if (!request) return;
  paused = true;
  request.abort();
  thinking = { actors: [], kind: null };
  status = 'Paused. You can retry or keep reading the speeches.';
  persist();
  render();
}

function retry() {
  audio.unlock();
  if (request || !state || displaced) return;
  if (mode === 'model' && !adapter) {
    const sessionKey = readModelPref().sessionKey;
    if (sessionKey && connection) {
      try {
        adapter = configure({ ...connection, key: sessionKey, rememberSessionKey: true }).adapter;
      } catch {}
    }
    if (!adapter) return;
  }
  paused = false;
  status = '';
  void drive();
}

function useLocal() {
  audio.unlock();
  if (!state || request || displaced) return;
  mode = 'local';
  adapter = undefined;
  connection = null;
  persist();
  retry();
  render();
}

async function drive() {
  if (!state || state.winner || request || paused || displaced || pending(state).some(action => isHumanAction(state, action))) return;
  if (mode === 'model' && !adapter) return;
  const active = new AbortController();
  request = active;
  render();
  try {
    await runAI({
      getState: () => state,
      adapter,
      signal: active.signal,
      memory,
      usage,
      stopOnError: mode === 'model',
      commit: (action, payload) => {
        if (request !== active || active.signal.aborted || !validate(state, action, payload)) return false;
        state = submit(state, action, payload);
        updatePlayback();
        persist();
        render();
        return true;
      },
      onProgress: info => {
        if (request === active) {
          thinking = { actors: info?.actors ?? [], kind: info?.kind ?? null };
          persist();
          render();
        }
      },
    });
  } catch (error) {
    if (request === active && !active.signal.aborted) {
      paused = true;
      const detail = error instanceof Error && error.message ? error.message : 'The model request did not complete.';
      status = detail + ' Click “Continue / Retry”, or switch to the rule-based bots.';
    }
  } finally {
    if (request === active) {
      request = undefined;
      thinking = { actors: [], kind: null };
      persist();
      render();
    }
  }
}

function configError(error) {
  if (error instanceof TypeError) return 'Check the model service URL, the model name and the key.';
  return error instanceof Error ? error.message : 'Cannot configure the model connection.';
}

async function testConnection(config) {
  testRequest?.abort();
  const active = new AbortController();
  testRequest = active;
  testStatus = 'Testing the connection…';
  render();
  try {
    const chosen = configure(config).adapter;
    const res = await chosen.test({ signal: active.signal });
    if (testRequest === active) {
      const tokenNote = res.usage?.totalTokens ? ` (${res.usage.totalTokens} tokens)` : '';
      testStatus = `Connection OK · ${res.model}${tokenNote}`;
    }
  } catch (error) {
    if (testRequest === active) testStatus = configError(error);
  } finally {
    if (testRequest === active) { testRequest = undefined; render(); }
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) stopAutoTicker();
  else schedulePlayback(false);
});

window.addEventListener('storage', event => {
  if (event.key !== SAVE_KEY && event.key !== null) return;
  refreshSave();
  if (state && revision !== saved?.revision) {
    displaced = true;
    paused = true;
    request?.abort();
    saveError = 'Another tab has updated the save. Resume from the save to continue.';
  }
  render();
});

refreshSave();
render();
