// Llama 3.1-8B operator graph definitions grounded in huggingface/transformers @ c7dbc44b01662fbf53f9e39bd0ab1902f3e4a20c.
const mm = (name, a, m, k, b, n, out, note = '') => ({
  name, factors: [a, m, k, b, n, out], note
});
const section = (title, source, ops) => ({
  title, source, ops: ops.flat()
});

const book = {
  bpe: section('Tiktoken BPE 分词', 'llama#L372', [
    op('Tiktoken BPE 分词', '文本 → int[B, S]', '采用 128,256 词表的 Tiktoken BPE，较 Llama 2（32K）显著缩短多语言与代码序列长度。')
  ]),
  tokLookup: section('词嵌入查表', 'llama#L343', [
    op('词嵌入查表', '[B, S] → [B, S, 4096]', '词嵌入矩阵 E_tok 含 128,256 × 4,096 = 525.34M 参数；Llama 3.1-8B 不与输出头共享权重（tie_word_embeddings = false），且不再加绝对位置嵌入。')
  ]),
  ropeTable: section('Llama 3.1 128K 平滑 RoPE 频表', 'rope#L675', [
    op('基础逆频率与波长', '64 个旋转平面 (i = 0…63)', '以 θ = 500,000 计算基础逆频率 θ_i，并以原始 8,192 上下文定义高频波长 2,048 与低频波长 8,192 两条分界线。'),
    op('Llama 3.1 三段平滑频率缩放', '[64] → [64]', '短波长高频（29 对）保持局部位置分辨率不变；中频（6 对）按 s_i 平滑过渡；长波长低频（29 对）除以 8 拉长至 128K。'),
    op('生成全序列 cos / sin 相位表', '位置 0…131071 → 2 × [B, S, 128]', 'LlamaModel.forward（L391）一次性计算全序列 (C_t, R_t) 并复用至全部 32 层；将 64 维相位复制拼接为 128 维以配合 rotate_half。')
  ]),
  preRms: section('前置 RMSNorm (Pre-RMSNorm)', 'llama#L65', [
    rmsNorm('Pre-RMSNorm', 'H', 'X', 4096)
  ]),
  qkvProj: section('独立无偏置 Q / K / V 投影 (32:8)', 'llama#L244', [
    mm('查询投影 q_proj', 'X', 'T', 4096, 'Wq', 4096, 'Qflat', '无偏置线性投影生成 32 个查询头（32 × 128 = 4,096 维，16.78M 参数）。'),
    mm('键投影 k_proj (GQA)', 'X', 'T', 4096, 'Wk', 1024, 'Kflat', '仅生成 8 个键头（8 × 128 = 1,024 维，4.19M 参数），压缩为 Q 维度的 1/4。'),
    mm('值投影 v_proj (GQA)', 'X', 'T', 4096, 'Wv', 1024, 'Vflat', '仅生成 8 个值头（8 × 128 = 1,024 维，4.19M 参数），与 K 共同构成 4 KiB/层/token 的 BF16 KV 缓存。'),
    op('重排为 32 个 Q 头与 8 个 KV 头', 'Q:[T,32,128], K/V:[T,8,128]', '视图变换为多头张量，准备对 Q、K 施加 RoPE（V 不施加旋转位置编码）。')
  ]),
  applyRope: section('对 Q、K 施加 RoPE 旋转', 'llama#L147', [
    op('前后半维配对 rotate_half', '[T, H, 128] → [T, H, 128]', 'HuggingFace 实现将 128 维切成前后各 64 维，把 (u_i, u_{i+64}) 配成 64 个旋转平面（前后两半配对，与相邻偶奇交错配对在数学上等价）。'),
    op('施加成对平面旋转位置编码（RoPE）', 'Q:[T,32,128], K:[T,8,128]', '对 1D 序列位置 t 的 64 个特征对执行保范数平面旋转（区别于视觉编码器的 2D 空间位置编码），使点积 ⟨q̃_i, k̃_j⟩ 仅依赖相对位置差 (i − j)。')
  ]),
  gqaScore: section('GQA 32:8 共享键值与因果注意力', 'llama#L190', [
    op('repeat_kv 映射 32:8 头组', 'K,V: [T, 8, 128] → [T, 32, 128]', '每 4 个相邻 Query 头共享同一组 KV 头（g = ⌊h/4⌋）；eager 源码经 expand + reshape 会实际复制一份计算张量，而 KV 缓存本身仅存 8 头（较 MHA 省 4 倍），融合注意力内核（如 FlashAttention / vLLM）可直接按组索引免复制。'),
    mm('查询与共享键点积', 'Q', 'T', 128, 'Krepᵀ', 'T', 'S', '每头独立计算全部因果历史两两相关性（相对位置信息已编码在 RoPE 旋转后的内积中）。'),
    op('按 √128 缩放并施加因果掩码', '[32, T, T] → [32, T, T]', '除以 √128 抑制点积方差增长，并把未来位置 j > i 置为 −∞。'),
    op('FP32 因果 Softmax', '[32, T, T] → [32, T, T]', 'modeling_llama.py#L197 在 FP32 下执行 Softmax 再转回 BF16，避免长上下文指数溢出或下溢。'),
    mm('按权重读取共享 Value', 'P', 'T', 'T', 'Vrep', 128, 'O', '按注意力概率加权读取对应共享 KV 组的 Value 向量。')
  ]),
  attnOut: section('拼接 32 头与无偏置输出投影', 'llama#L270', [
    op('拼接 32 头输出', '[T, 32, 128] → [T, 4096]', '把 32 个 128 维头沿通道轴拼回 4,096 维。'),
    mm('无偏置输出投影 o_proj', 'Ocat', 'T', 4096, 'Wo', 4096, 'Y', '无偏置线性投影回隐藏宽度 4,096（16.78M 参数）。')
  ]),
  resAdd: section('单路残差相加', 'llama#L308', [
    op('单路残差相加', '[T, 4096] + [T, 4096] → [T, 4096]', '将注意力或 SwiGLU 子层输出直接加回未归一化的主残差流 H（FFN 后对应 modeling_llama.py#L314）。')
  ]),
  swigluGate: section('SwiGLU 双分支投影与 SiLU 门控', 'llama#L164', [
    mm('门控分支 gate_proj', 'X', 'T', 4096, 'Wgate', 14336, 'G', '无偏置投影升维 3.5× 至 14,336 维（58.72M 参数），控制每个通道的开启程度。'),
    mm('内容分支 up_proj', 'X', 'T', 4096, 'Wup', 14336, 'U', '无偏置并行投影升维 3.5× 至 14,336 维（58.72M 参数），携带候选特征内容。'),
    op('SwiGLU 门控激活', '[T, 14336] ⊙ [T, 14336] → [T, 14336]')
  ]),
  swigluDown: section('SwiGLU 无偏置降维投影', 'llama#L160', [
    mm('降维投影 down_proj', 'F', 'T', 14336, 'Wdown', 4096, 'Y', '无偏置投影将 14,336 维门控特征映回 4,096 维（58.72M 参数）；三矩阵共占单层 176.16M 参数。')
  ]),
  finalRms: section('最终 RMSNorm 与末位读出', 'llama#L404', [
    rmsNorm('最终 RMSNorm', 'H', 'X', 4096),
    op('取序列末位置', '[B, T, 4096] → [B, 4096]', '对应 LlamaForCausalLM 中的 slice_logits_to_keep（modeling_llama.py#L470）。')
  ]),
  untiedHead: section('非绑定词表投影 (lm_head)', 'llama#L471', [
    mm('独立无偏置 LM Head', 'Xlast', 'B', 4096, 'Wlmᵀ', 128256, 'logits', 'tie_word_embeddings = false：独立学习 4,096 × 128,256（525.34M）输出权重，无偏置。')
  ]),
  sample: section('选择下一词元', 'llama#L471', [
    op('采样或贪心选下一词元', '[B, 128256] → int[B]', '按贪心或温度 Softmax 从 128,256 个候选词元中选出下一个 token ID。')
  ])
};

