// Grand Piano: scene, camera views, input and the link between keys, sound and the waterfall.
import * as THREE from './vendor/three-piano.min.js';
import { OrbitControls, RoomEnvironment } from './vendor/three-piano.min.js';
import { buildPiano, KEY_TOP } from './model.mjs';
import { buildRoll } from './roll.mjs';
import { PianoSound } from './audio.mjs';
import { noteName, frequency, LOWEST, HIGHEST, TYPING_KEYS, KEYBOARD_WIDTH, isBlack } from './keys.mjs';

const $ = (id) => document.getElementById(id);
const stage = $('stage');

// --- renderer and scene ---------------------------------------------------------------------------
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.domElement.className = 'pn-canvas';
stage.prepend(renderer.domElement);

const scene = new THREE.Scene();
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.85;

const camera = new THREE.PerspectiveCamera(38, 1, 0.02, 60);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.09;
controls.minDistance = 0.3;
controls.maxDistance = 7;
controls.maxPolarAngle = Math.PI * 0.495;
controls.zoomSpeed = 0.8;

const sun = new THREE.DirectionalLight(0xffffff, 2.3);
sun.position.set(2.2, 4.6, 2.8);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -2.4, right: 2.4, top: 2.4, bottom: -2.4, near: 0.5, far: 12 });
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.015;
sun.target.position.set(0, 0.6, -0.8);
scene.add(sun, sun.target);
const fill = new THREE.HemisphereLight(0xffffff, 0x3a3530, 0.55);
scene.add(fill);
const keyLight = new THREE.SpotLight(0xfff4e6, 6, 4, 0.55, 0.6, 1.5);
keyLight.position.set(0, 2.1, 1.1);
keyLight.target.position.set(0, KEY_TOP, -0.1);
scene.add(keyLight, keyLight.target);

const floor = new THREE.Mesh(new THREE.CircleGeometry(9, 96), new THREE.MeshStandardMaterial({ color: 0xd8d3cb, roughness: 0.85 }));
floor.rotation.x = -Math.PI / 2;
floor.receiveShadow = true;
scene.add(floor);

const piano = buildPiano();
scene.add(piano.root);
const roll = buildRoll();
scene.add(roll.group);

function applyTheme() {
  const dark = document.documentElement.dataset.theme === 'dark';
  scene.background = new THREE.Color(dark ? 0x0d1015 : 0xe9e6e1);
  floor.material.color.set(dark ? 0x15181e : 0xd8d3cb);
  fill.intensity = dark ? 0.35 : 0.55;
  dirty = true;
}
let dirty = true;
applyTheme();
window.addEventListener('site-theme-change', applyTheme);

// --- views ----------------------------------------------------------------------------------------
// Each view is where the camera sits and what it looks at; "fit" pulls the camera back until the
// whole keyboard fits the frame, so narrow screens still see all 88 keys.
const VIEWS = {
  player: { pos: [0, 1.40, 0.46], target: [0, 0.80, -0.30], fit: 1.24, fov: 50 },
  concert: { pos: [2.35, 1.7, 1.15], target: [-0.05, 0.78, -0.82], fov: 38 },
  strings: { pos: [0, 3.8, -0.30], target: [-0.02, 0.74, -1.02], lid: 'off', fov: 38 },
  waterfall: { pos: [0, 1.95, 0.80], target: [0, KEY_TOP, -0.52], fit: 1.30, fov: 42, waterfall: true },
};
const LID = { open: 0.6, half: 0.25, closed: 0, off: -1 };
const state = { view: 'player', lid: 'open', lidBeforeStrings: null, octave: 4, velocity: 80, sustainLatched: false, spaceHeld: false };

function viewPose(name) {
  const v = VIEWS[name];
  camera.fov = v.fov;
  camera.updateProjectionMatrix();
  const target = new THREE.Vector3(...v.target);
  const pos = new THREE.Vector3(...v.pos);
  if (v.fit) {
    const aspect = camera.aspect;
    const hfov = 2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * aspect);
    const need = (v.fit / 2) / Math.tan(hfov / 2);
    const dir = pos.clone().sub(target);
    if (dir.length() < need) pos.copy(target).add(dir.setLength(need));
  }
  return { pos, target };
}

