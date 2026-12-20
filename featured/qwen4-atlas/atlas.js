const $ = selector => document.querySelector(selector);
const state = { mode: 'overview', open: new Set(), layer: 1, length: 4096 };
let routes = [];

const LENGTH_PRESETS = [
  { val: 64, label: '64' },
  { val: 128, label: '128' },
  { val: 4096, label: '4K' },
  { val: 65536, label: '64K' },
  { val: 1048576, label: '1M' }
];

const paths = {
  text: 'M3 5h18M12 5v14M8 19h8',
  vision: 'M3 4h18v16H3zM4 17l6-6 3 3 3-4 4 6',
  embed: 'M3 6h6v5H3zM15 6h6v5h-6zM6 11v4l6 4 6-4v-4',
  backbone: 'm2 8 10-5 10 5-10 5zM3 12l9 5 9-5M3 16l9 5 9-5',
  hc: 'M4 5h16M4 10h16M4 15h16M4 20h16',
  ple: 'M4 6h7v5H4zM13 6h7v5h-7zM4 13h16v5H4z',
  deltanet: 'M3 12h4l3-7 4 14 3-7h4',
  qsa: 'M4 7l8 10 8-10M4 7h16M12 17V3',
  moe: 'M12 3v6M4 18v-5l8-4 8 4v5M12 9v9',
  output: 'M4 19v-6m5 6V5m5 14V9m5 10V3',
  mtp: 'M5 12h14m-4-4 4 4-4 4M5 6h6M5 18h6'
};

const themes = {
  text: 'blue', vision: 'mint', embed: 'blue', backbone: 'blue',
  hc: 'violet', ple: 'pink', deltanet: 'mint', qsa: 'blue',
  moe: 'gold', output: 'mint', mtp: 'violet'
};

const titles = {
  text: 'Text embedding',
  vision: '27-layer native vision encoder',
  embed: 'Multimodal fusion · M-RoPE · 4-stream expansion',
  backbone: '40-layer 3:1 hybrid trunk',
  hc: '4-stream gated residual',
  ple: 'N-gram PLE injected at layer 2',
  deltanet: 'Gated DeltaNet',
  qsa: 'Qwen Sparse Attention (QSA)',
  moe: 'Sparse MoE, 8 of 256',
  output: '4-stream collapse · LM head & MTP',
  mtp: '1-layer full-attention hybrid MTP head'
};

const secondary = {
  text: '248,320 × 2,048 (untied)',
  vision: '27 layers · 2×16×16 · 2×2 merge',
  embed: '3D M-RoPE on the first 64 dims · 4×2,048 residual streams',
  backbone: 'L00–L39 · 30 DeltaNet + 10 QSA · L01 PLE',
  hc: '4 × 2,048 · rank-256 read / 2σ write',
  ple: '16 prime hash heads · 20.48B table · dilated conv',
  deltanet: 'Linear recurrence · 16 QK : 32 V × 128',
  qsa: '16:2 GQA (d = 256) · Top-512 compressed-block indexer',
  moe: '8 / 256 routed + 1 gated shared · intermediate 512',
  output: '4×2,048 → 2,048 → 248,320 + 2B MTP',
  mtp: '1 full_attention layer · reuses the trunk embeddings'
};

const layerLabel = n => 'L' + String(n).padStart(2, '0');
const row = (...parts) => '<div class="row' + (parts.length > 1 ? ' split' : '') + '">' + parts.join('') + '</div>';
const seq = (...parts) => '<div class="internal">' + parts.join('') + '</div>';
function line(a, b, alt = false) { routes.push({ a, b, alt }); }

function term(id, name, sub = '', style = '') {
  return '<div class="terminal ' + style + '" data-port="' + id + '"><strong>' + name + '</strong>' + (sub ? '<small>' + sub + '</small>' : '') + '</div>';
}

