// Unified symbol glossary and group descriptions for Llama 3.1-8B.
const axisNames = {
  B: 'Number of sequences in the batch',
  S: 'Tokens in one sequence (at most 131,072)',
  T: 'Total token rows in this forward pass'
};

const factorNames = {
  X: '4,096-dim sub-layer input after Pre-RMSNorm',
  Wq: 'Bias-free query projection weights (4,096 × 4,096, 32 Q heads)',
  Wk: 'Bias-free key projection weights (4,096 × 1,024, 8 KV heads)',
  Wv: 'Bias-free value projection weights (4,096 × 1,024, 8 KV heads)',
  Qflat: 'Flat projection output of the 32 query heads (4,096 dims)',
  Kflat: 'Flat projection output of the 8 key heads (1,024 dims)',
  Vflat: 'Flat projection output of the 8 value heads (1,024 dims)',
  Q: 'Query matrix of head h after RoPE (128 dims)',
  'Krepᵀ': 'Transposed rotated key matrix broadcast to head h by repeat_kv',
  S: 'Raw query–key dot-product scores of head h',
  P: 'FP32 causal attention probabilities of head h',
  Vrep: 'Shared value matrix broadcast to head h by repeat_kv (128 dims)',
  O: '128-dim output of head h after weighting',
  Ocat: '4,096-dim matrix of the 32 heads concatenated along channels',
  Wo: 'Bias-free multi-head attention output projection (4,096 × 4,096)',
  Y: 'Bias-free linear projection output of the sub-layer (4,096 dims)',
  Wgate: 'SwiGLU gate-branch weights (4,096 × 14,336, no bias)',
  Wup: 'SwiGLU content-branch weights (4,096 × 14,336, no bias)',
  G: 'SwiGLU gate-branch projection (14,336 dims)',
  U: 'SwiGLU content-branch projection (14,336 dims)',
  F: '14,336-dim features after the SiLU(G) ⊙ U gate',
  Wdown: 'SwiGLU down-projection weights (14,336 × 4,096, no bias)',
  Xlast: '4,096-dim last-position vector after the final RMSNorm',
  'Wlmᵀ': 'Transposed weights of the separate, untied output head (4,096 × 128,256)',
  logits: 'Unnormalised scores for the 128,256 candidate tokens'
};

const indexTerms = {
  bt: [tex`b,t`, 'b is the sequence in the batch, t the token position (0…131,071)'],
  t: ['t', 'Token position index'],
  td: [tex`t,d`, 't is the token position, d the hidden channel (0…4,095)'],
  eps: [tex`\varepsilon`, 'Stability constant against division by zero (10⁻⁵)'],
  concat: [tex`\Vert`, 'Concatenate along the feature axis'],
  hadamard: [tex`\odot`, 'Element-wise (Hadamard) product'],
  colon: [':', 'Every component of that axis']
};

