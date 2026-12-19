// Tic-tac-toe solved by full minimax (memoised over all 5,478 reachable positions).
// AI levels, two-player mode, and an optional overlay with the exact value of every move.
(() => {
    'use strict';
    const $ = (id) => document.getElementById(id);
    const LINES = [[0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6]];
    const X_SVG = '<svg viewBox="0 0 100 100" fill="none" stroke-width="11" stroke-linecap="round" class="t-x"><path d="M22 22 78 78M78 22 22 78"/></svg>';
    const O_SVG = '<svg viewBox="0 0 100 100" fill="none" stroke-width="11" class="t-o"><circle cx="50" cy="50" r="29"/></svg>';

    let board = Array(9).fill('');
    let turn = 'X';
    let last = -1;
    let over = false;
    let thinking = 0;
    const tally = { X: 0, O: 0, draw: 0 };
    const memo = new Map();

    const keyOf = (b) => b.map((c) => c || '.').join('');

    function winner(b) {
        for (const l of LINES) if (b[l[0]] && b[l[0]] === b[l[1]] && b[l[0]] === b[l[2]]) return { who: b[l[0]], line: l };
        return b.every(Boolean) ? { who: 'draw', line: [] } : null;
    }

    // value from the point of view of the player to move: +(10 - plies) win, 0 draw, -(10 - plies) loss
    function solve(b, player) {
        const key = keyOf(b) + player;
        if (memo.has(key)) return memo.get(key);
        const w = winner(b);
        let v;
        if (w) {
            v = w.who === 'draw' ? 0 : -10; // the previous player just won
        } else {
            v = -Infinity;
            const other = player === 'X' ? 'O' : 'X';
            for (let i = 0; i < 9; i += 1) {
                if (b[i]) continue;
                b[i] = player;
                const s = -solve(b, other);
                b[i] = '';
                const shaped = s > 0 ? s - 1 : s < 0 ? s + 1 : 0; // prefer faster wins, slower losses
                if (shaped > v) v = shaped;
            }
        }
        memo.set(key, v);
        return v;
    }

    function moveValues(b, player) {
        const other = player === 'X' ? 'O' : 'X';
        const out = [];
        for (let i = 0; i < 9; i += 1) {
            if (b[i]) continue;
            b[i] = player;
            const s = -solve(b, other);
            b[i] = '';
            out.push({ i, v: s > 0 ? s - 1 : s < 0 ? s + 1 : 0 });
        }
        return out;
    }

    function aiMove() {
        const level = $('level').value;
        const vals = moveValues(board, turn);
        if (!vals.length) return -1;
        const best = Math.max(...vals.map((m) => m.v));
        const pick = (arr) => arr[Math.floor(Math.random() * arr.length)].i;
        if (level === 'easy') return Math.random() < 0.25 ? pick(vals.filter((m) => m.v === best)) : pick(vals);
        if (level === 'medium') {
            // takes an immediate win, blocks an immediate loss, otherwise plays at random
            const win = vals.filter((m) => m.v === 9);
            if (win.length) return pick(win);
            const other = turn === 'X' ? 'O' : 'X';
            for (const m of vals) {
                board[m.i] = other;
                const threat = winner(board)?.who === other;
                board[m.i] = '';
                if (threat) return m.i;
            }
            return Math.random() < 0.5 ? pick(vals.filter((m) => m.v === best)) : pick(vals);
        }
        return pick(vals.filter((m) => m.v === best));
    }

    function label(v) {
        if (v > 0) { const plies = 10 - v; return { k: 'win', t: `Win in ${Math.ceil(plies / 2)}` }; }
        if (v < 0) { const plies = 10 + v; return { k: 'loss', t: `Loss in ${Math.ceil(plies / 2)}` }; }
        return { k: 'draw', t: 'Draw' };
    }

    function humanSide() {
        return $('mode').value === 'two' ? null : $('side').value;
    }

    function render() {
        const w = winner(board);
        const cells = document.querySelectorAll('.t-cell');
        const showEval = $('analysis').getAttribute('aria-pressed') === 'true' && !over;
        const vals = showEval ? new Map(moveValues(board, turn).map((m) => [m.i, m.v])) : null;
        cells.forEach((el, i) => {
            const mark = board[i];
            el.innerHTML = mark === 'X' ? X_SVG : mark === 'O' ? O_SVG : '';
            if (mark) el.dataset.mark = mark; else delete el.dataset.mark;
            el.classList.toggle('is-win', !!(w && w.line.includes(i)));
            el.classList.toggle('is-last', i === last);
            el.setAttribute('aria-label', `Square ${i + 1}: ${mark || 'empty'}`);
            if (vals && vals.has(i)) {
                const { k, t } = label(vals.get(i));
                const tag = document.createElement('span');
                tag.className = 't-eval';
                tag.dataset.v = k;
                tag.textContent = t;
                el.appendChild(tag);
            }
        });
        $('tX').textContent = tally.X;
        $('tO').textContent = tally.O;
        $('tD').textContent = tally.draw;
        const status = $('status');
        if (w) status.textContent = w.who === 'draw' ? 'Draw.' : `${w.who} wins.`;
        else if (humanSide() && turn !== humanSide()) status.textContent = `${turn} (computer) is thinking…`;
        else status.textContent = `${turn} to move.`;
        // position value for the side to move
        const v = w ? null : solve(board.slice(), turn);
        $('posValue').textContent = w ? '—' : v > 0 ? `${turn} wins with best play` : v < 0 ? `${turn} loses with best play` : 'Draw with best play';
        $('moveNo').textContent = board.filter(Boolean).length;
    }

    function play(i) {
        if (over || board[i]) return;
        board[i] = turn;
        last = i;
        const w = winner(board);
        if (w) {
            over = true;
            tally[w.who === 'draw' ? 'draw' : w.who] += 1;
        } else {
            turn = turn === 'X' ? 'O' : 'X';
        }
        render();
        maybeAI();
    }

    function maybeAI() {
        const h = humanSide();
        if (over || !h || turn === h) return;
        clearTimeout(thinking);
        thinking = setTimeout(() => play(aiMove()), 380);
    }

    function reset() {
        clearTimeout(thinking);
        board = Array(9).fill('');
        turn = 'X';
        last = -1;
        over = false;
        $('sideField').hidden = $('mode').value === 'two';
        $('levelField').hidden = $('mode').value === 'two';
        render();
        maybeAI();
    }

    document.querySelectorAll('.t-cell').forEach((el, i) => el.addEventListener('click', () => {
        const h = humanSide();
        if (h && turn !== h) return;
        play(i);
    }));
    $('newGame').addEventListener('click', reset);
    $('mode').addEventListener('change', reset);
    $('side').addEventListener('change', reset);
    $('level').addEventListener('change', reset);
    $('resetScore').addEventListener('click', () => { tally.X = 0; tally.O = 0; tally.draw = 0; render(); });
    $('analysis').addEventListener('click', () => {
        const on = $('analysis').getAttribute('aria-pressed') !== 'true';
        $('analysis').setAttribute('aria-pressed', String(on));
        render();
    });
    window.addEventListener('keydown', (e) => {
        if (e.target.closest('input, select')) return;
        const k = Number(e.key);
        if (k >= 1 && k <= 9) document.querySelectorAll('.t-cell')[k - 1].click();
    });

    // count reachable positions once, for the about box
    const seen = new Set();
    (function walk(b, p) {
        const key = keyOf(b);
        if (seen.has(key)) return;
        seen.add(key);
        if (winner(b)) return;
        for (let i = 0; i < 9; i += 1) if (!b[i]) { b[i] = p; walk(b, p === 'X' ? 'O' : 'X'); b[i] = ''; }
    })(Array(9).fill(''), 'X');
    $('posCount').textContent = seen.size.toLocaleString('en');

    reset();
})();
