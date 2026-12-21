// Sampled grand piano on Web Audio. Each note plays the nearest recording, resampled by an exact
// equal-temperament ratio; key release drops the damper unless the sustain pedal holds it, and the
// top keys (no dampers on a real grand) ring on.
import { SAMPLE_NOTES, sampleFile, sampleFor, LOWEST, HIGHEST } from './keys.mjs';

const NO_DAMPER_FROM = 90; // F♯6 and above have no dampers
const MAX_VOICES = 72;

export class PianoSound {
  constructor({ base = 'samples/', centsOff = {} } = {}) {
    this.base = base;
    this.centsOff = centsOff;
    this.a4 = 440;
    this.ctx = null;
    this.buffers = new Map();
    this.voices = new Map();   // midi -> voice
    this.order = [];           // voices in start order, for stealing
    this.sustain = false;
    this.held = new Set();
    this.loaded = 0;
    this.onprogress = null;
  }

  // Creating the context early lets the samples decode before the first click; it only starts
  // making sound after resume() runs inside a user gesture.
  init() {
    if (this.ctx) return this.ready;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    this.ctx = new Ctx({ latencyHint: 'interactive' });
    const c = this.ctx;
    this.master = c.createGain();
    this.master.gain.value = 0.8;
    this.limiter = c.createDynamicsCompressor();
    this.limiter.threshold.value = -10;
    this.limiter.knee.value = 6;
    this.limiter.ratio.value = 8;
    this.limiter.attack.value = 0.003;
    this.limiter.release.value = 0.2;
    this.dry = c.createGain();
    this.wet = c.createGain();
    this.reverb = c.createConvolver();
    this.reverb.buffer = this.roomImpulse(2.2);
    this.dry.connect(this.master);
    this.reverb.connect(this.wet).connect(this.master);
    this.master.connect(this.limiter).connect(c.destination);
    this.setRoom(0.22);
    this.ready = this.loadAll();
    return this.ready;
  }

  async resume() {
    this.init();
    if (this.ctx.state !== 'running') await this.ctx.resume();
  }

  async loadAll() {
    const total = SAMPLE_NOTES.length;
    // Middle of the keyboard first, so the most played notes are ready soonest.
    const queue = [...SAMPLE_NOTES].sort((a, b) => Math.abs(a - 62) - Math.abs(b - 62));
    const worker = async () => {
      while (queue.length) {
        const midi = queue.shift();
        const res = await fetch(this.base + sampleFile(midi));
        if (!res.ok) throw new Error(`${sampleFile(midi)}: HTTP ${res.status}`);
        const data = await res.arrayBuffer();
        const buf = await new Promise((ok, fail) => this.ctx.decodeAudioData(data, ok, fail));
        this.buffers.set(midi, buf);
        this.loaded++;
        this.onprogress?.(this.loaded, total);
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
  }

  // A short synthetic room: decaying stereo noise, darker as it fades.
  roomImpulse(seconds) {
    const c = this.ctx;
    const len = Math.floor(c.sampleRate * seconds);
    const buf = c.createBuffer(2, len, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let low = 0;
      for (let i = 0; i < len; i++) {
        const t = i / c.sampleRate;
        const k = Math.min(0.92, 0.25 + t * 0.45);
        low = low * k + (Math.random() * 2 - 1) * (1 - k);
        d[i] = low * Math.exp(-t * 3.1) * (i < c.sampleRate * 0.012 ? i / (c.sampleRate * 0.012) : 1);
      }
    }
    return buf;
  }

  setRoom(amount) {
    this.room = amount;
    if (!this.ctx) return;
    this.wet.gain.value = amount * 1.6;
    this.dry.gain.value = 1 - amount * 0.35;
  }

  setVolume(v) {
    this.volume = v;
    if (this.ctx) this.master.gain.value = v;
  }

  // Each recording's measured offset (samples/tuning.json) is taken out, so every key lands on
  // equal temperament.
  pitchFor(midi) {
    return sampleFor(midi, { centsOff: this.centsOff, a4: this.a4 });
  }

  noteOn(midi, velocity = 80) {
    if (!this.ctx || midi < LOWEST || midi > HIGHEST) return false;
    const { sample, rate } = this.pitchFor(midi);
    const buffer = this.buffers.get(sample);
    if (!buffer) return false;
    const c = this.ctx;
    const t = c.currentTime;
    const old = this.voices.get(midi);
    if (old) this.stopVoice(old, t, 0.03);

    const v = Math.max(1, Math.min(127, velocity)) / 127;
    const src = c.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = rate;
    // Softer notes are darker as well as quieter, as a hammer hitting the string gently is.
    const tone = c.createBiquadFilter();
    tone.type = 'lowpass';
    tone.frequency.value = 900 + 17000 * Math.pow(v, 2.2);
    tone.Q.value = 0.4;
    const amp = c.createGain();
    const peak = Math.pow(v, 1.5) * 1.1;
    amp.gain.setValueAtTime(peak, t);
    src.connect(tone).connect(amp);
    amp.connect(this.dry);
    amp.connect(this.reverb);
    src.start(t);
    const voice = { midi, src, amp, start: t, done: false };
    src.onended = () => { voice.done = true; if (this.voices.get(midi) === voice) this.voices.delete(midi); };
    this.voices.set(midi, voice);
    this.order.push(voice);
    this.held.add(midi);
    this.trim();
    return true;
  }

  noteOff(midi) {
    this.held.delete(midi);
    if (this.sustain || midi >= NO_DAMPER_FROM) return;
    const voice = this.voices.get(midi);
    if (voice) this.damp(voice);
  }

  setSustain(down) {
    this.sustain = down;
    if (down || !this.ctx) return;
    for (const [midi, voice] of this.voices) {
      if (!this.held.has(midi) && midi < NO_DAMPER_FROM) this.damp(voice);
    }
  }

  // The felt damper settles on the string: a fast but not instant decay.
  damp(voice) {
    const t = this.ctx.currentTime;
    const tau = voice.midi < 40 ? 0.12 : 0.07;
    this.stopVoice(voice, t, tau);
    this.voices.delete(voice.midi);
  }

  stopVoice(voice, t, tau) {
    if (voice.done) return;
    voice.amp.gain.cancelScheduledValues(t);
    voice.amp.gain.setValueAtTime(voice.amp.gain.value, t);
    voice.amp.gain.setTargetAtTime(0, t, tau);
    try { voice.src.stop(t + tau * 8); } catch { /* already stopped */ }
    voice.done = true;
  }

  trim() {
    this.order = this.order.filter((v) => !v.done);
    while (this.order.length > MAX_VOICES) {
      const v = this.order.shift();
      this.stopVoice(v, this.ctx.currentTime, 0.04);
      if (this.voices.get(v.midi) === v) this.voices.delete(v.midi);
    }
  }

  allOff() {
    if (!this.ctx) return;
    for (const v of this.order) this.stopVoice(v, this.ctx.currentTime, 0.05);
    this.voices.clear();
    this.order = [];
    this.held.clear();
  }
}
