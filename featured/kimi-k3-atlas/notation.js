// Unified symbol glossary and group descriptions for Kimi K3.
const axisNames = {
  B: 'Number of sequences in the batch',
  S: 'Tokens in one sequence (at most 1,048,576)',
  T: 'Total token rows in this forward pass',
  N: 'Token rows assigned to this expert (or the whole sequence)',
  P: 'Number of 14×14 patches in one image',
  'P′': 'Vision tokens after the 2×2 spatial merge',
  M: 'Number of AttnRes past blocks archived so far (one more every 12 layers)'
};

const factorNames = {
  X: 'Sub-layer input after AttnRes depth aggregation and Pre-RMSNorm (7,168 dims)',
  Xvis: 'Current patch features of the vision block (1,024 dims)',
  Xvn: 'Patch features after the vision norm',
  patch: 'Flattened 14×14 RGB patch (588 dims)',
  Wpatch: 'Patch projection weights',
  Wqkv: 'Fused vision Q/K/V projection weights (1,024 × 4,608)',
  QKV: 'Vision Q/K/V from the fused projection (3 × 1,536)',
  Qh: 'Rotated query of vision head n (128 dims)',
  'Khᵀ': 'Transposed rotated key of vision head n (128 dims)',
  'softmax(S/8)': 'Bidirectional attention probabilities of vision head n',
  Vh: 'Value matrix of vision head n (128 dims)',
  Oh: 'Weighted read-out of vision head n (128 dims)',
  'concat(Oh)': '1,536-dim output of the 12 vision heads concatenated',
  Wo: 'Multi-head output projection weights',
  U: 'Merged or upper-branch feature matrix',
  W1: 'Layer 1 / gate-branch projection weights',
  W2: 'Layer 2 / down-branch projection weights',
  W3: 'Up-branch projection weights',
  A: 'Layer-1 linear output',
  F: 'Intermediate features after activation',
  Y: 'Final output of the current sub-block (7,168 dims)',
  Wq: 'KDA query projection weights', Wk: 'KDA key projection weights', Wv: 'KDA value projection weights',
  Qo: 'KDA query projection before the short conv', Ko: 'KDA key projection before the short conv', Vo: 'KDA value projection before the short conv',
  Wfa: 'Low-rank down weights of the forget gate (7168→128)', Wfb: 'Expansion weights of the forget gate (128→12288)',
  Fsub: '128-dim low-rank forget-gate intermediate',
  Wb: 'Projection weights predicting the update step β of 96 heads', B: 'Step logits of the 96 heads',
  Wg: 'Full-rank output-gate weights (7168→12288)', G: 'Gate-branch projection',
  Og: '12,288-dim features after the output gate',
  Wqa: 'MLA query compression weights (7168→1536)', R: '1,536-dim query latent before normalisation',
  Qlow: 'Normalised 1,536-dim query latent', Wqb: 'MLA query expansion weights (1536→18432)',
  Qflat: 'Expanded flat query, 96×192',
  Wkva: 'MLA compressed KV + shared tail key weights (7168→576)', Z: 'Intermediate result of the joint projection',
  Ckv: 'Normalised 512-dim KV latent', Wkvb: 'Weights expanding the 512-dim latent into keys and values for 96 heads',
  Q: 'Query matrix of one head (192 dims)', 'Kᵀ': 'Transposed key matrix of one head (NoPE, 192 dims)',
  S: 'Query–key dot-product attention scores', P: 'Attention weights after the causal softmax', V: 'Value matrix of one head (128 dims)', O: 'Weighted read-out of one head',
  Wrouter: 'Linear scoring weights for the 896 routed experts', Lroute: 'Raw score of each token for the 896 experts',
  WdownL: 'LatentMoE down-projection into the latent space (7168→3584)', Xlat: '3,584-dim latent representation',
  Xe: 'Latent token rows assigned to expert e (3,584 dims)', Ye: 'Output of expert e in the latent space (3,584 dims)',
  YlatN: 'Normalised merged latent output', WupL: 'LatentMoE up-projection out of the latent space (3584→7168)',
  Yrouted: 'Total routed-expert output, back at 7,168 dims',
  Xlast: '7,168-dim last-position vector after the final AttnRes and RMSNorm',
  'Wlmᵀ': 'Transposed weights of the untied vocabulary head', logits: 'Scores for the 163,840 candidate tokens'
};

const indexTerms = {
  bt: [tex`b,t`, 'b is the sequence in the batch, t the token position'],
  t: ['t', 'Position of the current token in the sequence'],
  td: [tex`t,d`, 't is the token position, d the hidden channel'],
  ij: [tex`i,j`, 'i is the matrix row index, j the column index'],
  eps: [tex`\varepsilon`, 'Tiny constant that prevents division by zero (10⁻⁵)'],
  sigma: [tex`\sigma`, 'Sigmoid function 1/(1+e⁻ˣ)'],
  concat: [tex`\Vert`, 'Concatenate tensors along the feature axis'],
  colon: [':', 'Every component of that axis']
};

