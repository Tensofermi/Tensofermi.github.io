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
  text: '文本嵌入',
  vision: '27 层原生视觉编码器',
  embed: '多模态融合 · M-RoPE · 4 路流展开',
  backbone: '40 层 3:1 混合主干',
  hc: '4 路门控残差 (Gated Residual)',
  ple: '第 2 层 N-gram PLE 注入',
  deltanet: 'Gated DeltaNet',
  qsa: 'Qwen Sparse Attention (QSA)',
  moe: '256 选 8 Sparse MoE',
  output: '4 路坍缩 · LM Head & MTP',
  mtp: '1 层全注意力混合 MTP 头'
};

const secondary = {
  text: '248,320 × 2,048 (非绑定)',
  vision: '27 层 · 2×16×16 · 2×2 合并',
  embed: '前 64 维 3D M-RoPE · 4×2,048 残差流',
  backbone: 'L00–L39 · 30 DeltaNet + 10 QSA · L01 PLE',
  hc: '4 路 × 2,048 · 低秩 256 读出 / 2σ 写回',
  ple: '16 素数哈希头 · 20.48B 词表 · 膨胀卷积',
  deltanet: '线性递推 · 16 QK : 32 V × 128',
  qsa: '16:2 GQA (d=256) · Top-512 块压缩索引',
  moe: '8 / 256 路由 + 1 门控共享 · 中间维 512',
  output: '4×2,048 → 2,048 → 248,320 + 2B MTP',
  mtp: '1 层 full_attention · 复用主干词嵌入'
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
  return '<div class="group-toggle-bar"><button type="button" class="mini-expand" data-expand-group="' + childIds.join(',') + '" data-expand-state="' + (allOpen ? 'open' : 'closed') + '">' + (allOpen ? '收起本块公式' : '展开本块全部公式') + '</button></div>';
}

const moduleOps = {
  text: [['ids', '分词与整型 ID', '248,320 词表'], ['lookup', '词表查表', '非绑定 2,048 维']],
  vision: [['vpatch', '2×16×16 时空切块与位置插值', 'RGB → 1,152'], ['vit', '原生 ViT 块 × 27', '16 头 · 轴向 2D RoPE'], ['vmerge', 'PatchMerger (2×2)', '4,608 → 2,048']],
  embed: [['merge', '写入多模态槽位', '替换图像/视频占位符'], ['mrope', '3D 交错部分 M-RoPE', '前 64 / 256 维 [11,11,10]'], ['hcExpand', '4 路残差流展开', '2,048 → 4 × 2,048']],
  ple: [['pleHash', '16 头 N-gram 素数哈希查表', '20.48B 词表 · 2/3-gram'], ['pleInject', '有符号开方门控与膨胀卷积', 'k=4, d=3 → 注入 4 路流']],
  mtp: [['mtp', '1 层全注意力混合 MTP 预测', '复用嵌入 · ~2B 多步草稿']]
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
        opNode(qkv, 'gdnQkv', 'deltanet', '融合 QKV 投影与短卷积', 'Conv1d(4) + 16→32 复用 + L2 Norm'),
        opNode(gate, 'gdnGate', 'deltanet', '头级遗忘门 α & 步长 β', '32 个 V 头标量衰减与更新步长')
      ),
      row(opNode(rec, 'gdnRec', 'deltanet', 'Gated Delta Rule 状态递推', '恒定 FP32 状态 [32, 128, 128]')),
      row(opNode(out, 'gdnOut', 'deltanet', '门控 RMSNorm 与输出回投', 'Sigmoid 门控 → 2,048'))
    ) + facts('deltanet');
  });
}

function qsaBlock(id) {
  return node(id, 'qsa', () => {
    const qkv = id + '-qkv', idx = id + '-idx', attn = id + '-attn', out = id + '-out';
    line(qkv, attn); line(idx, attn, true); line(attn, out);
    return groupExpandBar([qkv, idx, attn, out]) + seq(
      row(
        opNode(qkv, 'qsaQkv', 'qsa', '16:2 GQA 投影与部分 M-RoPE', 'Q+G 联合投影 · QK-Norm · 前 64 维旋转'),
        opNode(idx, 'qsaIndex', 'qsa', '4:1 MQA 压缩稀疏索引器', '4-tok 均值块 · 4 头 ReLU · Top-512 块')
      ),
      row(opNode(attn, 'qsaAttn', 'qsa', '稀疏 GQA 因果注意力', '仅注意 ≤ 2,048 + 3 个选中 KV 槽位')),
      row(opNode(out, 'qsaOut', 'qsa', 'Sigmoid 输出门控与回投', '全秩门控 ⊙ O → 2,048'))
    ) + facts('qsa');
  });
}

