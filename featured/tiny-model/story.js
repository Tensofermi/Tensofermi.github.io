// TinyStories explorer: generate with a 260K-parameter Llama-style model and inspect every sampling step.
const $ = (id) => document.getElementById(id);
const LAYERS = 5;
const HEADS = 8;
const MAX_STEPS = 400;
const ATT_WINDOW = 40;

let worker;
let pieces = [];
let promptTokens = [];
let steps = [];          // generated tokens with their statistics
let selected = -1;       // index into steps
let layer = 0;
let running = 0;         // job id while generating
let jobs = 0;
let started = false;     // a session exists in the worker
let sessionPrompt = '';
let genMs = 0;
let genCount = 0;

const show = (piece) => (/^<0x([0-9A-F]{2})>$/i.test(piece) ? `‹${piece.slice(3, 5)}›` : piece);
const label = (piece) => show(piece).replace(/ /g, '·').replace(/\n/g, '↵');
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function status(text, error = false) {
    $('status').textContent = text;
    $('status').classList.toggle('is-error', error);
}

function ensureWorker() {
    if (worker) return worker;
    worker = new Worker(new URL('./generate.worker.js?v=20261220a', import.meta.url), { type: 'module' });
    worker.addEventListener('message', onMessage);
    worker.addEventListener('error', () => {
        worker.terminate();
        worker = undefined;
        running = 0;
        status('The generator could not start. Reload the page or use a newer browser.', true);
        sync();
    });
    return worker;
}

function onMessage({ data }) {
    if (data.type === 'loaded') {
        pieces = data.pieces;
        $('rLoad').textContent = `${(data.bytes / 1048576).toFixed(2)} MiB in ${Math.round(data.loadMs)} ms`;
        return;
    }
    if (data.type === 'prefilled') {
        promptTokens = data.tokens;
        $('rPrompt').textContent = `${promptTokens.length - 1} + BOS`;
        renderStory();
        return;
    }
    if (data.type === 'error') {
        running = 0;
        status(data.message, true);
        sync();
        return;
    }
    if (data.id !== running) return;
    for (const item of data.items) {
        if (item.eos) { steps.push({ ...item, piece: '', eos: true }); continue; }
        steps.push({ ...item, piece: pieces[item.token] ?? item.text });
    }
    selected = steps.length - 1;
    if (data.type === 'done') {
        genMs += data.ms;
        genCount += data.produced;
        running = 0;
        const why = { eos: 'The model ended the story (end-of-sequence token).', context: 'Reached the 512-token context limit.', limit: '', stopped: 'Stopped.' }[data.reason];
        status(why || `${data.produced} token${data.produced === 1 ? '' : 's'} generated. Click any token to inspect that step.`);
    }
    renderStory();
    renderStep();
    renderSurprisal();
    readout();
    sync();
}

function readout() {
    const real = steps.filter((s) => !s.eos);
    $('rGen').textContent = String(real.length);
    $('rSpeed').textContent = genMs > 0 ? `${Math.round(genCount * 1000 / genMs).toLocaleString('en')} tokens/s` : '—';
    if (real.length) {
        const mean = real.reduce((a, s) => a + s.surprisal, 0) / real.length;
        $('rPpl').textContent = (2 ** mean).toFixed(2);
        $('rEnt').textContent = `${(real.reduce((a, s) => a + s.entropy, 0) / real.length).toFixed(2)} bits`;
    } else {
        $('rPpl').textContent = '—';
        $('rEnt').textContent = '—';
    }
}

function sync() {
    const busy = !!running;
    $('generate').disabled = busy;
    $('next').disabled = busy || steps.at(-1)?.eos;
    $('stop').disabled = !busy;
    $('copy').disabled = busy || !steps.length;
    $('prompt').readOnly = busy;
}

// ---------------- story ----------------
function heat(bits) {
    // shade by surprisal: a near-certain token stays plain, a 5-bit surprise is strongly highlighted
    const a = Math.min(0.85, Math.max(0, bits / 6));
    return `rgba(232, 120, 52, ${a.toFixed(3)})`;
}

function renderStory() {
    const box = $('story');
    let html = '';
    for (const t of promptTokens.slice(1)) html += `<span class="ts-tok is-prompt">${esc(show(pieces[t] ?? ''))}</span>`;
    steps.forEach((s, i) => {
        if (s.eos) { html += `<span class="ts-eos${i === selected ? ' is-sel' : ''}" data-i="${i}" title="End of story">⏹ end</span>`; return; }
        html += `<span class="ts-tok${i === selected ? ' is-sel' : ''}" data-i="${i}" style="background:${heat(s.surprisal)}" title="p = ${(s.p * 100).toFixed(1)}%">${esc(s.text === '\n' ? '↵\n' : s.text || show(s.piece))}</span>`;
    });
    if (running) html += '<span class="ts-caret"></span>';
    box.innerHTML = html || '<span class="ts-empty">Write an opening and press Generate.</span>';
    if (running) box.scrollTop = box.scrollHeight;
}

