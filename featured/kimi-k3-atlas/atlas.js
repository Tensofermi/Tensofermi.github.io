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
  text: '文本嵌入', vision: 'MoonViT-V2', embed: '多模态嵌入与块残差',
  backbone: '93 层混合主干', attnres: 'Block AttnRes', kda: 'Kimi Delta Attention',
  mla: 'Gated NoPE MLA', moe: 'Stable LatentMoE', dense: 'L00 稠密 MLP', output: 'LM Head'
};

const secondary = {
  text: '163,840 × 7,168',
  vision: '27 层 · 14×14 · 2×2 合并',
  embed: 'd = 7,168 · AttnRes 锚点 0',
  backbone: 'L00–L92 · 69 KDA + 24 MLA',
  attnres: '每 12 层归档 · 深度 Softmax 读出',
  kda: '线性递推 · 96 × 128 × 128',
  mla: 'NoPE · KV 潜维 512 + 64',
  moe: '潜维 3,584 · 路由 16 / 896 + 共享 2',
  dense: 'SiTU-GLU · 中间维 33,792',
  output: '最终 AttnRes · 7,168 → 163,840'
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
  return '<div class="group-toggle-bar"><button type="button" class="mini-expand" data-expand-group="' + childIds.join(',') + '" data-expand-state="' + (allOpen ? 'open' : 'closed') + '">' + (allOpen ? '收起本块公式' : '展开本块全部公式') + '</button></div>';
}

const moduleOps = {
  text: [['ids', '分词与整型 ID', '163,840 词表'], ['lookup', '词表查表', '独立非绑定 7,168 维']],
  vision: [['vpatch', '14×14 图像分块', 'RGB → 1,024'], ['vit', 'MoonViT 块 × 27', '12 头 · 2D RoPE'], ['vmerge', 'PatchMergerMLPV2', '2×2 → 4096 → 7168']],
  embed: [['merge', '写入多模态槽位', '替换媒体占位符'], ['resInit', 'Block AttnRes 初始化', '写入块 0 锚点']],
  output: [['outRead', '最终深度聚合与读出', 'AttnRes + RMSNorm + 末位置'], ['logits', '词表投影', '7,168 → 163,840'], ['sample', '选择下一词元', '贪心 / 温度采样']]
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
        opNode(qkv, 'kdaQkv', 'kda', 'Q/K/V 投影与短卷积', 'ShortConv1d(4) + L2 Norm'),
        opNode(gate, 'kdaGate', 'kda', '通道遗忘门 α & 步长 β', '7168 → 128 → 12288 & 96 头')
      ),
      row(opNode(rec, 'kdaRec', 'kda', 'Delta Rule 状态递推', '恒定状态 S_t: [96, 128, 128]')),
      row(opNode(out, 'kdaOut', 'kda', '门控归一化与输出投影', 'FusedRMSNormGated → 7,168'))
    ) + facts('kda');
  });
}

function mlaBlock(id) {
  return node(id, 'mla', () => {
    const q = id + '-q', kv = id + '-kv', attn = id + '-attn', out = id + '-out';
    line(q, attn); line(kv, attn, true); line(attn, out);
    return groupExpandBar([q, kv, attn, out]) + seq(
      row(
        opNode(q, 'mlaQ', 'mla', 'MLA 低秩查询 Q', '7168 → 1536 → 96×192 (NoPE)'),
        opNode(kv, 'mlaKv', 'mla', 'MLA 低秩压缩 KV', '7168 → 512 + 64 共享尾键')
      ),
      row(opNode(attn, 'mlaAttn', 'mla', 'NoPE 全局因果注意力', '96 头 · 1M 上下文')),
      row(opNode(out, 'mlaOut', 'mla', 'Sigmoid 输出门控与回投', '全秩门控 ⊙ O → 7,168'))
    ) + facts('mla');
  });
}

function latentMoeBlock(id) {
  return node(id, 'moe', () => {
    const rt = id + '-route', dn = id + '-down', ex = id + '-exp', up = id + '-up', sh = id + '-shared', jn = id + '-join';
    line(rt, ex); line(dn, ex); line(ex, up); line(up, jn); line(sh, jn);
    return groupExpandBar([rt, dn, ex, up, sh, jn]) + seq(
      row(
        opNode(rt, 'moeRoute', 'moe', '896 专家 Sigmoid 路由器', '偏置校正 · Top-16'),
        opNode(dn, 'moeDown', 'moe', '潜空间降维投影', '7,168 → 3,584'),
        opNode(sh, 'moeShared', 'moe', '2 个共享专家', '全维 7,168 · SiTU-GLU')
      ),
      row(opNode(ex, 'moeExperts', 'moe', '16 个潜空间路由专家', '3,584 维 · 中间 3,072 · SiTU-GLU')),
      row(opNode(up, 'moeUp', 'moe', '潜空间归一化与升维', 'RMSNorm → 3,584 → 7,168')),
      row(opNode(jn, 'moeJoin', 'moe', '汇合路由与共享分支', 'Y_routed + Y_shared'))
    ) + facts('moe');
  });
}

