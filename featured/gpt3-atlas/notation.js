// Unified symbol glossary and group descriptions for GPT-3 175B.
const axisNames = {
  B: 'Number of sequences in the batch',
  S: 'Tokens in one sequence (at most 2,048)',
  T: 'Total token rows in this forward pass'
};

const factorNames = {
  X: '12,288-dim sub-layer input after Pre-LayerNorm',
  Wqkv: 'Fused projection weights producing Q, K and V (12,288 × 36,864)',
  QKV: 'Flat Q/K/V from the fused projection (before the bias)',
  Q: 'Query matrix of head h (128 dims)',
  'Kᵀ': 'Transposed key matrix of head h (128 dims)',
  S: 'Query–key dot-product scores of head h',
  P: 'Causal attention probabilities of head h',
  V: 'Value matrix of head h (128 dims)',
  O: '128-dim output of head h after weighting',
  Ocat: '12,288-dim matrix of the 96 heads concatenated along channels',
  Wo: 'Multi-head attention output projection (12,288 × 12,288)',
  Y: 'Linear projection output (before the bias)',
  W1: 'FFN layer-1 4× up-projection weights (12,288 × 49,152)',
  A: 'Up-projection output (49,152 dims)',
  F: '49,152-dim intermediate features after GELU',
  W2: 'FFN layer-2 down-projection weights (49,152 × 12,288)',
  Xlast: '12,288-dim last-position vector after the final LayerNorm',
  'Etokᵀ': 'Transposed vocabulary matrix shared with the input embedding (12,288 × 50,257)',
  logits: 'Unnormalised scores for the 50,257 candidate tokens'
};

const indexTerms = {
  bt: [tex`b,t`, 'b is the sequence in the batch, t the token position (0…2047)'],
  t: ['t', 'Token position index'],
  td: [tex`t,d`, 't is the token position, d the hidden channel'],
  eps: [tex`\varepsilon`, 'Stability constant that keeps the variance away from zero (10⁻⁵)'],
  concat: [tex`\Vert`, 'Concatenate along the feature axis'],
  colon: [':', 'Every component of that axis']
};

const localTerms = {
  'Byte-level BPE tokenisation': [['s_b', 'The b-th raw text in the batch'], [tex`\operatorname{BPE}`, 'Byte-level BPE tokenizer'], [tex`\mathrm{id}_{bt}`, 'Vocabulary id from 0 to 50,256'], indexTerms.bt],
  'Embedding lookup': [[tex`\mathrm{id}_{bt}`, 'Vocabulary id'], [tex`E_{\mathrm{tok}}`, 'Shared 50,257 × 12,288 embedding matrix'], [tex`X_{\mathrm{tok}}`, 'Embedding vector from the lookup'], ['v', 'Runs over vocabulary rows'], indexTerms.bt, indexTerms.colon],
  'Look up by position index': [[tex`W_{\mathrm{pos}}`, 'Learned 2,048 × 12,288 absolute position table'], [tex`X_{\mathrm{pos}}`, 'Absolute position vector for position t'], indexTerms.t, indexTerms.colon],
  'Add token and position embeddings': [[tex`X_{\mathrm{tok}}`, 'Token vector'], [tex`X_{\mathrm{pos}}`, 'Position vector'], [tex`H^{(0)}`, 'Initial single residual stream fed into L00'], indexTerms.bt],
  'Add the fused projection bias': [['Z_{qkv}', 'QKV matrix product'], ['b_{qkv}', '36,864-dim fused bias vector'], ["Z'_{qkv}", 'QKV projection after the bias']],
  'Split out Q, K, V and 96 heads': [["Z'_{qkv}", '36,864-dim fused QKV'], ['Q_h,K_h,V_h', '128-dim query, key and value of head h'], indexTerms.concat],
  'Scale by √128 and apply the lower-triangular mask': [['S_{h,ij}', 'Raw dot-product scores of head h'], ['A_{h,ij}', 'Scores after scaling and masking the future']],
  'Softmax over past positions': [['A_{h,ij}', 'Scores after the causal mask'], ['P_{h,ij}', 'Attention weights of head h (each row sums to 1)']],
  'Illustration: banded + strided anchor set': [[tex`\mathcal A_i`, 'Earlier positions that i may attend to under the illustrative rule (not a published GPT-3 hyperparameter)'], ['w', 'Band width / stride used for the illustration']],
  'Scale and softmax over the sparse set': [['S_{h,ij}', 'Dot-product scores of the sparse candidates'], [tex`\mathcal A_i`, 'Banded + strided causal visible set (−∞ outside it)'], ['P_{h,ij}', 'Sparse normalised attention weights (0 outside the set)']],
  'Concatenate the 96 head outputs': [['O_h', '128-dim read-out of head h'], [tex`O_{\mathrm{cat}}`, 'Full multi-head output, concatenated back to 12,288 dims']],
  'Add the output bias': [['Y_t', 'Output linear projection'], ['b_o', 'Attention output bias'], ["Y'_t", 'Attention update about to be added to the residual stream']],
  'Residual add, single stream': [['H_{td}', 'Residual stream before this sub-layer'], ["Y'_{td}", 'Update from the current attention or FFN sub-layer'], ["H'_{td}", 'Residual stream after the update']],
  'Add the first-layer bias': [['A_{tj}', 'Up-projection matrix product'], ['b_1', '49,152-dim up-projection bias'], ['D_{tj}', 'Activation input before GELU']],
  'Apply the tanh-approximated GELU': [['D_{tj}', '49,152-dim features after the bias'], ['F_{tj}', 'Intermediate features after the smooth GELU']],
  'Add the down-projection bias': [['Y_t', 'Down-projection matrix product'], ['b_2', '12,288-dim down-projection bias'], ["Y'_t", 'Feed-forward update about to be written back to the residual stream']],
  'Take the last position': [['X', 'Output after the final LayerNorm'], [tex`X_{\mathrm{last}}`, 'Last-position vector used to predict the next token']],
  'Sample, or take the argmax': [[tex`L_{\mathrm{vocab}}`, 'Scores for the 50,257 candidate tokens'], [tex`\tau`, 'Sampling temperature'], [tex`\mathrm{id}_{t+1}`, 'Id of the newly generated token']]
};