$('story').addEventListener('click', (e) => {
    const t = e.target.closest('[data-i]');
    if (!t) return;
    selected = Number(t.dataset.i);
    renderStory();
    renderStep();
});

// ---------------- selected step ----------------
function renderStep() {
    const s = steps[selected];
    const bars = $('bars');
    if (!s) {
        bars.innerHTML = '<p class="ts-none">No step selected yet.</p>';
        $('stepInfo').textContent = '';
        drawAttention();
        return;
    }
    const max = Math.max(...s.candidates.map((c) => Math.max(c.p, c.p1)), 1e-9);
    bars.innerHTML = s.candidates.map((c, r) => {
        const chosen = r === s.rank;
        const name = c.id === 1 || c.id === 2 ? '⏹ end' : label(pieces[c.id] ?? '?');
        return `<div class="ts-bar${chosen ? ' is-chosen' : ''}${c.kept ? '' : ' is-cut'}">
          <span class="ts-bar-name">${esc(name)}</span>
          <span class="ts-bar-track"><i class="ts-bar-p1" style="width:${(100 * c.p1 / max).toFixed(1)}%"></i><i class="ts-bar-p" style="width:${(100 * c.p / max).toFixed(1)}%"></i></span>
          <span class="ts-bar-val">${(100 * c.p).toFixed(1)}%</span></div>`;
    }).join('');
    const word = s.eos ? 'the end-of-story token' : `“${label(s.piece)}”`;
    $('stepInfo').innerHTML = `Step ${selected + 1}: sampled ${esc(word)}, ` + (s.keep === 1 ? 'the only candidate left inside top-p. ' : `rank ${s.rank + 1} of the ${s.keep} candidates inside top-p. `)
        + `Probability ${(100 * s.p).toFixed(1)}% after temperature, surprisal ${s.surprisal.toFixed(2)} bits, entropy ${s.entropy.toFixed(2)} bits.`;
    drawAttention();
}

// ---------------- attention heat map ----------------
function contextPieces(upto) {
    const all = promptTokens.concat(steps.slice(0, upto).filter((x) => !x.eos).map((x) => x.token));
    return all.map((t, i) => (i === 0 ? 'BOS' : label(pieces[t] ?? '')));
}

function drawAttention() {
    const canvas = $('attn');
    const { ctx, W, H } = LabPlot.fit(canvas);
    const css = LabPlot.css;
    ctx.clearRect(0, 0, W, H);
    ctx.font = '11px ' + css('--sans', 'sans-serif');
    const s = steps[selected];
    if (!s || s.eos || !s.attention) {
        ctx.fillStyle = css('--muted', '#888');
        ctx.fillText(s?.eos ? 'The end token attends to nothing: no step was computed.' : 'Generate a story to see attention.', 12, 24);
        return;
    }
    const len = s.position + 1;
    const from = Math.max(0, len - ATT_WINDOW);
    const cols = len - from;
    const names = contextPieces(selected + 1).slice(from, len);
    const left = 58;
    const top = 8;
    const bottom = 64;
    const cw = (W - left - 8) / cols;
    const rh = (H - top - bottom) / (HEADS + 1.4);
    const accent = css('--accent', '#1167b1');
    const rows = [];
    for (let h = 0; h < HEADS; h++) rows.push(s.attention.subarray((layer * HEADS + h) * len, (layer * HEADS + h + 1) * len));
    const mean = new Float32Array(len);
    rows.forEach((r) => r.forEach((v, i) => { mean[i] += v / HEADS; }));
    const drawRow = (row, y, name) => {
        ctx.fillStyle = css('--muted', '#888');
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        ctx.fillText(name, left - 8, y + rh / 2);
        for (let c = 0; c < cols; c++) {
            const v = row[from + c];
            ctx.globalAlpha = Math.min(1, Math.sqrt(v) * 1.15);
            ctx.fillStyle = accent;
            ctx.fillRect(left + c * cw + 0.5, y + 0.5, Math.max(1, cw - 1), rh - 1);
            ctx.globalAlpha = 0.08;
            ctx.strokeStyle = css('--ink', '#333');
            ctx.strokeRect(left + c * cw + 0.5, y + 0.5, Math.max(1, cw - 1), rh - 1);
            ctx.globalAlpha = 1;
        }
    };
    rows.forEach((r, h) => drawRow(r, top + h * rh, `head ${h + 1}`));
    drawRow(mean, top + (HEADS + 0.4) * rh, 'mean');
    ctx.save();
    ctx.fillStyle = css('--ink', '#333');
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    const y0 = top + (HEADS + 1.4) * rh + 6;
    for (let c = 0; c < cols; c++) {
        ctx.save();
        ctx.translate(left + (c + 0.5) * cw, y0);
        ctx.rotate(-Math.PI / 2.6);
        ctx.fillText(names[c].slice(0, 9), 0, 0);
        ctx.restore();
    }
    ctx.restore();
    $('attnInfo').textContent = `Layer ${layer + 1}: how strongly each of the 8 heads of step ${selected + 1} reads each earlier position`
        + (from > 0 ? ` (last ${ATT_WINDOW} of ${len} shown).` : '.')
        + ' Heads 1–2, 3–4, 5–6 and 7–8 share keys and values (grouped-query attention).';
}

