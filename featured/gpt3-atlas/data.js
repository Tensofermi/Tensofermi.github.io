// GPT-3 175B (Brown et al., 2020 "Language Models are Few-Shot Learners") architectural specs.
const config = {
  layers: 96,
  hiddenSize: 12288,
  numHeads: 96,
  headDim: 128,
  ffnDim: 49152,
  vocabSize: 50257,
  contextLength: 2048,
  bandWidth: 128
};

const info = {
  tok: {
    tag: 'INPUT / BPE EMBEDDING', name: 'Token embedding',
    desc: 'Reuses GPT-2’s byte-level BPE tokenizer (50,257 tokens) and looks up a 12,288-dim vector by integer id. The same matrix is reused as the final LM head (weight tying).',
    rows: [['Vocabulary', '50,257'], ['Hidden size d_model', '12,288'], ['Tied weights', 'Yes (shared with the LM head)']]
  },
  pos: {
    tag: 'INPUT / ABSOLUTE POSITION', name: 'Absolute position embedding',
    desc: 'GPT-3 predates RoPE. It keeps a learned absolute position table W_pos (2,048 × 12,288), looks up row t and adds it to the token embedding element by element. That table is also what caps the context at 2,048.',
    rows: [['Max positions', '2,048'], ['Table shape', '2,048 × 12,288'], ['Encoding', 'Learned, absolute']]
  },
  embed: {
    tag: 'INPUT / RESIDUAL STREAM', name: 'Add the embeddings',
    desc: 'Adds the token and absolute position embeddings element by element, giving the single 12,288-dim initial residual stream H^(0). All 96 layers then accumulate onto this one stream.',
    rows: [['Residual streams', 'Single (1 × 12,288)'], ['Followed by', '96-layer Pre-LN decoder']]
  },
  backbone: {
    tag: 'DECODER-ONLY / 96 LAYERS', name: '96-layer decoder trunk',
    desc: '175B parameters, fully dense (100% used per token). Follows GPT-2’s Pre-LayerNorm layout. The paper (§2.1) says dense and locally banded sparse attention alternate across the 96 layers but does not give the order; this page assumes dense on even layers and banded on odd ones.',
    rows: [['Layers', 'L00–L95 (96 layers)'], ['Alternation (assumed)', '48 dense + 48 banded (illustrative)'], ['Share of weights used', '100% (175B dense)']]
  },
  ln: {
    tag: 'PRE-LAYER NORM', name: 'Pre-LayerNorm',
    desc: 'Subtracts the mean μ, divides by the standard deviation σ, then applies a per-channel scale γ and bias β. Unlike the modern RMSNorm, LayerNorm centres explicitly and has a learned bias.',
    rows: [['Normalised width', '12,288'], ['Mean / bias', 'Yes (μ, σ, γ, β)']]
  },
  denseAttn: {
    tag: 'DENSE CAUSAL MHA', name: 'Full causal multi-head attention',
    desc: 'Dense, fully causal layer (even layers on this page): one fused projection makes Q/K/V for 96 heads (128 dims each). Every position can attend to the whole history (0…t). No latent KV compression and no GQA grouping, so each layer caches the full 12,288-dim K and V.',
    rows: [['Attention heads', '96 heads × 128'], ['Visible range', 'Whole history 0…t (dense)'], ['KV per layer', '2 × 12,288 (FP16)']]
  },
  bandedAttn: {
    tag: 'LOCALLY BANDED SPARSE MHA', name: 'Locally banded sparse attention',
    desc: 'The GPT-3 paper (§2.1) only says it alternates dense attention with “locally banded sparse attention, similar to the Sparse Transformer (Child et al., 2019)”. It does not publish the parity, band width w or stride. This page places it on odd layers and illustrates it with a “local band + strided anchors” mask.',
    rows: [['Attention heads', '96 heads × 128'], ['What the paper says', 'Only “alternating locally banded sparse”'], ['Assumption here', 'Odd layers + Sparse Transformer pattern (illustrative)']]
  },
  ffn: {
    tag: 'DENSE FEED-FORWARD', name: '4× dense feed-forward (GELU)',
    desc: 'The classic two-layer MLP: up-project 4× (12,288 → 49,152) with a bias and approximate GELU (no SwiGLU gate branch, no MoE routing), then down-project back to 12,288. About two thirds of the model’s parameters live here.',
    rows: [['Intermediate size d_ff', '49,152 (4 × d_model)'], ['Activation', 'GELU (tanh approximation)'], ['Parameters per layer', '≈ 1.21B per layer']]
  },
  output: {
    tag: 'FINAL LN & TIED LM HEAD', name: 'Final LayerNorm and tied output head',
    desc: 'After the 96 layers, a final LayerNorm is applied and the last-position vector is multiplied by the transposed embedding matrix E_tok^T, giving 50,257 vocabulary logits from which the next token is sampled.',
    rows: [['Output vocabulary', '50,257'], ['Weights from', 'Reuses E_tok^T']]
  }
};

function isBandedLayer(i) {
  return i % 2 === 1;
}

function layerInfo(i) {
  const label = n => 'L' + String(n).padStart(2, '0');
  const banded = isBandedLayer(i);
  const kind = banded ? 'Banded Sparse' : 'Dense';
  return {
    tag: 'DECODER / LAYER ' + String(i).padStart(2, '0'),
    name: label(i) + ' · ' + kind,
    banded,
    kind,
    desc: banded
      ? 'Under this page’s parity assumption (the paper only says the two kinds alternate), this layer shows locally banded sparse causal attention, followed by the 49,152-wide dense GELU feed-forward.'
      : 'Under this page’s parity assumption (the paper only says the two kinds alternate), this layer shows standard full causal multi-head attention (dense MHA), where each position attends to all of 0…t, followed by the 49,152-wide dense GELU feed-forward.',
    rows: [
      ['Attention pattern', banded ? 'Locally banded sparse (odd layers, assumed)' : 'Full causal, dense (even layers, assumed)'],
      ['Heads', '96 heads × 128 (MHA)'],
      ['Feed-forward', '12,288 → 49,152 → 12,288 (GELU)'],
      ['Residual', 'Pre-LayerNorm, single-stream add']
    ]
  };
}
