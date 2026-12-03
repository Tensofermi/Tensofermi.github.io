// DeepSeek V4.1 Flash Architecture Atlas — Split-Pane Interactive Engine
const $ = selector => document.querySelector(selector);

const state = {
  mode: 'overview',
  length: 4096,
  encoder: 2,
  decoder: 20,
  selected: null,
  sub: null,
  op: null,
  globalOp: null,
  showAllOps: false,
  focusWide: false,
  highlightAtom: null,
  traceOpen: false,
  traceIndex: 0
};

let macroRoutes = [];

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
  text: 'blue', vision: 'mint', embed: 'blue', encoder: 'blue',
  decoder: 'violet', cache: 'violet', hidden: 'blue', output: 'mint',
  attention: 'blue', local: 'mint', mhc: 'violet', moe: 'gold',
  engram: 'pink', indexer: 'violet', replay: 'mint', dspark: 'gold'
};

const titles = {
  text: '文本嵌入', vision: '视觉编码器', embed: '多模态嵌入',
  encoder: '因果编码器', hidden: '末层隐状态', kv: '全局 KV 投影',
  decoder: '因果解码器', output: 'LM Head', attention: 'CSA2 注意力',
  local: '滑窗注意力', moe: 'DeepSeekMoE', engram: 'Engram 条件记忆',
  mhc: 'Single-Pass mHC', indexer: '分层索引', replay: 'SWA 有界重放',
  dspark: 'DSpark 推测解码'
};

const secondary = {
  text: 'Token Embedding',
  vision: 'DeepSeek-ViT · 32L',
  embed: 'd = 5,120 · 4 路残差',
  encoder: 'L00–L19 · 20 层',
  hidden: 'L19 4 路读出',
  kv: 'L19 → L20 全局 KV',
  decoder: 'L20–L39 · 20 层',
  output: '5,120 → 129,280'
};

const moduleOps = {
  text: [['ids', '分词与索引', '文本 → int[B, S]'], ['lookup', '词表查找', '129,280 × 5,120']],
  vision: [
    ['patch', '图像分块与投影', '14×14 RGB → 1024'],
    ['vit', '视觉 Transformer 块', '32 层 · 16 头 × 64 维'],
    ['unshuffle', '3×3 空间降采样', '1024 → 9216'],
    ['align', '两层对齐 MLP', '9216 → 5120']
  ],
  embed: [['merge', '写入视觉向量', '替换图像槽位'], ['streams', '初始化 4 路残差', '[B,S,5120] → [B,S,4,5120]']],
  hidden: [['boundary', '四路残差读出', 'L19 末态 → L20 入口']],
  kv: [
    ['boundary', '读取编码器边界状态', 'L19 四路读出 + RMSNorm'],
    ['full1', 'L20 主 KV 投影', '1:1 逐位置 5120 → 512'],
    ['write', '索引键与主 KV 缓存', 'FP4 量化 · 890 B/tok']
  ],
  engram: [
    ['ngram', '取 n-gram 并哈希', '2 / 3 / 4-gram · 24 头'],
    ['table', '记忆表查找', '196B 稀疏 FP8 表'],
    ['inject', '投影与门控注入', '带符号 √ 门控写回 4 路']
  ],
  mhc: [
    ['mix', '按流预测混合系数', '20 轮 Sinkhorn 双随机矩阵'],
    ['subnorm', '四路读出与归一化', '加权求和 + RMSNorm'],
    ['post', '混合残差并写回', '旧四路融合 + 外积增量']
  ],
  replay: [
    ['tail', '截取尾部隐藏状态', '末尾 min(N, 128) 位置'],
    ['replayKV', '重建局部 KV', '逐层恢复 128 滑窗缓存'],
    ['startDecode', '启动逐 token 生成', '切换至 40 层自回归']
  ],
  outputMain: [
    ['readout', '残差读出与归一化', 'L39 四路读出取末位置'],
    ['logits', '词表投影', '[B, 5120] × [5120, 129280]'],
    ['sample', '选择下一 token', '贪心 / 温度采样']
  ],
  dspark: [
    ['draftIn', '融合主干特征', 'L37–L39 三层拼接条件'],
    ['draftAttention', '草稿块注意力', '3 层 · 主干窗口 + 5 草稿位'],
    ['draftExpert', '草稿块专家', '共享 1 · 路由 3 / 128'],
    ['draftNet', '五位置词表与 Markov 头', '基础 logits + 前位修正'],
    ['conf', '置信度与调度', '预测前缀存活概率'],
    ['verify', '主模型验证草稿', '保留连续通过前缀']
  ]
};

const LENGTH_PRESETS = [
  { val: 64, label: '64' },
  { val: 128, label: '128' },
  { val: 4096, label: '4K' },
  { val: 65536, label: '64K' },
  { val: 1048576, label: '1M' }
];

const layerLabel = n => 'L' + String(n).padStart(2, '0');

function layerMode(i) {
  return i < 2 ? 'SWA' : config.full.includes(i) ? 'Full' : config.index.includes(i) ? 'Reindex' : 'Reuse';
}

