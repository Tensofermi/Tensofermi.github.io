import { localMedia, profiles, runtime } from './vm-profiles.js?v=20261219d';

const el = (id) => document.getElementById(id);
const config = el('config');
const start = el('start');
const pause = el('pause');
const stop = el('stop');
const display = el('display');
const terminal = el('console');
const idle = el('idle');
const line = el('line');
const shortcuts = el('shortcuts');

const MiB = 1024 * 1024;
const SAMPLE_MS = 500;
const WINDOW_S = 90;

let active;
let cachedRuntime;
let runtimeBytes = 0;

const fmtBytes = (n) => (n >= MiB ? `${(n / MiB).toFixed(1)} MiB` : `${Math.round(n / 1024)} KiB`);
const fmtTime = (ms) => (ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(2)} s`);

function say(message, error = false) {
    el('status').textContent = message;
    el('status').classList.toggle('is-error', error);
}

function selected() {
    return profiles[config.querySelector('input[name=system]:checked').value];
}

// ---------------- controls and readout ----------------
function syncControls() {
    const phase = active?.phase;
    const running = phase === 'running';
    const paused = phase === 'paused';
    config.querySelectorAll('input[name=system], #image, #image-type').forEach((x) => { x.disabled = !!active; });
    start.disabled = !!active;
    pause.disabled = !running && !paused;
    pause.textContent = paused ? 'Resume' : 'Pause';
    stop.disabled = !active || phase === 'closing';
    line.disabled = !running;
    el('send').disabled = !running || !!active?.sending;
    el('interrupt').disabled = !running;
    for (const button of shortcuts.querySelectorAll('button')) button.disabled = !running || !active?.profile.serial;
    const badge = el('phase');
    badge.textContent = { preparing: 'Loading', running: 'Running', paused: 'Paused', closing: 'Stopping' }[phase] ?? 'Off';
    badge.classList.toggle('is-on', running);
}

function describe(profile) {
    el('rGuest').textContent = profile.name;
    el('rMem').textContent = `${profile.options.memory_size / MiB} MiB`;
    el('rMedium').textContent = profile.medium;
    el('rMode').textContent = profile.mode;
    if (!active) {
        idle.querySelector('h2').textContent = profile.name;
        idle.querySelector('p:not(.vm-prompt)').textContent = {
            buildroot: 'A small Linux system built with Buildroot. The kernel and its initial RAM disk are one 9.6 MiB file, downloaded when you press Start. Its console is the emulated serial port, so you type commands below.',
            elks: 'The Embeddable Linux Kernel Subset, a Unix-like system for the original 8086. Download the floppy image, choose it here, and log in as root. The emulated VGA screen takes the keyboard when you click it.',
            local: 'Boot any x86 disk, floppy or CD image from your computer: FreeDOS, an old Linux distribution, a hobby OS. The file is read in the browser and never uploaded.',
        }[config.querySelector('input[name=system]:checked').value];
    }
}

function paintTimeline() {
    const rows = active?.timeline ?? [];
    el('timeline').innerHTML = rows.length
        ? rows.map((r) => `<tr><td>${r.label}</td><td>${fmtTime(r.t)}</td><td>${r.note ?? ''}</td></tr>`).join('')
        : '<tr><td colspan="3" class="vm-empty">Start a machine to record its boot.</td></tr>';
}

function mark(state, label, note) {
    if (active !== state || state.timeline.some((r) => r.label === label)) return;
    state.timeline.push({ label, t: performance.now() - state.t0, note });
    state.timeline.sort((x, y) => x.t - y.t);
    paintTimeline();
}

function paintSpeed() {
    const s = active?.samples ?? [];
    const peak = s.reduce((m, p) => Math.max(m, p[1]), 0);
    const now = s.length ? s[s.length - 1][0] : 0;
    LabPlot.draw(el('speedPlot'), {
        x: { min: Math.max(0, now - WINDOW_S), max: Math.max(WINDOW_S, now), label: 'seconds since start' },
        y: { min: 0, max: Math.max(50, Math.ceil(peak / 50) * 50), label: 'million instructions per second' },
        series: [{ data: s, kind: 'line', label: 'guest instructions' }],
    });
}

function sample(state) {
    if (active !== state || !state.machine) return;
    const now = performance.now();
    const count = state.machine.get_instruction_counter() >>> 0;
    if (state.lastCount !== undefined) {
        const delta = (count - state.lastCount) >>> 0;
        const dt = (now - state.lastT) / 1000;
        state.total += delta;
        const mips = state.phase === 'running' ? delta / dt / 1e6 : 0;
        state.samples.push([(now - state.runT0) / 1000, mips]);
        while (state.samples.length && state.samples[0][0] < (now - state.runT0) / 1000 - WINDOW_S) state.samples.shift();
        el('rMips').textContent = `${mips.toFixed(0)} MIPS`;
    }
    state.lastCount = count;
    state.lastT = now;
    if (state.phase === 'running') state.uptime += SAMPLE_MS;
    el('rUptime').textContent = `${(state.uptime / 1000).toFixed(0)} s`;
    el('rInstr').textContent = state.total >= 1e9 ? `${(state.total / 1e9).toFixed(2)} billion` : `${(state.total / 1e6).toFixed(0)} million`;
    paintSpeed();
}

// ---------------- downloads ----------------
async function readFile(url, signal, onProgress) {
    const response = await fetch(url, { signal });
    if (!response.ok) throw new Error(`download failed (HTTP ${response.status})`);
    const total = Number(response.headers.get('content-length')) || 0;
    if (!response.body || !onProgress) return response.arrayBuffer();
    const reader = response.body.getReader();
    const chunks = [];
    let got = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        got += value.length;
        onProgress(got, total);
    }
    const out = new Uint8Array(got);
    let at = 0;
    for (const c of chunks) { out.set(c, at); at += c.length; }
    return out.buffer;
}

async function compile(signal) {
    try {
        const bytes = await readFile(runtime.wasm, signal);
        runtimeBytes += bytes.byteLength;
        return await WebAssembly.compile(bytes);
    } catch (error) {
        if (!(error instanceof WebAssembly.CompileError)) throw error;
        const bytes = await readFile(runtime.fallback, signal);
        runtimeBytes += bytes.byteLength;
        return WebAssembly.compile(bytes);
    }
}

async function loadRuntime(signal) {
    if (cachedRuntime) return cachedRuntime;
    runtimeBytes = 0;
    const [{ V86 }, wasm, bios, vga] = await Promise.all([
        import(runtime.library), compile(signal), readFile(runtime.bios, signal), readFile(runtime.vga, signal),
    ]);
    if (signal.aborted) return undefined;
    runtimeBytes += bios.byteLength + vga.byteLength;
    cachedRuntime = { V86, wasm, bios, vga };
    return cachedRuntime;
}

function localSettings(type) {
    const image = el('image').files[0];
    const media = localMedia[type];
    if (!image?.size) throw new Error('Choose a non-empty image file first.');
    if (image.size > media.maxSize) throw new Error(`Images of this type can be at most ${media.maxSize / MiB} MiB.`);
    return { settings: { [type]: { buffer: image, async: type !== 'fda' }, boot_order: media.bootOrder }, note: `${image.name}, ${fmtBytes(image.size)}` };
}

// ---------------- serial console ----------------
function flushSerial(state) {
    if (state.frame) cancelAnimationFrame(state.frame);
    state.frame = 0;
    const follow = terminal.scrollHeight - terminal.clientHeight - terminal.scrollTop < 22;
    let text = state.tail + state.decoder.decode(Uint8Array.from(state.bytes), { stream: true });
    state.bytes.length = 0;
    const incomplete = /\x1b(?:\[[0-?]*[ -/]*)?$/.exec(text);
    state.tail = incomplete?.[0] ?? '';
    if (incomplete) text = text.slice(0, incomplete.index);
    text = text.replace(/\x1b\[[0-?]*[ -/]*[@-~]|\x1b./g, '').replace(/[\x00-\x07\x0B-\x1A\x1C-\x1F\x7F]/g, '');
    state.text += text;
    while (state.text.includes('\b')) state.text = state.text.replace(/[^\n\b]?\x08/g, '');
    state.text = state.text.slice(-60000);
    terminal.textContent = state.text;
    if (follow) terminal.scrollTop = terminal.scrollHeight;
    if (state.profile.prompt?.test(state.text.slice(-200))) {
        mark(state, 'Shell prompt', 'ready for commands');
        if (!state.prompted) {
            state.prompted = true;
            say(`${state.profile.name} is up. Type a command below or use the shortcuts.`);
            line.focus();
        }
    }
}

function receiveSerial(state, byte) {
    if (active !== state || state.phase === 'closing') return;
    if (!state.serialBytes++) mark(state, 'First console output', 'kernel messages begin');
    state.bytes.push(byte);
    if (state.bytes.length >= 8192) flushSerial(state);
    else if (!state.frame) state.frame = requestAnimationFrame(() => flushSerial(state));
}

// ---------------- life cycle ----------------
function showIdle(show) {
    idle.hidden = !show;
    if (show) { terminal.hidden = true; display.hidden = true; }
}

async function release(state, message) {
    try {
        if (state.machine) await state.machine.destroy();
    } finally {
        clearInterval(state.timer);
        active = undefined;
        terminal.textContent = '';
        display.replaceChildren();
        line.value = '';
        syncControls();
        showIdle(true);
        describe(selected());
        say(message);
        start.focus();
    }
}

function close(state, message) {
    if (state !== active || state.phase === 'closing') return;
    state.phase = 'closing';
    state.closeMessage = message;
    state.controller.abort();
    if (state.frame) cancelAnimationFrame(state.frame);
    syncControls();
    if (!state.machine || state.loaded) void release(state, message);
}

async function boot(profile, extra, note) {
    const state = {
        controller: new AbortController(), phase: 'preparing', profile,
        bytes: [], text: '', tail: '', decoder: new TextDecoder(),
        t0: performance.now(), timeline: [], samples: [], total: 0, uptime: 0, serialBytes: 0,
    };
    active = state;
    syncControls();
    paintTimeline();
    paintSpeed();
    ['rUptime', 'rInstr', 'rMips'].forEach((id) => { el(id).textContent = '—'; });
    say(`Loading the emulator for ${profile.name}…`);

    try {
        const signal = state.controller.signal;
        const fresh = !cachedRuntime;
        const enginePromise = loadRuntime(signal).then((r) => {
            mark(state, 'Emulator downloaded', fresh ? `v86 WebAssembly + BIOS, ${fmtBytes(runtimeBytes)}` : 'already cached');
            return r;
        });
        const kernelPromise = profile.startupFile
            ? readFile(profile.startupFile, signal, (got, total) => {
                if (active === state) say(`Downloading the ${profile.name} kernel: ${fmtBytes(got)}${total ? ` of ${fmtBytes(total)} (${Math.round(100 * got / total)}%)` : ''}`);
            }).then((k) => { mark(state, 'Kernel downloaded', fmtBytes(k.byteLength)); return k; })
            : Promise.resolve(undefined);
        const [engine, kernel] = await Promise.all([enginePromise, kernelPromise]);
        if (active !== state || signal.aborted) return;
        if (note) mark(state, 'Image read', note);

        const { V86, wasm, bios, vga } = engine;
        showIdle(false);
        terminal.hidden = !profile.serial;
        display.hidden = !!profile.serial;
        el('line-label').textContent = profile.serial ? 'Command' : 'Type text';
        say(`Starting ${profile.name}…`);
        const machine = new V86({
            ...profile.options, ...extra,
            ...(kernel ? { bzimage: { buffer: kernel } } : {}),
            wasm_fn: async (imports) => (await WebAssembly.instantiate(wasm, imports)).exports,
            bios: { buffer: bios },
            vga_bios: { buffer: vga },
            screen: profile.serial ? {} : { container: display },
            disable_mouse: !!profile.serial,
            disable_keyboard: !!profile.serial,
            disable_speaker: true,
            autostart: false,
        });
        state.machine = machine;
        if (profile.serial) machine.add_listener('serial0-output-byte', (byte) => receiveSerial(state, byte));
        machine.add_listener('emulator-loaded', () => {
            state.loaded = true;
            if (signal.aborted) {
                void release(state, state.closeMessage);
                return;
            }
            mark(state, 'Machine powered on', 'BIOS starts');
            state.phase = 'running';
            state.runT0 = performance.now();
            void machine.run();
            state.timer = setInterval(() => sample(state), SAMPLE_MS);
            syncControls();
            say(profile.serial
                ? `${profile.name} is booting. Kernel messages appear above; a prompt follows in a few seconds.`
                : `${profile.name} is running. Click the screen to type with your keyboard, or send text from the box below.`);
            (profile.serial ? terminal : display).focus();
        });
    } catch (error) {
        if (error.name !== 'AbortError') close(state, `Could not start: ${error.message}. Check the connection and try again.`);
    }
}

function syncMedia() {
    const profile = selected();
    el('localOptions').hidden = !profile.localMedia;
    el('elksHelp').hidden = profile !== profiles.elks;
    el('imageFormat').hidden = profile.localMedia !== 'select';
    el('image-label').textContent = profile.localMedia === 'fda' ? 'Floppy image' : 'Image file (up to 512 MiB)';
    describe(profile);
}

config.addEventListener('change', (event) => {
    if (event.target.name === 'system') {
        el('image').value = '';
        syncMedia();
    }
});
el('image').addEventListener('change', (event) => {
    if (event.target.files[0]?.name.toLowerCase().endsWith('.iso')) el('image-type').value = 'cdrom';
});
config.addEventListener('submit', (event) => {
    event.preventDefault();
    if (active) return;
    const profile = selected();
    try {
        const type = profile.localMedia === 'select' ? el('image-type').value : profile.localMedia;
        const local = type ? localSettings(type) : { settings: {}, note: '' };
        void boot(profile, local.settings, local.note);
    } catch (error) {
        say(error.message, true);
        el('image').focus();
    }
});
stop.addEventListener('click', () => { if (active) close(active, 'Machine switched off. Choose a system and start again.'); });
pause.addEventListener('click', async () => {
    const state = active;
    if (!state?.loaded || state.phase === 'closing') return;
    pause.disabled = true;
    const paused = state.phase === 'paused';
    if (paused) await state.machine.run();
    else await state.machine.stop();
    if (state !== active || state.phase === 'closing') return;
    state.phase = paused ? 'running' : 'paused';
    say(paused ? 'Resumed.' : 'Paused: the CPU is frozen, and the speed graph drops to zero.');
    syncControls();
});

display.addEventListener('focus', () => active?.machine?.keyboard_set_enabled(true));
display.addEventListener('blur', () => active?.machine?.keyboard_set_enabled(false));

async function sendLine(text) {
    const state = active;
    if (state?.phase !== 'running' || state.sending) return;
    if (state.profile.serial) {
        state.machine.serial_send_bytes(0, new TextEncoder().encode(`${text}\n`));
        terminal.scrollTop = terminal.scrollHeight;
        return;
    }
    const ascii = text.replace(/[^\x20-\x7e]/g, '');
    if (ascii !== text) say('The virtual keyboard sends US-layout ASCII characters only.');
    state.sending = true;
    syncControls();
    try {
        await state.machine.keyboard_send_text(`${ascii}\n`, 8);
    } finally {
        state.sending = false;
        if (active === state) syncControls();
    }
}

el('command').addEventListener('submit', (event) => {
    event.preventDefault();
    void sendLine(line.value);
    line.value = '';
});
shortcuts.addEventListener('click', (event) => {
    const command = event.target.closest('button')?.dataset.command;
    if (command) { void sendLine(command); line.focus(); }
});
el('interrupt').addEventListener('click', () => {
    if (active?.phase !== 'running') return;
    if (active.profile.serial) active.machine.serial0_send('\x03');
    else active.machine.keyboard_send_scancodes([0x1d, 0x2e, 0xae, 0x9d]);
});
window.addEventListener('site-theme-change', paintSpeed);

syncMedia();
syncControls();
paintTimeline();
paintSpeed();
say('Choose a system and press Start. Nothing is downloaded until you do.');