let tween = null;
function setView(name, { instant = false } = {}) {
  state.view = name;
  const v = VIEWS[name];
  for (const b of document.querySelectorAll('[data-view]')) b.setAttribute('aria-pressed', String(b.dataset.view === name));
  // Lid: the strings view lifts it off; leaving that view puts back what was there.
  if (v.lid === 'off' && state.lid !== 'off') { state.lidBeforeStrings = state.lid; setLid('off'); }
  else if (!v.lid && state.lidBeforeStrings) { setLid(state.lidBeforeStrings); state.lidBeforeStrings = null; }
  setWaterfall(!!v.waterfall);
  const fromFov = camera.fov;
  const to = viewPose(name);
  if (instant) {
    camera.position.copy(to.pos); controls.target.copy(to.target); tween = null;
  } else {
    tween = { t: 0, fromPos: camera.position.clone(), fromTarget: controls.target.clone(), fromFov, to, toFov: camera.fov };
    camera.fov = fromFov;
    camera.updateProjectionMatrix();
  }
  dirty = true;
}
controls.addEventListener('start', () => { tween = null; });
controls.addEventListener('change', () => { dirty = true; });

function setLid(name) {
  state.lid = name;
  piano.setLid(LID[name]);
  for (const b of document.querySelectorAll('[data-lid]')) b.setAttribute('aria-pressed', String(b.dataset.lid === name));
  dirty = true;
}

// The waterfall view hides the case behind the keys and shows the lanes in its place.
const tinted = {
  white: piano.materials.white.clone(),
  black: piano.materials.black.clone(),
};
tinted.white.color.set(0x8db4ff);
tinted.black.color.set(0x2f62c9);
function setWaterfall(on) {
  state.waterfall = on;
  piano.parts.body.visible = !on;
  piano.parts.interior.visible = !on;
  piano.parts.lid.visible = !on;
  piano.parts.bench.visible = !on;
  roll.group.visible = on;
  for (const [midi, k] of piano.keys) k.mesh.material = on && pressed.has(midi) ? tinted[k.black ? 'black' : 'white'] : k.base;
  dirty = true;
}

// --- sound ----------------------------------------------------------------------------------------
const sound = new PianoSound({ base: 'samples/' });
const progress = $('load');
sound.onprogress = (n, total) => {
  progress.textContent = n < total ? `Loading piano · ${n} / ${total}` : 'Piano ready';
  progress.dataset.state = n < total ? 'loading' : 'ready';
  if (n === total) setTimeout(() => { progress.hidden = true; }, 1400);
};
fetch('samples/tuning.json').then((r) => (r.ok ? r.json() : null)).then((t) => { if (t?.centsOff) sound.centsOff = t.centsOff; }).catch(() => {});
let audioReady = null;
function startAudio() {
  if (!audioReady) {
    audioReady = sound.init().catch((e) => {
      progress.hidden = false;
      progress.dataset.state = 'error';
      progress.textContent = 'Could not load the piano sound: ' + e.message;
    });
  }
  sound.resume();
}
// Fetch and decode in the background straight away; sound starts with the first gesture.
startAudio();

// --- playing --------------------------------------------------------------------------------------
const pressed = new Map(); // midi -> number of sources holding it (pointer, keyboard)
const clock = new THREE.Clock();
const now = () => performance.now() / 1000;

function noteDown(midi, velocity = state.velocity) {
  if (!Number.isInteger(midi) || midi < LOWEST || midi > HIGHEST) return;
  startAudio();
  pressed.set(midi, (pressed.get(midi) || 0) + 1);
  piano.press(midi, true);
  sound.noteOn(midi, velocity);
  roll.noteOn(midi, now());
  if (state.waterfall) piano.keys.get(midi).mesh.material = tinted[isBlack(midi) ? 'black' : 'white'];
  showNote(midi);
  dirty = true;
}
function noteUp(midi) {
  if (!pressed.has(midi)) return;
  const n = (pressed.get(midi) || 0) - 1;
  if (n > 0) { pressed.set(midi, n); return; }
  pressed.delete(midi);
  piano.press(midi, false);
  sound.noteOff(midi);
  roll.noteOff(midi, now());
  const k = piano.keys.get(midi);
  if (k) k.mesh.material = k.base;
  dirty = true;
}

