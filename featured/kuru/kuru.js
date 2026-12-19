// Kuru Kuru: a counter with voice lines and Herta running across the stage.
// Based on duiqt/herta_kuru; animation art by @Seseren_kr.
(() => {
    'use strict';
    const $ = (id) => document.getElementById(id);
    const VOICES = {
        ja: { name: 'Japanese', files: ['kuru1.mp3', 'kuru2.mp3', 'kuruto.mp3'], card: 'card_ja.jpg' },
        en: { name: 'English', files: ['en_1.mp3', 'en_2.mp3', 'en_3.mp3'], card: 'card_en.jpg' },
        cn: { name: 'Chinese', files: ['gululu.mp3', 'gururu.mp3', '转圈圈.mp3', '转圈圈咯.mp3', '要坏掉了.mp3'], card: 'card_cn.jpg' },
        kr: { name: 'Korean', files: ['kr_1.mp3', 'kr_2.mp3', 'kr_3.mp3'], card: 'card_kr.jpg' },
    };
    const ROLES = {
        'main-dev': 'Main developer',
        'code-contributor': 'Code',
        artist: 'Artist',
        localization: 'Localisation',
        'localization:Korean': 'Korean localisation',
        'localization:Japanese': 'Japanese localisation',
        'localization:Indonesian': 'Indonesian localisation',
        inspiration: 'Inspiration',
    };
    const stage = $('stage');
    const store = (k, v) => { try { localStorage.setItem(k, String(v)); } catch { /* storage unavailable */ } };
    const load = (k, d) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } };

    let total = Number(load('count-v2', 0)) || 0;
    let session = 0;
    let voice = load('volang', 'ja');
    if (!VOICES[voice]) voice = 'ja';
    let speed = Number(load('speed', 20)) || 20;
    let randomSpeed = load('random', 'off') === 'on';
    let volume = Number(load('kuru-volume', 0.8));
    let firstSquish = true;
    let combo = 0;
    let bestCombo = Number(load('kuru-best-combo', 0)) || 0;
    let lastClick = 0;
    const clicks = [];
    const runners = new Set();
    let raf = 0;

    // ---------------- sound ----------------
    function playVoice() {
        const files = VOICES[voice].files;
        let f;
        if (firstSquish) { f = files[0]; firstSquish = false; }
        else if (voice === 'ja') f = files[1 + Math.floor(Math.random() * 2)];
        else f = files[Math.floor(Math.random() * files.length)];
        const a = new Audio(`static/audio/${voice}/${f}`);
        a.volume = volume;
        a.play().catch(() => { /* blocked or unavailable */ });
    }

    // ---------------- runners ----------------
    function spawn() {
        const img = document.createElement('img');
        img.src = `static/img/hertaa${1 + Math.floor(Math.random() * 2)}.gif`;
        img.alt = '';
        img.className = 'kuru-runner';
        const H = stage.clientHeight;
        const size = Math.max(150, Math.min(H * 0.46, 250));
        img.style.width = `${size}px`;
        img.style.top = `${H - size - 10 - Math.random() * 16}px`;
        stage.appendChild(img);
        const W = stage.clientWidth;
        // px per second: the original page moved W / (100 - speed) px every 12 ms
        let v = speed;
        if (randomSpeed) v = 20 + Math.random() * 50;
        const pps = (W / Math.max(5, 100 - v)) * (1000 / 12) * 0.55;
        runners.add({ img, x: W, size, pps });
        if (!raf) { last = performance.now(); raf = requestAnimationFrame(tick); }
    }

    let last = 0;
    function tick(t) {
        const dt = Math.min(0.05, (t - last) / 1000);
        last = t;
        for (const r of runners) {
            r.x -= r.pps * dt;
            r.img.style.transform = `translateX(${r.x}px)`;
            if (r.x < -r.size) { r.img.remove(); runners.delete(r); }
        }
        $('onStage').textContent = runners.size;
        raf = runners.size ? requestAnimationFrame(tick) : 0;
    }

    // ---------------- counting ----------------
    function kuru(e) {
        const now = performance.now();
        total += 1;
        session += 1;
        combo = now - lastClick < 1000 ? combo + 1 : 1;
        lastClick = now;
        if (combo > bestCombo) { bestCombo = combo; store('kuru-best-combo', bestCombo); }
        clicks.push(now);
        store('count-v2', total);
        playVoice();
        spawn();
        ripple(e);
        render();
    }

    function ripple(e) {
        const btn = $('kuru');
        const r = btn.getBoundingClientRect();
        const s = document.createElement('span');
        s.className = 'kuru-ripple';
        const x = e && e.clientX ? e.clientX - r.left : r.width / 2;
        const y = e && e.clientY ? e.clientY - r.top : r.height / 2;
        s.style.left = `${x}px`;
        s.style.top = `${y}px`;
        btn.appendChild(s);
        setTimeout(() => s.remove(), 450);
    }

    function render() {
        $('total').textContent = total.toLocaleString('en');
        $('session').textContent = session.toLocaleString('en');
        $('combo').textContent = combo;
        $('bestCombo').textContent = bestCombo;
    }

    // clicks per second over the last 60 s
    const history = new Array(60).fill(0);
    function sample() {
        const now = performance.now();
        while (clicks.length && clicks[0] < now - 1000) clicks.shift();
        history.push(clicks.length);
        history.shift();
        $('rate').textContent = `${clicks.length} / s`;
        if (now - lastClick > 1000) { combo = 0; $('combo').textContent = 0; }
        drawRate();
    }

    function drawRate() {
        LabPlot.draw($('ratePlot'), {
            x: { min: -60, max: 0, label: 'seconds ago' },
            y: { min: 0, max: Math.max(5, ...history) + 1, label: 'clicks per second' },
            series: [{ data: history.map((v, i) => [i - 59, v]), kind: 'step', label: 'clicks / s' }],
        });
    }

    // ---------------- settings ----------------
    function setVoice(v) {
        voice = v;
        firstSquish = true;
        store('volang', v);
        document.querySelectorAll('[data-voice]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.voice === v)));
        $('card').src = `static/img/${VOICES[v].card}`;
        $('card').alt = `Herta Kuru card, ${VOICES[v].name} edition`;
    }

    document.querySelectorAll('[data-voice]').forEach((b) => b.addEventListener('click', () => setVoice(b.dataset.voice)));
    $('kuru').addEventListener('click', kuru);
    $('speed').value = speed;
    $('speedV').textContent = speed;
    $('speed').addEventListener('input', (e) => { speed = Number(e.target.value); $('speedV').textContent = speed; store('speed', speed); });
    $('randomSpeed').setAttribute('aria-pressed', String(randomSpeed));
    $('randomSpeed').addEventListener('click', () => {
        randomSpeed = !randomSpeed;
        store('random', randomSpeed ? 'on' : 'off');
        $('randomSpeed').setAttribute('aria-pressed', String(randomSpeed));
    });
    $('volume').value = volume;
    $('volume').addEventListener('input', (e) => { volume = Number(e.target.value); store('kuru-volume', volume); });
    $('reset').addEventListener('click', () => {
        if (!window.confirm('Reset the all-time count in this browser?')) return;
        total = 0;
        store('count-v2', 0);
        render();
    });
    window.addEventListener('keydown', (e) => {
        if (e.repeat || e.target.closest('input, select, textarea, button')) return;
        if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); kuru(); }
    });
    window.addEventListener('site-theme-change', drawRate);

    // ---------------- credits ----------------
    fetch('static/credits/list.json')
        .then((r) => r.json())
        .then((data) => {
            const box = $('credits');
            for (const c of data.contributors) {
                const sm = c.socialmedia || {};
                let href = '';
                if (sm.github) href = `https://github.com/${sm.github}`;
                else if (sm.twitter) href = `https://x.com/${sm.twitter}`;
                else if (sm.bilibili) href = `https://space.bilibili.com/${sm.bilibili.uid}`;
                const el = document.createElement(href ? 'a' : 'div');
                el.className = 'kuru-credit';
                if (href) { el.href = href; el.target = '_blank'; el.rel = 'noopener'; }
                const local = c.icon && c.icon.startsWith('images/');
                const label = c.name || c.username;
                el.innerHTML = `${local ? `<img src="static/credits/${c.icon}" alt="" loading="lazy">` : `<span class="kuru-initial">${label.slice(0, 1)}</span>`}
                    <span><strong></strong><small>${ROLES[c.thing] || c.thing}</small></span>`;
                el.querySelector('strong').textContent = label;
                box.appendChild(el);
            }
        })
        .catch(() => { $('credits').textContent = 'The credits list could not be loaded.'; });

    setVoice(voice);
    render();
    drawRate();
    setInterval(sample, 1000);
})();
