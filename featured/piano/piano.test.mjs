// node --test featured/piano/piano.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import {
  MIDI_NOTES, WHITE_COUNT, KEYBOARD_WIDTH, KEY, isBlack, noteName, frequency, keyCenter, whiteKeyOutline,
  SAMPLE_NOTES, sampleFile, sampleFor, TYPING_KEYS,
} from './keys.mjs';
import { measurePitch, measureNote, measureChannels } from './pitch.mjs';

const here = new URL('.', import.meta.url);

test('88 keys from A0 to C8, 52 white and 36 black', () => {
  assert.equal(MIDI_NOTES.length, 88);
  assert.equal(noteName(MIDI_NOTES[0]), 'A0');
  assert.equal(noteName(MIDI_NOTES.at(-1)), 'C8');
  assert.equal(noteName(60), 'C4');
  assert.equal(WHITE_COUNT, 52);
  assert.equal(MIDI_NOTES.filter(isBlack).length, 36);
  assert.ok(Math.abs(KEYBOARD_WIDTH - 1.222) < 1e-9);
});

test('equal temperament anchored at A4 = 440 Hz', () => {
  assert.equal(frequency(69), 440);
  assert.equal(frequency(57), 220);
  assert.ok(Math.abs(frequency(60) - 261.6255653) < 1e-6);
  assert.ok(Math.abs(frequency(21) - 27.5) < 1e-9);
  assert.ok(Math.abs(frequency(108) - 4186.009045) < 1e-5);
  for (const m of MIDI_NOTES.slice(1)) assert.ok(Math.abs(frequency(m) / frequency(m - 1) - 2 ** (1 / 12)) < 1e-12);
});

test('keys are ordered, black keys sit between their white neighbours, and nothing overlaps', () => {
  for (const m of MIDI_NOTES.slice(1)) assert.ok(keyCenter(m) > keyCenter(m - 1), `key ${m} after ${m - 1}`);
  for (const m of MIDI_NOTES.filter(isBlack)) {
    const lo = whiteKeyOutline(m - 1), hi = whiteKeyOutline(m + 1);
    assert.ok(lo.backRight < keyCenter(m) - KEY.blackWidth / 2, `${noteName(m)} clears the key below`);
    assert.ok(hi.backLeft > keyCenter(m) + KEY.blackWidth / 2, `${noteName(m)} clears the key above`);
  }
  const whites = MIDI_NOTES.filter((m) => !isBlack(m));
  for (let i = 1; i < whites.length; i++) {
    assert.ok(whiteKeyOutline(whites[i]).frontLeft > whiteKeyOutline(whites[i - 1]).frontRight, 'white keys keep a gap');
  }
});

test('every key is served by a recording at most 1.5 semitones away, at an exact ratio', () => {
  assert.equal(SAMPLE_NOTES.length, 30);
  for (const s of SAMPLE_NOTES) assert.ok(existsSync(new URL('samples/' + sampleFile(s), here)), sampleFile(s));
  for (const m of MIDI_NOTES) {
    const { sample, rate, semitones } = sampleFor(m);
    assert.ok(Math.abs(semitones) <= 1.5);
    assert.ok(Math.abs(rate - 2 ** ((m - sample) / 12)) < 1e-12);
  }
  // A recording measured 25 cents flat is played 25 cents faster.
  assert.ok(Math.abs(sampleFor(21, { centsOff: { 21: -25 } }).rate - 2 ** (25 / 1200)) < 1e-12);
});

test('tuning.json covers every recording', () => {
  const t = JSON.parse(readFileSync(new URL('samples/tuning.json', here), 'utf8'));
  assert.deepEqual(Object.keys(t.centsOff).map(Number).sort((a, b) => a - b), SAMPLE_NOTES);
});

test('computer keyboard covers an octave and a half without gaps', () => {
  assert.deepEqual(Object.values(TYPING_KEYS).sort((a, b) => a - b), [...Array(18).keys()]);
});

function tone(f, { seconds = 2, rate = 44100, B = 0, amp1 = 1, partials = 10 } = {}) {
  const s = new Float32Array(rate * seconds);
  for (let i = 0; i < s.length; i++) {
    const t = i / rate;
    let v = 0;
    for (let n = 1; n <= partials; n++) {
      const fn = n * f * Math.sqrt(1 + B * n * n);
      if (fn > rate * 0.45) break;
      v += (n === 1 ? amp1 : 1 / n) * Math.sin(2 * Math.PI * fn * t + n);
    }
    s[i] = v;
  }
  return s;
}

test('pitch measurement: a pure tone to a hundredth of a cent', () => {
  for (const f of [55, 440, 3520]) {
    const r = measurePitch(tone(f * 2 ** (7 / 1200), { partials: 1 }), 44100, f);
    assert.ok(Math.abs(r.cents - 7) < 0.01, `${f} Hz: ${r.cents}`);
  }
});

test('pitch measurement: a stiff bass string with an almost silent fundamental', () => {
  const f = 27.5, B = 0.0004;
  const r = measureNote(tone(f * 2 ** (-20 / 1200), { B, amp1: 0.002, seconds: 3 }), 44100, f);
  const expected = -20 + 1200 * Math.log2(Math.sqrt(1 + B));   // first partial, stretched by B
  assert.ok(Math.abs(r.cents - expected) < 0.05, `${r.cents} vs ${expected}`);
  assert.ok(Math.abs(r.B - B) / B < 0.05);
});

test('pitch measurement: a fundamental cancelled in one stereo channel', () => {
  const f = 185;
  const good = tone(f * 2 ** (-5 / 1200));
  const bad = tone(f * 2 ** (-5 / 1200), { partials: 1 }).map((v, i) => good[i] - v); // no fundamental left
  const r = measureChannels([good, bad], 44100, f);
  assert.ok(Math.abs(r.cents + 5) < 0.05, String(r.cents));
});
