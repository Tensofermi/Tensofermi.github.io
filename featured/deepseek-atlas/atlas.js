const $ = selector => document.querySelector(selector);
const state = { mode: 'overview', open: new Set(), encoder: 2, decoder: 20, length: 4096 };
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
  encoder: 'm2 8 10-5 10 5-10 5zM3 12l9 5 9-5M3 16l9 5 9-5',
  decoder: 'm3 7 9-4 9 4-9 4zM3 11l9 4 9-4M3 15l9 4 9-4',
  cache: 'M4 5c0-4 16-4 16 0v13c0 4-16 4-16 0zM4 5c0 4 16 4 16 0M4 11c0 4 16 4 16 0',
  output: 'M4 19v-6m5 6V5m5 14V9m5 10V3',
  attention: 'M4 7l8 10 8-10M4 7h16M12 17V3',
  local: 'M4 7l8 10 8-10M4 7h16M12 17V3',
  moe: 'M12 3v6M4 18v-5l8-4 8 4v5M12 9v9',
  mhc: 'M3 4v16M9 4v16M15 4v16M21 4v16M3 8l18 8',
  engram: 'M4 4h16v16H4zM4 10h16M10 4v16',
  indexer: 'M3 4h18l-7 9v6l-4 2v-8z',
  replay: 'M4 10a8 8 0 1 1 1 8M3 4v6h6',
  dspark: 'm13 2-9 12h7l-1 8 10-13h-8z'
};

const themes = {
  text: 'blue', vision: 'mint', embed: 'blue', encoder: 'blue', decoder: 'violet',
  cache: 'violet', output: 'mint', attention: 'blue', local: 'mint', mhc: 'violet',
  moe: 'gold', engram: 'pink', indexer: 'violet', replay: 'mint', dspark: 'gold'
};

const titles = {
  text: 'Text embedding', vision: 'Vision encoder', embed: 'Multimodal embedding', encoder: 'Causal encoder',
  decoder: 'Causal decoder', cache: 'Global KV projection', output: 'LM Head', attention: 'CSA2 attention',
  local: 'Sliding-window attention', moe: 'DeepSeekMoE', engram: 'Engram', mhc: 'Single-Pass mHC',
  indexer: 'Hierarchical indexer', replay: 'Bounded SWA replay', dspark: 'DSpark'
};

const secondary = {
  text: 'Token Embedding', vision: 'DeepSeek-ViT · 32 layers', embed: 'd = 5,120',
  encoder: 'L00–L19 · 20 layers', decoder: 'L20–L39 · 20 layers', cache: 'L19 output → L20',
  output: '5,120 → 129,280', attention: 'Local window + global sparse read', local: 'window = 128',
  moe: '1 shared · 6 / 384 routed', engram: '2 / 3 / 4-gram', mhc: '4 residual streams',
  indexer: 'Up to 16,384 candidate positions', replay: 'Last min(N, 128)', dspark: 'Optional speculative decoding'
};

const layerLabel = n => 'L' + String(n).padStart(2, '0');
const layerMode = i => i < 2 ? 'SWA' : config.full.includes(i) ? 'Full' : config.index.includes(i) ? 'Reindex' : 'Reuse';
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
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + (paths[type] || paths.attention) + '"/></svg>' +
      '<span><b>' + title + '</b><small>' + sub + '</small></span>' +
      '<span aria-hidden="true" class="mark">' + (open ? '−' : '+') + '</span>' +
    '</button>' +
    (open ? '<div class="body">' + body() + '</div>' : '') +
  '</div>';
}

function facts(key) {
  return '<div class="metrics">' + info[key].rows.map(([k, v]) => '<span>' + k + ' <strong>' + v + '</strong></span>').join('') + '</div>';
}

