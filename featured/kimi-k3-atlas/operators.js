// Kimi K3 operator graph definitions grounded in moonshotai/Kimi-K3 official source.
const mm = (name, a, m, k, b, n, out, note = '') => ({
  name, factors: [a, m, k, b, n, out], note
});
const section = (title, source, ops) => ({
  title, source, ops: ops.flat().flatMap(o => [o, ...(afterProduct[o.name] || [])])
});

const expertBody = (inSym, inDim, interDim) => [
  mm('Gate projection', inSym, 'N', inDim, 'W1', interDim, 'G', 'Produces the projection for the gate branch.'),
  mm('Up projection', inSym, 'N', inDim, 'W3', interDim, 'U', 'Produces the projection for the content branch.'),
  op('SiTU-GLU gated activation', '[N, ' + interDim + '] ⊙ [N, ' + interDim + '] → [N, ' + interDim + ']'),
  mm('Down projection', 'F', 'N', interDim, 'W2', inDim, inSym === 'Xe' ? 'Ye' : 'Y', 'Maps the activated features back to the branch width.')
];

const book = {
  ids: section('Tokenisation and integer ids', 'modeling_kimi_linear.py#L1158', [
    op('Encode the input sequence', 'text → int[B, S]', 'Vocabulary of 163,840, including multimodal media placeholders.')
  ]),
  lookup: section('Vocabulary lookup', 'modeling_kimi_linear.py#L1096', [
    op('Read embedding rows', '[B, S] → [B, S, 7168]', 'The embedding table is not tied to the LM head; it is learned separately.')
  ]),
  vpatch: section('14×14 image patches', 'modeling_kimi_k3.py#L286', [
    op('Unfold RGB image patches', '[P, 3, 14, 14] → [P, 588]'),
    mm('Patch linear projection', 'patch', 'P', 588, 'Wpatch', 1024, 'Xvis', 'Bias-free projection to the MoonViT-V2 width of 1,024.')
  ]),
  vit: section('MoonViT blocks × 27', 'modeling_kimi_k3.py#L461', [
    rms('Pre-attention vision normalisation', 'Xvis', 1024, 'P'),
    mm('Fused QKV projection', 'Xvn', 'P', 1024, 'Wqkv', 4608, 'QKV', 'qkv_hidden_size = 1,536 (12 heads × 128), so the fused Q/K/V projection is 3 × 1,536 = 4,608.'),
    op('Add 2D position and split QKV', '[P, 4608] → 3 × [P, 12, 128]'),
    mm('Per-head vision scores', 'Qh', 'P', 128, 'Khᵀ', 'P', 'S', 'Each of the 12 vision heads computes fully bidirectional attention scores between the image patches.'),
    op('Vision attention softmax', '[12, P, P] → [12, P, P]'),
    mm('Per-head read of vision values', 'softmax(S/8)', 'P', 'P', 'Vh', 128, 'Oh'),
    mm('Vision multi-head output projection', 'concat(Oh)', 'P', 1536, 'Wo', 1024, 'Y', 'Concatenates 12 × 128 = 1,536 dims and maps back to the vision trunk width of 1,024 (followed by the residual and MLP2).')
  ]),
  vmerge: section('PatchMergerMLPV2', 'modeling_kimi_k3.py#L783', [
    op('2×2 spatial merge', '[H, W, 1024] → [P′, 4096]', 'Every 2×2 group of neighbouring patches is joined into one 4,096-dim feature row.'),
    mm('Vision projector, layer 1', 'U', 'P′', 4096, 'W1', 4096, 'A'),
    mm('Vision projector, layer 2', 'F', 'P′', 4096, 'W2', 7168, 'Y', 'Aligns to the language trunk’s hidden width of 7,168 and applies a post-RMSNorm.')
  ]),
  merge: section('Write into multimodal slots', 'modeling_kimi_k3.py#L1284', [
    op('Replace the media placeholders', '[P′, 7168] → [B, S, 7168]')
  ]),
  resInit: section('Block AttnRes initialisation', 'modeling_kimi_linear.py#L1190', [
    op('Initialise the block residual pool', 'B^(0): [T, 1, 7168], P^(0): [T, 7168]', 'The initial embedding is written into B as the first past-block anchor; after that a block is archived every 12 layers.')
  ]),

  // AttnRes
  attnres: section('Block AttnRes depth aggregation', 'modeling_kimi_linear.py#L1075', [
    op('Concatenate past blocks and the current block', '[T, M, 7168] + [T, 7168] → [T, M+1, 7168]'),
    op('Normalise each block and score it', '[T, M+1, 7168] → [T, M+1]'),
    op('Depth softmax weighted read-out', '[T, M+1] × [T, M+1, 7168] → [T, 7168]'),
    rms('Pre-sub-layer RMSNorm', 'h', 7168)
  ]),
  resArchive: section('12-layer boundary archive', 'modeling_kimi_linear.py#L995', [
    op('Archive a snapshot of the current block', 'B: [T, M, 7168] → [T, M+1, 7168]', 'Triggered only at L00 / 12 / 24 / 36 / 48 / 60 / 72 / 84: archives the current block and resets the local sum.')
  ]),
  resUpdate: section('Residual accumulation within the block', 'modeling_kimi_linear.py#L1023', [
    op('Accumulate into the current block’s residual', '[T, 7168] + [T, 7168] → [T, 7168]', 'The sub-layer output is added straight to the current block’s local prefix sum P_t.')
  ]),

  // KDA
  kdaQkv: section('KDA projections and short conv', 'modeling_kimi_linear.py#L580', [
    mm('Linear projection Q', 'X', 'T', 7168, 'Wq', 12288, 'Qo'),
    mm('Linear projection K', 'X', 'T', 7168, 'Wk', 12288, 'Ko'),
    mm('Linear projection V', 'X', 'T', 7168, 'Wv', 12288, 'Vo'),
    op('Causal short conv and SiLU', '[T, 12288] → [T, 96, 128]'),
    op('L2 normalisation of Q and K', '[T, 96, 128] → [T, 96, 128]', 'L2 normalisation bounds the spectral radius, keeping the delta recurrence numerically stable.')
  ]),
  kdaGate: section('Channel forget gate and step', 'modeling_kimi_linear.py#L601', [
    mm('Forget gate low-rank down-projection', 'X', 'T', 7168, 'Wfa', 128, 'Fsub'),
    mm('Expand the forget gate to all channels', 'Fsub', 'T', 128, 'Wfb', 12288, 'F'),
    mm('Per-head step projection β', 'X', 'T', 7168, 'Wb', 96, 'B', 'Each attention head predicts its own write-step logit.'),
    op('Channel forget gate and update step', 'α:[T, 96, 128], β:[T, 96]')
  ]),
  kdaRec: section('Delta-rule state recurrence', 'modeling_kimi_linear.py#L610', [
    op('Delta-rule state recurrence', 'S_t: constant [96, 128, 128] per layer', 'Prefill uses the parallel chunked chunk_kda; decode uses the O(1) fused_recurrent_kda.')
  ]),
  kdaOut: section('KDA gated output projection', 'modeling_kimi_linear.py#L651', [
    mm('Full-rank output-gate projection', 'X', 'T', 7168, 'Wg', 12288, 'G'),
    op('Gated normalised output', '[T, 96, 128] → [T, 12288]'),
    mm('Project back to the hidden width', 'Og', 'T', 12288, 'Wo', 7168, 'Y')
  ]),

  // Gated NoPE MLA
  mlaQ: section('MLA low-rank query Q', 'modeling_kimi_linear.py#L418', [
    mm('Low-rank query compression', 'X', 'T', 7168, 'Wqa', 1536, 'R'),
    rms('Normalise the query latent', 'R', 1536),
    mm('Expand into 96 query heads', 'Qlow', 'T', 1536, 'Wqb', 18432, 'Qflat', '96 heads × (128 + 64) = 18,432.'),
    op('Split into 96 position-free query heads', '[T, 18432] → [T, 96, 192]')
  ]),
  mlaKv: section('MLA low-rank compressed KV', 'modeling_kimi_linear.py#L426', [
    mm('Compressed KV and shared tail key', 'X', 'T', 7168, 'Wkva', 576, 'Z', 'A 512-dim KV latent + a 64-dim shared tail key: each layer caches only 576 dims per token.'),
    op('Split the KV latent and the shared tail key', '[T, 576] → [T, 512] + [T, 64]'),
    rms('KV latent normalisation', 'Ckv', 512),
    mm('Expand keys and values for 96 heads', 'Ckv', 'T', 512, 'Wkvb', 24576, 'Z', '96 heads × (128 key + 128 value) = 24,576.'),
    op('Concatenate the keys and values of 96 heads', 'K:[T, 96, 192], V:[T, 96, 128]')
  ]),
  mlaAttn: section('NoPE global causal attention', 'modeling_kimi_linear.py#L454', [
    mm('Per-head query–key scores', 'Q', 'T', 192, 'Kᵀ', 'T', 'S', 'Computed per head; NoPE, so no rotary position encoding.'),
    op('Causal scaled softmax', '[96, T, T] → [96, T, T]'),
    mm('Read values by weight', 'P', 'T', 'T', 'V', 128, 'O')
  ]),
  mlaOut: section('MLA gated output projection', 'modeling_kimi_linear.py#L470', [
    mm('Output-gate projection', 'X', 'T', 7168, 'Wg', 12288, 'G'),
    op('Multiply by the sigmoid output gate', '[T, 12288] ⊙ [T, 12288] → [T, 12288]'),
    mm('MLA output projection', 'Og', 'T', 12288, 'Wo', 7168, 'Y')
  ]),

  // Dense MLP (L00)
  denseMlp: section('L00 dense SiTU-GLU MLP', 'modeling_kimi_linear.py#L273', [
    ...expertBody('X', 7168, 33792)
  ]),

  // Stable LatentMoE (L01-L92)
  moeRoute: section('896-expert sigmoid router', 'modeling_kimi_linear.py#L703', [
    mm('Router linear scores', 'X', 'T', 7168, 'Wrouter', 896, 'Lroute', 'Exact FP32 scoring; each column is one expert.'),
    op('Sigmoid scoring and biased selection', '[T, 896] → Top-16 indices and normalised weights')
  ]),
  moeDown: section('Down-project to the latent space', 'modeling_kimi_linear.py#L822', [
    mm('Hidden size down to the latent space', 'X', 'T', 7168, 'WdownL', 3584, 'Xlat', 'Halves the width (7168 → 3584), greatly cutting the communication and parameters of 896 experts.')
  ]),
  moeExperts: section('The 16 selected latent experts', 'modeling_kimi_linear.py#L841', [
    op('Gather latent rows per expert', '[T, 3584] → [N, 3584] per expert'),
    ...expertBody('Xe', 3584, 3072),
    op('Weighted merge in latent space', 'The 16 expert outputs summed by weight → [T, 3584]')
  ]),
  moeUp: section('Latent normalisation and up-projection', 'modeling_kimi_linear.py#L830', [
    rms('RMSNorm after the latent merge', 'Ylat', 3584),
    mm('Up-project back to the hidden width', 'YlatN', 'T', 3584, 'WupL', 7168, 'Yrouted')
  ]),
  moeShared: section('2 shared experts', 'modeling_kimi_linear.py#L798', [
    ...expertBody('X', 7168, 6144)
  ]),
  moeJoin: section('Merge routed and shared branches', 'modeling_kimi_linear.py#L837', [
    op('Merge routed and shared branches', '[T, 7168] + [T, 7168] → [T, 7168]')
  ]),

  // Output Head
  outRead: section('Final depth aggregation and read-out', 'modeling_kimi_linear.py#L1226', [
    op('Concatenate past blocks and the current block', '[T, 9, 7168]'),
    op('Normalise each block and score it', '[T, 9, 7168] → [T, 9]'),
    op('Depth softmax weighted read-out', '[T, 9] × [T, 9, 7168] → [T, 7168]'),
    rms('Final RMSNorm', 'h', 7168),
    op('Take the last position', '[B, S, 7168] → [B, 7168]')
  ]),
  logits: section('Vocabulary projection', 'modeling_kimi_linear.py#L1301', [
    mm('Project onto the 163,840-entry vocabulary', 'Xlast', 'B', 7168, 'Wlmᵀ', 163840, 'logits', 'Separate, untied lm_head weight matrix.')
  ]),
  sample: section('Pick the next token', 'modeling_kimi_linear.py#L1301', [
    op('Sample, or take the argmax id', '[B, 163840] → int[B]')
  ])
};

