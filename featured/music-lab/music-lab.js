import { Synth } from './audio.js?v=20261219c';
import { checkSong, makeSong, melodyLanes, noteName, STEPS, STYLE_NAMES, TRACKS } from './score.js?v=20261219c';

const BAR = 16;
const KEYS = ['S', 'D', 'F', 'J', 'K', 'L'];
const WINDOW = 0.15;
const STORAGE_KEY = 'featured.music.song';
const MIX_KEY = 'featured.music.mix';
const $$ = (id) => document.getElementById(id);
const synth = new Synth();
const canvas = $$('notes');
const canvasContext = canvas.getContext('2d');
const cells = TRACKS.map(() => []);
const bars = [];
const stepNumbers = [];
const rowHeads = [];
const laneButtons = [];
const flashTimers = [];
const mixerRows = [];
let song = restoreSong();
let mix = restoreMix();
let bar = 0;
let selection = null;
let mode = 'compose';
let transport = null;
let starting = false;
let runId = 0;
let animation = 0;
let shownStep = -1;
let storageTimer = null;
let canvasWidth = 0;
let canvasHeight = 0;

const cssVar = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

function announce(text) {
    $$('music-status').textContent = text;
}

function restoreSong() {
    try {
        const saved = checkSong(JSON.parse(localStorage.getItem(STORAGE_KEY)));
        if (saved) return saved;
    } catch { /* invalid or unavailable storage */ }
    return makeSong('day', 8201);
}

function restoreMix() {
    const fallback = { levels: [0.9, 0.75, 0.85, 0.9, 0.8, 0.7], master: 0.8, swing: 0 };
    try {
        const m = JSON.parse(localStorage.getItem(MIX_KEY));
        if (m && Array.isArray(m.levels) && m.levels.length === TRACKS.length) return { ...fallback, ...m };
    } catch { /* invalid or unavailable storage */ }
    return fallback;
}

function save() {
    window.clearTimeout(storageTimer);
    storageTimer = null;
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(song));
        localStorage.setItem(MIX_KEY, JSON.stringify(mix));
    } catch {
        announce('This browser cannot save changes. Export MIDI to keep your notes.');
    }
}

function queueSave() {
    window.clearTimeout(storageTimer);
    storageTimer = window.setTimeout(save, 200);
}

function button(label, action, cssClass) {
    const element = document.createElement('button');
    element.type = 'button';
    element.textContent = label;
    if (cssClass) element.className = cssClass;
    element.addEventListener('click', action);
    return element;
}

// ---------------- timing (swing delays every second sixteenth) ----------------
const timeOf = (run, step) => step * run.secondsPerStep + (step % 2 ? mix.swing * run.secondsPerStep * 0.5 : 0);

// ---------------- build ----------------
function buildGrid() {
    for (let index = 0; index < 4; index++) {
        const element = button(`Bar ${index + 1}`, () => {
            bar = index;
            selection = null;
            paintGrid();
        });
        bars.push(element);
        $$('bars').append(element);
    }
    const grid = $$('sequence');
    grid.append(document.createElement('div'));
    for (let step = 0; step < BAR; step++) {
        const number = document.createElement('span');
        number.className = 'step-number';
        number.textContent = step % 4 === 0 ? String(step / 4 + 1) : '·';
        number.setAttribute('aria-hidden', 'true');
        stepNumbers.push(number);
        grid.append(number);
    }
    for (const [track, { label, color }] of TRACKS.entries()) {
        const head = button('', () => toggleMute(track), 'track-head');
        head.innerHTML = `<i style="background:${color}"></i><span>${label}</span>`;
        head.title = `Mute or unmute ${label}`;
        rowHeads.push(head);
        grid.append(head);
        for (let step = 0; step < BAR; step++) {
            const cell = button('', () => editStep(track, BAR * bar + step), 'step');
            cell.style.setProperty('--track-color', color);
            cell.toggleAttribute('data-beat', step % 4 === 0);
            cells[track].push(cell);
            grid.append(cell);
        }
    }

    for (const [index, key] of KEYS.entries()) {
        const element = button(key, (event) => { if (event.detail === 0) playKey(index); });
        element.addEventListener('pointerdown', (event) => {
            if (event.button === 0) playKey(index);
        });
        element.setAttribute('aria-label', `Play lane ${key}`);
        laneButtons.push(element);
        $$('playing-keys').append(element);
    }

    const mixer = $$('mixer');
    for (const [track, { label, color }] of TRACKS.entries()) {
        const row = document.createElement('div');
        row.className = 'mix-row';
        row.innerHTML = `<span class="mix-name"><i style="background:${color}"></i>${label}</span>
            <input type="range" min="0" max="1" step="0.01" aria-label="${label} volume">
            <button type="button" class="mix-mute" aria-label="Mute ${label}">M</button>`;
        const range = row.querySelector('input');
        range.value = mix.levels[track];
        range.addEventListener('input', () => {
            mix.levels[track] = Number(range.value);
            synth.setLevel(track, mix.levels[track]);
            queueSave();
        });
        row.querySelector('button').addEventListener('click', () => toggleMute(track));
        mixerRows.push(row);
        mixer.append(row);
        synth.setLevel(track, mix.levels[track]);
        synth.setMuted(track, song.muted[track]);
    }
    $$('master').value = mix.master;
    synth.setMaster(mix.master);
    $$('swing').value = mix.swing;
}

