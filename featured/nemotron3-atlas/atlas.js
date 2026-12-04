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
  text: '文本输入与词表嵌入',
  backbone: '88 层异构单算子主干',
  norm: '前置归一化与残差',
  mamba: 'Mamba-2 选择性状态空间 (M)',
  attn: '稀疏无位置 16:1 GQA 注意力 (*)',
  moe: 'LatentMoE 潜空间专家 (E)',
  output: '末层归一化与 LM Head',
  mtp: 'MTP 多词元推测头 (*E)'
};

const secondary = {
  text: '131,072 × 4,096 · 非绑定嵌入',
  backbone: 'L00–L87 · 40 M + 8 * + 40 E',
  norm: 'FP32 Pre-RMSNorm · d = 4,096',
  mamba: '128 × 64 · N=128 · 恒定 4.00 MiB/层',
  attn: 'NoPE · 32 Q / 2 KV · 1.0 KiB/tok/层',
  moe: '4,096 → 1,024 · 22/512 ReLU² + 1 共享',
  output: 'norm_f → 4,096 → 131,072',
  mtp: '1 层共享权重 (*E) · 原生推测解码'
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
  return '<div class="group-toggle-bar"><button type="button" class="mini-expand" data-expand-group="' + childIds.join(',') + '" data-expand-state="' + (allOpen ? 'open' : 'closed') + '">' + (allOpen ? '收起本块公式' : '展开本块全部公式') + '</button></div>';
}

const moduleOps = {
  text: [['ids', '分词与整型 ID', '131,072 词表'], ['lookup', '词表查表', '独立非绑定 4,096 维']],
  output: [['finalNorm', '末层 RMSNorm 与取末位置', 'norm_f (4,096) → 末位置'], ['logits', '词表投影 lm_head', '4,096 → 131,072 (FP32)'], ['sample', '采样选下一词元', '贪心 / T=1.0, top_p=0.95']],
  mtp: [['mtpHead', 'MTP 共享权重草稿头', 'num_nextn=1 · 拓扑 *E']]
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
        opNode(pj, 'mambaProj', 'mamba', '输入投影与因果卷积', '4,096 → 18,560 · Conv1d(k=4) + SiLU'),
        opNode(dc, 'mambaDisc', 'mamba', '时间步离散化与衰减门', 'softplus(dt) · dA=exp(dt·A) · 8 组 B')
      ),
      row(opNode(sc, 'mambaScan', 'mamba', '选择性状态递推与读出', '恒定 FP32 状态 [128, 64, 128] + D·x')),
      row(opNode(ot, 'mambaOut', 'mamba', '分组门控 RMSNorm 与回投', '8 组 RMSNorm(y⊙SiLU(z)) → 4,096'))
    ) + facts('mamba');
  });
}

function attnBlock(id) {
  return node(id, 'attn', () => {
    const qkv = id + '-qkv', sc = id + '-score', ot = id + '-out';
    line(qkv, sc); line(sc, ot);
    return groupExpandBar([qkv, sc, ot]) + seq(
      row(opNode(qkv, 'attnQkv', 'attn', '16:1 GQA 投影（NoPE）', '32 Q / 2 KV × 128 · 无 RoPE')),
      row(opNode(sc, 'attnScore', 'attn', '组广播与因果缩放注意力', 'repeat_kv(×16) · 1M 上下文检索')),
      row(opNode(ot, 'attnOut', 'attn', '多头拼接与输出投影', 'o_proj: 4,096 → 4,096'))
    ) + facts('attn');
  });
}

