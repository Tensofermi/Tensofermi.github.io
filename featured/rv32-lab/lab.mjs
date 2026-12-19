import { ABI, Cpu, MEMORY_BASE, MEMORY_SIZE, assemble, parseInteger, toHex } from "./cpu.mjs?v=20261219d";

export const examples = {
    sum: {
        name: "Sum loop",
        code: `# Sum 1 + 2 + ... + 10. The result, 55, ends up in a0 and at 0x1000.
li a0, 0
li t0, 1
li t1, 11
loop:
    add a0, a0, t0
    addi t0, t0, 1
    blt t0, t1, loop

lui t2, 1          # t2 = 0x1000
sw a0, 0(t2)
ebreak`,
    },
    fib: {
        name: "Fibonacci table",
        code: `# Write the first 12 Fibonacci numbers to 0x1000, one word each.
lui s0, 1          # s0 = 0x1000, write pointer
li t0, 0           # F(n)
li t1, 1           # F(n+1)
li t2, 12          # how many
loop:
    sw t0, 0(s0)
    add t3, t0, t1
    mv t0, t1
    mv t1, t3
    addi s0, s0, 4
    addi t2, t2, -1
    bne t2, zero, loop
ebreak`,
    },
    sort: {
        name: "Bubble sort",
        code: `# Bubble sort eight signed words at 0x1000 into ascending order.
lui s0, 1          # array base 0x1000
li t0, 29
sw t0, 0(s0)
li t0, 3
sw t0, 4(s0)
li t0, 17
sw t0, 8(s0)
li t0, -5
sw t0, 12(s0)
li t0, 42
sw t0, 16(s0)
li t0, 8
sw t0, 20(s0)
li t0, 0
sw t0, 24(s0)
li t0, 11
sw t0, 28(s0)

li s1, 8           # unsorted length
outer:
    li t1, 0       # swapped?
    li t2, 1       # i
inner:
    bge t2, s1, pass_done
    slli t3, t2, 2
    add t3, s0, t3 # t3 = &a[i]
    lw t4, -4(t3)  # a[i-1]
    lw t5, 0(t3)   # a[i]
    bge t5, t4, in_order
    sw t5, -4(t3)  # swap
    sw t4, 0(t3)
    li t1, 1
in_order:
    addi t2, t2, 1
    j inner
pass_done:
    addi s1, s1, -1
    bne t1, zero, outer
ebreak`,
    },
    fact: {
        name: "Recursive factorial",
        code: `# a0 = 6! = 720, computed recursively. Each call pushes ra and n
# onto the stack; sp starts at 0x2000, the top of data memory.
li a0, 6
jal ra, fact
lui t0, 1
sw a0, 0(t0)
ebreak

fact:
    addi sp, sp, -8
    sw ra, 4(sp)
    sw a0, 0(sp)
    li t0, 2
    blt a0, t0, base   # n < 2: return 1
    addi a0, a0, -1
    jal ra, fact       # a0 = (n - 1)!
    lw t1, 0(sp)       # t1 = n
    mul a0, a0, t1
    j done
base:
    li a0, 1
done:
    lw ra, 4(sp)
    addi sp, sp, 8
    ret`,
    },
    memory: {
        name: "Little-endian bytes",
        code: `# 0x89abcdef is stored at 0x1000 as the bytes ef cd ab 89.
lui t0, 1
li t1, 0x89abcdef
sw t1, 0(t0)

lb a0, 0(t0)      # sign-extended: -17
lbu a1, 0(t0)     # zero-extended: 239
lhu a2, 2(t0)     # 0x89ab
lw a3, 0(t0)      # 0x89abcdef
ebreak`,
    },
    math: {
        name: "Multiply and divide",
        code: `# Signed division truncates toward zero. Division by zero does not
# trap in RISC-V: the quotient is -1 and the remainder is the dividend.
li t0, -17
li t1, 5
mul a0, t0, t1    # -85
div a1, t0, t1    # -3
rem a2, t0, t1    # -2
div a3, t0, zero  # -1
rem a4, t0, zero  # -17
ebreak`,
    },
    call: {
        name: "Function call",
        code: `# jal stores the return address in ra; ret jumps back through it.
li a0, 21
jal ra, twice
ebreak

twice:
    add a0, a0, a0
    ret`,
    },
};