const moduleOps = {
  text: [['ids', 'Tokenise and index'], ['lookup', 'Vocabulary lookup']],
  vision: [['patch', 'Patchify and project the image'], ['vit', 'One vision Transformer block', '32 layers · 16 heads × 64'], ['unshuffle', 'Spatial downsampling'], ['align', 'Two-layer MLP']],
  embed: [['merge', 'Write the vision vectors'], ['streams', 'Initialise 4 residual streams']],
  cache: [['boundary', 'Read the encoder’s boundary state'], ['full1', 'L20 main KV projection'], ['write', 'Index keys and main KV cache']],
  engram: [['ngram', 'Take n-grams and hash'], ['table', 'Memory table lookup'], ['inject', 'Project and inject through a gate']],
  mhc: [['mix', 'Predict per-stream coefficients'], ['subnorm', 'Mix and normalise'], ['post', 'Mix the residual and write back']],
  replay: [['tail', 'Take the tail hidden states'], ['replayKV', 'Rebuild the local KV'], ['startDecode', 'Generate the next token']],
  dspark: [
    ['draftIn', 'Fuse trunk features'],
    ['draftAttention', 'Draft block attention', '3 layers · trunk window and 5 in-block positions'],
    ['draftExpert', 'Draft block experts', 'Per layer 1 shared, 3 / 128 routed'],
    ['draftNet', 'Five-position vocabulary projection and Markov head'],
    ['conf', 'Confidence and scheduling'],
    ['verify', 'Verify the draft prefix']
  ]
};

function basic(id, type) {
  const note = type === 'cache' ? '890 B/token is the global KV for the whole model.' : type === 'replay' ? info.replay.note : '';
  return node(id, type, () => opChain(id, moduleOps[type], type) + (note ? '<p class="caption">' + note + '</p>' : '') + facts(type));
}

function groupExpandBar(childIds) {
  const allOpen = childIds.every(cid => state.open.has(cid));
  return '<div class="group-toggle-bar"><button type="button" class="mini-expand" data-expand-group="' + childIds.join(',') + '" data-expand-state="' + (allOpen ? 'open' : 'closed') + '">' + (allOpen ? 'Collapse this block’s formulas' : 'Expand every formula in this block') + '</button></div>';
}

function moe(id) {
  return node(id, 'moe', () => {
    const x = id + '-x', router = id + '-router', shared = id + '-shared', routed = id + '-routed', sum = id + '-sum';
    line(x, shared); line(x, router); line(x, routed); line(router, routed); line(shared, sum); line(routed, sum);
    return groupExpandBar([x, shared, router, routed, sum]) + seq(
      row(opNode(x, 'subnorm', 'moe', 'Sub-block input', '4-stream residual read + RMSNorm')),
      row(opNode(shared, 'shared', 'moe', 'Shared expert', 'gate / up / down · every token'), opNode(router, 'router', 'moe', 'Router', '5120 × 384 · Top-6')),
      row(opNode(routed, 'routed', 'moe', 'Selected routed experts', 'Separate SwiGLU × routing weight')),
      row(opNode(sum, 'scatter', 'moe', 'Merge per token', 'Shared + 6 routed contributions added'))
    ) + facts('moe');
  });
}

function attention(id, i) {
  const sparse = i >= 2, layer = layerInfo(i), kind = layer.name.split(' · ')[1];
  const source = layer.rows[0][1], indices = layer.rows[1][1], theme = sparse ? 'attention' : 'local';
  return node(id, theme, () => {
    const input = id + '-x', q = id + '-q', w = id + '-s', g = id + '-g', join = id + '-out', project = id + '-proj';
    line(input, q); line(input, w); line(q, join); line(w, join); line(join, project);
    const branches = [
      opNode(q, 'q', theme, 'This layer’s query Q', '5120 → 1280 → 64 × 512'),
      opNode(w, 'window', 'local', 'Local KV', '5120 → 512 · last 128 positions')
    ];
    const allIds = [input, q, w, join, project];
    if (sparse) {
      allIds.push(g);
      line(input, g, true); line(g, join, true);
      const ops = kind === 'Full'
        ? [[i === 20 ? 'full1' : 'full2', 'Produce the main KV'], ['write', 'Derive index keys and store the KV']]
        : [['reuseKV', 'Read ' + source + '’s KV']];
      ops.push(kind === 'Reuse' ? ['reuseIdx', 'Read ' + indices + '’s Top-K'] : ['idx', 'Index query and selection']);
      if (i === 20) ops.push(['candidates', 'Build the candidate pool for later layers']);
      branches.push(node(g, 'cache', () => opChain(g, ops, 'cache'), 'KV ' + source + ' · index ' + indices, 'Global sparse read'));
    }
    return groupExpandBar(allIds) + seq(
      row(opNode(input, 'subnorm', theme, 'Attention input', '4-stream residual read + RMSNorm')),
      row(...branches),
      row(opNode(join, 'weight', theme, sparse ? 'Joint attention' : 'Window attention', 'Q × KVᵀ · normalise · P × KV')),
      row(opNode(project, 'out', theme, 'Grouped output projection', '8 × (4096 → 1024) → 5120'))
    ) + facts(theme);
  }, kind + (sparse ? ' · ' + (i < 20 ? '2 : 1' : '1 : 1') : ' · window 128'));
}

