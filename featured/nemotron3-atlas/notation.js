// Unified symbol glossary and group descriptions for NVIDIA Nemotron 3 Super 120B-A12B.
const axisNames = {
  B: 'Number of sequences in the batch',
  S: 'Tokens in one sequence (262,144 native / 1,048,576 extended)',
  T: 'Total token rows in the current forward pass (B × S)',
  N: 'Token rows routed to the current expert'
};

const factorNames = {
  H: 'Single trunk residual stream (4,096 dims)',
  X: '4,096-dim layer input after the pre-RMSNorm',
  Y: '4,096-dim output of the current single-operator mixer',
  Win: 'Mamba-2 joint input projection weights (4,096 × 18,560)',
  Zin: 'Concatenated gate z, conv input xBC and step dt',
  Ygn: '8,192-dim features after the grouped gated RMSNorm',
  Wout: 'Mamba-2 output projection weights (8,192 × 4,096)',
  Wq: '32-head query projection weights (4,096 × 4,096)',
  Wk: '2-head key projection weights (4,096 × 256)',
  Wv: '2-head value projection weights (4,096 × 256)',
  Wo: 'Attention output projection weights (4,096 × 4,096)',
  Q: '32-head query matrix without position encoding (128 dims per head)',
  K: '2-head key matrix (128 dims per head)',
  V: '2-head value matrix (128 dims per head)',
  'Krepᵀ': 'Transposed keys broadcast 16:1 to match 32 heads',
  Vrep: 'Values broadcast 16:1 to match 32 heads',
  S: 'Single-head query–key dot-product scores',
  P: 'Attention probabilities after the causal softmax',
  O: 'Weighted single-head attention output (128 dims)',
  'concat(O)': '4,096-dim attention output of the 32 heads concatenated',
  Wrouter: 'FP32 linear routing weights for 512 experts (4,096 × 512)',
  Lroute: 'Raw routing logit of each token for the 512 experts',
  Wfc1: 'LatentMoE down-projection weights fc1_latent_proj (4,096 × 1,024)',
  Xlat: '1,024-dim latent input after the 4× compression',
  Xe: '1,024-dim latent token rows routed to expert e',
  WupE: 'Up-projection weights of routed expert e (1,024 × 2,688)',
  Ue: 'Pre-activation input of routed expert e before ReLU²',
  Ae: 'Sparse intermediate features of routed expert e after ReLU²',
  WdnE: 'Down-projection weights of routed expert e (2,688 × 1,024)',
  Ye: '1,024-dim latent output of routed expert e',
  Ylat: 'Weighted latent sum of the 22 selected experts',
  Wfc2: 'LatentMoE up-projection weights fc2_latent_proj (1,024 × 4,096)',
  Yrouted: 'Total routed-expert output, back at 4,096 dims',
  WupS: 'Up-projection weights of the full-width shared expert (4,096 × 5,376)',
  Us: 'Pre-activation input of the shared expert before ReLU²',
  As: '5,376-dim features of the shared expert after ReLU²',
  WdnS: 'Down-projection weights of the full-width shared expert (5,376 × 4,096)',
  Yshared: 'Output of the full-width shared expert (4,096 dims)',
  Xlast: '4,096-dim last-position vector after the final norm_f',
  'Wlmᵀ': 'Transposed weights of the untied vocabulary head (4,096 × 131,072)',
  logits: 'Logit scores for the 131,072 candidate tokens'
};

const indexTerms = {
  bt: [tex`b,t`, 'b is the sequence in the batch, t the token position'],
  td: [tex`t,d`, 't is the token position, d the hidden channel'],
  eps: [tex`\varepsilon`, 'Tiny constant that prevents division by zero (10⁻⁵)'],
  sigma: [tex`\sigma`, 'Sigmoid function 1/(1+e⁻ˣ)'],
  concat: [tex`\Vert`, 'Concatenate tensors along the feature axis'],
  colon: [':', 'Every component of that axis']
};