const KIMI_HF_SHA = window.atlasPinnedSha('kimi');
const sourceRoot = 'https://huggingface.co/moonshotai/Kimi-K3/blob/' + KIMI_HF_SHA + '/';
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

const kdaStates = new Map();
const KDA_TOY = {
  Sprev: [[1.0, -0.5], [0.4, 0.8]],
  alpha: [0.8, 0.5],
  k: [0.6, 0.8],
  v: [1.0, -0.4],
  beta: 0.5
};

function kdaCompute() {
  const { Sprev, alpha, k, v, beta } = KDA_TOY;
  const Sdec = Sprev.map((row, i) => row.map(x => +(alpha[i] * x).toFixed(4)));
  const vhat = [0, 1].map(j => +(Sdec[0][j] * k[0] + Sdec[1][j] * k[1]).toFixed(4));
  const err = [0, 1].map(j => +(v[j] - vhat[j]).toFixed(4));
  const Snew = Sdec.map((row, i) => row.map((x, j) => +(x + beta * k[i] * err[j]).toFixed(4)));
  return { Sprev, alpha, k, v, beta, Sdec, vhat, err, Snew };
}

function fmtNum(n) {
  return (n < 0 ? '−' + Math.abs(n).toFixed(2) : n.toFixed(2));
}

