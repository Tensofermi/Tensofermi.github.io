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
  tok: '词表嵌入', rope: 'Llama 3.1 RoPE 频表', backbone: '32 层现代稠密主干',
  rms: 'Pre-RMSNorm', gqa: '分组查询注意力 (GQA)', ffn: 'SwiGLU 门控前馈',
  res: '残差相加', output: '非绑定 LM Head'
};

const secondary = {
  tok: 'Tiktoken BPE · 128,256 × 4,096',
  rope: 'θ = 500,000 · 三段平滑 128K (cos, sin)',
  backbone: 'L00–L31 · 32 层同构 Pre-RMSNorm · 8.03B',
  rms: 'FP32 均方根 · 无均值 μ 与偏置 β',
  gqa: '32 Q / 8 KV × 128 · 4× KV 压缩',
  ffn: '4,096 → 14,336 (3.5× SwiGLU) → 4,096',
  res: 'H + 子层无偏置增量',
  output: '最终 RMSNorm · 独立 W_lm → 128,256'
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
  return '<div class="group-toggle-bar"><button type="button" class="mini-expand" data-expand-group="' + childIds.join(',') + '" data-expand-state="' + (allOpen ? 'open' : 'closed') + '">' + (allOpen ? '收起本块公式' : '展开本块全部公式') + '</button></div>';
}

const moduleOps = {
  tok: [['bpe', 'Tiktoken BPE 分词', '128,256 词表'], ['tokLookup', '词嵌入查表', '非绑定 E_tok (4,096 维)']],
  output: [['finalRms', '最终 RMSNorm 与末位读出', '取末位置 4,096 维'], ['untiedHead', '非绑定词表投影 (lm_head)', '独立 W_lm → 128,256'], ['sample', '选择下一词元', '贪心 / 温度采样']]
};

function basic(id, type) {
  return node(id, type, () => opChain(id, moduleOps[type], type) + facts(type));
}

function attnBlock(id) {
  return node(id, 'gqa', () => {
    const qkv = id + '-qkv', rp = id + '-rope', score = id + '-score', out = id + '-out';
    line(qkv, rp); line(rp, score); line(score, out);
    return groupExpandBar([qkv, rp, score, out]) + seq(
      row(opNode(qkv, 'qkvProj', 'gqa', '独立无偏置 Q / K / V 投影', 'Q: 4096 · K,V: 1024 (32:8)')),
      row(opNode(rp, 'applyRope', 'rope', '对 Q、K 施加 RoPE 旋转', 'rotate_half 前后配对 + 128K (cos, sin)')),
      row(opNode(score, 'gqaScore', 'gqa', 'GQA 32:8 repeat_kv 与因果注意力', '4 Q 共享 1 KV · FP32 Softmax')),
      row(opNode(out, 'attnOut', 'gqa', '拼接 32 头与无偏置输出投影', '4,096 × 4,096 (无偏置)'))
    ) + facts('gqa');
  });
}

function ffnBlock(id) {
  return node(id, 'ffn', () => {
    const gate = id + '-gate', dn = id + '-down';
    line(gate, dn);
    return groupExpandBar([gate, dn]) + seq(
      row(opNode(gate, 'swigluGate', 'ffn', 'SwiGLU 双分支投影与 SiLU 门控', 'gate_proj / up_proj → 14,336')),
      row(opNode(dn, 'swigluDown', 'ffn', '无偏置降维投影 down_proj', '14,336 → 4,096 (无偏置)'))
    ) + facts('ffn');
  });
}

