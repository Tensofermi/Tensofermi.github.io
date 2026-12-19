// Lattice points inside a sphere: SC / BCC / FCC, several centre positions, coordination shells,
// N(r) against the volume term, and an interactive three.js view.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const $ = (id) => document.getElementById(id);

const BASIS = {
    sc: [[0, 0, 0]],
    bcc: [[0, 0, 0], [0.5, 0.5, 0.5]],
    fcc: [[0, 0, 0], [0.5, 0.5, 0], [0.5, 0, 0.5], [0, 0.5, 0.5]],
};
const DENSITY = { sc: 1, bcc: 2, fcc: 4 };
const CENTRES = {
    site: [0, 0, 0],
    cell: [0.5, 0.5, 0.5],
    face: [0.5, 0.5, 0],
    edge: [0.5, 0, 0],
};
const R_TABLE = 6;
const EPS = 1e-9;

const state = { lattice: 'sc', centre: 'cell', r: 1, outside: true, cells: true, sphere: true };

// ---------------- geometry ----------------
function points(lattice, c, R) {
    const out = [];
    const lo = [0, 1, 2].map((k) => Math.floor(c[k] - R) - 1);
    const hi = [0, 1, 2].map((k) => Math.ceil(c[k] + R) + 1);
    for (let i = lo[0]; i <= hi[0]; i += 1) {
        for (let j = lo[1]; j <= hi[1]; j += 1) {
            for (let k = lo[2]; k <= hi[2]; k += 1) {
                for (const b of BASIS[lattice]) {
                    const p = [i + b[0], j + b[1], k + b[2]];
                    const d = [p[0] - c[0], p[1] - c[1], p[2] - c[2]];
                    out.push({ p, d2: d[0] * d[0] + d[1] * d[1] + d[2] * d[2], linf: Math.max(Math.abs(d[0]), Math.abs(d[1]), Math.abs(d[2])) });
                }
            }
        }
    }
    return out;
}

// Coordinates are multiples of 1/2, so 4·d² is an integer: shells are keyed exactly.
function shells(lattice, c) {
    const map = new Map();
    for (const q of points(lattice, c, R_TABLE)) {
        if (q.d2 > R_TABLE * R_TABLE + EPS) continue;
        const key = Math.round(q.d2 * 4);
        map.set(key, (map.get(key) || 0) + 1);
    }
    const keys = [...map.keys()].sort((a, b) => a - b);
    let cum = 0;
    return keys.map((k) => { cum += map.get(k); return { q: k, d: Math.sqrt(k) / 2, n: map.get(k), cum }; });
}

// exact distance √q / 2 written in simplest radical form
function exact(q) {
    if (q === 0) return '0';
    let a = 1;
    let b = q;
    for (let f = 2; f * f <= b; f += 1) { while (b % (f * f) === 0) { b /= f * f; a *= f; } }
    // value = a·√b / 2
    let num = a;
    let den = 2;
    if (num % 2 === 0) { num /= 2; den = 1; }
    const rad = b === 1 ? '' : `√${b}`;
    const lead = b === 1 ? String(num) : (num === 1 ? '' : String(num));
    return den === 1 ? `${lead}${rad}` : `${lead}${rad}/${den}`;
}

const countInside = (sh, r) => { let n = 0; for (const s of sh) { if (s.d <= r + EPS) n = s.cum; else break; } return n; };
const volumeTerm = (lattice, r) => DENSITY[lattice] * (4 / 3) * Math.PI * r * r * r;

// ---------------- three.js scene ----------------
const host = $('app');
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(host.clientWidth, host.clientHeight);
host.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(38, host.clientWidth / host.clientHeight, 0.05, 200);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.08;

scene.add(new THREE.HemisphereLight(0xdfe9ff, 0x0b1424, 1.15));
const sun = new THREE.DirectionalLight(0xffffff, 1.5);
sun.position.set(4, 6, 5);
scene.add(sun);

const sphereGroup = new THREE.Group();
const shell = new THREE.Mesh(
    new THREE.SphereGeometry(1, 72, 48),
    new THREE.MeshPhysicalMaterial({ color: 0x4ea1ff, transparent: true, opacity: 0.14, roughness: 0.25, metalness: 0, depthWrite: false, side: THREE.DoubleSide }),
);
const wire = new THREE.LineSegments(
    new THREE.WireframeGeometry(new THREE.SphereGeometry(1, 24, 16)),
    new THREE.LineBasicMaterial({ color: 0x7cb4f5, transparent: true, opacity: 0.28 }),
);
const centreDot = new THREE.Mesh(new THREE.SphereGeometry(0.035, 16, 12), new THREE.MeshBasicMaterial({ color: 0xffffff }));
sphereGroup.add(shell, wire);
scene.add(sphereGroup, centreDot);

let cellLines = null;
let dots = null;
let dotData = [];
const axes = new THREE.AxesHelper(0.6);
axes.material.transparent = true;
axes.material.opacity = 0.8;
scene.add(axes);