const LLAMA_SHA = window.atlasPinnedSha('llama31');
const GH_ROOT = 'https://github.com/huggingface/transformers/blob/' + LLAMA_SHA + '/src/transformers/';
const examples = new Map();

function sourceHref(ref) {
  if (ref.startsWith('rope#')) return GH_ROOT + 'modeling_rope_utils.py#' + ref.slice(5);
  if (ref.startsWith('llama#')) return GH_ROOT + 'models/llama/modeling_llama.py#' + ref.slice(6);
  return GH_ROOT + 'models/llama/modeling_llama.py';
}

function sourceText(ref) {
  if (ref.startsWith('rope#')) return 'transformers · modeling_rope_utils.py#' + ref.slice(5);
  if (ref.startsWith('llama#')) return 'transformers · modeling_llama.py#' + ref.slice(6);
  return 'transformers · modeling_llama.py';
}

const shape = (m, n) => String(m) + ' × ' + String(n);

function renderToyFormula(r, c, pairs) {
  const src = toyTex(r, c, pairs);
  if (Object.hasOwn(mathMarkup, src)) return typeset(src);
  const f = v => (v < 0 ? '(' + v + ')' : String(v));
  const sum = pairs.reduce((acc, [a, b]) => acc + a * b, 0);
  return '<div class="widget-trace"><div><span>内积展开</span><code>Y[' + (r + 1) + ',' + (c + 1) + '] = ' +
    pairs.map(([a, b]) => f(a) + '·' + f(b)).join(' + ') + ' = <b>' + sum + '</b></code></div></div>';
}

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
    '</div><output>' + renderToyFormula(value.row, value.col, selected) + '</output></div></details>';
}

