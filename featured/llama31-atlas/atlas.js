// Llama 3.1-8B interactive single-canvas Architecture Atlas controller.
const $ = selector => document.querySelector(selector);
const state = { mode: 'overview', open: new Set(), layer: 0, length: 8192 };
let routes = [];

const LENGTH_PRESETS = [
  { val: 1024, label: '1K' },
  { val: 8192, label: '8K' },
  { val: 32768, label: '32K' },
  { val: 65536, label: '64K' },
  { val: 131072, label: '128K' }
];

// Mount Llama 3.1 custom interactive widgets inside shared flow-view.js cards without altering atlas-core.
if (typeof renderUnit === 'function') {
  const _baseRenderUnit = renderUnit;
  renderUnit = function (id, node, graph) {
    let html = _baseRenderUnit(id, node, graph);
    const address = id + '-a' + node.id;
    let custom = '';
    if (node.widget === 'ropeDemo' && typeof ropeDemo === 'function') custom = ropeDemo(address);
    else if (node.widget === 'gqaDemo' && typeof gqaDemo === 'function') custom = gqaDemo(address);
    else if (node.widget === 'swigluDemo' && typeof swigluDemo === 'function') custom = swigluDemo(address);
    if (custom) {
      html = html.replace('<details class="tex-source">', custom + '<details class="tex-source">');
    }
    return html;
  };
}

const paths = {
  tok: 'M3 5h18M12 5v14M8 19h8',
  rope: 'M12 4a8 8 0 1 1-5.66 2.34M12 4v4l3-2',
  backbone: 'm2 8 10-5 10 5-10 5zM3 12l9 5 9-5M3 16l9 5 9-5',
  rms: 'M4 18c2-12 6-12 8-12s6 0 8 12',
  gqa: 'M4 7l8 10 8-10M4 7h16M12 17V3',
  ffn: 'M4 6h16v12H4zM4 12h16M12 6v12',
  res: 'M5 12h14M12 5v14',
  output: 'M4 19v-6m5 6V5m5 14V9m5 10V3'
};

const themes = {
  tok: 'blue', rope: 'violet', backbone: 'blue',
  rms: 'violet', gqa: 'blue', ffn: 'gold', res: 'violet', output: 'mint'
};

const titles = {
  tok: 'Token embedding', rope: 'Llama 3.1 RoPE frequency table', backbone: '32-layer modern dense trunk',
  rms: 'Pre-RMSNorm', gqa: 'Grouped-query attention (GQA)', ffn: 'SwiGLU gated feed-forward',
  res: 'Residual add', output: 'Untied LM head'
};

const secondary = {
  tok: 'Tiktoken BPE · 128,256 × 4,096',
  rope: 'θ = 500,000 · three-band smoothed 128K (cos, sin)',
  backbone: 'L00–L31 · 32 identical Pre-RMSNorm layers · 8.03B',
  rms: 'FP32 root mean square · no mean μ, no bias β',
  gqa: '32 Q / 8 KV × 128 · 4× smaller KV',
  ffn: '4,096 → 14,336 (3.5× SwiGLU) → 4,096',
  res: 'H + bias-free sub-layer update',
  output: 'Final RMSNorm · separate W_lm → 128,256'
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
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + (paths[type] || paths.gqa) + '"/></svg>' +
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
  tok: [['bpe', 'Tiktoken BPE tokenisation', '128,256-token vocabulary'], ['tokLookup', 'Embedding lookup', 'Untied E_tok (4,096 wide)']],
  output: [['finalRms', 'Final RMSNorm and last-position read-out', 'Last position, 4,096 wide'], ['untiedHead', 'Untied vocabulary projection (lm_head)', 'Separate W_lm → 128,256'], ['sample', 'Pick the next token', 'Greedy / temperature sampling']]
};

function basic(id, type) {
  return node(id, type, () => opChain(id, moduleOps[type], type) + facts(type));
}

