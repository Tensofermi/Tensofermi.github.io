// Qwen4-35B-A3B operator graph definitions & two Python-verified interactive widgets.
// Grounded in huggingface/transformers @ c7dbc44b01662fbf53f9e39bd0ab1902f3e4a20c & Qwen/Qwen4-35B-A3B @ 849378c8.
const mm = (name, a, m, k, b, n, out, note = '') => ({
  name, factors: [a, m, k, b, n, out], note
});
const section = (title, source, ops) => ({
  title, source, ops: ops.flat().flatMap(o => [o, ...(afterProduct[o.name] || [])])
});

const swigluBody = (inSym, outSym, interDim) => [
  mm('gate 投影', inSym, 'N', 2048, 'W1', interDim, 'G', '门控分支投影（无偏置）。'),
  mm('up 投影', inSym, 'N', 2048, 'W3', interDim, 'U', '内容分支投影（无偏置）。'),
  { ...op('SwiGLU 门控激活', '[N, ' + interDim + '] ⊙ [N, ' + interDim + '] → [N, ' + interDim + ']', 'SwiGLU 逐元素门控激活：SiLU(G) ⊙ U。'), example: [tex`G=(2,-1),\,U=(1.5,2)\Rightarrow F\approx(2.642,-0.538)`] },
  mm('down 投影', 'F', 'N', interDim, 'W2', 2048, outSym, '映回 2,048 维隐藏空间。')
];