function moeBlock(id) {
  return node(id, 'moe', () => {
    const rt = id + '-route', ex = id + '-exp', sh = id + '-shared', jn = id + '-join';
    line(rt, ex); line(ex, jn); line(sh, jn);
    return groupExpandBar([rt, ex, sh, jn]) + seq(
      row(
        opNode(rt, 'moeRoute', 'moe', '256 专家 Softmax 路由器', 'FP32 Softmax · Top-8 重归一化'),
        opNode(sh, 'moeShared', 'moe', '1 个门控共享专家', 'SwiGLU (512) × Sigmoid 标量门')
      ),
      row(opNode(ex, 'moeExperts', 'moe', '8 个入选 SwiGLU 路由专家', '2,048 → 512 → 2,048 加权汇合')),
      row(opNode(jn, 'moeJoin', 'moe', '汇合路由与共享分支', 'Y_routed + Y_shared'))
    ) + facts('moe');
  });
}

function outputBlock() {
  return node('output', 'output', () => {
    const chain = opChain('output', [
      ['outCollapse', '终末 4 路流坍缩与读出', '4×2,048 → 2,048 · 取末位置'],
      ['logits', '非绑定词表投影', '2,048 → 248,320'],
      ['sample', '选择下一词元', '贪心 / 温度采样']
    ], 'output');
    return chain +
      '<div class="frame"><p>可选多步推测解码路径（推理引擎按需加载）</p>' + row(basic('mtp-head', 'mtp')) + '</div>' +
      facts('output');
  });
}

