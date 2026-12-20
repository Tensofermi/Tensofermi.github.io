// Llama 3.1-8B operator graph definitions grounded in huggingface/transformers @ c7dbc44b01662fbf53f9e39bd0ab1902f3e4a20c.
const mm = (name, a, m, k, b, n, out, note = '') => ({
  name, factors: [a, m, k, b, n, out], note
});
const section = (title, source, ops) => ({
  title, source, ops: ops.flat()
});

const book = {
  bpe: section('Tiktoken BPE tokenisation', 'llama#L372', [
    op('Tiktoken BPE tokenisation', 'text → int[B, S]', 'Tiktoken BPE with a 128,256-entry vocabulary makes multilingual and code sequences much shorter than Llama 2 (32K).')
  ]),
  tokLookup: section('Embedding lookup', 'llama#L343', [
    op('Embedding lookup', '[B, S] → [B, S, 4096]', 'The embedding matrix E_tok has 128,256 × 4,096 = 525.34M parameters; Llama 3.1-8B does not share it with the output head (tie_word_embeddings = false) and no longer adds an absolute position embedding.')
  ]),
  ropeTable: section('Llama 3.1 128K smoothed RoPE frequency table', 'rope#L675', [
    op('Base inverse frequencies and wavelengths', '64 rotation planes (i = 0…63)', 'Computes the base inverse frequencies θ_i with θ = 500,000, and uses the original 8,192 context to set two cut-offs: high-frequency wavelength 2,048 and low-frequency wavelength 8,192.'),
    op('Llama 3.1 three-band smoothed frequency scaling', '[64] → [64]', 'Short-wavelength, high-frequency pairs (29) keep their local resolution; the mid band (6 pairs) moves smoothly with s_i; long-wavelength, low-frequency pairs (29) are divided by 8, stretching to 128K.'),
    op('Build the cos / sin phase table for the whole sequence', 'Positions 0…131071 → 2 × [B, S, 128]', 'LlamaModel.forward (L391) computes (C_t, R_t) for the whole sequence once and reuses it in all 32 layers; the 64 phase dims are duplicated to 128 to match rotate_half.')
  ]),
  preRms: section('Pre-RMSNorm', 'llama#L65', [
    rmsNorm('Pre-RMSNorm', 'H', 'X', 4096)
  ]),
  qkvProj: section('Separate bias-free Q / K / V projections (32:8)', 'llama#L244', [
    mm('Query projection q_proj', 'X', 'T', 4096, 'Wq', 4096, 'Qflat', 'A bias-free linear projection produces 32 query heads (32 × 128 = 4,096 dims, 16.78M parameters).'),
    mm('Key projection k_proj (GQA)', 'X', 'T', 4096, 'Wk', 1024, 'Kflat', 'Produces only 8 key heads (8 × 128 = 1,024 dims, 4.19M parameters), a quarter of the Q width.'),
    mm('Value projection v_proj (GQA)', 'X', 'T', 4096, 'Wv', 1024, 'Vflat', 'Produces only 8 value heads (8 × 128 = 1,024 dims, 4.19M parameters); together with K that is a BF16 KV cache of 4 KiB per layer per token.'),
    op('Reshape into 32 Q heads and 8 KV heads', 'Q:[T,32,128], K/V:[T,8,128]', 'Viewed as multi-head tensors, ready for RoPE on Q and K (V gets no rotary encoding).')
  ]),
  applyRope: section('Apply RoPE rotation to Q and K', 'llama#L147', [
    op('Front/back half pairing rotate_half', '[T, H, 128] → [T, H, 128]', 'The Hugging Face code splits the 128 dims into a front and a back half of 64 and pairs (u_i, u_{i+64}) into 64 rotation planes (front/back pairing is mathematically equivalent to interleaved even/odd pairing).'),
    op('Apply the pairwise planar rotary position encoding (RoPE)', 'Q:[T,32,128], K:[T,8,128]', 'A norm-preserving planar rotation of the 64 feature pairs for the 1D sequence position t (unlike the 2D spatial encoding of a vision encoder), so the dot product ⟨q̃_i, k̃_j⟩ depends only on the relative offset (i − j).')
  ]),
  gqaScore: section('GQA 32:8 shared keys/values and causal attention', 'llama#L190', [
    op('repeat_kv maps the 32:8 head groups', 'K,V: [T, 8, 128] → [T, 32, 128]', 'Every 4 adjacent query heads share one KV head (g = ⌊h/4⌋). In the eager code, expand + reshape really copies the tensor for the computation, while the KV cache itself holds only 8 heads (4× less than MHA); fused kernels (FlashAttention, vLLM) index by group with no copy.'),
    mm('Query · shared key dot products', 'Q', 'T', 128, 'Krepᵀ', 'T', 'S', 'Each head scores every pair in the causal history on its own (relative position is already encoded in the RoPE-rotated inner product).'),
    op('Scale by √128 and apply the causal mask', '[32, T, T] → [32, T, T]', 'Divide by √128 to keep the dot-product variance in check and set future positions j > i to −∞.'),
    op('FP32 causal softmax', '[32, T, T] → [32, T, T]', 'modeling_llama.py#L197 runs the softmax in FP32 and casts back to BF16, avoiding exponent overflow or underflow at long context.'),
    mm('Read shared values by weight', 'P', 'T', 'T', 'Vrep', 128, 'O', 'Reads the value vectors of the matching shared KV group, weighted by the attention probabilities.')
  ]),
  attnOut: section('Concatenate 32 heads and bias-free output projection', 'llama#L270', [
    op('Concatenate the 32 head outputs', '[T, 32, 128] → [T, 4096]', 'Concatenates the 32 heads of 128 dims back to 4,096 along the channel axis.'),
    mm('Bias-free output projection o_proj', 'Ocat', 'T', 4096, 'Wo', 4096, 'Y', 'Bias-free linear projection back to the hidden width 4,096 (16.78M parameters).')
  ]),
  resAdd: section('Residual add, single stream', 'llama#L308', [
    op('Residual add, single stream', '[T, 4096] + [T, 4096] → [T, 4096]', 'Adds the attention or SwiGLU sub-layer output straight back to the unnormalised main stream H (after the FFN this is modeling_llama.py#L314).')
  ]),
  swigluGate: section('SwiGLU two-branch projection and SiLU gate', 'llama#L164', [
    mm('Gate branch gate_proj', 'X', 'T', 4096, 'Wgate', 14336, 'G', 'Bias-free up-projection by 3.5× to 14,336 dims (58.72M parameters); it sets how far each channel opens.'),
    mm('Content branch up_proj', 'X', 'T', 4096, 'Wup', 14336, 'U', 'Parallel bias-free up-projection by 3.5× to 14,336 dims (58.72M parameters), carrying the candidate features.'),
    op('SwiGLU gated activation', '[T, 14336] ⊙ [T, 14336] → [T, 14336]')
  ]),
  swigluDown: section('SwiGLU bias-free down-projection', 'llama#L160', [
    mm('Down-projection down_proj', 'F', 'T', 14336, 'Wdown', 4096, 'Y', 'Bias-free projection of the 14,336-dim gated features back to 4,096 (58.72M parameters); the three matrices take 176.16M per layer.')
  ]),
  finalRms: section('Final RMSNorm and last-position read-out', 'llama#L404', [
    rmsNorm('Final RMSNorm', 'H', 'X', 4096),
    op('Take the last position', '[B, T, 4096] → [B, 4096]', 'Matches slice_logits_to_keep in LlamaForCausalLM (modeling_llama.py#L470).')
  ]),
  untiedHead: section('Untied vocabulary projection (lm_head)', 'llama#L471', [
    mm('Separate bias-free LM head', 'Xlast', 'B', 4096, 'Wlmᵀ', 128256, 'logits', 'tie_word_embeddings = false: a separately learned 4,096 × 128,256 output matrix (525.34M), no bias.')
  ]),
  sample: section('Pick the next token', 'llama#L471', [
    op('Sample, or take the argmax', '[B, 128256] → int[B]', 'Picks the next token id from the 128,256 candidates greedily or by temperature softmax sampling.')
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
  return '<div class="widget-trace"><div><span>Inner product</span><code>Y[' + (r + 1) + ',' + (c + 1) + '] = ' +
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
        ? '<button type="button" data-cell="' + id + '" data-r="' + i + '" data-c="' + j + '" aria-label="Output row ' + (i + 1) + ', column ' + (j + 1) + ' " aria-pressed="' + mark(i, j) + '"' + cls + '>' + x + '</button>'
        : '<span' + cls + '>' + x + '</span>';
    }).join('')).join('') + '</div></div>';
  const selected = left[value.row].map((x, i) => [x, right[i][value.col]]);
  return '<details class="demo" data-demo="' + id + '"' + (value.open ? ' open' : '') + '><summary>Compute one output element by hand</summary><div class="example"><p>Small worked example · pick an output element to see the row and column it comes from.</p><div class="sampleflow">' +
    matrix('Left matrix', left, 'lhs', i => i === value.row, false) + '<span>×</span>' +
    matrix('Right matrix', right, 'rhs', (_, j) => j === value.col, false) + '<span>=</span>' +
    matrix('Output', product, 'res', (i, j) => i === value.row && j === value.col, true) +
    '</div><output>' + renderToyFormula(value.row, value.col, selected) + '</output></div></details>';
}