function node(id, type, body, sub = secondary[type], title = titles[type]) {
  const open = state.open.has(id);
  const traced = window.activeTraceTarget && window.activeTraceTarget() === id;
  return '<div class="box ' + themes[type] + (open ? ' open' : '') + (traced ? ' traced' : '') + '" data-port="' + id + '">' +
    '<button type="button" class="cap" data-toggle="' + id + '" aria-expanded="' + open + '">' +
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + (paths[type] || paths.qsa) + '"/></svg>' +
      '<span><b>' + title + '</b><small>' + sub + '</small></span>' +
      '<span aria-hidden="true" class="mark">' + (open ? '−' : '+') + '</span>' +
    '</button>' +
    (open ? '<div class="body">' + body() + '</div>' : '') +
  '</div>';
}

function facts(key) {
  return '<div class="metrics">' + info[key].rows.map(([k, v]) => '<span>' + k + ' <strong>' + v + '</strong></span>').join('') + '</div>';
}

function groupExpandBar(childIds) {
  const allOpen = childIds.every(cid => state.open.has(cid));
  return '<div class="group-toggle-bar"><button type="button" class="mini-expand" data-expand-group="' + childIds.join(',') + '" data-expand-state="' + (allOpen ? 'open' : 'closed') + '">' + (allOpen ? 'Collapse this block’s formulas' : 'Expand every formula in this block') + '</button></div>';
}

const moduleOps = {
  text: [['ids', 'Tokenisation and integer ids', '248,320-token vocabulary'], ['lookup', 'Vocabulary lookup', 'Untied, 2,048 wide']],
  vision: [['vpatch', '2×16×16 spatio-temporal patches and position interpolation', 'RGB → 1,152'], ['vit', 'Native ViT blocks × 27', '16 heads · axial 2D RoPE'], ['vmerge', 'PatchMerger (2×2)', '4,608 → 2,048']],
  embed: [['merge', 'Write into multimodal slots', 'Replace the image/video placeholders'], ['mrope', '3D interleaved partial M-RoPE', 'First 64 / 256 dims [11,11,10]'], ['hcExpand', 'Expand into 4 residual streams', '2,048 → 4 × 2,048']],
  ple: [['pleHash', '16-head n-gram prime-hash lookup', '20.48B table · 2/3-gram'], ['pleInject', 'Signed-sqrt gate and dilated conv', 'k = 4, d = 3 → injected into 4 streams']],
  mtp: [['mtp', '1-layer full-attention hybrid MTP prediction', 'Reuses the embeddings · ~2B multi-step drafts']]
};

function basic(id, type) {
  return node(id, type, () => opChain(id, moduleOps[type], type) + facts(type));
}

function deltanetBlock(id) {
  return node(id, 'deltanet', () => {
    const qkv = id + '-qkv', gate = id + '-gate', rec = id + '-rec', out = id + '-out';
    line(qkv, rec); line(gate, rec); line(rec, out);
    return groupExpandBar([qkv, gate, rec, out]) + seq(
      row(
        opNode(qkv, 'gdnQkv', 'deltanet', 'Fused QKV projection and short conv', 'Conv1d(4) + 16→32 reuse + L2 norm'),
        opNode(gate, 'gdnGate', 'deltanet', 'Per-head forget gate α & step β', 'Scalar decay and update step for 32 V heads')
      ),
      row(opNode(rec, 'gdnRec', 'deltanet', 'Gated delta-rule state recurrence', 'Constant FP32 state [32, 128, 128]')),
      row(opNode(out, 'gdnOut', 'deltanet', 'Gated RMSNorm and output projection', 'Sigmoid gate → 2,048'))
    ) + facts('deltanet');
  });
}

function qsaBlock(id) {
  return node(id, 'qsa', () => {
    const qkv = id + '-qkv', idx = id + '-idx', attn = id + '-attn', out = id + '-out';
    line(qkv, attn); line(idx, attn, true); line(attn, out);
    return groupExpandBar([qkv, idx, attn, out]) + seq(
      row(
        opNode(qkv, 'qsaQkv', 'qsa', '16:2 GQA projection and partial M-RoPE', 'Joint Q+G projection · QK-norm · first 64 dims rotated'),
        opNode(idx, 'qsaIndex', 'qsa', '4:1 MQA compressed sparse indexer', '4-token mean blocks · 4-head ReLU · Top-512 blocks')
      ),
      row(opNode(attn, 'qsaAttn', 'qsa', 'Sparse GQA causal attention', 'Attends only to ≤ 2,048 + 3 selected KV slots')),
      row(opNode(out, 'qsaOut', 'qsa', 'Sigmoid output gate and projection', 'Full-rank gate ⊙ O → 2,048'))
    ) + facts('qsa');
  });
}

