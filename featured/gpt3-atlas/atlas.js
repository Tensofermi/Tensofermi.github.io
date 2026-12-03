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
  tok: '词表嵌入', pos: '绝对位置嵌入', embed: '嵌入相加',
  backbone: '96 层解码器主干', ln: 'Pre-LayerNorm', denseAttn: '全因果多头注意力',
  bandedAttn: '局部带状稀疏注意力', ffn: '4× 稠密前馈 (GELU)', res: '残差相加', output: '绑定 LM Head'
};

const secondary = {
  tok: 'Byte-BPE · 50,257 × 12,288',
  pos: '可学习表 · 2,048 × 12,288',
  embed: '单路残差流 · d = 12,288',
  backbone: 'L00–L95 · 48 Dense + 48 Banded',
  ln: '减均值 μ · 除标准差 σ',
  denseAttn: '96 头 × 128 维 · 全历史 0…t',
  bandedAttn: '96 头 × 128 维 · 局部带状稀疏',
  ffn: '12,288 → 49,152 → 12,288',
  res: 'H + 子层增量',
  output: '最终 LN · 复用 E_tokᵀ → 50,257'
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
  return '<div class="group-toggle-bar"><button type="button" class="mini-expand" data-expand-group="' + childIds.join(',') + '" data-expand-state="' + (allOpen ? 'open' : 'closed') + '">' + (allOpen ? '收起本块公式' : '展开本块全部公式') + '</button></div>';
}

const moduleOps = {
  tok: [['bpe', 'Byte-level BPE 分词', '50,257 词表'], ['tokLookup', '词嵌入查表', '共享 E_tok (12,288 维)']],
  output: [['finalLn', '最终 LayerNorm 与末位读出', '取末位置 12,288 维'], ['tiedHead', '权重绑定词表投影', '复用 E_tokᵀ → 50,257'], ['sample', '选择下一词元', '贪心 / 温度采样']]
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
      row(opNode(qkv, 'qkv', theme, '融合 QKV 投影与分头', '12,288 → 36,864 → 96 × 128')),
      row(opNode(score, banded ? 'bandedScore' : 'denseScore', theme, banded ? '局部带状稀疏注意力' : '全因果多头注意力', banded ? '局部带 + 步长因果掩码' : '下三角全因果 Softmax')),
      row(opNode(out, 'attnOut', theme, '拼接 96 头与输出投影', '12,288 × 12,288 + b_o'))
    ) + facts(theme);
  });
}

function ffnBlock(id) {
  return node(id, 'ffn', () => {
    const up = id + '-up', dn = id + '-down';
    line(up, dn);
    return groupExpandBar([up, dn]) + seq(
      row(opNode(up, 'ffnUp', 'ffn', '4× 升维投影与 GELU', '12,288 → 49,152 (无门控单分支)')),
      row(opNode(dn, 'ffnDown', 'ffn', '降维投影回残差', '49,152 → 12,288 + b_2'))
    ) + facts('ffn');
  });
}

function layerStrip(current) {
  const pills = Array.from({ length: config.layers }, (_, n) => {
    const banded = isBandedLayer(n);
    return '<button type="button" class="l-pill m-' + (banded ? 'banded' : 'dense') + (n === current ? ' active' : '') + '" data-pick="' + n + '" title="' + layerLabel(n) + ' · ' + (banded ? 'Banded Sparse 局部带状稀疏' : 'Dense 全因果') + '">' + String(n).padStart(2, '0') + '</button>';
  }).join('');
  return '<div class="layer-strip-wrap">' +
    '<div class="layer-strip" role="group" aria-label="96 层偶数 Dense 与奇数 Banded Sparse 交替分布">' + pills + '</div>' +
    '<div class="strip-legend"><span><i class="sw dns"></i>Dense 全因果注意力 (48 偶数层)</span><span><i class="sw bnd"></i>Locally Banded Sparse 局部带状稀疏 (48 奇数层)</span></div>' +
  '</div>';
}

function backboneBlock() {
  const i = state.layer;
  const desc = layerInfo(i);
  const options = Array.from({ length: config.layers }, (_, n) =>
    '<option value="' + n + '"' + (i === n ? ' selected' : '') + '>' + layerInfo(n).name + '</option>'
  ).join('');

  const controls = '<div class="controls"><label for="pick-layer">查看层</label>' +
    '<button type="button" data-step="-1" aria-label="上一层"' + (i === 0 ? ' disabled' : '') + '>‹</button>' +
    '<select id="pick-layer" data-layer="layer">' + options + '</select>' +
    '<button type="button" data-step="1" aria-label="下一层"' + (i === config.layers - 1 ? ' disabled' : '') + '>›</button>' +
    '<span class="layer-facts-inline">' + desc.kind + ' · 96 头 × 128 · Pre-LN</span></div>';

  const p = 'L' + i;
  const ln1 = p + '-ln1', attn = p + '-attn', add1 = p + '-add1', ln2 = p + '-ln2', ffn = p + '-ffn', add2 = p + '-add2';
  line(ln1, attn); line(attn, add1); line(add1, ln2); line(ln2, ffn); line(ffn, add2);

  return controls + layerStrip(i) + '<p>' + desc.desc + '</p>' +
    '<div class="frame"><p>' + layerLabel(i) + ' · Pre-LN 经典解码器块（单路残差流）</p>' +
    seq(
      row(opNode(ln1, 'preLn', 'ln', '前置 LayerNorm (注意力前)', 'μ, σ², γ, β · 12,288 维')),
      row(attnBlock(attn, desc.banded)),
      row(opNode(add1, 'resAdd', 'res', '注意力残差相加', 'H ← H + Y_attn')),
      row(opNode(ln2, 'preLn', 'ln', '前置 LayerNorm (前馈前)', 'μ, σ², γ, β · 12,288 维')),
      row(ffnBlock(ffn)),
      row(opNode(add2, 'resAdd', 'res', '前馈残差相加', 'H ← H + Y_ffn'))
    ) + '</div>';
}