const localTerms = {
  'Tiktoken BPE tokenisation': [['s_b', 'The b-th raw text in the batch'], [tex`\operatorname{BPE}`, 'Tiktoken byte-level BPE tokenizer'], [tex`\mathrm{id}_{bt}`, 'Vocabulary id from 0 to 128,255'], indexTerms.bt],
  'Embedding lookup': [[tex`\mathrm{id}_{bt}`, 'Integer vocabulary id'], [tex`E_{\mathrm{tok}}`, 'Untied 128,256 × 4,096 embedding table'], [tex`H^{(0)}`, 'Initial residual stream fed straight into L00 (no absolute position added)'], ['v', 'Runs over vocabulary rows'], indexTerms.bt, indexTerms.colon],
  'Base inverse frequencies and wavelengths': [[tex`\theta_i`, 'Base inverse frequency of rotation plane i'], [tex`\lambda_i`, 'Wavelength of one full turn of rotation plane i'], [tex`\lambda_{\mathrm{high}}`, 'High-frequency wavelength cut-off 8192 / 4 = 2048'], [tex`\lambda_{\mathrm{low}}`, 'Low-frequency wavelength cut-off 8192 / 1 = 8192'], ['i', 'Index of the paired feature rotation plane (0…63, for the 1D sequence position)']],
  'Llama 3.1 three-band smoothed frequency scaling': [[tex`\theta_i`, 'Original base inverse frequency'], [tex`\lambda_i`, 'Original wavelength 2π / θ_i'], ['s_i', 'Linear interpolation weight in the mid band (0…1)'], [tex`\widetilde\theta_i`, 'Inverse frequency rescaled for 128K']],
  'Build the cos / sin phase table for the whole sequence': [[tex`\phi_{ti}`, 'Phase angle of position t in rotation plane i'], [tex`\widetilde\theta_i`, 'Rescaled inverse frequency'], [tex`\Phi_t`, 'Full phase vector concatenated to 128 dims'], ['C_t,R_t', '128-dim cosine and sine rotation tables shared by all 32 layers'], indexTerms.t, indexTerms.concat],
  'Reshape into 32 Q heads and 8 KV heads': [['Q_h', 'Query head h (32 heads of 128 dims)'], ['K_g,V_g', 'Key and value head group g (8 groups of 128 dims)']],
  'Front/back half pairing rotate_half': [['u', 'One 128-dim query or key vector'], [tex`\operatorname{rotate\_half}`, 'Negate the last 64 dims and move them in front of the first 64 (front/back halves paired)'], indexTerms.concat],
  'Apply the pairwise planar rotary position encoding (RoPE)': [[tex`q_{th},k_{tg}`, 'Query and key head vectors before rotation'], [tex`\widetilde q_{th},\widetilde k_{tg}`, 'Query and key heads with the relative position phase applied'], ['C_t,R_t', 'Cosine and sine tables at position t'], [tex`\phi_{ti}`, 'Angle of rotation plane i: t·θ̃_i'], indexTerms.hadamard],
  'repeat_kv maps the 32:8 head groups': [[tex`\widetilde K^{\mathrm{rep}}_h`, 'Shared rotated key, logically broadcast to head h'], [tex`V^{\mathrm{rep}}_h`, 'Shared value, logically broadcast to head h'], [tex`\widetilde K_{\lfloor h/4\rfloor}`, 'Key head actually cached for group ⌊h/4⌋ (every 4 Q heads share one)'], ['h', 'Query head index (0…31)']],
  'Scale by √128 and apply the causal mask': [['S_{h,ij}', 'Raw query–key dot-product scores of head h'], ['A_{h,ij}', 'Scores divided by √128 with future positions j > i masked']],
  'FP32 causal softmax': [['A_{h,ij}', 'Causal scores after scaling and masking'], ['P_{h,ij}', 'Attention weights computed in FP32, then cast back to BF16']],
  'Concatenate the 32 head outputs': [['O_h', '128-dim weighted output of head h'], [tex`O_{\mathrm{cat}}`, '4,096-dim matrix from concatenating the 32 heads']],
  'Residual add, single stream': [['H_{td}', 'Residual stream before this sub-layer'], ['Y_{td}', 'Bias-free update from the current GQA or SwiGLU sub-layer'], ["H'_{td}", 'Single residual stream after the update']],
  'Element-wise SiLU-gated product': [['G_{tj}', '14,336-dim gate projection from gate_proj'], ['U_{tj}', '14,336-dim content projection from up_proj'], ['F_{tj}', 'Intermediate features after the SwiGLU gate'], [tex`\operatorname{SiLU}`, 'Smooth non-monotonic activation x · σ(x)']],
  'Take the last position': [['X', 'Hidden state after the final RMSNorm'], [tex`X_{\mathrm{last}}`, '4,096-dim last-position vector used to predict the next token']],
  'Sample, or take the argmax': [[tex`L_{\mathrm{vocab}}`, 'Scores for the 128,256 candidate tokens'], [tex`\tau`, 'Sampling temperature'], [tex`\mathrm{id}_{t+1}`, 'Id of the newly generated token']]
};

