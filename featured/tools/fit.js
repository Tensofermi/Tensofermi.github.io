// Fit every page of a PDF onto one paper size: fit, fill or stretch, with orientation and margins.
import { $, MM, PAPERS, download, fmtBytes, intake, libs, mm, paperName, renderPage, safeName, samplePdf, sizeLabel } from './pdf-common.js?v=20261220a';

let file = null;
let bytes = null;
let pages = [];   // { w, h, rot, canvas } with w, h the displayed size in points
let current = 0;
let busy = false;

function say(text, kind = '') {
    $('msg').textContent = text;
    $('msg').className = `pdf-msg ${kind}`;
}

function opts() {
    return { paper: $('paper').value, orient: $('orient').value, mode: $('mode').value, margin: Number($('margin').value) };
}

// Placement of page i on its sheet, all in points: sheet size, drawn rectangle, scale factors.
function layout(i) {
    const p = pages[i];
    const o = opts();
    let [SW, SH] = PAPERS[o.paper].map((v) => v * MM);
    const landscape = o.orient === 'landscape' || (o.orient === 'auto' && p.w > p.h);
    if (landscape) [SW, SH] = [SH, SW];
    const m = o.margin * MM;
    const AW = SW - 2 * m;
    const AH = SH - 2 * m;
    let sx = AW / p.w;
    let sy = AH / p.h;
    if (o.mode === 'fit') sx = sy = Math.min(sx, sy);
    if (o.mode === 'fill') sx = sy = Math.max(sx, sy);
    const TW = p.w * sx;
    const TH = p.h * sy;
    return { SW, SH, m, X: (SW - TW) / 2, Y: (SH - TH) / 2, TW, TH, sx, sy, landscape };
}

// ---------------- drawing ----------------
function drawSheet(canvas, i, maxW, maxH, dpr = window.devicePixelRatio || 1) {
    const p = pages[i];
    const L = layout(i);
    const s = Math.min(maxW / L.SW, maxH / L.SH);
    const cw = L.SW * s;
    const ch = L.SH * s;
    canvas.style.width = `${cw}px`;
    canvas.style.height = `${ch}px`;
    canvas.width = Math.round(cw * dpr);
    canvas.height = Math.round(ch * dpr);
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, cw, ch);
    ctx.save();
    ctx.beginPath();
    if (opts().mode === 'fill') ctx.rect(L.m * s, L.m * s, cw - 2 * L.m * s, ch - 2 * L.m * s);
    else ctx.rect(0, 0, cw, ch);
    ctx.clip();
    // PDF y runs upwards; the canvas runs downwards. The drawn box is centred, so Y maps symmetrically.
    ctx.drawImage(p.canvas, L.X * s, (L.SH - L.Y - L.TH) * s, L.TW * s, L.TH * s);
    ctx.restore();
    if (L.m > 0) {
        ctx.strokeStyle = 'rgba(17, 103, 177, 0.5)';
        ctx.setLineDash([4, 4]);
        ctx.strokeRect(L.m * s, L.m * s, cw - 2 * L.m * s, ch - 2 * L.m * s);
        ctx.setLineDash([]);
    }
    return L;
}

function drawPreview() {
    if (!pages.length) return;
    const wrap = $('previewWrap');
    const L = drawSheet($('preview'), current, wrap.clientWidth - 40, wrap.clientHeight - 40);
    const p = pages[current];
    $('pageLabel').textContent = `Page ${current + 1} of ${pages.length}`;
    $('rSrc').textContent = `${sizeLabel(p.w, p.h)} · ${paperName(p.w, p.h)}`;
    $('rDst').textContent = `${sizeLabel(L.SW, L.SH)} · ${L.landscape ? 'landscape' : 'portrait'}`;
    $('rScale').textContent = L.sx === L.sy ? `${(100 * L.sx).toFixed(1)}%` : `${(100 * L.sx).toFixed(1)}% × ${(100 * L.sy).toFixed(1)}% (distorted)`;
}

function drawThumbs() {
    const box = $('thumbs');
    if (box.children.length !== pages.length) {
        box.innerHTML = '';
        pages.forEach((_, i) => {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'pdf-thumb';
            b.dataset.i = i;
            b.append(document.createElement('canvas'), Object.assign(document.createElement('span'), { textContent: String(i + 1) }));
            box.append(b);
        });
    }
    [...box.children].forEach((b, i) => {
        drawSheet(b.querySelector('canvas'), i, 80, 80, 1.5);
        b.classList.toggle('is-current', i === current);
    });
}

