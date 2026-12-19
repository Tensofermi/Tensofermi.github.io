// Snake on six surfaces obtained by gluing the edges of a square: plane, cylinder, Möbius strip,
// torus, Klein bottle and real projective plane. Tracks the snake's handedness on non-orientable surfaces.
(() => {
    'use strict';
    const $ = (id) => document.getElementById(id);

    const SURF = {
        plane: { x: 'wall', y: 'wall', name: 'Square with walls', chi: 1, orient: 'yes', bdry: '1 circle', word: '—' },
        cylinder: { x: 'wrap', y: 'wall', name: 'Cylinder', chi: 0, orient: 'yes', bdry: '2 circles', word: 'a b a⁻¹ c' },
        mobius: { x: 'twist', y: 'wall', name: 'Möbius strip', chi: 0, orient: 'no', bdry: '1 circle', word: 'a b a c' },
        torus: { x: 'wrap', y: 'wrap', name: 'Torus', chi: 0, orient: 'yes', bdry: 'none', word: 'a b a⁻¹ b⁻¹' },
        klein: { x: 'wrap', y: 'twist', name: 'Klein bottle', chi: 0, orient: 'no', bdry: 'none', word: 'a b a⁻¹ b' },
        rp2: { x: 'twist', y: 'twist', name: 'Projective plane', chi: 1, orient: 'no', bdry: 'none', word: 'a b a b' },
    };
    const SPEED = { relaxed: 150, normal: 110, fast: 78 };
    const OPP = { up: 'down', down: 'up', left: 'right', right: 'left' };
    const VEC = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };

    const cv = $('board');
    const unf = $('unfold');
    let N = 20;
    let S = SURF.torus;
    let surfKey = 'torus';
    let snake = [];
    let dir = 'right';
    let queue = [];
    let food = null;
    let score = 0;
    let crossings = 0;
    let mirrored = false;
    let state = 'ready'; // ready | running | paused | over
    let timer = 0;
    let lastEvent = '';

    const bestKey = () => `featured-snake-best-${surfKey}-${N}`;
    const getBest = () => { try { return Number(localStorage.getItem(bestKey())) || 0; } catch { return 0; } };

    function reset() {
        clearInterval(timer);
        surfKey = $('surface').value;
        S = SURF[surfKey];
        N = Number($('size').value);
        const y = Math.floor(N / 2);
        snake = [{ x: 5, y }, { x: 4, y }, { x: 3, y }];
        dir = 'right';
        queue = [];
        score = 0;
        crossings = 0;
        mirrored = false;
        lastEvent = '';
        placeFood();
        state = 'ready';
        overlay('Topological Snake', `${S.name}. Press Space or Start; steer with the arrow keys, WASD or swipe.`, 'Start');
        info();
        draw();
    }

    function placeFood() {
        const taken = new Set(snake.map((p) => p.y * N + p.x));
        const free = [];
        for (let i = 0; i < N * N; i += 1) if (!taken.has(i)) free.push(i);
        const i = free[Math.floor(Math.random() * free.length)];
        food = { x: i % N, y: Math.floor(i / N) };
    }

    function start() {
        if (state === 'over') reset();
        if (state === 'running') return;
        state = 'running';
        $('overlay').hidden = true;
        clearInterval(timer);
        timer = setInterval(step, SPEED[$('speed').value]);
        $('pause').disabled = false;
    }

    function pause() {
        if (state !== 'running') { if (state === 'paused') start(); return; }
        state = 'paused';
        clearInterval(timer);
        overlay('Paused', 'Press Space to continue.', 'Resume');
    }

    function overlay(title, text, btn) {
        $('ovTitle').textContent = title;
        $('ovText').textContent = text;
        $('ovStart').textContent = btn;
        $('overlay').hidden = false;
    }

    function step() {
        while (queue.length) {
            const d = queue.shift();
            if (d !== OPP[dir] && d !== dir) { dir = d; break; }
        }
        const [dx, dy] = VEC[dir];
        const head = snake[0];
        let x = head.x + dx;
        let y = head.y + dy;
        let flip = false;
        let crossed = '';
        if (x < 0 || x >= N) {
            if (S.x === 'wall') return die('Hit the left or right wall.');
            x = (x + N) % N;
            crossed = S.x === 'twist' ? 'twisted side edge' : 'side edge';
            if (S.x === 'twist') { y = N - 1 - y; flip = true; }
        }
        if (y < 0 || y >= N) {
            if (S.y === 'wall') return die('Hit the top or bottom wall.');
            y = (y + N) % N;
            crossed = S.y === 'twist' ? 'twisted top/bottom edge' : 'top/bottom edge';
            if (S.y === 'twist') { x = N - 1 - x; flip = true; }
        }
        const grow = x === food.x && y === food.y;
        const body = grow ? snake : snake.slice(0, -1);
        if (body.some((p) => p.x === x && p.y === y)) return die('Ran into its own body.');
        snake.unshift({ x, y, flip });
        if (crossed) {
            crossings += 1;
            if (flip) mirrored = !mirrored;
            lastEvent = flip ? `Crossed a ${crossed}: the snake is now ${mirrored ? 'mirrored' : 'back to its original handedness'}.` : `Crossed a ${crossed}.`;
        }
        if (grow) {
            score += 1;
            if (snake.length === N * N) return die('The snake fills the whole surface.', true);
            placeFood();
        } else {
            snake.pop();
        }
        info();
        draw();
    }

    function die(reason, perfect = false) {
        clearInterval(timer);
        state = 'over';
        const best = getBest();
        if (score > best) { try { localStorage.setItem(bestKey(), String(score)); } catch { /* storage unavailable */ } }
        overlay(perfect ? 'Perfect game' : 'Game over', `${reason} Score ${score}${score > best ? ' · new best' : ''}.`, 'Play again');
        $('pause').disabled = true;
        info();
        draw();
    }

    function info() {
        $('score').textContent = score;
        $('best').textContent = Math.max(getBest(), score);
        $('length').textContent = snake.length;
        $('crossings').textContent = crossings;
        const hand = $('hand');
        hand.textContent = S.orient === 'yes' ? 'always original' : mirrored ? 'mirrored' : 'original';
        hand.classList.toggle('is-on', mirrored);
        $('event').textContent = lastEvent || 'Cross a glued edge to see what happens.';
        $('sName').textContent = S.name;
        $('sWord').textContent = S.word;
        $('sChi').textContent = S.chi;
        $('sOrient').textContent = S.orient;
        $('sBdry').textContent = S.bdry;
        const n = N - 1;
        const rule = (axis) => {
            const kind = S[axis];
            if (axis === 'x') {
                if (kind === 'wall') return [['Left / right edge', 'wall']];
                if (kind === 'wrap') return [['(−1, y)', `→ (${n}, y)`], [`(${N}, y)`, '→ (0, y)']];
                return [['(−1, y)', `→ (${n}, ${n} − y)`], [`(${N}, y)`, `→ (0, ${n} − y)`]];
            }
            if (kind === 'wall') return [['Top / bottom edge', 'wall']];
            if (kind === 'wrap') return [['(x, −1)', `→ (x, ${n})`], [`(x, ${N})`, '→ (x, 0)']];
            return [['(x, −1)', `→ (${n} − x, ${n})`], [`(x, ${N})`, `→ (${n} − x, 0)`]];
        };
        const rows = [...rule('x'), ...rule('y')];
        const html = rows.map(([a, b]) => `<dt>${a}</dt><dd>${b}</dd>`).join('');
        if ($('rules').innerHTML !== html) $('rules').innerHTML = html;
    }

    // ---------------- drawing ----------------
    const COLORS = { bg: '#0f1a2c', grid: 'rgba(148,179,224,0.07)', a: '#6aa8ff', b: '#ffcf5c', wall: 'rgba(255,107,107,0.75)' };

    function arrow(ctx, x0, y0, x1, y1, color, heads) {
        ctx.strokeStyle = color;
        ctx.fillStyle = color;
        ctx.lineWidth = 3;
        ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
        const ang = Math.atan2(y1 - y0, x1 - x0);
        const mx = (x0 + x1) / 2;
        const my = (y0 + y1) / 2;
        for (let k = 0; k < heads; k += 1) {
            const off = (k - (heads - 1) / 2) * 12;
            const cx = mx + Math.cos(ang) * off;
            const cy = my + Math.sin(ang) * off;
            ctx.beginPath();
            ctx.moveTo(cx + Math.cos(ang) * 7, cy + Math.sin(ang) * 7);
            ctx.lineTo(cx + Math.cos(ang + 2.5) * 8, cy + Math.sin(ang + 2.5) * 8);
            ctx.lineTo(cx + Math.cos(ang - 2.5) * 8, cy + Math.sin(ang - 2.5) * 8);
            ctx.closePath();
            ctx.fill();
        }
    }

    function drawEdges(ctx, x0, y0, side) {
        const x1 = x0 + side;
        const y1 = y0 + side;
        const g = 9;
        // side edges (pair a)
        if (S.x === 'wall') {
            ctx.strokeStyle = COLORS.wall; ctx.lineWidth = 4;
            ctx.beginPath(); ctx.moveTo(x0 - g, y0); ctx.lineTo(x0 - g, y1); ctx.moveTo(x1 + g, y0); ctx.lineTo(x1 + g, y1); ctx.stroke();
        } else {
            arrow(ctx, x0 - g, y1, x0 - g, y0, COLORS.a, 1);
            if (S.x === 'twist') arrow(ctx, x1 + g, y0, x1 + g, y1, COLORS.a, 1); else arrow(ctx, x1 + g, y1, x1 + g, y0, COLORS.a, 1);
        }
        // top and bottom edges (pair b)
        if (S.y === 'wall') {
            ctx.strokeStyle = COLORS.wall; ctx.lineWidth = 4;
            ctx.beginPath(); ctx.moveTo(x0, y0 - g); ctx.lineTo(x1, y0 - g); ctx.moveTo(x0, y1 + g); ctx.lineTo(x1, y1 + g); ctx.stroke();
        } else {
            arrow(ctx, x0, y1 + g, x1, y1 + g, COLORS.b, 2);
            if (S.y === 'twist') arrow(ctx, x1, y0 - g, x0, y0 - g, COLORS.b, 2); else arrow(ctx, x0, y0 - g, x1, y0 - g, COLORS.b, 2);
        }
    }

    function drawBoard(ctx, x0, y0, side, opts = {}) {
        const c = side / N;
        const fx = opts.fx ? (x) => N - 1 - x : (x) => x;
        const fy = opts.fy ? (y) => N - 1 - y : (y) => y;
        ctx.fillStyle = COLORS.bg;
        ctx.fillRect(x0, y0, side, side);
        if (opts.grid !== false) {
            ctx.strokeStyle = COLORS.grid;
            ctx.lineWidth = 1;
            ctx.beginPath();
            for (let i = 1; i < N; i += 1) {
                ctx.moveTo(x0 + i * c, y0); ctx.lineTo(x0 + i * c, y0 + side);
                ctx.moveTo(x0, y0 + i * c); ctx.lineTo(x0 + side, y0 + i * c);
            }
            ctx.stroke();
        }
        // food
        const fxp = x0 + (fx(food.x) + 0.5) * c;
        const fyp = y0 + (fy(food.y) + 0.5) * c;
        ctx.fillStyle = 'rgba(255, 176, 64, 0.18)';
        ctx.beginPath(); ctx.arc(fxp, fyp, c * 0.62, 0, 2 * Math.PI); ctx.fill();
        ctx.fillStyle = '#ffb547';
        ctx.beginPath(); ctx.arc(fxp, fyp, c * 0.34, 0, 2 * Math.PI); ctx.fill();
        // snake body: segments joined unless the step crossed an edge
        const L = snake.length;
        const pad = Math.max(1, c * 0.12);
        for (let k = L - 1; k >= 0; k -= 1) {
            const p = snake[k];
            const t = L > 1 ? k / (L - 1) : 0;
            const light = 62 - t * 26;
            ctx.fillStyle = `hsl(${158 - t * 20}, 62%, ${light}%)`;
            const px = x0 + fx(p.x) * c;
            const py = y0 + fy(p.y) * c;
            ctx.beginPath();
            ctx.roundRect(px + pad, py + pad, c - 2 * pad, c - 2 * pad, c * 0.28);
            ctx.fill();
            if (k > 0) {
                const q = snake[k - 1];
                const adjacent = Math.abs(q.x - p.x) + Math.abs(q.y - p.y) === 1;
                if (adjacent) {
                    const qx = x0 + fx(q.x) * c;
                    const qy = y0 + fy(q.y) * c;
                    ctx.fillRect(Math.min(px, qx) + pad, Math.min(py, qy) + pad, Math.abs(px - qx) + c - 2 * pad, Math.abs(py - qy) + c - 2 * pad);
                }
            }
        }
        // head
        const h = snake[0];
        const hx = x0 + (fx(h.x) + 0.5) * c;
        const hy = y0 + (fy(h.y) + 0.5) * c;
        let [dx, dy] = VEC[dir];
        if (opts.fx) dx = -dx;
        if (opts.fy) dy = -dy;
        ctx.fillStyle = '#0f1a2c';
        for (const s of [-1, 1]) {
            const ex = hx + dx * c * 0.16 + -dy * s * c * 0.18;
            const ey = hy + dy * c * 0.16 + dx * s * c * 0.18;
            ctx.beginPath(); ctx.arc(ex, ey, Math.max(1.2, c * 0.08), 0, 2 * Math.PI); ctx.fill();
        }
        if (opts.dim) {
            ctx.fillStyle = 'rgba(7, 13, 24, 0.55)';
            ctx.fillRect(x0, y0, side, side);
        }
    }

    function draw() {
        const { ctx, W, H } = LabPlot.fit(cv);
        ctx.clearRect(0, 0, W, H);
        const m = 26;
        const side = Math.min(W, H) - 2 * m;
        if (side < 40) return;
        const x0 = (W - side) / 2;
        const y0 = (H - side) / 2;
        drawBoard(ctx, x0, y0, side);
        drawEdges(ctx, x0, y0, side);
        drawUnfold();
    }

    function drawUnfold() {
        const { ctx, W, H } = LabPlot.fit(unf);
        ctx.clearRect(0, 0, W, H);
        const side = Math.min(W, H) / 3;
        if (side < 10) return;
        const ox = (W - 3 * side) / 2;
        const oy = (H - 3 * side) / 2;
        for (let j = -1; j <= 1; j += 1) {
            for (let i = -1; i <= 1; i += 1) {
                const x = ox + (i + 1) * side;
                const y = oy + (j + 1) * side;
                if ((i && S.x === 'wall') || (j && S.y === 'wall')) {
                    ctx.strokeStyle = 'rgba(148,179,224,0.12)';
                    ctx.setLineDash([4, 4]);
                    ctx.strokeRect(x + 2, y + 2, side - 4, side - 4);
                    ctx.setLineDash([]);
                    continue;
                }
                const fy = S.x === 'twist' && i !== 0;
                const fx = S.y === 'twist' && j !== 0;
                drawBoard(ctx, x, y, side, { fx, fy, grid: false, dim: i !== 0 || j !== 0 });
                ctx.strokeStyle = i || j ? 'rgba(148,179,224,0.18)' : 'rgba(255,255,255,0.55)';
                ctx.lineWidth = i || j ? 1 : 2;
                ctx.strokeRect(x + 0.5, y + 0.5, side - 1, side - 1);
            }
        }
    }

    // ---------------- input ----------------
    const KEY = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', w: 'up', s: 'down', a: 'left', d: 'right' };
    function push(d) {
        if (state === 'ready') start();
        if (state !== 'running') return;
        if (queue.length < 3) queue.push(d);
    }
    window.addEventListener('keydown', (e) => {
        if (e.target.closest('input, select, textarea')) return;
        if (e.key === ' ') { e.preventDefault(); if (state === 'running') pause(); else start(); return; }
        const d = KEY[e.key] || KEY[e.key.toLowerCase()];
        if (!d) return;
        e.preventDefault();
        push(d);
    });
    let g = null;
    cv.addEventListener('pointerdown', (e) => { g = { x: e.clientX, y: e.clientY }; });
    cv.addEventListener('pointerup', (e) => {
        if (!g) return;
        const dx = e.clientX - g.x;
        const dy = e.clientY - g.y;
        g = null;
        if (Math.max(Math.abs(dx), Math.abs(dy)) < 20) return;
        push(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up'));
    });
    document.querySelectorAll('.dpad [data-dir]').forEach((b) => b.addEventListener('click', () => push(b.dataset.dir)));
    $('start').addEventListener('click', start);
    $('ovStart').addEventListener('click', start);
    $('pause').addEventListener('click', pause);
    $('surface').addEventListener('change', reset);
    $('size').addEventListener('change', reset);
    $('speed').addEventListener('change', () => { if (state === 'running') { clearInterval(timer); timer = setInterval(step, SPEED[$('speed').value]); } });
    new ResizeObserver(draw).observe(cv);
    window.addEventListener('site-theme-change', draw);

    reset();
})();
