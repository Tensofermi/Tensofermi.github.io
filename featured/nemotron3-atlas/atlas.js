// Interactive canvas controller for NVIDIA Nemotron 3 Super 120B-A12B Architecture Atlas.
const $ = selector => document.querySelector(selector);
const state = { mode: 'overview', open: new Set(), layer: 0, length: 4096 };
let routes = [];

const LENGTH_PRESETS = [
  { val: 64, label: '64' },
  { val: 4096, label: '4K' },
  { val: 65536, label: '64K' },
  { val: 262144, label: '256K' },
  { val: 1048576, label: '1M' }
];

const paths = {
  text: 'M3 5h18M12 5v14M8 19h8',
  backbone: 'm2 8 10-5 10 5-10 5zM3 12l9 5 9-5M3 16l9 5 9-5',
  norm: 'M4 12h16M7 7h10M7 17h10',
  mamba: 'M3 12h4l3-7 4 14 3-7h4',
  attn: 'M4 7l8 10 8-10M4 7h16M12 17V3',
  moe: 'M12 3v6M4 18v-5l8-4 8 4v5M12 9v9',
  output: 'M4 19v-6m5 6V5m5 14V9m5 10V3',
  mtp: 'M5 17l5-5 4 4 5-7M15 9h4v4'
};

const themes = {
  text: 'blue', backbone: 'blue', norm: 'violet',
  mamba: 'mint', attn: 'blue', moe: 'gold', output: 'mint', mtp: 'violet'
};

const titles = {
  text: 'Text input and token embedding',
  backbone: '88-layer heterogeneous single-operator trunk',
  norm: 'Pre-normalisation and residual',
  mamba: 'Mamba-2 selective state space (M)',
  attn: 'Sparse position-free 16:1 GQA attention (*)',
  moe: 'LatentMoE latent-space experts (E)',
  output: 'Final norm and LM head',
  mtp: 'MTP multi-token speculative head (*E)'
};

const secondary = {
  text: '131,072 × 4,096 · untied embeddings',
  backbone: 'L00–L87 · 40 M + 8 * + 40 E',
  norm: 'FP32 Pre-RMSNorm · d = 4,096',
  mamba: '128 × 64 · N = 128 · constant 4.00 MiB per layer',
  attn: 'NoPE · 32 Q / 2 KV · 1.0 KiB/tok per layer',
  moe: '4,096 → 1,024 · 22/512 ReLU² + 1 shared',
  output: 'norm_f → 4,096 → 131,072',
  mtp: '1 shared-weight layer (*E) · native speculative decoding'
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
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + (paths[type] || paths.attn) + '"/></svg>' +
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
  text: [['ids', 'Tokenisation and integer ids', '131,072-token vocabulary'], ['lookup', 'Vocabulary lookup', 'Separate, untied, 4,096 wide']],
  output: [['finalNorm', 'Final RMSNorm and last position', 'norm_f (4,096) → last position'], ['logits', 'Vocabulary projection lm_head', '4,096 → 131,072 (FP32)'], ['sample', 'Sample the next token', 'Greedy / T = 1.0, top_p = 0.95']],
  mtp: [['mtpHead', 'MTP shared-weight draft head', 'num_nextn = 1 · topology *E']]
};

function basic(id, type) {
  return node(id, type, () => opChain(id, moduleOps[type], type) + facts(type));
}

function mambaBlock(id) {
  return node(id, 'mamba', () => {
    const pj = id + '-proj', dc = id + '-disc', sc = id + '-scan', ot = id + '-out';
    line(pj, dc); line(pj, sc); line(dc, sc); line(sc, ot);
    return groupExpandBar([pj, dc, sc, ot]) + seq(
      row(
        opNode(pj, 'mambaProj', 'mamba', 'Input projection and causal conv', '4,096 → 18,560 · Conv1d(k=4) + SiLU'),
        opNode(dc, 'mambaDisc', 'mamba', 'Time-step discretisation and decay gate', 'softplus(dt) · dA = exp(dt·A) · 8 groups of B')
      ),
      row(opNode(sc, 'mambaScan', 'mamba', 'Selective state recurrence and read-out', 'Constant FP32 state [128, 64, 128] + D·x')),
      row(opNode(ot, 'mambaOut', 'mamba', 'Grouped gated RMSNorm and projection back', '8-group RMSNorm(y⊙SiLU(z)) → 4,096'))
    ) + facts('mamba');
  });
}

