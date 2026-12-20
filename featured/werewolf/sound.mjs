const SOUND_KEY = 'featured.werewolf.sound-enabled';

export function createTheaterAudio() {
  let ctx = null;
  let enabled = readPref();

  function readPref() {
    try {
      return localStorage.getItem(SOUND_KEY) !== 'false';
    } catch {
      return true;
    }
  }

  function ensureContext() {
    if (!enabled) return null;
    const AudioCtx = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!AudioCtx) return null;
    if (!ctx) {
      try { ctx = new AudioCtx(); } catch { return null; }
    }
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    return ctx;
  }

  function tone(audio, { freq = 440, endFreq = null, type = 'sine', gain = 0.04, start = 0, duration = 0.35 }) {
    const now = audio.currentTime + start;
    const osc = audio.createOscillator();
    const amp = audio.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (endFreq) osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + duration);
    amp.gain.setValueAtTime(0.0001, now);
    amp.gain.linearRampToValueAtTime(gain, now + Math.min(0.03, duration * 0.25));
    amp.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(amp);
    amp.connect(audio.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  function play(cueKind, extra = {}) {
    const audio = ensureContext();
    if (!audio || audio.state !== 'running') return;
    try {
      switch (cueKind) {
        case 'night':
          // Low, warm nightfall bell overtones
          tone(audio, { freq: 220, endFreq: 196, type: 'sine', gain: 0.055, start: 0, duration: 0.85 });
          tone(audio, { freq: 330, endFreq: 293.66, type: 'triangle', gain: 0.025, start: 0.06, duration: 0.75 });
          break;
        case 'dawn':
          if (extra.hasCasualties) {
            // Dawn with deaths: low alarm bell plus restrained strings
            tone(audio, { freq: 293.66, type: 'triangle', gain: 0.045, start: 0, duration: 0.45 });
            tone(audio, { freq: 233.08, endFreq: 196, type: 'sine', gain: 0.055, start: 0.16, duration: 0.7 });
          } else {
            // Peaceful dawn: clear two-note morning bell
            tone(audio, { freq: 523.25, type: 'sine', gain: 0.04, start: 0, duration: 0.42 });
            tone(audio, { freq: 659.25, type: 'sine', gain: 0.045, start: 0.14, duration: 0.58 });
          }
          break;
        case 'resolution':
          // Banishment or the hunter’s shot
          tone(audio, { freq: 164.81, endFreq: 98, type: 'triangle', gain: 0.065, start: 0, duration: 0.55 });
          break;
        case 'vote':
          // Gavel for voting and the count
          tone(audio, { freq: 310, endFreq: 180, type: 'triangle', gain: 0.04, start: 0, duration: 0.16 });
          if (extra.ballots) {
            tone(audio, { freq: 392, type: 'sine', gain: 0.035, start: 0.12, duration: 0.28 });
          }
          break;
        case 'speech':
          // Very soft cue when a character speaks
          tone(audio, { freq: 466.16, endFreq: 440, type: 'sine', gain: 0.018, start: 0, duration: 0.09 });
          break;
        case 'your_turn':
          // Human player’s turn: gentle rising two notes
          tone(audio, { freq: 440, type: 'sine', gain: 0.038, start: 0, duration: 0.22 });
          tone(audio, { freq: 587.33, type: 'sine', gain: 0.042, start: 0.12, duration: 0.36 });
          break;
        case 'result':
          // Final-reveal chord
          tone(audio, { freq: 392, type: 'sine', gain: 0.04, start: 0, duration: 0.7 });
          tone(audio, { freq: 493.88, type: 'sine', gain: 0.04, start: 0.1, duration: 0.75 });
          tone(audio, { freq: 587.33, type: 'triangle', gain: 0.045, start: 0.2, duration: 0.9 });
          break;
      }
    } catch {}
  }

  function unlock() {
    ensureContext();
  }

  function setEnabled(next) {
    enabled = Boolean(next);
    try { localStorage.setItem(SOUND_KEY, String(enabled)); } catch {}
    if (enabled) ensureContext();
  }

  return Object.freeze({
    isEnabled: () => enabled,
    setEnabled,
    unlock,
    play,
  });
}
