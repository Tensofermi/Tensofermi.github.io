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
  text: '文本嵌入', vision: '视觉编码器', embed: '多模态嵌入', encoder: '因果编码器',
  decoder: '因果解码器', cache: '全局 KV 投影', output: 'LM Head', attention: 'CSA2 注意力',
  local: '滑窗注意力', moe: 'DeepSeekMoE', engram: 'Engram', mhc: 'Single-Pass mHC',
  indexer: '分层索引', replay: 'SWA 有界重放', dspark: 'DSpark'
};

const secondary = {
  text: 'Token Embedding', vision: 'DeepSeek-ViT · 32 层', embed: 'd = 5,120',
  encoder: 'L00–L19 · 20 层', decoder: 'L20–L39 · 20 层', cache: 'L19 输出 → L20',
  output: '5,120 → 129,280', attention: '局部窗口 + 全局稀疏读取', local: 'window = 128',
  moe: '共享 × 1 · 路由 6 / 384', engram: '2 / 3 / 4-gram', mhc: '4 路残差流',
  indexer: '最多 16,384 个候选位置', replay: '末尾 min(N, 128)', dspark: '可选推测解码'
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
  text: [['ids', '分词与索引'], ['lookup', '词表查找']],
  vision: [['patch', '图像分块与投影'], ['vit', '单个视觉 Transformer 块', '32 层 · 16 头 × 64 维'], ['unshuffle', '空间降采样'], ['align', '两层 MLP']],
  embed: [['merge', '写入视觉向量'], ['streams', '初始化 4 路残差']],
  cache: [['boundary', '读取编码器边界状态'], ['full1', 'L20 主 KV 投影'], ['write', '索引键与主 KV 缓存']],
  engram: [['ngram', '取 n-gram 并哈希'], ['table', '记忆表查找'], ['inject', '投影与门控注入']],
  mhc: [['mix', '按流预测系数'], ['subnorm', '混合与归一化'], ['post', '混合残差并写回']],
  replay: [['tail', '截取尾部隐藏状态'], ['replayKV', '重建局部 KV'], ['startDecode', '生成下一 token']],
  dspark: [
    ['draftIn', '融合主干特征'],
    ['draftAttention', '草稿块注意力', '3 层 · 主干窗口与块内 5 个位置'],
    ['draftExpert', '草稿块专家', '每层共享 1 个、路由 3 / 128'],
    ['draftNet', '五位置词表投影与 Markov 头'],
    ['conf', '置信度与调度'],
    ['verify', '验证草稿前缀']
  ]
};

function basic(id, type) {
  const note = type === 'cache' ? '890 B/token 是全模型的全局 KV 合计。' : type === 'replay' ? info.replay.note : '';
  return node(id, type, () => opChain(id, moduleOps[type], type) + (note ? '<p class="caption">' + note + '</p>' : '') + facts(type));
}

function groupExpandBar(childIds) {
  const allOpen = childIds.every(cid => state.open.has(cid));
  return '<div class="group-toggle-bar"><button type="button" class="mini-expand" data-expand-group="' + childIds.join(',') + '" data-expand-state="' + (allOpen ? 'open' : 'closed') + '">' + (allOpen ? '收起本块公式' : '展开本块全部公式') + '</button></div>';
}