function attnBlock(id) {
  return node(id, 'attn', () => {
    const qkv = id + '-qkv', sc = id + '-score', ot = id + '-out';
    line(qkv, sc); line(sc, ot);
    return groupExpandBar([qkv, sc, ot]) + seq(
      row(opNode(qkv, 'attnQkv', 'attn', '16:1 GQA projection (NoPE)', '32 Q / 2 KV × 128 · no RoPE')),
      row(opNode(sc, 'attnScore', 'attn', 'Group broadcast and causal scaled attention', 'repeat_kv(×16) · 1M-context retrieval')),
      row(opNode(ot, 'attnOut', 'attn', 'Concatenate heads and project out', 'o_proj: 4,096 → 4,096'))
    ) + facts('attn');
  });
}

function moeBlock(id) {
  return node(id, 'moe', () => {
    const rt = id + '-route', dn = id + '-down', ex = id + '-exp', sh = id + '-shared', up = id + '-up';
    line(rt, ex); line(dn, ex); line(ex, up); line(sh, up);
    return groupExpandBar([rt, dn, sh, ex, up]) + seq(
      row(
        opNode(rt, 'moeRoute', 'moe', '512-expert sigmoid router', 'FP32 biased selection · Top-22 · ×5.0'),
        opNode(dn, 'moeDown', 'moe', '4× down-projection into the latent space', 'fc1_latent_proj: 4,096 → 1,024'),
        opNode(sh, 'moeShared', 'moe', '1 full-width shared expert', '4,096 → 5,376 → 4,096 · ReLU²')
      ),
      row(opNode(ex, 'moeExperts', 'moe', '22 latent routed experts', '1,024 → 2,688 → 1,024 · 2-matrix ReLU²')),
      row(opNode(up, 'moeUp', 'moe', 'Latent up-projection and branch merge', 'fc2_latent_proj (1,024→4,096) + shared'))
    ) + facts('moe');
  });
}

function layerStrip(current) {
  const pills = Array.from({ length: config.layers }, (_, n) => {
    const t = layerType(n);
    const ch = layerChar(n);
    const ord = layerOrdinal(n);
    const total = t === 'mamba' ? 40 : t === 'attn' ? 8 : 40;
    const label = t === 'mamba' ? 'Mamba-2 SSM' : t === 'attn' ? 'NoPE 16:1 GQA' : 'LatentMoE';
    return '<button type="button" class="l-pill m-' + t + (n === current ? ' active' : '') + '" data-pick="' + n + '" title="' + layerLabel(n) + ' · [' + ch + '] ' + label + ' (' + ord + '/' + total + ')">' + String(n).padStart(2, '0') + '<em>' + ch + '</em></button>';
  }).join('');
  return '<div class="layer-strip-wrap">' +
    '<div class="layer-strip" role="group" aria-label="Single-operator layout of the 88 layers (M: Mamba-2, *: NoPE GQA, E: LatentMoE)">' + pills + '</div>' +
    '<div class="strip-legend">' +
      '<span><i class="sw mamba"></i>M · Mamba-2 SSM (40 layers)</span>' +
      '<span><i class="sw attn"></i>* · sparse NoPE 16:1 GQA (8 layers: L07/16/25/36/47/58/69/78)</span>' +
      '<span><i class="sw moe"></i>E · LatentMoE ReLU² (40 layers)</span>' +
    '</div>' +
  '</div>';
}

function nextLayerOfType(type, current) {
  const list = type === 'mamba' ? MAMBA_LAYERS : type === 'attn' ? ATTN_LAYERS : MOE_LAYERS;
  if (layerType(current) !== type) return list[0];
  const idx = list.indexOf(current);
  return list[(idx + 1) % list.length];
}