function formatBytes(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KiB';
  if (bytes < 1024 * 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(bytes >= 100 * 1024 * 1024 ? 1 : 2) + ' MiB';
  return (bytes / (1024 * 1024 * 1024)).toFixed(2) + ' GiB';
}

function globalOpsForLayer(i) {
  const layer = layerInfo(i);
  const kind = layerMode(i);
  const source = layer.rows[0][1];
  const indices = layer.rows[1][1];
  const ops = kind === 'Full'
    ? [[i === 20 ? 'full1' : 'full2', i === 20 ? '生成 1:1 主 KV' : '生成 2:1 压缩主 KV'], ['write', '派生索引键并存储 KV']]
    : [['reuseKV', '复用 ' + source + ' 的主 KV']];
  ops.push(kind === 'Reuse' ? ['reuseIdx', '复用 ' + indices + ' 的 Top-512'] : ['idx', '索引打分与 Top-512 选址']);
  if (i === 20) ops.push(['candidates', '构建 16,384 块级候选池']);
  return ops;
}

function ensureValidSubState() {
  if (!state.selected) {
    state.sub = null;
    state.op = null;
    state.globalOp = null;
    return;
  }
  if (state.selected === 'vision' && state.mode === 'decode') {
    state.selected = 'text';
    state.op = 'ids';
  }
  if (state.selected === 'encoder' || state.selected === 'decoder') {
    const i = state[state.selected];
    const hasEngram = config.engram.includes(i);
    const validSubs = ['att', 'moe', 'mhc'];
    if (hasEngram) validSubs.unshift('engram');
    if (state.selected === 'decoder') validSubs.push('replay');
    if (!validSubs.includes(state.sub)) state.sub = 'att';

    if (state.sub === 'att') {
      const sparse = i >= 2;
      const validAttOps = sparse ? ['subnorm', 'q', 'window', 'global', 'weight', 'out'] : ['subnorm', 'q', 'window', 'weight', 'out'];
      if (!validAttOps.includes(state.op)) state.op = 'q';
      if (state.op === 'global') {
        const gOps = globalOpsForLayer(i).map(([k]) => k);
        if (!gOps.includes(state.globalOp)) state.globalOp = gOps[0];
      } else {
        state.globalOp = null;
      }
    } else if (state.sub === 'moe') {
      const validMoeOps = ['subnorm', 'shared', 'router', 'routed', 'scatter'];
      if (!validMoeOps.includes(state.op)) state.op = 'router';
      state.globalOp = null;
    } else if (state.sub === 'engram' || state.sub === 'mhc' || state.sub === 'replay') {
      const list = moduleOps[state.sub].map(([k]) => k);
      if (!list.includes(state.op)) state.op = list[0];
      state.globalOp = null;
    }
    return;
  }

  if (state.selected === 'output') {
    if (state.sub !== 'dspark') state.sub = 'main';
    const list = (state.sub === 'dspark' ? moduleOps.dspark : moduleOps.outputMain).map(([k]) => k);
    if (!list.includes(state.op)) state.op = list[0];
    state.globalOp = null;
    return;
  }

  state.sub = null;
  state.globalOp = null;
  const list = (moduleOps[state.selected] || []).map(([k]) => k);
  if (list.length && !list.includes(state.op)) state.op = list[0];
}

// ── Macro Graph (Left Column) ──────────────────────────────────────────────

function addMacroEdge(a, b, alt = false) {
  macroRoutes.push({ a, b, alt });
}

function macroNode(id, type, subText, customTitle) {
  const isSelected = state.selected === id;
  const isTraceTarget = state.traceOpen && window.activeTraceNode && window.activeTraceNode() === id;
  const tone = themes[type] || 'blue';
  const title = customTitle || titles[id] || titles[type];
  return '<button type="button" class="m-node ' + tone + (isSelected ? ' is-selected' : '') + (isTraceTarget ? ' is-traced' : '') + '" data-select="' + id + '" data-port="' + id + '" aria-pressed="' + isSelected + '">' +
    '<span class="m-icon"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + (paths[type] || paths.attention) + '"/></svg></span>' +
    '<span class="m-text"><b>' + title + '</b><small>' + subText + '</small></span>' +
    (isTraceTarget ? '<span class="trace-ping" title="当前 Token 所在位置">●</span>' : '<span class="m-arrow" aria-hidden="true">›</span>') +
  '</button>';
}

function renderMacroDiagram() {
  macroRoutes = [];
  const decode = state.mode === 'decode';
  const prefill = state.mode === 'prefill';

  const firstRow = decode
    ? '<div class="m-row">' + macroNode('text', 'text', secondary.text) + '</div>'
    : '<div class="m-row split">' + macroNode('text', 'text', secondary.text) + macroNode('vision', 'vision', secondary.vision) + '</div>';

  addMacroEdge('text', 'embed');
  if (!decode) addMacroEdge('vision', 'embed');
  addMacroEdge('embed', 'encoder');
  addMacroEdge('encoder', 'hidden');
  addMacroEdge('encoder', 'kv', true);
  addMacroEdge('hidden', 'decoder');
  addMacroEdge('kv', 'decoder', true);
  addMacroEdge('decoder', 'output');
  addMacroEdge('output', 'next');

  const encSub = prefill
    ? state.length.toLocaleString() + ' 位置 · L00–L19'
    : decode ? '当前 token · L00–L19' : 'L00–L19 · 2:1 压缩 KV';

  const decSub = prefill
    ? '尾窗 ' + Math.min(state.length, config.window) + ' 位置 · L20–L39'
    : decode ? '当前 token · L20–L39' : 'L20–L39 · 1:1 全局 KV';

  const html = firstRow +
    '<div class="m-row">' + macroNode('embed', 'embed', secondary.embed) + '</div>' +
    '<div class="m-row">' + macroNode('encoder', 'encoder', encSub) + '</div>' +
    '<div class="m-row split">' +
      macroNode('hidden', 'encoder', secondary.hidden, '末层隐状态') +
      macroNode('kv', 'cache', secondary.kv, '全局 KV 投影') +
    '</div>' +
    '<div class="m-row">' + macroNode('decoder', 'decoder', decSub) + '</div>' +
    '<div class="m-row">' + macroNode('output', 'output', secondary.output) + '</div>' +
    '<div class="m-row"><div class="m-terminal" data-port="next">下一 token</div></div>';

  $('#macro-diagram').innerHTML = html;
  drawMacroEdges();
}

function drawMacroEdges() {
  const canvas = $('#macro-canvas');
  const svg = $('#macro-edges');
  if (!canvas || !svg) return;
  const base = canvas.getBoundingClientRect();
  if (!base.width) return;

  const ports = new Map(
    Array.from(canvas.querySelectorAll('[data-port]'), el => [el.dataset.port, el.getBoundingClientRect()])
  );

  const defs = '<defs>' +
    '<marker id="m-tip-regular" viewBox="0 0 8 8" refX="7" refY="4" markerUnits="userSpaceOnUse" markerWidth="7" markerHeight="7" orient="auto"><polygon points="0,0 8,4 0,8 2,4" class="tip-regular"/></marker>' +
    '<marker id="m-tip-alt" viewBox="0 0 8 8" refX="7" refY="4" markerUnits="userSpaceOnUse" markerWidth="7" markerHeight="7" orient="auto"><polygon points="0,0 8,4 0,8 2,4" class="tip-alt"/></marker>' +
    '<marker id="m-tip-hot" viewBox="0 0 8 8" refX="7" refY="4" markerUnits="userSpaceOnUse" markerWidth="7" markerHeight="7" orient="auto"><polygon points="0,0 8,4 0,8 2,4" class="tip-hot"/></marker>' +
  '</defs>';

  const activeId = state.selected;
  const markup = macroRoutes.map(({ a, b, alt }) => {
    const from = ports.get(a);
    const to = ports.get(b);
    if (!from || !to) return '';
    const x1 = from.left + from.width / 2 - base.left;
    const y1 = from.bottom - base.top;
    const x2 = to.left + to.width / 2 - base.left;
    const y2 = to.top - base.top - 1;
    const mid = (y1 + y2) / 2;
    const hot = activeId && (a === activeId || b === activeId);
    const cls = (alt ? 'alt' : '') + (hot ? ' hot' : '');
    const tip = hot ? 'hot' : (alt ? 'alt' : 'regular');
    return '<path class="' + cls.trim() + '" marker-end="url(#m-tip-' + tip + ')" d="M ' + x1 + ' ' + y1 + ' C ' + x1 + ' ' + mid + ', ' + x2 + ' ' + mid + ', ' + x2 + ' ' + y2 + '"/>';
  }).join('');

  svg.innerHTML = defs + markup;
}

// ── Mode Telemetry & Prefill / Decode Quantitative Bar ────────────────────

function renderTelemetry() {
  const tel = $('#mode-telemetry');
  const bar = $('#prefill-bar');

  if (state.mode === 'overview') {
    tel.innerHTML = '<span class="tel-chip">模式：<b>全架构静态图谱</b></span>';
    bar.hidden = true;
    bar.innerHTML = '';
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

    tel.innerHTML = '<span class="tel-chip accent">Prefill <b>' + N.toLocaleString() + '</b> tok · 全局 KV <b>' + formatBytes(kvBytes) + '</b></span>';
    bar.hidden = false;
    bar.innerHTML =
      '<div class="prefill-head">' +
        '<span class="prefill-title">输入长度 N</span>' +
        '<div class="len-pills" role="group" aria-label="选择 Prefill 输入长度">' +
          LENGTH_PRESETS.map(p =>
            '<button type="button" data-length="' + p.val + '" aria-pressed="' + (p.val === N) + '">' + p.label + '</button>'
          ).join('') +
        '</div>' +
      '</div>' +
      '<div class="quant-grid">' +
        '<div class="quant-card"><small>全局 KV 合计</small><strong>' + formatBytes(kvBytes) + '</strong><span>890 B × ' + N.toLocaleString() + '</span></div>' +
        '<div class="quant-card"><small>解码器尾窗重放</small><strong>' + tail + ' tok</strong><span>占输入 ' + ratioText + '</span></div>' +
        '<div class="quant-card"><small>编码器压缩 KV</small><strong>' + encEntries.toLocaleString() + ' 条</strong><span>2:1 池化 · 约 ' + avgActive + 'B/tok 激活</span></div>' +
      '</div>' +
      '<div class="ratio-track" aria-label="编码器全量与解码器尾窗对比">' +
        '<div class="ratio-labels"><span>编码器覆盖 100%</span><span>解码器尾窗 ' + ratioText + '</span></div>' +
        '<div class="ratio-rail"><span class="ratio-fill" style="width:' + Math.max(2, Math.min(100, ratio)) + '%"></span></div>' +
      '</div>';
    return;
  }

  // Decode mode
  tel.innerHTML = '<span class="tel-chip violet">Decode · 每步 40 层 · <b>~16B</b> 激活量</span>';
  bar.hidden = false;
  bar.innerHTML =
    '<div class="quant-grid decode-grid">' +
      '<div class="quant-card"><small>单步激活参数</small><strong>~16B</strong><span>经过 L00–L39 全层</span></div>' +
      '<div class="quant-card"><small>局部滑窗上限</small><strong>128 tok</strong><span>环形缓存 FP8</span></div>' +
      '<div class="quant-card"><small>全局稀疏读取</small><strong>Top-512</strong><span>解码候选池 ≤16,384</span></div>' +
    '</div>';
}

// ── Inspector Pane (Right Column) ─────────────────────────────────────────

function renderLayerHeatmap(side, start, count, compact) {
  const activeLayer = state.selected === side ? state[side] : -1;
  let cells = '';
  for (let offset = 0; offset < count; offset++) {
    const idx = start + offset;
    const mode = layerMode(idx);
    const engram = config.engram.includes(idx);
    const cls = 'l-cell mode-' + mode.toLowerCase() + (idx === activeLayer ? ' is-active' : '') + (engram ? ' has-engram' : '');
    cells += '<button type="button" class="' + cls + '" data-pick-layer="' + side + ':' + idx + '" title="' + layerLabel(idx) + ' · ' + mode + (engram ? ' + Engram' : '') + '">' +
      '<span>' + String(idx).padStart(2, '0') + '</span>' +
      (compact ? '' : '<em>' + (mode === 'Reindex' ? 'Re' : mode === 'Reuse' ? 'Ru' : mode) + '</em>') +
    '</button>';
  }
  return '<div class="layer-strip' + (compact ? ' compact' : '') + '">' + cells + '</div>';
}

function renderOverviewWelcome() {
  return '<div class="welcome-panel">' +
    '<div class="welcome-hero">' +
      '<span class="kicker">CAUSAL ENCODER–DECODER · INTERACTIVE ATLAS</span>' +
      '<h2>从宏观计算图直达可手算的原子算子</h2>' +
      '<p>DeepSeek V4.1 Flash 将 40 层主干分为 20 层因果编码器（L00–L19）与 20 层因果解码器（L20–L39）。点击左侧任意模块、下方任意层号，或启动 10 步 Token 导览，即可在右侧深入微架构与原生 MathML 算子有向图。</p>' +
      '<div class="welcome-cta">' +
        '<button type="button" class="btn-primary" data-action="start-trace">▶ 跟着一个 token 读图（10 步联动）</button>' +
        '<button type="button" class="btn-ghost" data-jump="encoder:2:att:q">从 L02 CSA2 注意力看起</button>' +
      '</div>' +
    '</div>' +

    '<section class="card-block">' +
      '<div class="block-head">' +
        '<div><h3>40 层稀疏注意力与 Engram 全景分布</h3><p>点击任意层号直接跳转至该层微架构（L01、L14 含 Engram 条件记忆）</p></div>' +
        '<div class="heat-legend">' +
          '<span><i class="swatch swa"></i>SWA 滑窗</span>' +
          '<span><i class="swatch full"></i>Full 主KV+索引</span>' +
          '<span><i class="swatch reindex"></i>Reindex 重选</span>' +
          '<span><i class="swatch reuse"></i>Reuse 复用</span>' +
          '<span><i class="swatch engram"></i>Engram</span>' +
        '</div>' +
      '</div>' +
      '<div class="heatmap-group">' +
        '<div class="heatmap-row"><span class="hm-label">编码器 L00–L19<small>2:1 全局 KV</small></span>' + renderLayerHeatmap('encoder', 0, 20, false) + '</div>' +
        '<div class="heatmap-row"><span class="hm-label">解码器 L20–L39<small>1:1 + 分层索引</small></span>' + renderLayerHeatmap('decoder', 20, 20, false) + '</div>' +
      '</div>' +
    '</section>' +

    '<section class="card-block">' +
      '<div class="block-head"><div><h3>六大核心机制直达</h3><p>直接展开关键创新模块的内部算子有向图与缩维手算矩阵</p></div></div>' +
      '<div class="shortcut-grid">' +
        '<button type="button" class="shortcut-card blue" data-jump="encoder:2:att:global">' +
          '<span class="sc-tag">CSA2 · L02 / L08 / L14</span>' +
          '<strong>编码器 2:1 压缩全局 KV</strong>' +
          '<p>相邻两位置逐通道门控池化，量化至 FP4 存储，全局缓存低至 890 B/tok。</p>' +
        '</button>' +
        '<button type="button" class="shortcut-card violet" data-jump="decoder:20:att:global:candidates">' +
          '<span class="sc-tag">HIERARCHICAL INDEX · L20</span>' +
          '<strong>解码器分层稀疏索引</strong>' +
          '<p>L20 筛出 Top-2048 块（16,384 位置候选池），L24/28/32/36 仅在池内重选 Top-512。</p>' +
        '</button>' +
        '<button type="button" class="shortcut-card violet" data-jump="encoder:2:mhc:mix">' +
          '<span class="sc-tag">RESIDUAL · 4 STREAMS</span>' +
          '<strong>Single-Pass mHC 四路残差</strong>' +
          '<p>每个 token 维护 4 条 5120 维残差流，经 20 轮 Sinkhorn 双随机矩阵动态混合。</p>' +
        '</button>' +
        '<button type="button" class="shortcut-card pink" data-jump="encoder:14:engram:ngram">' +
          '<span class="sc-tag">MEMORY · 196B PARAMS</span>' +
          '<strong>Engram 条件记忆注入</strong>' +
          '<p>在 L01 与 L14 沿 2/3/4-gram 多头哈希查表，由当前隐状态带符号 √ 门控写回。</p>' +
        '</button>' +
        '<button type="button" class="shortcut-card gold" data-jump="encoder:2:moe:router">' +
          '<span class="sc-tag">DEEPSEEKMOE · 6 / 384</span>' +
          '<strong>共享 + 路由专家混合</strong>' +
          '<p>每层 1 个共享专家 + 384 选 6 路由专家，Softplus 平方根打分并按 1.5 权重归一化。</p>' +
        '</button>' +
        '<button type="button" class="shortcut-card gold" data-jump="output:dspark:draftNet">' +
          '<span class="sc-tag">SPECULATIVE · 5 TOKENS</span>' +
          '<strong>DSpark 推测解码</strong>' +
          '<p>三层轻量草稿网络结合 Markov 头一次预测 5 个草稿位，按置信度动态决定验证前缀。</p>' +
        '</button>' +
      '</div>' +
    '</section>' +
  '</div>';
}

function renderBreadcrumb(crumbs) {
  return '<div class="inspector-topbar">' +
    '<nav class="breadcrumbs" aria-label="当前路径">' +
      crumbs.map((c, idx) => {
        const last = idx === crumbs.length - 1;
        if (last) return '<span class="crumb current">' + htmlEscape(c.label) + '</span>';
        return '<button type="button" class="crumb" data-crumb="' + htmlEscape(c.action) + '">' + htmlEscape(c.label) + '</button><span class="crumb-sep" aria-hidden="true">›</span>';
      }).join('') +
    '</nav>' +
    '<div class="inspector-tools">' +
      '<button type="button" class="mini-btn quiet" id="toggle-all-ops" aria-pressed="' + state.showAllOps + '" title="在当前子块中切换单步聚焦或全部展开">' + (state.showAllOps ? '单步聚焦' : '展开全部算子') + '</button>' +
      '<button type="button" class="mini-btn quiet hide-mobile" id="toggle-wide" aria-pressed="' + state.focusWide + '" title="切换全宽专注阅读模式">' + (state.focusWide ? '显示左侧主图' : '全宽阅读') + '</button>' +
    '</div>' +
  '</div>';
}

function renderFactPills(rows) {
  if (!rows || !rows.length) return '';
  return '<div class="fact-pills">' + rows.map(([k, v]) => '<span>' + htmlEscape(k) + ' <strong>' + htmlEscape(v) + '</strong></span>').join('') + '</div>';
}

function renderOpTabs(items, activeKey, tone, isGlobal = false) {
  const attr = isGlobal ? 'data-global-op' : 'data-op';
  return '<div class="op-rail" role="tablist">' +
    items.map(([key, label, sub], idx) => {
      const active = key === activeKey;
      const stepNo = String(idx + 1).padStart(2, '0');
      return (idx ? '<span class="rail-arrow" aria-hidden="true">→</span>' : '') +
        '<button type="button" role="tab" class="op-pill ' + tone + (active ? ' is-active' : '') + '" ' + attr + '="' + key + '" aria-selected="' + active + '">' +
          '<span class="op-pill-num">' + stepNo + '</span>' +
          '<span class="op-pill-text"><b>' + htmlEscape(label) + '</b>' + (sub ? '<small>' + htmlEscape(sub) + '</small>' : '') + '</span>' +
        '</button>';
    }).join('') +
  '</div>';
}

function renderAttentionTopology(i) {
  const sparse = i >= 2;
  const layer = layerInfo(i);
  const kind = layerMode(i);
  const source = layer.rows[0][1];
  const indices = layer.rows[1][1];
  const theme = sparse ? 'blue' : 'mint';
  const btn = (key, title, sub, tone) =>
    '<button type="button" class="topo-node ' + tone + (state.op === key ? ' is-active' : '') + '" data-op="' + key + '" aria-pressed="' + (state.op === key) + '">' +
      '<b>' + title + '</b><small>' + sub + '</small>' +
    '</button>';

  const branches = [
    btn('q', '本层查询 Q', '5120 → 1280 → 64×512', theme),
    btn('window', '局部 KV', '最近 128 位置 · FP8', 'mint')
  ];
  if (sparse) {
    branches.push(btn('global', '全局稀疏读取', 'KV ' + source + ' · 索引 ' + indices + ' (' + kind + ')', 'violet'));
  }

  return '<div class="topo-box">' +
    '<div class="topo-label">注意力子块内部计算拓扑（点击任一环节检视原子算子）</div>' +
    '<div class="topo-flow">' +
      '<div class="topo-row">' + btn('subnorm', '注意力输入', '4 路残差读出 + RMSNorm', theme) + '</div>' +
      '<div class="topo-down" aria-hidden="true">↓ 分支并行</div>' +
      '<div class="topo-row branches">' + branches.join('') + '</div>' +
      '<div class="topo-down" aria-hidden="true">↓ 汇合计算</div>' +
      '<div class="topo-row">' + btn('weight', sparse ? '联合注意力' : '窗口注意力', 'Q × KVᵀ · 带 sink Softmax · P × KV', theme) + '</div>' +
      '<div class="topo-down" aria-hidden="true">↓</div>' +
      '<div class="topo-row">' + btn('out', '分组输出投影', '8 × (4096 → 1024) → 5120', theme) + '</div>' +
    '</div>' +
  '</div>';
}

function renderMoeTopology() {
  const btn = (key, title, sub, tone) =>
    '<button type="button" class="topo-node ' + tone + (state.op === key ? ' is-active' : '') + '" data-op="' + key + '" aria-pressed="' + (state.op === key) + '">' +
      '<b>' + title + '</b><small>' + sub + '</small>' +
    '</button>';

  return '<div class="topo-box">' +
    '<div class="topo-label">DeepSeekMoE 内部计算拓扑（点击任一环节检视原子算子）</div>' +
    '<div class="topo-flow">' +
      '<div class="topo-row">' + btn('subnorm', '子块输入', '4 路残差读出 + RMSNorm', 'gold') + '</div>' +
      '<div class="topo-down" aria-hidden="true">↓ 共享与路由并行</div>' +
      '<div class="topo-row branches">' +
        btn('shared', '共享专家 × 1', 'gate / up / down · 全 token', 'gold') +
        '<div class="topo-chain">' +
          btn('router', '路由器', '5120 × 384 · Top-6', 'gold') +
          '<span class="topo-down inline" aria-hidden="true">↓ 分配 token</span>' +
          btn('routed', '被选中的 6 个路由专家', '独立 SwiGLU × 路由权重', 'gold') +
        '</div>' +
      '</div>' +
      '<div class="topo-down" aria-hidden="true">↓ Scatter-add</div>' +
      '<div class="topo-row">' + btn('scatter', '按 token 汇合', '共享专家 + 6 路路由贡献相加', 'gold') + '</div>' +
    '</div>' +
  '</div>';
}

function renderLayerInspector(side) {
  const i = state[side];
  const start = side === 'encoder' ? 0 : 20;
  const desc = layerInfo(i);
  const mode = layerMode(i);
  const hasEngram = config.engram.includes(i);
  const sparse = i >= 2;
  const sideTitle = side === 'encoder' ? '因果编码器' : '因果解码器';
  const sideTheme = themes[side];

  const subItems = [];
  if (hasEngram) subItems.push({ id: 'engram', title: 'Engram 条件记忆', sub: '2/3/4-gram 查表', tone: 'pink' });
  subItems.push({ id: 'att', title: sparse ? 'CSA2 注意力' : '滑窗注意力', sub: mode + (sparse ? (i < 20 ? ' · 2:1' : ' · 1:1') : ' · win 128'), tone: sparse ? 'blue' : 'mint' });
  subItems.push({ id: 'moe', title: 'DeepSeekMoE', sub: '共享 1 + 路由 6/384', tone: 'gold' });
  subItems.push({ id: 'mhc', title: 'Single-Pass mHC', sub: '4 路残差读写', tone: 'violet' });
  if (side === 'decoder') subItems.push({ id: 'replay', title: 'SWA 有界重放', sub: state.mode === 'prefill' ? 'Prefill 尾窗激活' : 'Prefill 尾窗机制', tone: 'mint' });

  const activeSubObj = subItems.find(s => s.id === state.sub) || subItems[0];
  const crumbs = [
    { label: '全模型', action: 'home' },
    { label: sideTitle, action: 'none' },
    { label: layerLabel(i) + ' (' + mode + ')', action: 'none' },
    { label: activeSubObj.title, action: 'none' }
  ];

  // Layer selector bar + 20-layer heatmap
  const options = Array.from({ length: 20 }, (_, j) => {
    const n = start + j;
    return '<option value="' + n + '"' + (i === n ? ' selected' : '') + '>' + layerInfo(n).name + (config.engram.includes(n) ? ' + Engram' : '') + '</option>';
  }).join('');

  const layerHeader =
    '<section class="inspector-hero ' + sideTheme + '">' +
      '<div class="hero-row">' +
        '<div>' +
          '<span class="kicker">' + desc.tag + '</span>' +
          '<h2>' + sideTitle + ' · ' + layerLabel(i) + ' <span class="mode-badge mode-' + mode.toLowerCase() + '">' + mode + '</span>' + (hasEngram ? '<span class="mode-badge mode-engram">Engram</span>' : '') + '</h2>' +
          '<p>' + htmlEscape(desc.desc) + '</p>' +
        '</div>' +
        '<div class="layer-stepper">' +
          '<button type="button" class="step-btn" data-layer-step="' + side + ':-1" aria-label="上一层"' + (i === start ? ' disabled' : '') + '>‹</button>' +
          '<select id="pick-' + side + '" data-layer-select="' + side + '" aria-label="选择层号">' + options + '</select>' +
          '<button type="button" class="step-btn" data-layer-step="' + side + ':1" aria-label="下一层"' + (i === start + 19 ? ' disabled' : '') + '>›</button>' +
        '</div>' +
      '</div>' +
      renderLayerHeatmap(side, start, 20, true) +
      renderFactPills(desc.rows) +
    '</section>';

  // Sub-block selector strip
  const subStrip =
    '<div class="subblock-strip" role="tablist" aria-label="本层子块">' +
      subItems.map((s, idx) =>
        '<button type="button" role="tab" class="sub-tab ' + s.tone + (state.sub === s.id ? ' is-active' : '') + '" data-sub="' + s.id + '" aria-selected="' + (state.sub === s.id) + '">' +
          '<span class="sub-idx">' + (idx + 1) + '</span>' +
          '<span><b>' + s.title + '</b><small>' + s.sub + '</small></span>' +
        '</button>'
      ).join('') +
    '</div>';

  // Sub-block body + atomic DAG
  let bodyHtml = '';
  const portPrefix = side + '-' + i + '-' + state.sub;

  if (state.sub === 'att') {
    const attTheme = sparse ? 'attention' : 'local';
    bodyHtml += renderAttentionTopology(i);
    if (state.showAllOps) {
      const attAll = [
        ['subnorm', '注意力输入', attTheme],
        ['q', '本层查询 Q', attTheme],
        ['window', '局部 KV', 'local']
      ];
      if (sparse) {
        globalOpsForLayer(i).forEach(([k, label]) => attAll.push([k, '全局稀疏 · ' + label, 'cache']));
      }
      attAll.push(['weight', sparse ? '联合注意力' : '窗口注意力', attTheme]);
      attAll.push(['out', '分组输出投影', attTheme]);
      bodyHtml += '<div class="dag-stack">' + attAll.map(([k, title, th]) =>
        renderFlow(portPrefix + '-' + k, k, th, title, { highlightAtom: state.highlightAtom })
      ).join('') + '</div>';
    } else if (state.op === 'global' && sparse) {
      const gOps = globalOpsForLayer(i);
      const activeG = gOps.find(([k]) => k === state.globalOp) || gOps[0];
      bodyHtml += '<div class="sub-rail-wrap"><div class="sub-rail-title">全局稀疏读取内部步骤（' + mode + ' 层）</div>' +
        renderOpTabs(gOps, activeG[0], 'violet', true) + '</div>' +
        renderFlow(portPrefix + '-g-' + activeG[0], activeG[0], 'cache', activeG[1], { highlightAtom: state.highlightAtom });
    } else {
      const labelMap = { subnorm: '注意力输入', q: '本层查询 Q', window: '局部 KV', weight: sparse ? '联合注意力' : '窗口注意力', out: '分组输出投影' };
      const opTheme = state.op === 'window' ? 'local' : attTheme;
      bodyHtml += renderFlow(portPrefix + '-' + state.op, state.op, opTheme, labelMap[state.op], { highlightAtom: state.highlightAtom });
    }
    bodyHtml += renderFactPills(info[attTheme].rows);
  } else if (state.sub === 'moe') {
    bodyHtml += renderMoeTopology();
    if (state.showAllOps) {
      const moeAll = [['subnorm', '子块输入'], ['shared', '共享专家'], ['router', '路由器'], ['routed', '被选中的路由专家'], ['scatter', '按 token 汇合']];
      bodyHtml += '<div class="dag-stack">' + moeAll.map(([k, title]) =>
        renderFlow(portPrefix + '-' + k, k, 'moe', title, { highlightAtom: state.highlightAtom })
      ).join('') + '</div>';
    } else {
      const labelMap = { subnorm: '子块输入', shared: '共享专家', router: '路由器', routed: '被选中的路由专家', scatter: '按 token 汇合' };
      bodyHtml += renderFlow(portPrefix + '-' + state.op, state.op, 'moe', labelMap[state.op], { highlightAtom: state.highlightAtom });
    }
    bodyHtml += renderFactPills(info.moe.rows);
  } else {
    // engram | mhc | replay
    const items = moduleOps[state.sub];
    const tone = themes[state.sub];
    const meta = info[state.sub];
    bodyHtml += '<div class="sub-summary"><p>' + htmlEscape(meta.desc) + (meta.note ? ' ' + htmlEscape(meta.note) : '') + '</p>' + renderFactPills(meta.rows) + '</div>';
    if (state.showAllOps) {
      bodyHtml += '<div class="dag-stack">' + items.map(([k, title]) =>
        renderFlow(portPrefix + '-' + k, k, state.sub, title, { highlightAtom: state.highlightAtom })
      ).join('') + '</div>';
    } else {
      const activeItem = items.find(([k]) => k === state.op) || items[0];
      bodyHtml += renderOpTabs(items, activeItem[0], tone, false) +
        renderFlow(portPrefix + '-' + activeItem[0], activeItem[0], state.sub, activeItem[1], { highlightAtom: state.highlightAtom });
    }
  }

  return renderBreadcrumb(crumbs) + layerHeader + subStrip + '<div class="inspector-body">' + bodyHtml + '</div>';
}

function renderOutputInspector() {
  const isDraft = state.sub === 'dspark';
  const items = isDraft ? moduleOps.dspark : moduleOps.outputMain;
  const meta = isDraft ? info.dspark : info.output;
  const tone = isDraft ? 'gold' : 'mint';
  const crumbs = [
    { label: '全模型', action: 'home' },
    { label: 'LM Head', action: 'none' },
    { label: isDraft ? 'DSpark 推测解码' : '主词表输出路径', action: 'none' }
  ];

  const header =
    '<section class="inspector-hero ' + tone + '">' +
      '<span class="kicker">' + meta.tag + '</span>' +
      '<h2>' + (isDraft ? 'DSpark 推测解码' : 'LM Head · 语言模型输出头') + '</h2>' +
      '<p>' + htmlEscape(meta.desc) + '</p>' +
      renderFactPills(meta.rows) +
    '</section>' +
    '<div class="subblock-strip" role="tablist">' +
      '<button type="button" role="tab" class="sub-tab mint' + (!isDraft ? ' is-active' : '') + '" data-sub="main" aria-selected="' + (!isDraft) + '">' +
        '<span class="sub-idx">1</span><span><b>标准输出路径</b><small>末位置读出 → 词表投影 → 采样</small></span>' +
      '</button>' +
      '<button type="button" role="tab" class="sub-tab gold' + (isDraft ? ' is-active' : '') + '" data-sub="dspark" aria-selected="' + isDraft + '">' +
        '<span class="sub-idx">⚡</span><span><b>可选：DSpark 推测解码</b><small>3 层草稿网络 · 一次 5 位置</small></span>' +
      '</button>' +
    '</div>';

  const activeItem = items.find(([k]) => k === state.op) || items[0];
  const body = state.showAllOps
    ? '<div class="dag-stack">' + items.map(([k, title]) => renderFlow('output-' + k, k, isDraft ? 'dspark' : 'output', title, { highlightAtom: state.highlightAtom })).join('') + '</div>'
    : renderOpTabs(items, activeItem[0], tone, false) +
      renderFlow('output-' + activeItem[0], activeItem[0], isDraft ? 'dspark' : 'output', activeItem[1], { highlightAtom: state.highlightAtom });

  return renderBreadcrumb(crumbs) + header + '<div class="inspector-body">' + body + '</div>';
}

function renderSimpleInspector(id) {
  const infoKey = id === 'kv' ? 'cache' : id === 'hidden' ? 'encoder' : id;
  const meta = info[infoKey];
  const items = moduleOps[id] || [];
  const tone = themes[id] || 'blue';
  const crumbs = [
    { label: '全模型', action: 'home' },
    { label: titles[id], action: 'none' }
  ];

  const descText = id === 'hidden'
    ? '编码器 L19 结束后的四路残差边界表示。一方面直接传入 L20 延续残差流，另一方面经加权读出与 RMSNorm 生成 L20 的全局主 KV。'
    : meta.desc;

  const extraNote = id === 'kv' ? '<p class="inline-callout">注：890 B/token 是全模型编码器（2:1）与解码器（1:1）全局 KV 的总计，1M 上下文约 890 MiB。</p>' : '';

  const header =
    '<section class="inspector-hero ' + tone + '">' +
      '<span class="kicker">' + meta.tag + '</span>' +
      '<h2>' + titles[id] + '</h2>' +
      '<p>' + htmlEscape(descText) + '</p>' +
      extraNote +
      renderFactPills(meta.rows) +
    '</section>';

  const activeItem = items.find(([k]) => k === state.op) || items[0];
  const body = state.showAllOps
    ? '<div class="dag-stack">' + items.map(([k, title]) => renderFlow(id + '-' + k, k, id, title, { highlightAtom: state.highlightAtom })).join('') + '</div>'
    : (items.length > 1 ? renderOpTabs(items, activeItem[0], tone, false) : '') +
      renderFlow(id + '-' + activeItem[0], activeItem[0], id, activeItem[1], { highlightAtom: state.highlightAtom });

  return renderBreadcrumb(crumbs) + header + '<div class="inspector-body">' + body + '</div>';
}

function renderInspector() {
  const box = $('#inspector-content');
  if (!state.selected) {
    box.innerHTML = renderOverviewWelcome();
    return;
  }
  if (state.selected === 'encoder' || state.selected === 'decoder') {
    box.innerHTML = renderLayerInspector(state.selected);
  } else if (state.selected === 'output') {
    box.innerHTML = renderOutputInspector();
  } else {
    box.innerHTML = renderSimpleInspector(state.selected);
  }
}

// ── URL Hash State Persistence ────────────────────────────────────────────

function serializeState() {
  const p = new URLSearchParams();
  if (state.mode !== 'overview') p.set('mode', state.mode);
  if (state.mode === 'prefill' && state.length !== 4096) p.set('len', String(state.length));
  if (state.selected) p.set('node', state.selected);
  if (state.selected === 'encoder' && state.encoder !== 2) p.set('enc', String(state.encoder));
  if (state.selected === 'decoder' && state.decoder !== 20) p.set('dec', String(state.decoder));
  if (state.sub) p.set('sub', state.sub);
  if (state.op) p.set('op', state.op);
  if (state.globalOp) p.set('gop', state.globalOp);
  if (state.traceOpen) p.set('trace', String(state.traceIndex));
  const str = p.toString();
  return str ? '#' + str : '';
}

function syncHash() {
  const next = serializeState();
  if (window.location.hash !== next) {
    try {
      history.replaceState(null, '', next || window.location.pathname + window.location.search);
    } catch (e) {}
  }
}

function loadFromHash() {
  const raw = window.location.hash.replace(/^#/, '');
  if (!raw) return;
  const p = new URLSearchParams(raw);
  const mode = p.get('mode');
  if (['overview', 'prefill', 'decode'].includes(mode)) state.mode = mode;
  const len = Number(p.get('len'));
  if (LENGTH_PRESETS.some(x => x.val === len)) state.length = len;
  const enc = Number(p.get('enc'));
  if (Number.isInteger(enc) && enc >= 0 && enc <= 19) state.encoder = enc;
  const dec = Number(p.get('dec'));
  if (Number.isInteger(dec) && dec >= 20 && dec <= 39) state.decoder = dec;
  const node = p.get('node');
  if (['text', 'vision', 'embed', 'encoder', 'hidden', 'kv', 'decoder', 'output'].includes(node)) state.selected = node;
  if (p.get('sub')) state.sub = p.get('sub');
  if (p.get('op')) state.op = p.get('op');
  if (p.get('gop')) state.globalOp = p.get('gop');
  if (p.has('trace')) {
    const t = Number(p.get('trace'));
    if (Number.isInteger(t) && t >= 0 && t < 10) {
      state.traceOpen = true;
      state.traceIndex = t;
    }
  }
}

// ── Main Render Orchestrator ──────────────────────────────────────────────

function render(options = {}) {
  ensureValidSubState();

  document.querySelectorAll('[data-mode]').forEach(el => {
    el.setAttribute('aria-pressed', String(el.dataset.mode === state.mode));
  });

  const ws = $('#workspace');
  ws.classList.toggle('is-wide', state.focusWide && Boolean(state.selected));

  $('#map-title').textContent = {
    overview: '模型计算图',
    prefill: 'Prefill · 预填充路径',
    decode: 'Decode · 逐步生成路径'
  }[state.mode];

  $('#map-guide').textContent = {
    overview: '点击任意节点，右侧立即展开微架构与原子算子图。',
    prefill: '编码器处理完整序列，解码器仅重放末尾滑窗。',
    decode: '新 token 依次经过全部 40 层并追加缓存。'
  }[state.mode];

  $('#clear-selection').hidden = !state.selected;
  $('#toggle-trace').setAttribute('aria-expanded', String(state.traceOpen));
  $('#toggle-trace').classList.toggle('is-active', state.traceOpen);

  renderTelemetry();
  renderMacroDiagram();
  renderInspector();
  if (window.renderTraceUI) window.renderTraceUI();
  syncHash();

  requestAnimationFrame(() => {
    drawMacroEdges();
    drawUnitWires();
    if (options.scrollToAtom) {
      const target = document.getElementById(options.scrollToAtom);
      if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'center' });
        pulseHighlight(target);
      }
    } else if (options.scrollInspector && window.innerWidth < 1080) {
      $('#inspector-pane').scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  });
}