const localTerms = {
  'Encode the input sequence': [['s_b', 'The b-th input text in the batch'], [tex`\operatorname{tokenize}`, 'Split into token ids'], [tex`\mathrm{id}_{bt}`, 'Integer vocabulary id from 0 to 163,839'], indexTerms.bt],
  'Read embedding rows': [[tex`\mathrm{id}_{bt}`, 'Vocabulary id at this position'], [tex`E_{\mathrm{tok}}`, '163,840 × 7,168 embedding table'], [tex`X_{\mathrm{emb}}`, '7,168-dim input embedding from the lookup'], ['v', 'Runs over vocabulary rows'], indexTerms.bt, indexTerms.colon],
  'Unfold RGB image patches': [[tex`\mathrm{patch}_p`, 'The p-th 14×14 RGB patch'], ['P_X', 'Flattened pixel matrix (588 dims per row)'], indexTerms.colon],
  'Add 2D position and split QKV': [['Z_{qkv}', 'Fused vision QKV projection'], ['Q,K,V', 'Vision queries, keys and values'], [tex`\operatorname{RoPE}_{2D}`, 'Rotary position encoding by 2D image coordinates'], indexTerms.concat],
  'Vision attention softmax': [['S_{ij}', 'Patch dot-product scores of vision head n'], ['P_n', 'Bidirectional vision attention probabilities'], ['P', 'Patches in one image']],
  '2×2 spatial merge': [[tex`X_{\mathrm{vis}}`, 'Output of the 27 MoonViT layers'], ['U', '4,096-dim vector from 4 neighbouring patches'], ['g', 'Grid position after merging']],
  'Replace the media placeholders': [[tex`X_{\mathrm{emb}}`, 'Multimodal sequence embeddings'], ['Y', '7,168-dim vision features after the projector'], [tex`\mathcal I_{\mathrm{media}}`, 'Indices of the media placeholders']],
  'Initialise the block residual pool': [[tex`B^{(0)}`, 'AttnRes past-block snapshot pool (initially the embedding block)'], [tex`P^{(0)}`, 'Local running residual inside the current block'], [tex`X_{\mathrm{emb}}`, 'Multimodal input embedding']],
  'Concatenate past blocks and the current block': [['V_t', 'All blocks available to the depth query at position t'], ['B_{t,m}', 'The m-th archived past-block snapshot'], ['P_t', 'Local running sum inside the current 12-layer block'], ['M', 'Archived blocks']],
  'RMSNorm each block': [['V_{tm}', 'The m-th candidate block representation'], ['K_{tm}', 'Normalised block key vector']],
  'Dot product with the learned pseudo-query': [['K_{tmd}', 'Channel d of the normalised block representation'], [tex`w_{\mathrm{res}}`, 'Learned depth pseudo-query vector of this sub-layer'], [tex`\gamma_d`, 'AttnRes normalisation gain'], ['s_{tm}', 'Depth attention score for block m']],
  'Normalise the weights along the block axis': [['s_{tm}', 'Depth score of each block'], [tex`\alpha_{tm}`, 'Depth softmax weight of block m']],
  'Weighted aggregation into the entry representation': [[tex`\alpha_{tm}`, 'Block weights (sum to 1)'], ['V_{tmd}', 'Raw block representations'], ['h_{td}', 'Aggregated single entry vector']],
  'Archive a snapshot of the current block': [['B', 'Past-block snapshot pool'], ['P_t', 'Running sum of the current block, which has just reached 12 layers']],
  'Accumulate into the current block’s residual': [['P_t', 'Local running residual of the current block'], ['Y_t', 'Output of the current attention or MoE sub-layer']],
  'Length-4 causal conv along the sequence': [['Z', 'Q/K/V linear projection'], [tex`W^{(\mathrm{conv})}`, 'Per-channel length-4 depth-wise causal conv kernel'], ['U', 'Local-context features after the conv']],
  'Apply SiLU and split into 96 heads': [['U', 'Short-conv output'], ["X'", 'Features split into 96 heads × 128 dims']],
  'L2 normalisation of Q and K': [['q_{th},k_{th}', 'Raw query and key of head h'], [tex`\hat q_{th},\hat k_{th}`, 'Query and key after L2 unit normalisation'], indexTerms.eps],
  'Per-channel log forget gate g': [['F_{thd}', 'Low-rank expanded channel forget logit'], ['A_h', 'Learned per-head log decay rate'], [tex`b^{(\mathrm{dt})}`, 'Per-channel time-step bias'], ['g_{thd}', 'Per-channel log decay inside (−5, 0)'], indexTerms.sigma],
  'Turn into decay factors and step β': [['g_{thd}', 'Smooth bounded log forget amount ∈ (−5, 0)'], [tex`\alpha_{thd}`, 'Per-channel forget gate inside (e⁻⁵, 1)'], [tex`\beta_{th}`, 'Per-head delta update step'], indexTerms.sigma],
  'Decay the old state per channel': [['S_{t-1,h}', '128×128 recurrent state matrix from the previous step'], [tex`\alpha_{th}`, 'Per-channel forget gate (scales the old state row by row)'], [tex`\widetilde S_{th}`, 'Old state matrix after the forget-gate decay']],
  'Read the prediction from the decayed state': [[tex`\widetilde S_{th}`, 'Old state matrix after decay'], [tex`\hat k_{th}`, 'Current normalised key vector'], [tex`\hat v_{th}`, 'Old memory’s prediction of the value at the current position']],
  'Compute the value residual (delta)': [['v_{th}', 'True value vector at the current position'], [tex`\hat v_{th}`, 'Old memory’s predicted value vector'], ['e_{th}', 'Residual of new information to write (delta)']],
  'Write the outer-product correction to get the new state': [[tex`\widetilde S_{th}`, 'Old state matrix after decay'], ['S_{t-1,h}', 'State matrix from the previous step'], [tex`\alpha_{th}`, 'Channel forget gate D = Diag(α)'], [tex`\beta_{th}`, 'Per-head write step size'], [tex`\hat k_{th}`, 'Current normalised key vector'], ['e_{th}', 'Value residual vector'], ['v_{th}', 'Current true value vector'], ['S_{th}', 'New state matrix after the update (constant 128×128)']],
  'Read this step’s output with the query': [['S_{th}', 'Current state matrix after the update'], [tex`\hat q_{th}`, 'Current normalised query'], ['o_{th}', '128-dim linear-attention output of head h']],
  'Per-head RMSNorm times the sigmoid gate': [['o_{th}', 'KDA recurrence output'], ['G_{thd}', 'Full-rank output-gate projection'], [tex`\tilde o_{thd}`, 'Gated output'], indexTerms.sigma],
  'Split into 96 position-free query heads': [['Q_{th,:}', '192-dim total query of head h'], [tex`Q_{\mathrm{nope}}`, '128-dim content query'], [tex`Q_{\mathrm{tail}}`, '64-dim tail query (NoPE, no rotation)'], indexTerms.concat],
  'Split the KV latent and the shared tail key': [['Z_{kva}', '576-dim joint projection'], [tex`C_{kv}`, '512-dim KV latent'], [tex`K_{\mathrm{shared}}`, '64-dim tail key shared across heads'], indexTerms.concat],
  'Concatenate the keys and values of 96 heads': [['Z_{kvb}', 'Keys and values expanded from the 512-dim latent'], [tex`K_{\mathrm{nope}},V`, '128-dim key and value per head'], ['K_{th}', 'Full key, joined back to 192 dims'], indexTerms.concat],
  'Scaling and causal mask': [['S_{h,ij}', 'Dot-product scores of head h'], ['M_{ij}', 'Lower-triangular causal mask (−∞ for future positions)'], ['A_{h,ij}', 'Scaled scores']],
  'Softmax over past positions': [['A_{h,ij}', 'Scores after the mask'], ['P_{h,ij}', 'Causal attention probabilities']],
  'Multiply by the sigmoid output gate': [['O_{th}', 'Outputs of the 96 MLA heads'], ['G', 'Full-rank output-gate projection'], [tex`O_{\mathrm{gated}}`, 'Gated features fed into W_o'], indexTerms.sigma],
  'Gate branch: tanh and sigmoid': [['G_{ij}', 'Gate projection value'], ['a_{ij}', 'SiTU gate activation (β = 4.0)'], indexTerms.sigma],
  'Content branch: bounded squashing and multiply': [['U_{ij}', 'Up projection value'], ['u_{ij}', 'Content branch bounded by 25·tanh(U/25)'], ['F_{ij}', 'Final SiTU-GLU activation output']],
  'Independent sigmoid scores': [[tex`L_{\mathrm{route}}`, 'Raw routing scores of the 896 experts'], ['s_{te}', 'Independent sigmoid affinity'], indexTerms.sigma],
  'Add the quantile balancing bias and pick Top-16': [['s_{te}', 'Raw sigmoid score'], ['b_e', 'Expert load-balancing bias'], ['I_t', 'The 16 experts selected at position t']],
  'Renormalise the raw scores': [['s_{te}', 'Raw scores of the selected experts'], ['w_{te}', 'Normalised expert mixing weights (sum to 1)']],
  'Gather latent rows per expert': [[tex`X_{\mathrm{lat}}`, '3,584-dim latent input'], ['X_e', 'Token rows routed to expert e'], ['I_t', 'Selected experts']],
  'Weighted merge in latent space': [['w_{te}', 'Expert weight'], ['Y_e', 'Latent output of expert e'], [tex`Y_{\mathrm{lat}}`, '3,584-dim output after the weighted sum']],
  'Merge routed and shared branches': [[tex`Y_{\mathrm{routed}}`, 'Routed branch, back at 7,168 dims'], [tex`Y_{\mathrm{shared}}`, 'The 2 shared-expert branches'], ['Y', 'Full LatentMoE sub-layer output']],
  'Element-wise GELU': [['A_{ij}', 'First-layer projection output'], ['F_{ij}', 'GELU activation result']],
  'Take the last position': [['X', 'Trunk output after the final normalisation'], [tex`X_{\mathrm{last}}`, 'Last-position vector used to predict the next token']],
  'Sample, or take the argmax id': [[tex`L_{\mathrm{vocab}}`, 'Scores for the 163,840 vocabulary entries'], [tex`\tau`, 'Sampling temperature'], [tex`\mathrm{id}_{t+1}`, 'Id of the newly generated token']]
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
  const names = [...new Set((dimensions || '').match(/(?<![A-Za-z0-9])(?:P′|[BSTNPM])(?![A-Za-z0-9])/g) || [])];
  return names.filter(n => axisNames[n]).map(n => [sym(n), axisNames[n]]);
}