function toggleMute(track) {
    song.muted[track] = !song.muted[track];
    synth.setMuted(track, song.muted[track]);
    paintGrid();
    queueSave();
}

function editStep(track, step) {
    const row = song.rows[track];
    if (track >= 3) {
        row[step] = row[step] ? null : [TRACKS[track].pitch];
    } else {
        selection = { track, step };
        if (!row[step]) row[step] = track === 1 ? [60, 64, 67] : [TRACKS[track].pitch];
    }
    paintGrid();
    queueSave();
}

// ---------------- painting ----------------
function paintGrid() {
    for (let index = 0; index < bars.length; index++) bars[index].setAttribute('aria-pressed', String(index === bar));
    for (const [track, item] of TRACKS.entries()) {
        rowHeads[track].toggleAttribute('data-muted', song.muted[track]);
        mixerRows[track].querySelector('.mix-mute').setAttribute('aria-pressed', String(song.muted[track]));
        mixerRows[track].toggleAttribute('data-muted', song.muted[track]);
        for (let step = 0; step < BAR; step++) {
            const index = bar * BAR + step;
            const note = song.rows[track][index];
            const cell = cells[track][step];
            const name = note && track < 3 ? noteName(note[0]) : null;
            cell.textContent = name ?? '';
            cell.toggleAttribute('data-on', !!note);
            cell.toggleAttribute('data-muted', song.muted[track]);
            cell.toggleAttribute('data-selected', selection?.track === track && selection.step === index);
            cell.setAttribute('aria-pressed', String(track < 3 ? selection?.track === track && selection.step === index : !!note));
            cell.setAttribute('aria-label', `${item.label}, step ${step + 1}: ${name ?? (note ? 'on' : 'empty')}`);
        }
    }
    paintEditor();
    paintInfo();
    paintPlayhead(shownStep, true);
    drawOverview();
}

function paintEditor() {
    const note = selection && song.rows[selection.track][selection.step];
    $$('note-editor').hidden = !note;
    $$('note-empty').hidden = !!note;
    if (!note) return;
    const { track, step } = selection;
    const pitch = $$('pitch');
    $$('selection').textContent = `${TRACKS[track].label} · bar ${Math.floor(step / BAR) + 1}, step ${(step % BAR) + 1}`;
    $$('pitch-label').textContent = note.length > 1 ? 'Root (transposes the chord)' : 'Pitch';
    $$('chord-notes').textContent = note.length > 1 ? note.map(noteName).join(' · ') : '';
    const min = Math.max(0, note[0] - Math.min(...note));
    const max = Math.min(127, note[0] + 127 - Math.max(...note));
    if (pitch.dataset.range !== `${min}-${max}`) {
        const options = document.createDocumentFragment();
        for (let value = min; value <= max; value++) options.append(new Option(noteName(value), String(value)));
        pitch.replaceChildren(options);
        pitch.dataset.range = `${min}-${max}`;
    }
    pitch.value = String(note[0]);
}