function kdaTraceText(r, c, d) {
  const f = v => v < 0 ? '(' + v.toFixed(2) + ')' : v.toFixed(2);
  return '<div class="widget-trace">' +
    '<div><span>① Channel decay</span><code>S̃[' + (r + 1) + ',' + (c + 1) + '] = α' + (r + 1) + ' · S_{t-1}[' + (r + 1) + ',' + (c + 1) + '] = ' + d.alpha[r].toFixed(2) + ' × ' + f(d.Sprev[r][c]) + ' = <b>' + d.Sdec[r][c].toFixed(3) + '</b></code></div>' +
    '<div><span>② Key query and error</span><code>v̂' + (c + 1) + ' = ' + d.Sdec[0][c].toFixed(2) + '·' + d.k[0].toFixed(1) + ' + ' + d.Sdec[1][c].toFixed(2) + '·' + d.k[1].toFixed(1) + ' = ' + d.vhat[c].toFixed(3) + ' ⇒ e' + (c + 1) + ' = ' + f(d.v[c]) + ' − ' + f(d.vhat[c]) + ' = <b>' + d.err[c].toFixed(3) + '</b></code></div>' +
    '<div><span>③ Write the new state</span><code>S_t[' + (r + 1) + ',' + (c + 1) + '] = ' + f(d.Sdec[r][c]) + ' + ' + d.beta.toFixed(1) + ' × ' + d.k[r].toFixed(1) + ' × ' + f(d.err[c]) + ' = <b>' + d.Snew[r][c].toFixed(3) + '</b></code></div>' +
  '</div>';
}

