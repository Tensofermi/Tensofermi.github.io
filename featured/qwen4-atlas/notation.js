// Unified symbol glossary and group descriptions for Qwen4-35B-A3B.
const axisNames = {
  B: 'Number of sequences in the batch',
  S: 'Tokens in one sequence (native limit 1,048,576)',
  T: 'Total token rows in this forward pass',
  N: 'Token rows assigned to this expert (or the whole sequence)',
  P: 'Number of 2×16×16 spatio-temporal patches in the image/video',
  'P′': 'Vision tokens after the 2×2 spatial merge'
};

const factorNames = {
  X: 'Single-stream sub-layer input after the 4-stream gated mixing read-out (2,048 dims)',
  H: '4 parallel residual streams (4 × 2,048 = 8,192 dims)',
  Hnorm: '4 streams after the grouped zero-centred RMSNorm (8,192 dims)',
  Xvis: 'Current patch features of the vision block (1,152 dims)',
  Xvn: 'Patch features after the vision LayerNorm (1,152 dims)',
  patch: 'Flattened 2×16×16 RGB spatio-temporal pixel block (1,536 dims)',
  Wpatch: '3D-conv spatio-temporal patch projection weights (1,536 × 1,152)',
  Wqkv: 'Fused vision Q/K/V projection weights (1,152 × 3,456)',
  QKV: 'Vision Q/K/V from the fused projection (3 × 1,152)',
  Qh: 'Query of vision head n after axial 2D RoPE (72 dims)',
  'Khᵀ': 'Transposed key of vision head n after axial 2D RoPE (72 dims)',
  'softmax(S/√72)': 'Bidirectional attention probabilities of vision head n',
  Vh: 'Value matrix of vision head n (72 dims)',
  Oh: 'Weighted read-out of vision head n (72 dims)',
  'concat(Oh)': '1,152-dim output of the 16 vision heads concatenated',
  Wo: 'Attention output projection weights',
  U: 'Merged features or SwiGLU up-branch feature matrix',
  W1: 'Layer 1 / gate-branch projection weights',
  W2: 'Layer 2 / down-branch projection weights',
  W3: 'Up-branch projection weights',
  A: 'Layer-1 linear output',
  F: 'Intermediate features after the non-linearity',
  Y: 'Final output of the current sub-block (2,048 dims)',
  WinjHC: 'Linear weights of the 4-stream scalar write gates (8,192 × 4)',
  Jhc: 'Raw logits of the 4-stream scalar write gates',
  Eple: '2,048-dim N-gram embedding from the 16-head hash lookup at layer 2 (L01), concatenated',
  WkPle: 'PLE 4-stream key projection weights (2,048 × 8,192)',
  WvPle: 'PLE shared value projection weights (2,048 × 2,048)',
  KpleRaw: 'Unnormalised 4-stream PLE keys (8,192 dims)',
  Vple: '2,048-dim PLE value vector shared by the 4 streams',
  WqkvGDN: 'Gated DeltaNet fused QKV projection weights (2,048 × 8,192)',
  QKVgdn: 'Fused Q (2,048) / K (2,048) / V (4,096) tensor before the short conv',
  WbGDN: 'Write-step β projection weights for 32 V heads (2,048 × 32)',
  B: 'Step logits of the 32 V heads',
  WaGDN: 'Scalar forget-gate projection weights for 32 V heads (2,048 × 32)',
  Agate: 'Decay-gate logits of the 32 V heads',
  WzGDN: 'DeltaNet output-gate projection weights (2,048 × 4,096)',
  Zgate: '32 × 128-dim sigmoid output-gate tensor',
  Og: '4,096-dim attention output after the sigmoid gate',
  WqQSA: 'QSA joint projection weights for the query Q and output gate G (2,048 × 8,192)',
  QG: 'Joint tensor of 16 × 256-dim queries and 16 × 256-dim output gates',
  WkQSA: 'QSA 2-head key projection weights (2,048 × 512)',
  WvQSA: 'QSA 2-head value projection weights (2,048 × 512)',
  K0: 'Unnormalised 2-head keys (512 dims)',
  V0: '2-head value matrix (2 × 256 dims)',
  Widx: 'Sparse indexer 4Q + 1K MQA projection weights (2,048 × 640)',
  QKidx: 'Joint tensor of the indexer’s 4 query heads (512 dims) and 1 key head (128 dims)',
  Qrot: '16-head queries after QK-norm and partial M-RoPE on the first 64 dims (256 dims)',
  'Krotᵀ': 'Transposed 2-head keys after QK-norm and partial M-RoPE on the first 64 dims (256 dims)',
  S: 'Query–key dot-product attention scores',
  P: 'Attention probabilities after the sparse causal softmax',
  O: 'Weighted value read-out (16 × 256 dims)',
  Wrouter: 'Linear scoring weights of the 256 routed experts (2,048 × 256)',
  Lroute: 'Raw routing score of each token for the 256 experts',
  Xe: '2,048-dim token rows assigned to expert e',
  Ye: '2,048-dim SwiGLU output of expert e',
  WshGate: 'Shared-expert scalar gate weights (2,048 × 1)',
  Lsh: 'Shared-expert gate logit of each token',
  Xlast: '2,048-dim last-position vector after the final 4-stream collapse',
  'Wlmᵀ': 'Transposed weights of the untied vocabulary head (2,048 × 248,320)',
  logits: 'Scores for the 248,320 candidate tokens'
};

