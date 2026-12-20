// Trim PDF margins: detect the inked area of every page, preview the crop, and write new crop boxes.
import { $, download, fmtBytes, intake, libs, mm, paperName, renderPage, safeName, samplePdf, sizeLabel } from './pdf-common.js?v=20261220a';

const DETECT_PX = 900;
let file = null;
let bytes = null;
let doc = null;          // pdf.js document
let pages = [];          // { w, h, rot, canvas, ink }  ink: detected box in fractions of the displayed page, or null
let manual = { x0: 0.1, y0: 0.1, x1: 0.9, y1: 0.9 };
let current = 0;
let busy = false;

function say(text, kind = '') {
    $('msg').textContent = text;
    $('msg').className = `pdf-msg ${kind}`;
}

// ---------------- detection ----------------
function detect(canvas, threshold, speck) {
    const { width: W, height: H } = canvas;
    const data = canvas.getContext('2d').getImageData(0, 0, W, H).data;
    const rows = new Uint32Array(H);
    const cols = new Uint32Array(W);
    for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
            const i = (y * W + x) * 4;
            if (data[i] < threshold || data[i + 1] < threshold || data[i + 2] < threshold) { rows[y]++; cols[x]++; }
        }
    }
    const first = (arr) => arr.findIndex((v) => v >= speck);
    const last = (arr) => { for (let i = arr.length - 1; i >= 0; i--) if (arr[i] >= speck) return i; return -1; };
    const y0 = first(rows);
    if (y0 < 0) return null;
    return { x0: first(cols) / W, y0: y0 / H, x1: (last(cols) + 1) / W, y1: (last(rows) + 1) / H };
}

function settings() {
    return { threshold: Number($('thr').value), speck: Number($('speck').value), pad: Number($('pad').value), mode: $('mode').value };
}

function redetect() {
    const { threshold, speck } = settings();
    for (const p of pages) p.ink = detect(p.canvas, threshold, speck);
}

// The crop for page i in fractions of the displayed page, including padding.
function cropOf(i) {
    const p = pages[i];
    const { pad, mode } = settings();
    let box;
    if (mode === 'manual') box = manual;
    else if (mode === 'uniform') {
        const all = pages.map((q) => q.ink).filter(Boolean);
        box = all.length ? { x0: Math.min(...all.map((b) => b.x0)), y0: Math.min(...all.map((b) => b.y0)), x1: Math.max(...all.map((b) => b.x1)), y1: Math.max(...all.map((b) => b.y1)) } : null;
    } else box = p.ink;
    if (!box) return { x0: 0, y0: 0, x1: 1, y1: 1, empty: true };
    if (mode === 'manual') return { ...box };
    const [dw, dh] = p.rot % 180 ? [p.h, p.w] : [p.w, p.h];
    const px = (pad * 72 / 25.4) / dw;
    const py = (pad * 72 / 25.4) / dh;
    return { x0: Math.max(0, box.x0 - px), y0: Math.max(0, box.y0 - py), x1: Math.min(1, box.x1 + px), y1: Math.min(1, box.y1 + py) };
}

// ---------------- drawing ----------------
function drawPreview() {
    const canvas = $('preview');
    const wrap = canvas.parentElement;
    const p = pages[current];
    const dpr = window.devicePixelRatio || 1;
    const W = wrap.clientWidth - 40;
    const H = wrap.clientHeight - 40;
    if (!p) { canvas.width = 0; return; }
    const s = Math.min(W / p.canvas.width, H / p.canvas.height);
    const cw = p.canvas.width * s;
    const ch = p.canvas.height * s;
    canvas.style.width = `${cw}px`;
    canvas.style.height = `${ch}px`;
    canvas.width = Math.round(cw * dpr);
    canvas.height = Math.round(ch * dpr);
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.drawImage(p.canvas, 0, 0, cw, ch);
    const c = cropOf(current);
    ctx.fillStyle = 'rgba(15, 26, 44, 0.55)';
    ctx.beginPath();
    ctx.rect(0, 0, cw, ch);
    ctx.rect(c.x0 * cw, c.y0 * ch, (c.x1 - c.x0) * cw, (c.y1 - c.y0) * ch);
    ctx.fill('evenodd');
    ctx.strokeStyle = '#e87834';
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 4]);
    ctx.strokeRect(c.x0 * cw, c.y0 * ch, (c.x1 - c.x0) * cw, (c.y1 - c.y0) * ch);
    ctx.setLineDash([]);
    if (p.ink && settings().mode !== 'auto') {
        ctx.strokeStyle = 'rgba(17, 103, 177, 0.8)';
        ctx.lineWidth = 1;
        ctx.strokeRect(p.ink.x0 * cw, p.ink.y0 * ch, (p.ink.x1 - p.ink.x0) * cw, (p.ink.y1 - p.ink.y0) * ch);
    }
    canvas.dataset.cw = cw;
    canvas.dataset.ch = ch;
    $('pageLabel').textContent = `Page ${current + 1} of ${pages.length}`;
}