const book = {
  ids: section('分词与整型 ID', 'modeling_qwen4_moe.py#L2345', [
    op('编码输入序列', '文本 → int[B, S]', '词表大小 248,320，含图像/视频媒体占位符 ID（248056 / 248057）。')
  ]),
  lookup: section('词表查表', 'modeling_qwen4_moe.py#L1587', [
    op('按行读取词嵌入', '[B, S] → [B, S, 2048]', '独立非绑定词嵌入表；原始整数 ID 同时传入 L01（第 2 层）用于 N-gram PLE。')
  ]),
  vpatch: section('2×16×16 时空切块与位置插值', 'modeling_qwen4_moe.py#L1790', [
    op('展开 2×16×16 时空块', '[P, 3, 2, 16, 16] → [P, 1536]'),
    mm('Conv3d 时空投影', 'patch', 'P', 1536, 'Wpatch', 1152, 'Xvis', '带偏置 3D 卷积将 1,536 维像素块映射至 1,152 维视觉宽度。'),
    op('双线性插值 2D 位置嵌入', '[P, 1152] + [P, 1152] → [P, 1152]', '从 48×48（2,304）可学习位置网格双线性重采样至当前图像分辨率（L2000）。')
  ]),
  vit: section('原生 ViT 块 × 27', 'modeling_qwen4_moe.py#L1847', [
    op('视觉块前置 LayerNorm', '[P, 1152] → [P, 1152]'),
    mm('融合 QKV 投影', 'Xvn', 'P', 1152, 'Wqkv', 3456, 'QKV', '16 头 × 72 维 × 3 = 3,456（带偏置）。'),
    op('拆分 QKV 并施加轴向 2D RoPE', '[P, 3456] → 3 × [P, 16, 72]'),
    mm('每头视觉打分', 'Qh', 'P', 72, 'Khᵀ', 'P', 'S', '16 个视觉头按图像/视频块变长 cu_seqlens 做全双向注意力。'),
    op('视觉注意力 Softmax', '[16, P, P] → [16, P, P]'),
    mm('每头读取视觉值', 'softmax(S/√72)', 'P', 'P', 'Vh', 72, 'Oh'),
    mm('视觉多头输出投影', 'concat(Oh)', 'P', 1152, 'Wo', 1152, 'Y', '映回 1,152 维并接残差与 4,304 维 GELU-tanh MLP（共 27 层）。')
  ]),
  vmerge: section('PatchMerger (2×2 合并)', 'modeling_qwen4_moe.py#L1805', [
    op('2×2 空间合并', '[P, 1152] → [P′, 4608]', '先对每 patch 做 LayerNorm(1152)，再将相邻 2×2 拼成 4,608 维。'),
    mm('视觉对齐第一层', 'U', 'P′', 4608, 'W1', 4608, 'A'),
    mm('视觉对齐第二层', 'F', 'P′', 4608, 'W2', 2048, 'Y', '投影对齐至语言主干宽度 2,048 维。')
  ]),
  merge: section('写入多模态槽位', 'modeling_qwen4_moe.py#L2372', [
    op('替换图像与视频占位符', '[P′, 2048] → [B, S, 2048]', '通过 masked_scatter 将对齐后的视觉向量写入媒体占位符。')
  ]),
  mrope: section('3D 交错部分 M-RoPE', 'modeling_qwen4_moe.py#L1083', [
    op('交错生成 64 维 3D M-RoPE', '[3, B, S] → cos, sin:[B, S, 64]', '在 256 维 QSA 头中仅旋转前 64 维（rope_theta = 10⁷），文本位置三轴相同、视觉按 (T,H,W) 网格编码。')
  ]),
  hcExpand: section('4 路残差流展开', 'modeling_qwen4_moe.py#L1662', [
    op('复制为 4 路并行残差流', '[B, S, 2048] → [B, S, 8192]', '沿通道维重复 4 份建立 4 路并行总线，贯穿全部 40 层。')
  ]),

  // 4-Stream Gated Residual
  hcRead: section('4 路门控读出与写回权重', 'modeling_qwen4_moe.py#L1509', [
    rms('4 路分组零中心 RMSNorm', 'H', 2048, 'T', tex`\widehat H`, { grouped: true, outPort: 'Hnorm' }),
    op('低秩 SiLU 缩放降维', '[T, 8192] → [T, 256]', '先除以 hc_count = 4 再经 SiLU 压缩至 256 维低秩瓶颈（L1510）。'),
    op('生成逐通道混合门并 4 路均值读出', '[T, 256] → [T, 4, 2048] → [T, 2048]'),
    mm('写回门线性投影', 'Hnorm', 'T', 8192, 'WinjHC', 4, 'Jhc', '从归一化 4 路流预测每路标量注入门 logit。'),
    { ...op('生成 4 路标量写回门', '[T, 4] → [T, 4]', '经 2·σ(J_hc / 4) 映射至 (0, 2)，初始值约为 1（L1518）。'), example: [tex`J_{\mathrm{hc}}=(4,0,-4,2)\Rightarrow g\approx(1.462,1.000,0.538,1.245)`] }
  ]),
  hcWrite: section('4 路门控残差写回', 'modeling_qwen4_moe.py#L1564', [
    op('按标量门注回 4 路残差流', '[T, 4, 2048] + [T, 4] × [T, 2048] → [T, 4, 2048]', '每路流按各自标量权重 g_{tc} 吸收子层输出 Y（L1564–1565）。')
  ]),

  // Layer 2 (L01) N-gram PLE
  pleHash: section('16 头 N-gram 素数哈希查表', 'modeling_qwen4_moe.py#L891', [
    op('段内提取 2-gram 与 3-gram 窗口', 'int[B, S] → 3 × int[B, S]', '按 eos_token_id = 248044 隔离文档边界，构造最近 3 个 token 的滑动窗口。'),
    op('16 头 SplitMix64 素数哈希', '3 × int[B, S] → int[B, S, 16]', '8 个 2-gram 头 + 8 个 3-gram 头，各自模不同 10⁷ 级素数（10,000,019 起）。'),
    op('查 20.48B 哈希词表并拼接 16 头', 'int[B, S, 16] → [B, S, 2048]', '总词表 160,003,584 × 128 维 ≈ 20.48B 参数（默认支持 CPU/主机内存卸载，零显存占用）。')
  ]),
  pleInject: section('门控流注入与膨胀短卷积', 'modeling_qwen4_moe.py#L978', [
    mm('PLE 4 路键投影', 'Eple', 'T', 2048, 'WkPle', 8192, 'KpleRaw', '为 4 路残差流分别投影 2,048 维键向量。'),
    rms('PLE 键分组 RMSNorm', 'KpleRaw', 2048, 'T', tex`K_{\mathrm{ple}}`, { grouped: true, outPort: 'Kple' }),
    mm('PLE 共享值投影', 'Eple', 'T', 2048, 'WvPle', 2048, 'Vple', '4 路流共享同一 2,048 维词组值向量。'),
    rms('4 路隐藏查询分组 RMSNorm', 'H', 2048, 'T', tex`Q_{\mathrm{ple}}`, { grouped: true, outPort: 'Qple' }),
    op('有符号开方流门控', '[T, 4, 2048] → [T, 4, 2048]'),
    op('膨胀短卷积并注入 4 路残差', '[T, 8192] → [T, 8192]')
  ]),

  // Gated DeltaNet (30 linear_attention layers)
  gdnQkv: section('Gated DeltaNet 投影与短卷积', 'modeling_qwen4_moe.py#L526', [
    mm('融合 QKV 线性投影', 'X', 'T', 2048, 'WqkvGDN', 8192, 'QKVgdn', 'Q(2,048) + K(2,048) + V(4,096) 联合投影（无偏置）。'),
    op('因果短卷积与 SiLU 拆分', '[T, 8192] → Q:[16,128], K:[16,128], V:[32,128]'),
    op('Q/K 分组复用、L2 归一化与缩放', 'Q, K:[T, 16, 128] → [T, 32, 128]', 'FP32 中做 L2 归一化并将 Q 除以 √128（L416–420）。')
  ]),
  gdnGate: section('头级遗忘门 α 与步长 β', 'modeling_qwen4_moe.py#L559', [
    mm('步长投影 β', 'X', 'T', 2048, 'WbGDN', 32, 'B', '为 32 个 V 头预测写入步长 logit。'),
    mm('衰减门投影 a', 'X', 'T', 2048, 'WaGDN', 32, 'Agate', '为 32 个 V 头预测标量衰减 logit。'),
    op('头级遗忘门与更新步长', 'α:[T, 32], β:[T, 32]')
  ]),
  gdnRec: section('Gated Delta Rule 状态递推', 'modeling_qwen4_moe.py#L435', [
    op('Gated Delta Rule 状态递推', 'S_t: 恒定 [32, 128, 128] / 层 (2.0 MiB FP32)', 'Prefill 用 64-token 并行分块 UT 变换，Decode 用单步 O(1) 递推。')
  ]),
  gdnOut: section('门控 RMSNorm 与输出投影', 'modeling_qwen4_moe.py#L644', [
    mm('输出门控投影 z', 'X', 'T', 2048, 'WzGDN', 4096, 'Zgate', '生成 32 × 128 维输出门控张量。'),
    op('逐头 RMSNorm 与 Sigmoid 门控', '[T, 32, 128] ⊙ [T, 32, 128] → [T, 4096]', 'output_gate_type = "sigmoid"（L496, L118）。'),
    mm('DeltaNet 输出回投', 'Og', 'T', 4096, 'Wo', 2048, 'Y')
  ]),

  // Qwen Sparse Attention (10 full_attention layers)
  qsaQkv: section('QSA 投影、QK-Norm 与部分 M-RoPE', 'modeling_qwen4_moe.py#L1439', [
    mm('查询 Q 与输出门联合投影', 'X', 'T', 2048, 'WqQSA', 8192, 'QG', '一次输出 16×256 维 Q 与 16×256 维输出门 G。'),
    op('拆分查询 Q 与输出门 G', '[T, 8192] → Q:[T, 16, 256], G:[T, 4096]'),
    mm('2 头键投影 K', 'X', 'T', 2048, 'WkQSA', 512, 'K0', '16:2 GQA：仅 2 个 256 维 KV 头。'),
    mm('2 头值投影 V', 'X', 'T', 2048, 'WvQSA', 512, 'V0', '与 K 共同构成每层 2.0 KiB/tok 的 BF16 KV 缓存。'),
    op('逐头 QK-Norm 与部分 M-RoPE', 'Q:[T, 16, 256], K:[T, 2, 256]')
  ]),
  qsaIndex: section('QSA 压缩块稀疏索引器', 'modeling_qwen4_moe.py#L1345', [
    mm('索引器 MQA 联合投影', 'X', 'T', 2048, 'Widx', 640, 'QKidx', '4 Q 头 + 1 共享 K 头 × 128 维 = 640 维。'),
    op('索引器 MQA 拆分与 4-token 块压缩', '[T, 640] → Q_idx:[4,128], K_blk:[⌊T/4⌋,128]'),
    op('4 头 ReLU 块打分与 Top-512 选址', '→ 稀疏索引集 I_t (≤ 2,048 + 3 位置)')
  ]),
  qsaAttn: section('稀疏 GQA 因果注意力', 'modeling_qwen4_moe.py#L1462', [
    mm('稀疏 Q·Kᵀ 缩放打分', 'Qrot', 'T', 256, 'Krotᵀ', 'T', 'S', '每组 8 个 Q 头共享 1 个 KV 头，仅保留索引器选出的稀疏列。'),
    op('稀疏因果掩码与 Softmax', '[16, T, |I_i|] → [16, T, |I_i|]'),
    mm('按稀疏权重读取 Value', 'P', 'T', 'T', 'V0', 256, 'O')
  ]),
  qsaOut: section('QSA 门控输出回投', 'modeling_qwen4_moe.py#L1486', [
    op('乘 Sigmoid 输出门控', '[T, 4096] ⊙ [T, 4096] → [T, 4096]'),
    mm('QSA 输出回投', 'Og', 'T', 4096, 'Wo', 2048, 'Y')
  ]),

  // Sparse MoE (all 40 layers)
  moeRoute: section('256 专家 Softmax 路由器', 'modeling_qwen4_moe.py#L719', [
    mm('路由线性打分', 'X', 'T', 2048, 'Wrouter', 256, 'Lroute', '256 列分别对应 256 个路由专家。'),
    op('Softmax 路由与 Top-8 归一化', '[T, 256] → Top-8 索引与归一化权重')
  ]),
  moeExperts: section('8 个入选 SwiGLU 路由专家', 'modeling_qwen4_moe.py#L698', [
    op('按专家收集 token 行', '[T, 2048] → 各专家 [N, 2048]'),
    ...swigluBody('Xe', 'Ye', 512),
    op('加权汇总 8 个专家输出', '8 路专家输出按路由权重相加 → [T, 2048]')
  ]),
  moeShared: section('1 个门控共享专家', 'modeling_qwen4_moe.py#L743', [
    ...swigluBody('X', 'Y', 512),
    mm('共享专家门控投影', 'X', 'T', 2048, 'WshGate', 1, 'Lsh', '为每个 token 预测 1 个共享分支标量门。'),
    op('施加共享专家 Sigmoid 标量门', '[T, 1] × [T, 2048] → [T, 2048]')
  ]),
  moeJoin: section('汇合路由与共享分支', 'modeling_qwen4_moe.py#L745', [
    op('汇合路由与共享分支', '[T, 2048] + [T, 2048] → [T, 2048]')
  ]),

  // Output Head & Hybrid MTP
  outCollapse: section('终末 4 路流坍缩与读出', 'modeling_qwen4_moe.py#L1675', [
    rms('4 路分组零中心 RMSNorm', 'H', 2048, 'T', tex`\widehat H`, { grouped: true, outPort: 'Hnorm' }),
    op('低秩 SiLU 缩放降维', '[T, 8192] → [T, 256]', '终末 hyper_connection_mixer（use_combine = False）将 4 路汇聚为单路。'),
    op('生成逐通道混合门并 4 路均值读出', '[T, 256] → [T, 2048]'),
    op('取序列末位置', '[B, S, 2048] → [B, 2048]')
  ]),
  logits: section('词表投影', 'modeling_qwen4_moe.py#L2697', [
    mm('投影到 248,320 词表', 'Xlast', 'B', 2048, 'Wlmᵀ', 248320, 'logits', '独立非绑定 lm_head 权重矩阵。')
  ]),
  sample: section('选择下一词元', 'modeling_qwen4_moe.py#L2697', [
    op('采样或贪心选下一 ID', '[B, 248320] → int[B]')
  ]),
  mtp: section('1 层全注意力混合 MTP 头', 'config.json#L79', [
    op('1 层全注意力混合 MTP 预测', '[T, 2048] → 多步草稿 logits [T, 248320]')
  ])
};

