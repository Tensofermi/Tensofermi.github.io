// Rigidity percolation on a bond-diluted triangular lattice.
// 2D pebble game (Jacobs & Thorpe 1995; Jacobs & Hendrickson 1997): independent vs redundant bonds,
// overconstrained (stressed) regions, floppy-mode count, and rigid-cluster decomposition.
(() => {
    'use strict';

    const $ = (id) => document.getElementById(id);
    const SQ3 = Math.sqrt(3) / 2;
    const P_C = 0.6602; // bond rigidity percolation threshold, triangular lattice (Jacobs & Thorpe 1995)

    const cv = $('lattice');
    const plotF = $('plotFloppy');
    const plotP = $('plotCluster');

    // ---------------- lattice ----------------
    let L = 16;
    let N = 0;
    let M = 0;
    let sx;
    let sy;
    let bu;
    let bv;
    let adj;
    let order;

    // ---------------- pebble-game state ----------------
    let present;
    let btype; // 0 absent, 1 independent, 2 redundant
    let stressed;
    let peb;
    let out;
    let free = 0;
    let nPresent = 0;
    let nRedundant = 0;
    let cursor = 0;
    let mark;
    let parent;
    let stamp = 0;
    let lastVisited = [];

    // ---------------- rigid clusters ----------------
    let cluster;
    let clusterSites = [];
    let largest = -1;
    let spanning = false;
    let dirty = true;

    // ---------------- history ----------------
    let fHist;
    let pHist;
    let sHist;

    // ---------------- ui state ----------------
    let playing = false;
    let colorBy = 'clusters';
    let showPebbles = false;
    let hoverBond = -1;

    function shuffle(a) {
        for (let i = a.length - 1; i > 0; i -= 1) {
            const j = Math.floor(Math.random() * (i + 1));
            [a[i], a[j]] = [a[j], a[i]];
        }
        return a;
    }

    function buildLattice(size) {
        L = size;
        N = L * L;
        sx = new Float64Array(N);
        sy = new Float64Array(N);
        const U = [];
        const V = [];
        const id = (i, j) => i * L + j;
        for (let i = 0; i < L; i += 1) {
            for (let j = 0; j < L; j += 1) {
                const s = id(i, j);
                sx[s] = j + (i & 1) * 0.5;
                sy[s] = i * SQ3;
                if (j + 1 < L) { U.push(s); V.push(id(i, j + 1)); }
                if (i + 1 < L) {
                    if (i & 1) {
                        U.push(s); V.push(id(i + 1, j));
                        if (j + 1 < L) { U.push(s); V.push(id(i + 1, j + 1)); }
                    } else {
                        if (j - 1 >= 0) { U.push(s); V.push(id(i + 1, j - 1)); }
                        U.push(s); V.push(id(i + 1, j));
                    }
                }
            }
        }
        M = U.length;
        bu = Int32Array.from(U);
        bv = Int32Array.from(V);
        adj = Array.from({ length: N }, () => []);
        for (let e = 0; e < M; e += 1) { adj[bu[e]].push(e); adj[bv[e]].push(e); }
        mark = new Int32Array(N);
        parent = new Int32Array(N);
        present = new Uint8Array(M);
        btype = new Uint8Array(M);
        stressed = new Uint8Array(M);
        cluster = new Int32Array(M);
        order = shuffle(Array.from({ length: M }, (_, e) => e));
        fHist = new Float64Array(M + 1).fill(NaN);
        pHist = new Float64Array(M + 1).fill(NaN);
        sHist = new Float64Array(M + 1).fill(NaN);
        resetPebbles();
        present.fill(0);
        nPresent = 0;
        cursor = 0;
        record();
    }

    function resetPebbles() {
        peb = new Int8Array(N).fill(2);
        out = Array.from({ length: N }, () => []);
        btype.fill(0);
        stressed.fill(0);
        free = 2 * N;
        nRedundant = 0;
        dirty = true;
    }

    // Move a free pebble to `start` (one of a, b) without taking pebbles from a or b.
    // On failure, lastVisited holds the closed set reachable from start.
    function fetch(start, a, b) {
        stamp += 1;
        mark[start] = stamp;
        const stack = [start];
        const visited = [start];
        while (stack.length) {
            const x = stack.pop();
            const ox = out[x];
            for (let k = 0; k < ox.length; k += 1) {
                const y = ox[k];
                if (mark[y] === stamp) continue;
                mark[y] = stamp;
                parent[y] = x;
                visited.push(y);
                if (peb[y] > 0 && y !== a && y !== b) {
                    let c = y;
                    while (c !== start) {
                        const p = parent[c];
                        const op = out[p];
                        op.splice(op.indexOf(c), 1);
                        out[c].push(p);
                        c = p;
                    }
                    peb[y] -= 1;
                    peb[start] += 1;
                    return true;
                }
                stack.push(y);
            }
        }
        lastVisited = visited;
        return false;
    }

    function insertBond(e) {
        const u = bu[e];
        const v = bv[e];
        present[e] = 1;
        nPresent += 1;
        while (peb[u] < 2 && fetch(u, u, v));
        while (peb[v] < 2 && fetch(v, u, v));
        if (peb[u] + peb[v] === 4) {
            peb[u] -= 1;
            free -= 1;
            out[u].push(v);
            btype[e] = 1;
        } else {
            btype[e] = 2;
            nRedundant += 1;
            // the failed search closed over a Laman-tight set: every bond inside it is overconstrained
            stamp += 1;
            for (const x of lastVisited) mark[x] = stamp;
            for (const x of lastVisited) {
                for (const f of adj[x]) {
                    if (present[f] && mark[bu[f]] === stamp && mark[bv[f]] === stamp) stressed[f] = 1;
                }
            }
        }
        dirty = true;
    }

    function rebuildFromPresent() {
        const keep = [];
        for (const e of order) if (present[e]) keep.push(e);
        present.fill(0);
        nPresent = 0;
        resetPebbles();
        for (const e of keep) insertBond(e);
    }

    // Rigid-cluster decomposition: pin three pebbles on a bond; a vertex is rigidly attached iff
    // no free pebble can be drawn to it.
    function canFree(w, a, b, rigidMark) {
        stamp += 1;
        const s = stamp;
        mark[w] = s;
        const stack = [w];
        const visited = [w];
        while (stack.length) {
            const x = stack.pop();
            if (peb[x] > 0 && x !== a && x !== b) return null;
            for (const y of out[x]) {
                if (mark[y] === s) continue;
                mark[y] = s;
                visited.push(y);
                stack.push(y);
            }
        }
        return visited;
    }

    function decompose() {
        cluster.fill(-1);
        clusterSites = [];
        const inC = new Int32Array(N).fill(-1);
        const tested = new Int32Array(N).fill(-1);
        for (let e = 0; e < M; e += 1) {
            if (!present[e] || cluster[e] >= 0) continue;
            const c = clusterSites.length;
            const a = bu[e];
            const b = bv[e];
            while (peb[a] < 2 && fetch(a, a, b));
            while (peb[b] < 1 && fetch(b, a, b));
            const members = [a, b];
            inC[a] = c; inC[b] = c;
            tested[a] = c; tested[b] = c;
            for (let qi = 0; qi < members.length; qi += 1) {
                const x = members[qi];
                for (const f of adj[x]) {
                    if (!present[f]) continue;
                    const y = bu[f] === x ? bv[f] : bu[f];
                    if (tested[y] === c) continue;
                    tested[y] = c;
                    const vis = canFree(y, a, b);
                    if (vis) {
                        for (const z of vis) {
                            if (inC[z] !== c) { inC[z] = c; tested[z] = c; members.push(z); }
                        }
                    }
                }
            }
            for (const x of members) {
                for (const f of adj[x]) {
                    if (present[f] && cluster[f] < 0 && inC[bu[f]] === c && inC[bv[f]] === c) cluster[f] = c;
                }
            }
            clusterSites.push(members);
        }
        largest = -1;
        let best = 0;
        for (let c = 0; c < clusterSites.length; c += 1) {
            if (clusterSites[c].length > best) { best = clusterSites[c].length; largest = c; }
        }
        spanning = false;
        if (largest >= 0 && best >= 3) {
            let top = false;
            let bottom = false;
            for (const s of clusterSites[largest]) {
                if (s < L) top = true;
                if (s >= N - L) bottom = true;
            }
            spanning = top && bottom;
        }
        dirty = false;
    }

    function largestFraction() {
        if (largest < 0) return 0;
        const n = clusterSites[largest].length;
        return n >= 3 ? n / N : 0;
    }

    function nStressed() {
        let s = 0;
        for (let e = 0; e < M; e += 1) if (present[e] && stressed[e]) s += 1;
        return s;
    }

    function record() {
        if (dirty) decompose();
        fHist[nPresent] = free / (2 * N);
        pHist[nPresent] = largestFraction();
        sHist[nPresent] = nPresent ? nStressed() / nPresent : 0;
    }

    function addNext() {
        while (cursor < M && present[order[cursor]]) cursor += 1;
        if (cursor >= M) {
            // bonds removed by hand sit before the cursor: pick them up again in sweep order
            if (nPresent >= M) return false;
            cursor = 0;
            while (present[order[cursor]]) cursor += 1;
        }
        insertBond(order[cursor]);
        fHist[nPresent] = free / (2 * N);
        return true;
    }

    function setTarget(k) {
        k = Math.max(0, Math.min(M, k));
        if (k < nPresent) {
            present.fill(0);
            for (let i = 0; i < k; i += 1) present[order[i]] = 1;
            rebuildFromPresent();
            cursor = k;
        } else {
            const every = Math.max(1, Math.round(M / 120));
            while (nPresent < k && addNext()) if (nPresent % every === 0) record();
        }
        record();
    }

    // ---------------- drawing ----------------
    let view = { s: 1, ox: 0, oy: 0 };

    function hueFor(c) {
        return 180 + ((c * 61) % 150); // blues, violets, teals: keeps gold free for the largest cluster
    }

    function draw() {
        const { ctx, W, H } = LabPlot.fit(cv);
        ctx.clearRect(0, 0, W, H);
        const lw = (L - 1) + 0.5;
        const lh = (L - 1) * SQ3;
        const pad = 22;
        const s = Math.min((W - 2 * pad) / lw, (H - 2 * pad) / lh);
        view = { s, ox: (W - lw * s) / 2, oy: (H - lh * s) / 2 };
        const X = (i) => view.ox + sx[i] * s;
        const Y = (i) => view.oy + sy[i] * s;

        // empty lattice
        ctx.lineWidth = 1;
        ctx.strokeStyle = 'rgba(148, 179, 224, 0.10)';
        ctx.beginPath();
        for (let e = 0; e < M; e += 1) {
            if (present[e]) continue;
            ctx.moveTo(X(bu[e]), Y(bu[e]));
            ctx.lineTo(X(bv[e]), Y(bv[e]));
        }
        ctx.stroke();

        const big = largest >= 0 && clusterSites[largest].length >= 3 ? largest : -1;
        const w = Math.max(1.6, s * 0.14);
        ctx.lineCap = 'round';
        for (let e = 0; e < M; e += 1) {
            if (!present[e]) continue;
            const c = cluster[e];
            const size = c >= 0 ? clusterSites[c].length : 2;
            let col;
            let width = w;
            if (colorBy === 'stress') {
                if (stressed[e]) { col = '#ff6b8b'; width = w * 1.25; } else if (size >= 3) col = '#7cb4f5'; else col = 'rgba(170, 186, 210, 0.45)';
            } else if (c === big) {
                col = '#ffcf5c'; width = w * 1.2;
            } else if (size >= 3) {
                col = `hsl(${hueFor(c)}, 62%, 64%)`;
            } else {
                col = 'rgba(170, 186, 210, 0.45)';
            }
            ctx.strokeStyle = col;
            ctx.lineWidth = width;
            ctx.beginPath();
            ctx.moveTo(X(bu[e]), Y(bu[e]));
            ctx.lineTo(X(bv[e]), Y(bv[e]));
            ctx.stroke();
        }

        if (hoverBond >= 0) {
            ctx.strokeStyle = present[hoverBond] ? 'rgba(255,255,255,0.95)' : 'rgba(255,255,255,0.55)';
            ctx.lineWidth = w + 2;
            ctx.setLineDash(present[hoverBond] ? [] : [4, 4]);
            ctx.beginPath();
            ctx.moveTo(X(bu[hoverBond]), Y(bu[hoverBond]));
            ctx.lineTo(X(bv[hoverBond]), Y(bv[hoverBond]));
            ctx.stroke();
            ctx.setLineDash([]);
        }

        const r = Math.max(1.4, s * 0.1);
        ctx.fillStyle = 'rgba(214, 226, 243, 0.85)';
        for (let i = 0; i < N; i += 1) {
            ctx.beginPath();
            ctx.arc(X(i), Y(i), r, 0, 2 * Math.PI);
            ctx.fill();
        }
        if (showPebbles) {
            const pr = Math.max(1.3, s * 0.07);
            ctx.fillStyle = '#5ee0c1';
            for (let i = 0; i < N; i += 1) {
                for (let k = 0; k < peb[i]; k += 1) {
                    ctx.beginPath();
                    ctx.arc(X(i) + (k ? 1 : -1) * s * 0.17, Y(i) - s * 0.2, pr, 0, 2 * Math.PI);
                    ctx.fill();
                }
            }
        }
    }

    function drawPlots() {
        const ps = [];
        const fs = [];
        const ss = [];
        for (let k = 0; k <= M; k += 1) {
            const p = k / M;
            if (Number.isFinite(fHist[k])) fs.push([p, fHist[k]]);
            if (Number.isFinite(pHist[k])) ps.push([p, pHist[k]]);
            if (Number.isFinite(sHist[k])) ss.push([p, sHist[k]]);
        }
        const maxwell = [];
        for (let i = 0; i <= 200; i += 1) {
            const p = i / 200;
            maxwell.push([p, Math.max(3 / (2 * N), 1 - (p * M) / (2 * N))]);
        }
        const cur = nPresent / M;
        LabPlot.draw(plotF, {
            x: { min: 0, max: 1, label: 'bond fraction p' },
            y: { min: 0, max: 1, label: 'floppy modes per d.o.f.  f' },
            series: [
                { data: maxwell, label: 'Maxwell count', dash: [5, 4], color: LabPlot.css('--muted'), width: 1.4 },
                { data: fs, label: 'pebble game', width: 2, color: LabPlot.css('--c1') },
            ],
            vlines: [{ x: P_C, label: 'threshold 0.660' }, { x: cur, color: LabPlot.css('--c2') }],
        });
        LabPlot.draw(plotP, {
            x: { min: 0, max: 1, label: 'bond fraction p' },
            y: { min: 0, max: 1, label: 'fraction' },
            legend: 'tl',
            series: [
                { data: ps, label: 'sites in largest rigid cluster', kind: 'dots', radius: 1.8, color: LabPlot.css('--c2') },
                { data: ss, label: 'bonds that are stressed', kind: 'dots', radius: 1.8, color: LabPlot.css('--c4') },
            ],
            vlines: [{ x: P_C, label: 'threshold 0.660' }, { x: cur, color: LabPlot.css('--c2') }],
        });
    }

    function updateReadout() {
        const indep = nPresent - nRedundant;
        $('rP').textContent = `${(nPresent / M).toFixed(3)}  (${nPresent}/${M})`;
        $('rZ').textContent = (2 * nPresent / N).toFixed(3);
        $('rInd').textContent = indep;
        $('rRed').textContent = nRedundant;
        $('rF').textContent = free;
        $('rf').textContent = (free / (2 * N)).toFixed(4);
        $('rLargest').textContent = largestFraction().toFixed(3);
        $('rClusters').textContent = clusterSites.filter((m) => m.length >= 3).length;
        const span = $('rSpan');
        span.textContent = spanning ? 'spanning' : 'not spanning';
        span.classList.toggle('is-on', spanning);
        $('target').value = String(nPresent / M);
        $('targetVal').textContent = (nPresent / M).toFixed(3);
    }

    function render() {
        if (dirty) decompose();
        draw();
        drawPlots();
        updateReadout();
    }

    // ---------------- animation ----------------
    let last = 0;
    let carry = 0;
    function frame(t) {
        if (!playing) return;
        const dt = last ? Math.min(0.1, (t - last) / 1000) : 0;
        last = t;
        carry += dt * Number($('speed').value);
        let n = Math.floor(carry);
        carry -= n;
        let more = true;
        while (n-- > 0 && (more = addNext()));
        record();
        render();
        if (!more || nPresent >= M) { setPlaying(false); return; }
        requestAnimationFrame(frame);
    }

    function setPlaying(on) {
        playing = on;
        $('play').textContent = on ? 'Pause' : 'Play';
        $('play').classList.toggle('is-primary', !on);
        if (on) { last = 0; carry = 0; requestAnimationFrame(frame); }
    }

    // ---------------- interaction ----------------
    function bondAt(evt) {
        const rect = cv.getBoundingClientRect();
        const px = (evt.clientX - rect.left - view.ox) / view.s;
        const py = (evt.clientY - rect.top - view.oy) / view.s;
        let best = -1;
        let bd = 0.32 * 0.32;
        for (let e = 0; e < M; e += 1) {
            const mx = (sx[bu[e]] + sx[bv[e]]) / 2 - px;
            const my = (sy[bu[e]] + sy[bv[e]]) / 2 - py;
            const d = mx * mx + my * my;
            if (d < bd) { bd = d; best = e; }
        }
        return best;
    }

    cv.addEventListener('mousemove', (evt) => {
        const b = bondAt(evt);
        if (b !== hoverBond) { hoverBond = b; draw(); }
    });
    cv.addEventListener('mouseleave', () => { hoverBond = -1; draw(); });
    cv.addEventListener('click', (evt) => {
        const e = bondAt(evt);
        if (e < 0) return;
        setPlaying(false);
        if (present[e]) {
            present[e] = 0;
            rebuildFromPresent();
        } else {
            insertBond(e);
        }
        record();
        render();
    });

    $('play').addEventListener('click', () => {
        if (!playing && nPresent >= M) setTarget(0);
        setPlaying(!playing);
    });
    $('stepBond').addEventListener('click', () => { setPlaying(false); addNext(); record(); render(); });
    $('clear').addEventListener('click', () => { setPlaying(false); setTarget(0); fHist.fill(NaN); pHist.fill(NaN); sHist.fill(NaN); record(); render(); });
    $('resample').addEventListener('click', () => { setPlaying(false); buildLattice(L); render(); });
    $('size').addEventListener('change', (evt) => { setPlaying(false); buildLattice(Number(evt.target.value)); showPebbles = $('pebbles').getAttribute('aria-pressed') === 'true'; render(); });
    $('target').addEventListener('input', (evt) => {
        setPlaying(false);
        setTarget(Math.round(Number(evt.target.value) * M));
        render();
    });
    $('speed').addEventListener('input', (evt) => { $('speedVal').textContent = `${evt.target.value} bonds/s`; });
    for (const btn of document.querySelectorAll('[data-color]')) {
        btn.addEventListener('click', () => {
            colorBy = btn.dataset.color;
            for (const b of document.querySelectorAll('[data-color]')) b.setAttribute('aria-pressed', String(b === btn));
            document.querySelectorAll('[data-legend]').forEach((el) => { el.hidden = el.dataset.legend !== colorBy; });
            draw();
        });
    }
    $('pebbles').addEventListener('click', () => {
        showPebbles = !showPebbles;
        $('pebbles').setAttribute('aria-pressed', String(showPebbles));
        draw();
    });

    window.addEventListener('site-theme-change', () => drawPlots());
    new ResizeObserver(() => { draw(); drawPlots(); }).observe(cv);

    buildLattice(L);
    setTarget(Math.round(0.6 * M));
    render();
})();
