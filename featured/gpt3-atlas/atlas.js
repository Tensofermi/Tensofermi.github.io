const $ = selector => document.querySelector(selector);
const state = { mode: 'overview', open: new Set(), layer: 0, length: 2048 };
let routes = [];

const LENGTH_PRESETS = [
  { val: 64, label: '64' },
  { val: 256, label: '256' },
  { val: 512, label: '512' },
  { val: 1024, label: '1K' },
  { val: 2048, label: '2048' }
];

const paths = {
  tok: 'M3 5h18M12 5v14M8 19h8',
  pos: 'M4 12h16M4 12l4-4M4 12l4 4M20 12l-4-4M20 12l-4 4',
  embed: 'M12 5v14M5 12h14',
  backbone: 'm2 8 10-5 10 5-10 5zM3 12l9 5 9-5M3 16l9 5 9-5',
  ln: 'M4 18c2-12 6-12 8-12s6 0 8 12',
  denseAttn: 'M4 7l8 10 8-10M4 7h16M12 17V3',
  bandedAttn: 'M4 6h16M4 12h10M4 18h6M16 14l4 4',
  ffn: 'M4 6h16v12H4zM4 12h16M12 6v12',
  res: 'M5 12h14M12 5v14',
  output: 'M4 19v-6m5 6V5m5 14V9m5 10V3'
};

const themes = {
  tok: 'blue', pos: 'violet', embed: 'blue', backbone: 'blue',
  ln: 'violet', denseAttn: 'blue', bandedAttn: 'mint', ffn: 'gold', res: 'violet', output: 'mint'
};

const titles = {
  tok: 'Token embedding', pos: 'Absolute position embedding', embed: 'Add the embeddings',
  backbone: '96-layer decoder trunk', ln: 'Pre-LayerNorm', denseAttn: 'Full causal multi-head attention',
  bandedAttn: 'Locally banded sparse attention', ffn: '4× dense feed-forward (GELU)', res: 'Residual add', output: 'Tied LM head'
};

const secondary = {
  tok: 'Byte-BPE · 50,257 × 12,288',
  pos: 'Learned table · 2,048 × 12,288',
  embed: 'Single residual stream · d = 12,288',
  backbone: 'L00–L95 · alternating dense / banded (parity assumed)',
  ln: 'Subtract mean μ · divide by std σ',
  denseAttn: '96 heads × 128 · full history 0…t',
  bandedAttn: '96 heads × 128 · locally banded sparse',
  ffn: '12,288 → 49,152 → 12,288',
  res: 'H + sub-layer update',
  output: 'Final LN · reuses E_tokᵀ → 50,257'
};

const layerLabel = n => 'L' + String(n).padStart(2, '0');
const row = (...parts) => '<div class="row' + (parts.length > 1 ? ' split' : '') + '">' + parts.join('') + '</div>';
const seq = (...parts) => '<div class="internal">' + parts.join('') + '</div>';
function line(a, b, alt = false) { routes.push({ a, b, alt }); }