function drawThumbs() {
    const box = $('thumbs');
    if (box.children.length !== pages.length) {
        box.innerHTML = '';
        pages.forEach((p, i) => {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'pdf-thumb';
            b.dataset.i = i;
            const c = document.createElement('canvas');
            b.append(c, Object.assign(document.createElement('span'), { textContent: String(i + 1) }));
            box.append(b);
        });
    }
    [...box.children].forEach((b, i) => {
        const p = pages[i];
        const c = b.querySelector('canvas');
        const s = 96 / Math.max(p.canvas.width, p.canvas.height);
        c.width = Math.round(p.canvas.width * s);
        c.height = Math.round(p.canvas.height * s);
        const ctx = c.getContext('2d');
        ctx.drawImage(p.canvas, 0, 0, c.width, c.height);
        const k = cropOf(i);
        ctx.fillStyle = 'rgba(15, 26, 44, 0.45)';
        ctx.beginPath();
        ctx.rect(0, 0, c.width, c.height);
        ctx.rect(k.x0 * c.width, k.y0 * c.height, (k.x1 - k.x0) * c.width, (k.y1 - k.y0) * c.height);
        ctx.fill('evenodd');
        b.classList.toggle('is-current', i === current);
        b.classList.toggle('is-blank', !p.ink);
    });
}

function summary() {
    if (!pages.length) return;
    let kept = 0;
    let total = 0;
    const L = [], R = [], T = [], Bt = [];
    pages.forEach((p, i) => {
        const c = cropOf(i);
        const [dw, dh] = p.rot % 180 ? [p.h, p.w] : [p.w, p.h];
        kept += (c.x1 - c.x0) * (c.y1 - c.y0) * dw * dh;
        total += dw * dh;
        L.push([i + 1, mm(c.x0 * dw)]); R.push([i + 1, mm((1 - c.x1) * dw)]);
        T.push([i + 1, mm(c.y0 * dh)]); Bt.push([i + 1, mm((1 - c.y1) * dh)]);
    });
    const c = cropOf(current);
    const p = pages[current];
    const [dw, dh] = p.rot % 180 ? [p.h, p.w] : [p.w, p.h];
    $('rPage').textContent = `${sizeLabel(dw, dh)} · ${paperName(dw, dh)}`;
    $('rCrop').textContent = c.empty ? 'blank page, left as is' : sizeLabel((c.x1 - c.x0) * dw, (c.y1 - c.y0) * dh);
    $('rKept').textContent = `${(100 * kept / total).toFixed(1)}% of the paper area`;
    $('rBlank').textContent = String(pages.filter((q) => !q.ink).length);
    const all = [...L, ...R, ...T, ...Bt].map((q) => q[1]);
    LabPlot.draw($('margins'), {
        x: { min: 0.5, max: Math.max(pages.length + 0.5, 5), label: 'page' },
        y: { min: 0, max: Math.max(10, Math.ceil(Math.max(...all) / 10) * 10), label: 'margin removed (mm)' },
        series: [
            { data: L, kind: pages.length > 1 ? 'line' : 'dots', label: 'left' },
            { data: R, kind: pages.length > 1 ? 'line' : 'dots', label: 'right' },
            { data: T, kind: pages.length > 1 ? 'line' : 'dots', label: 'top' },
            { data: Bt, kind: pages.length > 1 ? 'line' : 'dots', label: 'bottom' },
        ],
        vlines: [{ x: current + 1 }],
    });
}

function refresh() {
    drawPreview();
    drawThumbs();
    summary();
    $('manualHint').hidden = settings().mode !== 'manual';
}

// ---------------- load ----------------
async function load(f) {
    if (busy) return;
    busy = true;
    sync();
    try {
        say('Loading the PDF libraries…');
        const { pdfjs } = await libs();
        file = f;
        bytes = new Uint8Array(await f.arrayBuffer());
        doc = await pdfjs.getDocument({ data: bytes.slice() }).promise;
        pages = [];
        current = 0;
        $('thumbs').innerHTML = '';
        $('empty').hidden = true;
        $('work').hidden = false;
        $('rFile').textContent = `${f.name} · ${fmtBytes(f.size)}`;
        $('rPages').textContent = String(doc.numPages);
        for (let i = 0; i < doc.numPages; i++) {
            say(`Rendering and measuring page ${i + 1} of ${doc.numPages}…`);
            const page = await doc.getPage(i + 1);
            const [x0, y0, x1, y1] = page.view;
            const canvas = await renderPage(doc, i, DETECT_PX);
            pages.push({ w: x1 - x0, h: y1 - y0, rot: page.rotate % 360, canvas, ink: null });
            const { threshold, speck } = settings();
            pages[i].ink = detect(canvas, threshold, speck);
            if (i === 0 || i % 8 === 7) refresh();
        }
        refresh();
        say(`Measured ${pages.length} page${pages.length === 1 ? '' : 's'}. Adjust the settings, then save.`, 'ok');
    } catch (e) {
        say(`Could not read this PDF: ${e.message}`, 'err');
    } finally {
        busy = false;
        sync();
    }
}

