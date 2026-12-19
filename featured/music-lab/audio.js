// Small Web Audio synth: three pitched voices, three drum voices, a per-track mixer,
// a master bus with a limiter, and an analyser for the scope and spectrum.
export class Synth {
    context;
    output;
    analyser;
    noise;
    voices = new Set();
    trackGains = [];
    levels = [1, 1, 1, 1, 1, 1];
    muted = [false, false, false, false, false, false];
    master = 0.8;

    async unlock() {
        if (!this.context) {
            const Audio = window.AudioContext ?? window.webkitAudioContext;
            if (!Audio) throw new Error('This browser does not support Web Audio.');
            const context = this.context = new Audio({ latencyHint: 'interactive' });
            const output = this.output = context.createGain();
            const limiter = context.createDynamicsCompressor();
            const analyser = this.analyser = context.createAnalyser();
            analyser.fftSize = 4096;
            analyser.smoothingTimeConstant = 0.78;
            output.gain.value = 0.9 * this.master;
            limiter.threshold.value = -14;
            limiter.ratio.value = 5;
            output.connect(limiter).connect(analyser).connect(context.destination);
            this.trackGains = this.levels.map((level, i) => {
                const g = context.createGain();
                g.gain.value = this.muted[i] ? 0 : level;
                g.connect(output);
                return g;
            });
            const length = Math.ceil(context.sampleRate * 0.25);
            this.noise = context.createBuffer(1, length, context.sampleRate);
            const samples = this.noise.getChannelData(0);
            for (let i = 0; i < length; i++) samples[i] = Math.random() * 2 - 1;
        }
        if (this.context.state !== 'running') await this.context.resume();
        if (this.context.state !== 'running') throw new Error('Audio has not started yet. Press play again.');
        return this.context;
    }

    setLevel(track, value) {
        this.levels[track] = value;
        this.applyGain(track);
    }

    setMuted(track, value) {
        this.muted[track] = value;
        this.applyGain(track);
    }

    setMaster(value) {
        this.master = value;
        if (this.output) this.output.gain.setTargetAtTime(0.9 * value, this.context.currentTime, 0.02);
    }

    applyGain(track) {
        const g = this.trackGains[track];
        if (g) g.gain.setTargetAtTime(this.muted[track] ? 0 : this.levels[track], this.context.currentTime, 0.015);
    }

    heardTime() {
        const context = this.context;
        const timestamp = context.getOutputTimestamp?.();
        if (timestamp?.performanceTime > 0) {
            return timestamp.contextTime + (performance.now() - timestamp.performanceTime) / 1000;
        }
        return context.currentTime - (context.outputLatency || context.baseLatency || 0);
    }

    play(track, pitches, at, stepTime, strength = 1) {
        const context = this.context;
        at = Math.max(at, context.currentTime);
        if (track === 3) {
            const oscillator = context.createOscillator();
            oscillator.frequency.setValueAtTime(135, at);
            oscillator.frequency.exponentialRampToValueAtTime(44, at + 0.125);
            this.voice(track, oscillator, oscillator, at, 0.22, 0.32 * strength, 0.004);
        } else if (track > 3) {
            const noise = context.createBufferSource();
            noise.buffer = this.noise;
            const filter = context.createBiquadFilter();
            filter.type = track === 4 ? 'bandpass' : 'highpass';
            filter.frequency.value = track === 4 ? 1300 : 7500;
            noise.connect(filter);
            this.voice(track, noise, filter, at, track === 4 ? 0.145 : 0.055, (track === 4 ? 0.22 : 0.095) * strength, 0.003);
        } else {
            for (const pitch of pitches) {
                const oscillator = context.createOscillator();
                oscillator.type = ['triangle', 'sine', 'triangle'][track];
                oscillator.frequency.value = 440 * 2 ** ((pitch - 69) / 12);
                const length = stepTime * [1.55, 6.5, 2.8][track];
                const level = [0.165, 0.13, 0.22][track] * strength / Math.sqrt(pitches.length);
                this.voice(track, oscillator, oscillator, at, length, level, track === 1 ? 0.036 : 0.008);
            }
        }
    }

    voice(track, source, node, at, duration, level, attack) {
        const gain = this.context.createGain();
        const end = at + duration;
        gain.gain.setValueAtTime(0.0001, at);
        gain.gain.exponentialRampToValueAtTime(level, at + attack);
        gain.gain.exponentialRampToValueAtTime(0.0001, end);
        node.connect(gain).connect(this.trackGains[track] ?? this.output);
        const voice = { source, node, gain };
        this.voices.add(voice);
        source.onended = () => {
            this.voices.delete(voice);
            source.disconnect();
            if (node !== source) node.disconnect();
            gain.disconnect();
        };
        source.start(at);
        source.stop(end + 0.015);
    }

    silence() {
        if (!this.context) return;
        const now = this.context.currentTime;
        for (const { source, gain } of this.voices) {
            gain.gain.cancelScheduledValues(now);
            gain.gain.setTargetAtTime(0.0001, now, 0.005);
            source.stop(now + 0.02);
        }
    }
}