// ── Interactive Widget 1: Llama 3.1 128K Smooth RoPE & 2D Rotation ─────────
const ropeStates = new Map();
const ROPE_PAIRS = [
  { idx: 0, label: 'i=0 高频' },
  { idx: 29, label: 'i=29 过渡' },
  { idx: 32, label: 'i=32 过渡' },
  { idx: 48, label: 'i=48 低频÷8' }
];
const ROPE_POS = [1, 2, 1024, 16384];
const ROPE_Q = [1.0, 0.5];

function ropeCompute(pairIdx, pos) {
  const theta = config.ropeTheta;
  const invFreq = 1 / Math.pow(theta, (2 * pairIdx) / config.headDim);
  const wavelen = (2 * Math.PI) / invFreq;
  const lowWl = config.ropeOrigMaxPos / config.ropeLowFreqFactor;   // 8192
  const highWl = config.ropeOrigMaxPos / config.ropeHighFreqFactor; // 2048
  let scaled, regime, smooth = null;
  if (wavelen < highWl) {
    scaled = invFreq;
    regime = '高频保持（λ < 2048，不缩放）';
  } else if (wavelen > lowWl) {
    scaled = invFreq / config.ropeFactor;
    regime = '低频缩放（λ > 8192，直接 ÷8）';
  } else {
    smooth = (config.ropeOrigMaxPos / wavelen - config.ropeLowFreqFactor) / (config.ropeHighFreqFactor - config.ropeLowFreqFactor);
    scaled = (1 - smooth) * (invFreq / config.ropeFactor) + smooth * invFreq;
    regime = '中频平滑插值（s = ' + smooth.toFixed(3) + '）';
  }
  const phi = pos * scaled;
  const c = Math.cos(phi), s = Math.sin(phi);
  const [q1, q2] = ROPE_Q;
  const r1 = q1 * c - q2 * s;
  const r2 = q2 * c + q1 * s;
  const norm = Math.hypot(r1, r2);
  return { pairIdx, pos, invFreq, wavelen, scaled, regime, smooth, phi, c, s, r1, r2, norm };
}

function ropeTraceHtml(d) {
  const fmtE = v => v >= 0.01 ? v.toFixed(4) : v.toExponential(3);
  const fmtS = v => (v < 0 ? '−' + Math.abs(v).toFixed(4) : v.toFixed(4));
  return '<div class="widget-trace">' +
    '<div><span>① 波长分档</span><code>θ_' + d.pairIdx + ' = ' + fmtE(d.invFreq) + '，λ = ' + d.wavelen.toFixed(1) + ' → <b>' + d.regime + '</b>，θ̃ = ' + fmtE(d.scaled) + '</code></div>' +
    '<div><span>② 旋转相位</span><code>φ = t · θ̃ = ' + d.pos + ' × ' + fmtE(d.scaled) + ' = <b>' + d.phi.toFixed(4) + ' rad</b>（cos = ' + fmtS(d.c) + '，sin = ' + fmtS(d.s) + '）</code></div>' +
    '<div><span>③ 2D 旋转</span><code>[q_' + d.pairIdx + ', q_' + (d.pairIdx + 64) + '] = [1.00, 0.50] → <b>[' + fmtS(d.r1) + ', ' + fmtS(d.r2) + ']</b>（保范数 ‖q̃‖ = ' + d.norm.toFixed(4) + '）</code></div>' +
  '</div>';
}