const indexTerms = {
  bt: [tex`b,t`, 'b is the sequence in the batch, t the token position'],
  t: ['t', 'Position of the current token in the sequence'],
  td: [tex`t,d`, 't is the token position, d the hidden channel'],
  ij: [tex`i,j`, 'i is the matrix row index, j the column index'],
  eps: [tex`\varepsilon`, 'Tiny stability constant against division by zero (10⁻⁶)'],
  sigma: [tex`\sigma`, 'Sigmoid function 1/(1+e⁻ˣ)'],
  concat: [tex`\Vert`, 'Concatenate tensors along the feature axis'],
  colon: [':', 'Every component of that axis']
};

const localTerms = {
  'Encode the input sequence': [['s_b', 'The b-th input text in the batch'], [tex`\operatorname{tokenize}`, 'Split into token ids'], [tex`\mathrm{id}_{bt}`, 'Integer vocabulary id from 0 to 248,319'], indexTerms.bt],
  'Read embedding rows': [[tex`\mathrm{id}_{bt}`, 'Vocabulary id at this position'], [tex`E_{\mathrm{tok}}`, 'Untied 248,320 × 2,048 embedding table'], [tex`X_{\mathrm{emb}}`, '2,048-dim input embedding from the lookup'], ['v', 'Runs over vocabulary rows'], indexTerms.bt, indexTerms.colon],
  'Unfold 2×16×16 spatio-temporal patches': [[tex`\mathrm{tube}_p`, 'The p-th 2×16×16 RGB spatio-temporal pixel block'], ['P_X', 'Flattened pixel matrix (1,536 dims per row)'], indexTerms.colon],
  'Bilinearly interpolated 2D position embedding': [[tex`X_{\mathrm{vis}}`, '1,152-dim vision patch features'], [tex`E_{\mathrm{pos}}`, 'Learned 48×48 (2,304) 2D position grid'], [tex`\alpha_{pq}`, 'Bilinear interpolation weights of the 4 neighbours']],
  'Mean and variance': [[tex`X_{\mathrm{vis}}`, 'Current vision block input'], [tex`\mu_p`, 'Channel mean of patch p'], [tex`\sigma_p^2`, 'Channel variance of patch p']],
  'Standardise and apply the affine scale': [[tex`X_{\mathrm{vis,norm}}`, 'LayerNorm output'], [tex`\gamma_j,\beta_j`, 'Learned scale and bias'], indexTerms.eps],
  'Split QKV and apply axial 2D RoPE': [['Z_{qkv}', 'Fused vision QKV projection'], ['Q,K,V', '16 heads × 72-dim vision queries, keys and values'], [tex`\operatorname{RoPE}_{2\mathrm{D}}^{\mathrm{axial}}`, 'Rotated separately along the height and width axes (all 72 dims)'], indexTerms.concat],
  'Vision attention softmax': [['S_{ij}', 'Patch dot-product scores of vision head n'], ['P_n', 'Bidirectional vision attention probabilities'], ['P', 'Patches in the current image/video']],
  '2×2 spatial merge': [[tex`X_{\mathrm{vis}}`, 'Output of the 27 ViT layers'], ['U', '4,608-dim vector from 4 neighbouring patches'], ['g', 'Grid position after merging']],
  'Replace the image and video placeholders': [[tex`X_{\mathrm{emb}}`, 'Multimodal sequence embeddings'], ['Y', '2,048-dim vision features after the projector'], [tex`\mathcal I_{\mathrm{img}},\mathcal I_{\mathrm{vid}}`, 'Indices of the image/video placeholders']],
  'Compute 32 inverse frequencies and T/H/W phases': [[tex`\omega_k`, 'Inverse frequency of rotation pair k at base 10⁷'], [tex`p^{(a)}_t`, 'Coordinates on the three axes: time T, height H, width W'], [tex`\theta^{(a)}_{tk}`, 'Rotation phase angles of the three axes']],
  'Reassemble the spectrum interleaved as [11, 11, 10]': [[tex`\Phi_{t,k}`, 'Rotation angles of the reassembled 64-dim partial M-RoPE'], [tex`\theta^{(T)},\theta^{(H)},\theta^{(W)}`, 'T/H/W phases']],
  'Copy into 4 parallel residual streams': [[tex`X_{\mathrm{emb}}`, '2,048-dim multimodal input embedding'], [tex`H^{(0)}`, 'Initial residual stream, 4 × 2,048 = 8,192 dims'], indexTerms.concat],
  'Low-rank SiLU down-projection': [[tex`\widehat H`, '4 streams after the grouped RMSNorm'], [tex`W_{\mathrm{down}}^{\mathrm{hc}}`, '8,192 → 256 mixing down-projection'], [tex`Z_{\mathrm{hc}}`, '256-dim low-rank mixing bottleneck']],
  'Sigmoid into 4-stream per-channel gates': [[tex`Z_{\mathrm{hc}}`, '256-dim bottleneck features'], [tex`W_{\mathrm{up}}^{\mathrm{hc}}`, '256 → 8,192 up-projection'], [tex`M_{\mathrm{hc}}`, '4 × 2,048 per-channel read gates'], indexTerms.sigma],
  'Read the sub-layer input as a weighted 4-stream mean': [[tex`M_{\mathrm{hc}}`, '4-stream per-channel gate weights'], [tex`\widehat H`, 'Normalised 4 streams'], ['X', '2,048-dim sub-layer input from the weighted sum']],
  'Produce 4-stream scalar write gates': [[tex`J_{\mathrm{hc}}`, 'Linear logits of the 4-stream write gates'], ['g_{tc}', 'Scalar write weight of each stream in (0, 2)'], indexTerms.sigma],
  'Write back into the 4 residual streams with the scalar gates': [['H', '4-stream residual bus before the write'], ['g_{tc}', 'Scalar write gate of stream c'], ['Y', 'Output of the current attention or MoE sub-layer'], ["H'", '4 residual streams after the update']],
  'Extract 2-gram and 3-gram windows within the segment': [[tex`\mathrm{id}_{t-k}`, 'Raw vocabulary id k steps back'], ['s_t', 'Start of the current segment (after the previous eos)'], [tex`\mathrm{id}_{\mathrm{eos}}`, 'Segment-boundary padding id (248,044)'], [tex`\tilde{\mathrm{id}}_{t,k}`, 'Window ids isolated across segments']],
  '16-head SplitMix64 prime hashing': [['m_k', '63-bit odd multiplier from SplitMix64'], ['p_r', 'Prime table length (order 10⁷) of head r'], [tex`\mathrm{off}_r`, 'Start offset of head r in the concatenated table'], [tex`\mathrm{idx}_{tr}`, 'Lookup index of hash head r']],
  'Look up the 20.48B hash table and concatenate 16 heads': [[tex`E_{\mathrm{ngram}}`, '160,003,584 × 128 N-gram table (20.48B)'], [tex`E_{\mathrm{ple}}`, '2,048-dim phrase embedding from 16 heads × 128 dims concatenated']],
  'Scaled dot product per stream': [[tex`K_{\mathrm{ple}}`, 'Grouped-normalised 4-stream PLE keys'], [tex`Q_{\mathrm{ple}}`, 'Grouped-normalised 4-stream hidden queries'], ['u_{tc}', 'Match score of stream c for the current n-gram']],
  'Signed-sqrt squashing and sigmoid gate': [['u_{tc}', 'Raw scaled dot product'], [tex`\tilde u_{tc}`, 'Gate logit after the signed-sqrt squash'], [tex`V_{\mathrm{ple}}`, 'Shared 2,048-dim phrase value'], ['G_{tc,:}', '4-stream phrase features after gating'], indexTerms.sigma],
  'Length-4 dilated causal conv (d = 3) and SiLU': [['G', '4-stream PLE features after the gate'], [tex`W^{(\mathrm{ple})}`, 'Depth-wise causal conv kernel of length 4, dilation 3'], ['C', 'Local phrase context from the dilated conv']],
  'Add the residual and write into the 4-stream bus': [[tex`Y_{\mathrm{ple}}`, 'Gated features plus the dilated-conv residual'], ['H', '4 residual streams of L01 (layer 2)']],
  'Length-4 causal conv along the sequence plus SiLU': [[tex`Z_{qkv}^{\mathrm{gdn}}`, 'Fused Q/K/V linear projection (8,192 dims)'], [tex`W^{(\mathrm{conv})}`, 'Per-channel length-4 depth-wise causal conv kernel'], ['U', 'Short conv + SiLU output']],
  'Split into 16 QK heads and 32 V heads': [['Q,K', '16 query/key heads of 128 dims'], ['V', '32 value heads of 128 dims (2× grouped value attention)']],
  'Group-reuse Q/K, L2-normalise and scale': [['q,k', 'Raw 16-head queries and keys'], [tex`\hat k_{th}`, 'Keys reused for 32 heads and L2-normalised'], [tex`\tilde q_{th}`, 'Query, L2-normalised and divided by √128'], indexTerms.eps],
  'Per-head log decay g': [[tex`A_{\log,h}`, 'Learned log decay rate of V head h'], [tex`(A_g)_{th}`, 'Decay-gate linear projection'], [tex`b_{\mathrm{dt},h}`, 'Time-step bias'], ['g_{th}', 'Non-positive per-head log decay']],
  'Turn into scalar decay α and step β': [['g_{th}', 'Per-head log decay ≤ 0'], [tex`\alpha_{th}`, 'Per-head scalar forget gate in (0, 1]'], [tex`\beta_{th}`, 'Per-head delta update step in (0, 1)'], indexTerms.sigma],
  'Decay the old state by the per-head scalar': [['S_{t-1,h}', '128×128 FP32 state matrix from the previous step'], [tex`\alpha_{th}`, 'Per-head scalar forget gate exp(g)'], [tex`\widetilde S_{th}`, 'Old state matrix after decay']],
  'Read the prediction from the decayed state': [[tex`\widetilde S_{th}`, 'Old state matrix after decay'], [tex`\hat k_{th}`, 'Current normalised key vector'], [tex`\hat v_{th}`, 'Old memory’s prediction of the current value']],
  'Step-scaled value residual': [['v_{th}', 'Current true value vector'], [tex`\hat v_{th}`, 'Old memory’s predicted value'], [tex`\beta_{th}`, 'Per-head write step size'], [tex`\delta_{th}`, 'Scaled delta correction vector']],
  'Outer-product correction gives the new FP32 state': [[tex`\widetilde S_{th}`, 'Decayed old state'], ['S_{t-1,h}', 'State matrix from the previous step'], [tex`\alpha_{th}`, 'Per-head scalar forget gate'], [tex`\beta_{th}`, 'Write step'], [tex`\hat k_{th}`, 'Normalised key'], [tex`\delta_{th}`, 'Step-scaled residual'], ['v_{th}', 'Current true value'], ['S_{th}', 'Updated FP32 state (2.0 MiB per layer)']],
  'Read this step’s output with the scaled query': [['S_{th}', 'Current, latest state matrix'], [tex`\tilde q_{th}`, 'Normalised and scaled query'], ['o_{th}', '128-dim output of V head h']],
  'Per-head RMSNorm and sigmoid gate': [['o_{th}', 'DeltaNet recurrence output'], ['Z_g', '4,096-dim output-gate projection'], [tex`\tilde o_{thd}`, 'Output after RMSNorm times the sigmoid gate'], indexTerms.sigma],
  'Split the query Q and the output gate G': [['Z_{qg}', '8,192-dim joint projection'], ['Q_{th}', '256-dim query of head h'], ['G_{th}', '256-dim output-gate logit of head h'], indexTerms.concat],
  'RMSNorm the 16 Q heads and 2 K heads': [['Q_{th},(K_0)_{tg}', 'Raw queries and keys'], [tex`\hat q_{th},\hat k_{tg}`, 'Per-head 256-dim zero-centred RMSNorm output']],
  'Rotate only the first 64 dims (the last 192 stay NoPE)': [[tex`\operatorname{RoPE}_{64}`, '3D interleaved M-RoPE rotation of the first 64 dims'], [tex`\widetilde Q,\widetilde K`, 'Partially rotated queries and keys'], indexTerms.concat],
  'Split 4 Q heads and 1 shared K head': [[tex`Z_{qk}^{\mathrm{idx}}`, '640-dim joint projection of the indexer'], [tex`\tilde q^{\mathrm{idx}}_{th}`, '4 index query heads of 128 dims (with M-RoPE on the first 64 dims)'], [tex`K^{\mathrm{idx}}`, 'Single shared 128-dim index key']],
  'Mean-pool every 4 tokens and add the block-start M-RoPE': [[tex`\bar k_b`, 'Mean-compressed key of 4-token block b'], [tex`\mathrm{pos}_{4b}`, '3D position of the block’s first token'], [tex`\tilde k^{\mathrm{idx}}_b`, 'Normalised and rotated block index key']],
  '4-head ReLU dot products summed into block relevance': [[tex`\tilde q^{\mathrm{idx}}_{th}`, '4 index query heads'], [tex`\tilde k^{\mathrm{idx}}_b`, 'Compressed key of 4-token block b'], ['s_{t,b}', 'Sparse relevance of position t to past block b']],
  'Causally pick the Top-512 blocks and append the current tail block': [['s_{t,:}', 'Scores of all valid complete past blocks'], [tex`\mathcal I_{\mathrm{tail}}(t)`, 'Past slots inside the current tail block (fewer than 4 tokens)'], [tex`\mathcal I_t`, 'KV index set finally sent to sparse attention (≤ 2,051)']],
  'Scale and mask non-Top-K positions': [['S_{h,ij}', 'Dot-product scores of head h'], [tex`\mathcal I_i`, 'Sparse KV index set chosen by the indexer for position i'], ['A_{h,ij}', 'Scores after the sparse causal mask']],
  'FP32 softmax over the sparse set': [['A_{h,ij}', 'Sparse scores after the mask'], ['P_{h,ij}', 'Attention weights normalised only over the sparse set I_i']],
  'Multiply by the sigmoid output gate': [['O_{th}', 'Outputs of the 16 QSA heads'], ['G', '4,096-dim output-gate projection'], [tex`O_{\mathrm{gated}}`, 'Gated features fed into W_o'], indexTerms.sigma],
  'FP32 softmax probabilities': [[tex`L_{\mathrm{route}}`, 'Raw routing scores of the 256 experts'], ['p_{te}', 'FP32 softmax routing probabilities']],
  'Pick the Top-8 and renormalise the weights': [['p_{t,:}', 'Distribution over the 256 experts'], ['I_t', 'The 8 experts selected at position t'], ['w_{te}', 'Top-8 renormalised mixing weights (sum to 1)']],
  'Gather token rows by expert': [['X', '2,048-dim MoE input'], ['X_e', 'Token sub-batch routed to expert e'], ['I_t', 'Selected experts']],
  'SwiGLU gated activation': [['G_{ij}', 'Gate-branch output'], ['U_{ij}', 'Up-branch output'], ['F_{ij}', 'SiLU(G) ⊙ U activation result']],
  'Weighted sum of the 8 expert outputs': [['w_{te}', 'Renormalised routing weights'], ['Y_e', 'Output of routed expert e'], [tex`Y_{\mathrm{routed}}`, 'Weighted sum of the 8 experts']],
  'Apply the shared expert’s sigmoid scalar gate': [[tex`l_{\mathrm{sh}}`, 'Shared-expert scalar gate logit'], [tex`Y^{\mathrm{raw}}`, 'Raw output of the shared SwiGLU'], [tex`Y_{\mathrm{shared}}`, 'Shared-expert output after the scalar gate'], indexTerms.sigma],
  'Merge routed and shared branches': [[tex`Y_{\mathrm{routed}}`, 'Summed output of the 8 routed experts'], [tex`Y_{\mathrm{shared}}`, 'Output of the 1 gated shared expert'], ['Y', 'Full sparse MoE sub-layer output']],
  'Take the last position': [['X', 'Single 2,048-dim stream after the final 4-stream collapse'], [tex`X_{\mathrm{last}}`, 'Last-position vector used to predict the next token']],
  'Sample, or take the argmax id': [[tex`L_{\mathrm{vocab}}`, 'Scores for the 248,320 vocabulary entries'], [tex`\tau`, 'Sampling temperature'], [tex`\mathrm{id}_{t+1}`, 'Id of the newly generated token']],
  'Concatenate the trunk representation and the shifted embedding': [[tex`h^{\mathrm{main}}_t`, 'Output vector of the trunk’s last layer'], [tex`E_{\mathrm{tok}}`, 'Reused trunk embedding table'], [tex`H^{\mathrm{mtp}}_t`, 'Fused representation fed into the 1-layer full-attention MTP block'], indexTerms.concat],
  'The shared LM head outputs multi-step draft distributions': [[tex`H^{\mathrm{mtp,out}}_t`, 'Output of the 1-layer full-attention MTP block'], [tex`W_{\mathrm{lm}}^{\top}`, 'Shared vocabulary head weights'], [tex`L^{\mathrm{mtp}}_{t+2}`, 'Vocabulary scores of the look-ahead draft token']]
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
      [out, 'Output after the zero-centred RMSNorm'],
      [step.normGrouped ? tex`\nu_{tc}` : tex`\nu_t`, step.normGrouped ? 'RMS over the 2,048 channels of stream c' : 'RMS over all channels of the row'],
      [tex`w_d`, 'Zero-initialised scale offset (effective gain 1 + w_d)'],
      indexTerms.eps
    ];
  }
  return localTerms[step.name] || [];
}