const QWEN4_TRANSFORMERS_SHA = 'c7dbc44b01662fbf53f9e39bd0ab1902f3e4a20c';
const QWEN4_HF_SHA = '849378c8db0d4537b7c6731738147378729d8920';
const transformersRoot = 'https://github.com/huggingface/transformers/blob/' + QWEN4_TRANSFORMERS_SHA + '/src/transformers/models/qwen4_moe/';
const hfRoot = 'https://huggingface.co/Qwen/Qwen4-35B-A3B/blob/' + QWEN4_HF_SHA + '/';
const examples = new Map();

function sourceHref(ref) {
  if (ref.startsWith('config.json') || ref.startsWith('README.md')) return hfRoot + ref;
  return transformersRoot + ref;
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

// ── Interactive Widget 1: Gated DeltaNet 2×2 State Evolution (Python-verified against modeling_qwen4_moe.py#L435-443) ──
const gdnStates = new Map();
const GDN_TOY = {
  Sprev: [[1.0, -0.5], [0.4, 0.8]],
  alpha: 0.80, // head-level scalar decay exp(g_t) in Qwen4 Gated DeltaNet
  k: [0.6, 0.8], // ||k||_2 = 1.0
  v: [1.0, -0.4],
  beta: 0.50
};

function gdnCompute() {
  const { Sprev, alpha, k, v, beta } = GDN_TOY;
  const Sdec = Sprev.map(row => row.map(x => +(alpha * x).toFixed(4)));
  const vhat = [0, 1].map(j => +(Sdec[0][j] * k[0] + Sdec[1][j] * k[1]).toFixed(4));
  const err = [0, 1].map(j => +(v[j] - vhat[j]).toFixed(4));
  const delta = [0, 1].map(j => +(beta * err[j]).toFixed(4));
  const Snew = Sdec.map((row, i) => row.map((x, j) => +(x + k[i] * delta[j]).toFixed(4)));
  return { Sprev, alpha, k, v, beta, Sdec, vhat, err, delta, Snew };
}

function fmtNum(n) {
  return (n < 0 ? '−' + Math.abs(n).toFixed(2) : n.toFixed(2));
}

function gdnTraceText(r, c, d) {
  const f = v => v < 0 ? '(' + v.toFixed(2) + ')' : v.toFixed(2);
  return '<div class="widget-trace">' +
    '<div><span>① 头级标量衰减</span><code>S̃[' + (r + 1) + ',' + (c + 1) + '] = α · S_{t-1}[' + (r + 1) + ',' + (c + 1) + '] = ' + d.alpha.toFixed(2) + ' × ' + f(d.Sprev[r][c]) + ' = <b>' + d.Sdec[r][c].toFixed(4) + '</b></code></div>' +
    '<div><span>② 键查询与缩放残差</span><code>v̂' + (c + 1) + ' = ' + d.Sdec[0][c].toFixed(2) + '·' + d.k[0].toFixed(1) + ' + ' + d.Sdec[1][c].toFixed(2) + '·' + d.k[1].toFixed(1) + ' = ' + d.vhat[c].toFixed(3) + '　⇒　δ' + (c + 1) + ' = ' + d.beta.toFixed(1) + '×(' + f(d.v[c]) + ' − ' + f(d.vhat[c]) + ') = <b>' + d.delta[c].toFixed(3) + '</b></code></div>' +
    '<div><span>③ 外积写入新状态</span><code>S_t[' + (r + 1) + ',' + (c + 1) + '] = ' + f(d.Sdec[r][c]) + ' + k' + (r + 1) + '·δ' + (c + 1) + ' = ' + f(d.Sdec[r][c]) + ' + ' + d.k[r].toFixed(1) + ' × ' + f(d.delta[c]) + ' = <b>' + d.Snew[r][c].toFixed(4) + '</b></code></div>' +
  '</div>';
}

// Hooked automatically by atlas-core/flow-view.js via widget: 'kdaState'
function kdaStateDemo(id) {
  const d = gdnCompute();
  const cur = gdnStates.get(id) || { row: 0, col: 1, open: false };
  const scalarBox = (name, val) =>
    '<div class="samplematrix"><small>' + name + '</small><div class="samplegrid lhs" style="--cols:1"><span class="hit">' + val.toFixed(2) + '</span></div></div>';
  const mat = (name, data, tone, mark, clickable) =>
    '<div class="samplematrix"><small>' + name + '</small><div class="samplegrid ' + tone + '" style="--cols:2">' +
    data.map((row, i) => row.map((x, j) => {
      const cls = mark(i, j) ? ' class="hit"' : '';
      return clickable
        ? '<button type="button" data-gdn-cell="' + id + '" data-r="' + i + '" data-c="' + j + '" aria-label="新状态第 ' + (i + 1) + ' 行第 ' + (j + 1) + ' 列" aria-pressed="' + mark(i, j) + '"' + cls + '>' + fmtNum(x) + '</button>'
        : '<span' + cls + '>' + fmtNum(x) + '</span>';
    }).join('')).join('') + '</div></div>';
  return '<details class="demo kda-demo" data-gdn-demo="' + id + '"' + (cur.open ? ' open' : '') + '>' +
    '<summary>手算 Gated DeltaNet 状态演化（点选 S_t 格看递推）</summary>' +
    '<div class="example">' +
      '<p>2×2 缩维示例（标量遗忘 α = 0.80，步长 β = 0.50，k = [0.6, 0.8]，v = [1.0, −0.4]）：点击右侧新状态 <b>S_t</b> 任意一格，追踪标量衰减、键预测误差与外积覆盖三步运算。</p>' +
      '<div class="sampleflow">' +
        scalarBox('标量 α', d.alpha) +
        mat('旧状态 S_{t-1}', d.Sprev, 'lhs', (_, j) => j === cur.col, false) +
        '<span>→</span>' +
        mat('衰减后 S̃', d.Sdec, 'rhs', (_, j) => j === cur.col, false) +
        '<span>→</span>' +
        mat('新状态 S_t', d.Snew, 'res', (i, j) => i === cur.row && j === cur.col, true) +
      '</div>' +
      '<output>' + gdnTraceText(cur.row, cur.col, d) + '</output>' +
    '</div></details>';
}

document.addEventListener('toggle', e => {
  const el = e.target;
  if (el.matches?.('details[data-gdn-demo]') && el.isConnected) {
    const saved = gdnStates.get(el.dataset.gdnDemo) || { row: 0, col: 1 };
    saved.open = el.open;
    gdnStates.set(el.dataset.gdnDemo, saved);
  }
}, true);

document.addEventListener('click', e => {
  const b = e.target.closest('button[data-gdn-cell]');
  if (!b) return;
  const id = b.dataset.gdnCell, r = Number(b.dataset.r), c = Number(b.dataset.c);
  const root = b.closest('.kda-demo');
  const d = gdnCompute();
  const grids = root.querySelectorAll('.samplegrid');
  // grids[0]=alpha, grids[1]=Sprev, grids[2]=Sdec, grids[3]=Snew
  [...grids[1].children].forEach((el, idx) => el.classList.toggle('hit', idx % 2 === c));
  [...grids[2].children].forEach((el, idx) => el.classList.toggle('hit', idx % 2 === c));
  [...grids[3].children].forEach(el => { el.classList.toggle('hit', el === b); el.setAttribute('aria-pressed', el === b); });
  root.querySelector('output').innerHTML = gdnTraceText(r, c, d);
  gdnStates.set(id, { row: r, col: c, open: true });
});

// ── Interactive Widget 2: QSA Sparse Indexer 4-Block Top-2 Selection (Python-verified against modeling_qwen4_moe.py#L1356-1359) ──
const idxStates = new Map();
const IDX_TOY = {
  // 4 compressed blocks (4 tokens each), 4 MQA query heads dot products before ReLU (toy d_idx = 4 -> /sqrt(4) = 2)
  blocks: [
    { name: '块 B0 (t0–3)', dots: [2.4, -0.6, 1.2, 0.8] },
    { name: '块 B1 (t4–7)', dots: [-0.5, 0.4, -1.0, 0.6] },
    { name: '块 B2 (t8–11)', dots: [1.8, 2.2, 0.6, -0.4] },
    { name: '块 B3 (t12–15)', dots: [0.8, -0.3, 1.0, 0.4] }
  ],
  budgetBlocks: 2,
  denom: 2 // sqrt(4)
};

function idxCompute() {
  const rows = IDX_TOY.blocks.map((b, i) => {
    const relus = b.dots.map(x => Math.max(0, x));
    const sum = +(relus.reduce((a, c) => a + c, 0)).toFixed(2);
    const score = +(sum / IDX_TOY.denom).toFixed(2);
    return { idx: i, name: b.name, dots: b.dots, relus, sum, score };
  });
  const sorted = [...rows].sort((a, b) => b.score - a.score).map(r => r.idx);
  const topSet = new Set(sorted.slice(0, IDX_TOY.budgetBlocks));
  rows.forEach(r => { r.selected = topSet.has(r.idx); r.rank = sorted.indexOf(r.idx) + 1; });
  return { rows, topSet, denom: IDX_TOY.denom };
}

function idxTraceHtml(blkIdx, d) {
  const r = d.rows[blkIdx];
  const f = v => v < 0 ? '−' + Math.abs(v).toFixed(1) : v.toFixed(1);
  return '<div class="widget-trace">' +
    '<div><span>① 4 头原始内积</span><code>' + r.name + '：⟨q_h, k̄_b⟩ = [' + r.dots.map(f).join(', ') + ']</code></div>' +
    '<div><span>② ReLU 去负并求和</span><code>ReLU → [' + r.relus.map(x => x.toFixed(1)).join(', ') + ']　⇒　总和 = ' + r.sum.toFixed(2) + ' / √4 = <b>' + r.score.toFixed(2) + '</b></code></div>' +
    '<div><span>③ Top-2 稀疏选址</span><code>排名第 <b>' + r.rank + '</b> / 4：' + (r.selected ? '<b>✓ 入选稀疏集合</b>（展开为 4 个物理 KV 槽位，实机选 Top-512 块 = 2,048 tok + 当前尾块）' : '<b>✗ 落选被掩码屏蔽</b>（主注意力跳过该块全部 4 个 token）') + '</code></div>' +
  '</div>';
}

// Hooked automatically by atlas-core/flow-view.js via widget: 'resampleDemo'
function resampleDemo(id) {
  const d = idxCompute();
  const cur = idxStates.get(id) || { blk: 2, open: false };
  const rowHtml = (label, tone, cells, clickable, hitIdx) =>
    '<div class="resamp-row"><span class="resamp-lbl">' + label + '</span><div class="resamp-cells ' + tone + '">' +
    cells.map((txt, i) => clickable
      ? '<button type="button" data-idx-blk="' + id + '" data-blk="' + i + '" aria-pressed="' + (i === hitIdx) + '"' + (i === hitIdx ? ' class="hit"' : '') + '>' + txt + '</button>'
      : '<span' + (i === hitIdx ? ' class="hit"' : '') + '>' + txt + '</span>'
    ).join('') + '</div></div>';
  return '<details class="demo resamp-demo" data-idx-demo="' + id + '"' + (cur.open ? ' open' : '') + '>' +
    '<summary>手算稀疏索引器 Top-K 选块（点选压缩块 B0–B3）</summary>' +
    '<div class="example">' +
      '<p>4 块缩维示例（每块均值压缩 4 个 token，4 个 MQA 索引头，缩维头宽 d_idx = 4 ⇒ /√4 = 2，预算 Top-2 块）：点击任意压缩块查看 4 头 ReLU 打分与稀疏选址结果。</p>' +
      '<div class="resamp-grid">' +
        rowHtml('压缩块 (点选)', 'lhs', d.rows.map(r => 'B' + r.idx + ' (4 tok)'), true, cur.blk) +
        rowHtml('4 头 ReLU 和', 'lhs', d.rows.map(r => r.sum.toFixed(1)), false, cur.blk) +
        rowHtml('块得分 s_{t,b}', 'rhs', d.rows.map(r => r.score.toFixed(2)), false, cur.blk) +
        rowHtml('Top-2 稀疏结果', 'res', d.rows.map(r => r.selected ? '✓ 入选 (#' + r.rank + ')' : '✗ 屏蔽'), false, cur.blk) +
      '</div>' +
      '<output>' + idxTraceHtml(cur.blk, d) + '</output>' +
    '</div></details>';
}

document.addEventListener('toggle', e => {
  const el = e.target;
  if (el.matches?.('details[data-idx-demo]') && el.isConnected) {
    const saved = idxStates.get(el.dataset.idxDemo) || { blk: 2 };
    saved.open = el.open;
    idxStates.set(el.dataset.idxDemo, saved);
  }
}, true);

document.addEventListener('click', e => {
  const b = e.target.closest('button[data-idx-blk]');
  if (!b) return;
  const id = b.dataset.idxBlk, blk = Number(b.dataset.blk);
  const root = b.closest('.resamp-demo');
  const d = idxCompute();
  const rows = root.querySelectorAll('.resamp-cells');
  rows.forEach((rowEl, rIdx) => {
    [...rowEl.children].forEach((el, i) => {
      el.classList.toggle('hit', i === blk);
      if (rIdx === 0) el.setAttribute('aria-pressed', String(i === blk));
    });
  });
  root.querySelector('output').innerHTML = idxTraceHtml(blk, d);
  idxStates.set(id, { blk, open: true });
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