function kdaStateDemo(id) {
  const d = kdaCompute();
  const cur = kdaStates.get(id) || { row: 0, col: 1, open: false };
  const vec = (name, arr, tone, hitIdx) =>
    '<div class="samplematrix"><small>' + name + '</small><div class="samplegrid ' + tone + '" style="--cols:1">' +
    arr.map((x, i) => '<span' + (i === hitIdx ? ' class="hit"' : '') + '>' + fmtNum(x) + '</span>').join('') +
    '</div></div>';
  const mat = (name, data, tone, mark, clickable) =>
    '<div class="samplematrix"><small>' + name + '</small><div class="samplegrid ' + tone + '" style="--cols:2">' +
    data.map((row, i) => row.map((x, j) => {
      const cls = mark(i, j) ? ' class="hit"' : '';
      return clickable
        ? '<button type="button" data-kda-cell="' + id + '" data-r="' + i + '" data-c="' + j + '" aria-label="New state row ' + (i + 1) + ', column ' + (j + 1) + ' " aria-pressed="' + mark(i, j) + '"' + cls + '>' + fmtNum(x) + '</button>'
        : '<span' + cls + '>' + fmtNum(x) + '</span>';
    }).join('')).join('') + '</div></div>';
  return '<details class="demo kda-demo" data-kda-demo="' + id + '"' + (cur.open ? ' open' : '') + '>' +
    '<summary>Work out one state element by hand (pick an S_t cell to see how it evolves)</summary>' +
    '<div class="example">' +
      '<p>A 2×2 reduced example (β = 0.5, k = [0.6, 0.8], v = [1.0, −0.4]): click any cell of the new state <b>S_t</b> on the right and trace how it first decays by α, then gets the residual e from the key query, and is written with the update.</p>' +
      '<div class="sampleflow">' +
        vec('Forget gate α', d.alpha, 'lhs', cur.row) +
        mat('Old state S_{t-1}', d.Sprev, 'lhs', (_, j) => j === cur.col, false) +
        '<span>→</span>' +
        mat('Decayed S̃', d.Sdec, 'rhs', (i, j) => j === cur.col, false) +
        '<span>→</span>' +
        mat('New state S_t', d.Snew, 'res', (i, j) => i === cur.row && j === cur.col, true) +
      '</div>' +
      '<output>' + kdaTraceText(cur.row, cur.col, d) + '</output>' +
    '</div></details>';
}