function moeBlock(id) {
  return node(id, 'moe', () => {
    const rt = id + '-route', ex = id + '-exp', sh = id + '-shared', jn = id + '-join';
    line(rt, ex); line(ex, jn); line(sh, jn);
    return groupExpandBar([rt, ex, sh, jn]) + seq(
      row(
        opNode(rt, 'moeRoute', 'moe', '256-expert softmax router', 'FP32 softmax · Top-8 renormalised'),
        opNode(sh, 'moeShared', 'moe', '1 gated shared expert', 'SwiGLU (512) × sigmoid scalar gate')
      ),
      row(opNode(ex, 'moeExperts', 'moe', '8 selected SwiGLU routed experts', '2,048 → 512 → 2,048, weighted merge')),
      row(opNode(jn, 'moeJoin', 'moe', 'Merge routed and shared branches', 'Y_routed + Y_shared'))
    ) + facts('moe');
  });
}

function outputBlock() {
  return node('output', 'output', () => {
    const chain = opChain('output', [
      ['outCollapse', 'Final 4-stream collapse and read-out', '4×2,048 → 2,048 · last position'],
      ['logits', 'Untied vocabulary projection', '2,048 → 248,320'],
      ['sample', 'Pick the next token', 'Greedy / temperature sampling']
    ], 'output');
    return chain +
      '<div class="frame"><p>Optional multi-step speculative decoding path (loaded by the inference engine on demand)</p>' + row(basic('mtp-head', 'mtp')) + '</div>' +
      facts('output');
  });
}

function layerStrip(current) {
  const pills = Array.from({ length: config.layers }, (_, n) => {
    const m = isFullLayer(n) ? 'full' : 'kda';
    const ple = isPleLayer(n);
    return '<button type="button" class="l-pill m-' + m + (n === current ? ' active' : '') + (ple ? ' engram' : '') +
      '" data-pick="' + n + '" title="' + layerLabel(n) + ' · ' + (m === 'full' ? 'QSA sparse full attention' : 'Gated DeltaNet') +
      (ple ? ' · 1-based layer 2 N-gram PLE' : '') + '">' + String(n).padStart(2, '0') + '</button>';
  }).join('');
  return '<div class="layer-strip-wrap">' +
    '<div class="layer-strip" role="group" aria-label="40 layers: 3:1 hybrid attention and the layer-2 N-gram PLE (each row of 20 layers = 5 groups of 3:1)">' + pills + '</div>' +
    '<div class="strip-legend"><span><i class="sw kda"></i>Gated DeltaNet linear attention (30)</span><span><i class="sw full"></i>QSA sparse full attention (10: L03/07/…/39)</span><span><i class="sw eng"></i>L01 (layer 2) 20.48B N-gram PLE</span></div>' +
  '</div>';
}