function paintInfo() {
    const count = song.rows.reduce((n, row) => n + row.filter(Boolean).length, 0);
    $$('iStyle').textContent = STYLE_NAMES[song.style];
    $$('iTempo').textContent = `${song.bpm} BPM`;
    $$('iLength').textContent = `${(STEPS * 15 / song.bpm).toFixed(2)} s`;
    $$('iNotes').textContent = count;
    const lead = song.rows[0].filter(Boolean).map((c) => c[0]);
    $$('iRange').textContent = lead.length ? `${noteName(Math.min(...lead))} – ${noteName(Math.max(...lead))}` : '—';
}

function paintPlayhead(step, force = false) {
    if (!force && step === shownStep) return;
    const previous = shownStep;
    shownStep = step;
    const barAt = (value) => Math.floor(value / BAR);
    const changeColumn = (column, active) => {
        stepNumbers[column].toggleAttribute('data-playing', active);
        for (const row of cells) row[column].toggleAttribute('data-playing', active);
    };
    if (force) {
        bars.forEach((element) => element.removeAttribute('data-playing'));
        stepNumbers.forEach((_, column) => changeColumn(column, false));
    } else if (previous >= 0) {
        bars[barAt(previous)].removeAttribute('data-playing');
        if (barAt(previous) === bar) changeColumn(previous % BAR, false);
    }
    if (step >= 0) {
        bars[barAt(step)].setAttribute('data-playing', '');
        if (barAt(step) === bar) changeColumn(step % BAR, true);
    }
}

// whole-loop piano roll
function drawOverview(playStep = shownStep) {
    const { ctx, W, H } = LabPlot.fit($$('overview'));
    ctx.clearRect(0, 0, W, H);
    const drumH = 7;
    const top = 6;
    const pitchH = H - top - 3 * (drumH + 2) - 8;
    const sw = W / STEPS;
    const pitched = [];
    for (let t = 0; t < 3; t++) song.rows[t].forEach((c) => { if (c) pitched.push(...c); });
    const lo = pitched.length ? Math.min(...pitched) - 1 : 36;
    const hi = pitched.length ? Math.max(...pitched) + 1 : 84;
    const y = (p) => top + pitchH * (1 - (p - lo) / Math.max(1, hi - lo));
    ctx.fillStyle = 'rgba(148,179,224,0.10)';
    ctx.fillRect(bar * BAR * sw, 0, BAR * sw, H);
    ctx.strokeStyle = 'rgba(148,179,224,0.18)';
    ctx.lineWidth = 1;
    for (let b = 1; b < 4; b++) { ctx.beginPath(); ctx.moveTo(b * BAR * sw + 0.5, 0); ctx.lineTo(b * BAR * sw + 0.5, H); ctx.stroke(); }
    const lengths = [1.5, 6.5, 2.75];
    for (let t = 2; t >= 0; t--) {
        ctx.fillStyle = TRACKS[t].color;
        ctx.globalAlpha = song.muted[t] ? 0.25 : 0.95;
        song.rows[t].forEach((c, s) => {
            if (!c) return;
            for (const p of c) ctx.fillRect(s * sw + 0.5, y(p) - 2, Math.max(2, lengths[t] * sw - 1), 4);
        });
    }
    for (let t = 3; t < 6; t++) {
        const yy = H - (6 - t) * (drumH + 2);
        ctx.fillStyle = TRACKS[t].color;
        ctx.globalAlpha = song.muted[t] ? 0.25 : 0.9;
        song.rows[t].forEach((c, s) => { if (c) ctx.fillRect(s * sw + 1, yy, Math.max(2, sw - 2), drumH); });
    }
    ctx.globalAlpha = 1;
    if (playStep >= 0) {
        ctx.fillStyle = '#f6d167';
        ctx.fillRect(playStep * sw, 0, 2, H);
    }
}

