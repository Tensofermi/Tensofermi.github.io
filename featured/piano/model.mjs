// A grand piano built from code, in metres: x runs from the bass (left) to the treble, y is up,
// and the player sits on the +z side. The keys are real-size; the case follows a 1.85 m grand.
import * as THREE from './vendor/three-piano.min.js';
import { RoundedBoxGeometry } from './vendor/three-piano.min.js';
import { MIDI_NOTES, KEY, KEYBOARD_WIDTH, isBlack, keyCenter, whiteKeyOutline, LOWEST } from './keys.mjs';

export const KEY_TOP = 0.72;            // top of the white keys above the floor
const KEY_BED = KEY_TOP - KEY.whiteHeight;
const PIVOT_BACK = 0.25;                // balance point behind the visible key
export const KEY_DIP = 0.010;           // a key goes down about 10 mm
const CASE_HALF = 0.735;
const BODY_FRONT = -0.175;              // front wall of the case, behind the fallboard
const RIM_BOTTOM = 0.60;
export const RIM_TOP = 0.98;
const RIM_THICK = 0.04;

// --- materials ----------------------------------------------------------------------------------
function materials() {
  const lacquer = new THREE.MeshPhysicalMaterial({ color: 0x08080a, roughness: 0.22, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.06 });
  return {
    lacquer,
    lacquerInside: new THREE.MeshPhysicalMaterial({ color: 0x0b0b0d, roughness: 0.4, clearcoat: 0.6, clearcoatRoughness: 0.2, side: THREE.DoubleSide }),
    white: new THREE.MeshPhysicalMaterial({ color: 0xf4f1e8, roughness: 0.32, clearcoat: 0.35, clearcoatRoughness: 0.25 }),
    black: new THREE.MeshPhysicalMaterial({ color: 0x141416, roughness: 0.38, clearcoat: 0.5, clearcoatRoughness: 0.3 }),
    felt: new THREE.MeshStandardMaterial({ color: 0x6d1a1d, roughness: 0.95 }),
    feltDark: new THREE.MeshStandardMaterial({ color: 0x1a1a1c, roughness: 0.95 }),
    plate: new THREE.MeshStandardMaterial({ color: 0x9c7430, metalness: 0.8, roughness: 0.42 }),
    steel: new THREE.MeshStandardMaterial({ color: 0xd7dadf, metalness: 1, roughness: 0.22 }),
    copper: new THREE.MeshStandardMaterial({ color: 0xb2703f, metalness: 1, roughness: 0.32 }),
    brass: new THREE.MeshStandardMaterial({ color: 0xc9a456, metalness: 1, roughness: 0.25 }),
    wood: new THREE.MeshStandardMaterial({ color: 0xc9a774, roughness: 0.6 }),
    leather: new THREE.MeshStandardMaterial({ color: 0x17171a, roughness: 0.7 }),
  };
}

function woodTexture() {
  const c = document.createElement('canvas');
  c.width = 1024; c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#d9b884';
  g.fillRect(0, 0, c.width, c.height);
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 260; i++) {
    const y = rnd() * c.height;
    g.strokeStyle = `rgba(${150 + rnd() * 40 | 0}, ${105 + rnd() * 30 | 0}, ${60 + rnd() * 20 | 0}, ${0.08 + rnd() * 0.18})`;
    g.lineWidth = 0.5 + rnd() * 1.8;
    g.beginPath();
    g.moveTo(0, y);
    for (let x = 0; x <= c.width; x += 64) g.lineTo(x, y + Math.sin(x / 180 + i) * 2.5);
    g.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  return tex;
}

function nameplate(text) {
  const c = document.createElement('canvas');
  c.width = 1024; c.height = 128;
  const g = c.getContext('2d');
  g.clearRect(0, 0, c.width, c.height);
  g.fillStyle = '#d8b765';
  g.font = '600 64px Georgia, "Times New Roman", serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  if ('letterSpacing' in g) g.letterSpacing = '10px';
  g.fillText(text, c.width / 2, c.height / 2 + 4);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

// --- case outline (top view) --------------------------------------------------------------------
// Bass side straight, treble side straight then the S-shaped bentside, rounded tail.
export function caseOutline() {
  const s = new THREE.Shape();
  const L = -CASE_HALF, R = CASE_HALF, F = BODY_FRONT;
  s.moveTo(L, F);
  s.lineTo(R, F);
  s.lineTo(R, -0.52);
  s.bezierCurveTo(R, -0.88, 0.16, -0.98, 0.11, -1.48);
  s.bezierCurveTo(0.07, -1.88, -0.18, -2.03, -0.43, -2.03);
  s.bezierCurveTo(-0.64, -2.03, L, -1.93, L, -1.76);
  s.lineTo(L, F);
  const pts = s.getSpacedPoints(240).slice(0, -1).map((p) => new THREE.Vector2(p.x, p.y));
  return pts;
}

function signedArea(pts) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; a += p.x * q.y - q.x * p.y; }
  return a / 2;
}