function ropeDemo(id) {
  const cur = ropeStates.get(id) || { pair: 2, pos: 2, open: false };
  const d = ropeCompute(ROPE_PAIRS[cur.pair].idx, ROPE_POS[cur.pos]);
  return '<details class="demo rope-demo" data-rope-demo="' + id + '"' + (cur.open ? ' open' : '') + '>' +
    '<summary>手算 128K 平滑 RoPE 平面旋转（点选频率对与位置 t）</summary>' +
    '<div class="example">' +
      '<p>给定单个 2D 旋转平面向量 <b>[q_i, q_{i+64}] = [1.00, 0.50]</b>：点击选择 64 组平面中的高频 / 过渡 / 低频对，以及位置 <b>t</b>（含 16,384 长文本位置），实时计算 Llama 3.1 缩放频率与旋转输出。</p>' +
      '<div class="resamp-grid">' +
        '<div class="resamp-row"><span class="resamp-lbl">频率对 (i / 64)</span><div class="resamp-cells lhs">' +
          ROPE_PAIRS.map((p, idx) => '<button type="button" data-rope-pair="' + id + '" data-idx="' + idx + '" aria-pressed="' + (idx === cur.pair) + '"' + (idx === cur.pair ? ' class="hit"' : '') + '>' + p.label + '</button>').join('') +
        '</div></div>' +
        '<div class="resamp-row"><span class="resamp-lbl">位置索引 t</span><div class="resamp-cells rhs">' +
          ROPE_POS.map((pos, idx) => '<button type="button" data-rope-pos="' + id + '" data-idx="' + idx + '" aria-pressed="' + (idx === cur.pos) + '"' + (idx === cur.pos ? ' class="hit"' : '') + '>t = ' + pos + '</button>').join('') +
        '</div></div>' +
      '</div>' +
      '<output>' + ropeTraceHtml(d) + '</output>' +
    '</div></details>';
}

// ── Interactive Widget 2: GQA 32:8 Head-Group Mapping & Attention Score ────
const gqaStates = new Map();
const GQA_HEADS = [
  { h: 0, g: 0, label: 'Q00 (组0)', q: [8.0, 2.0] },
  { h: 3, g: 0, label: 'Q03 (组0)', q: [2.0, 8.0] },
  { h: 4, g: 1, label: 'Q04 (组1)', q: [6.0, -4.0] },
  { h: 31, g: 7, label: 'Q31 (组7)', q: [-2.0, 10.0] }
];
const GQA_KV = {
  0: [[2.0, 0.5], [-1.0, 2.0], [2.5, 1.5]],
  1: [[1.5, -1.5], [0.5, 2.0], [2.0, -1.0]],
  7: [[-1.0, 1.5], [1.5, 0.5], [-0.5, 2.5]]
};
const GQA_TOKS = ['0:猫', '1:看', '2:猫'];

function gqaCompute(headIdx, keyPos) {
  const head = GQA_HEADS[headIdx];
  const keys = GQA_KV[head.g];
  const scale = Math.sqrt(config.headDim); // sqrt(128) = 11.3137
  const dots = keys.map(k => head.q[0] * k[0] + head.q[1] * k[1]);
  const scaled = dots.map(v => v / scale);
  const maxS = Math.max(...scaled);
  const exps = scaled.map(v => Math.exp(v - maxS));
  const sumE = exps.reduce((a, b) => a + b, 0);
  const probs = exps.map(v => v / sumE);
  return { head, keys, keyPos, scale, dots, scaled, probs };
}