function stats() {
    if (!pages.length) return;
    const groups = new Map();
    pages.forEach((p) => {
        const key = `${sizeLabel(p.w, p.h)}|${paperName(p.w, p.h)}`;
        groups.set(key, (groups.get(key) ?? 0) + 1);
    });
    $('sizes').innerHTML = [...groups.entries()].sort((a, b) => b[1] - a[1])
        .map(([k, n]) => { const [s, name] = k.split('|'); return `<tr><td>${s}</td><td>${name}</td><td>${n}</td></tr>`; }).join('');
    const sc = pages.map((_, i) => { const L = layout(i); return [i + 1, 100 * Math.min(L.sx, L.sy), 100 * Math.max(L.sx, L.sy)]; });
    const hi = Math.max(...sc.map((q) => q[2]));
    LabPlot.draw($('scales'), {
        x: { min: 0.5, max: Math.max(pages.length + 0.5, 5), label: 'page' },
        y: { min: 0, max: Math.max(140, Math.ceil(hi * 1.3 / 20) * 20), label: 'scale (%)' },
        series: [
            { data: sc.map((q) => [q[0], q[1]]), kind: 'dots', radius: 4, label: opts().mode === 'stretch' ? 'smaller axis' : 'scale' },
            ...(opts().mode === 'stretch' ? [{ data: sc.map((q) => [q[0], q[2]]), kind: 'dots', radius: 3, label: 'larger axis' }] : []),
        ],
        hlines: [{ y: 100, label: 'actual size' }],
        vlines: [{ x: current + 1 }],
    });
}

function refresh() {
    drawPreview();
    drawThumbs();
    stats();
}

// ---------------- load and convert ----------------
async function load(f) {
    if (busy) return;
    busy = true;
    sync();
    try {
        say('Loading the PDF libraries…');
        const { pdfjs } = await libs();
        file = f;
        bytes = new Uint8Array(await f.arrayBuffer());
        const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise;
        pages = [];
        current = 0;
        $('thumbs').innerHTML = '';
        $('empty').hidden = true;
        $('work').hidden = false;
        $('rFile').textContent = `${f.name} · ${fmtBytes(f.size)}`;
        $('rPages').textContent = String(doc.numPages);
        for (let i = 0; i < doc.numPages; i++) {
            say(`Rendering page ${i + 1} of ${doc.numPages}…`);
            const page = await doc.getPage(i + 1);
            const vp = page.getViewport({ scale: 1 });
            pages.push({ w: vp.width, h: vp.height, rot: page.rotate % 360, canvas: await renderPage(doc, i, 700) });
            if (i === 0 || i % 8 === 7) refresh();
        }
        refresh();
        say(`Loaded ${pages.length} page${pages.length === 1 ? '' : 's'}. Choose the paper and layout, then save.`, 'ok');
    } catch (e) {
        say(`Could not read this PDF: ${e.message}`, 'err');
    } finally {
        busy = false;
        sync();
    }
}

async function save() {
    if (!bytes || busy) return;
    busy = true;
    sync();
    try {
        const { PDFLib } = await libs();
        const { PDFDocument, degrees, pushGraphicsState, popGraphicsState, moveTo, lineTo, closePath, clip, endPath } = PDFLib;
        const src = await PDFDocument.load(bytes, { ignoreEncryption: true });
        const out = await PDFDocument.create();
        const srcPages = src.getPages();
        for (let i = 0; i < srcPages.length; i++) {
            const sp = srcPages[i];
            const box = sp.getCropBox();
            const [emb] = await out.embedPages([sp], [{ left: box.x, bottom: box.y, right: box.x + box.width, top: box.y + box.height }]);
            const L = layout(i);
            const page = out.addPage([L.SW, L.SH]);
            const rot = pages[i].rot;
            // Width and height of the unrotated page after scaling.
            const [uw, uh] = rot % 180 ? [L.TH, L.TW] : [L.TW, L.TH];
            let x = L.X;
            let y = L.Y;
            if (rot === 90) y = L.Y + L.TH;
            if (rot === 180) { x = L.X + L.TW; y = L.Y + L.TH; }
            if (rot === 270) x = L.X + L.TW;
            const clipped = opts().mode === 'fill' && L.m > 0;
            if (clipped) {
                page.pushOperators(pushGraphicsState(), moveTo(L.m, L.m), lineTo(L.SW - L.m, L.m), lineTo(L.SW - L.m, L.SH - L.m),
                    lineTo(L.m, L.SH - L.m), closePath(), clip(), endPath());
            }
            page.drawPage(emb, { x, y, width: uw, height: uh, rotate: degrees(-rot) });
            if (clipped) page.pushOperators(popGraphicsState());
            if (i % 10 === 9) say(`Writing page ${i + 1} of ${srcPages.length}…`);
        }
        const result = await out.save();
        const name = safeName(`${$('paper').value}_${file.name}`);
        download(result, name);
        say(`Saved ${name} (${fmtBytes(result.byteLength)}). Pages are placed as vector content, so text stays sharp and selectable.`, 'ok');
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
['paper', 'orient', 'mode'].forEach((id) => $(id).addEventListener('change', refresh));
$('margin').addEventListener('input', () => { $('marginV').textContent = `${$('margin').value} mm`; refresh(); });
$('prev').addEventListener('click', () => { if (current > 0) { current--; refresh(); } });
$('next').addEventListener('click', () => { if (current < pages.length - 1) { current++; refresh(); } });
window.addEventListener('resize', () => { if (pages.length) drawPreview(); });
window.addEventListener('site-theme-change', stats);
document.addEventListener('keydown', (e) => {
    if (e.target.closest('input, select, textarea')) return;
    if (e.key === 'ArrowLeft') $('prev').click();
    if (e.key === 'ArrowRight') $('next').click();
});
sync();
