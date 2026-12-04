// NVIDIA Nemotron 3 Super 120B-A12B operator graph definitions & interactive widgets.
// Grounded directly in nvidia/NVIDIA-Nemotron-3-Super-120B-A12B-BF16 @ 2dc98e2afe4face0e4ce40972a915c45368bd34a.
const mm = (name, a, m, k, b, n, out, note = '') => ({
  name, factors: [a, m, k, b, n, out], note
});
const section = (title, source, ops) => ({
  title, source, ops: ops.flat().flatMap(o => [o, ...(afterProduct[o.name] || [])])
});

const book = {
  // Input
  ids: section('分词与整型 ID', 'modeling_nemotron_h.py#L1434', [
    op('编码输入序列', '文本 → int[B, S]', '词表大小 131,072，bos=1、eos=2、pad=0。')
  ]),
  lookup: section('词表查表', 'modeling_nemotron_h.py#L1381', [
    op('按行读取词嵌入', '[B, S] → [B, S, 4096]', '独立词嵌入表（tie_word_embeddings=false），每行 4,096 维。')
  ]),

  // Shared Single-Operator Block Wrapper
  preNorm: section('前置 RMSNorm', 'modeling_nemotron_h.py#L760', [
    rms('子层前置 RMSNorm', 'H', 4096)
  ]),
  resAdd: section('单路残差相加', 'modeling_nemotron_h.py#L839', [
    op('单路残差相加', '[T, 4096] + [T, 4096] → [T, 4096]', 'Nemotron-H 每层仅含 1 个算子（M / * / E），输出直接加回单路残差流 H。')
  ]),

  // Mamba-2 SSM (M, 40 layers)
  mambaProj: section('输入投影与因果卷积', 'modeling_nemotron_h.py#L478', [
    mm('联合输入投影 in_proj', 'X', 'T', 4096, 'Win', 18560, 'Zin', '一次性投影出门控 z(8,192)、卷积通道 xBC(10,240) 与 128 头时间步 dt(128)。'),
    op('拆分 z、xBC 与步长 dt', '[T, 18560] → 8192 + 10240 + 128'),
    op('因果深度卷积与 SiLU', '[T, 10240] → x:[128,64], B/C:[8,128]')
  ]),
  mambaDisc: section('时间步离散化与衰减门', 'modeling_nemotron_h.py#L594', [
    op('时间步离散化与衰减门', 'dA:[T, 128], dB:[T, 128, 128]')
  ]),
  mambaScan: section('选择性状态递推与读出', 'modeling_nemotron_h.py#L615', [
    op('选择性状态递推与读出', 'S_t: 恒定 [128, 64, 128] (4.00 MiB FP32)', '每层恒定 128×64×128 FP32 状态；40 个 M 层共 160 MiB SSM + 3.12 MiB Conv。')
  ]),
  mambaOut: section('分组门控归一化与回投', 'modeling_nemotron_h.py#L301', [
    op('分组门控 RMSNorm', '[T, 8192] → [T, 8192]'),
    mm('Mamba 输出回投 out_proj', 'Ygn', 'T', 8192, 'Wout', 4096, 'Y', '将 8,192 维（expand=2）映回隐藏宽度 4,096。')
  ]),

  // Sparse NoPE 16:1 GQA Attention (*, 8 layers)
  attnQkv: section('16:1 GQA 投影（NoPE）', 'modeling_nemotron_h.py#L1154', [
    mm('查询投影 q_proj', 'X', 'T', 4096, 'Wq', 4096, 'Q', '32 个查询头 × 128 维 = 4,096，无偏置。'),
    mm('键投影 k_proj', 'X', 'T', 4096, 'Wk', 256, 'K', '仅 2 个 KV 头 × 128 维 = 256，大幅压缩 KV 缓存。'),
    mm('值投影 v_proj', 'X', 'T', 4096, 'Wv', 256, 'V', '与 K 对称，单层 BF16 KV 合计仅 1.0 KiB/token。'),
    op('拆出 32 Q 头与 2 KV 头（NoPE）', 'Q:[32,S,128], K/V:[2,S,128]', 'NemotronHAttention.forward 中无 RoPE，位置信息由前后 Mamba-2 隐式提供。')
  ]),
  attnScore: section('组广播与因果缩放注意力', 'modeling_nemotron_h.py#L1091', [
    op('16:1 KV 组广播', '[2, S, 128] → [32, S, 128]', 'repeat_kv 将每组 K、V 共享给 16 个查询头（16:1 GQA）。'),
    mm('查询与键点积打分', 'Q', 'S', 128, 'Krepᵀ', 'S', 'S', '32 个头分别计算全局因果相似度矩阵。'),
    op('因果缩放 Softmax', '[32, S, S] → [32, S, S]'),
    mm('按权重读取 Value', 'P', 'S', 'S', 'Vrep', 128, 'O', '加权聚合 256K–1M 历史上下文中的精确键值。')
  ]),
  attnOut: section('多头拼接与输出投影', 'modeling_nemotron_h.py#L1186', [
    mm('注意力输出回投 o_proj', 'concat(O)', 'T', 4096, 'Wo', 4096, 'Y', '拼接 32 × 128 = 4,096 维并线性回投至残差流。')
  ]),

  // LatentMoE (E, 40 layers)
  moeRoute: section('512 专家 Sigmoid 路由器', 'modeling_nemotron_h.py#L1044', [
    mm('FP32 路由线性打分', 'X', 'T', 4096, 'Wrouter', 512, 'Lroute', '在降维前的全 4,096 维输入上以 FP32 精确打分，避免潜空间损失路由信息。'),
    op('Sigmoid 打分与偏置 Top-22', '[T, 512] → Top-22 索引与 ×5.0 权重')
  ]),
  moeDown: section('潜空间 4× 降维投影', 'modeling_nemotron_h.py#L958', [
    mm('隐藏维压至潜空间 fc1_latent_proj', 'X', 'T', 4096, 'Wfc1', 1024, 'Xlat', '宽度压缩 4×（4,096 → 1,024），使 512 个专家参数量与访存带宽同步缩减 4×。')
  ]),
  moeExperts: section('22 个入选潜空间专家 (ReLU²)', 'modeling_nemotron_h.py#L925', [
    op('按专家收集潜空间行', '[T, 1024] → 各专家 [N, 1024]'),
    mm('潜空间专家升维 up_proj', 'Xe', 'N', 1024, 'WupE', 2688, 'Ue', '非门控 2 矩阵 MLP：每专家仅 up_proj + down_proj（5.51M 参数）。'),
    op('潜空间 ReLU² 激活', '[N, 2688] → [N, 2688]', 'Squared ReLU = max(0, x)²，自带高稀疏性且省去门控矩阵。', [tex`u=(-1.5,0.5,2.0)\Rightarrow \operatorname{ReLU}^2(u)=(0,0.25,4.0)`]),
    mm('潜空间专家降维 down_proj', 'Ae', 'N', 2688, 'WdnE', 1024, 'Ye', '在 1,024 维潜空间内完成专家输出回投。'),
    op('潜空间加权汇合', '22 路专家输出按权重相加 → [T, 1024]')
  ]),
  moeShared: section('1 个全维共享专家 (ReLU²)', 'modeling_nemotron_h.py#L881', [
    mm('共享专家升维 up_proj', 'X', 'T', 4096, 'WupS', 5376, 'Us', '直接作用于未降维的 4,096 维输入 residuals，保证全维通道容量。'),
    op('共享专家 ReLU² 激活', '[T, 5376] → [T, 5376]', '同样使用非门控 Squared ReLU（mlp_hidden_act="relu2"）。'),
    mm('共享专家降维 down_proj', 'As', 'T', 5376, 'WdnS', 4096, 'Yshared', '映射回 4,096 维并与路由分支汇合。')
  ]),
  moeUp: section('潜空间升维与分支汇合', 'modeling_nemotron_h.py#L960', [
    mm('潜空间升回隐藏维 fc2_latent_proj', 'Ylat', 'T', 1024, 'Wfc2', 4096, 'Yrouted', '将 1,024 维路由汇合结果线性升回 4,096 维。'),
    op('汇合路由与共享分支', '[T, 4096] + [T, 4096] → [T, 4096]')
  ]),

  // Output Head
  finalNorm: section('末层归一化与取末位置', 'modeling_nemotron_h.py#L1497', [
    rms('最终 RMSNorm (norm_f)', 'H', 4096),
    op('取序列末位置', '[B, S, 4096] → [B, 4096]', '训练时按全部位置算交叉熵；推理生成时只需末位置向量（num_logits_to_keep=1）。')
  ]),
  logits: section('词表投影 lm_head', 'modeling_nemotron_h.py#L1731', [
    mm('投影到 131,072 词表', 'Xlast', 'B', 4096, 'Wlmᵀ', 131072, 'logits', '非绑定输出头，FP32 输出词表 logits。')
  ]),
  sample: section('选择下一词元', 'modeling_nemotron_h.py#L1731', [
    op('采样或贪心选下一 ID', '[B, 131072] → int[B]', '官方默认推荐采样参数 temperature=1.0, top_p=0.95。')
  ]),

  // MTP auxiliary speculative head
  mtpHead: section('MTP 多词元推测头 (*E)', 'config.json#L37', [
    op('MTP 推测草稿块 (*E)', '1 层 × (*E) → 推测词表 logits')
  ])
};

