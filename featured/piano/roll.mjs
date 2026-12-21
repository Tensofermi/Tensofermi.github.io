// Waterfall lanes behind the keyboard. Notes are kept as (midi, start, end) on a time axis and drawn
// as bars whose distance from the keys is speed × time. Live playing rises away from the keys;
// a score played later can use the same bars falling towards them (direction = -1).
import * as THREE from './vendor/three-piano.min.js';
import { MIDI_NOTES, KEY, KEYBOARD_WIDTH, isBlack, keyCenter, pitchClass } from './keys.mjs';
import { KEY_TOP } from './model.mjs';

const MAX_BARS = 600;

export function buildRoll({ speed = 0.2, length = 1.55 } = {}) {
  const group = new THREE.Group();
  group.visible = false;
  const zKey = -KEY.whiteLength - 0.004;
  const zEnd = zKey - length;
  const y = KEY_TOP + 0.001;

  const lane = new THREE.Mesh(
    new THREE.PlaneGeometry(KEYBOARD_WIDTH + 0.02, length),
    new THREE.MeshStandardMaterial({ color: 0x0c111a, roughness: 0.9, metalness: 0 }),
  );
  lane.rotation.x = -Math.PI / 2;
  lane.position.set(0, y - 0.003, (zKey + zEnd) / 2);
  lane.receiveShadow = true;
  group.add(lane);

  // Guide lines at every C (stronger) and F.
  const lineMat = new THREE.MeshBasicMaterial({ color: 0x2c3a52 });
  const lineMatC = new THREE.MeshBasicMaterial({ color: 0x46597a });
  for (const midi of MIDI_NOTES) {
    const pc = pitchClass(midi);
    if (pc !== 0 && pc !== 5) continue;
    const x = keyCenter(midi) - KEY.pitch / 2;
    const l = new THREE.Mesh(new THREE.PlaneGeometry(pc === 0 ? 0.0016 : 0.0009, length), pc === 0 ? lineMatC : lineMat);
    l.rotation.x = -Math.PI / 2;
    l.position.set(x, y - 0.002, (zKey + zEnd) / 2);
    group.add(l);
  }

  const bars = new THREE.InstancedMesh(
    new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.35, metalness: 0, emissive: 0x0d2a66, emissiveIntensity: 0.6 }),
    MAX_BARS,
  );
  bars.count = 0;
  bars.frustumCulled = false;
  group.add(bars);

  const notes = [];          // { midi, start, end|null }
  const open = new Map();    // midi -> note still held
  const white = new THREE.Color(0x5b96ff), black = new THREE.Color(0x2f62c9);
  const m4 = new THREE.Matrix4(), pos = new THREE.Vector3(), scale = new THREE.Vector3(), q = new THREE.Quaternion();

  function noteOn(midi, t) {
    noteOff(midi, t);
    const n = { midi, start: t, end: null };
    notes.push(n);
    open.set(midi, n);
  }
  function noteOff(midi, t) {
    const n = open.get(midi);
    if (n) { n.end = t; open.delete(midi); }
  }

  // Lay out the bars for time `now`. Returns true while any bar is on screen.
  function update(now, direction = 1) {
    let i = 0;
    for (let k = notes.length - 1; k >= 0; k--) {
      const n = notes[k];
      const end = n.end ?? now;
      const zHead = zKey - direction * speed * (now - n.start);
      const zTail = zKey - direction * speed * (now - end);
      const far = Math.min(zHead, zTail), near = Math.max(zHead, zTail);
      if (direction > 0 && near < zEnd) { notes.splice(k, 1); continue; }
      if (i >= MAX_BARS) continue;
      const a = Math.max(far, zEnd), b = Math.min(near, zKey);
      const len = Math.max(0.004, b - a);
      const bk = isBlack(n.midi);
      pos.set(keyCenter(n.midi), y + 0.004, (a + b) / 2);
      scale.set(bk ? KEY.blackWidth - 0.002 : KEY.pitch - 0.004, 0.006, len);
      m4.compose(pos, q, scale);
      bars.setMatrixAt(i, m4);
      bars.setColorAt(i, bk ? black : white);
      i++;
    }
    bars.count = i;
    bars.instanceMatrix.needsUpdate = true;
    if (bars.instanceColor) bars.instanceColor.needsUpdate = true;
    return i > 0;
  }

  function clear() { notes.length = 0; open.clear(); bars.count = 0; }

  return { group, noteOn, noteOff, update, clear, get count() { return notes.length; } };
}
