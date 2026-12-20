// Qwen4-35B-A3B operator graph definitions & two Python-verified interactive widgets.
// Grounded in huggingface/transformers @ c7dbc44b01662fbf53f9e39bd0ab1902f3e4a20c & Qwen/Qwen4-35B-A3B @ 849378c8.
const mm = (name, a, m, k, b, n, out, note = '') => ({
  name, factors: [a, m, k, b, n, out], note
});
const section = (title, source, ops) => ({
  title, source, ops: ops.flat().flatMap(o => [o, ...(afterProduct[o.name] || [])])
});

const swigluBody = (inSym, outSym, interDim) => [
  mm('Gate projection', inSym, 'N', 2048, 'W1', interDim, 'G', 'Gate-branch projection (no bias).'),
  mm('Up projection', inSym, 'N', 2048, 'W3', interDim, 'U', 'Content-branch projection (no bias).'),
  { ...op('SwiGLU gated activation', '[N, ' + interDim + '] ⊙ [N, ' + interDim + '] → [N, ' + interDim + ']', 'SwiGLU element-wise gated activation: SiLU(G) ⊙ U.'), example: [tex`G=(2,-1),\,U=(1.5,2)\Rightarrow F\approx(2.642,-0.538)`] },
  mm('Down projection', 'F', 'N', interDim, 'W2', 2048, outSym, 'Maps back to the 2,048-dim hidden space.')
];