const NEMOTRON_HF_SHA = '2dc98e2afe4face0e4ce40972a915c45368bd34a';
const sourceRoot = 'https://huggingface.co/nvidia/NVIDIA-Nemotron-3-Super-120B-A12B-BF16/blob/' + NEMOTRON_HF_SHA + '/';
const examples = new Map();
function sourceHref(ref) {
  return sourceRoot + ref;
}
const shape = (m, n) => String(m) + ' × ' + String(n);

function matrixExample(id, f) {
  const [, m, k, , n] = f;
  const ar = m === 1 ? 1 : 2, ak = k === 1 ? 1 : 3, bc = n === 1 ? 1 : 2;
  const left = [[1, 2, -1], [2, 0, 3]].slice(0, ar).map(r => r.slice(0, ak));
  const right = [[2, -1], [1, 3], [-2, 2]].slice(0, ak).map(r => r.slice(0, bc));
  const value = examples.get(id) || { row: 0, col: 0, open: false };
  const terms = (i, j) => left[i].map((x, t) => x * right[t][j]);
  const product = left.map((_, i) => right[0].map((_, j) => terms(i, j).reduce((a, b) => a + b, 0)));
  const matrix = (name, data, tone, mark, clickable) =>
    '<div class="samplematrix"><small>' + name + '</small><div class="samplegrid ' + tone + '" style="--cols:' + data[0].length + '">' +
    data.map((r, i) => r.map((x, j) => {
      const cls = mark(i, j) ? ' class="hit"' : '';
      return clickable
        ? '<button type="button" data-cell="' + id + '" data-r="' + i + '" data-c="' + j + '" aria-label="输出第 ' + (i + 1) + ' 行第 ' + (j + 1) + ' 列" aria-pressed="' + mark(i, j) + '"' + cls + '>' + x + '</button>'
        : '<span' + cls + '>' + x + '</span>';
    }).join('')).join('') + '</div></div>';
  const selected = left[value.row].map((x, i) => [x, right[i][value.col]]);
  return '<details class="demo" data-demo="' + id + '"' + (value.open ? ' open' : '') + '><summary>手算一个输出元素</summary><div class="example"><p>缩维示例 · 点选输出元素，查看对应行和列内积。</p><div class="sampleflow">' +
    matrix('左矩阵', left, 'lhs', i => i === value.row, false) + '<span>×</span>' +
    matrix('右矩阵', right, 'rhs', (_, j) => j === value.col, false) + '<span>=</span>' +
    matrix('输出', product, 'res', (i, j) => i === value.row && j === value.col, true) +
    '</div><output>' + typeset(toyTex(value.row, value.col, selected)) + '</output></div></details>';
}