function shapeTerms(step) {
  const dimensions = step.factors ? [step.factors[1], step.factors[2], step.factors[4]].join(' ') : step.shape;
  const names = [...new Set((dimensions || '').match(/(?<![A-Za-z0-9])(?:P′|[BSTNP])(?![A-Za-z0-9])/g) || [])];
  return names.filter(n => axisNames[n]).map(n => [sym(n), axisNames[n]]);
}

const groupContext = {
  ids: 'The tokenizer maps the input text to integer ids in the 248,320-entry vocabulary; the raw ids are also kept as lookup keys for the layer-2 N-gram PLE.',
  lookup: 'Looks up the separate embedding table by integer id, giving a 2,048-dim vector (not tied to the LM head).',
  vpatch: '2×16×16 3D-conv patches mapped to 1,152 dims, plus a bilinearly interpolated 48×48 2D position embedding.',
  vit: 'The 27-layer native ViT uses 16-head (d = 72) all-to-all attention with axial 2D RoPE, followed by a 4,304-wide GELU-tanh MLP.',
  vmerge: 'The PatchMerger first LayerNorms each patch, then merges 2×2 neighbours into 4,608 dims and aligns them to 2,048 dims through a two-layer MLP.',
  merge: 'Writes the aligned image/video features into the media placeholder positions of the sequence with masked_scatter.',
  mrope: 'Builds the partial 3D M-RoPE frequencies for the first 64 dims, interleaved as [11, 11, 10] (rope_theta = 10⁷); the other 192 dims stay NoPE.',
  hcExpand: 'Copies the 2,048-dim embedding 4 times along channels, building the 4-stream parallel residual bus (8,192 dims) that runs through all 40 layers.',
  hcRead: 'Grouped zero-centred RMSNorm on the 4 streams; a 256-dim low-rank bottleneck produces per-channel read gates whose mean gives the output X, and the 4-stream 2σ write gates are predicted.',
  hcWrite: 'Writes the attention or MoE sub-layer output back into the 4 parallel residual streams with their own 2σ scalar weights.',
  pleHash: 'Runs only at L01 (1-based layer 2): 16 prime hash heads look up the 2-gram/3-gram table (20.48B, can be offloaded to host memory).',
  pleInject: 'Projects the 2,048-dim phrase embedding into 4 stream keys and 1 shared value, injected into the 4 streams through a signed-sqrt gate and a dilated conv (k = 4, d = 3).',
  gdnQkv: 'Jointly projects 8,192 dims of Q/K/V, applies a length-4 causal short conv and SiLU, reuses the 16 Q/K heads 2× for the 32 V heads and L2-normalises.',
  gdnGate: 'Produces the per-head scalar forget gate α = exp(−e^{A_log}·softplus(a+b_dt)) and the delta write step β = σ(b) for the 32 V heads.',
  gdnRec: 'Updates each layer’s constant 2.0 MiB state matrix (32×128×128) with the gated delta rule in FP32. O(1) decode.',
  gdnOut: 'Per-head RMSNorm on the 32 V heads’ outputs times a sigmoid gate, then W_o projects back to 2,048 dims.',
  qsaQkv: 'One projection makes the 16-head Q and the 4,096-dim output gate G, with 2-head GQA KV, per-head QK-norm and 3D M-RoPE on the first 64 dims.',
  qsaIndex: 'The 4:1 MQA indexer mean-compresses every 4 past keys into one block, scores them with a 4-head ReLU sum and picks the Top-512 blocks (2,048 tok + the tail block).',
  qsaAttn: '16:2 GQA runs the scaled dot product and softmax only on the sparse set chosen by the indexer (≤ 2,051 positions), capping the long-context cost.',
  qsaOut: 'Multiplies the 16 head outputs by a full-rank sigmoid output gate, then W_o projects back to 2,048 dims.',
  moeRoute: 'Linear scores over 256 dims, an FP32 softmax, then the Top-8 experts are picked and their weights renormalised to sum to 1.',
  moeExperts: 'The 8 selected SwiGLU experts (intermediate 512) compute in parallel and are summed back to 2,048 dims by routing weight.',
  moeShared: '1 shared SwiGLU expert (intermediate 512) processes every token; its output is multiplied by a scalar sigmoid gate.',
  moeJoin: 'Adds the 8 routed experts’ output and the gated shared expert’s output into the full MoE sub-layer output.',
  outCollapse: 'After 40 layers, the final hyper_connection_mixer collapses the 4 streams by weighted mean into one 2,048-dim stream and takes the last position.',
  logits: 'Projects the 2,048-dim last-position vector into 248,320 vocabulary scores.',
  sample: 'Picks the next token id according to the sampling temperature and top-p/top-k.',
  mtp: 'A ~2B, 1-layer full-attention hybrid MTP head that reuses the trunk embeddings and supports multi-step speculative decoding in inference engines.'
};