function stage() {
  routes = [];
  const prefill = state.mode === 'prefill', decode = state.mode === 'decode';
  line('tok', 'embed'); line('pos', 'embed'); line('embed', 'backbone'); line('backbone', 'output'); line('output', 'next');

  const bbSub = prefill
    ? state.length.toLocaleString() + ' 位置 · 96 层全稠密 175B'
    : decode ? '当前 token · 96 层全稠密 175B' : secondary.backbone;

  return row(
      basic('tok', 'tok'),
      node('pos', 'pos', () => renderFlow('pos-dag', 'posLookup', 'pos', '绝对位置嵌入', { hideTitle: true }) + facts('pos'))
    ) +
    row(node('embed', 'embed', () => renderFlow('embed-dag', 'embAdd', 'embed', '嵌入相加', { hideTitle: true }) + facts('embed'))) +
    row(node('backbone', 'backbone', () => backboneBlock(), bbSub)) +
    row(basic('output', 'output')) +
    row(term('next', '下一 token', '', 'end'));
}

function draw() {
  const base = $('#canvas').getBoundingClientRect(), edges = $('#edges');
  if (!base.width) return;
  const defs = '<defs>' +
    '<marker id="tip-regular" viewBox="0 0 8 8" refX="7.2" refY="4" markerUnits="userSpaceOnUse" markerWidth="7.5" markerHeight="7.5" orient="auto"><polygon points="0,0.5 7.5,4 0,7.5 1.8,4" class="tip-regular"/></marker>' +
    '<marker id="tip-alt" viewBox="0 0 8 8" refX="7.2" refY="4" markerUnits="userSpaceOnUse" markerWidth="7.5" markerHeight="7.5" orient="auto"><polygon points="0,0.5 7.5,4 0,7.5 1.8,4" class="tip-alt"/></marker>' +
  '</defs>';
  const ports = new Map(Array.from(document.querySelectorAll('[data-port]'), el => [el.dataset.port, el.getBoundingClientRect()]));
  const active = routes.filter(({ a, b }) => ports.has(a) && ports.has(b)).map(r => ({ ...r }));
  const outBy = new Map(), inBy = new Map();
  for (const r of active) {
    if (!outBy.has(r.a)) outBy.set(r.a, []);
    if (!inBy.has(r.b)) inBy.set(r.b, []);
    outBy.get(r.a).push(r);
    inBy.get(r.b).push(r);
  }
  for (const list of outBy.values()) {
    list.sort((u, v) => (ports.get(u.b).left + ports.get(u.b).width / 2) - (ports.get(v.b).left + ports.get(v.b).width / 2));
    list.forEach((r, i) => { r.outIdx = i; r.outN = list.length; });
  }
  for (const list of inBy.values()) {
    list.sort((u, v) => (ports.get(u.a).left + ports.get(u.a).width / 2) - (ports.get(v.a).left + ports.get(v.a).width / 2));
    list.forEach((r, i) => { r.inIdx = i; r.inN = list.length; });
  }
  const spread = (idx, n, w, step) => n <= 1 ? 0 : -Math.min(w * 0.42, step * (n - 1)) / 2 + (Math.min(w * 0.42, step * (n - 1)) * idx) / (n - 1);

  const markup = active.map(r => {
    const from = ports.get(r.a), to = ports.get(r.b);
    const x1 = from.left + from.width / 2 - base.left + spread(r.outIdx, r.outN, from.width, 28);
    const y1 = from.bottom - base.top;
    const x2 = to.left + to.width / 2 - base.left + spread(r.inIdx, r.inN, to.width, 28);
    const y2 = to.top - base.top - 1.5;
    const dy = Math.max(18, Math.abs(y2 - y1));
    const d = 'M ' + x1.toFixed(1) + ' ' + y1.toFixed(1) + ' C ' + x1.toFixed(1) + ' ' + (y1 + dy * 0.48).toFixed(1) + ', ' + x2.toFixed(1) + ' ' + (y2 - dy * 0.48).toFixed(1) + ', ' + x2.toFixed(1) + ' ' + y2.toFixed(1);
    return '<path class="' + (r.alt ? 'alt' : '') + '" marker-end="url(#tip-' + (r.alt ? 'alt' : 'regular') + ')" d="' + d + '"/>';
  }).join('');
  edges.innerHTML = defs + markup;
  drawUnitWires();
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
      '<div class="mm-item"><span>全量未压缩 KV 缓存 (FP16)</span><strong>' + formatBytes(kvBytes) + '</strong><small>4.50 MiB/tok × ' + N.toLocaleString() + '（无 GQA / MLA 压缩）</small></div>' +
      '<div class="mm-item"><span>绝对位置窗口占用</span><strong>' + N.toLocaleString() + ' / 2,048</strong><small>W_pos 硬性限定 2,048 上下文（占 ' + pct.toFixed(1) + '%）</small>' +
        '<div class="mm-bar"><i style="width:' + Math.max(3, Math.min(100, pct)) + '%"></i></div></div>' +
      '<div class="mm-item"><span>单次预填充线性计算量</span><strong>~' + flopsEst + ' TFLOPs</strong><small>每 token 100% 激活全部 175B 稠密权重</small></div>';
    return;
  }
  box.hidden = false;
  box.innerHTML =
    '<div class="mm-item"><span>单步权重激活量</span><strong>175B (100%)</strong><small>全稠密无 MoE · FP16 权重约 350 GB</small></div>' +
    '<div class="mm-item"><span>每新增 1 token 的 KV 开销</span><strong>4.50 MiB / tok</strong><small>96 层完整 MHA · 满 2,048 窗口达 9.00 GiB</small></div>' +
    '<div class="mm-item"><span>交替稀疏模式</span><strong>48 Dense + 48 Banded</strong><small>偶数层全历史扫描 · 奇数层局部带状稀疏</small></div>';
}