function attnBlock(id) {
  return node(id, 'gqa', () => {
    const qkv = id + '-qkv', rp = id + '-rope', score = id + '-score', out = id + '-out';
    line(qkv, rp); line(rp, score); line(score, out);
    return groupExpandBar([qkv, rp, score, out]) + seq(
      row(opNode(qkv, 'qkvProj', 'gqa', 'Separate bias-free Q / K / V projections', 'Q: 4096 · K,V: 1024 (32:8)')),
      row(opNode(rp, 'applyRope', 'rope', 'Apply RoPE rotation to Q and K', 'rotate_half front/back pairing + 128K (cos, sin)')),
      row(opNode(score, 'gqaScore', 'gqa', 'GQA 32:8 repeat_kv and causal attention', '4 Q share 1 KV · FP32 softmax')),
      row(opNode(out, 'attnOut', 'gqa', 'Concatenate 32 heads and bias-free output projection', '4,096 × 4,096 (no bias)'))
    ) + facts('gqa');
  });
}

function ffnBlock(id) {
  return node(id, 'ffn', () => {
    const gate = id + '-gate', dn = id + '-down';
    line(gate, dn);
    return groupExpandBar([gate, dn]) + seq(
      row(opNode(gate, 'swigluGate', 'ffn', 'SwiGLU two-branch projection and SiLU gate', 'gate_proj / up_proj → 14,336')),
      row(opNode(dn, 'swigluDown', 'ffn', 'Bias-free down-projection down_proj', '14,336 → 4,096 (no bias)'))
    ) + facts('ffn');
  });
}

function layerStrip(current) {
  const pills = Array.from({ length: config.layers }, (_, n) =>
    '<button type="button" class="l-pill m-full' + (n === current ? ' active' : '') + '" data-pick="' + n + '" title="' + layerLabel(n) + ' · GQA 32:8 + SwiGLU">' + String(n).padStart(2, '0') + '</button>'
  ).join('');
  return '<div class="layer-strip-wrap">' +
    '<div class="layer-strip" role="group" aria-label="32 identical Pre-RMSNorm decoder layers">' + pills + '</div>' +
    '<div class="strip-legend"><span><i class="sw full"></i>All 32 layers identical: Pre-RMSNorm + 32:8 GQA (128K RoPE) + 14,336-wide SwiGLU</span></div>' +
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
    '<span class="layer-facts-inline">32:8 GQA · SwiGLU 14,336 · Pre-RMSNorm</span></div>';

  const p = 'L' + i;
  const rms1 = p + '-rms1', attn = p + '-attn', add1 = p + '-add1', rms2 = p + '-rms2', ffn = p + '-ffn', add2 = p + '-add2';
  line(rms1, attn); line(attn, add1); line(add1, rms2); line(rms2, ffn); line(ffn, add2);

  return controls + layerStrip(i) + '<p>' + desc.desc + '</p>' +
    '<div class="frame"><p>' + layerLabel(i) + ' · modern dense Pre-RMSNorm decoder block (single residual stream · no biases anywhere)</p>' +
    seq(
      row(opNode(rms1, 'preRms', 'rms', 'Pre-RMSNorm (before attention)', 'FP32 root mean square · ε = 10⁻⁵ · 4,096 wide')),
      row(attnBlock(attn)),
      row(opNode(add1, 'resAdd', 'res', 'Attention residual add', 'H ← H + Y_attn')),
      row(opNode(rms2, 'preRms', 'rms', 'Pre-RMSNorm (before the FFN)', 'FP32 root mean square · ε = 10⁻⁵ · 4,096 wide')),
      row(ffnBlock(ffn)),
      row(opNode(add2, 'resAdd', 'res', 'FFN residual add', 'H ← H + Y_ffn'))
    ) + '</div>';
}

function stage() {
  routes = [];
  const prefill = state.mode === 'prefill', decode = state.mode === 'decode';
  line('tok', 'backbone');
  line('rope', 'backbone', true);
  line('backbone', 'output');
  line('output', 'next');

  const bbSub = prefill
    ? state.length.toLocaleString() + ' positions · all 32 dense layers, 8.03B'
    : decode ? 'Current token · 32-layer GQA incremental decode' : secondary.backbone;

  return row(
      basic('tok', 'tok'),
      node('rope', 'rope', () => renderFlow('rope-dag', 'ropeTable', 'rope', 'Llama 3.1 128K smoothed RoPE frequency table', { hideTitle: true }) + facts('rope'))
    ) +
    row(node('backbone', 'backbone', () => backboneBlock(), bbSub)) +
    row(basic('output', 'output')) +
    row(term('next', 'Next token', '', 'end'));
}