const book = {
  ids: section('Tokenisation and integer ids', 'modeling_qwen4_moe.py#L2345', [
    op('Encode the input sequence', 'text → int[B, S]', 'Vocabulary of 248,320, including the image/video media placeholder ids (248056 / 248057).')
  ]),
  lookup: section('Vocabulary lookup', 'modeling_qwen4_moe.py#L1587', [
    op('Read embedding rows', '[B, S] → [B, S, 2048]', 'Separate, untied embedding table; the raw integer ids are also passed to L01 (layer 2) for the N-gram PLE.')
  ]),
  vpatch: section('2×16×16 spatio-temporal patches and position interpolation', 'modeling_qwen4_moe.py#L1790', [
    op('Unfold 2×16×16 spatio-temporal patches', '[P, 3, 2, 16, 16] → [P, 1536]'),
    mm('Conv3d spatio-temporal projection', 'patch', 'P', 1536, 'Wpatch', 1152, 'Xvis', 'A biased 3D convolution maps 1,536-dim pixel blocks to the 1,152-dim vision width.'),
    op('Bilinearly interpolated 2D position embedding', '[P, 1152] + [P, 1152] → [P, 1152]', 'Bilinearly resamples the learned 48×48 (2,304) position grid to the current image resolution (L2000).')
  ]),
  vit: section('Native ViT blocks × 27', 'modeling_qwen4_moe.py#L1847', [
    op('Vision block pre-LayerNorm', '[P, 1152] → [P, 1152]'),
    mm('Fused QKV projection', 'Xvn', 'P', 1152, 'Wqkv', 3456, 'QKV', '16 heads × 72 dims × 3 = 3,456 (with bias).'),
    op('Split QKV and apply axial 2D RoPE', '[P, 3456] → 3 × [P, 16, 72]'),
    mm('Per-head vision scores', 'Qh', 'P', 72, 'Khᵀ', 'P', 'S', 'The 16 vision heads run fully bidirectional attention over variable-length image/video blocks (cu_seqlens).'),
    op('Vision attention softmax', '[16, P, P] → [16, P, P]'),
    mm('Per-head read of vision values', 'softmax(S/√72)', 'P', 'P', 'Vh', 72, 'Oh'),
    mm('Vision multi-head output projection', 'concat(Oh)', 'P', 1152, 'Wo', 1152, 'Y', 'Maps back to 1,152 dims, followed by the residual and a 4,304-wide GELU-tanh MLP (27 layers in all).')
  ]),
  vmerge: section('PatchMerger (2×2 merge)', 'modeling_qwen4_moe.py#L1805', [
    op('2×2 spatial merge', '[P, 1152] → [P′, 4608]', 'First LayerNorm(1152) on each patch, then 2×2 neighbours are joined into 4,608 dims.'),
    mm('Vision projector, layer 1', 'U', 'P′', 4608, 'W1', 4608, 'A'),
    mm('Vision projector, layer 2', 'F', 'P′', 4608, 'W2', 2048, 'Y', 'Projected to the language trunk width of 2,048.')
  ]),
  merge: section('Write into multimodal slots', 'modeling_qwen4_moe.py#L2372', [
    op('Replace the image and video placeholders', '[P′, 2048] → [B, S, 2048]', 'Writes the aligned vision vectors into the media placeholders with masked_scatter.')
  ]),
  mrope: section('3D interleaved partial M-RoPE', 'modeling_qwen4_moe.py#L1083', [
    op('Interleaved 64-dim 3D M-RoPE', '[3, B, S] → cos, sin:[B, S, 64]', 'In the 256-dim QSA heads only the first 64 dims rotate (rope_theta = 10⁷); text positions have equal coordinates on the three axes, vision uses the (T,H,W) grid.')
  ]),
  hcExpand: section('Expand into 4 residual streams', 'modeling_qwen4_moe.py#L1662', [
    op('Copy into 4 parallel residual streams', '[B, S, 2048] → [B, S, 8192]', 'Repeats the channels 4 times to build the 4-stream parallel bus through all 40 layers.')
  ]),

  // 4-Stream Gated Residual
  hcRead: section('4-stream gated read and write weights', 'modeling_qwen4_moe.py#L1509', [
    rms('4-stream grouped zero-centred RMSNorm', 'H', 2048, 'T', tex`\widehat H`, { grouped: true, outPort: 'Hnorm' }),
    op('Low-rank SiLU down-projection', '[T, 8192] → [T, 256]', 'First divides by hc_count = 4, then SiLU squashes into the 256-dim low-rank bottleneck (L1510).'),
    op('Per-channel mixing gates and a 4-stream mean read-out', '[T, 256] → [T, 4, 2048] → [T, 2048]'),
    mm('Write-gate linear projection', 'Hnorm', 'T', 8192, 'WinjHC', 4, 'Jhc', 'Predicts each stream’s scalar write-gate logit from the normalised 4 streams.'),
    { ...op('Produce 4-stream scalar write gates', '[T, 4] → [T, 4]', 'Mapped into (0, 2) by 2·σ(J_hc / 4), initially about 1 (L1518).'), example: [tex`J_{\mathrm{hc}}=(4,0,-4,2)\Rightarrow g\approx(1.462,1.000,0.538,1.245)`] }
  ]),
  hcWrite: section('4-stream gated residual write-back', 'modeling_qwen4_moe.py#L1564', [
    op('Write back into the 4 residual streams with the scalar gates', '[T, 4, 2048] + [T, 4] × [T, 2048] → [T, 4, 2048]', 'Each stream absorbs the sub-layer output Y with its own scalar weight g_{tc} (L1564–1565).')
  ]),

  // Layer 2 (L01) N-gram PLE
  pleHash: section('16-head n-gram prime-hash lookup', 'modeling_qwen4_moe.py#L891', [
    op('Extract 2-gram and 3-gram windows within the segment', 'int[B, S] → 3 × int[B, S]', 'Isolates document boundaries at eos_token_id = 248044 and builds a sliding window of the last 3 tokens.'),
    op('16-head SplitMix64 prime hashing', '3 × int[B, S] → int[B, S, 16]', '8 2-gram heads + 8 3-gram heads, each modulo a different prime of order 10⁷ (from 10,000,019).'),
    op('Look up the 20.48B hash table and concatenate 16 heads', 'int[B, S, 16] → [B, S, 2048]', 'The whole table is 160,003,584 × 128 ≈ 20.48B parameters (CPU/host-memory offload supported by default, no GPU memory).')
  ]),
  pleInject: section('Gated stream injection and dilated short conv', 'modeling_qwen4_moe.py#L978', [
    mm('PLE 4-stream key projection', 'Eple', 'T', 2048, 'WkPle', 8192, 'KpleRaw', 'Projects a 2,048-dim key vector for each of the 4 residual streams.'),
    rms('Grouped RMSNorm of the PLE keys', 'KpleRaw', 2048, 'T', tex`K_{\mathrm{ple}}`, { grouped: true, outPort: 'Kple' }),
    mm('PLE shared value projection', 'Eple', 'T', 2048, 'WvPle', 2048, 'Vple', 'The 4 streams share the same 2,048-dim phrase value vector.'),
    rms('Grouped RMSNorm of the 4-stream hidden queries', 'H', 2048, 'T', tex`Q_{\mathrm{ple}}`, { grouped: true, outPort: 'Qple' }),
    op('Signed-sqrt stream gate', '[T, 4, 2048] → [T, 4, 2048]'),
    op('Dilated short conv, injected into 4 streams', '[T, 8192] → [T, 8192]')
  ]),

  // Gated DeltaNet (30 linear_attention layers)
  gdnQkv: section('Gated DeltaNet projection and short conv', 'modeling_qwen4_moe.py#L526', [
    mm('Fused QKV projection', 'X', 'T', 2048, 'WqkvGDN', 8192, 'QKVgdn', 'Joint Q (2,048) + K (2,048) + V (4,096) projection (no bias).'),
    op('Causal short conv and SiLU split', '[T, 8192] → Q:[16,128], K:[16,128], V:[32,128]'),
    op('Group-reuse Q/K, L2-normalise and scale', 'Q, K:[T, 16, 128] → [T, 32, 128]', 'L2 normalisation in FP32, and Q divided by √128 (L416–420).')
  ]),
  gdnGate: section('Per-head forget gate α and step β', 'modeling_qwen4_moe.py#L559', [
    mm('Step projection β', 'X', 'T', 2048, 'WbGDN', 32, 'B', 'Predicts the write-step logits of the 32 V heads.'),
    mm('Decay-gate projection a', 'X', 'T', 2048, 'WaGDN', 32, 'Agate', 'Predicts the scalar decay logits of the 32 V heads.'),
    op('Per-head forget gate and update step', 'α:[T, 32], β:[T, 32]')
  ]),
  gdnRec: section('Gated delta-rule state recurrence', 'modeling_qwen4_moe.py#L435', [
    op('Gated delta-rule state recurrence', 'S_t: constant [32, 128, 128] per layer (2.0 MiB FP32)', 'Prefill uses a parallel chunked UT transform over 64-token chunks; decode uses the single-step O(1) recurrence.')
  ]),
  gdnOut: section('Gated RMSNorm and output projection', 'modeling_qwen4_moe.py#L644', [
    mm('Output-gate projection z', 'X', 'T', 2048, 'WzGDN', 4096, 'Zgate', 'Produces the 32 × 128-dim output-gate tensor.'),
    op('Per-head RMSNorm and sigmoid gate', '[T, 32, 128] ⊙ [T, 32, 128] → [T, 4096]', 'output_gate_type = "sigmoid" (L496, L118).'),
    mm('DeltaNet output projection', 'Og', 'T', 4096, 'Wo', 2048, 'Y')
  ]),

  // Qwen Sparse Attention (10 full_attention layers)
  qsaQkv: section('QSA projection, QK-norm and partial M-RoPE', 'modeling_qwen4_moe.py#L1439', [
    mm('Joint projection of the query Q and the output gate', 'X', 'T', 2048, 'WqQSA', 8192, 'QG', 'Outputs the 16×256-dim Q and the 16×256-dim output gate G at once.'),
    op('Split the query Q and the output gate G', '[T, 8192] → Q:[T, 16, 256], G:[T, 4096]'),
    mm('2-head key projection K', 'X', 'T', 2048, 'WkQSA', 512, 'K0', '16:2 GQA: only 2 KV heads of 256 dims.'),
    mm('2-head value projection V', 'X', 'T', 2048, 'WvQSA', 512, 'V0', 'Together with K, a BF16 KV cache of 2.0 KiB/tok per layer.'),
    op('Per-head QK-norm and partial M-RoPE', 'Q:[T, 16, 256], K:[T, 2, 256]')
  ]),
  qsaIndex: section('QSA compressed-block sparse indexer', 'modeling_qwen4_moe.py#L1345', [
    mm('Indexer MQA joint projection', 'X', 'T', 2048, 'Widx', 640, 'QKidx', '4 Q heads + 1 shared K head × 128 dims = 640 dims.'),
    op('Indexer MQA split and 4-token block compression', '[T, 640] → Q_idx:[4,128], K_blk:[⌊T/4⌋,128]'),
    op('4-head ReLU block scoring and Top-512 selection', '→ sparse index set I_t (≤ 2,048 + 3 positions)')
  ]),
  qsaAttn: section('Sparse GQA causal attention', 'modeling_qwen4_moe.py#L1462', [
    mm('Sparse scaled Q·Kᵀ scores', 'Qrot', 'T', 256, 'Krotᵀ', 'T', 'S', 'Each group of 8 Q heads shares 1 KV head; only the sparse columns chosen by the indexer are kept.'),
    op('Sparse causal mask and softmax', '[16, T, |I_i|] → [16, T, |I_i|]'),
    mm('Read values by sparse weight', 'P', 'T', 'T', 'V0', 256, 'O')
  ]),
  qsaOut: section('QSA gated output projection', 'modeling_qwen4_moe.py#L1486', [
    op('Multiply by the sigmoid output gate', '[T, 4096] ⊙ [T, 4096] → [T, 4096]'),
    mm('QSA output projection', 'Og', 'T', 4096, 'Wo', 2048, 'Y')
  ]),

  // Sparse MoE (all 40 layers)
  moeRoute: section('256-expert softmax router', 'modeling_qwen4_moe.py#L719', [
    mm('Router linear scores', 'X', 'T', 2048, 'Wrouter', 256, 'Lroute', 'The 256 columns are the 256 routed experts.'),
    op('Softmax routing and Top-8 normalisation', '[T, 256] → Top-8 indices and normalised weights')
  ]),
  moeExperts: section('8 selected SwiGLU routed experts', 'modeling_qwen4_moe.py#L698', [
    op('Gather token rows by expert', '[T, 2048] → [N, 2048] per expert'),
    ...swigluBody('Xe', 'Ye', 512),
    op('Weighted sum of the 8 expert outputs', 'The 8 expert outputs added by routing weight → [T, 2048]')
  ]),
  moeShared: section('1 gated shared expert', 'modeling_qwen4_moe.py#L743', [
    ...swigluBody('X', 'Y', 512),
    mm('Shared-expert gate projection', 'X', 'T', 2048, 'WshGate', 1, 'Lsh', 'Predicts 1 scalar gate for the shared branch per token.'),
    op('Apply the shared expert’s sigmoid scalar gate', '[T, 1] × [T, 2048] → [T, 2048]')
  ]),
  moeJoin: section('Merge routed and shared branches', 'modeling_qwen4_moe.py#L745', [
    op('Merge routed and shared branches', '[T, 2048] + [T, 2048] → [T, 2048]')
  ]),

  // Output Head & Hybrid MTP
  outCollapse: section('Final 4-stream collapse and read-out', 'modeling_qwen4_moe.py#L1675', [
    rms('4-stream grouped zero-centred RMSNorm', 'H', 2048, 'T', tex`\widehat H`, { grouped: true, outPort: 'Hnorm' }),
    op('Low-rank SiLU down-projection', '[T, 8192] → [T, 256]', 'The final hyper_connection_mixer (use_combine = False) merges the 4 streams into one.'),
    op('Per-channel mixing gates and a 4-stream mean read-out', '[T, 256] → [T, 2048]'),
    op('Take the last position', '[B, S, 2048] → [B, 2048]')
  ]),
  logits: section('Vocabulary projection', 'modeling_qwen4_moe.py#L2697', [
    mm('Project onto the 248,320-entry vocabulary', 'Xlast', 'B', 2048, 'Wlmᵀ', 248320, 'logits', 'Separate, untied lm_head weight matrix.')
  ]),
  sample: section('Pick the next token', 'modeling_qwen4_moe.py#L2697', [
    op('Sample, or take the argmax id', '[B, 248320] → int[B]')
  ]),
  mtp: section('1-layer full-attention hybrid MTP head', 'config.json#L79', [
    op('1-layer full-attention hybrid MTP prediction', '[T, 2048] → multi-step draft logits [T, 248320]')
  ])
};