document.addEventListener('toggle', e => {
  const el = e.target;
  if (el.matches?.('details[data-kda-demo]') && el.isConnected) {
    const saved = kdaStates.get(el.dataset.kdaDemo) || { row: 0, col: 1 };
    saved.open = el.open;
    kdaStates.set(el.dataset.kdaDemo, saved);
  }
}, true);

document.addEventListener('click', e => {
  const b = e.target.closest('button[data-kda-cell]');
  if (!b) return;
  const id = b.dataset.kdaCell, r = Number(b.dataset.r), c = Number(b.dataset.c);
  const root = b.closest('.kda-demo');
  const d = kdaCompute();
  const grids = root.querySelectorAll('.samplegrid');
  // grids[0]=alpha, grids[1]=Sprev, grids[2]=Sdec, grids[3]=Snew
  [...grids[0].children].forEach((el, i) => el.classList.toggle('hit', i === r));
  [...grids[1].children].forEach((el, idx) => el.classList.toggle('hit', idx % 2 === c));
  [...grids[2].children].forEach((el, idx) => el.classList.toggle('hit', idx % 2 === c));
  [...grids[3].children].forEach(el => { el.classList.toggle('hit', el === b); el.setAttribute('aria-pressed', el === b); });
  root.querySelector('output').innerHTML = kdaTraceText(r, c, d);
  kdaStates.set(id, { row: r, col: c, open: true });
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