function layerStrip(side, start, current) {
  const pills = Array.from({ length: 20 }, (_, j) => {
    const n = start + j;
    const m = layerMode(n);
    const hasEngram = config.engram.includes(n);
    return '<button type="button" class="l-pill m-' + m.toLowerCase() + (n === current ? ' active' : '') + (hasEngram ? ' engram' : '') + '" data-pick="' + side + ':' + n + '" title="' + layerLabel(n) + ' · ' + m + (hasEngram ? ' + Engram' : '') + '">' + String(n).padStart(2, '0') + '</button>';
  }).join('');
  return '<div class="layer-strip-wrap">' +
    '<div class="layer-strip" role="group" aria-label="Sparse pattern of the 20 layers at a glance">' + pills + '</div>' +
    '<div class="strip-legend"><span><i class="sw swa"></i>SWA</span><span><i class="sw full"></i>Full</span><span><i class="sw reindex"></i>Reindex</span><span><i class="sw reuse"></i>Reuse</span><span><i class="sw eng"></i>Engram</span></div>' +
  '</div>';
}

function layerBlock(side) {
  const i = state[side], start = side === 'encoder' ? 0 : 20, desc = layerInfo(i);
  const options = Array.from({ length: 20 }, (_, j) => {
    const n = start + j;
    return '<option value="' + n + '" ' + (i === n ? 'selected' : '') + '>' + layerInfo(n).name + (config.engram.includes(n) ? ' + Engram' : '') + '</option>';
  }).join('');
  const controls = '<div class="controls"><label for="pick-' + side + '">Layer</label>' +
    '<button type="button" data-step="-1" data-side="' + side + '" aria-label="Previous layer" ' + (i === start ? 'disabled' : '') + '>‹</button>' +
    '<select id="pick-' + side + '" data-layer="' + side + '">' + options + '</select>' +
    '<button type="button" data-step="1" data-side="' + side + '" aria-label="Next layer" ' + (i === start + 19 ? 'disabled' : '') + '>›</button>' +
    '<span class="layer-facts-inline">KV ' + desc.rows[0][1] + ' · index ' + desc.rows[1][1] + '</span></div>';
  const p = side + '-' + i, a = p + '-att', m = p + '-moe';
  const components = [];
  if (config.engram.includes(i)) { components.push(row(basic(p + '-engram', 'engram'))); line(p + '-engram', a); }
  components.push(row(attention(a, i)), row(moe(m))); line(a, m);
  return controls + layerStrip(side, start, i) + '<p>' + desc.desc + '</p>' +
    '<div class="mhc-bus-frame">' +
      '<div class="mhc-bus-head"><strong>4-stream residual read/write bus (single-pass mHC)</strong><span>wraps this layer’s attention and MoE sub-blocks · mixed read first, residual write after</span></div>' +
      row(basic(p + '-mhc', 'mhc')) +
      '<div class="frame"><p>' + layerLabel(i) + ' · sub-block order (every step reads and writes through the mHC residual bus above)</p>' + seq(...components) + '</div>' +
    '</div>' +
    (side === 'decoder' && state.mode === 'prefill' ? row(basic('replay', 'replay')) : '');
}

function output() {
  return node('output', 'output', () => {
    const s = opChain('head', [
      ['readout', 'Residual read and normalisation'],
      ['logits', 'Vocabulary projection', '[B,5120] × [5120,129280]'],
      ['sample', 'Pick the next token']
    ], 'output');
    return s + '<div class="frame"><p>Optional generation path</p>' + row(basic('draft', 'dspark')) + '</div>';
  });
}

function stage() {
  routes = [];
  const decode = state.mode === 'decode', prefill = state.mode === 'prefill';
  const first = decode ? row(basic('text', 'text')) : row(basic('text', 'text'), basic('vision', 'vision'));
  line('text', 'embed'); if (!decode) line('vision', 'embed');
  line('embed', 'encoder'); line('encoder', 'hidden'); line('encoder', 'kv', true);
  line('hidden', 'decoder'); line('kv', 'decoder', true); line('decoder', 'output'); line('output', 'next');
  const enc = prefill ? state.length.toLocaleString() + ' positions · 20 layers' : decode ? 'Current token · L00–L19' : secondary.encoder;
  const dec = prefill ? 'Last ' + Math.min(state.length, config.window) + ' positions · 20 layers' : decode ? 'Current token · L20–L39' : secondary.decoder;
  return first +
    row(basic('embed', 'embed')) +
    row(node('encoder', 'encoder', () => layerBlock('encoder'), enc)) +
    row(node('hidden', 'encoder', () => renderFlow('hidden-read-dag', 'boundary', 'encoder', 'Four-stream residual read', { hideTitle: true }), 'L19 → L20 · 4-stream residual read', 'Last-layer hidden state'), basic('kv', 'cache')) +
    row(node('decoder', 'decoder', () => layerBlock('decoder'), dec)) +
    row(output()) +
    row(term('next', 'Next token', '', 'end'));
}