const COL_IN = new THREE.Color('#ffcf5c');
const COL_OUT = new THREE.Color('#6f86a8');
const COL_HOVER = new THREE.Color('#ffffff');
const dotGeo = new THREE.SphereGeometry(0.06, 18, 14);
const dotMat = new THREE.MeshStandardMaterial({ roughness: 0.35, metalness: 0.05 });
const tmp = new THREE.Object3D();
let hovered = -1;

function visibleRange() {
    return Math.max(1, Math.ceil(state.r + 0.25));
}

function rebuildScene() {
    const c = CENTRES[state.centre];
    const R = visibleRange();
    if (dots) { scene.remove(dots); dots.dispose(); }
    dotData = points(state.lattice, c, R).filter((q) => q.linf <= R + EPS);
    dots = new THREE.InstancedMesh(dotGeo, dotMat, dotData.length);
    dots.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    scene.add(dots);

    if (cellLines) { scene.remove(cellLines); cellLines.geometry.dispose(); }
    const pos = [];
    const lo = [0, 1, 2].map((k) => Math.ceil(c[k] - R - EPS));
    const hi = [0, 1, 2].map((k) => Math.floor(c[k] + R + EPS));
    for (let a = lo[1]; a <= hi[1]; a += 1) for (let b = lo[2]; b <= hi[2]; b += 1) pos.push(lo[0], a, b, hi[0], a, b);
    for (let a = lo[0]; a <= hi[0]; a += 1) for (let b = lo[2]; b <= hi[2]; b += 1) pos.push(a, lo[1], b, a, hi[1], b);
    for (let a = lo[0]; a <= hi[0]; a += 1) for (let b = lo[1]; b <= hi[1]; b += 1) pos.push(a, b, lo[2], a, b, hi[2]);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    cellLines = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0x3a5478, transparent: true, opacity: 0.55 }));
    cellLines.visible = state.cells;
    scene.add(cellLines);

    sphereGroup.position.set(...c);
    centreDot.position.set(...c);
    controls.target.set(...c);
    hovered = -1;
    updateDots();
}

function updateDots() {
    const r2 = state.r * state.r + EPS;
    for (let i = 0; i < dotData.length; i += 1) {
        const q = dotData[i];
        const inside = q.d2 <= r2;
        const s = inside ? 1.45 : (state.outside ? 0.75 : 0);
        tmp.position.set(...q.p);
        tmp.scale.setScalar(i === hovered ? s * 1.3 : s);
        tmp.updateMatrix();
        dots.setMatrixAt(i, tmp.matrix);
        dots.setColorAt(i, i === hovered ? COL_HOVER : inside ? COL_IN : COL_OUT);
    }
    dots.instanceMatrix.needsUpdate = true;
    if (dots.instanceColor) dots.instanceColor.needsUpdate = true;
    sphereGroup.scale.setScalar(Math.max(state.r, 1e-3));
    sphereGroup.visible = state.sphere && state.r > 0;
}

function resetView() {
    const c = CENTRES[state.centre];
    const R = visibleRange();
    const d = 3.1 * R + 1.2;
    camera.position.set(c[0] + d * 0.62, c[1] + d * 0.48, c[2] + d * 0.78);
    controls.target.set(...c);
    controls.update();
}

new ResizeObserver(() => {
    const w = host.clientWidth;
    const h = host.clientHeight;
    if (!w || !h) return;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
}).observe(host);

// hover read-out
const ray = new THREE.Raycaster();
const mouse = new THREE.Vector2();
renderer.domElement.addEventListener('pointermove', (evt) => {
    const rect = renderer.domElement.getBoundingClientRect();
    mouse.set(((evt.clientX - rect.left) / rect.width) * 2 - 1, -((evt.clientY - rect.top) / rect.height) * 2 + 1);
    ray.setFromCamera(mouse, camera);
    const hit = ray.intersectObject(dots, false).find((h) => {
        const q = dotData[h.instanceId];
        return state.outside || q.d2 <= state.r * state.r + EPS;
    });
    const id = hit ? hit.instanceId : -1;
    if (id === hovered) return;
    hovered = id;
    updateDots();
    const info = $('hoverInfo');
    if (id < 0) { info.textContent = 'Hover over a lattice point for its coordinates'; return; }
    const q = dotData[id];
    const f = (v) => (Number.isInteger(v) ? String(v) : `${Math.sign(v) < 0 ? '−' : ''}${Math.abs(v * 2)}/2`).replace('-', '−');
    const inside = q.d2 <= state.r * state.r + EPS;
    info.textContent = `(${q.p.map(f).join(', ')})  ·  distance ${exact(Math.round(q.d2 * 4))} = ${Math.sqrt(q.d2).toFixed(4)}  ·  ${inside ? 'inside' : 'outside'}`;
});

function loop() {
    controls.update();
    renderer.render(scene, camera);
    requestAnimationFrame(loop);
}

// ---------------- panel + charts ----------------
let SH = [];