const localTerms = {
  'Encode the input sequence': [['s_b', 'The b-th input text in the batch'], [tex`\operatorname{tokenize}`, 'Split into token ids'], [tex`\mathrm{id}_{bt}`, 'Integer vocabulary id from 0 to 131,071'], indexTerms.bt],
  'Read embedding rows': [[tex`\mathrm{id}_{bt}`, 'Vocabulary id at this position'], [tex`E_{\mathrm{tok}}`, 'Separate 131,072 × 4,096 embedding table'], [tex`X_{\mathrm{emb}}`, '4,096-dim token vector from the lookup'], ['v', 'Runs over vocabulary rows'], indexTerms.bt, indexTerms.colon],
  'Residual add, single stream': [['H_{td}', 'Residual stream entering this layer'], ['Y_{td}', 'Output of the current single operator (M / * / E)'], ["H'_{td}", 'New residual stream written to the next layer'], indexTerms.td],

  // Mamba-2
  'Split z, xBC and the step dt': [[tex`Z_{\mathrm{in}}`, '18,560-dim joint projection from in_proj'], ['z_t', '8,192-dim output-gate branch'], ['u_t', '10,240 channels to convolve (x + B + C)'], [tex`\widetilde{\Delta}_t`, 'Raw time-step projection of the 128 heads'], indexTerms.concat, indexTerms.colon],
  'Length-4 causal conv along the sequence': [['u_{t-\\delta,c}', 'Channel inputs of the last 4 time steps'], [tex`W^{(\mathrm{conv})}`, 'Length-4 depth-wise causal conv kernel, independent for each of the 10,240 channels'], [tex`b^{(\mathrm{conv})}`, 'Conv channel bias (use_conv_bias = true)'], ['v_{tc}', 'Local-context features after the causal conv']],
  'Apply SiLU and split out x, B, C': [['v_t', 'Causal conv output'], ['x_t', 'SSM input, 128 heads × 64 dims'], ['B_t,C_t', 'Selective input/output projections, 8 groups × 128 dims'], [tex`\operatorname{SiLU}`, 'Smooth gated activation a / (1 + e⁻ᵃ)'], indexTerms.concat],
  'Softplus time step and clamp': [[tex`\widetilde{\Delta}_{th}`, 'Raw time-step projection of head h'], [tex`b^{(\Delta)}_h`, 'Learned per-head time-step bias dt_bias'], [tex`\Delta_{th}`, 'Positive step after softplus and a 10⁻³ lower bound']],
  'Per-head negative decay rate and discrete factor': [[tex`A_{\log,h}`, 'Learned log decay parameter of head h'], ['A_h', 'Negative real continuous decay rate −exp(A_log)'], [tex`\bar{A}_{th}`, 'Discrete decay factor exp(Δ·A) in (0, 1)']],
  'Broadcast B over 8 groups and discretise': [[tex`\Delta_{th}`, 'Time step of head h'], ['B_{t,\\lfloor h/16\\rfloor,n}', 'State projection B, each group shared by 16 heads'], [tex`\bar{B}_{thn}`, 'Discrete input matrix dB = Δ·B']],
  'Recurrent update of the constant FP32 state': [['S_{t-1,h}', 'Constant 64×128 state matrix from the previous step'], [tex`\bar{A}_{th}`, 'Per-head discrete decay factor dA'], [tex`\bar{B}_{thn}`, 'Discrete input matrix dB'], ['x_{thp}', 'Input of channel p of head h'], ['S_{th}', 'Updated FP32 state (4.00 MiB per layer)']],
  'State read-out and D skip connection': [['S_{thpn}', 'Updated state matrix element'], ['C_{t,\\lfloor h/16\\rfloor,n}', 'Selective state read-out vector C'], ['D_h', 'Learned direct skip weight of head h'], ['y_{thp}', 'SSM output of channel p of head h']],
  'First multiply by the SiLU gate branch z': [['y_{tc}', 'SSM recurrence and skip output'], ['z_{tc}', '8,192-dim gate branch split from in_proj'], [tex`\tilde{y}_{tc}`, 'Intermediate features, gated before normalisation']],
  'RMSNorm each of the 8 groups separately': [[tex`\tilde{y}_{t,g,k}`, 'Gated output channel k within group g'], [tex`\gamma_{g,k}`, 'Per-channel scale within the group'], [tex`Y_{\mathrm{gn}}`, 'Normalised output of 8 groups (1,024 dims each)'], indexTerms.eps],

  // Attention
  'Split out 32 Q heads and 2 KV heads (NoPE)': [['Q', '32 query heads of 128 dims without rotary position'], ['K,V', 'Only 2 key–value heads of 128 dims (1.0 KiB/tok per layer)']],
  '16:1 KV group broadcast': [['K,V', 'The 2 KV heads in the cache'], [tex`K_{\mathrm{rep}},V_{\mathrm{rep}}`, 'Each group copied 16 times to match 32 query heads']],
  'Scaling and lower-triangular causal mask': [['S_{h,ij}', 'Dot-product scores of head h'], ['M_{ij}', 'Lower-triangular causal mask (−∞ for future positions)'], ['A_{h,ij}', 'Scores scaled by 1/√128 and masked']],
  'FP32 causal softmax': [['A_{h,ij}', 'Attention scores after the mask'], ['P_{h,ij}', 'Attention weights normalised exactly in FP32']],

  // LatentMoE
  'Independent sigmoid scores': [[tex`L_{\mathrm{route}}`, 'Raw FP32 routing scores of the 512 experts'], ['s_{te}', 'Independent sigmoid affinity'], indexTerms.sigma],
  'Add the balancing bias and pick the Top-22': [['s_{te}', 'Raw sigmoid score'], ['b_e', 'FP32 load-balancing bias e_score_correction_bias'], ['I_t', 'The 22 experts selected at position t']],
  'Normalise the raw scores and scale by 5.0': [['s_{te}', 'Raw scores of the selected experts, without the bias'], ['w_{te}', 'Final weights, normalised and multiplied by routed_scaling_factor = 5.0']],
  'Gather latent rows per expert': [[tex`X_{\mathrm{lat}}`, '1,024-dim latent input'], ['X_e', 'Latent token rows assigned to expert e'], ['I_t', 'Set of the Top-22 selected experts']],
  'Latent ReLU² activation': [['U_e', '2,688-dim up-projected output of expert e'], ['A_e', 'Squared ReLU = max(0, U_e)² sparse features']],
  'Shared expert ReLU² activation': [[tex`U_{\mathrm{sh}}`, '5,376-dim up-projected output of the shared expert'], [tex`A_{\mathrm{sh}}`, 'Squared ReLU activation output']],
  'Weighted merge in latent space': [['w_{te}', 'Routing weights including the ×5.0 scale'], ['Y_e', 'Output of expert e in the 1,024-dim latent space'], [tex`Y_{\mathrm{lat}}`, 'Weighted sum of the 22 experts']],
  'Merge routed and shared branches': [[tex`Y_{\mathrm{routed}}`, 'Routed output projected back to 4,096 dims by fc2_latent_proj'], [tex`Y_{\mathrm{shared}}`, 'Full-width shared expert output'], ['Y', 'Full LatentMoE layer output']],

  // Output & MTP
  'Take the last position': [['X', 'Trunk output after the final norm_f'], [tex`X_{\mathrm{last}}`, 'Last-position vector used to predict the next token']],
  'Sample, or take the argmax id': [[tex`L_{\mathrm{vocab}}`, 'Scores for the 131,072 vocabulary entries'], [tex`\tau`, 'Sampling temperature (officially recommended: 1.0)'], [tex`\mathrm{id}_{t+1}`, 'Generated next token id']],
  'Fuse the last hidden state with the candidate token embedding': [[tex`H^{(88)}_t`, 'Final hidden output of the 88-layer trunk'], [tex`E_{\mathrm{tok}}`, 'Embedding table'], [tex`H^{(\mathrm{mtp})}_t`, 'Aligned and fused 4,096-dim MTP input'], indexTerms.concat],
  'Pass through the *E block and reuse the LM head': [[tex`\mathrm{Block}_*,\mathrm{Block}_E`, '1 GQA layer + 1 LatentMoE layer inside the MTP'], [tex`W_{\mathrm{lm}}^{\top}`, 'Reused trunk vocabulary head'], [tex`\widehat{L}^{(+k)}_t`, 'Vocabulary scores of draft step k']]
};