// ── Interactive Widget 1: Llama 3.1 128K Smooth RoPE & 2D Rotation ─────────
const ropeStates = new Map();
const ROPE_PAIRS = [
  { idx: 0, label: 'i=0 high' },
  { idx: 29, label: 'i=29 transition' },
  { idx: 32, label: 'i=32 transition' },
  { idx: 48, label: 'i=48 low ÷8' }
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
    regime = 'High band, kept (λ < 2048, no scaling)';
  } else if (wavelen > lowWl) {
    scaled = invFreq / config.ropeFactor;
    regime = 'Low band, scaled (λ > 8192, ÷8)';
  } else {
    smooth = (config.ropeOrigMaxPos / wavelen - config.ropeLowFreqFactor) / (config.ropeHighFreqFactor - config.ropeLowFreqFactor);
    scaled = (1 - smooth) * (invFreq / config.ropeFactor) + smooth * invFreq;
    regime = 'Mid band, smoothly interpolated (s = ' + smooth.toFixed(3) + ')';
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
    '<div><span>① Wavelength band</span><code>θ_' + d.pairIdx + ' = ' + fmtE(d.invFreq) + ', λ = ' + d.wavelen.toFixed(1) + ' → <b>' + d.regime + '</b>, θ̃ = ' + fmtE(d.scaled) + '</code></div>' +
    '<div><span>② Rotation phase</span><code>φ = t · θ̃ = ' + d.pos + ' × ' + fmtE(d.scaled) + ' = <b>' + d.phi.toFixed(4) + ' rad</b> (cos = ' + fmtS(d.c) + ', sin = ' + fmtS(d.s) + ')</code></div>' +
    '<div><span>③ 2D rotation</span><code>[q_' + d.pairIdx + ', q_' + (d.pairIdx + 64) + '] = [1.00, 0.50] → <b>[' + fmtS(d.r1) + ', ' + fmtS(d.r2) + ']</b> (norm preserved ‖q̃‖ = ' + d.norm.toFixed(4) + ')</code></div>' +
  '</div>';
}