function refreshTables() {
    SH = shells(state.lattice, CENTRES[state.centre]);
    const body = $('shellRows');
    body.innerHTML = '';
    const nextIdx = SH.findIndex((s) => s.d > state.r + EPS);
    SH.slice(0, 12).forEach((s, i) => {
        const tr = document.createElement('tr');
        if (s.d <= state.r + EPS) tr.className = 'is-in';
        else if (i === nextIdx) tr.className = 'is-next';
        tr.innerHTML = `<td>${i + 1}</td><td>${exact(s.q)}</td><td>${s.d.toFixed(4)}</td><td>${s.n}</td><td>${s.cum}</td>`;
        body.appendChild(tr);
    });
}

function drawCharts() {
    const nSteps = [[0, 0]];
    for (const s of SH) nSteps.push([s.d, s.cum]);
    const vol = [];
    const diff = [];
    for (let i = 0; i <= 600; i += 1) {
        const r = (i / 600) * R_TABLE;
        vol.push([r, volumeTerm(state.lattice, r)]);
        diff.push([r, countInside(SH, r) - volumeTerm(state.lattice, r)]);
    }
    const cur = [{ x: state.r, color: LabPlot.css('--c2'), label: `r = ${state.r.toFixed(3)}` }];
    LabPlot.draw($('plotCount'), {
        x: { min: 0, max: R_TABLE, label: 'radius r  (units of a)' },
        y: { min: 0, label: 'lattice points' },
        legend: 'tl',
        series: [
            { data: vol, label: 'n·(4/3)πr³', dash: [5, 4], color: LabPlot.css('--muted'), width: 1.4 },
            { data: nSteps, label: 'N(r)', kind: 'step', extendTo: R_TABLE, width: 2 },
        ],
        vlines: cur,
    });
    LabPlot.draw($('plotDiff'), {
        x: { min: 0, max: R_TABLE, label: 'radius r  (units of a)' },
        y: { label: 'N(r) − n·V(r)' },
        series: [{ data: diff, width: 1.3, color: LabPlot.css('--c4') }],
        hlines: [{ y: 0 }],
        vlines: cur,
    });
}

function refreshReadout() {
    const n = countInside(SH, state.r);
    const v = volumeTerm(state.lattice, state.r);
    const enclosed = SH.filter((s) => s.d <= state.r + EPS).length;
    const next = SH.find((s) => s.d > state.r + EPS);
    $('rN').textContent = n;
    $('rV').textContent = v.toFixed(3);
    $('rD').textContent = (n - v >= 0 ? '+' : '−') + Math.abs(n - v).toFixed(3);
    $('rShells').textContent = enclosed;
    $('rNext').textContent = next ? `${exact(next.q)} ≈ ${next.d.toFixed(4)}` : '—';
    $('rNextN').textContent = next ? `+${next.n}` : '—';
    $('radiusValue').textContent = state.r.toFixed(3);
    $('radius').value = String(state.r);
}

let lastRange = 0;
function onRadius(r) {
    state.r = Math.max(0, Math.min(4, r));
    if (visibleRange() !== lastRange) { lastRange = visibleRange(); rebuildScene(); } else updateDots();
    refreshReadout();
    refreshTables();
    drawCharts();
}

function full() {
    lastRange = visibleRange();
    rebuildScene();
    refreshTables();
    refreshReadout();
    drawCharts();
}

$('radius').addEventListener('input', (evt) => onRadius(Number(evt.target.value)));
$('nextShell').addEventListener('click', () => { const s = SH.find((x) => x.d > state.r + EPS && x.d <= 4 + EPS); if (s) onRadius(s.d); });
$('prevShell').addEventListener('click', () => { const below = SH.filter((x) => x.d < state.r - EPS); onRadius(below.length ? below[below.length - 1].d : 0); });
$('lattice').addEventListener('change', (evt) => { state.lattice = evt.target.value; full(); });
$('centre').addEventListener('change', (evt) => { state.centre = evt.target.value; full(); resetView(); });
function toggle(id, key, apply) {
    $(id).addEventListener('click', () => {
        state[key] = !state[key];
        $(id).setAttribute('aria-pressed', String(state[key]));
        apply();
    });
}
toggle('tOutside', 'outside', updateDots);
toggle('tCells', 'cells', () => { cellLines.visible = state.cells; });
toggle('tSphere', 'sphere', updateDots);
$('resetView').addEventListener('click', resetView);
window.addEventListener('keydown', (evt) => {
    if (evt.target.closest('input, select, textarea')) return;
    const k = evt.key.toLowerCase();
    if (k === 'r') resetView();
    else if (k === ']' || k === 'arrowright') $('nextShell').click();
    else if (k === '[' || k === 'arrowleft') $('prevShell').click();
});
window.addEventListener('site-theme-change', drawCharts);
new ResizeObserver(drawCharts).observe($('plotCount'));

state.r = Math.sqrt(3) / 2;
full();
resetView();
loop();