function showNote(midi) {
  const f = frequency(midi, sound.a4);
  $('note-name').textContent = noteName(midi);
  $('note-freq').textContent = f.toFixed(f < 100 ? 3 : 2) + ' Hz';
  $('note-meta').textContent = `MIDI ${midi} · key ${midi - LOWEST + 1} of 88`;
}

function setSustain() {
  const down = state.sustainLatched || state.spaceHeld;
  sound.setSustain(down);
  piano.setSustain(down);
  $('sustain').setAttribute('aria-pressed', String(down));
  dirty = true;
}

// Pointer: press a key to play it, slide across keys for a glissando; drag anywhere else to orbit.
const ray = new THREE.Raycaster();
const ndc = new THREE.Vector2();
const pointers = new Map(); // pointerId -> midi under a key-dragging pointer, -1 between keys, 'pedal'
function hit(ev, list) {
  const r = renderer.domElement.getBoundingClientRect();
  ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(ndc, camera);
  return ray.intersectObjects(list, false)[0]?.object;
}
// The hint goes away once the visitor has done something with the stage.
const hideHint = () => { const h = document.querySelector('.pn-hint'); if (h) h.hidden = true; };
renderer.domElement.addEventListener('pointerdown', hideHint, { once: true });
renderer.domElement.addEventListener('wheel', hideHint, { once: true, passive: true });
renderer.domElement.addEventListener('pointerdown', (ev) => {
  if (ev.button !== 0) return;
  const obj = hit(ev, [...piano.keyMeshes, ...piano.pedalMeshes]);
  if (!obj) return;
  ev.preventDefault();
  controls.enabled = false;
  renderer.domElement.setPointerCapture(ev.pointerId);
  if (obj.userData.pedal) {
    // Only the sustain pedal does something for now; the soft and sostenuto pedals are scenery.
    if (obj.userData.pedal === 'sustain') { state.sustainLatched = !state.sustainLatched; setSustain(); }
    pointers.set(ev.pointerId, 'pedal');
    return;
  }
  const midi = obj.userData.midi;
  pointers.set(ev.pointerId, midi);
  noteDown(midi);
});
renderer.domElement.addEventListener('pointermove', (ev) => {
  if (!pointers.has(ev.pointerId)) {
    const over = hit(ev, [...piano.keyMeshes, ...piano.pedalMeshes]);
    renderer.domElement.style.cursor = over ? 'pointer' : '';
    return;
  }
  const cur = pointers.get(ev.pointerId);
  if (cur === 'pedal') return;
  const midi = hit(ev, piano.keyMeshes)?.userData.midi ?? -1;
  if (midi === cur) return;
  if (cur >= 0) noteUp(cur);
  pointers.set(ev.pointerId, midi);
  if (midi >= 0) noteDown(midi);
});
function endPointer(ev) {
  if (!pointers.has(ev.pointerId)) return;
  const midi = pointers.get(ev.pointerId);
  if (typeof midi === 'number' && midi >= 0) noteUp(midi);
  pointers.delete(ev.pointerId);
  if (!pointers.size) controls.enabled = true;
}
renderer.domElement.addEventListener('pointerup', endPointer);
renderer.domElement.addEventListener('pointercancel', endPointer);
renderer.domElement.addEventListener('lostpointercapture', endPointer);