// ---------------- analyser ----------------
function drawScope() {
    const spec = LabPlot.fit($$('spectrum'));
    const wave = LabPlot.fit($$('waveform'));
    const ink = cssVar('--muted') || '#888';
    const line = cssVar('--line') || '#ddd';
    const acc = cssVar('--accent') || '#1167b1';
    const an = synth.analyser;
    // spectrum
    {
        const { ctx, W, H } = spec;
        ctx.clearRect(0, 0, W, H);
        const pad = { l: 34, r: 8, t: 8, b: 22 };
        const w = W - pad.l - pad.r;
        const h = H - pad.t - pad.b;
        const fMin = 30;
        const fMax = 16000;
        const xf = (f) => pad.l + (Math.log(f / fMin) / Math.log(fMax / fMin)) * w;
        const yd = (d) => pad.t + h * (1 - (d + 100) / 80);
        ctx.strokeStyle = line;
        ctx.fillStyle = ink;
        ctx.font = '11px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textAlign = 'center';
        ctx.lineWidth = 1;
        for (const f of [50, 100, 200, 500, 1000, 2000, 5000, 10000]) {
            const x = Math.round(xf(f)) + 0.5;
            ctx.beginPath(); ctx.moveTo(x, pad.t); ctx.lineTo(x, pad.t + h); ctx.stroke();
            ctx.fillText(f >= 1000 ? `${f / 1000}k` : String(f), x, H - 6);
        }
        ctx.textAlign = 'right';
        for (const d of [-100, -80, -60, -40, -20]) {
            const yy = Math.round(yd(d)) + 0.5;
            ctx.beginPath(); ctx.moveTo(pad.l, yy); ctx.lineTo(pad.l + w, yy); ctx.stroke();
            ctx.fillText(String(d), pad.l - 4, yy + 4);
        }
        if (an && transport) {
            const data = new Float32Array(an.frequencyBinCount);
            an.getFloatFrequencyData(data);
            const binHz = synth.context.sampleRate / an.fftSize;
            ctx.beginPath();
            ctx.moveTo(pad.l, pad.t + h);
            let peak = { d: -Infinity, f: 0 };
            for (let px = 0; px <= w; px += 1) {
                const f = fMin * (fMax / fMin) ** (px / w);
                const i = Math.min(data.length - 1, Math.round(f / binHz));
                const d = Math.max(-100, Math.min(-20, data[i]));
                if (data[i] > peak.d) peak = { d: data[i], f };
                ctx.lineTo(pad.l + px, yd(d));
            }
            ctx.lineTo(pad.l + w, pad.t + h);
            ctx.closePath();
            ctx.globalAlpha = 0.25;
            ctx.fillStyle = acc;
            ctx.fill();
            ctx.globalAlpha = 1;
            ctx.strokeStyle = acc;
            ctx.lineWidth = 1.5;
            ctx.stroke();
            $$('peak').textContent = peak.d > -90 ? `${Math.round(peak.f)} Hz` : '—';
        }
    }
    // waveform
    {
        const { ctx, W, H } = wave;
        ctx.clearRect(0, 0, W, H);
        ctx.strokeStyle = line;
        ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(0, H / 2 + 0.5); ctx.lineTo(W, H / 2 + 0.5); ctx.stroke();
        if (an && transport) {
            const data = new Float32Array(an.fftSize);
            an.getFloatTimeDomainData(data);
            const n = 1024;
            let start = 0;
            for (let i = 1; i < data.length - n; i++) if (data[i - 1] < 0 && data[i] >= 0) { start = i; break; }
            let rms = 0;
            let peak = 0;
            for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(data[start + i]));
            const gain = 0.45 / Math.max(peak, 0.02);
            ctx.strokeStyle = acc;
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            for (let i = 0; i < n; i++) {
                const v = data[start + i];
                rms += v * v;
                const x = (i / (n - 1)) * W;
                const yy = H / 2 - v * H * gain;
                if (i) ctx.lineTo(x, yy); else ctx.moveTo(x, yy);
            }
            ctx.stroke();
            rms = Math.sqrt(rms / n);
            $$('rms').textContent = rms > 1e-5 ? `${(20 * Math.log10(rms)).toFixed(1)} dBFS` : '—';
        }
    }
}

// ---------------- transport ----------------
function refreshControls() {
    const busy = !!transport || starting;
    $$('play').disabled = busy;
    $$('stop').disabled = !busy;
    $$('tempo').disabled = busy;
}

function stop(message = 'Stopped.') {
    runId++;
    starting = false;
    if (transport) window.clearInterval(transport.timer);
    transport = null;
    cancelAnimationFrame(animation);
    synth.silence();
    paintPlayhead(-1);
    drawOverview(-1);
    refreshControls();
    drawNotes();
    drawScope();
    announce(message);
}

