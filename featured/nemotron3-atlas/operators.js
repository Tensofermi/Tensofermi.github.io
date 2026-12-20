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
  ids: section('Tokenisation and integer ids', 'modeling_nemotron_h.py#L1434', [
    op('Encode the input sequence', 'text → int[B, S]', 'Vocabulary of 131,072; bos = 1, eos = 2, pad = 0.')
  ]),
  lookup: section('Vocabulary lookup', 'modeling_nemotron_h.py#L1381', [
    op('Read embedding rows', '[B, S] → [B, S, 4096]', 'Separate embedding table (tie_word_embeddings = false), 4,096 dims per row.')
  ]),

  // Shared Single-Operator Block Wrapper
  preNorm: section('Pre-RMSNorm', 'modeling_nemotron_h.py#L760', [
    rms('Pre-sub-layer RMSNorm', 'H', 4096)
  ]),
  resAdd: section('Residual add, single stream', 'modeling_nemotron_h.py#L839', [
    op('Residual add, single stream', '[T, 4096] + [T, 4096] → [T, 4096]', 'Each Nemotron-H layer holds just 1 operator (M / * / E), whose output is added straight back to the single residual stream H.')
  ]),

  // Mamba-2 SSM (M, 40 layers)
  mambaProj: section('Input projection and causal conv', 'modeling_nemotron_h.py#L478', [
    mm('Joint input projection in_proj', 'X', 'T', 4096, 'Win', 18560, 'Zin', 'Produces the gate z (8,192), the conv channels xBC (10,240) and the 128-head time step dt (128) in one projection.'),
    op('Split z, xBC and the step dt', '[T, 18560] → 8192 + 10240 + 128'),
    op('Causal depth-wise conv and SiLU', '[T, 10240] → x:[128,64], B/C:[8,128]')
  ]),
  mambaDisc: section('Time-step discretisation and decay gate', 'modeling_nemotron_h.py#L594', [
    op('Time-step discretisation and decay gate', 'dA:[T, 128], dB:[T, 128, 128]')
  ]),
  mambaScan: section('Selective state recurrence and read-out', 'modeling_nemotron_h.py#L615', [
    op('Selective state recurrence and read-out', 'S_t: constant [128, 64, 128] (4.00 MiB FP32)', 'A constant 128×64×128 FP32 state per layer; the 40 M layers hold 160 MiB of SSM + 3.12 MiB of conv in total.')
  ]),
  mambaOut: section('Grouped gated normalisation and projection back', 'modeling_nemotron_h.py#L301', [
    op('Grouped gated RMSNorm', '[T, 8192] → [T, 8192]'),
    mm('Mamba output projection out_proj', 'Ygn', 'T', 8192, 'Wout', 4096, 'Y', 'Maps 8,192 dims (expand = 2) back to the hidden width of 4,096.')
  ]),

  // Sparse NoPE 16:1 GQA Attention (*, 8 layers)
  attnQkv: section('16:1 GQA projection (NoPE)', 'modeling_nemotron_h.py#L1154', [
    mm('Query projection q_proj', 'X', 'T', 4096, 'Wq', 4096, 'Q', '32 query heads × 128 dims = 4,096, no bias.'),
    mm('Key projection k_proj', 'X', 'T', 4096, 'Wk', 256, 'K', 'Only 2 KV heads × 128 dims = 256, greatly shrinking the KV cache.'),
    mm('Value projection v_proj', 'X', 'T', 4096, 'Wv', 256, 'V', 'Symmetric with K; one layer’s BF16 KV totals only 1.0 KiB/token.'),
    op('Split out 32 Q heads and 2 KV heads (NoPE)', 'Q:[32,S,128], K/V:[2,S,128]', 'There is no RoPE in NemotronHAttention.forward; position comes implicitly from the surrounding Mamba-2 layers.')
  ]),
  attnScore: section('Group broadcast and causal scaled attention', 'modeling_nemotron_h.py#L1091', [
    op('16:1 KV group broadcast', '[2, S, 128] → [32, S, 128]', 'repeat_kv shares each group’s K and V with 16 query heads (16:1 GQA).'),
    mm('Query–key dot-product scores', 'Q', 'S', 128, 'Krepᵀ', 'S', 'S', 'Each of the 32 heads computes its own global causal similarity matrix.'),
    op('Causal scaled softmax', '[32, S, S] → [32, S, S]'),
    mm('Read values by weight', 'P', 'S', 'S', 'Vrep', 128, 'O', 'Weighted aggregation of the exact keys and values over 256K–1M of history.')
  ]),
  attnOut: section('Concatenate heads and project out', 'modeling_nemotron_h.py#L1186', [
    mm('Attention output projection o_proj', 'concat(O)', 'T', 4096, 'Wo', 4096, 'Y', 'Concatenates 32 × 128 = 4,096 dims and projects linearly back to the residual stream.')
  ]),

  // LatentMoE (E, 40 layers)
  moeRoute: section('512-expert sigmoid router', 'modeling_nemotron_h.py#L1044', [
    mm('FP32 routing linear scores', 'X', 'T', 4096, 'Wrouter', 512, 'Lroute', 'Scored exactly in FP32 on the full 4,096-dim input before compression, so the latent space does not lose routing information.'),
    op('Sigmoid scoring and biased Top-22', '[T, 512] → Top-22 indices and ×5.0 weights')
  ]),
  moeDown: section('4× down-projection into the latent space', 'modeling_nemotron_h.py#L958', [
    mm('Hidden width down to the latent space fc1_latent_proj', 'X', 'T', 4096, 'Wfc1', 1024, 'Xlat', 'Compresses the width 4× (4,096 → 1,024), shrinking the parameters and memory bandwidth of the 512 experts by 4× as well.')
  ]),
  moeExperts: section('22 selected latent experts (ReLU²)', 'modeling_nemotron_h.py#L925', [
    op('Gather latent rows per expert', '[T, 1024] → [N, 1024] per expert'),
    mm('Latent expert up-projection up_proj', 'Xe', 'N', 1024, 'WupE', 2688, 'Ue', 'A non-gated 2-matrix MLP: each expert has only up_proj + down_proj (5.51M parameters).'),
    op('Latent ReLU² activation', '[N, 2688] → [N, 2688]', 'Squared ReLU = max(0, x)², naturally very sparse, with no gate matrix needed.', [tex`u=(-1.5,0.5,2.0)\Rightarrow \operatorname{ReLU}^2(u)=(0,0.25,4.0)`]),
    mm('Latent expert down-projection down_proj', 'Ae', 'N', 2688, 'WdnE', 1024, 'Ye', 'Projects the expert output back within the 1,024-dim latent space.'),
    op('Weighted merge in latent space', 'The 22 expert outputs added by weight → [T, 1024]')
  ]),
  moeShared: section('1 full-width shared expert (ReLU²)', 'modeling_nemotron_h.py#L881', [
    mm('Shared expert up-projection up_proj', 'X', 'T', 4096, 'WupS', 5376, 'Us', 'Acts directly on the uncompressed 4,096-dim input residuals, keeping full channel capacity.'),
    op('Shared expert ReLU² activation', '[T, 5376] → [T, 5376]', 'Also uses the non-gated squared ReLU (mlp_hidden_act = "relu2").'),
    mm('Shared expert down-projection down_proj', 'As', 'T', 5376, 'WdnS', 4096, 'Yshared', 'Maps back to 4,096 dims and merges with the routed branch.')
  ]),
  moeUp: section('Latent up-projection and branch merge', 'modeling_nemotron_h.py#L960', [
    mm('Latent space back to the hidden width fc2_latent_proj', 'Ylat', 'T', 1024, 'Wfc2', 4096, 'Yrouted', 'Projects the 1,024-dim merged routed result linearly back to 4,096 dims.'),
    op('Merge routed and shared branches', '[T, 4096] + [T, 4096] → [T, 4096]')
  ]),

  // Output Head
  finalNorm: section('Final norm and last position', 'modeling_nemotron_h.py#L1497', [
    rms('Final RMSNorm (norm_f)', 'H', 4096),
    op('Take the last position', '[B, S, 4096] → [B, 4096]', 'Training computes cross-entropy at every position; generation needs only the last position’s vector (num_logits_to_keep = 1).')
  ]),
  logits: section('Vocabulary projection lm_head', 'modeling_nemotron_h.py#L1731', [
    mm('Project onto the 131,072-entry vocabulary', 'Xlast', 'B', 4096, 'Wlmᵀ', 131072, 'logits', 'Untied output head, vocabulary logits in FP32.')
  ]),
  sample: section('Pick the next token', 'modeling_nemotron_h.py#L1731', [
    op('Sample, or take the argmax id', '[B, 131072] → int[B]', 'Officially recommended default sampling: temperature = 1.0, top_p = 0.95.')
  ]),

  // MTP auxiliary speculative head
  mtpHead: section('MTP multi-token speculative head (*E)', 'config.json#L37', [
    op('MTP speculative draft block (*E)', '1 layer × (*E) → speculative vocabulary logits')
  ])
};