function ropeDemo(id) {
  const cur = ropeStates.get(id) || { pair: 2, pos: 2, open: false };
  const d = ropeCompute(ROPE_PAIRS[cur.pair].idx, ROPE_POS[cur.pos]);
  return '<details class="demo rope-demo" data-rope-demo="' + id + '"' + (cur.open ? ' open' : '') + '>' +
    '<summary>Work through 128K smoothed RoPE by hand (pick a frequency pair and a position t)</summary>' +
    '<div class="example">' +
      '<p>Take one 2D rotation-plane vector <b>[q_i, q_{i+64}] = [1.00, 0.50]</b>. Pick a high / transition / low pair among the 64 planes and a position <b>t</b> (including a long-context position at 16,384) to compute Llama 3.1’s scaled frequency and the rotated output live.</p>' +
      '<div class="resamp-grid">' +
        '<div class="resamp-row"><span class="resamp-lbl">Frequency pair (i / 64)</span><div class="resamp-cells lhs">' +
          ROPE_PAIRS.map((p, idx) => '<button type="button" data-rope-pair="' + id + '" data-idx="' + idx + '" aria-pressed="' + (idx === cur.pair) + '"' + (idx === cur.pair ? ' class="hit"' : '') + '>' + p.label + '</button>').join('') +
        '</div></div>' +
        '<div class="resamp-row"><span class="resamp-lbl">Position t</span><div class="resamp-cells rhs">' +
          ROPE_POS.map((pos, idx) => '<button type="button" data-rope-pos="' + id + '" data-idx="' + idx + '" aria-pressed="' + (idx === cur.pos) + '"' + (idx === cur.pos ? ' class="hit"' : '') + '>t = ' + pos + '</button>').join('') +
        '</div></div>' +
      '</div>' +
      '<output>' + ropeTraceHtml(d) + '</output>' +
    '</div></details>';
}