function formatBytes(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KiB';
  if (bytes < 1024 * 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(bytes >= 100 * 1024 * 1024 ? 1 : 2) + ' MiB';
  return (bytes / (1024 * 1024 * 1024)).toFixed(2) + ' GiB';
}

function term(id, name, sub = '', style = '') {
  return '<div class="terminal ' + style + '" data-port="' + id + '"><strong>' + name + '</strong>' + (sub ? '<small>' + sub + '</small>' : '') + '</div>';
}

function node(id, type, body, sub = secondary[type], title = titles[type]) {
  const open = state.open.has(id);
  const traced = window.activeTraceTarget && window.activeTraceTarget() === id;
  return '<div class="box ' + themes[type] + (open ? ' open' : '') + (traced ? ' traced' : '') + '" data-port="' + id + '">' +
    '<button type="button" class="cap" data-toggle="' + id + '" aria-expanded="' + open + '">' +
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + (paths[type] || paths.denseAttn) + '"/></svg>' +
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
  tok: [['bpe', 'Byte-level BPE tokenisation', '50,257-token vocabulary'], ['tokLookup', 'Embedding lookup', 'Shared E_tok (12,288 wide)']],
  output: [['finalLn', 'Final LayerNorm and last-position read-out', 'Last position, 12,288 wide'], ['tiedHead', 'Tied vocabulary projection', 'Reuses E_tokᵀ → 50,257'], ['sample', 'Pick the next token', 'Greedy / temperature sampling']]
};

function basic(id, type) {
  return node(id, type, () => opChain(id, moduleOps[type], type) + facts(type));
}

function attnBlock(id, banded) {
  const theme = banded ? 'bandedAttn' : 'denseAttn';
  return node(id, theme, () => {
    const qkv = id + '-qkv', score = id + '-score', out = id + '-out';
    line(qkv, score); line(score, out);
    return groupExpandBar([qkv, score, out]) + seq(
      row(opNode(qkv, 'qkv', theme, 'Fused QKV projection and head split', '12,288 → 36,864 → 96 × 128')),
      row(opNode(score, banded ? 'bandedScore' : 'denseScore', theme, banded ? 'Locally banded sparse attention' : 'Full causal multi-head attention', banded ? 'Local band + strided causal mask' : 'Lower-triangular full causal softmax')),
      row(opNode(out, 'attnOut', theme, 'Concatenate 96 heads and project out', '12,288 × 12,288 + b_o'))
    ) + facts(theme);
  });
}

function ffnBlock(id) {
  return node(id, 'ffn', () => {
    const up = id + '-up', dn = id + '-down';
    line(up, dn);
    return groupExpandBar([up, dn]) + seq(
      row(opNode(up, 'ffnUp', 'ffn', '4× up-projection and GELU', '12,288 → 49,152 (single branch, no gate)')),
      row(opNode(dn, 'ffnDown', 'ffn', 'Down-project back to the residual', '49,152 → 12,288 + b_2'))
    ) + facts('ffn');
  });
}

function layerStrip(current) {
  const pills = Array.from({ length: config.layers }, (_, n) => {
    const banded = isBandedLayer(n);
    return '<button type="button" class="l-pill m-' + (banded ? 'banded' : 'dense') + (n === current ? ' active' : '') + '" data-pick="' + n + '" title="' + layerLabel(n) + ' · ' + (banded ? 'Banded sparse (local)' : 'Dense, fully causal') + '">' + String(n).padStart(2, '0') + '</button>';
  }).join('');
  return '<div class="layer-strip-wrap">' +
    '<div class="layer-strip" role="group" aria-label="Attention type in each of the 96 layers (dense even, banded odd, assumed)">' + pills + '</div>' +
    '<div class="strip-legend"><span><i class="sw dns"></i>Dense full causal attention (even layers assumed · 48)</span><span><i class="sw bnd"></i>Locally banded sparse (odd layers assumed · 48; the paper does not give the order)</span></div>' +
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
    '<span class="layer-facts-inline">' + desc.kind + ' · 96 heads × 128 · Pre-LN</span></div>';

  const p = 'L' + i;
  const ln1 = p + '-ln1', attn = p + '-attn', add1 = p + '-add1', ln2 = p + '-ln2', ffn = p + '-ffn', add2 = p + '-add2';
  line(ln1, attn); line(attn, add1); line(add1, ln2); line(ln2, ffn); line(ffn, add2);

  return controls + layerStrip(i) + '<p>' + desc.desc + '</p>' +
    '<div class="frame"><p>' + layerLabel(i) + ' · classic Pre-LN decoder block (single residual stream)</p>' +
    seq(
      row(opNode(ln1, 'preLn', 'ln', 'Pre-LayerNorm (before attention)', 'μ, σ², γ, β · 12,288 wide')),
      row(attnBlock(attn, desc.banded)),
      row(opNode(add1, 'resAdd', 'res', 'Attention residual add', 'H ← H + Y_attn')),
      row(opNode(ln2, 'preLn', 'ln', 'Pre-LayerNorm (before the FFN)', 'μ, σ², γ, β · 12,288 wide')),
      row(ffnBlock(ffn)),
      row(opNode(add2, 'resAdd', 'res', 'FFN residual add', 'H ← H + Y_ffn'))
    ) + '</div>';
}

function stage() {
  routes = [];
  const prefill = state.mode === 'prefill', decode = state.mode === 'decode';
  line('tok', 'embed'); line('pos', 'embed'); line('embed', 'backbone'); line('backbone', 'output'); line('output', 'next');

  const bbSub = prefill
    ? state.length.toLocaleString() + ' positions · all 96 dense layers, 175B'
    : decode ? 'Current token · all 96 dense layers, 175B' : secondary.backbone;

  return row(
      basic('tok', 'tok'),
      node('pos', 'pos', () => renderFlow('pos-dag', 'posLookup', 'pos', 'Absolute position embedding', { hideTitle: true }) + facts('pos'))
    ) +
    row(node('embed', 'embed', () => renderFlow('embed-dag', 'embAdd', 'embed', 'Add the embeddings', { hideTitle: true }) + facts('embed'))) +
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
  // 96 layers * 2 (K,V) * 12288 * 2B (FP16) = 4,718,592 B/tok = 4.50 MiB/tok
  const kvPerTok = 96 * 2 * 12288 * 2;
  if (state.mode === 'prefill') {
    const N = state.length;
    const kvBytes = N * kvPerTok;
    const pct = (N / config.contextLength) * 100;
    const flopsEst = (2 * 175e9 * N / 1e12).toFixed(1);
    box.hidden = false;
    box.innerHTML =
      '<div class="mm-item"><span>Full uncompressed KV cache (FP16)</span><strong>' + formatBytes(kvBytes) + '</strong><small>4.50 MiB/tok × ' + N.toLocaleString() + '(no GQA / MLA compression)</small></div>' +
      '<div class="mm-item"><span>Absolute position window used</span><strong>' + N.toLocaleString() + ' / 2,048</strong><small>W_pos caps the context at 2,048 ( ' + pct.toFixed(1) + '%)</small>' +
        '<div class="mm-bar"><i style="width:' + Math.max(3, Math.min(100, pct)) + '%"></i></div></div>' +
      '<div class="mm-item"><span>Linear FLOPs for one prefill</span><strong>~' + flopsEst + ' TFLOPs</strong><small>every token uses all 175B dense weights</small></div>';
    return;
  }
  box.hidden = false;
  box.innerHTML =
    '<div class="mm-item"><span>Weights used per step</span><strong>175B (100%)</strong><small>fully dense, no MoE · about 350 GB of FP16 weights</small></div>' +
    '<div class="mm-item"><span>KV cost of each new token</span><strong>4.50 MiB / tok</strong><small>96 layers of full MHA · 9.00 GiB at the full 2,048 window</small></div>' +
    '<div class="mm-item"><span>Sparse pattern</span><strong>Dense / banded, alternating</strong><small>the paper does not give the parity · assumed 48 + 48 here</small></div>';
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
  if (state.mode === 'prefill' && state.length !== 2048) p.set('len', String(state.length));
  if (state.layer !== 0) p.set('layer', String(state.layer));
  if (state.open.size) p.set('open', [...state.open].join(','));
  syncAtlasHash(p, push);
}

function loadHash() {
  const raw = window.location.hash.replace(/^#/, '');
  state.mode = 'overview';
  state.length = 2048;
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
    overview: 'Click any node to expand it in place, down to single atomic formulas. A look at the 2020 classic: Pre-LN, absolute positions, a fully dense 4× GELU feed-forward and alternating banded attention.',
    prefill: 'Up to 2,048 tokens pass through all 96 layers in parallel; every layer caches uncompressed K and V, 96 × 128 wide.',
    decode: 'Each new token uses all 175B dense parameters and appends 4.50 MiB to the KV cache.'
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

function toggleTheme() {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  if (next === 'dark') document.documentElement.dataset.theme = 'dark';
  else delete document.documentElement.dataset.theme;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', next === 'dark' ? '#111622' : '#fbfcfe');
  try { localStorage.setItem('site-theme', next); } catch (e) {}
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