function glossaryFor(key, step) {
  if (step.factors) {
    const f = step.factors;
    const terms = [0, 3, 5].map(i => [sym(f[i]), factorNames[f[i]] || f[i]]);
    terms.push(['i,j,k', 'i picks the output row, j the output column, k runs over the shared inner dimension and sums the products.']);
    if (f.some(l => typeof l === 'string' && l.includes('ᵀ'))) terms.push([tex`\top`, 'Matrix transpose.']);
    return terms;
  }
  if (step.normSymbols) {
    const [inp, out] = step.normSymbols;
    return [
      [inp, 'Input feature row before normalisation'],
      [out, 'Output feature row after RMSNorm'],
      [step.perToken ? tex`\nu_t` : tex`\nu_i`, 'Square root of the mean square over the row’s channels'],
      [step.perToken ? tex`\gamma_d` : tex`\gamma_j`, 'Learned per-channel gain'],
      indexTerms.eps
    ];
  }
  return localTerms[step.name] || [];
}

function shapeTerms(step) {
  const dimensions = step.factors ? [step.factors[1], step.factors[2], step.factors[4]].join(' ') : step.shape;
  const names = [...new Set((dimensions || '').match(/(?<![A-Za-z0-9])[BSTN](?![A-Za-z0-9])/g) || [])];
  return names.filter(n => axisNames[n]).map(n => [sym(n), axisNames[n]]);
}