// ── Interactive Widget 1: Mamba-2 SSM State Recurrence (Python-verified) ──
// Hooked via flow-view.js `node.widget === 'kdaState'` -> `kdaStateDemo(address)`.
const mambaStates = new Map();
const MAMBA_TOY = {
  Sprev: [[0.80, -0.40], [0.50, 0.60]],
  dt: 0.40,
  A: -0.50,
  x: [1.20, -0.80],
  B: [0.60, 0.40],
  C: [0.50, 0.90],
  D: 1.00
};

function mambaCompute() {
  const { Sprev, dt, A, x, B, C, D } = MAMBA_TOY;
  const dA = Math.exp(dt * A);
  const Sdec = Sprev.map(row => row.map(v => dA * v));
  const dBx = [0, 1].map(p => [0, 1].map(n => dt * B[n] * x[p]));
  const Snew = [0, 1].map(p => [0, 1].map(n => Sdec[p][n] + dBx[p][n]));
  const ySsm = [0, 1].map(p => Snew[p][0] * C[0] + Snew[p][1] * C[1]);
  const yTot = [0, 1].map(p => ySsm[p] + D * x[p]);
  return { Sprev, dt, A, dA, x, B, C, D, Sdec, dBx, Snew, ySsm, yTot };
}

function fmtSign(n, digits = 2) {
  return (n < 0 ? '−' + Math.abs(n).toFixed(digits) : n.toFixed(digits));
}