// Computer keyboard: A W S E D … from the chosen C, Z / X move the octave, Space is the sustain pedal.
const typing = new Map(); // code -> midi
function typingTarget(ev) {
  const t = ev.target;
  return t && (t.isContentEditable || /^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName)) && t.type !== 'range';
}
window.addEventListener('keydown', (ev) => {
  if (ev.metaKey || ev.ctrlKey || ev.altKey || typingTarget(ev)) return;
  if (ev.code === 'Space') { ev.preventDefault(); if (!ev.repeat) { state.spaceHeld = true; setSustain(); } return; }
  if (ev.repeat) { if (ev.code in TYPING_KEYS) ev.preventDefault(); return; }
  if (ev.code === 'KeyZ' || ev.code === 'KeyX') { setOctave(state.octave + (ev.code === 'KeyX' ? 1 : -1)); return; }
  if (!(ev.code in TYPING_KEYS)) return;
  ev.preventDefault();
  const midi = 12 * (state.octave + 1) + TYPING_KEYS[ev.code];
  typing.set(ev.code, midi);
  noteDown(midi);
});
window.addEventListener('keyup', (ev) => {
  if (ev.code === 'Space') { state.spaceHeld = false; setSustain(); return; }
  const midi = typing.get(ev.code);
  if (midi != null) { typing.delete(ev.code); noteUp(midi); }
});
window.addEventListener('blur', () => {
  for (const midi of typing.values()) noteUp(midi);
  typing.clear();
  if (state.spaceHeld) { state.spaceHeld = false; setSustain(); }
});
function setOctave(o) {
  state.octave = Math.max(1, Math.min(7, o));
  $('octave').textContent = 'C' + state.octave;
}

// --- panel ----------------------------------------------------------------------------------------
for (const b of document.querySelectorAll('[data-view]')) b.addEventListener('click', () => setView(b.dataset.view));
for (const b of document.querySelectorAll('[data-lid]')) b.addEventListener('click', () => { state.lidBeforeStrings = null; setLid(b.dataset.lid); });
$('sustain').addEventListener('click', () => { state.sustainLatched = !state.sustainLatched; setSustain(); });
const DYN = [[28, 'pp'], [44, 'p'], [60, 'mp'], [84, 'mf'], [104, 'f'], [128, 'ff']];
function syncVelocity() {
  state.velocity = Number($('velocity').value);
  $('velocity-out').textContent = `${DYN.find(([max]) => state.velocity < max)[1]} · ${state.velocity}`;
}
$('velocity').addEventListener('input', syncVelocity);
$('volume').addEventListener('input', () => { sound.setVolume(Number($('volume').value) / 100); $('volume-out').textContent = $('volume').value + '%'; });
$('room').addEventListener('input', () => { sound.setRoom(Number($('room').value) / 100); $('room-out').textContent = $('room').value + '%'; });
$('reset-view').addEventListener('click', () => setView(state.view));
$('octave-down').addEventListener('click', () => setOctave(state.octave - 1));
$('octave-up').addEventListener('click', () => setOctave(state.octave + 1));
syncVelocity();

// --- loop -----------------------------------------------------------------------------------------
function resize() {
  const w = stage.clientWidth, h = stage.clientHeight;
  if (!w || !h) return;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  dirty = true;
}
new ResizeObserver(() => {
  const was = camera.aspect;
  resize();
  if (Math.abs(was - camera.aspect) > 0.01 && !tween && VIEWS[state.view].fit) setView(state.view, { instant: true });
}).observe(stage);
resize();
setLid('open');
setView('player', { instant: true });

const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
function frame() {
  requestAnimationFrame(frame);
  if (document.hidden) return;
  const dt = Math.min(clock.getDelta(), 0.05);
  let changed = dirty;
  if (tween) {
    tween.t = Math.min(1, tween.t + dt / 0.7);
    const k = ease(tween.t);
    camera.position.lerpVectors(tween.fromPos, tween.to.pos, k);
    controls.target.lerpVectors(tween.fromTarget, tween.to.target, k);
    camera.fov = tween.fromFov + (tween.toFov - tween.fromFov) * k;
    camera.updateProjectionMatrix();
    if (tween.t >= 1) tween = null;
    changed = true;
  }
  if (controls.update()) changed = true;
  if (piano.step(dt)) changed = true;
  if (roll.group.visible && roll.update(now())) changed = true;
  else if (!roll.group.visible && roll.count) roll.update(now());
  if (changed) {
    renderer.render(scene, camera);
    dirty = false;
  }
}
frame();

// A small handle for tests and the console.
window.__piano = {
  noteDown, noteUp, setView, setLid, sound, piano, roll, state, camera,
  get pressed() { return [...pressed.keys()]; },
  keyboardWidth: KEYBOARD_WIDTH,
};
