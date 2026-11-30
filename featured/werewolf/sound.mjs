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
          // 低沉温润的入夜钟鸣泛音
          tone(audio, { freq: 220, endFreq: 196, type: 'sine', gain: 0.055, start: 0, duration: 0.85 });
          tone(audio, { freq: 330, endFreq: 293.66, type: 'triangle', gain: 0.025, start: 0.06, duration: 0.75 });
          break;
        case 'dawn':
          if (extra.hasCasualties) {
            // 破晓带出局：低音警钟 + 克制弦音
            tone(audio, { freq: 293.66, type: 'triangle', gain: 0.045, start: 0, duration: 0.45 });
            tone(audio, { freq: 233.08, endFreq: 196, type: 'sine', gain: 0.055, start: 0.16, duration: 0.7 });
          } else {
            // 平安夜破晓：清透双音晨铃
            tone(audio, { freq: 523.25, type: 'sine', gain: 0.04, start: 0, duration: 0.42 });
            tone(audio, { freq: 659.25, type: 'sine', gain: 0.045, start: 0.14, duration: 0.58 });
          }
          break;
        case 'resolution':
          // 放逐或猎枪轰鸣
          tone(audio, { freq: 164.81, endFreq: 98, type: 'triangle', gain: 0.065, start: 0, duration: 0.55 });
          break;
        case 'vote':
          // 投票与唱票木槌声
          tone(audio, { freq: 310, endFreq: 180, type: 'triangle', gain: 0.04, start: 0, duration: 0.16 });
          if (extra.ballots) {
            tone(audio, { freq: 392, type: 'sine', gain: 0.035, start: 0.12, duration: 0.28 });
          }
          break;
        case 'speech':
          // 角色开口极轻柔提示
          tone(audio, { freq: 466.16, endFreq: 440, type: 'sine', gain: 0.018, start: 0, duration: 0.09 });
          break;
        case 'your_turn':
          // 轮到人类玩家操作：温柔上行双音
          tone(audio, { freq: 440, type: 'sine', gain: 0.038, start: 0, duration: 0.22 });
          tone(audio, { freq: 587.33, type: 'sine', gain: 0.042, start: 0.12, duration: 0.36 });
          break;
        case 'result':
          // 终局揭幕和弦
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