// ── Theme Toggle (Synced with main site `site-theme`) ─────────────────────

function toggleTheme() {
  const isDark = document.documentElement.dataset.theme === 'dark';
  const next = isDark ? 'light' : 'dark';
  if (next === 'dark') document.documentElement.dataset.theme = 'dark';
  else delete document.documentElement.dataset.theme;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', next === 'dark' ? '#0e131d' : '#f8fafd');
  try { localStorage.setItem('site-theme', next); } catch (e) {}
}

// ── Global Event Delegation ───────────────────────────────────────────────

document.addEventListener('click', e => {
  const modeBtn = e.target.closest('[data-mode]');
  if (modeBtn) {
    state.mode = modeBtn.dataset.mode;
    state.highlightAtom = null;
    render();
    return;
  }

  const lenBtn = e.target.closest('[data-length]');
  if (lenBtn) {
    state.length = Number(lenBtn.dataset.length);
    render();
    return;
  }

  const selBtn = e.target.closest('[data-select]');
  if (selBtn) {
    const id = selBtn.dataset.select;
    if (state.selected !== id) {
      state.selected = id;
      state.sub = null;
      state.op = null;
      state.globalOp = null;
      state.highlightAtom = null;
    }
    render({ scrollInspector: true });
    return;
  }

  const pickLayer = e.target.closest('[data-pick-layer]');
  if (pickLayer) {
    const [side, idxStr] = pickLayer.dataset.pickLayer.split(':');
    state.selected = side;
    state[side] = Number(idxStr);
    state.highlightAtom = null;
    render({ scrollInspector: true });
    return;
  }

  const stepBtn = e.target.closest('[data-layer-step]');
  if (stepBtn) {
    const [side, deltaStr] = stepBtn.dataset.layerStep.split(':');
    state[side] += Number(deltaStr);
    state.highlightAtom = null;
    render();
    return;
  }

  const subBtn = e.target.closest('[data-sub]');
  if (subBtn) {
    state.sub = subBtn.dataset.sub;
    state.op = null;
    state.globalOp = null;
    state.highlightAtom = null;
    render();
    return;
  }

  const opBtn = e.target.closest('[data-op]');
  if (opBtn) {
    state.op = opBtn.dataset.op;
    state.globalOp = null;
    state.showAllOps = false;
    state.highlightAtom = null;
    render();
    return;
  }

  const gOpBtn = e.target.closest('[data-global-op]');
  if (gOpBtn) {
    state.globalOp = gOpBtn.dataset.globalOp;
    state.highlightAtom = null;
    render();
    return;
  }

  const jumpBtn = e.target.closest('[data-jump]');
  if (jumpBtn) {
    const parts = jumpBtn.dataset.jump.split(':');
    state.highlightAtom = null;
    if (parts[0] === 'encoder' || parts[0] === 'decoder') {
      state.selected = parts[0];
      state[parts[0]] = Number(parts[1]);
      state.sub = parts[2] || 'att';
      state.op = parts[3] || null;
      state.globalOp = parts[4] || null;
    } else if (parts[0] === 'output') {
      state.selected = 'output';
      state.sub = parts[1] || 'main';
      state.op = parts[2] || null;
    } else {
      state.selected = parts[0];
      state.op = parts[1] || null;
    }
    render({ scrollInspector: true });
    return;
  }

  const crumb = e.target.closest('[data-crumb]');
  if (crumb && crumb.dataset.crumb === 'home') {
    state.selected = null;
    state.focusWide = false;
    state.highlightAtom = null;
    render();
    return;
  }

  const actionBtn = e.target.closest('[data-action="start-trace"]');
  if (actionBtn) {
    if (window.openTokenTrace) window.openTokenTrace(0);
    return;
  }

  const btn = e.target.closest('button');
  if (!btn) return;
  if (btn.id === 'clear-selection') {
    state.selected = null;
    state.focusWide = false;
    state.highlightAtom = null;
    render();
  } else if (btn.id === 'toggle-all-ops') {
    state.showAllOps = !state.showAllOps;
    render();
  } else if (btn.id === 'toggle-wide') {
    state.focusWide = !state.focusWide;
    render();
  } else if (btn.id === 'theme-btn') {
    toggleTheme();
  } else if (btn.id === 'refs-btn') {
    $('#sources').showModal();
  } else if (btn.classList.contains('dialog-close')) {
    $('#sources').close();
  } else if (btn.id === 'share-link') {
    const url = window.location.href;
    const label = $('#share-label');
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(() => {
        label.textContent = '已复制链接';
        setTimeout(() => { label.textContent = '分享视图'; }, 1600);
      }).catch(() => {});
    }
  }
});

document.addEventListener('change', e => {
  const el = e.target;
  if (el.dataset.layerSelect) {
    const side = el.dataset.layerSelect;
    state[side] = Number(el.value);
    state.highlightAtom = null;
    render();
  }
});

document.addEventListener('keydown', e => {
  if ($('#sources').open) return;
  if (e.target.matches('select, input, textarea')) return;

  if (e.key === 'Escape') {
    if (state.focusWide) {
      state.focusWide = false;
      render();
    } else if (state.traceOpen) {
      state.traceOpen = false;
      render();
    } else if (state.selected) {
      state.selected = null;
      render();
    }
    return;
  }

  if (state.traceOpen && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
    e.preventDefault();
    const delta = e.key === 'ArrowRight' ? 1 : -1;
    if (window.stepTokenTrace) window.stepTokenTrace(delta);
  }
});

window.addEventListener('hashchange', () => {
  loadFromHash();
  render();
});

new ResizeObserver(() => {
  drawMacroEdges();
  scheduleUnitWires();
}).observe($('#workspace'));

loadFromHash();
render();