if (typeof document !== "undefined") {
    const elem = (id) => document.getElementById(id);
    const source = elem("source");
    const gutter = elem("gutter");
    const sample = elem("sample");
    const status = elem("status");
    const stepButton = elem("step");
    const runButton = elem("run");
    const assembleButton = elem("assemble");
    const resetButton = elem("reset");
    const memoryAddress = elem("memory-address");
    const MAX_STEPS = 50_000;
    const STEPS_PER_FRAME = 512;
    const VIEW_WORDS = 8;
    const TRACE = 12;

    let cpu;
    let assembledSource = "";
    let running = false;
    let frameId;
    let timer;
    let stepsLeft = 0;
    let failed = false;
    let displayHex = true;
    let memoryStart = MEMORY_BASE;
    let breakpoints = new Set();
    let trace = [];
    let errorLine = -1;

    for (const [key, ex] of Object.entries(examples)) sample.append(new Option(ex.name, key));

    const registerCells = ABI.map((alias, index) => {
        const cell = document.createElement("div");
        cell.className = "rv-reg";
        cell.innerHTML = `<span class="rv-reg-name"><b>${alias}</b> x${index}</span><output></output>`;
        elem("registers").append(cell);
        return { cell, value: cell.querySelector("output"), previous: 0 };
    });

    const memoryRows = Array.from({ length: VIEW_WORDS }, () => {
        const row = document.createElement("tr");
        const cells = Array.from({ length: 6 }, () => row.insertCell());
        elem("memory").append(row);
        return cells;
    });

    function announce(message, error = false) {
        status.textContent = message;
        status.classList.toggle("is-error", error);
    }

    function writeText(element, value) {
        if (element.textContent !== value) element.textContent = value;
    }

    const fmt = (n) => (displayHex ? toHex(n) : String(n));

    // ---------------- editor gutter ----------------
    function paintGutter() {
        const lines = source.value.split("\n").length;
        const current = cpu && !cpu.halted ? cpu.current()?.line : -1;
        let html = "";
        for (let i = 0; i < lines; i++) {
            const cls = i === errorLine ? "is-error" : i === current ? "is-pc" : "";
            html += `<span class="${cls}">${i + 1}</span>`;
        }
        gutter.innerHTML = html;
        gutter.scrollTop = source.scrollTop;
    }

    // ---------------- listing ----------------
    function paintListing() {
        const body = elem("listing");
        if (!cpu) { body.innerHTML = '<tr><td colspan="4" class="rv-empty">Assemble to see the machine code.</td></tr>'; return; }
        const words = cpu.program.words;
        if (body.rows.length !== words.length) {
            body.innerHTML = "";
            for (let i = 0; i < words.length; i++) {
                const ins = cpu.program.instructions[i];
                const tr = body.insertRow();
                tr.dataset.pc = String(i * 4);
                tr.innerHTML = `<td class="rv-bp" title="Toggle breakpoint"></td><td>${toHex(i * 4, 4)}</td><td>${toHex(words[i])}</td><td></td>`;
                tr.cells[3].textContent = ins.source + (ins.expansion ? `  [${ins.expansion}]` : "");
            }
        }
        for (const tr of body.rows) {
            const pc = Number(tr.dataset.pc);
            tr.classList.toggle("is-pc", !cpu.halted && pc === cpu.pc);
            tr.classList.toggle("is-bp", breakpoints.has(pc));
        }
        const cur = body.querySelector("tr.is-pc");
        if (cur && running) cur.scrollIntoView({ block: "nearest" });
    }

    elem("listing").addEventListener("click", (event) => {
        const tr = event.target.closest("tr[data-pc]");
        if (!tr) return;
        const pc = Number(tr.dataset.pc);
        if (breakpoints.has(pc)) breakpoints.delete(pc); else breakpoints.add(pc);
        paintListing();
        elem("bpCount").textContent = String(breakpoints.size);
    });

    // ---------------- encoding ----------------
    function fieldsOf(word) {
        const op = word & 0x7f;
        const bits = (hi, lo) => (word >>> lo) & ((1 << (hi - lo + 1)) - 1);
        const sx = (v, n) => (v << (32 - n)) >> (32 - n);
        const R = (i) => `${ABI[i]} (x${i})`;
        if (op === 0x33) return { fmt: "R", fields: [["funct7", 31, 25], ["rs2", 24, 20, R(bits(24, 20))], ["rs1", 19, 15, R(bits(19, 15))], ["funct3", 14, 12], ["rd", 11, 7, R(bits(11, 7))], ["opcode", 6, 0]] };
        if (op === 0x23) return { fmt: "S", imm: sx((bits(31, 25) << 5) | bits(11, 7), 12), fields: [["imm[11:5]", 31, 25], ["rs2", 24, 20, R(bits(24, 20))], ["rs1", 19, 15, R(bits(19, 15))], ["funct3", 14, 12], ["imm[4:0]", 11, 7], ["opcode", 6, 0]] };
        if (op === 0x63) {
            const imm = sx((bits(31, 31) << 12) | (bits(7, 7) << 11) | (bits(30, 25) << 5) | (bits(11, 8) << 1), 13);
            return { fmt: "B", imm, fields: [["imm[12|10:5]", 31, 25], ["rs2", 24, 20, R(bits(24, 20))], ["rs1", 19, 15, R(bits(19, 15))], ["funct3", 14, 12], ["imm[4:1|11]", 11, 7], ["opcode", 6, 0]] };
        }
        if (op === 0x37 || op === 0x17) return { fmt: "U", imm: word & 0xfffff000, fields: [["imm[31:12]", 31, 12], ["rd", 11, 7, R(bits(11, 7))], ["opcode", 6, 0]] };
        if (op === 0x6f) {
            const imm = sx((bits(31, 31) << 20) | (bits(19, 12) << 12) | (bits(20, 20) << 11) | (bits(30, 21) << 1), 21);
            return { fmt: "J", imm, fields: [["imm[20|10:1|11|19:12]", 31, 12], ["rd", 11, 7, R(bits(11, 7))], ["opcode", 6, 0]] };
        }
        return { fmt: "I", imm: word >> 20, fields: [["imm[11:0]", 31, 20], ["rs1", 19, 15, R(bits(19, 15))], ["funct3", 14, 12], ["rd", 11, 7, R(bits(11, 7))], ["opcode", 6, 0]] };
    }

    function paintEncoding() {
        const box = elem("encoding");
        const current = cpu && !cpu.halted ? cpu.current() : null;
        if (!current) {
            box.innerHTML = '<p class="rv-empty">No instruction to decode.</p>';
            elem("encSummary").textContent = cpu?.halted ? "The program has ended." : "Assemble a program first.";
            return;
        }
        const word = cpu.program.words[cpu.pc / 4];
        const { fmt, fields, imm } = fieldsOf(word);
        let bitsRow = "";
        let idxRow = "";
        fields.forEach(([, hi, lo], f) => {
            for (let b = hi; b >= lo; b--) {
                bitsRow += `<span class="rv-bit f${f}" style="grid-column:${32 - b}">${(word >>> b) & 1}</span>`;
            }
        });
        for (const b of [31, 24, 19, 14, 11, 6, 0]) idxRow += `<span style="grid-column:${32 - b}">${b}</span>`;
        const labels = fields.map(([name, hi, lo, extra], f) => {
            const v = (word >>> lo) & ((2 ** (hi - lo + 1)) - 1);
            return `<span class="rv-field f${f}" style="grid-column:${32 - hi} / ${33 - lo}"><b>${name}</b><i>${extra ?? `${v} · 0b${v.toString(2).padStart(hi - lo + 1, "0")}`}</i></span>`;
        }).join("");
        box.innerHTML = `<div class="rv-bits rv-idx">${idxRow}</div><div class="rv-bits">${bitsRow}</div><div class="rv-bits rv-labels">${labels}</div>`;
        const mnemonic = current.source.split(/\s+/)[0].toLowerCase();
        elem("encSummary").innerHTML = `<b>${fmt}-type</b> · <code>${toHex(word)}</code> · ${mnemonic}${imm !== undefined ? ` · immediate ${imm}` : ""}${current.expansion ? ` · part ${current.expansion} of a pseudo-instruction` : ""}`;
    }

    // ---------------- memory and trace ----------------
    function paintMemory(highlight) {
        const lastWrite = highlight ? cpu?.lastWrite : null;
        const sp = cpu ? cpu.registers[2] >>> 0 : 0;
        memoryRows.forEach((cells, index) => {
            const start = memoryStart + index * 4;
            const position = start - MEMORY_BASE;
            writeText(cells[0], toHex(start, 4) + (sp === start ? " ← sp" : ""));
            for (let i = 0; i < 4; i++) {
                const address = start + i;
                writeText(cells[i + 1], cpu ? cpu.memory.getUint8(position + i).toString(16).padStart(2, "0") : "00");
                cells[i + 1].toggleAttribute("data-written", !!lastWrite &&
                    address >= lastWrite.address && address < lastWrite.address + lastWrite.width);
            }
            writeText(cells[5], cpu ? (displayHex ? toHex(cpu.memory.getUint32(position, true)) : String(cpu.memory.getInt32(position, true))) : "0");
        });
    }

    function record() {
        const l = cpu.last;
        if (!l) return;
        const ins = cpu.program.instructions[l.pc / 4];
        let effect = "";
        if (l.word === 0x00100073) effect = "halt";
        else if (l.write) effect = `mem[${toHex(l.write.address, 4)}] ← ${toHex(l.write.value, l.write.width * 2)}`;
        else if (l.rd) effect = `${ABI[l.rd]} ← ${fmt(l.value)}`;
        if (l.taken) effect += `${effect ? " · " : ""}jump → ${toHex(l.next, 4)}`;
        trace.unshift({ n: cpu.count, pc: l.pc, src: ins?.source ?? "", effect: effect || "—" });
        if (trace.length > TRACE) trace.pop();
    }

    function paintTrace() {
        elem("trace").innerHTML = trace.length
            ? trace.map((t) => `<tr><td>${t.n}</td><td>${toHex(t.pc, 4)}</td><td></td><td>${t.effect}</td></tr>`).join("")
            : '<tr><td colspan="4" class="rv-empty">Step to fill the trace.</td></tr>';
        [...elem("trace").rows].forEach((tr, i) => { if (trace[i]) tr.cells[2].textContent = trace[i].src; });
    }

    function paint(highlight = false) {
        const pc = cpu?.pc ?? 0;
        const current = cpu?.halted ? null : cpu?.current();
        elem("pc").textContent = toHex(pc);
        elem("count").textContent = (cpu?.count ?? 0).toLocaleString("en");
        elem("state").textContent = !cpu ? "not assembled" : failed ? "fault" : cpu.halted ? "halted" : running ? "running" : "ready";
        elem("next-source").textContent = current
            ? `${toHex(pc, 4)}  ${current.source}${current.expansion ? ` [${current.expansion}]` : ""}  (line ${current.line + 1})`
            : cpu?.halted ? "Program finished (ebreak)." : "—";

        registerCells.forEach(({ cell, value, previous }, index) => {
            const number = cpu?.registers[index] ?? 0;
            writeText(value, fmt(number));
            cell.toggleAttribute("data-changed", highlight && number !== previous);
            registerCells[index].previous = number;
        });
        paintMemory(highlight);
        paintListing();
        paintGutter();
        paintEncoding();
        paintTrace();

        const dirty = source.value !== assembledSource;
        stepButton.disabled = !cpu || cpu.halted || running || failed || dirty;
        runButton.disabled = !running && (!cpu || cpu.halted || failed || dirty);
        writeText(runButton, running ? "Pause" : "Run");
        resetButton.disabled = !cpu || dirty || running;
        assembleButton.disabled = running;
        source.readOnly = running;
        sample.disabled = running;
        document.querySelectorAll("[data-format]").forEach((b) => b.setAttribute("aria-pressed", String((b.dataset.format === "hex") === displayHex)));
    }

    function stopRun() {
        running = false;
        cancelAnimationFrame(frameId);
        clearTimeout(timer);
    }

    function assembleSource() {
        stopRun();
        failed = false;
        errorLine = -1;
        trace = [];
        try {
            cpu = new Cpu(assemble(source.value));
            assembledSource = source.value;
            breakpoints = new Set([...breakpoints].filter((pc) => pc < cpu.program.words.length * 4));
            announce(`Assembled ${cpu.program.words.length} machine instructions (${cpu.program.words.length * 4} bytes).`);
        } catch (error) {
            cpu = null;
            assembledSource = "";
            errorLine = error.line ?? -1;
            announce(error.message, true);
        }
        elem("bpCount").textContent = String(breakpoints.size);
        paint();
    }

    function loadSample() {
        source.value = examples[sample.value].code;
        memoryStart = MEMORY_BASE;
        memoryAddress.value = toHex(memoryStart, 4);
        breakpoints = new Set();
        assembleSource();
    }

    function fail(error) {
        stopRun();
        failed = true;
        const line = cpu.current()?.line;
        errorLine = line ?? -1;
        announce((line === undefined ? "" : `Line ${line + 1}: `) + error.message, true);
    }

    function stepOnce() {
        cpu.step();
        record();
        if (cpu.halted) { stopRun(); announce(`ebreak reached after ${cpu.count.toLocaleString("en")} instructions.`); }
    }

    function runSlice() {
        if (!running) return;
        try {
            const slice = Math.min(stepsLeft, STEPS_PER_FRAME);
            for (let index = 0; index < slice && !cpu.halted; index++) {
                stepOnce();
                stepsLeft--;
                if (breakpoints.has(cpu.pc) && !cpu.halted) {
                    stopRun();
                    announce(`Stopped at breakpoint ${toHex(cpu.pc, 4)}.`);
                    break;
                }
            }
            if (running && stepsLeft === 0) {
                stopRun();
                announce("Paused after 50,000 steps. Check for an endless loop, or press Run to continue.");
            }
        } catch (error) {
            fail(error);
        }
        paint(true);
        if (running) {
            if (elem("speed").value === "full") frameId = requestAnimationFrame(runSlice);
            else timer = setTimeout(runSlice, 1000 / Number(elem("speed").value));
        }
    }

    sample.addEventListener("change", loadSample);
    assembleButton.addEventListener("click", assembleSource);
    source.addEventListener("input", () => {
        announce(source.value === assembledSource ? "Source is assembled." : "Source changed: assemble again.");
        paint();
    });
    source.addEventListener("scroll", () => { gutter.scrollTop = source.scrollTop; });
    source.addEventListener("keydown", (event) => {
        if (event.key === "Tab") {
            event.preventDefault();
            const { selectionStart: s, selectionEnd: e } = source;
            source.setRangeText("    ", s, e, "end");
            source.dispatchEvent(new Event("input"));
        }
        if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) { event.preventDefault(); assembleSource(); }
    });
    stepButton.addEventListener("click", () => {
        try {
            stepOnce();
            if (!cpu.halted) announce("Stepped. Highlighted registers and bytes changed in that step.");
        } catch (error) {
            fail(error);
        }
        paint(true);
    });
    runButton.addEventListener("click", () => {
        if (running) {
            stopRun();
            announce("Paused. Step to inspect, or Run to continue.");
            paint();
            return;
        }
        running = true;
        stepsLeft = MAX_STEPS;
        announce("Running.");
        paint();
        runSlice();
    });
    resetButton.addEventListener("click", () => {
        stopRun();
        cpu = new Cpu(cpu.program);
        failed = false;
        errorLine = -1;
        trace = [];
        announce("Registers and memory cleared; sp = 0x00002000, PC = 0.");
        paint();
    });
    document.querySelectorAll("[data-format]").forEach((b) => b.addEventListener("click", () => {
        displayHex = b.dataset.format === "hex";
        paint();
    }));
    elem("clearBp").addEventListener("click", () => { breakpoints.clear(); elem("bpCount").textContent = "0"; paintListing(); });
    function showMemory(address) {
        memoryStart = Math.min(Math.max(MEMORY_BASE, address & ~3), MEMORY_BASE + MEMORY_SIZE - VIEW_WORDS * 4);
        memoryAddress.value = toHex(memoryStart, 4);
        paintMemory(false);
    }
    elem("memory-form").addEventListener("submit", (event) => {
        event.preventDefault();
        try {
            const address = parseInteger(memoryAddress.value.trim());
            if (address < MEMORY_BASE || address >= MEMORY_BASE + MEMORY_SIZE) throw new Error("Enter an address between 0x1000 and 0x1fff.");
            elem("memory-info").classList.remove("is-error");
            elem("memory-info").textContent = "Four bytes per row, lowest address first.";
            showMemory(address);
        } catch (error) {
            elem("memory-info").classList.add("is-error");
            elem("memory-info").textContent = error.message;
        }
    });
    elem("memData").addEventListener("click", () => showMemory(MEMORY_BASE));
    elem("memStack").addEventListener("click", () => showMemory(cpu ? (cpu.registers[2] >>> 0) - 8 : MEMORY_BASE + MEMORY_SIZE - 32));
    window.addEventListener("keydown", (event) => {
        if (event.target === source || event.target.closest("input, select")) return;
        if (event.key === "s" || event.key === "S") { if (!stepButton.disabled) stepButton.click(); }
        if (event.key === "r" || event.key === "R") { if (!runButton.disabled) runButton.click(); }
    });

    loadSample();
}
