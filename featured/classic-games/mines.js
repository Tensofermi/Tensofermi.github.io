// Minesweeper: standard levels, safe first click (zero opening), chording, timer, 3BV and
// efficiency statistics, best times, and a hint that only ever points at provably safe cells.
(() => {
    'use strict';
    const $ = (id) => document.getElementById(id);
    const LEVELS = {
        beginner: { w: 9, h: 9, m: 10, name: 'Beginner' },
        intermediate: { w: 16, h: 16, m: 40, name: 'Intermediate' },
        expert: { w: 30, h: 16, m: 99, name: 'Expert' },
    };
    const boardEl = $('board');

    let L;
    let W;
    let H;
    let cells = [];
    let nbr = [];
    let btns = [];
    let started = false;
    let dead = false;
    let won = false;
    let openCount = 0;
    let t0 = 0;
    let elapsed = 0;
    let timer = 0;
    let clicks = 0;
    let flagMode = false;
    let bbbv = 0;
    let usedHint = false;

    const bestKey = () => `featured-mines-best-${$('level').value}`;
    const getBest = () => { try { return Number(localStorage.getItem(bestKey())) || 0; } catch { return 0; } };

    function neighbours(i) {
        const r = Math.floor(i / W);
        const c = i % W;
        const out = [];
        for (let dr = -1; dr <= 1; dr += 1) {
            for (let dc = -1; dc <= 1; dc += 1) {
                if (!dr && !dc) continue;
                const rr = r + dr;
                const cc = c + dc;
                if (rr >= 0 && rr < H && cc >= 0 && cc < W) out.push(rr * W + cc);
            }
        }
        return out;
    }

    function layMines(first) {
        const safe = new Set([first, ...nbr[first]]);
        const pool = [];
        for (let i = 0; i < W * H; i += 1) if (!safe.has(i)) pool.push(i);
        for (let k = 0; k < L.m; k += 1) {
            const j = k + Math.floor(Math.random() * (pool.length - k));
            [pool[k], pool[j]] = [pool[j], pool[k]];
            cells[pool[k]].mine = true;
        }
        for (let i = 0; i < W * H; i += 1) cells[i].n = nbr[i].filter((j) => cells[j].mine).length;
        bbbv = compute3BV();
    }

    // 3BV: the minimum number of left clicks needed to clear the board without flags
    function compute3BV() {
        const seen = new Uint8Array(W * H);
        let count = 0;
        for (let i = 0; i < W * H; i += 1) {
            if (cells[i].mine || cells[i].n || seen[i]) continue;
            count += 1;
            const stack = [i];
            seen[i] = 1;
            while (stack.length) {
                const x = stack.pop();
                for (const y of nbr[x]) {
                    if (seen[y] || cells[y].mine) continue;
                    seen[y] = 1;
                    if (!cells[y].n) stack.push(y);
                }
            }
        }
        for (let i = 0; i < W * H; i += 1) if (!cells[i].mine && !seen[i]) count += 1;
        return count;
    }

    function open(i) {
        const stack = [i];
        while (stack.length) {
            const x = stack.pop();
            const c = cells[x];
            if (c.open || c.flag) continue;
            c.open = true;
            openCount += 1;
            if (!c.n && !c.mine) for (const y of nbr[x]) if (!cells[y].open) stack.push(y);
        }
    }

    function reveal(i) {
        if (dead || won) return;
        const c = cells[i];
        if (c.flag) return;
        if (c.open) { chord(i); return; }
        clicks += 1;
        if (!started) {
            layMines(i);
            started = true;
            t0 = performance.now();
            timer = setInterval(tick, 100);
        }
        if (c.mine) { lose(i); return; }
        open(i);
        check();
        render();
    }

    function chord(i) {
        const c = cells[i];
        if (!c.open || !c.n) return;
        const flags = nbr[i].filter((j) => cells[j].flag).length;
        if (flags !== c.n) { press(i); return; }
        clicks += 1;
        for (const j of nbr[i]) {
            if (cells[j].flag || cells[j].open) continue;
            if (cells[j].mine) { lose(j); return; }
            open(j);
        }
        check();
        render();
    }

    function press(i) {
        const ids = nbr[i].filter((j) => !cells[j].open && !cells[j].flag);
        ids.forEach((j) => btns[j].classList.add('is-press'));
        setTimeout(() => ids.forEach((j) => btns[j].classList.remove('is-press')), 140);
    }

    function toggleFlag(i) {
        if (dead || won) return;
        const c = cells[i];
        if (c.open) { chord(i); return; }
        c.flag = !c.flag;
        clicks += 1;
        render();
    }

    function lose(i) {
        dead = true;
        cells[i].boom = true;
        stopTimer();
        render();
        showOverlay('Boom', `You hit a mine after ${elapsed.toFixed(1)} s. ${openCount} of ${W * H - L.m} safe cells were open.`);
    }

    function check() {
        if (openCount !== W * H - L.m) return;
        won = true;
        stopTimer();
        cells.forEach((c) => { if (c.mine) c.flag = true; });
        const best = getBest();
        let note = '';
        if (!usedHint && (!best || elapsed < best)) {
            try { localStorage.setItem(bestKey(), elapsed.toFixed(2)); } catch { /* storage unavailable */ }
            note = best ? ' New best time.' : ' First recorded time.';
        } else if (usedHint) {
            note = ' Hints were used, so the time is not recorded.';
        }
        showOverlay('Cleared', `${L.name} in ${elapsed.toFixed(2)} s · 3BV ${bbbv} · ${(bbbv / elapsed).toFixed(2)} 3BV/s.${note}`);
    }

    function showOverlay(title, text) {
        $('ovTitle').textContent = title;
        $('ovText').textContent = text;
        $('overlay').hidden = false;
    }

    function tick() {
        elapsed = (performance.now() - t0) / 1000;
        $('time').textContent = elapsed.toFixed(1);
    }

    function stopTimer() {
        if (started) tick();
        clearInterval(timer);
        timer = 0;
    }

    function render() {
        let flags = 0;
        for (let i = 0; i < W * H; i += 1) {
            const c = cells[i];
            const b = btns[i];
            if (c.flag) flags += 1;
            let cls = 'ms-cell';
            let txt = '';
            if (c.open) {
                cls += ' is-open';
                if (c.n) txt = c.n;
            } else if (dead && c.mine && !c.flag) {
                cls += c.boom ? ' is-mine is-boom' : ' is-mine';
            } else if (dead && c.flag && !c.mine) {
                cls += ' is-wrong';
            } else if (c.flag) {
                cls += ' is-flag';
            }
            if (b.className !== cls) b.className = cls;
            if (b.textContent !== String(txt)) b.textContent = txt;
            b.dataset.n = c.open ? c.n : '';
        }
        $('minesLeft').textContent = L.m - flags;
        $('bbbv').textContent = started ? bbbv : '—';
        $('clicks').textContent = clicks;
        $('eff').textContent = won && clicks ? `${Math.round((100 * bbbv) / clicks)}%` : '—';
        $('progress').textContent = `${openCount} / ${W * H - L.m}`;
        const best = getBest();
        $('bestTime').textContent = best ? `${best.toFixed(2)} s` : '—';
    }

    // Hint: deduce provably safe cells from the visible numbers (single-cell and subset rules).
    function deduce() {
        const mine = new Uint8Array(W * H);
        const safe = new Uint8Array(W * H);
        let changed = true;
        let guard = 0;
        while (changed && guard < 50) {
            changed = false;
            guard += 1;
            const cons = [];
            for (let i = 0; i < W * H; i += 1) {
                const c = cells[i];
                if (!c.open || !c.n) continue;
                const unknown = [];
                let k = c.n;
                for (const j of nbr[i]) {
                    if (cells[j].open || safe[j]) continue;
                    if (mine[j]) k -= 1; else unknown.push(j);
                }
                if (!unknown.length) continue;
                if (k === 0) { unknown.forEach((j) => { if (!safe[j]) { safe[j] = 1; changed = true; } }); continue; }
                if (k === unknown.length) { unknown.forEach((j) => { if (!mine[j]) { mine[j] = 1; changed = true; } }); continue; }
                cons.push({ set: new Set(unknown), k });
            }
            if (changed) continue;
            for (const a of cons) {
                for (const b of cons) {
                    if (a === b || a.set.size >= b.set.size) continue;
                    let sub = true;
                    for (const x of a.set) if (!b.set.has(x)) { sub = false; break; }
                    if (!sub) continue;
                    const rest = [...b.set].filter((x) => !a.set.has(x));
                    const k = b.k - a.k;
                    if (k === 0) rest.forEach((j) => { if (!safe[j]) { safe[j] = 1; changed = true; } });
                    else if (k === rest.length) rest.forEach((j) => { if (!mine[j]) { mine[j] = 1; changed = true; } });
                }
            }
        }
        const out = [];
        for (let i = 0; i < W * H; i += 1) if (safe[i] && !cells[i].open && !cells[i].mine) out.push(i);
        return out;
    }

    function hint() {
        if (dead || won) return;
        btns.forEach((b) => b.classList.remove('is-hint'));
        if (!started) { $('hintText').textContent = 'Any first click is safe, and it always opens an empty area.'; return; }
        const safe = deduce();
        if (!safe.length) { $('hintText').textContent = 'No cell can be proven safe from the visible numbers. A guess is needed.'; return; }
        usedHint = true;
        safe.forEach((i) => btns[i].classList.add('is-hint'));
        $('hintText').textContent = `${safe.length} cell${safe.length > 1 ? 's are' : ' is'} provably safe (outlined).`;
    }

    function build() {
        L = LEVELS[$('level').value];
        W = L.w;
        H = L.h;
        clearInterval(timer);
        cells = Array.from({ length: W * H }, () => ({ mine: false, n: 0, open: false, flag: false, boom: false }));
        nbr = cells.map((_, i) => neighbours(i));
        started = false; dead = false; won = false; openCount = 0; elapsed = 0; clicks = 0; bbbv = 0; usedHint = false;
        $('time').textContent = '0.0';
        $('overlay').hidden = true;
        $('hintText').textContent = 'Outlines cells that logic proves to be safe.';
        boardEl.innerHTML = '';
        boardEl.style.setProperty('--w', W);
        const stage = boardEl.closest('.lab-viewport');
        const avail = Math.min(stage.clientWidth - 48, 900);
        const cell = Math.max(22, Math.min(34, Math.floor((avail - 16) / W - 2)));
        boardEl.style.setProperty('--cell', `${cell}px`);
        btns = cells.map((_, i) => {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'ms-cell';
            b.setAttribute('aria-label', `Row ${Math.floor(i / W) + 1}, column ${(i % W) + 1}`);
            boardEl.appendChild(b);
            return b;
        });
        render();
    }

    // ---------------- input ----------------
    let longPress = 0;
    let longFired = false;
    boardEl.addEventListener('contextmenu', (e) => e.preventDefault());
    boardEl.addEventListener('pointerdown', (e) => {
        const i = btns.indexOf(e.target.closest('.ms-cell'));
        if (i < 0) return;
        longFired = false;
        if (e.pointerType !== 'mouse') {
            longPress = setTimeout(() => { longFired = true; toggleFlag(i); }, 380);
        }
        if (e.button === 2) { toggleFlag(i); longFired = true; }
        if (e.button === 1) { e.preventDefault(); chord(i); longFired = true; }
    });
    boardEl.addEventListener('pointerup', (e) => {
        clearTimeout(longPress);
        const i = btns.indexOf(e.target.closest('.ms-cell'));
        if (i < 0 || longFired || e.button !== 0) return;
        if (flagMode && !cells[i].open) toggleFlag(i); else reveal(i);
    });
    boardEl.addEventListener('pointerleave', () => clearTimeout(longPress));
    boardEl.addEventListener('keydown', (e) => {
        const i = btns.indexOf(document.activeElement);
        if (i < 0) return;
        const r = Math.floor(i / W);
        const c = i % W;
        let j = -1;
        if (e.key === 'ArrowLeft' && c > 0) j = i - 1;
        if (e.key === 'ArrowRight' && c < W - 1) j = i + 1;
        if (e.key === 'ArrowUp' && r > 0) j = i - W;
        if (e.key === 'ArrowDown' && r < H - 1) j = i + W;
        if (j >= 0) { e.preventDefault(); btns[j].focus(); }
        if (e.key === 'f' || e.key === 'F') { e.preventDefault(); toggleFlag(i); }
        if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); reveal(i); }
    });
    $('level').addEventListener('change', build);
    $('newGame').addEventListener('click', build);
    $('ovNew').addEventListener('click', build);
    $('hint').addEventListener('click', hint);
    $('flagMode').addEventListener('click', () => {
        flagMode = !flagMode;
        $('flagMode').setAttribute('aria-pressed', String(flagMode));
    });
    window.addEventListener('keydown', (e) => { if ((e.key === 'n' || e.key === 'N') && !e.target.closest('input, select')) build(); });

    build();
})();