function glossaryFor(key, step) {
  if (step.factors) {
    const f = step.factors;
    const terms = [0, 3, 5].map(i => [sym(f[i]), factorNames[f[i]] || f[i]]);
    terms.push(['i,j,k', 'i picks the output row, j the output column, k runs over the shared inner dimension and sums the products.']);
    if (f.some(l => typeof l === 'string' && l.includes('ᵀ'))) terms.push([tex`\top`, 'Matrix transpose.']);
    return terms;
  }
  if (step.lnSymbols) {
    const [inp, out] = step.lnSymbols;
    return [
      [inp, '12,288-dim residual stream before LayerNorm'],
      [out, 'Normalised sub-layer input'],
      [tex`\mu_t`, 'Mean over all 12,288 channels at position t'],
      [tex`\sigma_t^2`, 'Channel variance at position t'],
      [tex`\gamma_d,\beta_d`, 'Learned per-channel scale and shift'],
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
  bpe: 'Encodes raw text into integer ids with GPT-2’s 50,257-entry byte-level BPE vocabulary.',
  tokLookup: 'Takes the 12,288-dim token vector from the shared embedding table by integer id (weight tying inferred from GPT-2).',
  posLookup: 'Takes the position vector for the current position from the learned 2,048-row absolute table (GPT-2’s position encoding).',
  embAdd: 'Adds the token vector and the absolute position vector to initialise the single residual stream H^(0).',
  preLn: 'GPT-2’s Pre-LN layout: a full LayerNorm before every sub-layer (subtract the mean, divide by the std, multiply by γ, add β).',
  qkv: 'As in the GPT-2 code, one fused projection produces Q, K and V for 96 heads; every layer caches the uncompressed 12,288-dim K and V.',
  denseScore: 'The dense, fully causal layer (even layers on this page) runs standard scaled dot-product multi-head attention over the whole causal history.',
  bandedScore: 'The paper (§2.1) only says dense attention and Sparse-Transformer-style locally banded sparse attention “alternate”; it does not give the parity, band width or stride. This page puts it on odd layers and illustrates it with a “band + strided anchors” mask.',
  attnOut: 'Concatenates the 96 heads’ 128-dim outputs and projects back to 12,288 dims through W_o and a bias.',
  resAdd: 'Adds the sub-layer output straight back to the unnormalised single residual stream, the gradient highway.',
  ffnUp: 'Up-projects the 12,288 dims 4× to 49,152 and applies the classic tanh-approximated GELU.',
  ffnDown: 'Projects the 49,152-dim intermediate activations back to 12,288, ready to add to the residual stream.',
  finalLn: 'After the 96-layer trunk, one last LayerNorm is applied and the last position is taken.',
  tiedHead: 'Reuses the transposed embedding matrix E_tok^T to map 12,288 dims to 50,257 vocabulary scores.',
  sample: 'Produces the next token id by greedy choice or temperature softmax sampling.'
};