function draw() {
  drawMacroWires(routes);
}

function renderModeMetrics() {
  const box = $('#mode-metrics');
  if (state.mode === 'overview') { box.hidden = true; box.innerHTML = ''; return; }
  // 32 layers * 2 (K,V) * 8 kv_heads * 128 head_dim * 2 B (BF16) = 131,072 B = 128 KiB/tok
  const kvPerTok = config.kvBytesPerTokBf16;
  const mhaPerTok = kvPerTok * config.kvGroups; // 512 KiB/tok
  if (state.mode === 'prefill') {
    const N = state.length;
    const kvBytes = N * kvPerTok;
    const mhaBytes = N * mhaPerTok;
    const pct = (N / config.contextLength) * 100;
    // Linear FLOPs ≈ 2 * non-embedding params (or total 8.03B) * N; non-emb + lm_head = 7.505B, total 8.03B
    const flopsEst = (2 * config.totalParams * N / 1e12).toFixed(2);
    box.hidden = false;
    box.innerHTML =
      '<div class="mm-item"><span>32:8 GQA KV cache (BF16)</span><strong>' + formatBytes(kvBytes) + '</strong><small>128 KiB/tok × ' + N.toLocaleString() + ' (32-head MHA: ' + formatBytes(mhaBytes) + ', 4× more)</small></div>' +
      '<div class="mm-item"><span>128K smoothed RoPE window used</span><strong>' + N.toLocaleString() + ' / 131,072</strong><small>the original 8K, stretched to 128K by three-band wavelength smoothing ( ' + pct.toFixed(1) + '%)</small>' +
        '<div class="mm-bar"><i style="width:' + Math.max(2, Math.min(100, pct)) + '%"></i></div></div>' +
      '<div class="mm-item"><span>Linear FLOPs for one prefill</span><strong>~' + flopsEst + ' TFLOPs</strong><small>every token uses all 8.03B dense weights (about 14.96 GiB in BF16)</small></div>';
    return;
  }
  box.hidden = false;
  box.innerHTML =
    '<div class="mm-item"><span>Weights read per step (BF16)</span><strong>8.03B · 14.96 GiB</strong><small>every step reads all 32 dense layers and the untied LM head</small></div>' +
    '<div class="mm-item"><span>KV cost of each new token</span><strong>128 KiB / tok</strong><small>32 layers × 2 × 8 × 128 × 2 B · 16.00 GiB at the full 128K window (MHA would need 64 GiB)</small></div>' +
    '<div class="mm-item"><span>Where the parameters are (exact)</span><strong>trunk 6.98B + vocabulary 1.05B</strong><small>embedding 525.3M + untied output head 525.3M + 32 × 218.1M</small></div>';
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
  if (state.mode === 'prefill' && state.length !== 8192) p.set('len', String(state.length));
  if (state.layer !== 0) p.set('layer', String(state.layer));
  if (state.open.size) p.set('open', [...state.open].join(','));
  syncAtlasHash(p, push);
}

function loadHash() {
  const raw = window.location.hash.replace(/^#/, '');
  state.mode = 'overview';
  state.length = 8192;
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
    overview: 'Click any node to expand it in place, layer by layer, down to single atomic formulas. See the five standard upgrades of the modern dense decoder: Pre-RMSNorm, 128K smoothed RoPE, 32:8 GQA, SwiGLU, and a bias-free untied output head.',
    prefill: 'Up to 131,072 (128K) tokens pass through 32 layers in parallel; each layer caches only 8 KV heads (128 KiB/tok in total, 4× less than 32-head MHA).',
    decode: 'Each new token reads 8.03B dense weights (~14.96 GiB in BF16) and appends only 128 KiB of KV cache (16 GiB at the full 128K window).'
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
  if (b.id === 'reset' || b.id === 'dock-reset') {
    state.open.clear();
    examples.clear();
    ropeStates.clear();
    gqaStates.clear();
    swigluStates.clear();
    render();
    window.scrollTo({ top: 0, behavior: 'smooth' });
    return;
  }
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