// Map a box in displayed-page fractions back to unrotated page fractions (s from left, t from bottom).
function toPage(c, rot) {
    const pts = [[c.x0, c.y0], [c.x1, c.y1]].map(([u, v]) => {
        if (rot === 90) return [v, u];
        if (rot === 180) return [1 - u, v];
        if (rot === 270) return [1 - v, 1 - u];
        return [u, 1 - v];
    });
    return { s0: Math.min(pts[0][0], pts[1][0]), s1: Math.max(pts[0][0], pts[1][0]), t0: Math.min(pts[0][1], pts[1][1]), t1: Math.max(pts[0][1], pts[1][1]) };
}

async function save() {
    if (!bytes || busy) return;
    busy = true;
    sync();
    try {
        const { PDFLib } = await libs();
        const out = await PDFLib.PDFDocument.load(bytes, { ignoreEncryption: true });
        const hard = $('hard').checked;
        out.getPages().forEach((page, i) => {
            const c = cropOf(i);
            if (c.empty) return;
            const box = page.getCropBox();
            const k = toPage(c, pages[i].rot);
            const x = box.x + k.s0 * box.width;
            const y = box.y + k.t0 * box.height;
            const w = (k.s1 - k.s0) * box.width;
            const h = (k.t1 - k.t0) * box.height;
            page.setCropBox(x, y, w, h);
            if (hard) page.setMediaBox(x, y, w, h);
        });
        const result = await out.save();
        const name = safeName(`trimmed_${file.name}`);
        download(result, name);
        say(`Saved ${name} (${fmtBytes(result.byteLength)}). The content is untouched: only the visible page area changed.`, 'ok');
    } catch (e) {
        say(`Saving failed: ${e.message}`, 'err');
    } finally {
        busy = false;
        sync();
    }
}

function sync() {
    $('save').disabled = busy || !pages.length;
    $('sample').disabled = busy;
}

// ---------------- events ----------------
intake($('drop'), $('file'), load, (m) => say(m, 'err'));
$('sample').addEventListener('click', async () => {
    say('Building a sample PDF…');
    try { await load(await samplePdf()); } catch (e) { say(e.message, 'err'); }
});
$('save').addEventListener('click', save);
$('thumbs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-i]');
    if (!b) return;
    current = Number(b.dataset.i);
    refresh();
});
for (const id of ['thr', 'speck']) {
    $(id).addEventListener('input', () => {
        $(`${id}V`).textContent = $(id).value;
        if (pages.length) { redetect(); refresh(); }
    });
}
$('pad').addEventListener('input', () => { $('padV').textContent = `${$('pad').value} mm`; refresh(); });
$('mode').addEventListener('change', refresh);
$('prev').addEventListener('click', () => { if (current > 0) { current--; refresh(); } });
$('next').addEventListener('click', () => { if (current < pages.length - 1) { current++; refresh(); } });

// Manual mode: drag a rectangle on the preview.
let drag = null;
const pos = (e) => {
    const r = $('preview').getBoundingClientRect();
    return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))];
};
$('preview').addEventListener('pointerdown', (e) => {
    if (settings().mode !== 'manual' || !pages.length) return;
    drag = pos(e);
    $('preview').setPointerCapture(e.pointerId);
});
$('preview').addEventListener('pointermove', (e) => {
    if (!drag) return;
    const [u, v] = pos(e);
    if (Math.abs(u - drag[0]) < 0.01 || Math.abs(v - drag[1]) < 0.01) return;
    manual = { x0: Math.min(u, drag[0]), y0: Math.min(v, drag[1]), x1: Math.max(u, drag[0]), y1: Math.max(v, drag[1]) };
    drawPreview();
});
$('preview').addEventListener('pointerup', () => { if (drag) { drag = null; refresh(); } });
window.addEventListener('resize', () => { if (pages.length) drawPreview(); summary(); });
window.addEventListener('site-theme-change', summary);
document.addEventListener('keydown', (e) => {
    if (e.target.closest('input, select, textarea')) return;
    if (e.key === 'ArrowLeft') $('prev').click();
    if (e.key === 'ArrowRight') $('next').click();
});
sync();