const NEMOTRON_HF_SHA = window.atlasPinnedSha('nemotron3');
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
    '<div><span>① Discrete decay dA·S_{t-1}</span><code>dA = exp(' + d.dt.toFixed(2) + ' × ' + d.A.toFixed(2) + ') = ' + d.dA.toFixed(4) + ' ⇒ dA·S_{t-1}[' + (p + 1) + ',' + (n + 1) + '] = ' + d.dA.toFixed(4) + ' × ' + par(d.Sprev[p][n], 2) + ' = <b>' + d.Sdec[p][n].toFixed(4) + '</b></code></div>' +
    '<div><span>② Write the outer product dt·B_t⊗x_t</span><code>dBx[' + (p + 1) + ',' + (n + 1) + '] = ' + d.dt.toFixed(2) + ' × ' + d.B[n].toFixed(2) + ' × ' + par(d.x[p], 2) + ' = ' + d.dBx[p][n].toFixed(4) + ' ⇒ S_t[' + (p + 1) + ',' + (n + 1) + '] = <b>' + d.Snew[p][n].toFixed(4) + '</b></code></div>' +
    '<div><span>③ Read out C_t·S_t + D·x_t</span><code>y_t[' + (p + 1) + '] = (' + d.Snew[p][0].toFixed(4) + '×' + d.C[0].toFixed(2) + ' + ' + par(d.Snew[p][1], 4) + '×' + d.C[1].toFixed(2) + ') + ' + d.D.toFixed(1) + '×' + par(d.x[p], 2) + ' = ' + d.ySsm[p].toFixed(4) + ' + ' + par(d.D * d.x[p], 2) + ' = <b>' + d.yTot[p].toFixed(4) + '</b></code></div>' +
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
        ? '<button type="button" data-mamba-cell="' + id + '" data-p="' + i + '" data-n="' + j + '" aria-label="New state row ' + (i + 1) + ', state dim ' + (j + 1) + '" aria-pressed="' + mark(i, j) + '"' + cls + '>' + fmtSign(v, 3) + '</button>'
        : '<span' + cls + '>' + fmtSign(v, 3) + '</span>';
    }).join('')).join('') + '</div></div>';

  return '<details class="demo kda-demo" data-mamba-demo="' + id + '"' + (cur.open ? ' open' : '') + '>' +
    '<summary>Step through the Mamba-2 state recurrence (pick any element of S_t)</summary>' +
    '<div class="example">' +
      '<p>A reduced single-head example (head_dim = 2, state_size = 2; dt = 0.40, A = −0.50 ⇒ dA = 0.8187, B = [0.60, 0.40], C = [0.50, 0.90], D = 1.0): click any cell (p, n) of <b>S_t</b> on the right to trace the old-state decay, the dt·B⊗x outer-product write and the C·S_t + D·x read-out.</p>' +
      '<div class="sampleflow">' +
        vec('Input x_t', d.x, 'lhs', cur.p) +
        mat('Old state S_{t-1}', d.Sprev, 'lhs', (i, j) => i === cur.p && j === cur.n, false) +
        '<span>→</span>' +
        mat('Outer product dt·B⊗x', d.dBx, 'rhs', (i, j) => i === cur.p && j === cur.n, false) +
        '<span>→</span>' +
        mat('New state S_t', d.Snew, 'res', (i, j) => i === cur.p && j === cur.n, true) +
        '<span>→</span>' +
        vec('Output y_t', d.yTot, 'rhs', cur.p) +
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
    ? 'In the Top-2 (selected after the bias reverses the ranking) · normalised weight w_' + idx + ' = ' + ex.prob.toFixed(4) + ' × 5.0 = <b>' + ex.weight.toFixed(4) + '</b>'
    : 'Not in the Top-2 (skipped: no compute, no memory traffic)';
  return '<div class="widget-trace">' +
    '<div><span>① Routing and bias correction</span><code>E' + idx + ': σ(' + ex.logit.toFixed(1) + ') = ' + ex.score.toFixed(4) + '; with bias ' + fmtSign(ex.bias, 2) + ' ⇒ selection score ' + ex.choice.toFixed(4) + ' (' + status + ')</code></div>' +
    '<div><span>② Latent ReLU²</span><code>u = z_lat·W_up = [' + ex.u.map(v => v.toFixed(2)).join(', ') + '] ⇒ max(0, u)² = <b>[' + ex.a.map(v => v.toFixed(4)).join(', ') + ']</b> (negatives zeroed, positives squared)</code></div>' +
    '<div><span>③ Latent projection back and merge</span><code>Y_E' + idx + ' = ' + vec2(ex.out) + ' | Top-2 weighted merge Y_lat = w₀·Y_E0 + w₂·Y_E2 = <b>' + vec2(d.yLat) + '</b> (then fc2 projects back to 4,096 dims)</code></div>' +
  '</div>';
}

