# Grand Piano (`featured/piano/`)

A grand piano built in code with three.js, played in the browser.

## Files

- `keys.mjs`: the keyboard as data. 88 keys (A0–C8), equal-temperament frequencies (A4 = 440 Hz), the physical layout (23.5 mm white-key pitch, 150 mm white and 95 mm black keys, black keys spaced as on real keyboards), and which recording plays each note.
- `model.mjs`: the instrument. Case outline with the bentside, rim, soundboard, cast-iron plate, tuning pins, about 230 strings (bass overstrung, copper-wound), dampers that lift with their key or the sustain pedal, lid on a prop stick, music desk, legs, pedal lyre, bench. Each key pivots about a balance point 25 cm behind its visible end and dips 10 mm.
- `roll.mjs`: the waterfall. Notes are stored as (MIDI, start, end) and drawn at distance speed × time from the keys. Live playing rises away from the keys; score playback can use the same bars coming towards them.
- `audio.mjs`: the sound. Salamander Grand Piano recordings (30 notes, every minor third), resampled by an exact 2^(n/12) ratio, with the measured offset of each recording removed. Velocity sets loudness and brightness; releasing a key drops its damper unless the sustain pedal is down; F♯6 and above have no dampers, as on a real grand.
- `pitch.mjs`: pitch measurement (windowed FFT, parabolic peak fit, partial series fitted for string stiffness).
- `samples/tuning.json`: each recording's measured offset from equal temperament. Regenerate with `E2E_WRITE_TUNING=1 python tests/e2e/piano.py --only tuning`.
- `vendor/three-piano.min.js`: three.js r188 with OrbitControls, RoomEnvironment and RoundedBoxGeometry, bundled and minified (MIT, see `three-LICENSE.txt`).

## Tuning

The recordings come from a real piano, which is stretch-tuned: measured from the files, A0 sits 24 cents flat, A4 2 cents sharp and A7 38 cents sharp. The C8 file is 99.5 cents sharp, almost a semitone. The page takes each offset out, so every key plays on equal temperament. Rendered through the same path the page uses, 85 of the 88 keys measure within 0.5 cent and the worst (D7) within 4.4. A note's pitch is not defined more closely than that: its three unison strings beat against each other, and the two microphones hear them differently.

## Tests

- `node --test featured/piano/piano.test.mjs`: layout, frequencies, sample choice, pitch measurement on synthetic tones.
- `tests/e2e/piano.py`: re-measures the recordings against `tuning.json`, renders all 88 keys and measures their pitch, then plays the page with the mouse and keyboard (glissando, sustain pedal, views, waterfall) on desktop and mobile.

## Credits

Sound: [Salamander Grand Piano](https://github.com/sfzinstruments/SalamanderGrandPiano) by Alexander Holm, recorded from a Yamaha C5, [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/). The MP3 set is the one published with Tone.js.