function moeBlock(id) {
  return node(id, 'moe', () => {
    const rt = id + '-route', dn = id + '-down', ex = id + '-exp', sh = id + '-shared', up = id + '-up';
    line(rt, ex); line(dn, ex); line(ex, up); line(sh, up);
    return groupExpandBar([rt, dn, sh, ex, up]) + seq(
      row(
        opNode(rt, 'moeRoute', 'moe', '512 专家 Sigmoid 路由器', 'FP32 偏置选址 · Top-22 · ×5.0'),
        opNode(dn, 'moeDown', 'moe', '潜空间 4× 降维投影', 'fc1_latent_proj: 4,096 → 1,024'),
        opNode(sh, 'moeShared', 'moe', '1 个全维共享专家', '4,096 → 5,376 → 4,096 · ReLU²')
      ),
      row(opNode(ex, 'moeExperts', 'moe', '22 个潜空间路由专家', '1,024 → 2,688 → 1,024 · 2 矩阵 ReLU²')),
      row(opNode(up, 'moeUp', 'moe', '潜空间升维与分支汇合', 'fc2_latent_proj(1,024→4,096) + 共享'))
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
    '<div class="layer-strip" role="group" aria-label="88 层单算子异构分布（M: Mamba-2, *: NoPE GQA, E: LatentMoE）">' + pills + '</div>' +
    '<div class="strip-legend">' +
      '<span><i class="sw mamba"></i>M · Mamba-2 SSM (40 层)</span>' +
      '<span><i class="sw attn"></i>* · 稀疏 NoPE 16:1 GQA (8 层: L07/16/25/36/47/58/69/78)</span>' +
      '<span><i class="sw moe"></i>E · LatentMoE ReLU² (40 层)</span>' +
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

  const quickJumps = '<div class="quick-jumps" role="group" aria-label="按算子类型快速跳转">' +
    '<button type="button" class="qj-btn m-mamba' + (desc.type === 'mamba' ? ' is-cur' : '') + '" data-jump-type="mamba" title="跳转到 Mamba-2 (M) 层">Mamba-2 (M · 40)</button>' +
    '<button type="button" class="qj-btn m-attn' + (desc.type === 'attn' ? ' is-cur' : '') + '" data-jump-type="attn" title="跳转到稀疏 NoPE GQA (*) 层">Attention (* · 8)</button>' +
    '<button type="button" class="qj-btn m-moe' + (desc.type === 'moe' ? ' is-cur' : '') + '" data-jump-type="moe" title="跳转到 LatentMoE (E) 层">LatentMoE (E · 40)</button>' +
  '</div>';

  const controls = '<div class="controls"><label for="pick-layer">查看层</label>' +
    '<button type="button" data-step="-1" aria-label="上一层"' + (i === 0 ? ' disabled' : '') + '>‹</button>' +
    '<select id="pick-layer" data-layer="layer">' + options + '</select>' +
    '<button type="button" data-step="1" aria-label="下一层"' + (i === config.layers - 1 ? ' disabled' : '') + '>›</button>' +
    quickJumps +
    '<span class="layer-facts-inline">' + desc.kindLabel + ' · 第 ' + desc.ord + '/' + desc.totalOfType + ' 层</span></div>';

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
    '<div class="frame"><p>' + layerLabel(i) + ' [' + desc.ch + '] · 单算子层内顺序（Pre-RMSNorm → 唯一混合器 → 残差相加）</p>' +
      seq(
        row(opNode(nm, 'preNorm', 'norm', '前置 RMSNorm', 'FP32 均方根归一化 · d = 4,096')),
        row(mixerCard),
        row(opNode(rs, 'resAdd', 'norm', '单路残差相加', 'H′ = H + Y（无成对第二子层）'))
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
    ? state.length.toLocaleString() + ' 位置 · 40 分块 Mamba-2 + 8 NoPE GQA + 40 LatentMoE'
    : decode ? '单步 token · 40 递推 Mamba-2 + 8 NoPE GQA + 40 LatentMoE' : secondary.backbone;

  const tail = prefill
    ? row(basic('output', 'output'))
    : row(basic('output', 'output'), basic('mtp', 'mtp'));

  return row(basic('text', 'text')) +
    row(node('backbone', 'backbone', () => backboneBlock(), bbSub)) +
    tail +
    row(term('next', '下一 token', decode ? '主干 1 步（或 MTP 并行验证多步草稿）' : '', 'end'));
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
      '<div class="mm-item"><span>40 层 Mamba-2 恒定状态</span><strong>' + formatBytes(mambaConst) + '</strong><small>160.00 MiB SSM (FP32) + 3.12 MiB Conv (BF16)，与序列长度无关</small></div>' +
      '<div class="mm-item"><span>8 层 NoPE GQA KV 缓存</span><strong>' + formatBytes(kvBytes) + '</strong><small>8.0 KiB/tok (BF16) × ' + N.toLocaleString() + '（FP8 部署减半至 4.0 KiB/tok）</small></div>' +
      '<div class="mm-item"><span>混合总缓存 vs 等效 44 块 MHA</span><strong>' + formatBytes(total) + '</strong><small>仅为等效 BF16 全量 MHA（' + formatBytes(baseline) + '）的 ' + ratio.toFixed(2) + '%（单 token KV 省 88×）</small>' +
        '<div class="mm-bar"><i style="width:' + Math.max(2, Math.min(100, ratio)) + '%"></i></div></div>';
    return;
  }
  box.hidden = false;
  box.innerHTML =
    '<div class="mm-item"><span>单步激活参数</span><strong>~12.2B / 120.7B</strong><small>含 lm_head（纯主干 11.70B）· 潜空间 22/512 ReLU² 专家</small></div>' +
    '<div class="mm-item"><span>40 层 Mamba-2 解码</span><strong>O(1) 恒定</strong><small>单步递推更新 163.12 MiB 固定状态，零历史 KV 扫描</small></div>' +
    '<div class="mm-item"><span>8 层 NoPE GQA + MTP</span><strong>8.0 KiB/tok</strong><small>仅 8 层维护 2 头 KV（FP8 为 4 KiB/tok），可选 *E 推测解码</small></div>';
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
  $('#title').textContent = { overview: '模型计算图', prefill: 'Prefill · 预填充', decode: 'Decode · 逐步生成' }[state.mode];
  $('#guide').textContent = {
    overview: '点击任意节点即可在原位逐层展开至单个原子公式。L00–L87 每层只含单一算子，按 40 Mamba-2 (M) + 8 NoPE GQA (*) + 40 LatentMoE (E) 交织。',
    prefill: '40 层 Mamba-2 按 chunk_size=128 并行写入恒定 FP32 状态（163.12 MiB），仅 8 层 NoPE GQA 累积 8.0 KiB/tok 轻量 KV。',
    decode: '新 token 穿过 88 个单算子层：40 层 Mamba-2 做 O(1) 递推，8 层 GQA 做 16:1 全局检索，40 层 LatentMoE 在 1,024 维潜空间激活 22/512 ReLU² 专家。'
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