function backboneBlock() {
  const i = state.layer;
  const desc = layerInfo(i);
  const options = Array.from({ length: config.layers }, (_, n) =>
    '<option value="' + n + '"' + (i === n ? ' selected' : '') + '>' + layerInfo(n).name + '</option>'
  ).join('');

  const quickJumps = '<div class="quick-jumps" role="group" aria-label="Jump by operator type">' +
    '<button type="button" class="qj-btn m-mamba' + (desc.type === 'mamba' ? ' is-cur' : '') + '" data-jump-type="mamba" title="Jump to a Mamba-2 (M) layer">Mamba-2 (M · 40)</button>' +
    '<button type="button" class="qj-btn m-attn' + (desc.type === 'attn' ? ' is-cur' : '') + '" data-jump-type="attn" title="Jump to a sparse NoPE GQA (*) layer">Attention (* · 8)</button>' +
    '<button type="button" class="qj-btn m-moe' + (desc.type === 'moe' ? ' is-cur' : '') + '" data-jump-type="moe" title="Jump to a LatentMoE (E) layer">LatentMoE (E · 40)</button>' +
  '</div>';

  const controls = '<div class="controls"><label for="pick-layer">Layer</label>' +
    '<button type="button" data-step="-1" aria-label="Previous layer"' + (i === 0 ? ' disabled' : '') + '>‹</button>' +
    '<select id="pick-layer" data-layer="layer">' + options + '</select>' +
    '<button type="button" data-step="1" aria-label="Next layer"' + (i === config.layers - 1 ? ' disabled' : '') + '>›</button>' +
    quickJumps +
    '<span class="layer-facts-inline">' + desc.kindLabel + ' · ' + desc.ord + '/' + desc.totalOfType + '</span></div>';

  const p = 'L' + i;
  const nm = p + '-norm', mx = p + '-mixer', rs = p + '-res';
  line(nm, mx);
  line(mx, rs);

  const mixerCard = desc.type === 'mamba'
    ? mambaBlock(mx)
    : desc.type === 'attn'
    ? attnBlock(mx)
    : moeBlock(mx);

  return controls + layerStrip(i) + '<p>' + desc.desc + '</p>' +
    '<div class="frame"><p>' + layerLabel(i) + ' [' + desc.ch + '] · single-operator order within the layer (Pre-RMSNorm → the one mixer → residual add)</p>' +
      seq(
        row(opNode(nm, 'preNorm', 'norm', 'Pre-RMSNorm', 'FP32 RMS normalisation · d = 4,096')),
        row(mixerCard),
        row(opNode(rs, 'resAdd', 'norm', 'Residual add, single stream', 'H′ = H + Y (no paired second sub-layer)'))
      ) +
    '</div>';
}

function stage() {
  routes = [];
  const prefill = state.mode === 'prefill', decode = state.mode === 'decode';
  line('text', 'backbone');
  line('backbone', 'output');
  if (!prefill) line('backbone', 'mtp', true);
  line('output', 'next');

  const bbSub = prefill
    ? state.length.toLocaleString() + ' positions · 40 chunked Mamba-2 + 8 NoPE GQA + 40 LatentMoE'
    : decode ? 'One token · 40 recurrent Mamba-2 + 8 NoPE GQA + 40 LatentMoE' : secondary.backbone;

  const tail = prefill
    ? row(basic('output', 'output'))
    : row(basic('output', 'output'), basic('mtp', 'mtp'));

  return row(basic('text', 'text')) +
    row(node('backbone', 'backbone', () => backboneBlock(), bbSub)) +
    tail +
    row(term('next', 'Next token', decode ? '1 trunk step (or MTP verifying a multi-step draft in parallel)' : '', 'end'));
}

function draw() {
  drawMacroWires(routes);
}

