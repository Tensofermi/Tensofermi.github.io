// The 88-key keyboard as data: note names, equal-temperament frequencies, physical key layout
// and the choice of recorded sample for each note. No browser APIs, so it runs under Node tests.

export const LOWEST = 21;   // A0
export const HIGHEST = 108; // C8
export const MIDI_NOTES = Array.from({ length: HIGHEST - LOWEST + 1 }, (_, i) => LOWEST + i);

const NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const BLACK = new Set([1, 3, 6, 8, 10]);
const WHITE_ORDER = [0, -1, 1, -1, 2, 3, -1, 4, -1, 5, -1, 6];

export const pitchClass = (midi) => ((midi % 12) + 12) % 12;
export const octaveOf = (midi) => Math.floor(midi / 12) - 1;
export const isBlack = (midi) => BLACK.has(pitchClass(midi));
export const noteName = (midi) => NAMES[pitchClass(midi)] + octaveOf(midi);

// Equal temperament: every semitone is the ratio 2^(1/12), anchored at A4 (MIDI 69).
export function frequency(midi, a4 = 440) {
  return a4 * Math.pow(2, (midi - 69) / 12);
}

// --- physical layout (metres) ------------------------------------------------------------------
// Standard modern keyboard: 52 white keys of 23.5 mm pitch (1222 mm in all), white keys 150 mm long
// as seen, black keys 95 mm long. Black keys sit where the C–E group (3 white keys) is cut into
// 5 equal slots and the F–B group (4 white keys) into 7, which is how real keyboards space them.
export const KEY = {
  pitch: 0.0235,
  gap: 0.0011,
  whiteLength: 0.150,
  blackLength: 0.095,
  blackWidth: 0.0235 * 3 / 5,
  whiteHeight: 0.022,
  blackRise: 0.0125,
};

// Index of a white key counted from A0 (A0 = 0, C8 = 51), using a virtual octave 0 that starts at C0.
function absoluteWhite(midi) {
  return octaveOf(midi) * 7 + WHITE_ORDER[pitchClass(midi)];
}
const WHITE_A0 = absoluteWhite(LOWEST);
export const WHITE_COUNT = absoluteWhite(HIGHEST) - WHITE_A0 + 1;
export const KEYBOARD_WIDTH = WHITE_COUNT * KEY.pitch;

// Left edge of the keyboard is at -KEYBOARD_WIDTH/2.
const left = -KEYBOARD_WIDTH / 2;

export function whiteIndex(midi) {
  return absoluteWhite(midi) - WHITE_A0;
}

// Centre x of any key.
export function keyCenter(midi) {
  const pc = pitchClass(midi);
  if (!isBlack(midi)) return left + (whiteIndex(midi) + 0.5) * KEY.pitch;
  const octaveStart = octaveOf(midi) * 7 - WHITE_A0; // white index of this octave's C
  if (pc === 1 || pc === 3) {
    const slot = pc === 1 ? 1.5 : 3.5;
    return left + (octaveStart + slot * 3 / 5) * KEY.pitch;
  }
  const slot = { 6: 1.5, 8: 3.5, 10: 5.5 }[pc];
  return left + (octaveStart + 3 + slot * 4 / 7) * KEY.pitch;
}

// Outline of a white key seen from above: full width at the front, narrowed at the back where it
// passes between black keys. Returns x extents for the front and back parts.
export function whiteKeyOutline(midi) {
  const c = keyCenter(midi);
  const half = KEY.pitch / 2;
  const g = KEY.gap / 2;
  let backLeft = c - half + g;
  let backRight = c + half - g;
  const below = midi - 1;
  const above = midi + 1;
  if (below >= LOWEST && isBlack(below)) backLeft = keyCenter(below) + KEY.blackWidth / 2 + g;
  if (above <= HIGHEST && isBlack(above)) backRight = keyCenter(above) - KEY.blackWidth / 2 - g;
  return { frontLeft: c - half + g, frontRight: c + half - g, backLeft, backRight };
}

// --- recorded samples --------------------------------------------------------------------------
// Salamander Grand Piano, one velocity layer, recorded every minor third from A0 to C8.
export const SAMPLE_NOTES = (() => {
  const list = [LOWEST];
  for (let m = 24; m <= HIGHEST; m += 3) list.push(m);
  return list;
})();

export function sampleFile(midi) {
  const pc = pitchClass(midi);
  const name = { 0: 'C', 3: 'Ds', 6: 'Fs', 9: 'A' }[pc];
  if (!name) throw new Error('not a sampled note: ' + midi);
  return `${name}${octaveOf(midi)}.mp3`;
}

// The closest recorded note and the playback rate that moves it to the target pitch.
// `centsOff` maps a sampled MIDI note to how far its recording sits from equal temperament.
export function sampleFor(midi, { centsOff = {}, a4 = 440 } = {}) {
  let best = SAMPLE_NOTES[0];
  for (const s of SAMPLE_NOTES) if (Math.abs(s - midi) < Math.abs(best - midi)) best = s;
  const semis = midi - best;
  const correction = -(centsOff[best] || 0) / 100;
  const rate = Math.pow(2, (semis + correction) / 12) * (a4 / 440);
  return { sample: best, rate, semitones: semis };
}

// Computer keyboard: two rows laid out like piano keys, starting at the chosen C.
export const TYPING_KEYS = {
  KeyA: 0, KeyW: 1, KeyS: 2, KeyE: 3, KeyD: 4, KeyF: 5, KeyT: 6, KeyG: 7, KeyY: 8, KeyH: 9,
  KeyU: 10, KeyJ: 11, KeyK: 12, KeyO: 13, KeyL: 14, KeyP: 15, Semicolon: 16, Quote: 17,
};