function layerStrip(current) {
  const pills = Array.from({ length: config.layers }, (_, n) => {
    const m = isMlaLayer(n) ? 'mla' : 'kda';
    const arc = isArchiveLayer(n);
    const den = n === 0;
    return '<button type="button" class="l-pill m-' + m + (n === current ? ' active' : '') + (arc ? ' archive' : '') + (den ? ' dense' : '') + '" data-pick="' + n + '" title="' + layerLabel(n) + ' · ' + (m === 'mla' ? 'Gated MLA' : 'KDA') + (den ? ' · Dense MLP' : '') + (arc ? ' · AttnRes 归档边界' : '') + '">' + String(n).padStart(2, '0') + '</button>';
  }).join('');
  return '<div class="layer-strip-wrap">' +
    '<div class="layer-strip" role="group" aria-label="93 层 3:1 混合注意力与 AttnRes 归档分布（每行 12 层 = 1 个 AttnRes 块）">' + pills + '</div>' +
    '<div class="strip-legend"><span><i class="sw kda"></i>KDA 线性增量 (69)</span><span><i class="sw mla"></i>Gated NoPE MLA (24)</span><span><i class="sw arc"></i>AttnRes 12 层归档点 (L00/12/24/…/84)</span><span><i class="sw den"></i>L00 稠密 MLP</span></div>' +
  '</div>';
}

function backboneBlock() {
  const i = state.layer;
  const desc = layerInfo(i);
  const options = Array.from({ length: config.layers }, (_, n) =>
    '<option value="' + n + '"' + (i === n ? ' selected' : '') + '>' + layerInfo(n).name + (isArchiveLayer(n) ? ' · 归档' : '') + '</option>'
  ).join('');

  const controls = '<div class="controls"><label for="pick-layer">查看层</label>' +
    '<button type="button" data-step="-1" aria-label="上一层"' + (i === 0 ? ' disabled' : '') + '>‹</button>' +
    '<select id="pick-layer" data-layer="layer">' + options + '</select>' +
    '<button type="button" data-step="1" aria-label="下一层"' + (i === config.layers - 1 ? ' disabled' : '') + '>›</button>' +
    '<span class="layer-facts-inline">' + desc.attnKind + ' · ' + desc.ffnKind + ' · 历史块 ' + desc.numArchivedBlocks + '</span></div>';

  const p = 'L' + i;
  const ar1 = p + '-ar1', arc = p + '-arc', attn = p + '-attn', ar2 = p + '-ar2', ffn = p + '-ffn', upd = p + '-upd';
  const parts = [];
  if (desc.archived) {
    parts.push(row(
      opNode(ar1, 'attnres', 'attnres', 'AttnRes 深度聚合（注意力前）', '历史 ' + desc.numArchivedBlocks + ' 块 Softmax 读出 + RMSNorm'),
      opNode(arc, 'resArchive', 'attnres', '12 层边界归档', '写入历史块池并重置局部和')
    ));
    line(ar1, attn);
    line(arc, attn, true);
  } else {
    parts.push(row(opNode(ar1, 'attnres', 'attnres', 'AttnRes 深度聚合（注意力前）', '历史 ' + desc.numArchivedBlocks + ' 块 + 当前块 → RMSNorm')));
    line(ar1, attn);
  }

  parts.push(row(isMlaLayer(i) ? mlaBlock(attn) : kdaBlock(attn)));
  parts.push(row(opNode(ar2, 'attnres', 'attnres', 'AttnRes 深度聚合（前馈前）', '含本层注意力增量 → RMSNorm')));
  line(attn, ar2);

  if (i === 0) {
    parts.push(row(opNode(ffn, 'denseMlp', 'dense', 'L00 稠密 SiTU-GLU MLP', '7,168 → 33,792 → 7,168')));
  } else {
    parts.push(row(latentMoeBlock(ffn)));
  }
  line(ar2, ffn);

  parts.push(row(opNode(upd, 'resUpdate', 'attnres', '累加到当前块局部残差', 'P_t ← P_t + Y_ffn')));
  line(ffn, upd);

  return controls + layerStrip(i) + '<p>' + desc.desc + '</p>' +
    '<div class="frame"><p>' + layerLabel(i) + ' · 层内计算顺序（每行 12 层构成一个 AttnRes 块）</p>' + seq(...parts) + '</div>';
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
    ? state.length.toLocaleString() + ' 位置 · 69 分块 KDA + 24 MLA'
    : decode ? '当前 token · 69 递推 KDA + 24 MLA' : secondary.backbone;

  return first +
    row(basic('embed', 'embed')) +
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
  const openBoxes = Array.from(document.querySelectorAll('#diagram .box.open'), el => ({ port: el.dataset.port, rect: el.getBoundingClientRect() }));

  const markup = active.map(r => {
    const from = ports.get(r.a), to = ports.get(r.b);
    const x1 = from.left + from.width / 2 - base.left + spread(r.outIdx, r.outN, from.width, 28);
    const y1 = from.bottom - base.top;
    const x2 = to.left + to.width / 2 - base.left + spread(r.inIdx, r.inN, to.width, 28);
    const y2 = to.top - base.top - 1.5;

    const blocker = y2 - y1 > 80 && openBoxes.find(o => {
      if (o.port === r.a || o.port === r.b) return false;
      const ot = o.rect.top - base.top, ob = o.rect.bottom - base.top;
      const ol = o.rect.left - base.left, or = o.rect.right - base.left;
      const midX = (x1 + x2) / 2;
      return ot > y1 + 4 && ob < y2 - 4 && midX > ol + 6 && midX < or - 6;
    });

    let d;
    if (blocker) {
      const ol = blocker.rect.left - base.left, or = blocker.rect.right - base.left;
      const ot = blocker.rect.top - base.top, ob = blocker.rect.bottom - base.top;
      const goRight = (x1 + x2) / 2 >= (ol + or) / 2;
      const sideX = goRight ? or + 14 : ol - 14;
      d = roundedPolyline([[x1, y1], [x1, Math.min(y1 + 10, ot - 8)], [sideX, Math.min(y1 + 10, ot - 8)], [sideX, Math.max(y2 - 12, ob + 8)], [x2, Math.max(y2 - 12, ob + 8)], [x2, y2]], 10);
    } else {
      const dy = Math.max(18, Math.abs(y2 - y1));
      d = 'M ' + x1.toFixed(1) + ' ' + y1.toFixed(1) + ' C ' + x1.toFixed(1) + ' ' + (y1 + dy * 0.48).toFixed(1) + ', ' + x2.toFixed(1) + ' ' + (y2 - dy * 0.48).toFixed(1) + ', ' + x2.toFixed(1) + ' ' + y2.toFixed(1);
    }
    return '<path class="' + (r.alt ? 'alt' : '') + '" marker-end="url(#tip-' + (r.alt ? 'alt' : 'regular') + ')" d="' + d + '"/>';
  }).join('');
  edges.innerHTML = defs + markup;
  drawUnitWires();
}