function glossaryFor(key, step) {
  if (step.factors) {
    const f = step.factors;
    const terms = [0, 3, 5].map(i => [sym(f[i]), factorNames[f[i]] || f[i]]);
    terms.push(['i,j,k', 'i picks the output row, j the output column, k runs over the shared inner dimension and sums the products.']);
    if (f.some(l => typeof l === 'string' && l.includes('ᵀ'))) terms.push([tex`\top`, 'Matrix transpose.']);
    return terms;
  }
  if (step.rmsSymbols) {
    const [inp, out] = step.rmsSymbols;
    return [
      [inp, '4,096-dim residual stream before RMSNorm'],
      [out, 'Sub-layer input after RMS normalisation'],
      ['m_t', 'Mean of the squares of all 4,096 channels at position t (no mean subtracted)'],
      [tex`\nu_t`, 'FP32 RMS denominator √(m_t + ε) at position t'],
      [tex`\gamma_d`, 'Learned per-channel gain (no bias β)'],
      indexTerms.eps
    ];
  }
  return localTerms[step.name] || [];
}

function shapeTerms(step) {
  const dimensions = step.factors ? [step.factors[1], step.factors[2], step.factors[4]].join(' ') : step.shape;
  const names = [...new Set((dimensions || '').match(/(?<![A-Za-z0-9])[BST](?![A-Za-z0-9])/g) || [])];
  return names.filter(n => axisNames[n]).map(n => [n, axisNames[n]]);
}

const groupContext = {
  bpe: 'Splits text with a 128,256-entry Tiktoken BPE vocabulary, compressing far better than GPT-3’s 50K vocabulary or Llama 2’s 32K.',
  tokLookup: 'The lookup gives the 4,096-dim initial residual stream H^(0) directly; no learned absolute position table is added, and position enters through RoPE in every layer instead.',
  ropeTable: 'Llama 3.1’s core long-context mechanism: the 64 rotation planes are scaled in bands by wavelength (29 high kept / 6 mid smoothly interpolated / 29 low ÷8), supporting 128K painlessly.',
  preRms: 'Every sub-layer starts with Pre-RMSNorm: only inside the norm is the RMS computed in FP32 and applied, then it casts back to BF16 and multiplies by the channel gain γ (no centring, no bias).',
  qkvProj: 'Three separate bias-free projections: Q keeps 32 heads (4,096 dims) while K and V shrink to 8 heads (1,024 dims), which is what makes the 4:1 GQA.',
  applyRope: 'Using rotate_half (front/back half pairing) and the precomputed (cos, sin), the 64 feature planes of Q and K get a norm-preserving rotation (for the 1D sequence position, unlike the 2D spatial encodings of vision models), so the attention dot product encodes the relative offset by construction.',
  gqaScore: 'The eager code expands the 8 KV head groups to 32 Q heads with repeat_kv (expand + reshape, a real memory copy); the KV cache itself holds only 8 heads, 4× less than MHA at 128 KiB/tok (fused kernels read by group without copying). The causal softmax runs in FP32.',
  attnOut: 'Concatenates the 32 attention heads of 128 dims and projects back to 4,096 dims through the bias-free W_o.',
  resAdd: 'Adds the attention or SwiGLU update straight back to the single residual stream, a gradient path with no decay.',
  swigluGate: 'The two SwiGLU branches project up to 14,336 dims (3.5×) in parallel, and SiLU(G) ⊙ U gates every feature channel, replacing GPT-3’s single-branch GELU.',
  swigluDown: 'The bias-free down_proj projects the 14,336-dim gated features back to the 4,096-dim residual stream.',
  finalRms: 'After the 32-layer trunk, a final RMSNorm is applied and the last-position vector is sliced out to predict the next token.',
  untiedHead: 'A separately learned, untied 4,096 × 128,256 weight matrix projects onto the full vocabulary.',
  sample: 'Outputs the next token id by greedy choice or temperature softmax sampling.'
};
