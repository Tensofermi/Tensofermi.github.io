const $ = selector => document.querySelector(selector);
const state = { mode: 'overview', open: new Set(), layer: 3, length: 4096 };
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
  attnres: 'M4 5h16M4 11h16M4 17h16M19 5l-5 12',
  kda: 'M3 12h4l3-7 4 14 3-7h4',
  mla: 'M4 7l8 10 8-10M4 7h16M12 17V3',
  moe: 'M12 3v6M4 18v-5l8-4 8 4v5M12 9v9',
  dense: 'M4 6h16v12H4zM4 12h16M12 6v12',
  output: 'M4 19v-6m5 6V5m5 14V9m5 10V3'
};

const themes = {
  text: 'blue', vision: 'mint', embed: 'blue', backbone: 'blue',
  attnres: 'violet', kda: 'mint', mla: 'blue', moe: 'gold', dense: 'gold', output: 'mint'
};

const titles = {
  text: 'Text embedding', vision: 'MoonViT-V2', embed: 'Multimodal embedding and block residual',
  backbone: '93-layer hybrid trunk', attnres: 'Block AttnRes', kda: 'Kimi Delta Attention',
  mla: 'Gated NoPE MLA', moe: 'Stable LatentMoE', dense: 'L00 dense MLP', output: 'LM Head'
};

const secondary = {
  text: '163,840 × 7,168',
  vision: '27 layers · 14×14 · 2×2 merge',
  embed: 'd = 7,168 · AttnRes anchor 0',
  backbone: 'L00–L92 · 69 KDA + 24 MLA',
  attnres: 'Archived every 12 layers · depth softmax read-out',
  kda: 'Linear recurrence · 96 × 128 × 128',
  mla: 'NoPE · KV latent 512 + 64',
  moe: 'Latent 3,584 · 16 / 896 routed + 2 shared',
  dense: 'SiTU-GLU · intermediate 33,792',
  output: 'Final AttnRes · 7,168 → 163,840'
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
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + (paths[type] || paths.mla) + '"/></svg>' +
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
  text: [['ids', 'Tokenisation and integer ids', '163,840-token vocabulary'], ['lookup', 'Vocabulary lookup', 'Separate, untied, 7,168 wide']],
  vision: [['vpatch', '14×14 image patches', 'RGB → 1,024'], ['vit', 'MoonViT blocks × 27', '12 heads · 2D RoPE'], ['vmerge', 'PatchMergerMLPV2', '2×2 → 4096 → 7168']],
  embed: [['merge', 'Write into multimodal slots', 'Replace the media placeholders'], ['resInit', 'Block AttnRes initialisation', 'Write block-0 anchor']],
  output: [['outRead', 'Final depth aggregation and read-out', 'AttnRes + RMSNorm + last position'], ['logits', 'Vocabulary projection', '7,168 → 163,840'], ['sample', 'Pick the next token', 'Greedy / temperature sampling']]
};

function basic(id, type) {
  return node(id, type, () => opChain(id, moduleOps[type], type) + facts(type));
}

function kdaBlock(id) {
  return node(id, 'kda', () => {
    const qkv = id + '-qkv', gate = id + '-gate', rec = id + '-rec', out = id + '-out';
    line(qkv, rec); line(gate, rec); line(rec, out);
    return groupExpandBar([qkv, gate, rec, out]) + seq(
      row(
        opNode(qkv, 'kdaQkv', 'kda', 'Q/K/V projections and short conv', 'ShortConv1d(4) + L2 Norm'),
        opNode(gate, 'kdaGate', 'kda', 'Channel forget gate α & step β', '7168 → 128 → 12288 & 96 heads')
      ),
      row(opNode(rec, 'kdaRec', 'kda', 'Delta-rule state recurrence', 'Constant state S_t: [96, 128, 128]')),
      row(opNode(out, 'kdaOut', 'kda', 'Gated normalisation and output projection', 'FusedRMSNormGated → 7,168'))
    ) + facts('kda');
  });
}

function mlaBlock(id) {
  return node(id, 'mla', () => {
    const q = id + '-q', kv = id + '-kv', attn = id + '-attn', out = id + '-out';
    line(q, attn); line(kv, attn, true); line(attn, out);
    return groupExpandBar([q, kv, attn, out]) + seq(
      row(
        opNode(q, 'mlaQ', 'mla', 'MLA low-rank query Q', '7168 → 1536 → 96×192 (NoPE)'),
        opNode(kv, 'mlaKv', 'mla', 'MLA low-rank compressed KV', '7168 → 512 + 64 shared tail key')
      ),
      row(opNode(attn, 'mlaAttn', 'mla', 'NoPE global causal attention', '96 heads · 1M context')),
      row(opNode(out, 'mlaOut', 'mla', 'Sigmoid output gate and projection', 'Full-rank gate ⊙ O → 7,168'))
    ) + facts('mla');
  });
}