// ── Interactive Widget 2: GQA 32:8 Head-Group Mapping & Attention Score ────
const gqaStates = new Map();
const GQA_HEADS = [
  { h: 0, g: 0, label: 'Q00 (group 0)', q: [8.0, 2.0] },
  { h: 3, g: 0, label: 'Q03 (group 0)', q: [2.0, 8.0] },
  { h: 4, g: 1, label: 'Q04 (group 1)', q: [6.0, -4.0] },
  { h: 31, g: 7, label: 'Q31 (group 7)', q: [-2.0, 10.0] }
];
const GQA_KV = {
  0: [[2.0, 0.5], [-1.0, 2.0], [2.5, 1.5]],
  1: [[1.5, -1.5], [0.5, 2.0], [2.0, -1.0]],
  7: [[-1.0, 1.5], [1.5, 0.5], [-0.5, 2.5]]
};
const GQA_TOKS = ['0:cat', '1:sees', '2:cat'];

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
    '<div><span>① 32:8 mapping</span><code>Q' + String(d.head.h).padStart(2, '0') + ' → KV group g = ⌊' + d.head.h + '/4⌋ = <b>KV' + d.head.g + '</b> (shared with ' + peers + ': the same cached K_' + d.head.g + ', V_' + d.head.g + ')</code></div>' +
    '<div><span>② Scaled dot product</span><code>S[cat2 → ' + GQA_TOKS[d.keyPos] + '] = (' + f(q[0]) + '·' + f(k[0]) + ' + ' + f(q[1]) + '·' + f(k[1]) + ') / √128 = ' + d.dots[d.keyPos].toFixed(2) + ' / 11.3137 = <b>' + d.scaled[d.keyPos].toFixed(3) + '</b></code></div>' +
    '<div><span>③ Causal weights</span><code>P = [' + d.probs.map((p, idx) => (idx === d.keyPos ? '<b>' + GQA_TOKS[idx] + ' ' + (p * 100).toFixed(1) + '%</b>' : GQA_TOKS[idx] + ' ' + (p * 100).toFixed(1) + '%')).join(', ') + '] (compare Q00 and Q03: same KV0, different attention)</code></div>' +
  '</div>';
}