function backboneBlock() {
  const i = state.layer;
  const desc = layerInfo(i);
  const options = Array.from({ length: config.layers }, (_, n) =>
    '<option value="' + n + '"' + (i === n ? ' selected' : '') + '>' + layerInfo(n).name + '</option>'
  ).join('');

  const controls = '<div class="controls"><label for="pick-layer">Layer</label>' +
    '<button type="button" data-step="-1" aria-label="Previous layer"' + (i === 0 ? ' disabled' : '') + '>‹</button>' +
    '<select id="pick-layer" data-layer="layer">' + options + '</select>' +
    '<button type="button" data-step="1" aria-label="Next layer"' + (i === config.layers - 1 ? ' disabled' : '') + '>›</button>' +
    '<span class="layer-facts-inline">' + desc.attnKind + (desc.hasPle ? ' + layer-2 PLE' : '') + ' · group ' + desc.groupIdx + '/10</span></div>';

  const p = 'L' + i;
  const pleId = p + '-ple', hc1 = p + '-hc1', attn = p + '-attn', hcw1 = p + '-hcw1';
  const hc2 = p + '-hc2', ffn = p + '-ffn', hcw2 = p + '-hcw2';
  const parts = [];

  if (desc.hasPle) {
    parts.push(row(basic(pleId, 'ple')));
    line(pleId, hc1);
  }
  parts.push(row(opNode(hc1, 'hcRead', 'hc', '4-stream gated read (before attention)', 'Grouped RMSNorm → rank 256 → 2,048 + 2σ write gate')));
  parts.push(row(isFullLayer(i) ? qsaBlock(attn) : deltanetBlock(attn)));
  parts.push(row(opNode(hcw1, 'hcWrite', 'hc', 'Attention output gated back into the 4 streams', 'H ← H + g_attn · Y_attn')));
  parts.push(row(opNode(hc2, 'hcRead', 'hc', '4-stream gated read (before the MoE)', 'Grouped RMSNorm → rank 256 → 2,048 + 2σ write gate')));
  parts.push(row(moeBlock(ffn)));
  parts.push(row(opNode(hcw2, 'hcWrite', 'hc', 'MoE output gated back into the 4 streams', 'H ← H + g_mlp · Y_mlp')));

  line(hc1, attn);
  line(attn, hcw1);
  line(hcw1, hc2);
  line(hc2, ffn);
  line(ffn, hcw2);

  return controls + layerStrip(i) + '<p>' + desc.desc + '</p>' +
    '<div class="mhc-bus-frame">' +
      '<div class="mhc-bus-head"><strong>4-stream gated residual bus (gated residual · 4 × 2,048 = 8,192 dims)</strong><span>every layer’s attention and MoE read through a rank-256 gate and write back to the 4 streams with a 2σ scalar gate</span></div>' +
      '<div class="frame"><p>' + layerLabel(i) + ' · order within the layer' + (desc.hasPle ? '(the entry includes the 1-based layer-2 N-gram PLE injection)' : '') + '</p>' + seq(...parts) + '</div>' +
    '</div>';
}

function stage() {
  routes = [];
  const decode = state.mode === 'decode', prefill = state.mode === 'prefill';
  const first = decode ? row(basic('text', 'text')) : row(basic('text', 'text'), basic('vision', 'vision'));
  line('text', 'embed');
  if (!decode) line('vision', 'embed');
  line('embed', 'backbone');
  line('backbone', 'output');
  line('output', 'next');

  const bbSub = prefill
    ? state.length.toLocaleString() + ' positions · 30 chunked DeltaNet + 10 sparse QSA'
    : decode ? 'Current token · 30 recurrent DeltaNet + 10 sparse QSA' : secondary.backbone;

  return first +
    row(basic('embed', 'embed')) +
    row(node('backbone', 'backbone', () => backboneBlock(), bbSub)) +
    row(outputBlock()) +
    row(term('next', 'Next token', '', 'end'));
}

function draw() {
  drawMacroWires(routes);
}