function moe(id) {
  return node(id, 'moe', () => {
    const x = id + '-x', router = id + '-router', shared = id + '-shared', routed = id + '-routed', sum = id + '-sum';
    line(x, shared); line(x, router); line(x, routed); line(router, routed); line(shared, sum); line(routed, sum);
    return groupExpandBar([x, shared, router, routed, sum]) + seq(
      row(opNode(x, 'subnorm', 'moe', '子块输入', '4 路残差读出 + RMSNorm')),
      row(opNode(shared, 'shared', 'moe', '共享专家', 'gate / up / down · 全 token'), opNode(router, 'router', 'moe', '路由器', '5120 × 384 · Top-6')),
      row(opNode(routed, 'routed', 'moe', '被选中的路由专家', '独立 SwiGLU × 路由权重')),
      row(opNode(sum, 'scatter', 'moe', '按 token 汇合', '共享 + 6 路路由贡献相加'))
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
      opNode(q, 'q', theme, '本层查询 Q', '5120 → 1280 → 64 × 512'),
      opNode(w, 'window', 'local', '局部 KV', '5120 → 512 · 最近 128 位置')
    ];
    const allIds = [input, q, w, join, project];
    if (sparse) {
      allIds.push(g);
      line(input, g, true); line(g, join, true);
      const ops = kind === 'Full'
        ? [[i === 20 ? 'full1' : 'full2', '生成主 KV'], ['write', '派生索引键并存储 KV']]
        : [['reuseKV', '读取 ' + source + ' 的 KV']];
      ops.push(kind === 'Reuse' ? ['reuseIdx', '读取 ' + indices + ' 的 Top-K'] : ['idx', '索引查询与选址']);
      if (i === 20) ops.push(['candidates', '为后续层构造候选池']);
      branches.push(node(g, 'cache', () => opChain(g, ops, 'cache'), 'KV ' + source + ' · 索引 ' + indices, '全局稀疏读取'));
    }
    return groupExpandBar(allIds) + seq(
      row(opNode(input, 'subnorm', theme, '注意力输入', '4 路残差读出 + RMSNorm')),
      row(...branches),
      row(opNode(join, 'weight', theme, sparse ? '联合注意力' : '窗口注意力', 'Q × KVᵀ · 归一化 · P × KV')),
      row(opNode(project, 'out', theme, '分组输出投影', '8 × (4096 → 1024) → 5120'))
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
    '<div class="layer-strip" role="group" aria-label="20 层稀疏模式速览">' + pills + '</div>' +
    '<div class="strip-legend"><span><i class="sw swa"></i>SWA</span><span><i class="sw full"></i>Full</span><span><i class="sw reindex"></i>Reindex</span><span><i class="sw reuse"></i>Reuse</span><span><i class="sw eng"></i>Engram</span></div>' +
  '</div>';
}

function layerBlock(side) {
  const i = state[side], start = side === 'encoder' ? 0 : 20, desc = layerInfo(i);
  const options = Array.from({ length: 20 }, (_, j) => {
    const n = start + j;
    return '<option value="' + n + '" ' + (i === n ? 'selected' : '') + '>' + layerInfo(n).name + (config.engram.includes(n) ? ' + Engram' : '') + '</option>';
  }).join('');
  const controls = '<div class="controls"><label for="pick-' + side + '">查看层</label>' +
    '<button type="button" data-step="-1" data-side="' + side + '" aria-label="上一层" ' + (i === start ? 'disabled' : '') + '>‹</button>' +
    '<select id="pick-' + side + '" data-layer="' + side + '">' + options + '</select>' +
    '<button type="button" data-step="1" data-side="' + side + '" aria-label="下一层" ' + (i === start + 19 ? 'disabled' : '') + '>›</button>' +
    '<span class="layer-facts-inline">KV ' + desc.rows[0][1] + ' · 索引 ' + desc.rows[1][1] + '</span></div>';
  const p = side + '-' + i, a = p + '-att', m = p + '-moe';
  const components = [];
  if (config.engram.includes(i)) { components.push(row(basic(p + '-engram', 'engram'))); line(p + '-engram', a); }
  components.push(row(attention(a, i)), row(moe(m))); line(a, m);
  return controls + layerStrip(side, start, i) + '<p>' + desc.desc + '</p>' +
    '<div class="frame"><p>' + layerLabel(i) + ' · 子块计算顺序</p>' + seq(...components) + '</div>' +
    row(basic(p + '-mhc', 'mhc')) +
    (side === 'decoder' && state.mode === 'prefill' ? row(basic('replay', 'replay')) : '');
}

function output() {
  return node('output', 'output', () => {
    const s = opChain('head', [
      ['readout', '残差读出与归一化'],
      ['logits', '词表投影', '[B,5120] × [5120,129280]'],
      ['sample', '选择下一 token']
    ], 'output');
    return s + '<div class="frame"><p>可选生成路径</p>' + row(basic('draft', 'dspark')) + '</div>';
  });
}

function stage() {
  routes = [];
  const decode = state.mode === 'decode', prefill = state.mode === 'prefill';
  const first = decode ? row(basic('text', 'text')) : row(basic('text', 'text'), basic('vision', 'vision'));
  line('text', 'embed'); if (!decode) line('vision', 'embed');
  line('embed', 'encoder'); line('encoder', 'hidden'); line('encoder', 'kv', true);
  line('hidden', 'decoder'); line('kv', 'decoder', true); line('decoder', 'output'); line('output', 'next');
  const enc = prefill ? state.length.toLocaleString() + ' 个位置 · 20 层' : decode ? '当前 token · L00–L19' : secondary.encoder;
  const dec = prefill ? '末尾 ' + Math.min(state.length, config.window) + ' 个位置 · 20 层' : decode ? '当前 token · L20–L39' : secondary.decoder;
  return first +
    row(basic('embed', 'embed')) +
    row(node('encoder', 'encoder', () => layerBlock('encoder'), enc)) +
    row(node('hidden', 'encoder', () => renderFlow('hidden-read-dag', 'boundary', 'encoder', '四路残差读出', { hideTitle: true }), 'L19 → L20 · 4 路残差读出', '末层隐状态'), basic('kv', 'cache')) +
    row(node('decoder', 'decoder', () => layerBlock('decoder'), dec)) +
    row(output()) +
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

  // Filter visible routes and group by source / target to spread fan-out & fan-in ports cleanly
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
  const spread = (idx, n, w, step) => {
    if (n <= 1) return 0;
    const span = Math.min(w * 0.42, step * (n - 1));
    return -span / 2 + (span * idx) / (n - 1);
  };

  const openBoxes = Array.from(document.querySelectorAll('#diagram .box.open'), el => ({
    port: el.dataset.port,
    rect: el.getBoundingClientRect()
  }));

  const markup = active.map(r => {
    const from = ports.get(r.a), to = ports.get(r.b);
    const x1 = from.left + from.width / 2 - base.left + spread(r.outIdx, r.outN, from.width, 28);
    const y1 = from.bottom - base.top;
    const x2 = to.left + to.width / 2 - base.left + spread(r.inIdx, r.inN, to.width, 28);
    const y2 = to.top - base.top - 1.5;

    // Avoid cutting through an expanded sibling box lying strictly between source and target rows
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
      d = roundedPolyline([
        [x1, y1], [x1, Math.min(y1 + 10, ot - 8)], [sideX, Math.min(y1 + 10, ot - 8)],
        [sideX, Math.max(y2 - 12, ob + 8)], [x2, Math.max(y2 - 12, ob + 8)], [x2, y2]
      ], 10);
    } else {
      const dy = Math.max(18, Math.abs(y2 - y1));
      const c1y = y1 + dy * 0.48;
      const c2y = y2 - dy * 0.48;
      d = 'M ' + x1.toFixed(1) + ' ' + y1.toFixed(1) + ' C ' + x1.toFixed(1) + ' ' + c1y.toFixed(1) + ', ' +
          x2.toFixed(1) + ' ' + c2y.toFixed(1) + ', ' + x2.toFixed(1) + ' ' + y2.toFixed(1);
    }
    return '<path class="' + (r.alt ? 'alt' : '') + '" marker-end="url(#tip-' + (r.alt ? 'alt' : 'regular') + ')" d="' + d + '"/>';
  }).join('');
  edges.innerHTML = defs + markup;
  drawUnitWires();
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
      '<div class="mm-item"><span>全局 KV 合计</span><strong>' + formatBytes(kvBytes) + '</strong><small>890 B × ' + N.toLocaleString() + '</small></div>' +
      '<div class="mm-item"><span>解码器尾窗重放</span><strong>' + tail + ' / ' + N.toLocaleString() + '</strong><small>仅覆盖 ' + ratioText + ' · 约 ' + avgActive + 'B/tok 激活</small>' +
        '<div class="mm-bar"><i style="width:' + Math.max(2, Math.min(100, ratio)) + '%"></i></div></div>' +
      '<div class="mm-item"><span>编码器 2:1 压缩 KV</span><strong>' + encEntries.toLocaleString() + ' 条</strong><small>L02 / L08 / L14 写入 · FP4 存储</small></div>';
    return;
  }
  box.hidden = false;
  box.innerHTML =
    '<div class="mm-item"><span>单步计算深度</span><strong>40 层全主干</strong><small>L00–L39 · 每 token 约 16B 激活量</small></div>' +
    '<div class="mm-item"><span>局部滑窗缓存</span><strong>≤ 128 tokens</strong><small>每层环形覆盖 · FP8</small></div>' +
    '<div class="mm-item"><span>全局稀疏读取</span><strong>Top-512</strong><small>解码器在 ≤16,384 块级候选池内重选</small></div>';
}

function updateDock() {
  const dock = $('#floating-dock');
  const show = state.open.size > 0 && window.scrollY > 300;
  dock.hidden = !show;
  if (show) {
    $('#dock-status').textContent = '已展开 ' + state.open.size + ' 个模块';
  }
}

function syncHash() {
  const p = new URLSearchParams();
  if (state.mode !== 'overview') p.set('mode', state.mode);
  if (state.mode === 'prefill' && state.length !== 4096) p.set('len', String(state.length));
  if (state.encoder !== 2) p.set('enc', String(state.encoder));
  if (state.decoder !== 20) p.set('dec', String(state.decoder));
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
  if (p.has('enc')) {
    const enc = Number(p.get('enc'));
    if (Number.isInteger(enc) && enc >= 0 && enc <= 19) state.encoder = enc;
  }
  if (p.has('dec')) {
    const dec = Number(p.get('dec'));
    if (Number.isInteger(dec) && dec >= 20 && dec <= 39) state.decoder = dec;
  }
  const open = p.get('open');
  if (open) {
    state.open.clear();
    open.split(',').filter(Boolean).forEach(id => state.open.add(id));
  }
}

function render() {
  document.querySelectorAll('[data-mode]').forEach(el => el.setAttribute('aria-pressed', String(el.dataset.mode === state.mode)));
  $('#reset').disabled = !state.open.size;
  $('#title').textContent = { overview: '模型计算图', prefill: 'Prefill · 预填充', decode: 'Decode · 逐步生成' }[state.mode];
  $('#guide').textContent = {
    overview: '点击任意节点即可在原位展开完整算子图。每个卡片对应一步原子运算，箭头指向使用该结果的下一步。',
    prefill: '编码器处理完整输入序列，解码器仅重放末尾滑窗（≤ 128 位置）。',
    decode: '新 token 依次经过全部 40 层并追加缓存，最后从词表中选择下一个 token。'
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
  if (b.dataset.mode) { state.mode = b.dataset.mode; render(); window.scrollTo(0, 0); return; }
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
  if (b.classList.contains('close')) { $('#sources').close(); return; }
  if (b.id === 'share') {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(window.location.href).then(() => {
        $('#share-label').textContent = '已复制';
        setTimeout(() => { $('#share-label').textContent = '分享'; }, 1400);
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
new ResizeObserver(draw).observe($('#diagram'));

loadHash();
render();