function mambaTraceText(p, n, d) {
  const par = (v, dg = 3) => v < 0 ? '(' + v.toFixed(dg) + ')' : v.toFixed(dg);
  return '<div class="widget-trace">' +
    '<div><span>① 离散衰减 dA·S_{t-1}</span><code>dA = exp(' + d.dt.toFixed(2) + ' × ' + d.A.toFixed(2) + ') = ' + d.dA.toFixed(4) + '　⇒　dA·S_{t-1}[' + (p + 1) + ',' + (n + 1) + '] = ' + d.dA.toFixed(4) + ' × ' + par(d.Sprev[p][n], 2) + ' = <b>' + d.Sdec[p][n].toFixed(4) + '</b></code></div>' +
    '<div><span>② 写入外积 dt·B_t⊗x_t</span><code>dBx[' + (p + 1) + ',' + (n + 1) + '] = ' + d.dt.toFixed(2) + ' × ' + d.B[n].toFixed(2) + ' × ' + par(d.x[p], 2) + ' = ' + d.dBx[p][n].toFixed(4) + '　⇒　S_t[' + (p + 1) + ',' + (n + 1) + '] = <b>' + d.Snew[p][n].toFixed(4) + '</b></code></div>' +
    '<div><span>③ 读出 C_t·S_t + D·x_t</span><code>y_t[' + (p + 1) + '] = (' + d.Snew[p][0].toFixed(4) + '×' + d.C[0].toFixed(2) + ' + ' + par(d.Snew[p][1], 4) + '×' + d.C[1].toFixed(2) + ') + ' + d.D.toFixed(1) + '×' + par(d.x[p], 2) + ' = ' + d.ySsm[p].toFixed(4) + ' + ' + par(d.D * d.x[p], 2) + ' = <b>' + d.yTot[p].toFixed(4) + '</b></code></div>' +
  '</div>';
}

function kdaStateDemo(id) {
  const d = mambaCompute();
  const cur = mambaStates.get(id) || { p: 0, n: 0, open: false };
  const vec = (name, arr, tone, hitIdx) =>
    '<div class="samplematrix"><small>' + name + '</small><div class="samplegrid ' + tone + '" style="--cols:1">' +
    arr.map((v, i) => '<span' + (i === hitIdx ? ' class="hit"' : '') + '>' + fmtSign(v, 2) + '</span>').join('') +
    '</div></div>';
  const mat = (name, data, tone, mark, clickable) =>
    '<div class="samplematrix"><small>' + name + '</small><div class="samplegrid ' + tone + '" style="--cols:2">' +
    data.map((row, i) => row.map((v, j) => {
      const cls = mark(i, j) ? ' class="hit"' : '';
      return clickable
        ? '<button type="button" data-mamba-cell="' + id + '" data-p="' + i + '" data-n="' + j + '" aria-label="新状态第 ' + (i + 1) + ' 通道第 ' + (j + 1) + ' 状态维" aria-pressed="' + mark(i, j) + '"' + cls + '>' + fmtSign(v, 3) + '</button>'
        : '<span' + cls + '>' + fmtSign(v, 3) + '</span>';
    }).join('')).join('') + '</div></div>';

  return '<details class="demo kda-demo" data-mamba-demo="' + id + '"' + (cur.open ? ' open' : '') + '>' +
    '<summary>互动推演 Mamba-2 状态递推（点选 S_t 任意元素）</summary>' +
    '<div class="example">' +
      '<p>缩维单头示例（head_dim=2, state_size=2；dt=0.40, A=−0.50 ⇒ dA=0.8187, B=[0.60, 0.40], C=[0.50, 0.90], D=1.0）：点击右侧 <b>S_t</b> 任意一格 (p, n)，追踪旧状态衰减、dt·B⊗x 外积写入与 C·S_t + D·x 读出。</p>' +
      '<div class="sampleflow">' +
        vec('输入 x_t', d.x, 'lhs', cur.p) +
        mat('旧状态 S_{t-1}', d.Sprev, 'lhs', (i, j) => i === cur.p && j === cur.n, false) +
        '<span>→</span>' +
        mat('外积 dt·B⊗x', d.dBx, 'rhs', (i, j) => i === cur.p && j === cur.n, false) +
        '<span>→</span>' +
        mat('新状态 S_t', d.Snew, 'res', (i, j) => i === cur.p && j === cur.n, true) +
        '<span>→</span>' +
        vec('输出 y_t', d.yTot, 'rhs', cur.p) +
      '</div>' +
      '<output>' + mambaTraceText(cur.p, cur.n, d) + '</output>' +
    '</div></details>';
}