function renderModeMetrics() {
  const box = $('#mode-metrics');
  if (state.mode === 'overview') { box.hidden = true; box.innerHTML = ''; return; }
  // 30 Gated DeltaNet layers: constant FP32 SSM state = 30 * 32 * 128 * 128 * 4B = 62,914,560 B (60.00 MiB)
  const gdnStateBytes = 30 * 32 * 128 * 128 * 4;
  // 10 QSA layers: BF16 GQA KV = 10 * 2 * 2 * 256 * 2B = 20,480 B/tok (20.0 KiB/tok)
  // + compressed indexer K (128 dims per 4 tokens, BF16) = 10 * (128 / 4) * 2B = 640 B/tok (0.625 KiB/tok)
  const qsaKvPerTok = 10 * 2 * 2 * 256 * 2;
  const qsaIdxPerTok = 10 * (128 / 4) * 2;
  if (state.mode === 'prefill') {
    const N = state.length;
    const qsaBytes = N * (qsaKvPerTok + qsaIdxPerTok);
    const total = gdnStateBytes + qsaBytes;
    const vanillaMha = N * 40 * 2 * 16 * 256 * 2; // 40 layers dense 16-head MHA (head_dim=256) BF16 baseline
    const ratio = (total / vanillaMha) * 100;
    box.hidden = false;
    box.innerHTML =
      '<div class="mm-item"><span>Constant state of 30 Gated DeltaNet layers</span><strong>' + formatBytes(gdnStateBytes) + '</strong><small>30 × 32 × 128² (FP32 SSM; plus 1.88 MiB of BF16 short-conv state)</small></div>' +
      '<div class="mm-item"><span>QSA KV + 4-token index cache (10 layers)</span><strong>' + formatBytes(qsaBytes) + '</strong><small>20.0 KiB/tok KV + 0.625 KiB/tok index keys (BF16) × ' + N.toLocaleString() + '</small></div>' +
      '<div class="mm-item"><span>Hybrid cache in total vs. 40 dense MHA layers</span><strong>' + formatBytes(total) + '</strong><small>vs. 40 layers of full BF16 MHA (' + formatBytes(vanillaMha) + '): ' + ratio.toFixed(1) + '%</small>' +
        '<div class="mm-bar"><i style="width:' + Math.max(3, Math.min(100, ratio)) + '%"></i></div></div>';
    return;
  }
  box.hidden = false;
  box.innerHTML =
    '<div class="mm-item"><span>Active per step</span><strong>~3B / 35B trunk</strong><small>8 / 256 routed + 1 shared · plus a 20.48B PLE (can be offloaded to CPU) + 2B MTP</small></div>' +
    '<div class="mm-item"><span>DeltaNet decode cost (30 layers)</span><strong>O(1), constant</strong><small>each step updates 60.0 MiB of FP32 recurrent state; memory does not depend on the 1M length</small></div>' +
    '<div class="mm-item"><span>QSA sparse retrieval budget (10 layers)</span><strong>≤ 2,048 + 3 tok</strong><small>the 4:1 MQA indexer picks the Top-512 blocks · the cache grows by only 20.625 KiB/tok</small></div>';
}

function updateDock() {
  const dock = $('#floating-dock');
  const show = state.open.size > 0 && window.scrollY > 300;
  dock.hidden = !show;
  if (show) $('#dock-status').textContent = 'Expanded: ' + state.open.size + ' blocks';
}

function syncHash(push = false) {
  const p = new URLSearchParams();
  if (state.mode !== 'overview') p.set('mode', state.mode);
  if (state.mode === 'prefill' && state.length !== 4096) p.set('len', String(state.length));
  if (state.layer !== 1) p.set('layer', String(state.layer));
  if (state.open.size) p.set('open', [...state.open].join(','));
  syncAtlasHash(p, push);
}