const groupContext = {
  ids: 'The tokenizer splits the input text into integer ids in the 131,072-entry vocabulary.',
  lookup: 'Reads a 4,096-dim token vector from the separate embedding table by integer id.',
  preNorm: 'Each single-operator layer (M / * / E) starts with a pre-RMSNorm in FP32.',
  resAdd: 'Adds the current single-operator mixer’s output straight back to the 4,096-dim trunk residual stream.',
  mambaProj: 'One linear projection produces the gate z, the conv channels xBC and the time step dt; a k = 4 causal conv and SiLU then split out x, B, C.',
  mambaDisc: 'Softplus with a clamp on the time step and discretisation with the negative decay rate; the 8 groups of B are broadcast to the 128 Mamba heads.',
  mambaScan: 'Keeps a constant 4.00 MiB (FP32) state matrix S_t per layer, updated with an O(1) recurrence at decode and read out as C_t·S_t + D·x_t.',
  mambaOut: 'Multiplies by the SiLU(z) gate, applies a grouped RMSNorm over 8 groups (1,024 dims each), then out_proj projects back to 4,096 dims.',
  attnQkv: 'Sparse attention in only 8 layers of the whole model: 32 Q heads over 2 KV heads (16:1 GQA), with no RoPE at all (NoPE).',
  attnScore: 'Broadcasts the 2 KV heads 16:1 to match the 32 Q heads, then runs causal scaled dot-product retrieval over a window of up to 1M.',
  attnOut: 'Concatenates the 32 head outputs and projects back to the 4,096-dim residual stream with a bias-free o_proj.',
  moeRoute: 'FP32 linear scoring + sigmoid + balancing bias on the full 4,096-dim input picks the Top-22 of 512 experts (weights ×5.0).',
  moeDown: 'fc1_latent_proj first compresses the width 4× (4,096 → 1,024), sharply cutting the parameters and memory bandwidth of the 512 experts.',
  moeExperts: 'The 22 selected experts run 2-matrix ReLU² MLPs in parallel in the 1,024-dim latent space and are summed by routing weight.',
  moeShared: '1 full-width shared expert (4,096 → 5,376 → 4,096, ReLU²) acts on the uncompressed input, adding general capacity.',
  moeUp: 'fc2_latent_proj projects the 1,024-dim routed result back to 4,096 dims, then it is added to the shared-expert branch.',
  finalNorm: 'After the 88-layer trunk a final RMSNorm (norm_f) is applied; at inference only the last position’s vector is taken.',
  logits: 'Multiplies by the separate, untied lm_head matrix, giving 131,072 vocabulary scores in FP32.',
  sample: 'Picks the next token id greedily or by temperature/nucleus sampling (recommended T = 1.0, top_p = 0.95).',
  mtpHead: 'A built-in 1-layer shared-weight MTP speculative head (*E = 1 attention + 1 LatentMoE) for speculative-decoding speed-ups in vLLM/SGLang/TRT-LLM.'
};
