// Llama 3.1-8B (Meta, 2024 "The Llama 3 Herd of Models") exact architectural specs.
const config = {
  layers: 32,
  hiddenSize: 4096,
  numHeads: 32,
  numKvHeads: 8,
  headDim: 128,
  kvGroups: 4,
  interSize: 14336,
  vocabSize: 128256,
  contextLength: 131072,
  rmsNormEps: 1e-5,
  ropeTheta: 500000.0,
  ropeFactor: 8.0,
  ropeLowFreqFactor: 1.0,
  ropeHighFreqFactor: 4.0,
  ropeOrigMaxPos: 8192,
  tieWordEmbeddings: false,
  totalParams: 8030261248,
  kvBytesPerTokBf16: 131072
};

const info = {
  tok: {
    tag: 'INPUT / TIKTOKEN BPE EMBEDDING', name: 'Token embedding',
    desc: 'A 128,256-entry Tiktoken BPE vocabulary (4× Llama 2’s 32K, which noticeably shortens Chinese, English and code). Integer ids look up 4,096-dim token vectors. Unlike GPT-3, no absolute position vector is added and the table is not tied to the output head.',
    rows: [['Vocabulary', '128,256'], ['Hidden size d_model', '4,096'], ['Embedding parameters', '525.34M (untied)']]
  },
  rope: {
    tag: 'POSITION / 128K SMOOTH ROPE', name: 'Llama 3.1 RoPE frequency table',
    desc: 'The (cos, sin) rotation table for the whole sequence is computed once at the entry of LlamaModel.forward and broadcast to the attention of all 32 layers. With base θ = 500,000, the 64 frequency pairs are split by wavelength into three bands: 29 high-frequency pairs unchanged, 6 mid-frequency pairs smoothly interpolated, 29 low-frequency pairs divided by 8, extending 8K smoothly to 128K.',
    rows: [['Base θ', '500,000'], ['Frequency bands', '29 high / 6 transition / 29 low (÷8)'], ['Context supported', '131,072 (128K)']]
  },
  backbone: {
    tag: 'DECODER-ONLY / 32 LAYERS', name: '32-layer modern dense trunk',
    desc: '32 structurally identical, bias-free Pre-RMSNorm decoder layers (218.11M parameters each, 6.98B in the trunk, exactly 8.03B in the model, all of it active). Each layer runs Pre-RMSNorm → 32:8 GQA + RoPE → residual add → Pre-RMSNorm → SwiGLU → residual add.',
    rows: [['Layers', 'L00–L31 (32 identical layers)'], ['Parameters per layer', '218.11M (Attn 41.94M + FFN 176.16M)'], ['Total parameters', '8,030,261,248 (8.03B)']]
  },
  rms: {
    tag: 'PRE-RMSNORM (NO BIAS)', name: 'Pre-RMSNorm',
    desc: 'LlamaRMSNorm casts to FP32 inside the norm to compute the per-row RMS denominator √(mean(h²) + 10⁻⁵) and rescale, then casts back to the input precision (BF16) before multiplying by the learned per-channel gain γ (self.weight * hidden_states.to(input_dtype)). Compared with GPT-3’s LayerNorm, the mean subtraction μ and the bias β are gone.',
    rows: [['Normalised width', '4,096'], ['Stability term ε', '10⁻⁵ (FP32 inside the norm only)'], ['Parameters', 'γ only (4,096 · applied in BF16)']]
  },
  gqa: {
    tag: 'GROUPED-QUERY ATTENTION (32:8)', name: 'Grouped-query attention (GQA)',
    desc: 'All 32 layers use 32 query heads and 8 KV heads (groups of 4 share), with no linear biases at all. After the pairwise planar RoPE rotation of Q and K, the eager reference code expands K and V to 32 heads with repeat_kv (expand + reshape, which really copies the tensor). The KV cache still holds only 8 heads (4× less than MHA), and fused kernels (FlashAttention, vLLM) index the groups directly without copying.',
    rows: [['Heads', '32 Q heads / 8 KV heads × 128'], ['BF16 KV per layer', '4 KiB/tok (128 KiB/tok over 32 layers)'], ['Linear biases', 'None (attention_bias = false)']]
  },
  ffn: {
    tag: 'SWIGLU FEED-FORWARD (3.5×)', name: 'SwiGLU gated feed-forward',
    desc: 'The three-matrix gated feed-forward of modern LLMs: bias-free gate_proj and up_proj project 4,096 dims up to 14,336 (3.5×) in parallel, SiLU(G) ⊙ U gates them, and down_proj maps back to 4,096. 176.16M parameters per layer (about 80.8% of the layer).',
    rows: [['Intermediate size d_ff', '14,336 (3.5 × d_model)'], ['Gating', 'SiLU(G) ⊙ U (three bias-free matrices)'], ['Parameters per layer', '176.16M per layer']]
  },
  output: {
    tag: 'FINAL RMSNORM & UNTIED LM HEAD', name: 'Final RMSNorm and untied output head',
    desc: 'After the 32 layers, a final RMSNorm is applied, the last position’s 4,096-dim vector is taken, and a separately learned, bias-free lm_head projects it to 128,256 vocabulary logits (tie_word_embeddings = false, adding 525.34M parameters).',
    rows: [['Output vocabulary', '128,256'], ['Tied weights', 'No (separate W_lm, 525.34M)'], ['Precision', 'BF16 (~14.96 GiB of weights)']]
  }
};

function layerInfo(i) {
  const label = 'L' + String(i).padStart(2, '0');
  return {
    tag: 'DECODER / LAYER ' + String(i).padStart(2, '0'),
    name: label + ' · GQA 32:8 + SwiGLU',
    desc: 'All 32 layers of Llama 3.1-8B are identical: two FP32 Pre-RMSNorms, one 32:8 grouped-query causal attention (with 128K smoothed RoPE; only 4 KiB/tok of KV cache per layer) and one 14,336-wide bias-free SwiGLU feed-forward block.',
    rows: [
      ['Attention', '32 Q / 8 KV × 128 GQA + RoPE'],
      ['Feed-forward', '4,096 → 14,336 (SwiGLU) → 4,096'],
      ['Parameters per layer', '218.11M (attention 41.94M + MLP 176.16M)'],
      ['KV per layer', '4 KiB/tok (BF16)']
    ]
  };
}