document.querySelectorAll('[data-layer]').forEach((b) => b.addEventListener('click', () => {
    layer = Number(b.dataset.layer);
    document.querySelectorAll('[data-layer]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    drawAttention();
}));

// ---------------- surprisal chart ----------------
function renderSurprisal() {
    const real = steps.map((s, i) => [i + 1, s.surprisal]).filter((_, i) => !steps[i].eos);
    const mean = real.length ? real.reduce((a, p) => a + p[1], 0) / real.length : 0;
    LabPlot.draw($('surprisal'), {
        x: { min: 0, max: Math.max(20, steps.length + 1), label: 'generated token' },
        y: { min: 0, max: Math.max(6, Math.ceil(Math.max(0, ...real.map((p) => p[1])))), label: 'surprisal (bits)' },
        series: [
            { data: real, kind: 'line', label: 'surprisal', width: 1 },
            { data: real, kind: 'dots', radius: 2.4 },
            ...(selected >= 0 && steps[selected] && !steps[selected].eos ? [{ data: [[selected + 1, steps[selected].surprisal]], kind: 'dots', radius: 5, color: '#e87834', label: 'selected' }] : []),
        ],
        hlines: real.length ? [{ y: mean, label: `mean ${mean.toFixed(2)} → perplexity ${(2 ** mean).toFixed(2)}` }] : [],
    });
}

// ---------------- actions ----------------
function startSession() {
    const prompt = $('prompt').value.trim();
    if (!prompt) { status('Write an opening first.', true); $('prompt').focus(); return false; }
    ensureWorker();
    steps = [];
    selected = -1;
    genMs = 0;
    genCount = 0;
    sessionPrompt = $('prompt').value;
    started = true;
    worker.postMessage({ type: 'start', prompt });
    return true;
}

function run(count) {
    const fresh = !started || $('prompt').value !== sessionPrompt || steps.at(-1)?.eos;
    if (fresh && !startSession()) return;
    if (!fresh && count > 1) { /* continue the current story */ }
    running = ++jobs;
    status(count === 1 ? 'Sampling one token…' : 'Generating…');
    worker.postMessage({ type: 'run', id: running, count, temperature: Number($('temp').value), topP: Number($('topp').value) });
    renderStory();
    sync();
}

$('form').addEventListener('submit', (e) => {
    e.preventDefault();
    if (running) return;
    started = false; // Generate always starts a new story
    run(Math.min(MAX_STEPS, Number($('length').value)));
});
$('next').addEventListener('click', () => { if (!running) run(1); });
$('more').addEventListener('click', () => { if (!running) run(Math.min(MAX_STEPS - steps.length, Number($('length').value))); });
$('stop').addEventListener('click', () => {
    worker?.postMessage({ type: 'stop' });
    status('Stopped.');
});
$('copy').addEventListener('click', async () => {
    const text = $('story').textContent.replace('⏹ end', '').trim();
    try { await navigator.clipboard.writeText(text); status('Story copied.'); } catch { status('Select the story text to copy it.'); }
});
$('temp').addEventListener('input', () => { $('tempV').textContent = Number($('temp').value).toFixed(1); });
$('topp').addEventListener('input', () => { $('toppV').textContent = Number($('topp').value).toFixed(2); });
document.querySelectorAll('[data-prompt]').forEach((b) => b.addEventListener('click', () => { $('prompt').value = b.dataset.prompt; }));
window.addEventListener('site-theme-change', () => { renderSurprisal(); drawAttention(); });
window.addEventListener('resize', () => { renderSurprisal(); drawAttention(); });

renderStory();
renderStep();
renderSurprisal();
sync();