function gqaTraceHtml(d) {
  const q = d.head.q, k = d.keys[d.keyPos];
  const peers = [0, 1, 2, 3].map(r => 'Q' + String(d.head.g * 4 + r).padStart(2, '0')).join(' / ');
  const f = v => (v < 0 ? '(' + v.toFixed(1) + ')' : v.toFixed(1));
  return '<div class="widget-trace">' +
    '<div><span>① 32:8 映射</span><code>Q' + String(d.head.h).padStart(2, '0') + ' → KV 组 g = ⌊' + d.head.h + '/4⌋ = <b>KV' + d.head.g + '</b>（与 ' + peers + ' 共享同一份 K_' + d.head.g + ', V_' + d.head.g + ' 缓存）</code></div>' +
    '<div><span>② 缩放点积</span><code>S[猫2 → ' + GQA_TOKS[d.keyPos] + '] = (' + f(q[0]) + '·' + f(k[0]) + ' + ' + f(q[1]) + '·' + f(k[1]) + ') / √128 = ' + d.dots[d.keyPos].toFixed(2) + ' / 11.3137 = <b>' + d.scaled[d.keyPos].toFixed(3) + '</b></code></div>' +
    '<div><span>③ 因果权重</span><code>P = [' + d.probs.map((p, idx) => (idx === d.keyPos ? '<b>' + GQA_TOKS[idx] + ' ' + (p * 100).toFixed(1) + '%</b>' : GQA_TOKS[idx] + ' ' + (p * 100).toFixed(1) + '%')).join('，') + ']（对照 Q00 与 Q03：同享 KV0 却有不同注意力分布）</code></div>' +
  '</div>';
}

function gqaDemo(id) {
  const cur = gqaStates.get(id) || { head: 0, key: 2, open: false };
  const d = gqaCompute(cur.head, cur.key);
  return '<details class="demo gqa-demo" data-gqa-demo="' + id + '"' + (cur.open ? ' open' : '') + '>' +
    '<summary>手算 GQA 32:8 头组共享与缩放点积（点选 Q 头与历史键）</summary>' +
    '<div class="example">' +
      '<p>在例句「猫(0)｜看(1)｜猫(2)」末位 t = 2 处，点击不同 Query 头（注意 <b>Q00</b> 与 <b>Q03</b> 映射到同一 <b>KV0</b>）以及目标历史键，观察共享缓存下的差异化打分：</p>' +
      '<div class="resamp-grid">' +
        '<div class="resamp-row"><span class="resamp-lbl">选择 Query 头</span><div class="resamp-cells lhs">' +
          GQA_HEADS.map((hd, idx) => '<button type="button" data-gqa-head="' + id + '" data-idx="' + idx + '" aria-pressed="' + (idx === cur.head) + '"' + (idx === cur.head ? ' class="hit"' : '') + '>' + hd.label + '</button>').join('') +
        '</div></div>' +
        '<div class="resamp-row"><span class="resamp-lbl">复用 KV 组</span><div class="resamp-cells rhs">' +
          GQA_HEADS.map((hd, idx) => '<span' + (hd.g === d.head.g ? ' class="hit"' : '') + '>KV' + hd.g + (idx === 1 ? ' (同享!)' : '') + '</span>').join('') +
        '</div></div>' +
        '<div class="resamp-row"><span class="resamp-lbl">历史键位置 j</span><div class="resamp-cells res cols-3">' +
          GQA_TOKS.map((tok, idx) => '<button type="button" data-gqa-key="' + id + '" data-idx="' + idx + '" aria-pressed="' + (idx === cur.key) + '"' + (idx === cur.key ? ' class="hit"' : '') + '>' + tok + ' · ' + (d.probs[idx] * 100).toFixed(0) + '%</button>').join('') +
        '</div></div>' +
      '</div>' +
      '<output>' + gqaTraceHtml(d) + '</output>' +
    '</div></details>';
}

// ── Interactive Widget 3: SwiGLU Gate Hand-Calc ────────────────────────────
const swigluStates = new Map();
const SWIGLU_G = [2.0, 0.0, -1.0, -2.0];
const SWIGLU_U = [1.5, 1.2, 2.0, 1.0];

function swigluCompute() {
  const sig = SWIGLU_G.map(g => 1 / (1 + Math.exp(-g)));
  const silu = SWIGLU_G.map((g, i) => g * sig[i]);
  const out = silu.map((s, i) => s * SWIGLU_U[i]);
  return { g: SWIGLU_G, u: SWIGLU_U, sig, silu, out };
}