function renderModeMetrics() {
  const box = $('#mode-metrics');
  if (state.mode === 'overview') { box.hidden = true; box.innerHTML = ''; return; }
  // 69 KDA layers: constant state = 69 * 96 * 128 * 128 * 2B (BF16) = 217,055,232 B (~207 MiB)
  const kdaStateBytes = 69 * 96 * 128 * 128 * 2;
  // 24 MLA layers: compressed KV latent (512 + 64 = 576) * 2B * 24 = 27,648 B/tok
  if (state.mode === 'prefill') {
    const N = state.length;
    const mlaBytes = N * 24 * 576 * 2;
    const total = kdaStateBytes + mlaBytes;
    const vanillaMha = N * 93 * 2 * 96 * 128 * 2; // 93 layers full MHA BF16 baseline
    const ratio = (total / vanillaMha) * 100;
    box.hidden = false;
    box.innerHTML =
      '<div class="mm-item"><span>69 层 KDA 恒定循环状态</span><strong>' + formatBytes(kdaStateBytes) + '</strong><small>69 × 96 × 128² (BF16) · 与长度 N 无关</small></div>' +
      '<div class="mm-item"><span>24 层 MLA 压缩 KV 缓存</span><strong>' + formatBytes(mlaBytes) + '</strong><small>27.0 KiB/tok × ' + N.toLocaleString() + '（512 + 64 潜维）</small></div>' +
      '<div class="mm-item"><span>混合缓存总计 vs 传统 93 层 MHA</span><strong>' + formatBytes(total) + '</strong><small>仅为传统全量 MHA（' + formatBytes(vanillaMha) + '）的 ' + ratio.toFixed(1) + '%</small>' +
        '<div class="mm-bar"><i style="width:' + Math.max(3, Math.min(100, ratio)) + '%"></i></div></div>';
    return;
  }
  box.hidden = false;
  box.innerHTML =
    '<div class="mm-item"><span>单步激活规模</span><strong>~104B / 2.8T</strong><small>93 层全路径 · 16 / 896 潜空间专家</small></div>' +
    '<div class="mm-item"><span>69 层 KDA 解码开销</span><strong>O(1) 恒定</strong><small>单步直接更新固定状态 S_t，无需扫描历史</small></div>' +
    '<div class="mm-item"><span>24 层 Gated MLA 检索</span><strong>27.0 KiB/tok</strong><small>1M 上下文精确回忆 · 无 RoPE 衰减</small></div>';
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
  if (state.mode === 'prefill' && state.length !== 4096) p.set('len', String(state.length));
  if (state.layer !== 3) p.set('layer', String(state.layer));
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
    overview: '点击任意节点即可在原位逐层展开至单个原子公式。L00–L92 以 3 KDA : 1 MLA 交替，并由 Block AttnRes 跨深度聚合。',
    prefill: '69 层 KDA 以 chunk_kda 并行分块写入恒定状态，24 层 MLA 压缩缓存 576 维/token。',
    decode: '新 token 经过 93 层主干：69 层 KDA 以 O(1) 递推更新状态，24 层 MLA 检索全局压缩 KV。'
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