function updateDock() {
  const dock = $('#floating-dock');
  const show = state.open.size > 0 && window.scrollY > 300;
  dock.hidden = !show;
  if (show) $('#dock-status').textContent = '已展开 ' + state.open.size + ' 个模块';
}

function syncHash() {
  const p = new URLSearchParams();
  if (state.mode !== 'overview') p.set('mode', state.mode);
  if (state.mode === 'prefill' && state.length !== 2048) p.set('len', String(state.length));
  if (state.layer !== 0) p.set('layer', String(state.layer));
  if (state.open.size) p.set('open', [...state.open].join(','));
  const next = p.toString() ? '#' + p.toString() : '';
  if (window.location.hash !== next) {
    try { history.replaceState(null, '', next || window.location.pathname + window.location.search); } catch (e) {}
  }
}

function loadHash() {
  const raw = window.location.hash.replace(/^#/, '');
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
  if (open) { state.open.clear(); open.split(',').filter(Boolean).forEach(id => state.open.add(id)); }
}

function render() {
  document.querySelectorAll('[data-mode]').forEach(el => el.setAttribute('aria-pressed', String(el.dataset.mode === state.mode)));
  $('#reset').disabled = !state.open.size;
  $('#title').textContent = { overview: '模型计算图', prefill: 'Prefill · 预填充', decode: 'Decode · 逐步生成' }[state.mode];
  $('#guide').textContent = {
    overview: '点击任意节点在原位展开至单个原子公式。对照观察 2020 经典 Pre-LN + 绝对位置 + 全稠密 4× GELU + 交替带状注意力设计。',
    prefill: '最多 2,048 个 token 并行通过全部 96 层，每层缓存未压缩的 96×128 维 K 与 V。',
    decode: '每生成 1 个新 token 需完整激活 175B 稠密参数，并追加 4.50 MiB KV 缓存。'
  }[state.mode];
  $('#phase').innerHTML = state.mode === 'prefill'
    ? '<div class="len-group" role="group" aria-label="输入长度"><span>输入长度</span>' +
        LENGTH_PRESETS.map(p => '<button type="button" data-length="' + p.val + '" aria-pressed="' + (p.val === state.length) + '">' + p.label + '</button>').join('') +
      '</div>'
    : '';
  renderModeMetrics();
  $('#diagram').innerHTML = stage();
  draw();
  updateDock();
  syncHash();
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
  if (b.dataset.mode) { state.mode = b.dataset.mode; render(); window.scrollTo(0, 0); return; }
  if (b.dataset.length) { state.length = Number(b.dataset.length); render(); return; }
  if (b.dataset.step) { keepPlace(b, '#pick-layer', () => { state.layer += Number(b.dataset.step); }); return; }
  if (b.dataset.pick !== undefined) { keepPlace(b, '#pick-layer', () => { state.layer = Number(b.dataset.pick); }); return; }
  if (b.id === 'reset' || b.id === 'dock-reset') { state.open.clear(); examples.clear(); render(); window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
  if (b.id === 'dock-top') { window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
  if (b.id === 'theme-toggle') { toggleTheme(); return; }
  if (b.id === 'refs') { $('#sources').showModal(); return; }
  if (b.classList.contains('close')) { $('#sources').close(); return; }
  if (b.id === 'share' && navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(window.location.href).then(() => {
      $('#share-label').textContent = '已复制';
      setTimeout(() => { $('#share-label').textContent = '分享'; }, 1400);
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
new ResizeObserver(draw).observe($('#diagram'));

loadHash();
render();