function layerStrip(current) {
  const pills = Array.from({ length: config.layers }, (_, n) =>
    '<button type="button" class="l-pill m-full' + (n === current ? ' active' : '') + '" data-pick="' + n + '" title="' + layerLabel(n) + ' · GQA 32:8 + SwiGLU">' + String(n).padStart(2, '0') + '</button>'
  ).join('');
  return '<div class="layer-strip-wrap">' +
    '<div class="layer-strip" role="group" aria-label="32 层同构 Pre-RMSNorm 解码器分布">' + pills + '</div>' +
    '<div class="strip-legend"><span><i class="sw full"></i>全 32 层同构：Pre-RMSNorm + 32:8 GQA (128K RoPE) + 14,336 维 SwiGLU</span></div>' +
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
    '<span class="layer-facts-inline">32:8 GQA · SwiGLU 14,336 · Pre-RMSNorm</span></div>';

  const p = 'L' + i;
  const rms1 = p + '-rms1', attn = p + '-attn', add1 = p + '-add1', rms2 = p + '-rms2', ffn = p + '-ffn', add2 = p + '-add2';
  line(rms1, attn); line(attn, add1); line(add1, rms2); line(rms2, ffn); line(ffn, add2);

  return controls + layerStrip(i) + '<p>' + desc.desc + '</p>' +
    '<div class="frame"><p>' + layerLabel(i) + ' · Pre-RMSNorm 现代稠密解码器块（单路残差流 · 全无偏置）</p>' +
    seq(
      row(opNode(rms1, 'preRms', 'rms', '前置 RMSNorm (注意力前)', 'FP32 均方根 · ε = 10⁻⁵ · 4,096 维')),
      row(attnBlock(attn)),
      row(opNode(add1, 'resAdd', 'res', '注意力残差相加', 'H ← H + Y_attn')),
      row(opNode(rms2, 'preRms', 'rms', '前置 RMSNorm (前馈前)', 'FP32 均方根 · ε = 10⁻⁵ · 4,096 维')),
      row(ffnBlock(ffn)),
      row(opNode(add2, 'resAdd', 'res', '前馈残差相加', 'H ← H + Y_ffn'))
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
    ? state.length.toLocaleString() + ' 位置 · 32 层全稠密 8.03B'
    : decode ? '当前 token · 32 层 GQA 增量解码' : secondary.backbone;

  return row(
      basic('tok', 'tok'),
      node('rope', 'rope', () => renderFlow('rope-dag', 'ropeTable', 'rope', 'Llama 3.1 128K 平滑 RoPE 频表', { hideTitle: true }) + facts('rope'))
    ) +
    row(node('backbone', 'backbone', () => backboneBlock(), bbSub)) +
    row(basic('output', 'output')) +
    row(term('next', '下一 token', '', 'end'));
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
      '<div class="mm-item"><span>32:8 GQA KV 缓存 (BF16)</span><strong>' + formatBytes(kvBytes) + '</strong><small>128 KiB/tok × ' + N.toLocaleString() + '（较 32 头 MHA ' + formatBytes(mhaBytes) + ' 省 4×）</small></div>' +
      '<div class="mm-item"><span>128K 平滑 RoPE 窗口占用</span><strong>' + N.toLocaleString() + ' / 131,072</strong><small>原 8K 经三段波长平滑扩至 128K（占 ' + pct.toFixed(1) + '%）</small>' +
        '<div class="mm-bar"><i style="width:' + Math.max(2, Math.min(100, pct)) + '%"></i></div></div>' +
      '<div class="mm-item"><span>单次预填充线性计算量</span><strong>~' + flopsEst + ' TFLOPs</strong><small>每 token 100% 激活 8.03B 全稠密权重（BF16 约 14.96 GiB）</small></div>';
    return;
  }
  box.hidden = false;
  box.innerHTML =
    '<div class="mm-item"><span>单步权重读取（BF16）</span><strong>8.03B · 14.96 GiB</strong><small>每步全量读取 32 层稠密权重与非绑定 LM Head</small></div>' +
    '<div class="mm-item"><span>每新增 1 token KV 开销</span><strong>128 KiB / tok</strong><small>32 层 × 2 × 8 × 128 × 2B · 128K 满窗 16.00 GiB（MHA 需 64 GiB）</small></div>' +
    '<div class="mm-item"><span>参数分布（精确拆解）</span><strong>主干 6.98B + 词表 1.05B</strong><small>嵌入 525.3M + 非绑定输出头 525.3M + 32 × 218.1M</small></div>';
}

function updateDock() {
  const dock = $('#floating-dock');
  const show = state.open.size > 0 && window.scrollY > 300;
  dock.hidden = !show;
  if (show) $('#dock-status').textContent = '已展开 ' + state.open.size + ' 个模块';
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
  $('#title').textContent = { overview: '模型计算图', prefill: 'Prefill · 预填充', decode: 'Decode · 逐步生成' }[state.mode];
  $('#guide').textContent = {
    overview: '点击任意节点即可在原位逐层展开至单个原子公式。观察现代稠密解码器的五大标准升级：Pre-RMSNorm、128K 平滑 RoPE、32:8 GQA、SwiGLU 与无偏置非绑定输出头。',
    prefill: '最多 131,072（128K）个 token 并行穿过 32 层，每层仅缓存 8 组 KV 头（总计 128 KiB/tok，较 32 头 MHA 省 4×）。',
    decode: '每生成 1 个新 token 读取 8.03B 稠密权重（BF16 ~14.96 GiB），仅追加 128 KiB KV 缓存（128K 满窗 16 GiB）。'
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
window.addEventListener('popstate', () => { loadHash(); render(); });
new ResizeObserver(draw).observe($('#diagram'));

loadHash();
render();