// ── Interactive Widget 2: LatentMoE + ReLU² Routing & 4× Projection (Python-verified) ──
// Hooked via flow-view.js `node.widget === 'resampleDemo'` -> `resampleDemo(address)`.
const moeDemoStates = new Map();
const MOE_TOY = {
  logits: [1.4, 0.9, 0.7, -0.5],
  bias: [0.00, -0.12, 0.14, 0.00],
  scaling: 5.0,
  zLat: [1.0, -0.5],
  Wup: [
    [[1.2, -0.4], [0.6, 1.0]],
    [[0.8, 0.5], [-0.4, 0.9]],
    [[1.0, 0.8], [-0.5, -0.6]],
    [[-0.7, 0.3], [0.4, -0.8]]
  ],
  Wdn: [
    [[0.4, -0.2], [0.1, 0.5]],
    [[0.3, 0.2], [-0.2, 0.4]],
    [[0.5, 0.3], [-0.1, 0.2]],
    [[0.2, -0.3], [0.3, 0.1]]
  ]
};

function moeCompute() {
  const { logits, bias, scaling, zLat, Wup, Wdn } = MOE_TOY;
  const scores = logits.map(l => 1 / (1 + Math.exp(-l)));
  const choice = scores.map((s, i) => s + bias[i]);
  const top2 = [0, 1, 2, 3].sort((a, b) => choice[b] - choice[a]).slice(0, 2);
  const topSet = new Set(top2);
  const denom = top2.reduce((acc, idx) => acc + scores[idx], 0);
  const prob = scores.map((s, i) => (topSet.has(i) ? s / denom : 0));
  const weights = prob.map(p => p * scaling);
  const matvec = (M, v) => [0, 1].map(j => v[0] * M[0][j] + v[1] * M[1][j]);
  const experts = [0, 1, 2, 3].map(e => {
    const u = matvec(Wup[e], zLat);
    const a = u.map(v => Math.pow(Math.max(0, v), 2));
    const out = matvec(Wdn[e], a);
    return { e, selected: topSet.has(e), logit: logits[e], score: scores[e], bias: bias[e], choice: choice[e], prob: prob[e], weight: weights[e], u, a, out };
  });
  const yLat = [0, 1].map(j => experts.reduce((sum, ex) => sum + (ex.selected ? ex.weight * ex.out[j] : 0), 0));
  return { experts, top2, zLat, yLat, scaling };
}