// Move every point of a closed polygon inward by d.
export function inset(pts, d) {
  const ccw = signedArea(pts) > 0;
  const n = pts.length;
  return pts.map((p, i) => {
    const a = pts[(i - 1 + n) % n], b = pts[(i + 1) % n];
    const t = new THREE.Vector2().subVectors(b, a).normalize();
    const inward = ccw ? new THREE.Vector2(-t.y, t.x) : new THREE.Vector2(t.y, -t.x);
    return p.clone().addScaledVector(inward, d);
  });
}

// Farthest-back point of the polygon at a given x.
function backAt(pts, x) {
  let z = Infinity;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[(i + 1) % pts.length];
    if ((p.x - x) * (q.x - x) <= 0 && p.x !== q.x) {
      const t = (x - p.x) / (q.x - p.x);
      z = Math.min(z, p.y + t * (q.y - p.y));
    }
  }
  return z;
}

// Shapes are drawn in (x, z); this lays an extrusion flat so it rises from y0 by depth.
function flatExtrude(shape, depth, y0, opts = {}) {
  const geo = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 4, ...opts });
  geo.rotateX(Math.PI / 2);         // shape y -> world z, extrusion -> world -y
  geo.translate(0, y0 + depth, 0);
  return geo;
}

function shapeFrom(pts, holes = []) {
  const s = new THREE.Shape(pts);
  for (const h of holes) s.holes.push(new THREE.Path(h));
  return s;
}

// --- keys ---------------------------------------------------------------------------------------
function whiteKeyGeometry(midi) {
  const o = whiteKeyOutline(midi);
  const frontLen = KEY.whiteLength - KEY.blackLength + 0.001;
  const s = new THREE.Shape();
  s.moveTo(o.frontLeft, 0);
  s.lineTo(o.frontRight, 0);
  s.lineTo(o.frontRight, -frontLen);
  s.lineTo(o.backRight, -frontLen);
  s.lineTo(o.backRight, -KEY.whiteLength);
  s.lineTo(o.backLeft, -KEY.whiteLength);
  s.lineTo(o.backLeft, -frontLen);
  s.lineTo(o.frontLeft, -frontLen);
  s.closePath();
  const b = 0.0009;
  const geo = new THREE.ExtrudeGeometry(s, { depth: KEY.whiteHeight - 2 * b, bevelEnabled: true, bevelThickness: b, bevelSize: b, bevelOffset: -b, bevelSegments: 2, curveSegments: 1 });
  geo.rotateX(Math.PI / 2);
  geo.translate(0, KEY.whiteHeight - b, 0);
  return geo;
}