function swigluTraceHtml(idx, d) {
  const g = d.g[idx], u = d.u[idx], sig = d.sig[idx], s = d.silu[idx], o = d.out[idx];
  return '<div class="widget-trace">' +
    '<div><span>① Sigmoid 开度</span><code>σ(G_' + idx + ') = 1 / (1 + e^(' + (g === 0 ? '0' : (-g).toFixed(1)) + ')) = <b>' + sig.toFixed(4) + '</b></code></div>' +
    '<div><span>② SiLU 门值</span><code>SiLU(G_' + idx + ') = ' + g.toFixed(1) + ' × ' + sig.toFixed(4) + ' = <b>' + s.toFixed(4) + '</b>' + (g < 0 ? '（负半轴保留小幅平滑负值，避免 ReLU 死神经元）' : '') + '</code></div>' +
    '<div><span>③ 门控调制输出</span><code>F_' + idx + ' = SiLU(G_' + idx + ') × U_' + idx + ' = ' + s.toFixed(4) + ' × ' + u.toFixed(1) + ' = <b>' + o.toFixed(4) + '</b></code></div>' +
  '</div>';
}

function swigluDemo(id) {
  const d = swigluCompute();
  const cur = swigluStates.get(id) || { idx: 0, open: false };
  const fmt = v => (v < 0 ? '−' + Math.abs(v).toFixed(3) : v.toFixed(3));
  return '<details class="demo swiglu-demo" data-swiglu-demo="' + id + '"' + (cur.open ? ' open' : '') + '>' +
    '<summary>手算 SwiGLU 双分支门控（点选输出通道 F_j）</summary>' +
    '<div class="example">' +
      '<p>4 通道缩维示例：点击底行任意输出通道 <b>F_j = SiLU(G_j) · U_j</b>，对比正/零/负门值如何动态放大或抑制 up 分支特征。</p>' +
      '<div class="resamp-grid">' +
        '<div class="resamp-row"><span class="resamp-lbl">gate 分支 G</span><div class="resamp-cells lhs">' +
          d.g.map((v, i) => '<span' + (i === cur.idx ? ' class="hit"' : '') + '>' + v.toFixed(1) + '</span>').join('') +
        '</div></div>' +
        '<div class="resamp-row"><span class="resamp-lbl">up 分支 U</span><div class="resamp-cells rhs">' +
          d.u.map((v, i) => '<span' + (i === cur.idx ? ' class="hit"' : '') + '>' + v.toFixed(1) + '</span>').join('') +
        '</div></div>' +
        '<div class="resamp-row"><span class="resamp-lbl">输出 F = SiLU⊙U</span><div class="resamp-cells res">' +
          d.out.map((v, i) => '<button type="button" data-swiglu-cell="' + id + '" data-idx="' + i + '" aria-pressed="' + (i === cur.idx) + '"' + (i === cur.idx ? ' class="hit"' : '') + '>' + fmt(v) + '</button>').join('') +
        '</div></div>' +
      '</div>' +
      '<output>' + swigluTraceHtml(cur.idx, d) + '</output>' +
    '</div></details>';
}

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

// ── Event Listeners for Interactive Widgets ────────────────────────────────
document.addEventListener('toggle', e => {
  const el = e.target;
  if (!el.isConnected) return;
  if (el.matches?.('details[data-demo]')) {
    const saved = examples.get(el.dataset.demo) || { row: 0, col: 0 };
    saved.open = el.open;
    examples.set(el.dataset.demo, saved);
  } else if (el.matches?.('details[data-rope-demo]')) {
    const saved = ropeStates.get(el.dataset.ropeDemo) || { pair: 2, pos: 2 };
    saved.open = el.open;
    ropeStates.set(el.dataset.ropeDemo, saved);
  } else if (el.matches?.('details[data-gqa-demo]')) {
    const saved = gqaStates.get(el.dataset.gqaDemo) || { head: 0, key: 2 };
    saved.open = el.open;
    gqaStates.set(el.dataset.gqaDemo, saved);
  } else if (el.matches?.('details[data-swiglu-demo]')) {
    const saved = swigluStates.get(el.dataset.swigluDemo) || { idx: 0 };
    saved.open = el.open;
    swigluStates.set(el.dataset.swigluDemo, saved);
  }
}, true);