function draw() {
  drawMacroWires(routes);
}

function renderModeMetrics() {
  const box = $('#mode-metrics');
  if (state.mode === 'overview') {
    box.hidden = true;
    box.innerHTML = '';
    return;
  }
  if (state.mode === 'prefill') {
    const N = state.length;
    const tail = Math.min(N, config.window);
    const ratio = (tail / N) * 100;
    const ratioText = ratio >= 10 ? ratio.toFixed(0) + '%' : ratio >= 0.1 ? ratio.toFixed(2) + '%' : ratio.toFixed(3) + '%';
    const kvBytes = N * 890;
    const encEntries = Math.floor(N / 2);
    const avgActive = (8 + 8 * (tail / N)).toFixed(1);
    box.hidden = false;
    box.innerHTML =
      '<div class="mm-item"><span>Global KV in total</span><strong>' + formatBytes(kvBytes) + '</strong><small>890 B × ' + N.toLocaleString() + '</small></div>' +
      '<div class="mm-item"><span>Decoder tail-window replay</span><strong>' + tail + ' / ' + N.toLocaleString() + '</strong><small>covers only ' + ratioText + ' · about ' + avgActive + 'B/tok active</small>' +
        '<div class="mm-bar"><i style="width:' + Math.max(2, Math.min(100, ratio)) + '%"></i></div></div>' +
      '<div class="mm-item"><span>Encoder 2:1 compressed KV</span><strong>' + encEntries.toLocaleString() + ' entries</strong><small>written at L02 / L08 / L14 · stored in FP4</small></div>';
    return;
  }
  box.hidden = false;
  box.innerHTML =
    '<div class="mm-item"><span>Compute depth per step</span><strong>all 40 trunk layers</strong><small>L00–L39 · about 16B active per token</small></div>' +
    '<div class="mm-item"><span>Local sliding-window cache</span><strong>≤ 128 tokens</strong><small>ring buffer per layer · FP8</small></div>' +
    '<div class="mm-item"><span>Global sparse read</span><strong>Top-512</strong><small>the decoder re-selects within a block-level candidate pool of ≤ 16,384</small></div>';
}

function updateDock() {
  const dock = $('#floating-dock');
  const show = state.open.size > 0 && window.scrollY > 300;
  dock.hidden = !show;
  if (show) {
    $('#dock-status').textContent = 'Expanded: ' + state.open.size + ' blocks';
  }
}

function syncHash(push = false) {
  const p = new URLSearchParams();
  if (state.mode !== 'overview') p.set('mode', state.mode);
  if (state.mode === 'prefill' && state.length !== 4096) p.set('len', String(state.length));
  if (state.encoder !== 2) p.set('enc', String(state.encoder));
  if (state.decoder !== 20) p.set('dec', String(state.decoder));
  if (state.open.size) p.set('open', [...state.open].join(','));
  syncAtlasHash(p, push);
}