function latentMoeBlock(id) {
  return node(id, 'moe', () => {
    const rt = id + '-route', dn = id + '-down', ex = id + '-exp', up = id + '-up', sh = id + '-shared', jn = id + '-join';
    line(rt, ex); line(dn, ex); line(ex, up); line(up, jn); line(sh, jn);
    return groupExpandBar([rt, dn, ex, up, sh, jn]) + seq(
      row(
        opNode(rt, 'moeRoute', 'moe', '896-expert sigmoid router', 'Bias correction · Top-16'),
        opNode(dn, 'moeDown', 'moe', 'Down-project to the latent space', '7,168 → 3,584'),
        opNode(sh, 'moeShared', 'moe', '2 shared experts', 'Full width 7,168 · SiTU-GLU')
      ),
      row(opNode(ex, 'moeExperts', 'moe', '16 latent routed experts', '3,584 wide · intermediate 3,072 · SiTU-GLU')),
      row(opNode(up, 'moeUp', 'moe', 'Latent normalisation and up-projection', 'RMSNorm → 3,584 → 7,168')),
      row(opNode(jn, 'moeJoin', 'moe', 'Merge routed and shared branches', 'Y_routed + Y_shared'))
    ) + facts('moe');
  });
}

function layerStrip(current) {
  const pills = Array.from({ length: config.layers }, (_, n) => {
    const m = isMlaLayer(n) ? 'mla' : 'kda';
    const arc = isArchiveLayer(n);
    const den = n === 0;
    return '<button type="button" class="l-pill m-' + m + (n === current ? ' active' : '') + (arc ? ' archive' : '') + (den ? ' dense' : '') + '" data-pick="' + n + '" title="' + layerLabel(n) + ' · ' + (m === 'mla' ? 'Gated MLA' : 'KDA') + (den ? ' · Dense MLP' : '') + (arc ? ' · AttnRes archive boundary' : '') + '">' + String(n).padStart(2, '0') + '</button>';
  }).join('');
  return '<div class="layer-strip-wrap">' +
    '<div class="layer-strip" role="group" aria-label="93 layers: 3:1 hybrid attention and AttnRes archive points (each row of 12 layers = 1 AttnRes block)">' + pills + '</div>' +
    '<div class="strip-legend"><span><i class="sw kda"></i>KDA linear delta (69)</span><span><i class="sw mla"></i>Gated NoPE MLA (24)</span><span><i class="sw arc"></i>AttnRes 12-layer archive points (L00/12/24/…/84)</span><span><i class="sw den"></i>L00 dense MLP</span></div>' +
  '</div>';
}

