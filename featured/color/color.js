// Color Picker: OKLCH lightness–chroma plane with the sRGB gamut, three slider models,
// WCAG contrast, OKLCH harmonies and tint scale, and colour-vision simulation.
(() => {
    'use strict';
    const C = window.ColorMath;
    const $ = (id) => document.getElementById(id);
    const CMAX = 0.37;

    let rgb = C.hexToRgb('#1167B1');
    let lch = C.rgbToOklch(rgb);
    let model = 'oklch';
    let bg = [1, 1, 1];
    const plane = $('plane');
    const hueBar = $('hueBar');
    let planeCache = null;

    const SLIDERS = {
        oklch: [
            { id: 'L', label: 'Lightness', min: 0, max: 100, step: 0.1, unit: '%' },
            { id: 'C', label: 'Chroma', min: 0, max: CMAX, step: 0.001, unit: '' },
            { id: 'H', label: 'Hue', min: 0, max: 360, step: 0.1, unit: '°' },
        ],
        hsl: [
            { id: 'h', label: 'Hue', min: 0, max: 360, step: 1, unit: '°' },
            { id: 's', label: 'Saturation', min: 0, max: 100, step: 1, unit: '%' },
            { id: 'l', label: 'Lightness', min: 0, max: 100, step: 1, unit: '%' },
        ],
        rgb: [
            { id: 'r', label: 'Red', min: 0, max: 255, step: 1, unit: '' },
            { id: 'g', label: 'Green', min: 0, max: 255, step: 1, unit: '' },
            { id: 'b', label: 'Blue', min: 0, max: 255, step: 1, unit: '' },
        ],
    };

    function sliderValues() {
        if (model === 'oklch') return [lch[0] * 100, lch[1], lch[2]];
        if (model === 'hsl') { const [h, s, l] = C.rgbToHsl(rgb); return [h, s * 100, l * 100]; }
        return rgb.map((v) => v * 255);
    }

    function buildSliders() {
        const box = $('sliders');
        box.innerHTML = '';
        SLIDERS[model].forEach((s, i) => {
            const f = document.createElement('div');
            f.className = 'lab-field';
            f.innerHTML = `<label for="sl${i}"><span>${s.label}</span><span class="lab-val" id="sv${i}"></span></label>
                <input type="range" id="sl${i}" min="${s.min}" max="${s.max}" step="${s.step}" class="cp-range" data-i="${i}">`;
            box.appendChild(f);
        });
        box.querySelectorAll('input').forEach((inp) => inp.addEventListener('input', onSlider));
        document.querySelectorAll('[data-model]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.model === model)));
    }

    function onSlider() {
        const v = [0, 1, 2].map((i) => Number($(`sl${i}`).value));
        if (model === 'oklch') setLch([v[0] / 100, v[1], v[2]]);
        else if (model === 'hsl') setRgb(C.hslToRgb([v[0], v[1] / 100, v[2] / 100]));
        else setRgb(v.map((x) => x / 255));
    }

    function setRgb(c, keepHue = false) {
        rgb = c.map((x) => C.clamp(x));
        const next = C.rgbToOklch(rgb);
        if (next[1] < 0.002 || keepHue) next[2] = lch[2];
        lch = next;
        update();
    }

    function setLch(v) {
        lch = [C.clamp(v[0]), Math.max(0, v[1]), ((v[2] % 360) + 360) % 360];
        rgb = C.oklchToRgb(lch);
        update();
    }

    // ---------------- drawing ----------------
    function drawPlane() {
        const { ctx, W, H } = LabPlot.fit(plane);
        const pad = { l: 44, r: 14, t: 12, b: 34 };
        const w = Math.max(10, Math.floor(W - pad.l - pad.r));
        const h = Math.max(10, Math.floor(H - pad.t - pad.b));
        const hue = Math.round(lch[2] * 10) / 10;
        const key = `${w}x${h}@${hue}`;
        if (!planeCache || planeCache.key !== key) {
            const sx = Math.max(1, Math.floor(w / 220));
            const img = new ImageData(w, h);
            for (let y = 0; y < h; y += sx) {
                const L = 1 - y / (h - 1);
                const cmax = C.maxChroma(L, hue);
                for (let x = 0; x < w; x += sx) {
                    const c = (x / (w - 1)) * CMAX;
                    const inside = c <= cmax;
                    const col = C.oklchToRgb([L, inside ? c : cmax, hue]);
                    const k = inside ? 1 : 0.28;
                    for (let dy = 0; dy < sx && y + dy < h; dy += 1) {
                        for (let dx = 0; dx < sx && x + dx < w; dx += 1) {
                            const o = 4 * ((y + dy) * w + x + dx);
                            img.data[o] = col[0] * 255 * k + 13 * (1 - k);
                            img.data[o + 1] = col[1] * 255 * k + 23 * (1 - k);
                            img.data[o + 2] = col[2] * 255 * k + 38 * (1 - k);
                            img.data[o + 3] = 255;
                        }
                    }
                }
            }
            const off = document.createElement('canvas');
            off.width = w;
            off.height = h;
            off.getContext('2d').putImageData(img, 0, 0);
            planeCache = { key, off };
        }
        ctx.clearRect(0, 0, W, H);
        ctx.drawImage(planeCache.off, pad.l, pad.t, w, h);
        // gamut boundary
        ctx.strokeStyle = 'rgba(255,255,255,0.85)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        for (let y = 0; y <= h; y += 2) {
            const L = 1 - y / h;
            const x = pad.l + (C.maxChroma(L, hue) / CMAX) * w;
            if (y) ctx.lineTo(x, pad.t + y); else ctx.moveTo(x, pad.t + y);
        }
        ctx.stroke();
        // axes
        ctx.fillStyle = 'rgba(201,214,232,0.8)';
        ctx.font = '11px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        for (const L of [0, 0.25, 0.5, 0.75, 1]) ctx.fillText(`${L * 100}%`, pad.l - 6, pad.t + (1 - L) * h);
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        for (const c of [0, 0.1, 0.2, 0.3]) ctx.fillText(c.toFixed(1), pad.l + (c / CMAX) * w, pad.t + h + 6);
        ctx.fillText('chroma C →', pad.l + w - 40, pad.t + h + 20);
        ctx.save();
        ctx.translate(12, pad.t + h / 2);
        ctx.rotate(-Math.PI / 2);
        ctx.fillText('lightness L', 0, -4);
        ctx.restore();
        // marker
        const mx = pad.l + (Math.min(lch[1], CMAX) / CMAX) * w;
        const my = pad.t + (1 - lch[0]) * h;
        ctx.lineWidth = 2;
        ctx.strokeStyle = '#fff';
        ctx.beginPath(); ctx.arc(mx, my, 8, 0, 2 * Math.PI); ctx.stroke();
        ctx.strokeStyle = 'rgba(0,0,0,0.55)';
        ctx.beginPath(); ctx.arc(mx, my, 10, 0, 2 * Math.PI); ctx.stroke();
        plane.dataset.pad = JSON.stringify({ ...pad, w, h });
    }

    function drawHue() {
        const { ctx, W, H } = LabPlot.fit(hueBar);
        const L = lch[0];
        const c = Math.min(lch[1], 0.12) || 0.12;
        for (let x = 0; x < W; x += 1) {
            const hh = (x / W) * 360;
            ctx.fillStyle = C.rgbToHex(C.oklchToRgb([Math.min(Math.max(L, 0.45), 0.85), c, hh]));
            ctx.fillRect(x, 0, 1.5, H);
        }
        const mx = (lch[2] / 360) * W;
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 2;
        ctx.strokeRect(mx - 4, 1, 8, H - 2);
    }

    function swatch(c, title) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'cp-swatch';
        b.style.background = C.rgbToHex(c);
        b.title = `${title ? `${title}: ` : ''}${C.rgbToHex(c)}`;
        b.setAttribute('aria-label', b.title);
        b.addEventListener('click', () => setRgb(c));
        return b;
    }

    function renderHarmonies() {
        const box = $('harmonies');
        box.innerHTML = '';
        const [L, Ch, H] = lch;
        const rows = [
            ['Complementary', [0, 180]],
            ['Analogous', [-30, 0, 30]],
            ['Triadic', [0, 120, 240]],
            ['Split complementary', [0, 150, 210]],
            ['Tetradic', [0, 90, 180, 270]],
        ];
        for (const [name, offs] of rows) {
            const row = document.createElement('div');
            row.className = 'cp-row';
            row.innerHTML = `<span>${name}</span>`;
            const sw = document.createElement('div');
            sw.className = 'cp-swatches';
            offs.forEach((o) => sw.appendChild(swatch(C.oklchToRgb([L, Ch, H + o]), `${name} ${o}°`)));
            row.appendChild(sw);
            box.appendChild(row);
        }
        const scale = $('scale');
        scale.innerHTML = '';
        const steps = [0.97, 0.92, 0.85, 0.76, 0.66, 0.56, 0.46, 0.37, 0.28, 0.2];
        const rel = lch[1] / Math.max(1e-6, C.maxChroma(lch[0], H));
        steps.forEach((l, i) => {
            const c = Math.min(Ch, rel * C.maxChroma(l, H));
            const col = C.oklchToRgb([l, c, H]);
            const s = swatch(col, `Step ${(i + 1) * 100 - (i === 0 ? 50 : 0)}`);
            s.classList.add('cp-step');
            s.style.color = C.rgbToHex(C.bestText(col));
            s.textContent = i === 0 ? '50' : `${i * 100}`;
            scale.appendChild(s);
        });
    }

    function renderContrast() {
        const fg = rgb;
        const ratio = C.contrast(fg, bg);
        const box = $('sample');
        box.style.background = C.rgbToHex(bg);
        box.style.color = C.rgbToHex(fg);
        $('ratio').textContent = `${ratio.toFixed(2)} : 1`;
        const set = (id, ok) => {
            const el = $(id);
            el.textContent = ok ? 'Pass' : 'Fail';
            el.classList.toggle('is-on', ok);
            el.classList.toggle('is-fail', !ok);
        };
        set('gNormalAA', ratio >= 4.5);
        set('gNormalAAA', ratio >= 7);
        set('gLargeAA', ratio >= 3);
        set('gLargeAAA', ratio >= 4.5);
        set('gUI', ratio >= 3);
        const tw = C.contrast(fg, [1, 1, 1]);
        const tb = C.contrast(fg, [0, 0, 0]);
        $('onWhite').textContent = `${tw.toFixed(2)} : 1`;
        $('onBlack').textContent = `${tb.toFixed(2)} : 1`;
        $('bestText').textContent = tw >= tb ? 'white' : 'black';
    }

    function renderVision() {
        const box = $('vision');
        box.innerHTML = '';
        const comp = C.oklchToRgb([lch[0], lch[1], lch[2] + 180]);
        const kinds = [
            ['Typical vision', 'none', ''],
            ['Protanopia', 'protanopia', 'no L cones · ~1% of men'],
            ['Deuteranopia', 'deuteranopia', 'no M cones · ~1% of men'],
            ['Tritanopia', 'tritanopia', 'no S cones · rare'],
            ['Achromatopsia', 'achromatopsia', 'no colour · very rare'],
        ];
        for (const [name, k, note] of kinds) {
            const a = C.simulate(rgb, k);
            const b = C.simulate(comp, k);
            const row = document.createElement('div');
            row.className = 'cp-vrow';
            const d = C.deltaE(a, b);
            row.innerHTML = `<div class="cp-pair"><i style="background:${C.rgbToHex(a)}"></i><i style="background:${C.rgbToHex(b)}"></i></div>
                <div><strong>${name}</strong><span>${note}</span></div>
                <span class="lab-badge${d < 0.08 ? ' is-fail' : ''}" title="OKLab distance between the two swatches">ΔE ${(d * 100).toFixed(0)}</span>`;
            box.appendChild(row);
        }
    }

    function update() {
        const hex = C.rgbToHex(rgb);
        $('swatch').style.background = hex;
        $('swatch').style.color = C.rgbToHex(C.bestText(rgb));
        $('swHex').textContent = hex;
        const nn = C.nearestName(rgb);
        $('swName').textContent = nn.dE < 0.005 ? nn.name : `≈ ${nn.name}`;
        if (document.activeElement !== $('hex')) $('hex').value = hex;
        $('oHex').textContent = hex;
        $('oRgb').textContent = C.fmt.rgb(rgb);
        $('oHsl').textContent = C.fmt.hsl(rgb);
        $('oOklch').textContent = C.fmt.oklch(rgb);
        $('oLum').textContent = C.luminance(rgb).toFixed(4);
        $('oName').textContent = `${nn.name} (ΔE ${(nn.dE * 100).toFixed(1)})`;
        const inG = C.inGamut(lch, 2e-3);
        $('gamut').hidden = inG;
        const vals = sliderValues();
        SLIDERS[model].forEach((s, i) => {
            const el = $(`sl${i}`);
            if (document.activeElement !== el) el.value = vals[i];
            const v = s.step < 0.01 ? vals[i].toFixed(3) : s.step < 1 ? vals[i].toFixed(1) : Math.round(vals[i]);
            $(`sv${i}`).textContent = `${v}${s.unit}`;
        });
        document.documentElement.style.setProperty('--picked', hex);
        drawPlane();
        drawHue();
        renderHarmonies();
        renderContrast();
        renderVision();
        try { localStorage.setItem('featured-color-last', hex); } catch { /* storage unavailable */ }
    }

    // ---------------- input ----------------
    function planePick(e) {
        const r = plane.getBoundingClientRect();
        const p = JSON.parse(plane.dataset.pad || '{}');
        const x = C.clamp((e.clientX - r.left - p.l) / p.w);
        const y = C.clamp((e.clientY - r.top - p.t) / p.h);
        const L = 1 - y;
        const c = Math.min(x * CMAX, C.maxChroma(L, lch[2]));
        setLch([L, c, lch[2]]);
    }
    let dragging = false;
    plane.addEventListener('pointerdown', (e) => { dragging = true; plane.setPointerCapture(e.pointerId); planePick(e); });
    plane.addEventListener('pointermove', (e) => { if (dragging) planePick(e); });
    plane.addEventListener('pointerup', () => { dragging = false; });
    function huePick(e) {
        const r = hueBar.getBoundingClientRect();
        const H = C.clamp((e.clientX - r.left) / r.width) * 359.9;
        setLch([lch[0], Math.min(lch[1], C.maxChroma(lch[0], H)), H]);
    }
    let hdrag = false;
    hueBar.addEventListener('pointerdown', (e) => { hdrag = true; hueBar.setPointerCapture(e.pointerId); huePick(e); });
    hueBar.addEventListener('pointermove', (e) => { if (hdrag) huePick(e); });
    hueBar.addEventListener('pointerup', () => { hdrag = false; });

    $('hex').addEventListener('input', (e) => { const c = C.hexToRgb(e.target.value); if (c) setRgb(c); });
    $('hex').addEventListener('blur', update);
    document.querySelectorAll('[data-model]').forEach((b) => b.addEventListener('click', () => { model = b.dataset.model; buildSliders(); update(); }));
    $('random').addEventListener('click', () => {
        const H = Math.random() * 360;
        const L = 0.45 + Math.random() * 0.4;
        setLch([L, C.maxChroma(L, H) * (0.55 + Math.random() * 0.45), H]);
    });
    if ('EyeDropper' in window) {
        $('eyedrop').hidden = false;
        $('eyedrop').addEventListener('click', async () => {
            try { const r = await new window.EyeDropper().open(); setRgb(C.hexToRgb(r.sRGBHex)); } catch { /* cancelled */ }
        });
    }
    document.querySelectorAll('.cp-copy').forEach((dd) => {
        dd.title = 'Click to copy';
        dd.addEventListener('click', async () => {
            try {
                await navigator.clipboard.writeText(dd.textContent);
                $('copied').textContent = `Copied ${dd.textContent}`;
            } catch {
                $('copied').textContent = 'Clipboard unavailable';
            }
            setTimeout(() => { $('copied').textContent = ''; }, 1600);
        });
    });
    document.querySelectorAll('[data-bg]').forEach((b) => b.addEventListener('click', () => {
        document.querySelectorAll('[data-bg]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
        if (b.dataset.bg === 'custom') { $('bgHex').hidden = false; $('bgHex').focus(); return; }
        $('bgHex').hidden = true;
        bg = C.hexToRgb(b.dataset.bg);
        renderContrast();
    }));
    $('bgHex').addEventListener('input', (e) => { const c = C.hexToRgb(e.target.value); if (c) { bg = c; renderContrast(); } });
    new ResizeObserver(() => { drawPlane(); drawHue(); }).observe(plane);

    try {
        const last = C.hexToRgb(localStorage.getItem('featured-color-last') || '');
        if (last) { rgb = last; lch = C.rgbToOklch(rgb); }
    } catch { /* storage unavailable */ }
    buildSliders();
    update();
})();