async function start() {
    if (transport || starting) return;
    const lanes = mode === 'perform' ? melodyLanes(song.rows[0]) : null;
    if (lanes && !lanes.some((lane) => lane >= 0)) {
        announce('Add at least one note to the lead track first.');
        return;
    }
    const id = ++runId;
    starting = true;
    refreshControls();
    try {
        const context = await synth.unlock();
        if (id !== runId) return;
        const startAt = context.currentTime + (lanes ? 1.25 : 0.08);
        transport = {
            startAt, secondsPerStep: 15 / song.bpm, cursor: 0, lanes, hits: 0, misses: 0, offsets: [],
            judgments: new Uint8Array(STEPS), nextMiss: 0, timer: window.setInterval(schedule, 25),
        };
        updateScore(transport);
        announce(lanes ? 'Get ready to play along.' : 'Looping.');
        schedule();
        animation = requestAnimationFrame(paintFrame);
    } catch (error) {
        if (id === runId) stop(error.message);
    } finally {
        if (id === runId) {
            starting = false;
            refreshControls();
        }
    }
}

function schedule() {
    const run = transport;
    if (!run) return;
    const now = synth.context.currentTime;
    const earliest = Math.max(0, Math.ceil((now - run.startAt - 0.018) / run.secondsPerStep));
    run.cursor = Math.max(run.cursor, earliest);
    while (!run.lanes || run.cursor < STEPS) {
        const at = run.startAt + timeOf(run, run.cursor);
        if (at > now + 0.12) break;
        const step = run.cursor % STEPS;
        for (let track = run.lanes ? 1 : 0; track < TRACKS.length; track++) {
            const note = song.rows[track][step];
            if (!song.muted[track] && note) synth.play(track, note, at, run.secondsPerStep, step % 4 ? 0.70 : 0.95);
        }
        run.cursor++;
    }
}

function updateScore(run) {
    $$('hits').textContent = String(run.hits);
    $$('missed').textContent = String(run.misses);
    const judged = run.hits + run.misses;
    $$('accuracy').textContent = judged ? `${Math.round((100 * run.hits) / judged)}%` : '—';
    if (run.offsets.length) {
        const mean = run.offsets.reduce((a, b) => a + b, 0) / run.offsets.length;
        const ms = Math.round(mean * 1000);
        $$('timing').textContent = Math.abs(ms) < 8 ? `on time (${ms > 0 ? '+' : ''}${ms} ms)` : `${Math.abs(ms)} ms ${ms > 0 ? 'late' : 'early'}`;
    } else {
        $$('timing').textContent = '—';
    }
}

function paintFrame() {
    const run = transport;
    if (!run) return;
    const elapsed = synth.heardTime() - run.startAt;
    const step = Math.floor(elapsed / run.secondsPerStep);
    if (run.lanes) {
        const previous = run.misses;
        while (run.nextMiss < STEPS && elapsed > timeOf(run, run.nextMiss) + WINDOW) {
            const next = run.nextMiss++;
            if (run.lanes[next] >= 0 && run.judgments[next] === 0) {
                run.judgments[next] = 2;
                run.misses++;
            }
        }
        if (run.misses !== previous) updateScore(run);
        if (elapsed >= STEPS * run.secondsPerStep + WINDOW) {
            const judged = run.hits + run.misses;
            stop(`Finished · ${run.hits} hits · ${run.misses} misses · ${judged ? Math.round((100 * run.hits) / judged) : 0}% accuracy`);
            return;
        }
        drawNotes(elapsed);
    } else if (step >= 0) {
        paintPlayhead(step % STEPS);
        drawOverview(step % STEPS);
    }
    drawScope();
    animation = requestAnimationFrame(paintFrame);
}

function playKey(lane) {
    const run = transport;
    if (!run?.lanes) return;
    const position = synth.heardTime() - run.startAt;
    let best = -1;
    let error = WINDOW;
    for (let step = Math.max(0, Math.floor((position - WINDOW) / run.secondsPerStep) - 1); step < STEPS; step++) {
        const time = timeOf(run, step);
        if (time > position + WINDOW) break;
        const offset = Math.abs(time - position);
        if (run.lanes[step] === lane && run.judgments[step] === 0 && offset <= error) {
            best = step;
            error = offset;
        }
    }
    const key = laneButtons[lane];
    key.toggleAttribute('data-hit', best >= 0);
    key.toggleAttribute('data-miss', best < 0);
    window.clearTimeout(flashTimers[lane]);
    flashTimers[lane] = window.setTimeout(() => {
        key.removeAttribute('data-hit');
        key.removeAttribute('data-miss');
    }, 130);
    if (best >= 0) {
        run.judgments[best] = 1;
        run.hits++;
        run.offsets.push(position - timeOf(run, best));
        const note = song.rows[0][best];
        if (note) synth.play(0, note, synth.context.currentTime + 0.004, run.secondsPerStep);
        updateScore(run);
    }
}