function backboneBlock() {
  const i = state.layer;
  const desc = layerInfo(i);
  const options = Array.from({ length: config.layers }, (_, n) =>
    '<option value="' + n + '"' + (i === n ? ' selected' : '') + '>' + layerInfo(n).name + (isArchiveLayer(n) ? ' · archive' : '') + '</option>'
  ).join('');

  const controls = '<div class="controls"><label for="pick-layer">Layer</label>' +
    '<button type="button" data-step="-1" aria-label="Previous layer"' + (i === 0 ? ' disabled' : '') + '>‹</button>' +
    '<select id="pick-layer" data-layer="layer">' + options + '</select>' +
    '<button type="button" data-step="1" aria-label="Next layer"' + (i === config.layers - 1 ? ' disabled' : '') + '>›</button>' +
    '<span class="layer-facts-inline">' + desc.attnKind + ' · ' + desc.ffnKind + ' · past blocks ' + desc.numArchivedBlocks + '</span></div>';

  const p = 'L' + i;
  const ar1 = p + '-ar1', arc = p + '-arc', attn = p + '-attn', ar2 = p + '-ar2', ffn = p + '-ffn', upd = p + '-upd';
  const parts = [];
  if (desc.archived) {
    parts.push(row(
      opNode(ar1, 'attnres', 'attnres', 'AttnRes depth aggregation (before attention)', '' + desc.numArchivedBlocks + ' past blocks, softmax read-out + RMSNorm'),
      opNode(arc, 'resArchive', 'attnres', '12-layer boundary archive', 'Write to the past-block pool and reset the local sum')
    ));
    line(ar1, attn);
    line(arc, attn, true);
  } else {
    parts.push(row(opNode(ar1, 'attnres', 'attnres', 'AttnRes depth aggregation (before attention)', '' + desc.numArchivedBlocks + ' past blocks + current block → RMSNorm')));
    line(ar1, attn);
  }

  parts.push(row(isMlaLayer(i) ? mlaBlock(attn) : kdaBlock(attn)));
  parts.push(row(opNode(ar2, 'attnres', 'attnres', 'AttnRes depth aggregation (before the FFN)', 'Includes this layer’s attention update → RMSNorm')));
  line(attn, ar2);

  if (i === 0) {
    parts.push(row(opNode(ffn, 'denseMlp', 'dense', 'L00 dense SiTU-GLU MLP', '7,168 → 33,792 → 7,168')));
  } else {
    parts.push(row(latentMoeBlock(ffn)));
  }
  line(ar2, ffn);

  parts.push(row(opNode(upd, 'resUpdate', 'attnres', 'Accumulate into the current block’s local residual', 'P_t ← P_t + Y_ffn')));
  line(ffn, upd);

  return controls + layerStrip(i) + '<p>' + desc.desc + '</p>' +
    '<div class="frame"><p>' + layerLabel(i) + ' · order within the layer (each row of 12 layers is one AttnRes block)</p>' + seq(...parts) + '</div>';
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
    ? state.length.toLocaleString() + ' positions · 69 chunked KDA + 24 MLA'
    : decode ? 'Current token · 69 recurrent KDA + 24 MLA' : secondary.backbone;

  return first +
    row(basic('embed', 'embed')) +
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
  // 69 KDA layers: constant state in fla fused_recurrent_kda uses float32 (4B) = 69 * 96 * 128 * 128 * 4B = 434,110,464 B (~414 MiB; BF16 would be ~207 MiB)
  const kdaStateBytes = 69 * 96 * 128 * 128 * 4;
  // 24 MLA layers: compressed KV latent (512 + 64 = 576) * 2B (BF16) * 24 = 27,648 B/tok
  if (state.mode === 'prefill') {
    const N = state.length;
    const mlaBytes = N * 24 * 576 * 2;
    const total = kdaStateBytes + mlaBytes;
    const vanillaMha = N * 93 * 2 * 96 * 128 * 2; // 93 layers full MHA BF16 baseline
    const ratio = (total / vanillaMha) * 100;
    box.hidden = false;
    box.innerHTML =
      '<div class="mm-item"><span>Constant recurrent state of 69 KDA layers</span><strong>' + formatBytes(kdaStateBytes) + '</strong><small>69 × 96 × 128² (FP32 reference kernel; about 207 MiB in BF16)</small></div>' +
      '<div class="mm-item"><span>Compressed KV cache of 24 MLA layers</span><strong>' + formatBytes(mlaBytes) + '</strong><small>27.0 KiB/tok (BF16) × ' + N.toLocaleString() + '(512 + 64 latent)</small></div>' +
      '<div class="mm-item"><span>Hybrid cache in total vs. 93 layers of standard MHA</span><strong>' + formatBytes(total) + '</strong><small>vs. a conventional full BF16 MHA (' + formatBytes(vanillaMha) + '): ' + ratio.toFixed(1) + '%</small>' +
        '<div class="mm-bar"><i style="width:' + Math.max(3, Math.min(100, ratio)) + '%"></i></div></div>';
    return;
  }
  box.hidden = false;
  box.innerHTML =
    '<div class="mm-item"><span>Active per step</span><strong>~104B / 2.8T</strong><small>full path through 93 layers · 16 / 896 latent experts</small></div>' +
    '<div class="mm-item"><span>KDA decode cost (69 layers)</span><strong>O(1), constant</strong><small>each step updates a fixed FP32 state S_t (414 MiB) without scanning the history</small></div>' +
    '<div class="mm-item"><span>Gated MLA retrieval (24 layers)</span><strong>27.0 KiB/tok</strong><small>global retrieval over 1M context · no RoPE decay</small></div>';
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
  if (state.layer !== 3) p.set('layer', String(state.layer));
  if (state.open.size) p.set('open', [...state.open].join(','));
  syncAtlasHash(p, push);
}

function loadHash() {
  const raw = window.location.hash.replace(/^#/, '');
  state.mode = 'overview';
  state.length = 4096;
  state.layer = 3;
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
    overview: 'Click any node to expand it in place, layer by layer, down to single atomic formulas. L00–L92 alternate 3 KDA : 1 MLA, with Block AttnRes aggregating across depth.',
    prefill: 'The 69 KDA layers write their constant states in parallel chunks with chunk_kda; the 24 MLA layers cache 576 compressed dims per token.',
    decode: 'A new token passes through the 93-layer trunk: 69 KDA layers update their states with an O(1) recurrence, 24 MLA layers retrieve from the global compressed KV.'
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