const QWEN4_TRANSFORMERS_SHA = window.atlasPinnedSha('qwen4');
const QWEN4_HF_SHA = window.atlasPinnedSha('qwen4', 'hf');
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
        ? '<button type="button" data-cell="' + id + '" data-r="' + i + '" data-c="' + j + '" aria-label="Output row ' + (i + 1) + ', column ' + (j + 1) + ' " aria-pressed="' + mark(i, j) + '"' + cls + '>' + x + '</button>'
        : '<span' + cls + '>' + x + '</span>';
    }).join('')).join('') + '</div></div>';
  const selected = left[value.row].map((x, i) => [x, right[i][value.col]]);
  return '<details class="demo" data-demo="' + id + '"' + (value.open ? ' open' : '') + '><summary>Compute one output element by hand</summary><div class="example"><p>Small worked example · pick an output element to see the row and column it comes from.</p><div class="sampleflow">' +
    matrix('Left matrix', left, 'lhs', i => i === value.row, false) + '<span>×</span>' +
    matrix('Right matrix', right, 'rhs', (_, j) => j === value.col, false) + '<span>=</span>' +
    matrix('Output', product, 'res', (i, j) => i === value.row && j === value.col, true) +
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
    '<div><span>① Per-head scalar decay</span><code>S̃[' + (r + 1) + ',' + (c + 1) + '] = α · S_{t-1}[' + (r + 1) + ',' + (c + 1) + '] = ' + d.alpha.toFixed(2) + ' × ' + f(d.Sprev[r][c]) + ' = <b>' + d.Sdec[r][c].toFixed(4) + '</b></code></div>' +
    '<div><span>② Key query and scaled residual</span><code>v̂' + (c + 1) + ' = ' + d.Sdec[0][c].toFixed(2) + '·' + d.k[0].toFixed(1) + ' + ' + d.Sdec[1][c].toFixed(2) + '·' + d.k[1].toFixed(1) + ' = ' + d.vhat[c].toFixed(3) + ' ⇒ δ' + (c + 1) + ' = ' + d.beta.toFixed(1) + '×(' + f(d.v[c]) + ' − ' + f(d.vhat[c]) + ') = <b>' + d.delta[c].toFixed(3) + '</b></code></div>' +
    '<div><span>③ Outer-product write of the new state</span><code>S_t[' + (r + 1) + ',' + (c + 1) + '] = ' + f(d.Sdec[r][c]) + ' + k' + (r + 1) + '·δ' + (c + 1) + ' = ' + f(d.Sdec[r][c]) + ' + ' + d.k[r].toFixed(1) + ' × ' + f(d.delta[c]) + ' = <b>' + d.Snew[r][c].toFixed(4) + '</b></code></div>' +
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
        ? '<button type="button" data-gdn-cell="' + id + '" data-r="' + i + '" data-c="' + j + '" aria-label="New state row ' + (i + 1) + ', column ' + (j + 1) + ' " aria-pressed="' + mark(i, j) + '"' + cls + '>' + fmtNum(x) + '</button>'
        : '<span' + cls + '>' + fmtNum(x) + '</span>';
    }).join('')).join('') + '</div></div>';
  return '<details class="demo kda-demo" data-gdn-demo="' + id + '"' + (cur.open ? ' open' : '') + '>' +
    '<summary>Work out the Gated DeltaNet state by hand (pick an S_t cell to follow the recurrence)</summary>' +
    '<div class="example">' +
      '<p>A 2×2 reduced example (scalar forget α = 0.80, step β = 0.50, k = [0.6, 0.8], v = [1.0, −0.4]): click any cell of the new state <b>S_t</b> on the right to trace the three steps: scalar decay, key prediction error and outer-product overwrite.</p>' +
      '<div class="sampleflow">' +
        scalarBox('scalar α', d.alpha) +
        mat('Old state S_{t-1}', d.Sprev, 'lhs', (_, j) => j === cur.col, false) +
        '<span>→</span>' +
        mat('Decayed S̃', d.Sdec, 'rhs', (_, j) => j === cur.col, false) +
        '<span>→</span>' +
        mat('New state S_t', d.Snew, 'res', (i, j) => i === cur.row && j === cur.col, true) +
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
    { name: 'block B0 (t0–3)', dots: [2.4, -0.6, 1.2, 0.8] },
    { name: 'block B1 (t4–7)', dots: [-0.5, 0.4, -1.0, 0.6] },
    { name: 'block B2 (t8–11)', dots: [1.8, 2.2, 0.6, -0.4] },
    { name: 'block B3 (t12–15)', dots: [0.8, -0.3, 1.0, 0.4] }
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
    '<div><span>① Raw 4-head inner products</span><code>' + r.name + ': ⟨q_h, k̄_b⟩ = [' + r.dots.map(f).join(', ') + ']</code></div>' +
    '<div><span>② ReLU drops negatives, then sum</span><code>ReLU → [' + r.relus.map(x => x.toFixed(1)).join(', ') + '] ⇒ sum = ' + r.sum.toFixed(2) + ' / √4 = <b>' + r.score.toFixed(2) + '</b></code></div>' +
    '<div><span>③ Top-2 sparse selection</span><code>rank <b>' + r.rank + '</b> / 4: ' + (r.selected ? '<b>✓ in the sparse set</b> (expands to 4 physical KV slots; the real model selects Top-512 blocks = 2,048 tok + the current tail block)' : '<b>✗ masked out</b> (main attention skips all 4 tokens of this block)') + '</code></div>' +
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
    '<summary>Work out the sparse indexer’s Top-K block selection by hand (pick a compressed block B0–B3)</summary>' +
    '<div class="example">' +
      '<p>A 4-block reduced example (each block mean-compresses 4 tokens; 4 MQA index heads; reduced head width d_idx = 4 ⇒ /√4 = 2; budget Top-2 blocks): click any compressed block to see its 4-head ReLU scores and the sparse selection.</p>' +
      '<div class="resamp-grid">' +
        rowHtml('Compressed block (click)', 'lhs', d.rows.map(r => 'B' + r.idx + ' (4 tok)'), true, cur.blk) +
        rowHtml('4-head ReLU sum', 'lhs', d.rows.map(r => r.sum.toFixed(1)), false, cur.blk) +
        rowHtml('Block score s_{t,b}', 'rhs', d.rows.map(r => r.score.toFixed(2)), false, cur.blk) +
        rowHtml('Top-2 sparse result', 'res', d.rows.map(r => r.selected ? '✓ selected (#' + r.rank + ')' : '✗ masked'), false, cur.blk) +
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
  const hint = sub ? sub + ' · ' + count + ' steps' : book[key].title + ' · ' + count + ' atomic steps';
  return node(id, theme, () => renderFlow(id + '-dag', key, theme, title, { hideTitle: true }), hint, title);
}

function opChain(id, items, theme) {
  const childIds = items.map((_, i) => id + '-op' + i);
  const allOpen = childIds.length > 1 && childIds.every(cid => state.open.has(cid));
  const bar = childIds.length > 1
    ? '<div class="group-toggle-bar"><button type="button" class="mini-expand" data-expand-group="' + childIds.join(',') + '" data-expand-state="' + (allOpen ? 'open' : 'closed') + '">' + (allOpen ? 'Collapse this group’s formulas' : 'Expand all ' + childIds.length + ' formulas in this group') + '</button></div>'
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
