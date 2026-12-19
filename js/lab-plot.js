// Minimal, dependency-free 2D charts for the /featured lab pages.
// LabPlot.draw(canvas, spec) renders at device resolution and reads colours from the page's CSS variables,
// so charts follow the light/dark theme. Call it again on data or theme change.
(function () {
    'use strict';

    const SUP = { '-': '⁻', '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹' };
    const sup = (n) => String(n).split('').map((c) => SUP[c] || c).join('');

    function css(name, fallback) {
        const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
        return v || fallback;
    }

    function palette() {
        return [css('--c1', '#1167b1'), css('--c2', '#d9731f'), css('--c3', '#2f9461'), css('--c4', '#c8406e'), css('--c5', '#7b55c9')];
    }

    function niceStep(span, target) {
        const raw = span / Math.max(1, target);
        const p = Math.pow(10, Math.floor(Math.log10(raw)));
        const f = raw / p;
        return (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) * p;
    }

    function linTicks(min, max, target) {
        if (!(max > min)) return [min];
        const s = niceStep(max - min, target);
        const out = [];
        for (let v = Math.ceil(min / s - 1e-9) * s; v <= max + s * 1e-9; v += s) out.push(+v.toPrecision(12));
        return out;
    }

    function logTicks(min, max) {
        const a = Math.floor(Math.log10(min));
        const b = Math.ceil(Math.log10(max));
        const mult = b - a <= 1 ? [1, 2, 3, 5] : b - a <= 3 ? [1, 2, 5] : [1];
        const stride = Math.max(1, Math.ceil((b - a) / 6));
        const out = [];
        for (let e = a; e <= b; e += stride) {
            for (const m of mult) {
                const v = m * Math.pow(10, e);
                if (v >= min * 0.999 && v <= max * 1.001) out.push(v);
            }
        }
        return out;
    }

    function fmt(v, log) {
        if (v === 0) return '0';
        const a = Math.abs(v);
        if (log) {
            const e = Math.round(Math.log10(a));
            if (Math.abs(a - Math.pow(10, e)) / a < 1e-9 && (e > 3 || e < -2)) return (v < 0 ? '−' : '') + '10' + sup(e);
        }
        if (a >= 1e5 || a < 1e-3) {
            const e = Math.floor(Math.log10(a));
            const m = v / Math.pow(10, e);
            return (+m.toFixed(1)) + '×10' + sup(e);
        }
        return String(+v.toPrecision(4)).replace('-', '−');
    }

    function extent(series, key, log) {
        let lo = Infinity;
        let hi = -Infinity;
        for (const s of series) {
            for (const p of s.data || []) {
                const v = p[key];
                if (!Number.isFinite(v) || (log && v <= 0)) continue;
                if (v < lo) lo = v;
                if (v > hi) hi = v;
            }
        }
        return [lo, hi];
    }

    function axis(spec, series, key) {
        const log = !!spec.log;
        let [lo, hi] = extent(series, key, log);
        if (spec.min !== undefined) lo = spec.min;
        if (spec.max !== undefined) hi = spec.max;
        if (!Number.isFinite(lo) || !Number.isFinite(hi)) { lo = log ? 1 : 0; hi = log ? 10 : 1; }
        if (hi <= lo) { if (log) { lo /= 2; hi *= 2; } else { const d = Math.abs(lo) * 0.1 || 1; lo -= d; hi += d; } }
        if (!spec.tight && !log && spec.min === undefined && spec.max === undefined) {
            const pad = (hi - lo) * 0.06; lo -= pad; hi += pad;
        }
        if (log && spec.min === undefined) lo = Math.pow(10, Math.floor(Math.log10(lo) * 4) / 4);
        if (log && spec.max === undefined) hi = Math.pow(10, Math.ceil(Math.log10(hi) * 4) / 4);
        const t = log ? (v) => Math.log10(v) : (v) => v;
        return { lo, hi, log, t, ticks: log ? logTicks(lo, hi) : linTicks(lo, hi, spec.ticks || 5), label: spec.label || '' };
    }

    function draw(canvas, spec) {
        const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
        const W = canvas.clientWidth;
        const H = canvas.clientHeight;
        if (!W || !H) return;
        if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
            canvas.width = Math.round(W * dpr);
            canvas.height = Math.round(H * dpr);
        }
        const ctx = canvas.getContext('2d');
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, W, H);

        const ink = css('--ink', '#172033');
        const muted = css('--muted', '#556070');
        const grid = css('--line', 'rgba(15,23,42,.1)');
        const pal = palette();
        const series = (spec.series || []).map((s, i) => ({ ...s, color: s.color || pal[i % pal.length] }));
        const font = '11px ' + css('--sans', 'system-ui, sans-serif');
        const X = axis(spec.x || {}, series, 0);
        const Y = axis(spec.y || {}, series, 1);

        const m = { l: 50, r: 12, t: 10, b: 36 };
        ctx.font = font;
        const yw = Math.max(...Y.ticks.map((v) => ctx.measureText(fmt(v, Y.log)).width), 10);
        m.l = Math.max(42, yw + 24);
        const pw = W - m.l - m.r;
        const ph = H - m.t - m.b;
        const sx = (v) => m.l + (X.t(v) - X.t(X.lo)) / (X.t(X.hi) - X.t(X.lo)) * pw;
        const sy = (v) => m.t + ph - (Y.t(v) - Y.t(Y.lo)) / (Y.t(Y.hi) - Y.t(Y.lo)) * ph;

        // grid + ticks
        ctx.lineWidth = 1;
        ctx.strokeStyle = grid;
        ctx.fillStyle = muted;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        for (const v of X.ticks) {
            const x = Math.round(sx(v)) + 0.5;
            ctx.beginPath(); ctx.moveTo(x, m.t); ctx.lineTo(x, m.t + ph); ctx.stroke();
            ctx.fillText(fmt(v, X.log), x, m.t + ph + 6);
        }
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        for (const v of Y.ticks) {
            const y = Math.round(sy(v)) + 0.5;
            ctx.beginPath(); ctx.moveTo(m.l, y); ctx.lineTo(m.l + pw, y); ctx.stroke();
            ctx.fillText(fmt(v, Y.log), m.l - 7, y);
        }
        ctx.strokeStyle = muted;
        ctx.globalAlpha = 0.55;
        ctx.strokeRect(m.l + 0.5, m.t + 0.5, pw, ph);
        ctx.globalAlpha = 1;

        // axis labels
        ctx.fillStyle = muted;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        ctx.fillText(X.label, m.l + pw / 2, H - 2);
        ctx.save();
        ctx.translate(11, m.t + ph / 2);
        ctx.rotate(-Math.PI / 2);
        ctx.textBaseline = 'middle';
        ctx.fillText(Y.label, 0, 0);
        ctx.restore();

        ctx.save();
        ctx.beginPath();
        ctx.rect(m.l, m.t, pw, ph);
        ctx.clip();

        // reference lines
        const refs = [...(spec.vlines || []).map((r) => ({ ...r, v: true })), ...(spec.hlines || []).map((r) => ({ ...r, v: false }))];
        for (const r of refs) {
            const val = r.v ? r.x : r.y;
            if ((r.v ? X : Y).log && val <= 0) continue;
            ctx.strokeStyle = r.color || muted;
            ctx.setLineDash([4, 4]);
            ctx.lineWidth = 1.2;
            ctx.beginPath();
            if (r.v) { const x = sx(val); ctx.moveTo(x, m.t); ctx.lineTo(x, m.t + ph); } else { const y = sy(val); ctx.moveTo(m.l, y); ctx.lineTo(m.l + pw, y); }
            ctx.stroke();
            ctx.setLineDash([]);
            if (r.label) {
                ctx.fillStyle = r.color || muted;
                ctx.font = font;
                if (r.v) { ctx.textAlign = 'left'; ctx.textBaseline = 'top'; ctx.fillText(r.label, sx(val) + 4, m.t + 4); } else { ctx.textAlign = 'right'; ctx.textBaseline = 'bottom'; ctx.fillText(r.label, m.l + pw - 4, sy(val) - 3); }
            }
        }

        // series
        for (const s of series) {
            const pts = (s.data || []).filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]) && !(X.log && p[0] <= 0) && !(Y.log && p[1] <= 0));
            ctx.strokeStyle = s.color;
            ctx.fillStyle = s.color;
            ctx.lineWidth = s.width || 1.8;
            ctx.setLineDash(s.dash || []);
            if (s.kind === 'dots') {
                const r = s.radius || 2.2;
                for (const p of pts) { ctx.beginPath(); ctx.arc(sx(p[0]), sy(p[1]), r, 0, 2 * Math.PI); ctx.fill(); }
                if (s.errors) {
                    ctx.lineWidth = 1;
                    for (const p of pts) {
                        if (!(p[2] > 0)) continue;
                        const lo = Y.log ? Math.max(p[1] - p[2], p[1] * 1e-3) : p[1] - p[2];
                        ctx.beginPath(); ctx.moveTo(sx(p[0]), sy(lo)); ctx.lineTo(sx(p[0]), sy(p[1] + p[2])); ctx.stroke();
                    }
                }
            } else {
                ctx.beginPath();
                let first = true;
                let prevY = 0;
                for (const p of pts) {
                    const x = sx(p[0]);
                    const y = sy(p[1]);
                    if (first) { ctx.moveTo(x, y); first = false; } else if (s.kind === 'step') { ctx.lineTo(x, prevY); ctx.lineTo(x, y); } else { ctx.lineTo(x, y); }
                    prevY = y;
                }
                if (s.kind === 'step' && s.extendTo !== undefined && !first) ctx.lineTo(sx(s.extendTo), prevY);
                ctx.globalAlpha = s.alpha || 1;
                ctx.stroke();
                ctx.globalAlpha = 1;
            }
            ctx.setLineDash([]);
        }
        ctx.restore();

        // legend
        const named = series.filter((s) => s.label);
        if (named.length) {
            ctx.font = font;
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
            const rowH = 16;
            const w = Math.max(...named.map((s) => ctx.measureText(s.label).width)) + 30;
            const corner = spec.legend || 'tr';
            const lx = corner.includes('l') ? m.l + 8 : m.l + pw - w - 6;
            let ly = corner.includes('b') ? m.t + ph - named.length * rowH - 6 : m.t + 6;
            ctx.fillStyle = css('--surface', '#fff');
            ctx.globalAlpha = 0.86;
            ctx.fillRect(lx - 4, ly - 2, w + 4, named.length * rowH + 4);
            ctx.globalAlpha = 1;
            for (const s of named) {
                const cy = ly + rowH / 2;
                ctx.strokeStyle = s.color;
                ctx.fillStyle = s.color;
                ctx.lineWidth = 2;
                ctx.setLineDash(s.dash || []);
                if (s.kind === 'dots') { ctx.beginPath(); ctx.arc(lx + 9, cy, 3, 0, 2 * Math.PI); ctx.fill(); } else { ctx.beginPath(); ctx.moveTo(lx, cy); ctx.lineTo(lx + 18, cy); ctx.stroke(); }
                ctx.setLineDash([]);
                ctx.fillStyle = ink;
                ctx.fillText(s.label, lx + 24, cy);
                ly += rowH;
            }
        }
    }

    // Fit the backing store of a stage canvas to its CSS box; returns {ctx, W, H}.
    function fit(canvas) {
        const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
        const W = canvas.clientWidth;
        const H = canvas.clientHeight;
        if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
            canvas.width = Math.round(W * dpr);
            canvas.height = Math.round(H * dpr);
        }
        const ctx = canvas.getContext('2d');
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        return { ctx, W, H };
    }

    window.LabPlot = { draw, fit, fmt, css, palette, linTicks, logTicks };
})();