function resampleDemo(id) {
  const d = moeCompute();
  const cur = moeDemoStates.get(id) || { idx: 0, open: false };
  return '<details class="demo resample-demo" data-moe-demo="' + id + '"' + (cur.open ? ' open' : '') + '>' +
    '<summary>Step through LatentMoE routing and ReLU² (pick E0–E3)</summary>' +
    '<div class="example">' +
      '<p>A reduced 4-expert, Top-2 example (the 4,096→1,024 latent down-projection cuts expert weights and memory bandwidth 4×; z_lat = [1.0, −0.5], routed_scaling_factor = 5.0): click any expert <b>E0–E3</b> to compare the raw sigmoid score with the bias-balanced selection and the sparse ReLU² activation.</p>' +
      '<div class="resamp-grid">' +
        '<div class="resamp-row"><span class="resamp-lbl">Expert choice</span><div class="resamp-cells res">' +
          d.experts.map(ex => '<button type="button" data-moe-pick="' + id + '" data-idx="' + ex.e + '" aria-pressed="' + (ex.e === cur.idx) + '" class="' + (ex.e === cur.idx ? 'hit' : '') + '">E' + ex.e + (ex.selected ? ' ★' : '') + '</button>').join('') +
        '</div></div>' +
        '<div class="resamp-row"><span class="resamp-lbl">Sigmoid s</span><div class="resamp-cells lhs">' +
          d.experts.map(ex => '<span class="' + (ex.e === cur.idx ? 'hit' : '') + '">' + ex.score.toFixed(4) + '</span>').join('') +
        '</div></div>' +
        '<div class="resamp-row"><span class="resamp-lbl">Selection s + b</span><div class="resamp-cells rhs">' +
          d.experts.map(ex => '<span class="' + (ex.selected ? 'hit' : '') + '">' + ex.choice.toFixed(4) + '</span>').join('') +
        '</div></div>' +
        '<div class="resamp-row"><span class="resamp-lbl">×5.0 weight w</span><div class="resamp-cells res">' +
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