document.addEventListener('click', e => {
  const b = e.target.closest('button[data-cell]');
  if (b) {
    const id = b.dataset.cell, root = b.closest('.demo'), r = Number(b.dataset.r), c = Number(b.dataset.c);
    const matrices = root.querySelectorAll('.samplegrid');
    const gridValues = el => Array.from(el.children, x => Number(x.textContent));
    const left = gridValues(matrices[0]), right = gridValues(matrices[1]);
    const k = Number(matrices[0].style.getPropertyValue('--cols')), n = Number(matrices[1].style.getPropertyValue('--cols'));
    const terms = Array.from({ length: k }, (_, i) => [left[r * k + i], right[i * n + c]]);
    [...matrices[0].children].forEach((el, i) => el.classList.toggle('hit', Math.floor(i / k) === r));
    [...matrices[1].children].forEach((el, i) => el.classList.toggle('hit', i % n === c));
    [...matrices[2].children].forEach(el => { el.classList.toggle('hit', el === b); el.setAttribute('aria-pressed', el === b); });
    root.querySelector('output').innerHTML = renderToyFormula(r, c, terms);
    examples.set(id, { row: r, col: c, open: true });
    return;
  }

  const rp = e.target.closest('button[data-rope-pair], button[data-rope-pos]');
  if (rp) {
    const isPair = rp.dataset.ropePair !== undefined;
    const id = isPair ? rp.dataset.ropePair : rp.dataset.ropePos;
    const cur = ropeStates.get(id) || { pair: 2, pos: 2, open: true };
    if (isPair) cur.pair = Number(rp.dataset.idx);
    else cur.pos = Number(rp.dataset.idx);
    cur.open = true;
    ropeStates.set(id, cur);
    const root = rp.closest('.rope-demo');
    const rows = root.querySelectorAll('.resamp-cells');
    [...rows[0].children].forEach((el, i) => { el.classList.toggle('hit', i === cur.pair); el.setAttribute('aria-pressed', String(i === cur.pair)); });
    [...rows[1].children].forEach((el, i) => { el.classList.toggle('hit', i === cur.pos); el.setAttribute('aria-pressed', String(i === cur.pos)); });
    root.querySelector('output').innerHTML = ropeTraceHtml(ropeCompute(ROPE_PAIRS[cur.pair].idx, ROPE_POS[cur.pos]));
    return;
  }

  const gq = e.target.closest('button[data-gqa-head], button[data-gqa-key]');
  if (gq) {
    const isHead = gq.dataset.gqaHead !== undefined;
    const id = isHead ? gq.dataset.gqaHead : gq.dataset.gqaKey;
    const cur = gqaStates.get(id) || { head: 0, key: 2, open: true };
    if (isHead) cur.head = Number(gq.dataset.idx);
    else cur.key = Number(gq.dataset.idx);
    cur.open = true;
    gqaStates.set(id, cur);
    const d = gqaCompute(cur.head, cur.key);
    const root = gq.closest('.gqa-demo');
    const rows = root.querySelectorAll('.resamp-cells');
    [...rows[0].children].forEach((el, i) => { el.classList.toggle('hit', i === cur.head); el.setAttribute('aria-pressed', String(i === cur.head)); });
    [...rows[1].children].forEach((el, i) => el.classList.toggle('hit', GQA_HEADS[i].g === d.head.g));
    [...rows[2].children].forEach((el, i) => {
      el.textContent = GQA_TOKS[i] + ' · ' + (d.probs[i] * 100).toFixed(0) + '%';
      el.classList.toggle('hit', i === cur.key);
      el.setAttribute('aria-pressed', String(i === cur.key));
    });
    root.querySelector('output').innerHTML = gqaTraceHtml(d);
    return;
  }

  const sw = e.target.closest('button[data-swiglu-cell]');
  if (sw) {
    const id = sw.dataset.swigluCell, idx = Number(sw.dataset.idx);
    const d = swigluCompute();
    const root = sw.closest('.swiglu-demo');
    const rows = root.querySelectorAll('.resamp-cells');
    [...rows[0].children].forEach((el, i) => el.classList.toggle('hit', i === idx));
    [...rows[1].children].forEach((el, i) => el.classList.toggle('hit', i === idx));
    [...rows[2].children].forEach((el, i) => { el.classList.toggle('hit', i === idx); el.setAttribute('aria-pressed', String(i === idx)); });
    root.querySelector('output').innerHTML = swigluTraceHtml(idx, d);
    swigluStates.set(id, { idx, open: true });
  }
});