function moeTraceText(idx, d) {
  const ex = d.experts[idx];
  const vec2 = a => '[' + a.map(v => v.toFixed(4)).join(', ') + ']';
  const status = ex.selected
    ? '入选 Top-2（偏置逆转排序后选中）· 归一化权重 w_' + idx + ' = ' + ex.prob.toFixed(4) + ' × 5.0 = <b>' + ex.weight.toFixed(4) + '</b>'
    : '未入选 Top-2（跳过计算，零访存开销）';
  return '<div class="widget-trace">' +
    '<div><span>① 路由与偏置校正</span><code>E' + idx + ': σ(' + ex.logit.toFixed(1) + ') = ' + ex.score.toFixed(4) + '，加偏置 ' + fmtSign(ex.bias, 2) + ' ⇒ 选址分 ' + ex.choice.toFixed(4) + '（' + status + '）</code></div>' +
    '<div><span>② 潜空间 ReLU²</span><code>u = z_lat·W_up = [' + ex.u.map(v => v.toFixed(2)).join(', ') + ']　⇒　max(0, u)² = <b>[' + ex.a.map(v => v.toFixed(4)).join(', ') + ']</b>（负值归零、正值平方）</code></div>' +
    '<div><span>③ 潜空间回投汇总</span><code>Y_E' + idx + ' = ' + vec2(ex.out) + '　｜　Top-2 加权汇合 Y_lat = w₀·Y_E0 + w₂·Y_E2 = <b>' + vec2(d.yLat) + '</b>（再经 fc2 升回 4,096 维）</code></div>' +
  '</div>';
}

function resampleDemo(id) {
  const d = moeCompute();
  const cur = moeDemoStates.get(id) || { idx: 0, open: false };
  return '<details class="demo resample-demo" data-moe-demo="' + id + '"' + (cur.open ? ' open' : '') + '>' +
    '<summary>互动推演 LatentMoE 路由与 ReLU²（点选 E0–E3）</summary>' +
    '<div class="example">' +
      '<p>4 专家选 Top-2 缩维示例（潜空间降维 4,096→1,024 压缩 4× 专家权重与访存带宽；z_lat = [1.0, −0.5]，routed_scaling_factor = 5.0）：点击任意专家 <b>E0–E3</b>，对比 Sigmoid 原始分 vs 平衡偏置选址与 ReLU² 稀疏激活。</p>' +
      '<div class="resamp-grid">' +
        '<div class="resamp-row"><span class="resamp-lbl">专家选择</span><div class="resamp-cells res">' +
          d.experts.map(ex => '<button type="button" data-moe-pick="' + id + '" data-idx="' + ex.e + '" aria-pressed="' + (ex.e === cur.idx) + '" class="' + (ex.e === cur.idx ? 'hit' : '') + '">E' + ex.e + (ex.selected ? ' ★' : '') + '</button>').join('') +
        '</div></div>' +
        '<div class="resamp-row"><span class="resamp-lbl">Sigmoid s</span><div class="resamp-cells lhs">' +
          d.experts.map(ex => '<span class="' + (ex.e === cur.idx ? 'hit' : '') + '">' + ex.score.toFixed(4) + '</span>').join('') +
        '</div></div>' +
        '<div class="resamp-row"><span class="resamp-lbl">选址 s + b</span><div class="resamp-cells rhs">' +
          d.experts.map(ex => '<span class="' + (ex.selected ? 'hit' : '') + '">' + ex.choice.toFixed(4) + '</span>').join('') +
        '</div></div>' +
        '<div class="resamp-row"><span class="resamp-lbl">×5.0 权重 w</span><div class="resamp-cells res">' +
          d.experts.map(ex => '<span class="' + (ex.selected ? 'hit' : '') + '">' + (ex.selected ? ex.weight.toFixed(4) : '0') + '</span>').join('') +
        '</div></div>' +
      '</div>' +
      '<output>' + moeTraceText(cur.idx, d) + '</output>' +
    '</div></details>';
}

document.addEventListener('toggle', e => {
  const el = e.target;
  if (el.matches?.('details[data-mamba-demo]') && el.isConnected) {
    const saved = mambaStates.get(el.dataset.mambaDemo) || { p: 0, n: 0 };
    saved.open = el.open;
    mambaStates.set(el.dataset.mambaDemo, saved);
  }
  if (el.matches?.('details[data-moe-demo]') && el.isConnected) {
    const saved = moeDemoStates.get(el.dataset.moeDemo) || { idx: 0 };
    saved.open = el.open;
    moeDemoStates.set(el.dataset.moeDemo, saved);
  }
}, true);