function gqaDemo(id) {
  const cur = gqaStates.get(id) || { head: 0, key: 2, open: false };
  const d = gqaCompute(cur.head, cur.key);
  return '<details class="demo gqa-demo" data-gqa-demo="' + id + '"' + (cur.open ? ' open' : '') + '>' +
    '<summary>Work through GQA 32:8 head sharing and the scaled dot product (pick a Q head and a past key)</summary>' +
    '<div class="example">' +
      '<p>At the last position t = 2 of “cat(0) | sees(1) | cat(2)”, pick different query heads (note that <b>Q00</b> and <b>Q03</b> map to the same <b>KV0</b>) and a past key, and see how the scores differ while sharing one cache:</p>' +
      '<div class="resamp-grid">' +
        '<div class="resamp-row"><span class="resamp-lbl">Query head</span><div class="resamp-cells lhs">' +
          GQA_HEADS.map((hd, idx) => '<button type="button" data-gqa-head="' + id + '" data-idx="' + idx + '" aria-pressed="' + (idx === cur.head) + '"' + (idx === cur.head ? ' class="hit"' : '') + '>' + hd.label + '</button>').join('') +
        '</div></div>' +
        '<div class="resamp-row"><span class="resamp-lbl">KV group used</span><div class="resamp-cells rhs">' +
          GQA_HEADS.map((hd, idx) => '<span' + (hd.g === d.head.g ? ' class="hit"' : '') + '>KV' + hd.g + (idx === 1 ? ' (shared!)' : '') + '</span>').join('') +
        '</div></div>' +
        '<div class="resamp-row"><span class="resamp-lbl">Past key position j</span><div class="resamp-cells res cols-3">' +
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
    '<div><span>① Sigmoid opening</span><code>σ(G_' + idx + ') = 1 / (1 + e^(' + (g === 0 ? '0' : (-g).toFixed(1)) + ')) = <b>' + sig.toFixed(4) + '</b></code></div>' +
    '<div><span>② SiLU gate value</span><code>SiLU(G_' + idx + ') = ' + g.toFixed(1) + ' × ' + sig.toFixed(4) + ' = <b>' + s.toFixed(4) + '</b>' + (g < 0 ? '(the negative side keeps small smooth negative values, avoiding ReLU’s dead neurons)' : '') + '</code></div>' +
    '<div><span>③ Gated output</span><code>F_' + idx + ' = SiLU(G_' + idx + ') × U_' + idx + ' = ' + s.toFixed(4) + ' × ' + u.toFixed(1) + ' = <b>' + o.toFixed(4) + '</b></code></div>' +
  '</div>';
}

function swigluDemo(id) {
  const d = swigluCompute();
  const cur = swigluStates.get(id) || { idx: 0, open: false };
  const fmt = v => (v < 0 ? '−' + Math.abs(v).toFixed(3) : v.toFixed(3));
  return '<details class="demo swiglu-demo" data-swiglu-demo="' + id + '"' + (cur.open ? ' open' : '') + '>' +
    '<summary>Work through the SwiGLU two-branch gate by hand (pick an output channel F_j)</summary>' +
    '<div class="example">' +
      '<p>A 4-channel reduced example: click any output channel <b>F_j = SiLU(G_j) · U_j</b> in the bottom row and compare how positive, zero and negative gate values amplify or suppress the up-branch feature.</p>' +
      '<div class="resamp-grid">' +
        '<div class="resamp-row"><span class="resamp-lbl">Gate branch G</span><div class="resamp-cells lhs">' +
          d.g.map((v, i) => '<span' + (i === cur.idx ? ' class="hit"' : '') + '>' + v.toFixed(1) + '</span>').join('') +
        '</div></div>' +
        '<div class="resamp-row"><span class="resamp-lbl">Up branch U</span><div class="resamp-cells rhs">' +
          d.u.map((v, i) => '<span' + (i === cur.idx ? ' class="hit"' : '') + '>' + v.toFixed(1) + '</span>').join('') +
        '</div></div>' +
        '<div class="resamp-row"><span class="resamp-lbl">Output F = SiLU⊙U</span><div class="resamp-cells res">' +
          d.out.map((v, i) => '<button type="button" data-swiglu-cell="' + id + '" data-idx="' + i + '" aria-pressed="' + (i === cur.idx) + '"' + (i === cur.idx ? ' class="hit"' : '') + '>' + fmt(v) + '</button>').join('') +
        '</div></div>' +
      '</div>' +
      '<output>' + swigluTraceHtml(cur.idx, d) + '</output>' +
    '</div></details>';
}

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