const groupContext = {
  ids: 'The tokenizer splits raw text into integer ids in the 163,840-entry vocabulary.',
  lookup: 'Reads the separate embedding table by integer id, giving a 7,168-dim vector.',
  vpatch: 'MoonViT-V2 cuts the image into 14×14 patches and projects them linearly to 1,024 dims.',
  vit: 'The 27-layer vision encoder runs global attention with 2D RoPE and feed-forward across the image patches.',
  vmerge: 'PatchMergerMLPV2 merges 2×2 neighbouring vision features and aligns them to 7,168 dims through a two-layer MLP.',
  merge: 'Writes the aligned vision vectors into the media placeholder positions.',
  resInit: 'Writes the initial embedding into the Block AttnRes past-block pool as anchor 0 for depth attention.',
  attnres: 'A depth softmax weighted read-out over the archived past blocks and the current block’s running sum, followed by Pre-RMSNorm.',
  resArchive: 'At every 12-layer boundary, the current block’s running sum is archived as a past-block snapshot and the local accumulator is cleared.',
  resUpdate: 'Adds the current attention or MoE sub-layer output to the current block’s prefix sum.',
  kdaQkv: 'Projects Q, K, V and applies a length-4 causal short conv and SiLU to each, then L2-normalises Q and K.',
  kdaGate: 'Produces the per-channel low-rank forget gate α and the per-head write step β, which control erasing and writing in the constant state matrix.',
  kdaRec: 'Updates each layer’s constant 96×128×128 state matrix with the generalised Householder delta rule and reads out the output.',
  kdaOut: 'Filters through a per-head RMSNorm and a full-rank sigmoid output gate, then projects back to 7,168 dims.',
  mlaQ: 'Expands the input through a 1,536-dim low-rank bottleneck into 96 position-free (NoPE) query heads of 192 dims.',
  mlaKv: 'Compresses the input into a 512-dim KV latent + a 64-dim shared tail key (much less KV memory), expanded on demand.',
  mlaAttn: 'Global scaled dot-product attention over the 1M causal window, providing long-range global retrieval.',
  mlaOut: 'Multiplies the 96 head outputs by a full-rank sigmoid gate, then projects back to 7,168 dims through W_o.',
  denseMlp: 'The 33,792-wide dense SiTU-GLU feed-forward used only at L00.',
  moeRoute: 'FP32 linear scoring + sigmoid + auxiliary-loss-free bias correction picks the Top-16 of 896 experts.',
  moeDown: 'Stable LatentMoE first compresses 7,168 dims into a 3,584-dim latent space, cutting expert parameters and communication.',
  moeExperts: 'The 16 selected experts run SiTU-GLU in parallel in the 3,584-dim latent space and are summed by routing weight.',
  moeUp: 'RMSNorm on the merged latent result, then an up-projection back to the 7,168-dim hidden space.',
  moeShared: '2 shared experts (fused intermediate 6,144) process every token at full width.',
  moeJoin: 'Adds the up-projected routed branch and the shared-expert branch into the full feed-forward output.',
  outRead: 'After the 93 layers, one final depth AttnRes aggregation and RMSNorm are applied and the last position is taken.',
  logits: 'Projects the 7,168-dim last-position vector into 163,840 vocabulary scores.',
  sample: 'Samples by temperature or picks greedily to get the next token id.'
};