function loadHash() {
  const raw = window.location.hash.replace(/^#/, '');
  state.mode = 'overview';
  state.length = 4096;
  state.encoder = 2;
  state.decoder = 20;
  state.open.clear();
  if (!raw) return;
  const p = new URLSearchParams(raw);
  const mode = p.get('mode');
  if (['overview', 'prefill', 'decode'].includes(mode)) state.mode = mode;
  if (p.has('len')) {
    const len = Number(p.get('len'));
    if (LENGTH_PRESETS.some(x => x.val === len)) state.length = len;
  }
  if (p.has('enc')) {
    const enc = Number(p.get('enc'));
    if (Number.isInteger(enc) && enc >= 0 && enc <= 19) state.encoder = enc;
  }
  if (p.has('dec')) {
    const dec = Number(p.get('dec'));
    if (Number.isInteger(dec) && dec >= 20 && dec <= 39) state.decoder = dec;
  }
  const open = p.get('open');
  if (open) open.split(',').filter(Boolean).forEach(id => state.open.add(id));
}

function render(pushHistory = false) {
  document.querySelectorAll('[data-mode]').forEach(el => el.setAttribute('aria-pressed', String(el.dataset.mode === state.mode)));
  $('#reset').disabled = !state.open.size;
  $('#title').textContent = { overview: 'Model graph', prefill: 'Prefill · reading the prompt', decode: 'Decode · one token at a time' }[state.mode];
  $('#guide').textContent = {
    overview: 'Click any node to expand its full operator graph in place. Each card is one atomic operation; arrows point to the steps that use its result.',
    prefill: 'The encoder processes the whole input sequence; the decoder replays only the trailing sliding window (≤ 128 positions).',
    decode: 'A new token passes through all 40 layers in turn and appends to the caches; the next token is then picked from the vocabulary.'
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

let motionFrame;
function movingNodes(anchor) {
  const scope = anchor.closest('.internal') || document.querySelector('#diagram');
  return Array.from(scope.querySelectorAll(':scope > .row > [data-port]'));
}

function easeRelayout(anchor, old) {
  if (document.querySelector('#diagram .unit-graph')) return;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const animations = [];
  for (const n of movingNodes(anchor)) {
    const before = old.get(n.dataset.port);
    if (!before) continue;
    const after = n.getBoundingClientRect(), dx = before.left - after.left, dy = before.top - after.top;
    if (Math.abs(dx) + Math.abs(dy) < 2 || Math.abs(dy) > 80) continue;
    animations.push(n.animate([{ transform: 'translate(' + dx + 'px,' + dy + 'px)' }, { transform: 'translate(0,0)' }], { duration: 210, easing: 'ease-out' }));
  }
  cancelAnimationFrame(motionFrame);
  const tick = () => { draw(); if (animations.some(a => a.playState === 'running' || a.pending)) motionFrame = requestAnimationFrame(tick); };
  tick();
}

function keepPlace(anchor, selector, mutate) {
  const old = new Map(movingNodes(anchor).map(n => [n.dataset.port, n.getBoundingClientRect()]));
  const y = anchor.getBoundingClientRect().top;
  mutate(); render();
  const next = document.querySelector(selector);
  if (next) {
    const newY = next.getBoundingClientRect().top;
    window.scrollBy(0, newY - y);
    next.focus({ preventScroll: true });
    easeRelayout(next, old);
  }
}

function toggle(el) {
  const id = el.dataset.toggle;
  keepPlace(el, '[data-toggle="' + id + '"]', () => {
    if (state.open.has(id)) state.open.delete(id);
    else state.open.add(id);
  });
}

function toggleTheme() {
  const isDark = document.documentElement.dataset.theme === 'dark';
  const next = isDark ? 'light' : 'dark';
  if (next === 'dark') document.documentElement.dataset.theme = 'dark';
  else delete document.documentElement.dataset.theme;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', next === 'dark' ? '#111622' : '#fbfcfe');
  try { localStorage.setItem('site-theme', next); } catch (e) {}
}

function resetAll() {
  state.open.clear();
  examples.clear();
  render();
  window.scrollTo({ top: 0, behavior: 'smooth' });
  const first = document.querySelector('[data-toggle]');
  if (first) first.focus({ preventScroll: true });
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
  if (b.dataset.step) { const s = b.dataset.side; keepPlace(b, '#pick-' + s, () => { state[s] += Number(b.dataset.step); }); return; }
  if (b.dataset.pick) {
    const [s, n] = b.dataset.pick.split(':');
    keepPlace(b, '#pick-' + s, () => { state[s] = Number(n); });
    return;
  }
  if (b.id === 'reset' || b.id === 'dock-reset') { resetAll(); return; }
  if (b.id === 'dock-top') { window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
  if (b.id === 'theme-toggle') { toggleTheme(); return; }
  if (b.id === 'refs') { $('#sources').showModal(); return; }
  if (b.classList.contains('close')) { b.closest('dialog')?.close(); return; }
  if (b.id === 'share') {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(window.location.href).then(() => {
        $('#share-label').textContent = 'Copied';
        setTimeout(() => { $('#share-label').textContent = 'Share'; }, 1400);
      }).catch(() => {});
    }
  }
});

document.addEventListener('change', e => {
  const el = e.target;
  if (el.dataset.layer) {
    const s = el.dataset.layer;
    keepPlace(el, '#pick-' + s, () => { state[s] = Number(el.value); });
  }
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