function resizeCanvas() {
    if (mode !== 'perform' || !canvasContext) return;
    const rectangle = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvasWidth = rectangle.width;
    canvasHeight = rectangle.height;
    canvas.width = Math.round(canvasWidth * dpr);
    canvas.height = Math.round(canvasHeight * dpr);
    canvasContext.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (!transport) drawNotes();
}

function drawNotes(elapsed = NaN) {
    if (mode !== 'perform' || !canvasContext || !canvasWidth) return;
    const laneWidth = canvasWidth / KEYS.length;
    const hitY = canvasHeight - 26;
    const ctx = canvasContext;
    ctx.clearRect(0, 0, canvasWidth, canvasHeight);
    for (const [lane] of KEYS.entries()) {
        ctx.fillStyle = lane % 2 ? '#132035' : '#17263b';
        ctx.fillRect(lane * laneWidth + 1, 0, laneWidth - 2, canvasHeight);
    }
    ctx.fillStyle = '#f6d167';
    ctx.fillRect(0, hitY, canvasWidth, 2);
    const run = transport;
    if (!run?.lanes || !Number.isFinite(elapsed)) return;
    const speed = (hitY - 14) / 1.25;
    const from = Math.max(0, Math.floor((elapsed - WINDOW) / run.secondsPerStep) - 1);
    const to = Math.min(STEPS - 1, Math.ceil((elapsed + 1.35) / run.secondsPerStep));
    ctx.fillStyle = TRACKS[0].color;
    for (let step = from; step <= to; step++) {
        const lane = run.lanes[step];
        if (lane < 0 || run.judgments[step]) continue;
        const y = hitY - (timeOf(run, step) - elapsed) * speed;
        ctx.beginPath();
        ctx.roundRect(lane * laneWidth + 7, y - 6, laneWidth - 14, 12, 4);
        ctx.fill();
    }
}

function setMode(value) {
    if (mode === value) return;
    if (transport || starting) stop();
    mode = value;
    const performing = mode === 'perform';
    $$('compose').setAttribute('aria-pressed', String(!performing));
    $$('perform').setAttribute('aria-pressed', String(performing));
    $$('compose-panel').hidden = performing;
    $$('perform-panel').hidden = !performing;
    $$('perform-stats').hidden = !performing;
    $$('edit-group').hidden = performing;
    $$('play').textContent = performing ? 'Start' : 'Play loop';
    if (performing) resizeCanvas();
}

function newSong(next) {
    stop();
    song = next;
    bar = 0;
    selection = null;
    $$('style').value = song.style;
    $$('tempo').value = song.bpm;
    song.muted.forEach((m, i) => synth.setMuted(i, m));
    paintGrid();
    queueSave();
}