function renderModeMetrics() {
  const box = $('#mode-metrics');
  if (state.mode === 'overview') { box.hidden = true; box.innerHTML = ''; return; }
  // Exact Python-verified cache math:
  // 40 Mamba-2 layers: SSM FP32 = 40 * 128 * 64 * 128 * 4B = 167,772,160 B (160.00 MiB)
  // Conv1d rolling state BF16 = 40 * 10,240 * 4 * 2B = 3,276,800 B (3.12 MiB; FP32 would be 6.25 MiB)
  const ssmBytes = 40 * 128 * 64 * 128 * 4;
  const convBytes = 40 * 10240 * 4 * 2;
  const mambaConst = ssmBytes + convBytes; // 171,048,960 B = 163.12 MiB
  // 8 Sparse NoPE 16:1 GQA layers: 8 * 2(K,V) * 2 heads * 128 dim * 2B (BF16) = 8,192 B = 8.0 KiB/tok
  const kvPerTok = 8 * 2 * 2 * 128 * 2;
  // Equivalent 44-block (88-sublayer) 32-head MHA BF16 baseline: 44 * 2 * 32 * 128 * 2 = 720,896 B/tok (704 KiB/tok)
  const baselinePerTok = 44 * 2 * 32 * 128 * 2;

  if (state.mode === 'prefill') {
    const N = state.length;
    const kvBytes = N * kvPerTok;
    const total = mambaConst + kvBytes;
    const baseline = N * baselinePerTok;
    const ratio = (total / baseline) * 100;
    box.hidden = false;
    box.innerHTML =
      '<div class="mm-item"><span>Constant state of 40 Mamba-2 layers</span><strong>' + formatBytes(mambaConst) + '</strong><small>160.00 MiB SSM (FP32) + 3.12 MiB conv (BF16), independent of sequence length</small></div>' +
      '<div class="mm-item"><span>KV cache of 8 NoPE GQA layers</span><strong>' + formatBytes(kvBytes) + '</strong><small>8.0 KiB/tok (BF16) × ' + N.toLocaleString() + ' (halved to 4.0 KiB/tok when deployed in FP8)</small></div>' +
      '<div class="mm-item"><span>Hybrid cache in total vs. an equivalent 44-block MHA</span><strong>' + formatBytes(total) + '</strong><small>vs. an equivalent full BF16 MHA (' + formatBytes(baseline) + '): ' + ratio.toFixed(2) + '% (88× less KV per token)</small>' +
        '<div class="mm-bar"><i style="width:' + Math.max(2, Math.min(100, ratio)) + '%"></i></div></div>';
    return;
  }
  box.hidden = false;
  box.innerHTML =
    '<div class="mm-item"><span>Active parameters per step</span><strong>~12.2B / 120.7B</strong><small>including lm_head (trunk alone 11.70B) · 22/512 latent ReLU² experts</small></div>' +
    '<div class="mm-item"><span>Mamba-2 decode (40 layers)</span><strong>O(1), constant</strong><small>each step updates 163.12 MiB of fixed state, no scan over a history KV</small></div>' +
    '<div class="mm-item"><span>8 NoPE GQA layers + MTP</span><strong>8.0 KiB/tok</strong><small>only 8 layers keep a 2-head KV (4 KiB/tok in FP8); optional *E speculative decoding</small></div>';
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
  if (state.layer !== 0) p.set('layer', String(state.layer));
  if (state.open.size) p.set('open', [...state.open].join(','));
  syncAtlasHash(p, push);
}

function loadHash() {
  const raw = window.location.hash.replace(/^#/, '');
  state.mode = 'overview';
  state.length = 4096;
  state.layer = 0;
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
    overview: 'Click any node to expand it in place, layer by layer, down to single atomic formulas. Each of L00–L87 holds a single operator, interleaved as 40 Mamba-2 (M) + 8 NoPE GQA (*) + 40 LatentMoE (E).',
    prefill: 'The 40 Mamba-2 layers write their constant FP32 state (163.12 MiB) in parallel with chunk_size = 128; only the 8 NoPE GQA layers accumulate a light 8.0 KiB/tok KV.',
    decode: 'A new token passes through 88 single-operator layers: 40 Mamba-2 layers with O(1) recurrence, 8 GQA layers with 16:1 global retrieval, and 40 LatentMoE layers activating 22/512 ReLU² experts in a 1,024-dim latent space.'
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
  if (b.dataset.jumpType) {
    const nextIdx = nextLayerOfType(b.dataset.jumpType, state.layer);
    keepPlace(b, '#pick-layer', () => { state.layer = nextIdx; });
    return;
  }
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