function layerStrip(current) {
  const pills = Array.from({ length: config.layers }, (_, n) => {
    const m = isFullLayer(n) ? 'full' : 'kda';
    const ple = isPleLayer(n);
    return '<button type="button" class="l-pill m-' + m + (n === current ? ' active' : '') + (ple ? ' engram' : '') +
      '" data-pick="' + n + '" title="' + layerLabel(n) + ' · ' + (m === 'full' ? 'QSA 稀疏全注意力' : 'Gated DeltaNet') +
      (ple ? ' · 1-based 第 2 层 N-gram PLE' : '') + '">' + String(n).padStart(2, '0') + '</button>';
  }).join('');
  return '<div class="layer-strip-wrap">' +
    '<div class="layer-strip" role="group" aria-label="40 层 3:1 混合注意力与第 2 层 N-gram PLE 分布（每行 20 层 = 5 组 3:1）">' + pills + '</div>' +
    '<div class="strip-legend"><span><i class="sw kda"></i>Gated DeltaNet 线性注意力 (30)</span><span><i class="sw full"></i>QSA 稀疏全注意力 (10：L03/07/…/39)</span><span><i class="sw eng"></i>L01 (第 2 层) 20.48B N-gram PLE</span></div>' +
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
    '<span class="layer-facts-inline">' + desc.attnKind + (desc.hasPle ? ' + 第 2 层 PLE' : '') + ' · 组 ' + desc.groupIdx + '/10</span></div>';

  const p = 'L' + i;
  const pleId = p + '-ple', hc1 = p + '-hc1', attn = p + '-attn', hcw1 = p + '-hcw1';
  const hc2 = p + '-hc2', ffn = p + '-ffn', hcw2 = p + '-hcw2';
  const parts = [];

  if (desc.hasPle) {
    parts.push(row(basic(pleId, 'ple')));
    line(pleId, hc1);
  }
  parts.push(row(opNode(hc1, 'hcRead', 'hc', '4 路门控读出（注意力前）', '分组 RMSNorm → 低秩 256 → 2,048 + 2σ 写回门')));
  parts.push(row(isFullLayer(i) ? qsaBlock(attn) : deltanetBlock(attn)));
  parts.push(row(opNode(hcw1, 'hcWrite', 'hc', '注意力输出门控注回 4 路流', 'H ← H + g_attn · Y_attn')));
  parts.push(row(opNode(hc2, 'hcRead', 'hc', '4 路门控读出（MoE 前）', '分组 RMSNorm → 低秩 256 → 2,048 + 2σ 写回门')));
  parts.push(row(moeBlock(ffn)));
  parts.push(row(opNode(hcw2, 'hcWrite', 'hc', 'MoE 输出门控注回 4 路流', 'H ← H + g_mlp · Y_mlp')));

  line(hc1, attn);
  line(attn, hcw1);
  line(hcw1, hc2);
  line(hc2, ffn);
  line(ffn, hcw2);

  return controls + layerStrip(i) + '<p>' + desc.desc + '</p>' +
    '<div class="mhc-bus-frame">' +
      '<div class="mhc-bus-head"><strong>4 路门控残差总线（Gated Residual · 4 × 2,048 = 8,192 维）</strong><span>每层注意力与 MoE 均经低秩 256 门控读出，再以 2σ 标量门注回 4 路流</span></div>' +
      '<div class="frame"><p>' + layerLabel(i) + ' · 层内计算顺序' + (desc.hasPle ? '（入口含 1-based 第 2 层 N-gram PLE 注入）' : '') + '</p>' + seq(...parts) + '</div>' +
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
    ? state.length.toLocaleString() + ' 位置 · 30 分块 DeltaNet + 10 稀疏 QSA'
    : decode ? '当前 token · 30 递推 DeltaNet + 10 稀疏 QSA' : secondary.backbone;

  return first +
    row(basic('embed', 'embed')) +
    row(node('backbone', 'backbone', () => backboneBlock(), bbSub)) +
    row(outputBlock()) +
    row(term('next', '下一 token', '', 'end'));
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
      '<div class="mm-item"><span>30 层 Gated DeltaNet 恒定状态</span><strong>' + formatBytes(gdnStateBytes) + '</strong><small>30 × 32 × 128² (FP32 SSM；另含 1.88 MiB BF16 短卷积状态)</small></div>' +
      '<div class="mm-item"><span>10 层 QSA KV + 4-tok 索引缓存</span><strong>' + formatBytes(qsaBytes) + '</strong><small>20.0 KiB/tok KV + 0.625 KiB/tok 索引键 (BF16) × ' + N.toLocaleString() + '</small></div>' +
      '<div class="mm-item"><span>混合缓存总计 vs 40 层稠密 MHA</span><strong>' + formatBytes(total) + '</strong><small>仅为 40 层 BF16 全量 MHA（' + formatBytes(vanillaMha) + '）的 ' + ratio.toFixed(1) + '%</small>' +
        '<div class="mm-bar"><i style="width:' + Math.max(3, Math.min(100, ratio)) + '%"></i></div></div>';
    return;
  }
  box.hidden = false;
  box.innerHTML =
    '<div class="mm-item"><span>单步激活规模</span><strong>~3B / 35B 主干</strong><small>8 / 256 路由 + 1 共享 · 另配 20.48B PLE（可 CPU 卸载）+ 2B MTP</small></div>' +
    '<div class="mm-item"><span>30 层 DeltaNet 解码开销</span><strong>O(1) 恒定</strong><small>单步更新 60.0 MiB FP32 递推状态，显存与 1M 长度无关</small></div>' +
    '<div class="mm-item"><span>10 层 QSA 稀疏检索预算</span><strong>≤ 2,048 + 3 tok</strong><small>4:1 MQA 索引器选 Top-512 块 · 缓存仅增 20.625 KiB/tok</small></div>';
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
  $('#title').textContent = { overview: '模型计算图', prefill: 'Prefill · 预填充', decode: 'Decode · 逐步生成' }[state.mode];
  $('#guide').textContent = {
    overview: '点击任意节点即可在原位逐层展开至单个原子公式。40 层主干以 3 Gated DeltaNet : 1 QSA 交替，第 2 层（L01）注入 20B N-gram PLE，全层运行于 4 路门控残差总线之上。',
    prefill: '30 层 Gated DeltaNet 以 64-token 分块 UT 变换并行写入 60 MiB 恒定状态，10 层 QSA 仅按 20.625 KiB/tok 写入 KV 与 4-tok 压缩索引键。',
    decode: '新 token 穿过 40 层 4 路残差主干：30 层 DeltaNet O(1) 递推，10 层 QSA 经索引器精选 Top-512 块，并可由 1 层混合 MTP 做多步推测起草。'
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