// ---------------- events ----------------
$$('compose').addEventListener('click', () => setMode('compose'));
$$('perform').addEventListener('click', () => setMode('perform'));
$$('play').addEventListener('click', start);
$$('stop').addEventListener('click', () => {
    stop();
    $$('play').focus();
});
$$('tempo').addEventListener('change', (event) => {
    const value = event.target.valueAsNumber;
    song.bpm = Number.isFinite(value) ? Math.min(180, Math.max(60, Math.round(value))) : song.bpm;
    event.target.value = song.bpm;
    paintInfo();
    queueSave();
});
$$('swing').addEventListener('input', (event) => {
    mix.swing = Number(event.target.value);
    $$('swingV').textContent = `${Math.round(50 + mix.swing * 25)}%`;
    queueSave();
});
$$('master').addEventListener('input', (event) => {
    mix.master = Number(event.target.value);
    synth.setMaster(mix.master);
    queueSave();
});
$$('pitch').addEventListener('change', (event) => {
    const { track, step } = selection;
    const note = song.rows[track][step];
    const change = Number(event.target.value) - note[0];
    song.rows[track][step] = note.map((pitch) => pitch + change);
    paintGrid();
    queueSave();
});
$$('remove').addEventListener('click', () => {
    const { track, step } = selection;
    song.rows[track][step] = null;
    selection = null;
    paintGrid();
    cells[track][step % BAR].focus();
    queueSave();
});
$$('preview').addEventListener('click', async () => {
    const { track, step } = selection;
    const note = song.rows[track][step];
    try {
        const context = await synth.unlock();
        synth.play(track, note, context.currentTime + 0.012, 15 / song.bpm);
    } catch (error) {
        announce(error.message);
    }
});
$$('clearBar').addEventListener('click', () => {
    for (let t = 0; t < TRACKS.length; t++) for (let s = 0; s < BAR; s++) song.rows[t][bar * BAR + s] = null;
    selection = null;
    paintGrid();
    queueSave();
    announce(`Cleared bar ${bar + 1}.`);
});
$$('copyBar').addEventListener('click', () => {
    const next = (bar + 1) % 4;
    for (let t = 0; t < TRACKS.length; t++) {
        for (let s = 0; s < BAR; s++) {
            const c = song.rows[t][bar * BAR + s];
            song.rows[t][next * BAR + s] = c ? [...c] : null;
        }
    }
    bar = next;
    selection = null;
    paintGrid();
    queueSave();
    announce(`Copied into bar ${next + 1}.`);
});
$$('generate').addEventListener('click', () => {
    newSong(makeSong($$('style').value, Math.floor(Math.random() * 4294967296)));
    announce('Generated a new four-bar loop.');
});
$$('import').addEventListener('click', () => $$('midi-file').click());
$$('midi-file').addEventListener('change', async (event) => {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file) return;
    try {
        announce('Reading MIDI…');
        const { midiToSong, MAX_MIDI_BYTES } = await import('./midi.js?v=20261219c');
        if (file.size > MAX_MIDI_BYTES) throw new Error('Please choose a MIDI file under 512 KiB.');
        newSong(midiToSong(await file.arrayBuffer()));
        announce('Imported the first four bars, quantised to sixteenth notes and played with this page’s instruments.');
    } catch (error) {
        announce(`Import failed. ${error.message}`);
    }
});
$$('export').addEventListener('click', async () => {
    try {
        const { songToMidi } = await import('./midi.js?v=20261219c');
        const url = URL.createObjectURL(new Blob([songToMidi(song)], { type: 'audio/midi' }));
        const link = document.createElement('a');
        link.href = url;
        link.download = 'music-studio.mid';
        link.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        announce('Exported MIDI.');
    } catch (error) {
        announce(`Export failed. ${error.message}`);
    }
});
$$('overview').addEventListener('click', (event) => {
    const r = event.currentTarget.getBoundingClientRect();
    bar = Math.min(3, Math.floor(((event.clientX - r.left) / r.width) * 4));
    selection = null;
    paintGrid();
});
window.addEventListener('keydown', (event) => {
    if (event.repeat || event.ctrlKey || event.metaKey || event.altKey ||
        ['INPUT', 'SELECT', 'TEXTAREA'].includes(event.target?.tagName)) return;
    if (event.key === ' ' && !(event.target instanceof HTMLButtonElement)) {
        event.preventDefault();
        if (transport || starting) stop(); else start();
        return;
    }
    if (mode !== 'perform') return;
    const lane = KEYS.indexOf(event.key.toUpperCase());
    if (lane < 0) return;
    event.preventDefault();
    playKey(lane);
});
window.addEventListener('pagehide', () => {
    if (storageTimer !== null) save();
    if (transport || starting) stop();
});
window.addEventListener('site-theme-change', () => { drawScope(); drawOverview(); });
if (canvasContext) new ResizeObserver(resizeCanvas).observe(canvas);
new ResizeObserver(() => { drawScope(); drawOverview(); }).observe($$('spectrum'));
$$('tempo').value = song.bpm;
$$('style').value = song.style;
$$('swingV').textContent = `${Math.round(50 + mix.swing * 25)}%`;
buildGrid();
paintGrid();
refreshControls();
drawScope();