document.addEventListener('click', e => {
  const mb = e.target.closest('button[data-mamba-cell]');
  if (mb) {
    const id = mb.dataset.mambaCell, p = Number(mb.dataset.p), n = Number(mb.dataset.n);
    const root = mb.closest('.kda-demo');
    const d = mambaCompute();
    const grids = root.querySelectorAll('.samplegrid');
    // grids[0]=x, grids[1]=Sprev, grids[2]=dBx, grids[3]=Snew, grids[4]=yTot
    [...grids[0].children].forEach((el, i) => el.classList.toggle('hit', i === p));
    [...grids[1].children].forEach((el, idx) => el.classList.toggle('hit', Math.floor(idx / 2) === p && idx % 2 === n));
    [...grids[2].children].forEach((el, idx) => el.classList.toggle('hit', Math.floor(idx / 2) === p && idx % 2 === n));
    [...grids[3].children].forEach(el => { el.classList.toggle('hit', el === mb); el.setAttribute('aria-pressed', el === mb); });
    [...grids[4].children].forEach((el, i) => el.classList.toggle('hit', i === p));
    root.querySelector('output').innerHTML = mambaTraceText(p, n, d);
    mambaStates.set(id, { p, n, open: true });
    return;
  }

  const eb = e.target.closest('button[data-moe-pick]');
  if (eb) {
    const id = eb.dataset.moePick, idx = Number(eb.dataset.idx);
    const root = eb.closest('.resample-demo');
    const d = moeCompute();
    const rows = root.querySelectorAll('.resamp-cells');
    [...rows[0].children].forEach((el, i) => { el.classList.toggle('hit', i === idx); el.setAttribute('aria-pressed', String(i === idx)); });
    [...rows[1].children].forEach((el, i) => el.classList.toggle('hit', i === idx));
    root.querySelector('output').innerHTML = moeTraceText(idx, d);
    moeDemoStates.set(id, { idx, open: true });
  }
});

function opNode(id, key, theme, title, sub = '') {
  const count = graphFor(key).nodes.length;
  const hint = sub ? sub + ' · ' + count + ' 步' : book[key].title + ' · ' + count + ' 步原子运算';
  return node(id, theme, () => renderFlow(id + '-dag', key, theme, title, { hideTitle: true }), hint, title);
}

function opChain(id, items, theme) {
  const childIds = items.map((_, i) => id + '-op' + i);
  const allOpen = childIds.length > 1 && childIds.every(cid => state.open.has(cid));
  const bar = childIds.length > 1
    ? '<div class="group-toggle-bar"><button type="button" class="mini-expand" data-expand-group="' + childIds.join(',') + '" data-expand-state="' + (allOpen ? 'open' : 'closed') + '">' + (allOpen ? '收起本组公式' : '展开本组全部 ' + childIds.length + ' 步公式') + '</button></div>'
    : '';
  return bar + seq(...items.map(([key, title, sub], i) => {
    const pos = childIds[i];
    if (i) line(childIds[i - 1], pos);
    return row(opNode(pos, key, theme, title, sub));
  }));
}

document.addEventListener('toggle', e => {
  const el = e.target;
  if (!el.matches?.('details[data-demo]') || !el.isConnected) return;
  const saved = examples.get(el.dataset.demo) || { row: 0, col: 0 };
  saved.open = el.open;
  examples.set(el.dataset.demo, saved);
}, true);

document.addEventListener('click', e => {
  const b = e.target.closest('button[data-cell]');
  if (!b) return;
  const id = b.dataset.cell, root = b.closest('.demo'), r = Number(b.dataset.r), c = Number(b.dataset.c);
  const matrices = root.querySelectorAll('.samplegrid');
  const gridValues = el => Array.from(el.children, x => Number(x.textContent));
  const left = gridValues(matrices[0]), right = gridValues(matrices[1]);
  const k = Number(matrices[0].style.getPropertyValue('--cols')), n = Number(matrices[1].style.getPropertyValue('--cols'));
  const terms = Array.from({ length: k }, (_, i) => [left[r * k + i], right[i * n + c]]);
  [...matrices[0].children].forEach((el, i) => el.classList.toggle('hit', Math.floor(i / k) === r));
  [...matrices[1].children].forEach((el, i) => el.classList.toggle('hit', i % n === c));
  [...matrices[2].children].forEach(el => { el.classList.toggle('hit', el === b); el.setAttribute('aria-pressed', el === b); });
  root.querySelector('output').innerHTML = typeset(toyTex(r, c, terms));
  examples.set(id, { row: r, col: c, open: true });
});
