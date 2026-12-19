// Punched-tape 8-bit CPU: an accumulator machine whose program is read from eight-hole paper tape.
// Two-byte instructions (opcode, operand), 256 bytes of memory, fault injection and an editable tape.
(() => {
    'use strict';
    const $ = (id) => document.getElementById(id);
    const ISA = [
        { op: 0x00, m: 'NOP', s: 'do nothing', e: () => 'No operation.' },
        { op: 0x10, m: 'LDI', s: 'A ← imm', e: (a) => `Load the constant ${h2(a)} into A.` },
        { op: 0x11, m: 'LDA', s: 'A ← mem[addr]', e: (a) => `Load mem[${h2(a)}] into A.` },
        { op: 0x12, m: 'STA', s: 'mem[addr] ← A', e: (a) => `Store A at ${h2(a)}.` },
        { op: 0x20, m: 'ADDI', s: 'A ← A + imm', e: (a) => `Add ${h2(a)} to A, modulo 256.` },
        { op: 0x21, m: 'ADD', s: 'A ← A + mem[addr]', e: (a) => `Add mem[${h2(a)}] to A, modulo 256.` },
        { op: 0x30, m: 'SUBI', s: 'A ← A − imm', e: (a) => `Subtract ${h2(a)} from A, modulo 256.` },
        { op: 0x40, m: 'JMP', s: 'PC ← addr', e: (a) => `Jump to ${h2(a)}.` },
        { op: 0x41, m: 'JZ', s: 'if A = 0: PC ← addr', e: (a) => `Jump to ${h2(a)} if A is zero.` },
        { op: 0x42, m: 'JNZ', s: 'if A ≠ 0: PC ← addr', e: (a) => `Jump to ${h2(a)} if A is not zero.` },
        { op: 0xff, m: 'HLT', s: 'stop', e: () => 'Halt.' },
    ];
    const OPS = new Map(ISA.map((x) => [x.op, x]));
    const h2 = (n) => `0x${n.toString(16).toUpperCase().padStart(2, '0')}`;
    const hx = (n) => n.toString(16).toUpperCase().padStart(2, '0');
    const bin = (n) => n.toString(2).padStart(8, '0');

    const I = (m, a = 0) => [ISA.find((x) => x.m === m).op, a];
    const PROGRAMS = {
        sum: {
            name: 'Sum 1 to 10',
            text: 'Adds 1 + 2 + … + 10 and writes 55 (0x37) to 0x80.',
            vars: { i: 0x70, sum: 0x71, out: 0x80 },
            expect: 55,
            loopJump: 0x18,
            code: [I('LDI', 0), I('STA', 0x71), I('LDI', 1), I('STA', 0x70), I('LDA', 0x71), I('ADD', 0x70), I('STA', 0x71),
                I('LDA', 0x70), I('ADDI', 1), I('STA', 0x70), I('LDA', 0x70), I('SUBI', 11), I('JNZ', 0x08), I('LDA', 0x71),
                I('STA', 0x80), I('HLT')],
        },
        mul: {
            name: 'Multiply 6 × 7',
            text: 'No multiply instruction: adds 6 seven times and writes 42 (0x2A) to 0x80.',
            vars: { count: 0x70, prod: 0x71, out: 0x80 },
            expect: 42,
            loopJump: 0x14,
            code: [I('LDI', 0), I('STA', 0x71), I('LDI', 7), I('STA', 0x70), I('LDA', 0x71), I('ADDI', 6), I('STA', 0x71),
                I('LDA', 0x70), I('SUBI', 1), I('STA', 0x70), I('JNZ', 0x08), I('LDA', 0x71), I('STA', 0x80), I('HLT')],
        },
        fib: {
            name: 'Fibonacci F(12)',
            text: 'Iterates (a, b) → (b, a + b) twelve times and writes F(12) = 144 (0x90) to 0x80.',
            vars: { a: 0x70, b: 0x71, t: 0x72, n: 0x73, out: 0x80 },
            expect: 144,
            loopJump: 0x20,
            code: [I('LDI', 0), I('STA', 0x70), I('LDI', 1), I('STA', 0x71), I('LDI', 12), I('STA', 0x73),
                I('LDA', 0x70), I('ADD', 0x71), I('STA', 0x72), I('LDA', 0x71), I('STA', 0x70), I('LDA', 0x72), I('STA', 0x71),
                I('LDA', 0x73), I('SUBI', 1), I('STA', 0x73), I('JNZ', 0x0c), I('LDA', 0x70), I('STA', 0x80), I('HLT')],
        },
        self: {
            name: 'Self-modifying countdown',
            text: 'Keeps its counter inside its own first instruction: STA 0x01 rewrites the operand of LDI. Watch byte 0x01 change as the program runs.',
            vars: { 'code[01]': 0x01, out: 0x80 },
            expect: 0xaa,
            loopJump: 0x06,
            code: [I('LDI', 5), I('SUBI', 1), I('STA', 0x01), I('JNZ', 0x00), I('LDI', 0xaa), I('STA', 0x80), I('HLT')],
        },
    };
    const RUNAWAY = 4000;
    const SPEEDS = [1, 2, 4, 8, 15, 30, 60, 120];

    let prog = PROGRAMS.sum;
    let tape = [];      // program bytes as punched (may be edited)
    let original = [];  // as written
    let mem = new Uint8Array(256);
    let A = 0;
    let PC = 0;
    let steps = 0;
    let state = 'ready';     // ready | running | halted | fault | runaway
    let reason = '';
    let timer = 0;
    let lastWrite = -1;
    let trace = [];
    let history = [];
    let fault = '';

    function load(key) {
        stop();
        prog = PROGRAMS[key];
        original = prog.code.flat();
        tape = original.slice();
        fault = '';
        reset();
        buildTape();
    }

    function reset() {
        stop();
        mem = new Uint8Array(256);
        tape.forEach((b, i) => { mem[i] = b; });
        A = 0; PC = 0; steps = 0; state = 'ready'; reason = ''; lastWrite = -1; trace = []; history = [0];
        render();
    }

    function step() {
        if (state === 'halted' || state === 'fault' || state === 'runaway') return false;
        const pc = PC;
        const op = mem[pc];
        const arg = mem[(pc + 1) & 0xff];
        const info = OPS.get(op);
        let next = (pc + 2) & 0xff;
        let note = '';
        lastWrite = -1;
        switch (op) {
            case 0x00: break;
            case 0x10: A = arg; break;
            case 0x11: A = mem[arg]; break;
            case 0x12: mem[arg] = A; lastWrite = arg; break;
            case 0x20: A = (A + arg) & 0xff; break;
            case 0x21: A = (A + mem[arg]) & 0xff; break;
            case 0x30: A = (A - arg) & 0xff; break;
            case 0x40: next = arg; note = 'jump'; break;
            case 0x41: if (A === 0) { next = arg; note = 'taken'; } else note = 'not taken'; break;
            case 0x42: if (A !== 0) { next = arg; note = 'taken'; } else note = 'not taken'; break;
            case 0xff: state = 'halted'; next = pc; break;
            default:
                state = 'fault';
                reason = `Byte ${h2(op)} at ${h2(pc)} is not an opcode. The machine stops.`;
                next = pc;
        }
        steps += 1;
        trace.unshift({ n: steps, pc, op, arg, asm: info ? (op === 0xff || op === 0 ? info.m : `${info.m} ${h2(arg)}`) : `??? ${h2(op)}`,
            text: info ? info.e(arg) + (note ? ` (${note})` : '') : 'Illegal opcode.', odd: pc % 2 === 1 });
        if (trace.length > 10) trace.pop();
        history.push(A);
        if (history.length > 400) history.shift();
        PC = next;
        if (state === 'halted') {
            const out = mem[0x80];
            reason = out === prog.expect && !fault
                ? `Halted after ${steps} instructions. Output ${h2(out)} = ${out}, as expected.`
                : `Halted after ${steps} instructions. Output ${h2(out)} = ${out}; the intended result is ${prog.expect}.`;
        } else if (state !== 'fault' && steps >= RUNAWAY) {
            state = 'runaway';
            reason = `Still running after ${RUNAWAY} instructions: almost certainly an endless loop.`;
        }
        return state === 'ready' || state === 'running';
    }

    function run() {
        if (timer) return;
        if (state !== 'ready') return;
        state = 'running';
        const tick = () => {
            const n = Math.max(1, Math.round(SPEEDS[$('speed').value] / 60));
            let go = true;
            for (let i = 0; i < n && go; i++) go = step();
            render();
            if (go) timer = setTimeout(tick, Math.max(16, 1000 / SPEEDS[$('speed').value]));
            else timer = 0;
        };
        tick();
    }

    function stop() {
        clearTimeout(timer);
        timer = 0;
        if (state === 'running') state = 'ready';
    }

    // ---------------- faults ----------------
    function inject(kind) {
        stop();
        tape = original.slice();
        const at = prog.loopJump + 1;
        if (kind === 'misalign') {
            tape[at] = (original[at] + 1) & 0xff;
            fault = `Loop jump target changed from ${h2(original[at])} to ${h2(tape[at])}: it now lands on an operand byte.`;
        } else if (kind === 'skip') {
            tape[at] = (original[at] + 2) & 0xff;
            fault = `Loop jump target changed from ${h2(original[at])} to ${h2(tape[at])}: the loop now skips one instruction.`;
        } else {
            const i = Math.floor(Math.random() * tape.length);
            const b = Math.floor(Math.random() * 8);
            tape[i] ^= 1 << b;
            fault = `One hole misread: bit ${b} of byte ${h2(i)} flipped, ${h2(original[i])} → ${h2(tape[i])}.`;
        }
        reset();
        renderTape();
    }

    // ---------------- rendering ----------------
    let rows = [];
    function buildTape() {
        const box = $('tape');
        box.innerHTML = '';
        rows = [];
        const n = Math.max(tape.length + 4, 32);
        for (let i = 0; i < n; i++) {
            const row = document.createElement('div');
            row.className = 'pt-row';
            let holes = '';
            for (let b = 7; b >= 0; b--) {
                holes += `<button type="button" class="pt-hole" data-i="${i}" data-b="${b}" aria-label="Byte ${h2(i)}, bit ${b}"></button>`;
                if (b === 3) holes += '<span class="pt-sprocket"></span>';
            }
            row.innerHTML = `<span class="pt-addr">${hx(i)}</span><span class="pt-paper">${holes}</span><span class="pt-hex"></span><span class="pt-asm"></span>`;
            box.appendChild(row);
            rows.push(row);
        }
        renderTape();
    }

    function renderTape() {
        rows.forEach((row, i) => {
            const v = mem[i];
            row.querySelectorAll('.pt-hole').forEach((hEl) => {
                const b = Number(hEl.dataset.b);
                hEl.classList.toggle('is-on', !!((v >> b) & 1));
            });
            row.classList.toggle('is-blank', i >= tape.length && v === 0);
            row.classList.toggle('is-edited', i < original.length && tape[i] !== original[i]);
            row.classList.toggle('is-written', i < tape.length && mem[i] !== tape[i]);
            row.classList.toggle('is-pc', i === PC && state !== 'halted');
            row.classList.toggle('is-arg', i === ((PC + 1) & 0xff) && state !== 'halted');
            row.querySelector('.pt-hex').textContent = i < tape.length || v ? `${hx(v)}  ${bin(v)}` : '';
            let asm = '';
            if (i < tape.length || v) {
                if (i % 2 === 0) {
                    const info = OPS.get(v);
                    const a = mem[(i + 1) & 0xff];
                    asm = info ? (v === 0xff || v === 0 ? info.m : `${info.m} ${h2(a)}`) : `??? (${h2(v)})`;
                } else asm = '  operand';
            }
            row.querySelector('.pt-asm').textContent = asm;
        });
        const cur = rows[PC];
        if (cur && state === 'running') {
            const box = $('tape');
            const top = cur.offsetTop - box.offsetTop;
            if (top < box.scrollTop + 40 || top > box.scrollTop + box.clientHeight - 60) box.scrollTop = top - box.clientHeight / 2;
        }
    }

    function renderMemory() {
        const box = $('memmap');
        if (!box.children.length) {
            for (let i = 0; i < 256; i++) {
                const c = document.createElement('span');
                c.className = 'pt-cell';
                box.appendChild(c);
            }
        }
        const watch = new Set(Object.values(prog.vars));
        [...box.children].forEach((c, i) => {
            c.textContent = hx(mem[i]);
            c.className = 'pt-cell'
                + (i < tape.length ? ' is-code' : '')
                + (watch.has(i) ? ' is-var' : '')
                + (i === lastWrite ? ' is-write' : '')
                + ((i === PC || i === ((PC + 1) & 0xff)) && state !== 'halted' ? ' is-pc' : '');
            c.title = `${h2(i)} = ${mem[i]}`;
        });
    }

    function render() {
        renderTape();
        renderMemory();
        $('rPC').textContent = `${h2(PC)}${PC % 2 ? ' (odd!)' : ''}`;
        $('rA').textContent = `${h2(A)} · ${A} · ${bin(A)}`;
        $('rZ').textContent = A === 0 ? '1' : '0';
        $('rSteps').textContent = steps;
        const badge = $('state');
        badge.textContent = { ready: 'Ready', running: 'Running', halted: 'Halted', fault: 'Fault', runaway: 'Runaway' }[state];
        const ok = state === 'halted' && mem[0x80] === prog.expect && !fault;
        badge.className = `lab-badge ${ok ? 'is-on' : state === 'fault' || state === 'runaway' || state === 'halted' ? 'is-fail' : ''}`;
        $('reason').textContent = reason || (PC % 2 ? 'PC is odd: the next "opcode" is really an operand byte.' : prog.text);
        $('fault').textContent = fault || 'Tape as written.';
        $('fault').classList.toggle('is-warn', !!fault);
        $('vars').innerHTML = Object.entries(prog.vars).map(([k, a]) => `<dt>${k} @ ${h2(a)}</dt><dd>${h2(mem[a])} · ${mem[a]}</dd>`).join('');
        $('trace').innerHTML = trace.map((t) => `<tr${t.odd ? ' class="is-odd"' : ''}><td>${t.n}</td><td>${h2(t.pc)}</td><td>${hx(t.op)} ${hx(t.arg)}</td><td>${t.asm}</td><td>${t.text}</td></tr>`).join('')
            || '<tr><td colspan="5" class="pt-empty">Step or run to fill the trace.</td></tr>';
        $('run').disabled = state !== 'ready';
        $('stepBtn').disabled = state !== 'ready';
        $('stop').disabled = state !== 'running';
        LabPlot.draw($('aPlot'), {
            x: { min: Math.max(0, steps - history.length + 1), max: Math.max(10, steps), label: 'instruction' },
            y: { min: 0, max: 255, label: 'A', ticks: 5 },
            series: [{ data: history.map((v, k) => [steps - history.length + 1 + k, v]), kind: 'step', label: 'accumulator' }],
            hlines: prog.expect !== undefined ? [{ y: prog.expect, label: `target ${prog.expect}` }] : [],
        });
    }

    // ---------------- events ----------------
    $('tape').addEventListener('click', (e) => {
        const hole = e.target.closest('.pt-hole');
        if (!hole) return;
        const i = Number(hole.dataset.i);
        const b = Number(hole.dataset.b);
        stop();
        while (tape.length <= i) tape.push(0);
        tape[i] ^= 1 << b;
        fault = `Hand-punched: bit ${b} of byte ${h2(i)} toggled, now ${h2(tape[i])}.`;
        reset();
    });
    $('program').addEventListener('change', (e) => load(e.target.value));
    $('stepBtn').addEventListener('click', () => { step(); render(); });
    $('run').addEventListener('click', run);
    $('stop').addEventListener('click', () => { stop(); render(); });
    $('reset').addEventListener('click', reset);
    $('restore').addEventListener('click', () => { tape = original.slice(); fault = ''; reset(); });
    document.querySelectorAll('[data-fault]').forEach((b) => b.addEventListener('click', () => inject(b.dataset.fault)));
    $('speed').addEventListener('input', () => { $('speedV').textContent = `${SPEEDS[$('speed').value]} / s`; });
    window.addEventListener('site-theme-change', render);
    window.addEventListener('keydown', (e) => {
        if (e.target.closest('input, select, textarea')) return;
        if (e.key === 's' || e.key === 'S') { if (!$('stepBtn').disabled) $('stepBtn').click(); }
        if (e.key === 'r' || e.key === 'R') { if (state === 'running') { stop(); render(); } else run(); }
    });

    $('isa').innerHTML = ISA.map((x) => `<tr><td>${h2(x.op)}</td><td>${x.m}</td><td>${x.s}</td></tr>`).join('');
    $('program').innerHTML = Object.entries(PROGRAMS).map(([k, p]) => `<option value="${k}">${p.name}</option>`).join('');
    $('speedV').textContent = `${SPEEDS[$('speed').value]} / s`;
    load('sum');
})();
