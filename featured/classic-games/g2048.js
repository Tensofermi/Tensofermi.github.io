// 2048 with animated tiles, undo, several board sizes and an expectimax advisor.
(() => {
    'use strict';
    const $ = (id) => document.getElementById(id);
    const board = $('board');
    const DIRS = { left: [0, -1], right: [0, 1], up: [-1, 0], down: [1, 0] };
    const KEYS = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down', a: 'left', d: 'right', w: 'up', s: 'down', h: 'left', l: 'right', k: 'up', j: 'down' };

    let N = 4;
    let grid = [];
    let score = 0;
    let moves = 0;
    let undos = 0;
    let won = false;
    let keepGoing = false;
    let over = false;
    let history = [];
    let nextId = 1;
    let autoTimer = 0;
    const els = new Map();

    const bestKey = () => `featured-2048-best-${N}`;
    const getBest = () => { try { return Number(localStorage.getItem(bestKey())) || 0; } catch { return 0; } };
    const setBest = (v) => { try { localStorage.setItem(bestKey(), String(v)); } catch { /* storage unavailable */ } };

    // ---------------- pure board logic on value arrays (used by the advisor) ----------------
    function slide(values, dir) {
        const out = new Array(N * N).fill(0);
        let gained = 0;
        let moved = false;
        const horizontal = dir === 'left' || dir === 'right';
        const rev = dir === 'right' || dir === 'down';
        for (let lane = 0; lane < N; lane += 1) {
            const idx = [];
            for (let k = 0; k < N; k += 1) {
                const s = rev ? N - 1 - k : k;
                idx.push(horizontal ? lane * N + s : s * N + lane);
            }
            const line = idx.map((i) => values[i]).filter(Boolean);
            let o = 0;
            for (let i = 0; i < line.length; i += 1) {
                let v = line[i];
                if (v === line[i + 1]) { v *= 2; gained += v; i += 1; }
                out[idx[o]] = v;
                o += 1;
            }
            for (let k = 0; k < N; k += 1) if (out[idx[k]] !== values[idx[k]]) moved = true;
        }
        return { out, gained, moved };
    }

    function canMove(values) {
        for (let i = 0; i < N * N; i += 1) {
            if (!values[i]) return true;
            if (i % N < N - 1 && values[i] === values[i + 1]) return true;
            if (i + N < N * N && values[i] === values[i + N]) return true;
        }
        return false;
    }

    // ---------------- expectimax advisor ----------------
    function heuristic(v) {
        let empty = 0;
        let mono = 0;
        let smooth = 0;
        let maxV = 0;
        const L = v.map((x) => (x ? Math.log2(x) : 0));
        for (let i = 0; i < N * N; i += 1) { if (!v[i]) empty += 1; if (L[i] > maxV) maxV = L[i]; }
        for (let r = 0; r < N; r += 1) {
            let inc = 0;
            let dec = 0;
            for (let c = 0; c < N - 1; c += 1) {
                const a = L[r * N + c];
                const b = L[r * N + c + 1];
                if (a > b) dec += a - b; else inc += b - a;
                if (a && b) smooth -= Math.abs(a - b);
            }
            mono -= Math.min(inc, dec);
        }
        for (let c = 0; c < N; c += 1) {
            let inc = 0;
            let dec = 0;
            for (let r = 0; r < N - 1; r += 1) {
                const a = L[r * N + c];
                const b = L[(r + 1) * N + c];
                if (a > b) dec += a - b; else inc += b - a;
                if (a && b) smooth -= Math.abs(a - b);
            }
            mono -= Math.min(inc, dec);
        }
        const corners = [0, N - 1, N * (N - 1), N * N - 1];
        const corner = corners.some((i) => L[i] === maxV) ? maxV : 0;
        return 2.7 * Math.log(empty + 1) * 4 + 1.0 * mono + 0.1 * smooth + 1.0 * corner;
    }

    function chanceNode(v, depth) {
        const empty = [];
        for (let i = 0; i < N * N; i += 1) if (!v[i]) empty.push(i);
        if (!empty.length) return heuristic(v);
        const cells = empty.length > 6 ? empty.filter((_, k) => k % Math.ceil(empty.length / 6) === 0) : empty;
        let total = 0;
        for (const i of cells) {
            for (const [val, p] of [[2, 0.9], [4, 0.1]]) {
                v[i] = val;
                total += p * maxNode(v, depth - 1);
                v[i] = 0;
            }
        }
        return total / cells.length;
    }

    function maxNode(v, depth) {
        if (depth <= 0) return heuristic(v);
        let best = -Infinity;
        for (const d of Object.keys(DIRS)) {
            const { out, moved } = slide(v, d);
            if (!moved) continue;
            const s = chanceNode(out, depth);
            if (s > best) best = s;
        }
        return best === -Infinity ? heuristic(v) - 1000 : best;
    }

    function advise() {
        const v = values();
        const empties = v.filter((x) => !x).length;
        const depth = N > 4 ? 1 : empties > 6 ? 2 : 3;
        let best = null;
        let bestScore = -Infinity;
        for (const d of Object.keys(DIRS)) {
            const { out, moved } = slide(v, d);
            if (!moved) continue;
            const s = chanceNode(out, depth);
            if (s > bestScore) { bestScore = s; best = d; }
        }
        return best;
    }

    // ---------------- tiles on screen ----------------
    function values() { return grid.map((t) => (t ? t.value : 0)); }

    function newTile(value, r, c) {
        const t = { id: nextId, value, r, c, isNew: true, merged: false };
        nextId += 1;
        return t;
    }

    function spawn() {
        const free = [];
        grid.forEach((t, i) => { if (!t) free.push(i); });
        if (!free.length) return;
        const i = free[Math.floor(Math.random() * free.length)];
        grid[i] = newTile(Math.random() < 0.9 ? 2 : 4, Math.floor(i / N), i % N);
    }

    function place(el, t) {
        el.style.setProperty('--r', t.r);
        el.style.setProperty('--c', t.c);
    }

    function render(gone = []) {
        const live = new Set();
        for (const t of grid) {
            if (!t) continue;
            live.add(t.id);
            let el = els.get(t.id);
            if (!el) {
                el = document.createElement('div');
                el.className = 'm-tile';
                els.set(t.id, el);
                board.appendChild(el);
            }
            el.textContent = t.value;
            el.dataset.v = t.value;
            el.dataset.big = t.value > 2048 ? '1' : '0';
            el.classList.toggle('is-new', t.isNew);
            el.classList.toggle('is-merged', t.merged);
            el.classList.remove('is-hint');
            place(el, t);
            t.isNew = false;
            t.merged = false;
        }
        for (const { id, r, c } of gone) {
            const el = els.get(id);
            if (!el) continue;
            el.classList.add('is-gone');
            place(el, { r, c });
            setTimeout(() => { el.remove(); }, 120);
            els.delete(id);
        }
        for (const [id, el] of els) if (!live.has(id)) { el.remove(); els.delete(id); }
        readout();
    }

    function readout() {
        const best = Math.max(getBest(), score);
        $('score').textContent = score.toLocaleString('en');
        $('best').textContent = best.toLocaleString('en');
        $('moves').textContent = moves;
        $('maxTile').textContent = Math.max(0, ...values());
        $('undo').disabled = !history.length;
        $('undoCount').textContent = undos;
        $('overlay').hidden = !(over || (won && !keepGoing));
        if (over) {
            $('ovTitle').textContent = 'No moves left';
            $('ovText').textContent = `Final score ${score.toLocaleString('en')} · highest tile ${Math.max(...values())}`;
            $('ovContinue').hidden = true;
        } else if (won && !keepGoing) {
            $('ovTitle').textContent = 'You made 2048';
            $('ovText').textContent = `Score ${score.toLocaleString('en')} in ${moves} moves. Keep going for a bigger tile?`;
            $('ovContinue').hidden = false;
        }
    }

    function move(dir) {
        if (over || (won && !keepGoing)) return false;
        const [dr, dc] = DIRS[dir];
        const before = { values: values(), score, moves, won };
        const rows = [...Array(N).keys()];
        const cols = [...Array(N).keys()];
        if (dr === 1) rows.reverse();
        if (dc === 1) cols.reverse();
        const mergedAt = new Set();
        const gone = [];
        let moved = false;
        for (const r of rows) {
            for (const c of cols) {
                const t = grid[r * N + c];
                if (!t) continue;
                let nr = r;
                let nc = c;
                while (true) {
                    const rr = nr + dr;
                    const cc = nc + dc;
                    if (rr < 0 || rr >= N || cc < 0 || cc >= N || grid[rr * N + cc]) break;
                    nr = rr; nc = cc;
                }
                const rr = nr + dr;
                const cc = nc + dc;
                const other = rr >= 0 && rr < N && cc >= 0 && cc < N ? grid[rr * N + cc] : null;
                if (other && other.value === t.value && !mergedAt.has(rr * N + cc)) {
                    grid[r * N + c] = null;
                    const m = newTile(t.value * 2, rr, cc);
                    m.isNew = false;
                    m.merged = true;
                    gone.push({ id: t.id, r: rr, c: cc }, { id: other.id, r: rr, c: cc });
                    grid[rr * N + cc] = m;
                    mergedAt.add(rr * N + cc);
                    score += m.value;
                    if (m.value === 2048) won = true;
                    moved = true;
                } else if (nr !== r || nc !== c) {
                    grid[r * N + c] = null;
                    t.r = nr; t.c = nc;
                    grid[nr * N + nc] = t;
                    moved = true;
                }
            }
        }
        if (!moved) return false;
        history.push(before);
        if (history.length > 100) history.shift();
        moves += 1;
        spawn();
        if (score > getBest()) setBest(score);
        if (!canMove(values())) over = true;
        render(gone);
        return true;
    }

    function load(snap) {
        for (const el of els.values()) el.remove();
        els.clear();
        grid = snap.values.map((v, i) => (v ? { ...newTile(v, Math.floor(i / N), i % N), isNew: false } : null));
        score = snap.score;
        moves = snap.moves;
        won = snap.won;
        over = false;
        render();
    }

    function reset(size = N) {
        stopAuto();
        N = size;
        board.style.setProperty('--n', N);
        board.querySelectorAll('.m-slot, .m-tile').forEach((el) => el.remove());
        els.clear();
        for (let r = 0; r < N; r += 1) {
            for (let c = 0; c < N; c += 1) {
                const s = document.createElement('div');
                s.className = 'm-slot';
                s.style.setProperty('--r', r);
                s.style.setProperty('--c', c);
                board.appendChild(s);
            }
        }
        grid = new Array(N * N).fill(null);
        score = 0; moves = 0; undos = 0; won = false; keepGoing = false; over = false; history = [];
        spawn(); spawn();
        render();
        $('hintText').textContent = 'Ask the advisor for a move.';
    }

    function hint() {
        const d = advise();
        $('hintText').textContent = d ? `Suggested move: ${{ left: '← left', right: '→ right', up: '↑ up', down: '↓ down' }[d]}` : 'No legal move.';
        return d;
    }

    function stopAuto() {
        clearInterval(autoTimer);
        autoTimer = 0;
        $('auto').textContent = 'Auto-play';
        $('auto').setAttribute('aria-pressed', 'false');
    }

    // ---------------- input ----------------
    document.addEventListener('keydown', (e) => {
        if (e.ctrlKey || e.metaKey || e.altKey || e.target.closest('input, select, textarea')) return;
        if (e.key === 'z' || e.key === 'u') { $('undo').click(); return; }
        const d = KEYS[e.key] || KEYS[e.key.toLowerCase()];
        if (!d) return;
        e.preventDefault();
        stopAuto();
        move(d);
    });
    let g = null;
    board.addEventListener('pointerdown', (e) => { g = { x: e.clientX, y: e.clientY, id: e.pointerId }; });
    board.addEventListener('pointerup', (e) => {
        if (!g || g.id !== e.pointerId) return;
        const dx = e.clientX - g.x;
        const dy = e.clientY - g.y;
        g = null;
        if (Math.max(Math.abs(dx), Math.abs(dy)) < 24) return;
        stopAuto();
        move(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up'));
    });
    document.querySelectorAll('.dpad [data-dir]').forEach((b) => b.addEventListener('click', () => { stopAuto(); move(b.dataset.dir); }));
    $('newGame').addEventListener('click', () => reset());
    $('ovNew').addEventListener('click', () => reset());
    $('ovContinue').addEventListener('click', () => { keepGoing = true; readout(); });
    $('size').addEventListener('change', (e) => reset(Number(e.target.value)));
    $('undo').addEventListener('click', () => {
        if (!history.length) return;
        stopAuto();
        undos += 1;
        load(history.pop());
    });
    $('hint').addEventListener('click', () => {
        const d = hint();
        if (!d) return;
        // outline the tiles that will move
        const { out } = slide(values(), d);
        grid.forEach((t, i) => { if (t && out[i] !== t.value) els.get(t.id)?.classList.add('is-hint'); });
    });
    $('auto').addEventListener('click', () => {
        if (autoTimer) { stopAuto(); return; }
        $('auto').textContent = 'Stop';
        $('auto').setAttribute('aria-pressed', 'true');
        autoTimer = setInterval(() => {
            if (won && !keepGoing) keepGoing = true;
            const d = hint();
            if (!d || !move(d)) stopAuto();
        }, 140);
    });

    reset(4);
})();