function blackKeyGeometry(midi) {
  const c = keyCenter(midi);
  const wb = KEY.blackWidth / 2, wt = wb - 0.0018;
  const zb = -KEY.whiteLength, zf = -(KEY.whiteLength - KEY.blackLength), zt = zf - 0.009;
  const y0 = KEY.whiteHeight - 0.006, y1 = KEY.whiteHeight + KEY.blackRise;
  const v = [
    [c - wb, y0, zf], [c + wb, y0, zf], [c + wb, y0, zb], [c - wb, y0, zb],
    [c - wt, y1, zt], [c + wt, y1, zt], [c + wt, y1, zb], [c - wt, y1, zb],
  ];
  const quads = [[0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7], [4, 5, 6, 7], [3, 2, 1, 0]];
  const pos = [];
  for (const [a, b2, c2, d] of quads) for (const i of [a, b2, c2, a, c2, d]) pos.push(...v[i]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.computeVertexNormals();
  return geo;
}

// --- the piano ----------------------------------------------------------------------------------
export function buildPiano({ brand = 'TENSOFERMI' } = {}) {
  const M = materials();
  const root = new THREE.Group();
  const parts = { body: new THREE.Group(), interior: new THREE.Group(), lid: new THREE.Group(), front: new THREE.Group(), bench: new THREE.Group() };
  for (const g of Object.values(parts)) root.add(g);
  const cast = (m) => { m.castShadow = true; m.receiveShadow = true; return m; };

  // Keys, each on its own pivot far behind the visible part, as on a real key lever.
  const keys = new Map();
  const keyGroup = new THREE.Group();
  parts.front.add(keyGroup);
  for (const midi of MIDI_NOTES) {
    const black = isBlack(midi);
    const pivot = new THREE.Group();
    pivot.position.set(0, KEY_BED, -KEY.whiteLength - PIVOT_BACK);
    const geo = black ? blackKeyGeometry(midi) : whiteKeyGeometry(midi);
    geo.translate(0, 0, KEY.whiteLength + PIVOT_BACK);
    const mesh = cast(new THREE.Mesh(geo, black ? M.black : M.white));
    mesh.userData.midi = midi;
    pivot.add(mesh);
    keyGroup.add(pivot);
    keys.set(midi, { pivot, mesh, black, angle: 0, target: 0, base: mesh.material });
  }
  const dipAngle = (black) => Math.atan(KEY_DIP / (KEY.whiteLength + PIVOT_BACK)) * (black ? 1.02 : 1);

  // Key bed, red felt strip behind the keys, key slip in front, cheek blocks at the ends.
  const kw = KEYBOARD_WIDTH / 2 + 0.003;
  parts.front.add(cast(new THREE.Mesh(new THREE.BoxGeometry(CASE_HALF * 2, 0.06, 0.2), M.lacquer)).translateY(KEY_BED - 0.03).translateZ(-0.08));
  parts.front.add(new THREE.Mesh(new THREE.BoxGeometry(KEYBOARD_WIDTH, 0.004, 0.02), M.felt).translateY(KEY_TOP + 0.004).translateZ(-KEY.whiteLength - 0.004));
  parts.front.add(cast(new THREE.Mesh(new RoundedBoxGeometry(kw * 2, 0.05, 0.02, 2, 0.004), M.lacquer)).translateY(KEY_BED - 0.006).translateZ(0.012));
  for (const side of [-1, 1]) {
    const w = CASE_HALF - kw;
    const cheek = cast(new THREE.Mesh(new RoundedBoxGeometry(w, 0.13, 0.205, 3, 0.012), M.lacquer));
    cheek.position.set(side * (kw + w / 2), KEY_BED + 0.01, -0.08);
    parts.front.add(cheek);
  }

  // Fallboard over the back of the keys, with the name in gold.
  // It stands from just above the black keys up to the rim, as an open grand's fallboard does.
  const fallBottom = KEY_TOP + KEY.blackRise + 0.004, fallTop = RIM_TOP - 0.004;
  const fall = cast(new THREE.Mesh(new RoundedBoxGeometry(kw * 2, fallTop - fallBottom, 0.05, 3, 0.012), M.lacquer));
  fall.position.set(0, (fallTop + fallBottom) / 2, BODY_FRONT + 0.012);
  parts.body.add(fall);
  const plateText = new THREE.Mesh(new THREE.PlaneGeometry(0.30, 0.0375), new THREE.MeshBasicMaterial({ map: nameplate(brand), transparent: true, depthWrite: false }));
  plateText.position.set(0, fallBottom + 0.05, BODY_FRONT + 0.0375 + 0.0005);
  parts.body.add(plateText);

  // Rim: the outline with its inner wall cut away.
  const outer = caseOutline();
  const inner = inset(outer, RIM_THICK);
  const rimGeo = flatExtrude(shapeFrom(outer, [inner.slice().reverse()]), RIM_TOP - RIM_BOTTOM, RIM_BOTTOM, { curveSegments: 2 });
  parts.body.add(cast(new THREE.Mesh(rimGeo, M.lacquer)));
  // Bottom of the case
  parts.body.add(cast(new THREE.Mesh(flatExtrude(shapeFrom(outer), 0.02, RIM_BOTTOM - 0.005), M.lacquer)));
  // Thin brass-edged cap on the rim top
  parts.body.add(new THREE.Mesh(flatExtrude(shapeFrom(inset(outer, -0.002), [inset(outer, RIM_THICK - 0.004).reverse()]), 0.003, RIM_TOP), M.lacquer));

  // Soundboard (spruce) inside.
  const wood = woodTexture();
  const boardMat = M.wood.clone();
  boardMat.map = wood;
  boardMat.color.set(0xd2bd98);
  const boardGeo = flatExtrude(shapeFrom(inner), 0.01, 0.70);
  remapPlanarUV(boardGeo, 1.6, 0.9);
  parts.interior.add(cast(new THREE.Mesh(boardGeo, boardMat)));

  // Cast-iron plate with its typical openings.
  const plateOuter = inset(outer, RIM_THICK + 0.018);
  const holes = [
    ellipse(0.36, -0.80, 0.17, 0.19),
    ellipse(-0.06, -0.95, 0.17, 0.30),
    ellipse(-0.44, -1.18, 0.15, 0.40),
    ellipse(-0.05, -1.56, 0.09, 0.20),
  ].map((h) => h.reverse());
  const plateGeo = flatExtrude(shapeFrom(plateOuter, holes), 0.012, 0.755, { curveSegments: 2 });
  parts.interior.add(cast(new THREE.Mesh(plateGeo, M.plate)));

  // Tuning pins along the front of the plate.
  const pinGeo = new THREE.CylinderGeometry(0.0035, 0.0035, 0.03, 8);
  const pins = new THREE.InstancedMesh(pinGeo, M.steel, 240);
  // Strings: bass strings are overstrung, crossing the others at an angle and a little higher.
  const strings = [];
  const stringGeo = new THREE.BoxGeometry(1, 1, 1);
  const stringFront = BODY_FRONT - 0.17;
  const plateTop = 0.767;
  const bassTop = 47;
  for (const midi of MIDI_NOTES) {
    const unison = midi < 31 ? 1 : midi < 49 ? 2 : 3;
    const bass = midi <= bassTop;
    const t = bass ? (midi - LOWEST) / (bassTop - LOWEST) : (midi - (bassTop + 1)) / (108 - bassTop - 1);
    const x0 = bass ? -0.63 + t * 0.23 : -0.33 + t * 0.95;
    const spread = bass ? 0.004 : 0.0028;
    for (let u = 0; u < unison; u++) {
      const xf = x0 + (u - (unison - 1) / 2) * spread;
      let xb, zb;
      if (bass) {
        xb = xf + 0.36;
        zb = backAt(plateOuter, xb) + 0.05;
      } else {
        xb = xf;
        const full = backAt(plateOuter, xb) + 0.05;
        const want = stringFront - (0.05 + 1.95 * Math.pow(1 - t, 1.4));
        zb = Math.max(full, want);
      }
      strings.push({ midi, xf, zf: stringFront, xb, zb, y: plateTop + (bass ? 0.022 : 0.012), bass });
    }
  }
  const steelStrings = new THREE.InstancedMesh(stringGeo, M.steel, strings.filter((s) => !s.bass).length);
  const bassStrings = new THREE.InstancedMesh(stringGeo, M.copper, strings.filter((s) => s.bass).length);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), pos = new THREE.Vector3();
  let si = 0, bi = 0, pi = 0;
  for (const s of strings) {
    const dx = s.xb - s.xf, dz = s.zb - s.zf;
    const len = Math.hypot(dx, dz);
    pos.set((s.xf + s.xb) / 2, s.y, (s.zf + s.zb) / 2);
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(dx, dz));
    const thick = s.bass ? 0.0016 + 0.0024 * (1 - (s.midi - LOWEST) / (bassTop - LOWEST)) : 0.0009;
    sc.set(thick, thick, len);
    m4.compose(pos, q, sc);
    if (s.bass) bassStrings.setMatrixAt(bi++, m4); else steelStrings.setMatrixAt(si++, m4);
    if (pi < 240) {
      const row = pi % 2;
      m4.makeTranslation(s.xf, plateTop + 0.012, s.zf + 0.06 + row * 0.022);
      pins.setMatrixAt(pi++, m4);
    }
  }
  pins.count = pi;
  for (const m of [steelStrings, bassStrings, pins]) { m.castShadow = true; m.receiveShadow = true; parts.interior.add(m); }

  // Dampers: felt blocks resting on the strings, lifted by the key or the sustain pedal.
  const damperNotes = MIDI_NOTES.filter((m) => m < 90);
  const damperZ = stringFront - 0.13;
  const damperGeo = new THREE.BoxGeometry(0.0095, 0.022, 0.028);
  const damperCap = new THREE.BoxGeometry(0.0095, 0.008, 0.034);
  const dampers = new THREE.InstancedMesh(damperGeo, M.feltDark, damperNotes.length);
  const caps = new THREE.InstancedMesh(damperCap, M.wood, damperNotes.length);
  const damperInfo = new Map();
  damperNotes.forEach((midi, i) => {
    const group = strings.filter((s) => s.midi === midi);
    const s0 = group[0], s1 = group[group.length - 1];
    const f = (damperZ - s0.zf) / (s0.zb - s0.zf);
    const x = (s0.xf + s1.xf) / 2 + f * (s0.xb - s0.xf);
    const angle = Math.atan2(s0.xb - s0.xf, s0.zb - s0.zf);
    damperInfo.set(midi, { i, x, y: s0.y + 0.011 + 0.0005, angle, lift: 0, target: 0 });
  });
  for (const m of [dampers, caps]) { m.castShadow = true; parts.interior.add(m); }
  const setDamper = (d) => {
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), d.angle);
    pos.set(d.x, d.y + d.lift, damperZ);
    m4.compose(pos, q, sc.set(1, 1, 1));
    dampers.setMatrixAt(d.i, m4);
    pos.y += 0.015;
    m4.compose(pos, q, sc);
    caps.setMatrixAt(d.i, m4);
  };
  for (const d of damperInfo.values()) setDamper(d);

  // Music desk.
  const desk = new THREE.Group();
  const satin = new THREE.MeshPhysicalMaterial({ color: 0x09090b, roughness: 0.55, clearcoat: 0.25, clearcoatRoughness: 0.5 });
  const deskPanel = cast(new THREE.Mesh(new RoundedBoxGeometry(0.78, 0.27, 0.014, 2, 0.005), satin));
  deskPanel.position.y = 0.135;
  desk.add(deskPanel);
  const ledge = cast(new THREE.Mesh(new THREE.BoxGeometry(0.80, 0.012, 0.045), M.lacquer));
  ledge.position.set(0, 0.006, 0.02);
  desk.add(ledge);
  desk.position.set(0, RIM_TOP + 0.004, BODY_FRONT - 0.17);
  desk.rotation.x = -0.26;
  parts.lid.add(desk);

  // Lid, hinged on the bass side, with its prop stick.
  const lidPivot = new THREE.Group();
  lidPivot.position.set(-CASE_HALF, RIM_TOP + 0.003, 0);
  const lidShape = shapeFrom(inset(outer, -0.004).map((p) => new THREE.Vector2(p.x + CASE_HALF, p.y)));
  const lid = cast(new THREE.Mesh(flatExtrude(lidShape, 0.018, 0), M.lacquer));
  lidPivot.add(lid);
  parts.lid.add(lidPivot);
  const prop = cast(new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.009, 1, 12), M.lacquer));
  parts.lid.add(prop);
  const propBase = new THREE.Vector3(CASE_HALF - 0.055, RIM_TOP, -0.62);
  const propAt = 1.36; // distance from the hinge along the lid
  const setLid = (angle) => {
    lidPivot.rotation.z = angle;
    lidPivot.visible = angle >= 0;
    prop.visible = angle > 0.05;
    desk.visible = true;
    if (angle > 0.05) {
      const top = new THREE.Vector3(-CASE_HALF + propAt * Math.cos(angle), RIM_TOP + propAt * Math.sin(angle), propBase.z);
      const mid = top.clone().add(propBase).multiplyScalar(0.5);
      prop.position.copy(mid);
      prop.scale.set(1, top.distanceTo(propBase), 1);
      prop.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), top.clone().sub(propBase).normalize());
    }
  };

  // Legs and the pedal lyre.
  const legSpots = [[-0.64, -0.09, KEY_BED - 0.06], [0.64, -0.09, KEY_BED - 0.06], [-0.42, -1.80, RIM_BOTTOM - 0.005]];
  for (const [x, z, top] of legSpots) {
    const leg = cast(new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.036, top - 0.05, 28), M.lacquer));
    leg.position.set(x, (top - 0.05) / 2 + 0.05, z);
    parts.body.add(leg);
    const collar = cast(new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.04, 0.018, 28), M.brass));
    collar.position.set(x, 0.06, z);
    parts.body.add(collar);
    const wheel = cast(new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.02, 20), M.brass));
    wheel.rotation.z = Math.PI / 2;
    wheel.position.set(x, 0.028, z);
    parts.body.add(wheel);
  }
  const lyre = new THREE.Group();
  for (const x of [-0.07, 0.07]) {
    const post = cast(new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.53, 0.03), M.lacquer));
    post.position.set(x, 0.375, -0.12);
    lyre.add(post);
  }
  const pedalBox = cast(new THREE.Mesh(new RoundedBoxGeometry(0.26, 0.07, 0.11, 2, 0.01), M.lacquer));
  pedalBox.position.set(0, 0.105, -0.12);
  lyre.add(pedalBox);
  const brace = cast(new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.55, 10), M.lacquer));
  brace.position.set(0, 0.36, -0.36);
  brace.rotation.x = -0.75;
  lyre.add(brace);
  const pedals = new Map();
  for (const [name, x] of [['soft', -0.062], ['sostenuto', 0], ['sustain', 0.062]]) {
    const hinge = new THREE.Group();
    hinge.position.set(x, 0.09, -0.07);
    const p = cast(new THREE.Mesh(new RoundedBoxGeometry(0.03, 0.01, 0.13, 2, 0.004), M.brass));
    p.position.set(0, 0, 0.06);
    p.userData.pedal = name;
    hinge.add(p);
    lyre.add(hinge);
    pedals.set(name, { hinge, mesh: p, angle: 0, target: 0 });
  }
  parts.body.add(lyre);

  // Bench.
  const seat = cast(new THREE.Mesh(new RoundedBoxGeometry(0.78, 0.06, 0.36, 3, 0.012), M.leather));
  seat.position.set(0, 0.49, 0.62);
  parts.bench.add(seat);
  const apron = cast(new THREE.Mesh(new THREE.BoxGeometry(0.74, 0.05, 0.32), M.lacquer));
  apron.position.set(0, 0.44, 0.62);
  parts.bench.add(apron);
  for (const [x, z] of [[-0.34, 0.48], [0.34, 0.48], [-0.34, 0.76], [0.34, 0.76]]) {
    const l = cast(new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.42, 0.04), M.lacquer));
    l.position.set(x, 0.21, z);
    parts.bench.add(l);
  }

  // --- animation state ---------------------------------------------------------------------------
  function press(midi, down) {
    const k = keys.get(midi);
    if (!k) return;
    k.target = down ? dipAngle(k.black) : 0;
    const d = damperInfo.get(midi);
    if (d) d.keyDown = down;
  }
  let sustain = false;
  function setSustain(down) {
    sustain = down;
    pedals.get('sustain').target = down ? 0.16 : 0;
  }
  // Returns true while anything is still moving.
  function step(dt) {
    let moving = false;
    for (const k of keys.values()) {
      if (k.angle === k.target) continue;
      const rate = k.target > k.angle ? 1 / 0.012 : 1 / 0.035;
      const a = k.angle + (k.target - k.angle) * Math.min(1, dt * rate);
      k.angle = Math.abs(a - k.target) < 1e-5 ? k.target : a;
      k.pivot.rotation.x = k.angle;
      moving = true;
    }
    let damperMoved = false;
    for (const d of damperInfo.values()) {
      d.target = d.keyDown || sustain ? 0.011 : 0;
      if (d.lift === d.target) continue;
      const rate = d.target > d.lift ? 1 / 0.02 : 1 / 0.05;
      const l = d.lift + (d.target - d.lift) * Math.min(1, dt * rate);
      d.lift = Math.abs(l - d.target) < 1e-5 ? d.target : l;
      setDamper(d);
      damperMoved = true;
    }
    if (damperMoved) { dampers.instanceMatrix.needsUpdate = true; caps.instanceMatrix.needsUpdate = true; moving = true; }
    for (const p of pedals.values()) {
      if (p.angle === p.target) continue;
      const a = p.angle + (p.target - p.angle) * Math.min(1, dt / 0.04);
      p.angle = Math.abs(a - p.target) < 1e-4 ? p.target : a;
      p.hinge.rotation.x = p.angle;
      moving = true;
    }
    return moving;
  }

  return {
    root, parts, keys, pedals, materials: M, press, setSustain, setLid, step,
    keyMeshes: [...keys.values()].map((k) => k.mesh),
    pedalMeshes: [...pedals.values()].map((p) => p.mesh),
  };
}

function ellipse(cx, cz, rx, rz, n = 48) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const t = (i / n) * Math.PI * 2;
    out.push(new THREE.Vector2(cx + rx * Math.cos(t), cz + rz * Math.sin(t)));
  }
  return out;
}

// Planar UVs from world x/z so the wood grain runs along the strings.
function remapPlanarUV(geo, sx, sz) {
  const p = geo.attributes.position, uv = geo.attributes.uv;
  for (let i = 0; i < p.count; i++) uv.setXY(i, p.getZ(i) / sx, p.getX(i) / sz);
  uv.needsUpdate = true;
}