function loadHash() {
  const raw = window.location.hash.replace(/^#/, '');
  state.mode = 'overview';
  state.length = 4096;
  state.layer = 1;
  state.open.clear();
  if (!raw) return;
  const p = new URLSearchParams(raw);
  const mode = p.get('mode');
  if (['overview', 'prefill', 'decode'].includes(mode)) state.mode = mode;
  if (p.has('len')) {
    const len = Number(p.get('len'));
    if (LENGTH_PRESETS.some(x => x.val === len)) state.length = len;
  }
  if (p.has('layer')) {
    const l = Number(p.get('layer'));
    if (Number.isInteger(l) && l >= 0 && l < config.layers) state.layer = l;
  }
  const open = p.get('open');
  if (open) open.split(',').filter(Boolean).forEach(id => state.open.add(id));
}

function render(pushHistory = false) {
  document.querySelectorAll('[data-mode]').forEach(el => el.setAttribute('aria-pressed', String(el.dataset.mode === state.mode)));
  $('#reset').disabled = !state.open.size;
  $('#title').textContent = { overview: 'Model graph', prefill: 'Prefill · reading the prompt', decode: 'Decode · one token at a time' }[state.mode];
  $('#guide').textContent = {
    overview: 'Click any node to expand it in place, layer by layer, down to single atomic formulas. The 40-layer trunk alternates 3 Gated DeltaNet : 1 QSA, layer 2 (L01) injects a 20B N-gram PLE, and every layer runs on a 4-stream gated residual bus.',
    prefill: 'The 30 Gated DeltaNet layers write their constant 60 MiB state in parallel with a chunked UT transform over 64-token chunks; the 10 QSA layers write only 20.625 KiB/tok of KV and 4-token compressed index keys.',
    decode: 'A new token passes through the 40-layer 4-stream trunk: 30 DeltaNet layers with O(1) recurrence and 10 QSA layers that pick the Top-512 blocks through the indexer; a 1-layer hybrid MTP can draft several steps ahead.'
  }[state.mode];
  $('#phase').innerHTML = state.mode === 'prefill'
    ? '<div class="len-group" role="group" aria-label="Input length"><span>Input length</span>' +
        LENGTH_PRESETS.map(p => '<button type="button" data-length="' + p.val + '" aria-pressed="' + (p.val === state.length) + '">' + p.label + '</button>').join('') +
      '</div>'
    : '';
  renderModeMetrics();
  $('#diagram').innerHTML = stage();
  draw();
  updateDock();
  syncHash(pushHistory);
}

function keepPlace(anchor, selector, mutate) {
  const y = anchor.getBoundingClientRect().top;
  mutate(); render();
  const next = document.querySelector(selector);
  if (next) { window.scrollBy(0, next.getBoundingClientRect().top - y); next.focus({ preventScroll: true }); }
}

function toggle(el) {
  const id = el.dataset.toggle;
  keepPlace(el, '[data-toggle="' + id + '"]', () => {
    if (state.open.has(id)) state.open.delete(id);
    else state.open.add(id);
  });
}

document.addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.toggle) { toggle(b); return; }
  if (b.dataset.expandGroup) {
    const ids = b.dataset.expandGroup.split(',').filter(Boolean);
    const collapse = b.dataset.expandState === 'open';
    keepPlace(b, '[data-expand-group="' + b.dataset.expandGroup + '"]', () => {
      ids.forEach(cid => { if (collapse) state.open.delete(cid); else state.open.add(cid); });
    });
    return;
  }
  if (b.dataset.mode) { state.mode = b.dataset.mode; render(true); window.scrollTo(0, 0); return; }
  if (b.dataset.length) { state.length = Number(b.dataset.length); render(); return; }
  if (b.dataset.step) { keepPlace(b, '#pick-layer', () => { state.layer += Number(b.dataset.step); }); return; }
  if (b.dataset.pick !== undefined) { keepPlace(b, '#pick-layer', () => { state.layer = Number(b.dataset.pick); }); return; }
  if (b.id === 'reset' || b.id === 'dock-reset') { state.open.clear(); examples.clear(); render(); window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
  if (b.id === 'dock-top') { window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
  if (b.id === 'theme-toggle') { toggleTheme(); return; }
  if (b.id === 'refs') { $('#sources').showModal(); return; }
  if (b.classList.contains('close')) { b.closest('dialog')?.close(); return; }
  if (b.id === 'share' && navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(window.location.href).then(() => {
      $('#share-label').textContent = 'Copied';
      setTimeout(() => { $('#share-label').textContent = 'Share'; }, 1400);
    }).catch(() => {});
  }
});

document.addEventListener('change', e => {
  if (e.target.dataset.layer) keepPlace(e.target, '#pick-layer', () => { state.layer = Number(e.target.value); });
});

document.addEventListener('keydown', e => {
  if (e.key !== 'Escape' || $('#sources').open || e.target.matches('select')) return;
  const parent = e.target.closest('.box.open');
  if (!parent) return;
  e.preventDefault();
  toggle(parent.querySelector(':scope > .cap'));
});

window.addEventListener('scroll', updateDock, { passive: true });
window.addEventListener('hashchange', () => { loadHash(); render(); });
window.addEventListener('popstate', () => { loadHash(); render(); });
new ResizeObserver(draw).observe($('#diagram'));

loadHash();
render();
