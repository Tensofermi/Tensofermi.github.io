// Self-avoiding Lévy flights on Z: Rosenbluth sampling with population-controlled PERM.
// Jump lengths: P(R >= r) = r^-σ, truncated at r_max; direction ±1 with probability 1/2.
// Weights estimate Z_n = Prob(an n-step flight never revisits a site); R_n = |x_n|.
(() => {
    'use strict';

    const $ = (id) => document.getElementById(id);
    const QCAP = 8192;

    // ---------------- parameters ----------------
    const P = { sigma: 1.5, nmax: 200, rmax: 100000, pop: 32, clow: 0.3, chigh: 3 };
    let qTab = new Float64Array(QCAP + 1);
    let uMin = 0;

    function prepare() {
        uMin = Math.pow(P.rmax + 1, -P.sigma);
        const norm = 1 - uMin;
        for (let r = 1; r <= QCAP; r += 1) qTab[r] = r <= P.rmax ? (Math.pow(r, -P.sigma) - Math.pow(r + 1, -P.sigma)) / norm : 0;
    }

    function q(r) {
        if (r > P.rmax) return 0;
        if (r <= QCAP) return qTab[r];
        return (Math.pow(r, -P.sigma) - Math.pow(r + 1, -P.sigma)) / (1 - uMin);
    }

    function jump() {
        const u = uMin + (1 - uMin) * (1 - Math.random());
        let r = Math.floor(Math.pow(u, -1 / P.sigma));
        if (r < 1) r = 1;
        if (r > P.rmax) r = P.rmax;
        return Math.random() < 0.5 ? r : -r;
    }

    // ---------------- statistics ----------------
    let T = 0;
    let Zs;
    let Z2s;
    let LRs;
    let popSum;
    let stepsDone = 0;

    function resetStats() {
        prepare();
        T = 0;
        Zs = new Float64Array(P.nmax + 1);
        Z2s = new Float64Array(P.nmax + 1);
        LRs = new Float64Array(P.nmax + 1);
        popSum = new Float64Array(P.nmax + 1);
        history = [];
        stepsDone = 0;
        tour = null;
        startTour();
    }

    // ---------------- one tour (breadth-first PERM) ----------------
    let tour = null;
    let history = [];
    let lastTour = null;

    function startTour() {
        const nodes = { x: [0], n: [0], parent: [-1], tag: [0] };
        tour = {
            n: 0,
            chains: [{ x: 0, vis: new Set([0]), w: 1, node: 0 }],
            nodes,
            W: new Float64Array(P.nmax + 1),
            LR: new Float64Array(P.nmax + 1),
            popn: new Float64Array(P.nmax + 1),
            clones: 0,
            prunes: 0,
        };
        tour.W[0] = 1;
        tour.popn[0] = 1;
    }

    function addNode(x, n, parent, tag) {
        const nd = tour.nodes;
        nd.x.push(x); nd.n.push(n); nd.parent.push(parent); nd.tag.push(tag);
        return nd.x.length - 1;
    }

    function atmosphere(ch) {
        let blocked = 0;
        for (const y of ch.vis) {
            const d = y > ch.x ? y - ch.x : ch.x - y;
            if (d) blocked += q(d);
        }
        return 1 - 0.5 * blocked;
    }

    function stepTour() {
        const t = tour;
        t.n += 1;
        const n = t.n;
        const grown = [];
        for (const ch of t.chains) {
            const a = atmosphere(ch);
            if (!(a > 1e-12)) { t.nodes.tag[ch.node] = 3; continue; }
            let y = 0;
            let ok = false;
            for (let k = 0; k < 200000; k += 1) {
                y = ch.x + jump();
                if (!ch.vis.has(y)) { ok = true; break; }
            }
            if (!ok) { t.nodes.tag[ch.node] = 3; continue; }
            ch.vis.add(y);
            ch.x = y;
            ch.w *= a;
            ch.node = addNode(y, n, ch.node, 0);
            grown.push(ch);
        }
        stepsDone += grown.length;

        // population control against the running estimate of Z_n from completed tours
        let next = grown;
        let clonesNow = 0;
        if (T > 0 && Zs[n] > 0) {
            const zHat = Zs[n] / T;
            const hi = (P.chigh * zHat) / P.pop;
            const lo = (P.clow * zHat) / P.pop;
            const cap = 8 * P.pop;
            next = [];
            for (const ch of grown) {
                if (ch.w > hi && grown.length + clonesNow < cap) {
                    ch.w /= 2;
                    t.nodes.tag[ch.node] = 1;
                    t.clones += 1;
                    clonesNow += 1;
                    next.push(ch, { x: ch.x, vis: new Set(ch.vis), w: ch.w, node: ch.node });
                } else if (ch.w < lo) {
                    if (Math.random() < 0.5) { t.nodes.tag[ch.node] = 2; t.prunes += 1; } else { ch.w *= 2; next.push(ch); }
                } else {
                    next.push(ch);
                }
            }
        }
        t.chains = next;
        let W = 0;
        let LR = 0;
        for (const ch of next) { W += ch.w; LR += ch.w * Math.log(Math.abs(ch.x)); }
        t.W[n] = W;
        t.LR[n] = LR;
        t.popn[n] = next.length;
        if (!next.length || n >= P.nmax) { finishTour(); return true; }
        return false;
    }

    function finishTour() {
        T += 1;
        for (let n = 0; n <= P.nmax; n += 1) {
            Zs[n] += tour.W[n];
            Z2s[n] += tour.W[n] * tour.W[n];
            LRs[n] += tour.LR[n];
            popSum[n] += tour.popn[n];
        }
        // keep one surviving path of each recent tour as faint history
        if (tour.chains.length) {
            const nd = tour.nodes;
            const path = [];
            for (let i = tour.chains[0].node; i >= 0; i = nd.parent[i]) path.push(nd.x[i]);
            history.push(path.reverse());
            if (history.length > 24) history.shift();
        }
        lastTour = tour;
        startTour();
    }

    // ---------------- estimators ----------------
    function est() {
        const N = P.nmax;
        const Z = new Float64Array(N + 1).fill(NaN);
        const dZ = new Float64Array(N + 1).fill(NaN);
        const LR = new Float64Array(N + 1).fill(NaN);
        if (!T) return { Z, dZ, LR };
        for (let n = 0; n <= N; n += 1) {
            Z[n] = Zs[n] / T;
            if (T > 1) dZ[n] = Math.sqrt(Math.max(0, Z2s[n] / T - Z[n] * Z[n]) / (T - 1));
            if (n > 0 && Zs[n] > 0) LR[n] = LRs[n] / Zs[n];
        }
        return { Z, dZ, LR };
    }

    function fitMu(Z) {
        // μ_eff(n) = Z_n / Z_{n-1} ≈ μ (1 + (γ-1)/n): linear in 1/n over the upper three quarters
        const xs = [];
        const ys = [];
        for (let n = Math.max(4, Math.floor(P.nmax / 4)); n <= P.nmax; n += 1) {
            if (Z[n] > 0 && Z[n - 1] > 0) { xs.push(1 / n); ys.push(Z[n] / Z[n - 1]); }
        }
        if (xs.length < 5) return null;
        const k = xs.length;
        const mx = xs.reduce((s, v) => s + v, 0) / k;
        const my = ys.reduce((s, v) => s + v, 0) / k;
        let sxx = 0;
        let sxy = 0;
        for (let i = 0; i < k; i += 1) { sxx += (xs[i] - mx) ** 2; sxy += (xs[i] - mx) * (ys[i] - my); }
        const slope = sxy / sxx;
        const mu = my - slope * mx;
        return { mu, gamma: 1 + slope / mu, slope };
    }

    // ---------------- drawing ----------------
    const stage = $('cv');
    let symlog = true;

    function drawStage() {
        const { ctx, W, H } = LabPlot.fit(stage);
        ctx.clearRect(0, 0, W, H);
        const show = $('mode').value === 'watch' ? tour : (lastTour || tour);
        const nd = show.nodes;
        const N = P.nmax;
        let xmax = 10;
        for (let i = 0; i < nd.x.length; i += 1) xmax = Math.max(xmax, Math.abs(nd.x[i]));
        for (const h of history) for (const x of h) xmax = Math.max(xmax, Math.abs(x));
        const tf = symlog ? (x) => Math.sign(x) * Math.log10(1 + Math.abs(x)) : (x) => x;
        const m = { l: 18, r: 18, t: 26, b: 34 };
        const span = tf(xmax) * 1.04;
        const X = (x) => m.l + (W - m.l - m.r) * (0.5 + tf(x) / (2 * span));
        const Y = (n) => m.t + (H - m.t - m.b) * (n / N);

        // axis ticks
        ctx.font = '11px ' + LabPlot.css('--mono', 'monospace');
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        const ticks = [];
        if (symlog) {
            for (let e = 0; Math.pow(10, e) <= xmax * 1.001; e += 1) { ticks.push(Math.pow(10, e)); ticks.push(-Math.pow(10, e)); }
            ticks.push(0);
        } else {
            for (const v of LabPlot.linTicks(-xmax, xmax, 6)) ticks.push(v);
        }
        for (const v of ticks) {
            const x = X(v);
            ctx.strokeStyle = v === 0 ? 'rgba(200, 214, 236, 0.32)' : 'rgba(148, 179, 224, 0.09)';
            ctx.lineWidth = 1;
            ctx.beginPath(); ctx.moveTo(x, m.t); ctx.lineTo(x, H - m.b); ctx.stroke();
            ctx.fillStyle = 'rgba(201, 214, 232, 0.65)';
            if (!symlog || Math.abs(v) !== 1 || xmax < 1e3) ctx.fillText(LabPlot.fmt(v, symlog), x, H - m.b + 8);
        }
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        for (let k = 0; k <= 4; k += 1) {
            const n = Math.round((k / 4) * N);
            ctx.fillStyle = 'rgba(201, 214, 232, 0.55)';
            ctx.fillText(`n=${n}`, 4, Y(n));
        }
        ctx.fillStyle = 'rgba(201, 214, 232, 0.75)';
        ctx.textAlign = 'right';
        ctx.fillText(symlog ? 'position x  (symmetric log scale)' : 'position x', W - m.r, 12);

        // faint history
        ctx.lineWidth = 1;
        ctx.strokeStyle = 'rgba(169, 180, 194, 0.16)';
        for (const h of history) {
            ctx.beginPath();
            h.forEach((x, n) => (n ? ctx.lineTo(X(x), Y(n)) : ctx.moveTo(X(x), Y(n))));
            ctx.stroke();
        }

        // current tree: all branches dim, survivors bright
        ctx.strokeStyle = 'rgba(126, 180, 245, 0.38)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (let i = 1; i < nd.x.length; i += 1) {
            const p = nd.parent[i];
            ctx.moveTo(X(nd.x[p]), Y(nd.n[p]));
            ctx.lineTo(X(nd.x[i]), Y(nd.n[i]));
        }
        ctx.stroke();
        ctx.strokeStyle = '#64b5ff';
        ctx.lineWidth = 1.6;
        const seen = new Set();
        for (const ch of show.chains) {
            ctx.beginPath();
            let i = ch.node;
            ctx.moveTo(X(nd.x[i]), Y(nd.n[i]));
            while (nd.parent[i] >= 0 && !seen.has(i)) {
                seen.add(i);
                i = nd.parent[i];
                ctx.lineTo(X(nd.x[i]), Y(nd.n[i]));
            }
            ctx.stroke();
        }
        for (let i = 1; i < nd.x.length; i += 1) {
            const tag = nd.tag[i];
            if (!tag) continue;
            ctx.fillStyle = tag === 1 ? '#ffcf5c' : '#ff6b6b';
            ctx.beginPath();
            ctx.arc(X(nd.x[i]), Y(nd.n[i]), tag === 1 ? 2.6 : 2.2, 0, 2 * Math.PI);
            ctx.fill();
        }
    }

    function drawCharts() {
        const { Z, dZ, LR } = est();
        const N = P.nmax;
        const R = [];
        const nu = [];
        const mu = [];
        const z = [];
        for (let n = 1; n <= N; n += 1) {
            if (Number.isFinite(LR[n])) R.push([n, Math.exp(LR[n])]);
            if (n >= 4 && Number.isFinite(LR[n]) && Number.isFinite(LR[n >> 1])) nu.push([n, (LR[n] - LR[n >> 1]) / Math.log(n / (n >> 1))]);
            if (n >= 2 && Z[n] > 0 && Z[n - 1] > 0) mu.push([1 / n, Z[n] / Z[n - 1]]);
            if (Z[n] > 0) z.push([n, Z[n], dZ[n]]);
        }
        const refs = [];
        const anchor = R.find((p) => p[0] >= 8);
        if (anchor) {
            const [n0, r0] = anchor;
            refs.push({ data: [[n0, r0], [N, r0 * (N / n0)]], label: 'slope 1', dash: [5, 4], color: LabPlot.css('--muted'), width: 1.2 });
            if (P.sigma < 2) refs.push({ data: [[n0, r0], [N, r0 * Math.pow(N / n0, 1 / P.sigma)]], label: `slope 1/σ = ${(1 / P.sigma).toFixed(2)}`, dash: [2, 3], color: LabPlot.css('--c5'), width: 1.2 });
        }
        LabPlot.draw($('plotR'), {
            x: { log: true, min: 1, max: N, label: 'step n' },
            y: { log: true, label: 'R_geom(n) = exp⟨log|x_n|⟩' },
            legend: 'tl',
            series: [...refs, { data: R, label: 'measured', width: 2 }],
        });
        const nuH = [{ y: 1, label: 'ν = 1' }];
        if (P.sigma < 2) nuH.push({ y: 1 / P.sigma, label: `1/σ = ${(1 / P.sigma).toFixed(2)}`, color: LabPlot.css('--c5') });
        LabPlot.draw($('plotNu'), {
            x: { log: true, min: 4, max: N, label: 'step n' },
            y: { min: 0, max: Math.max(1.6, 1.25 / Math.min(P.sigma, 2), ...nu.map((p) => Math.min(p[1], 4) + 0.1)), label: 'ν_eff(n)' },
            series: [{ data: nu, width: 1.8, color: LabPlot.css('--c3') }],
            hlines: nuH,
        });
        const fit = fitMu(Z);
        const fitLine = fit ? [[0, fit.mu], [0.25, fit.mu + fit.slope * 0.25]] : [];
        LabPlot.draw($('plotMu'), {
            x: { min: 0, max: 0.25, label: '1 / n' },
            y: { label: 'Z_n / Z_(n−1)' },
            legend: 'br',
            series: [
                { data: mu.filter((p) => p[0] <= 0.25), kind: 'dots', radius: 1.8, label: 'measured', color: LabPlot.css('--c2') },
                { data: fitLine, label: 'fit μ(1 + (γ−1)/n)', dash: [5, 4], width: 1.4, color: LabPlot.css('--c1') },
            ],
        });
        LabPlot.draw($('plotZ'), {
            x: { min: 0, max: N, label: 'step n' },
            y: { log: true, label: 'Z_n  (probability to stay self-avoiding)' },
            series: [{ data: z, kind: 'dots', radius: 1.4, errors: true, color: LabPlot.css('--c4') }],
        });
        return { Z, dZ, LR, fit, nu };
    }

    function readout(res) {
        const N = P.nmax;
        const { Z, dZ, LR, fit, nu } = res;
        $('rTours').textContent = T.toLocaleString('en');
        $('rPop').textContent = T ? (popSum.reduce((s, v) => s + v, 0) / (T * (N + 1))).toFixed(1) : '—';
        $('rZ').textContent = T && Z[N] > 0 ? `${LabPlot.fmt(Z[N])}${Number.isFinite(dZ[N]) ? ` (±${Math.round((100 * dZ[N]) / Z[N])}%)` : ''}` : '—';
        $('rMu').textContent = fit ? fit.mu.toFixed(4) : '—';
        $('rGamma').textContent = fit ? fit.gamma.toFixed(3) : '—';
        $('rNu').textContent = nu.length ? nu[nu.length - 1][1].toFixed(3) : '—';
        $('rR').textContent = Number.isFinite(LR[N]) ? LabPlot.fmt(Math.exp(LR[N])) : '—';
        $('rRate').textContent = running ? Math.round(rate).toLocaleString('en') : 'paused';
    }

    // ---------------- loop ----------------
    let running = false;
    let lastT = 0;
    let carry = 0;
    let rate = 0;
    let lastCharts = 0;

    function frame(t) {
        if (!running) return;
        const dt = lastT ? Math.min(0.1, (t - lastT) / 1000) : 0;
        lastT = t;
        const before = stepsDone;
        if ($('mode').value === 'watch') {
            carry += dt * Number($('speed').value);
            while (carry >= 1) { carry -= 1; stepTour(); }
        } else {
            const t0 = performance.now();
            while (performance.now() - t0 < 14) stepTour();
        }
        if (dt) rate = 0.9 * rate + 0.1 * ((stepsDone - before) / dt);
        drawStage();
        if (t - lastCharts > 250) { lastCharts = t; readout(drawCharts()); }
        requestAnimationFrame(frame);
    }

    function setRunning(on) {
        running = on;
        $('start').classList.toggle('is-primary', !on);
        $('start').textContent = on ? 'Running' : 'Start';
        $('pause').classList.toggle('is-primary', false);
        if (on) { lastT = 0; requestAnimationFrame(frame); }
    }

    function redrawAll() { drawStage(); readout(drawCharts()); }

    // ---------------- controls ----------------
    const fields = [
        ['sigma', 'sigma', (v) => { $('sigmaVal').textContent = Number(v).toFixed(2); }, true],
        ['nmax', 'nmax', null, true],
        ['rmax', 'rmax', null, true],
        ['pop', 'pop', (v) => { $('popVal').textContent = v; }, false],
        ['clow', 'clow', null, false],
        ['chigh', 'chigh', null, false],
    ];
    for (const [id, key, label, resets] of fields) {
        $(id).addEventListener(id === 'sigma' || id === 'pop' ? 'input' : 'change', (evt) => {
            let v = Number(evt.target.value);
            if (!Number.isFinite(v)) return;
            if (key === 'nmax') v = Math.max(20, Math.min(1000, Math.round(v)));
            if (key === 'rmax') v = Math.max(10, Math.min(1e9, Math.round(v)));
            P[key] = v;
            if (label) label(v);
            if (resets) resetStats();
            redrawAll();
        });
    }
    $('speed').addEventListener('input', (evt) => { $('speedVal').textContent = `${evt.target.value} steps/s`; });
    $('mode').addEventListener('change', () => {
        $('speedField').hidden = $('mode').value !== 'watch';
        redrawAll();
    });
    $('start').addEventListener('click', () => setRunning(true));
    $('pause').addEventListener('click', () => { setRunning(false); redrawAll(); });
    $('reset').addEventListener('click', () => { resetStats(); redrawAll(); });
    $('scale').addEventListener('change', (evt) => { symlog = evt.target.value === 'symlog'; drawStage(); });
    window.addEventListener('site-theme-change', () => readout(drawCharts()));
    new ResizeObserver(() => redrawAll()).observe(stage);

    resetStats();
    redrawAll();
    setRunning(true);
})();
