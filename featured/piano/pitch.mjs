// Fundamental-frequency measurement for tuning checks: Hann window, zero-padded FFT, and a
// parabolic fit on the log spectrum around the expected fundamental. Plain JS, used by the
// tests and by the script that writes samples/tuning.json.

function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -2 * Math.PI / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr; im[b] = im[a] - ti;
        re[a] += tr; im[a] += ti;
        const nr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr; cr = nr;
      }
    }
  }
}

export const cents = (f, ref) => 1200 * Math.log2(f / ref);

// Returns { freq, cents (from `expected`), strength (dB of that peak below the strongest peak) }.
export function measurePitch(samples, sampleRate, expected, { start = 0.08, seconds, size = 1 << 19, search = 60 } = {}) {
  const want = seconds ?? Math.min(3, Math.max(0.6, 48 / expected));
  const from = Math.floor(start * sampleRate);
  const count = Math.min(samples.length - from, Math.floor(want * sampleRate), size);
  if (count < 256) throw new Error('sample too short');
  const re = new Float64Array(size), im = new Float64Array(size);
  for (let i = 0; i < count; i++) re[i] = samples[from + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (count - 1)));
  fft(re, im);
  const half = size / 2;
  const mag = new Float64Array(half);
  let top = 0;
  for (let i = 1; i < half; i++) { mag[i] = Math.hypot(re[i], im[i]); if (mag[i] > top) top = mag[i]; }
  const binHz = sampleRate / size;
  const lo = Math.max(1, Math.floor((expected * Math.pow(2, -search / 1200)) / binHz));
  const hi = Math.min(half - 2, Math.ceil((expected * Math.pow(2, search / 1200)) / binHz));
  let k = lo;
  for (let i = lo; i <= hi; i++) if (mag[i] > mag[k]) k = i;
  const a = Math.log(mag[k - 1] + 1e-300), b = Math.log(mag[k] + 1e-300), c = Math.log(mag[k + 1] + 1e-300);
  const shift = (a - c) / (2 * (a - 2 * b + c)) || 0;
  const freq = (k + shift) * binHz;
  return { freq, cents: cents(freq, expected), strength: 20 * Math.log10(mag[k] / top), edge: k === lo || k === hi };
}

// A piano string's partials are stretched by its stiffness: f_n = n·f0·√(1 + B·n²). When the
// fundamental itself is weak (low bass), f0 is read from the partials instead: f_n²/n² is linear in
// n², with intercept f0². Measures partials one by one, predicting the next from the fit so far.
export function measureNote(samples, sampleRate, expected, opts = {}) {
  const nyquist = sampleRate * 0.45;
  const probe = [];
  for (let n = 1; n <= 4 && n * expected < nyquist; n++) probe.push({ n, ...measurePitch(samples, sampleRate, n * expected, { ...opts, search: 120 }) });
  const best = probe.reduce((a, b) => (b.strength > a.strength ? b : a));
  let f0 = best.freq / best.n, B = 0;
  const parts = [];
  for (let n = 1; n <= 10 && n * f0 < nyquist; n++) {
    const guess = n * f0 * Math.sqrt(1 + B * n * n);
    const r = measurePitch(samples, sampleRate, guess, { ...opts, search: n === 1 ? 60 : 30 });
    if (r.edge) continue;
    parts.push({ n, freq: r.freq, strength: r.strength });
    const strongest = Math.max(...parts.map((p) => p.strength));
    const used = parts.filter((p) => p.strength > strongest - 35);
    ({ f0, B } = fitStretch(used, f0));
  }
  const strongest = Math.max(...parts.map((p) => p.strength));
  const used = parts.filter((p) => p.strength > strongest - 35);
  ({ f0, B } = fitStretch(used, f0));
  const first = parts.find((p) => p.n === 1);
  // The pitch is that of the first partial, f0·√(1+B), whether or not it is loud in the recording.
  const f1 = f0 * Math.sqrt(1 + B);
  return {
    freq: f1, cents: cents(f1, expected), B,
    partials: used.length,
    fundamental: first ? { freq: first.freq, cents: cents(first.freq, expected), strength: first.strength - strongest } : null,
  };
}

function fitStretch(parts, fallback) {
  if (!parts.length) return { f0: fallback, B: 0 };
  if (parts.length === 1) return { f0: parts[0].freq / parts[0].n, B: 0 };
  const xs = parts.map((p) => p.n * p.n), ys = parts.map((p) => (p.freq / p.n) ** 2);
  const mx = xs.reduce((a, b) => a + b) / xs.length, my = ys.reduce((a, b) => a + b) / ys.length;
  let sxy = 0, sxx = 0;
  for (let i = 0; i < xs.length; i++) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2; }
  const slope = sxx ? sxy / sxx : 0;
  const icept = my - slope * mx;
  if (icept <= 0) return { f0: parts[0].freq / parts[0].n, B: 0 };
  return { f0: Math.sqrt(icept), B: Math.max(0, slope / icept) };
}

// A stereo recording: measure each channel and trust the one that showed more partials; when both
// did equally well, take their mean. (Summing the channels first can cancel a fundamental that the
// two microphones caught in opposite phase.)
export function measureChannels(channels, sampleRate, expected, opts) {
  const all = channels.map((c) => measureNote(c, sampleRate, expected, opts));
  const most = Math.max(...all.map((r) => r.partials));
  const good = all.filter((r) => r.partials === most);
  const c = good.reduce((s, r) => s + r.cents, 0) / good.length;
  return { cents: c, freq: expected * Math.pow(2, c / 1200), partials: most, spread: Math.max(...all.map((r) => r.cents)) - Math.min(...all.map((r) => r.cents)) };
}
