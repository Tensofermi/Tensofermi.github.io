// Palette Lab: five-role palettes previewed on a small interface, with OKLCH editing, a WCAG contrast
// matrix, colour-vision simulation and CSS / JSON export.
(() => {
    'use strict';
    const C = window.ColorMath;
    const $ = (id) => document.getElementById(id);
    const ROLES = ['Base', 'Accent', 'Highlight', 'Contrast', 'Surface'];

    const PRESETS = [
        { id: 'maple-red', group: 'Lipstick shades', name: 'Maple Red', text: 'Red-brown and rose: warm, steady, a little vintage.', colors: ['#A63A50', '#E2A9B1', '#F7D6D9', '#311724', '#D27B74'] },
        { id: 'rose-bean', group: 'Lipstick shades', name: 'Dusty Rose', text: 'Muted rose and cocoa: soft and easy for everyday use.', colors: ['#A35E68', '#E5C5C5', '#F5E8E3', '#5A343D', '#C8897E'] },
        { id: 'chili-brick', group: 'Lipstick shades', name: 'Chili Brick', text: 'Brick orange and chili red: editorial, like an old magazine.', colors: ['#B84832', '#F0B18D', '#F9E1CF', '#542014', '#D46F48'] },
        { id: 'plum-wine', group: 'Lipstick shades', name: 'Plum Wine', text: 'Deep plum and berry: cooler and more dramatic.', colors: ['#7A2848', '#D7A1B9', '#F2D9E6', '#2B1020', '#A55F84'] },
        { id: 'furina', group: 'Genshin Impact characters', name: 'Furina', text: 'High-contrast blue, white and navy: crisp, cool, theatrical.', colors: ['#4F9EDB', '#EAF5FF', '#B8DFFF', '#0D2745', '#7CC2E8'] },
        { id: 'raiden', group: 'Genshin Impact characters', name: 'Raiden Shogun', text: 'Electric violet, pale lavender and deep shadow: sharp and lacquered.', colors: ['#7A58C1', '#E3D9FF', '#C9B2FF', '#25153F', '#9D7BE3'] },
        { id: 'nahida', group: 'Genshin Impact characters', name: 'Nahida', text: 'Leaf green and ivory: light, airy and gentle.', colors: ['#7ABF72', '#F3F7DD', '#D3E8A8', '#314525', '#A6D28D'] },
        { id: 'zhongli', group: 'Genshin Impact characters', name: 'Zhongli', text: 'Stone gold and dark brown: restrained, solid, architectural.', colors: ['#B78A3B', '#E7D4A1', '#F5EAD1', '#2C2118', '#8E6A38'] },
    ];

    let edits = {};
    try { edits = JSON.parse(localStorage.getItem('featured-palette-edits') || '{}'); } catch { edits = {}; }
    let active = PRESETS[0].id;
    let role = 0;
    let vision = 'none';
    let fmt = 'css';

    const preset = () => PRESETS.find((p) => p.id === active);
    const colors = () => (edits[active] || preset().colors).map((h) => C.hexToRgb(h));
    function save(list) {
        edits[active] = list.map(C.rgbToHex);
        try { localStorage.setItem('featured-palette-edits', JSON.stringify(edits)); } catch { /* storage unavailable */ }
    }

    function buildPresets() {
        const box = $('presets');
        box.innerHTML = '';
        let group = '';
        for (const p of PRESETS) {
            if (p.group !== group) {
                group = p.group;
                const h = document.createElement('h3');
                h.textContent = group;
                box.appendChild(h);
            }
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'pl-preset';
            b.dataset.id = p.id;
            b.innerHTML = `<span>${p.name}</span><span class="pl-mini">${p.colors.map((c) => `<i style="background:${c}"></i>`).join('')}</span>`;
            b.addEventListener('click', () => { active = p.id; render(); });
            box.appendChild(b);
        }
    }

    function buildRoles() {
        const box = $('roles');
        box.innerHTML = '';
        ROLES.forEach((r, i) => {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'pl-role';
            b.addEventListener('click', () => { role = i; render(); });
            box.appendChild(b);
        });
    }

    function setVars(list) {
        const shown = list.map((c) => C.simulate(c, vision));
        const mock = $('mock');
        shown.forEach((c, i) => mock.style.setProperty(`--p${i}`, C.rgbToHex(c)));
        mock.style.setProperty('--on0', C.rgbToHex(C.bestText(shown[0])));
        mock.style.setProperty('--on3', C.rgbToHex(C.bestText(shown[3])));
        $('strip').innerHTML = shown.map((c, i) => `<div style="background:${C.rgbToHex(c)};color:${C.rgbToHex(C.bestText(c))}">${C.rgbToHex(list[i])}<small>${ROLES[i]}</small></div>`).join('');
        $('bars').innerHTML = [0.9, 0.62, 0.78, 0.45, 0.7, 0.55].map((h, i) => `<div style="height:${h * 100}%;background:${C.rgbToHex(shown[[0, 4, 1, 3, 0, 4][i]])}"></div>`).join('');
        $('chips').innerHTML = [[1, 'Design'], [4, 'Colour'], [0, 'Type'], [3, 'Layout']].map(([k, t]) => `<span style="background:${C.rgbToHex(shown[k])};color:${C.rgbToHex(C.bestText(shown[k]))}">${t}</span>`).join('');
    }

    function renderMatrix(list) {
        const head = `<tr><th></th>${list.map((c, i) => `<th title="${ROLES[i]}"><i style="background:${C.rgbToHex(c)}"></i></th>`).join('')}</tr>`;
        const rows = list.map((a, i) => `<tr><th title="${ROLES[i]}"><i style="background:${C.rgbToHex(a)}"></i></th>${list.map((b, j) => {
            if (i === j) return '<td>—</td>';
            const r = C.contrast(a, b);
            return `<td data-g="${C.grade(r)}" title="${ROLES[i]} on ${ROLES[j]}: ${C.grade(r)}">${r.toFixed(1)}</td>`;
        }).join('')}</tr>`).join('');
        $('matrix').innerHTML = head + rows;
        let pass = 0;
        let total = 0;
        list.forEach((a, i) => list.forEach((b, j) => { if (i < j) { total += 1; if (C.contrast(a, b) >= 4.5) pass += 1; } }));
        $('matrixNote').textContent = `${pass} of ${total} pairs reach 4.5:1 for body text.`;
    }

    function renderExport(list) {
        const p = preset();
        const slug = p.id;
        const hexes = list.map(C.rgbToHex);
        let out;
        if (fmt === 'css') {
            out = `:root {\n${hexes.map((h, i) => `  --${slug}-${ROLES[i].toLowerCase()}: ${h};`).join('\n')}\n}\n\n/* OKLCH equivalents */\n:root {\n${list.map((c, i) => `  --${slug}-${ROLES[i].toLowerCase()}: ${C.fmt.oklch(c)};`).join('\n')}\n}`;
        } else if (fmt === 'json') {
            out = JSON.stringify({ name: p.name, colors: Object.fromEntries(hexes.map((h, i) => [ROLES[i].toLowerCase(), h])) }, null, 2);
        } else {
            out = hexes.join('\n');
        }
        $('code').textContent = out;
        document.querySelectorAll('[data-fmt]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.fmt === fmt)));
    }

    function renderPlot(list) {
        const series = list.map((c, i) => {
            const [L, Ch] = C.rgbToOklch(c);
            return { data: [[Ch, L]], kind: 'dots', radius: i === role ? 9 : 7, color: C.rgbToHex(c), label: ROLES[i] };
        });
        LabPlot.draw($('lcPlot'), {
            x: { min: 0, max: 0.3, label: 'chroma C' },
            y: { min: 0, max: 1, label: 'lightness L' },
            series,
            legend: 'tr',
        });
    }

    function renderEditor(list) {
        const c = list[role];
        const [L, Ch, H] = C.rgbToOklch(c);
        if (document.activeElement !== $('hex')) $('hex').value = C.rgbToHex(c);
        const set = (id, v, txt) => { if (document.activeElement !== $(id)) $(id).value = v; $(`${id}V`).textContent = txt; };
        set('eL', L * 100, `${(L * 100).toFixed(1)}%`);
        set('eC', Ch, Ch.toFixed(3));
        set('eH', H, `${H.toFixed(1)}°`);
        $('roleName').textContent = ROLES[role];
        $('roleCodes').textContent = `${C.fmt.rgb(c)} · ${C.fmt.oklch(c)}`;
    }

    function render() {
        const list = colors();
        const p = preset();
        document.querySelectorAll('.pl-preset').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.id === active)));
        document.querySelectorAll('.pl-role').forEach((b, i) => {
            b.style.background = C.rgbToHex(list[i]);
            b.style.color = C.rgbToHex(C.bestText(list[i]));
            b.innerHTML = `${ROLES[i]}<br>${C.rgbToHex(list[i])}`;
            b.setAttribute('aria-pressed', String(i === role));
        });
        $('pName').textContent = p.name;
        $('pGroup').textContent = p.group;
        $('pText').textContent = p.text;
        $('edited').hidden = !edits[active];
        setVars(list);
        renderEditor(list);
        renderMatrix(list);
        renderExport(list);
        renderPlot(list);
    }

    function setRole(rgb) {
        const list = colors();
        list[role] = rgb.map((x) => C.clamp(x));
        save(list);
        render();
    }

    // derive the other four roles from the base colour, keeping its hue
    function derive() {
        const list = colors();
        const [L, Ch, H] = C.rgbToOklch(list[0]);
        const make = (l, cScale, dh = 0) => C.oklchToRgb([l, Math.min(Ch * cScale, C.maxChroma(l, H + dh)), H + dh]);
        const next = [list[0], make(0.86, 0.45), make(0.95, 0.18), make(0.2, 0.55), make(Math.min(0.75, L + 0.12), 0.8, 12)];
        save(next);
        render();
    }

    ['eL', 'eC', 'eH'].forEach((id) => $(id).addEventListener('input', () => {
        const L = Number($('eL').value) / 100;
        const Ch = Number($('eC').value);
        const H = Number($('eH').value);
        setRole(C.oklchToRgb([L, Ch, H]));
    }));
    $('hex').addEventListener('input', (e) => { const c = C.hexToRgb(e.target.value); if (c) setRole(c); });
    $('hex').addEventListener('blur', render);
    $('reset').addEventListener('click', () => {
        delete edits[active];
        try { localStorage.setItem('featured-palette-edits', JSON.stringify(edits)); } catch { /* storage unavailable */ }
        render();
    });
    $('derive').addEventListener('click', derive);
    $('vision').addEventListener('change', (e) => { vision = e.target.value; render(); });
    document.querySelectorAll('[data-fmt]').forEach((b) => b.addEventListener('click', () => { fmt = b.dataset.fmt; renderExport(colors()); }));
    $('copy').addEventListener('click', async () => {
        try {
            await navigator.clipboard.writeText($('code').textContent);
            $('copyNote').textContent = 'Copied to the clipboard.';
        } catch {
            $('copyNote').textContent = 'Clipboard unavailable: select the text and copy it manually.';
        }
        setTimeout(() => { $('copyNote').textContent = ''; }, 2000);
    });
    window.addEventListener('site-theme-change', render);
    new ResizeObserver(() => renderPlot(colors())).observe($('lcPlot'));

    buildPresets();
    buildRoles();
    render();
})();
