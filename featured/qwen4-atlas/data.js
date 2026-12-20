// Qwen4-35B-A3B (Qwen/Qwen4-35B-A3B @ 849378c8) official config dimensions & 0-based layer topology (L00–L39).
const config = {
  layers: 40,
  hiddenSize: 2048,
  vocabSize: 248320,
  contextLength: 1048576,
  // 4-stream Gated Residual (Hyper-Connections)
  hcCount: 4,
  hcLowrank: 256,
  hcHiddenSize: 8192,
  // 3:1 Hybrid Attention: 10 full_attention (QSA) layers at 0-based [3, 7, 11, ..., 39]
  fullAttentionInterval: 4,
  fullLayers: [3, 7, 11, 15, 19, 23, 27, 31, 35, 39],
  // Gated DeltaNet (30 linear_attention layers)
  linearKeyHeads: 16,
  linearValueHeads: 32,
  linearKeyHeadDim: 128,
  linearValueHeadDim: 128,
  linearConvKernel: 4,
  // Qwen Sparse Attention (10 full_attention layers)
  numAttentionHeads: 16,
  numKvHeads: 2,
  headDim: 256,
  partialRotaryFactor: 0.25,
  rotaryDim: 64,
  mropeSection: [11, 11, 10],
  ropeTheta: 10000000,
  // Sparse Indexer (MQA 4:1 over 4-token compressed blocks)
  indexerHeads: 4,
  indexerKvHeads: 1,
  indexerHeadDim: 128,
  indexerCompressRatio: 4,
  indexerBudget: 2048,
  indexerBlocks: 512,
  // Per-Layer N-gram Embedding (PLE): 1-based ple_layer_ids=[2] -> 0-based layer_idx = 1 (L01)
  pleLayerIdsOneBased: [2],
  pleLayersZeroBased: [1],
  ngramSize: 3,
  headsPerNgram: 8,
  ngramHeads: 16,
  pleEmbedDim: 2048,
  pleHeadDim: 128,
  pleConvKernel: 4,
  pleConvDilation: 3,
  plePaddedVocab: 160003584,
  // Sparse MoE (all 40 layers)
  routedExperts: 256,
  activeExperts: 8,
  moeInterDim: 512,
  sharedInterDim: 512,
  // Native 27-layer Vision Encoder
  visionDepth: 27,
  visionHiddenSize: 1152,
  visionHeads: 16,
  visionHeadDim: 72,
  visionInterDim: 4304,
  visionPatchSize: 16,
  visionTemporalPatch: 2,
  visionSpatialMerge: 2,
  visionPosEmbeds: 2304,
  // Hybrid MTP
  mtpLayers: 1
};

const info = {
  text: {
    tag: 'INPUT / TEXT', name: 'Text embedding',
    desc: 'The tokenizer splits the input text into integer ids in a 248,320-entry vocabulary, then looks up 2,048-dim token vectors by row (not tied to the LM head). The raw ids are also kept for the N-gram PLE hash lookup at layer 2 (L01).',
    rows: [['Vocabulary', '248,320 (Padded)'], ['Hidden size', '2,048'], ['Tied weights', 'No']]
  },
  vision: {
    tag: 'INPUT / VISION', name: '27-layer native vision encoder',
    desc: 'Images and video are cut into 2×16×16 patches by a 3D convolution (1,536 → 1,152 dims), get a bilinearly interpolated 2D position embedding and axial 2D RoPE, go through a 27-layer 16-head ViT, and are then merged 2×2 by the PatchMerger and projected to 2,048 dims.',
    rows: [['Vision depth', '27 layers · 16 heads (d = 72)'], ['Spatio-temporal patch', '2 × 16 × 16 → 1,152'], ['Spatial merge', '2 × 2 → 4,608 → 2,048']]
  },
  embed: {
    tag: 'INPUT / 4-STREAM & M-ROPE', name: 'Multimodal fusion, 3D M-RoPE and 4-stream expansion',
    desc: 'Writes the 2,048-dim vision features into the media placeholder positions, builds the partial 3D M-RoPE frequencies for the first 64 dims interleaved as [11, 11, 10], and copies the single hidden state into 4 parallel residual streams (8,192 dims) for the 40-layer trunk.',
    rows: [['Partial M-RoPE', 'First 64 / 256 dims [11,11,10]'], ['Residual streams', '4 × 2,048 = 8,192'], ['Native context', '1,048,576']]
  },
  backbone: {
    tag: 'HYBRID BACKBONE', name: '40-layer 3:1 hybrid trunk',
    desc: 'A rhythm of 10 groups × (3 Gated DeltaNet layers + 1 Qwen Sparse Attention layer). All 40 layers run on a 4-stream gated residual bus, and a 20.48B N-gram PLE is injected at the entry of layer 2 (0-based L01, ple_layer_ids = [2]).',
    rows: [['Layers', 'L00–L39 (40 layers)'], ['Attention mix', '30 DeltaNet + 10 QSA'], ['PLE injected at', 'L01 (1-based layer 2)']]
  },
  hc: {
    tag: 'RESIDUAL / 4-STREAM HC', name: '4-stream gated residual bus',
    desc: 'At the entry of every attention and MoE sub-layer, the 4 streams get a grouped RMSNorm (2,048 dims per group); a 256-dim low-rank bottleneck produces per-channel mixing weights, and the 4-stream mean goes into the sub-layer. At the exit, 2σ scalar weights write the sub-layer output back into the 4 streams.',
    rows: [['Parallel streams', '4 (8,192 dims)'], ['Mixing rank', '256 (SiLU → Sigmoid)'], ['Write gate', '2σ ∈ (0, 2) per stream']]
  },
  ple: {
    tag: 'LAYER 2 / 20.48B PLE', name: 'N-gram PLE injected at layer 2',
    desc: 'Triggered at the entry of 0-based L01 (1-based ple_layer_ids = [2] in the config): 16 prime-modulus hash heads look up 2-grams and 3-grams in parallel (about 160M rows × 128 dims = 20.48B parameters, which can live in host memory), injected into the 4 streams through a signed-sqrt gate and a dilated conv (k = 4, d = 3).',
    rows: [['N-gram / heads', '2/3-gram · 16 hash heads'], ['Table parameters', '160,003,584 × 128 (20.48B)'], ['Dilated short conv', 'k = 4, dilation = 3']]
  },
  deltanet: {
    tag: 'LINEAR ATTENTION (30/40)', name: 'Gated DeltaNet linear attention',
    desc: 'Linear recurrent attention in 30 layers: 16 Q/K heads each pair with 32 V heads by grouped value reuse (head width 128), go through a length-4 causal short conv and L2 normalisation, and update a constant FP32 state matrix with a per-head scalar forget gate α = exp(g) and step β; the output passes a sigmoid-gated RMSNorm and is projected back.',
    rows: [['Head layout', '16 QK : 32 V × 128'], ['Constant state per layer', '32 × 128 × 128 (FP32 2 MiB)'], ['Output gate', 'RMSNormGated (Sigmoid)']]
  },
  qsa: {
    tag: 'SPARSE FULL ATTENTION (10/40)', name: 'Qwen Sparse Attention (QSA)',
    desc: 'Sparse global attention every 4th layer (L03/07/…/39): 16 Q heads with 2 KV heads (head width 256, QK-norm, 3D M-RoPE on the first 64 dims). A 4:1 MQA compressed indexer picks the Top-512 blocks (2,048 tokens + the tail block) for sparse attention, and a sigmoid gate is applied before the output projection.',
    rows: [['GQA layout', '16 Q : 2 KV × 256'], ['Sparse budget', 'Top-512 blocks (2,048 tok + tail block)'], ['KV cache per layer', '2.0 KiB/tok (+64 B of index keys)']]
  },
  moe: {
    tag: 'WIDTH / SPARSE MOE', name: 'Sparse MoE, 8 of 256 + gated shared expert',
    desc: 'All 40 layers use a sparse MoE: an FP32 softmax router picks the Top-8 of 256 SwiGLU experts and renormalises their weights (intermediate 512), while 1 shared expert (intermediate 512), modulated by a scalar sigmoid gate, runs in parallel.',
    rows: [['Routed experts', '8 / 256 (softmax, renormalised)'], ['Shared expert', '1 × sigmoid scalar gate'], ['Expert intermediate size', '512 (SwiGLU)']]
  },
  output: {
    tag: 'OUTPUT / LM HEAD & MTP', name: '4-stream merge, vocabulary head and hybrid MTP',
    desc: 'After 40 layers, the final gated residual normalises the 4 streams (8,192 dims) per group and collapses them by weighted mean into one 2,048-dim stream, which the untied LM head turns into 248,320 vocabulary scores. A 1-layer full-attention hybrid MTP head can be attached at deployment for multi-step speculative decoding.',
    rows: [['Stream collapse', '4 × 2,048 → 2,048'], ['Output vocabulary', '248,320 (untied)'], ['Speculative decoding', '1 full-attention MTP layer (~2B)']]
  },
  mtp: {
    tag: 'SPECULATIVE / HYBRID MTP', name: '1-layer full-attention hybrid MTP head',
    desc: 'The 1-layer multi-token prediction head in config.json (about 2B parameters, reusing the trunk embeddings, with full_attention and a 10⁷ RoPE base) is trained on multiple steps and used at inference to draft the following tokens.',
    rows: [['MTP layers', '1 (full_attention)'], ['Shared embeddings', 'Yes (reuses the trunk embeddings)'], ['Size', '~2B (optional at inference)']]
  }
};

function isFullLayer(i) {
  return config.fullLayers.includes(i);
}

function isPleLayer(i) {
  return config.pleLayersZeroBased.includes(i);
}

function layerInfo(i) {
  const label = n => 'L' + String(n).padStart(2, '0');
  const attnKind = isFullLayer(i) ? 'QSA sparse full attention' : 'Gated DeltaNet';
  const hasPle = isPleLayer(i);
  const groupIdx = Math.floor(i / 4) + 1;
  const posInGroup = (i % 4) + 1;
  const desc =
    (hasPle
      ? 'This is the 1-based layer 2 (config ple_layer_ids = [2]; the code checks layer_idx + 1 == 2): at its entry it looks up the 20.48B N-gram PLE table and injects the result into the 4 residual streams through a gated dilated conv.'
      : '') +
    (isFullLayer(i)
      ? 'This layer runs Qwen Sparse Attention (16:2 GQA, head width 256, M-RoPE on the first 64 dims): a 4:1 MQA indexer picks the Top-512 of the 4-token compressed blocks (2,048 tokens + the tail block) for sparse global retrieval.'
      : 'This layer runs Gated DeltaNet linear delta attention (16 QK : 32 V × 128), updating a constant 2.0 MiB FP32 state through a length-4 causal conv and a per-head scalar forget gate. O(1) decode.') +
    ' The feed-forward is 8-of-256 routing + 1 sigmoid-gated shared SwiGLU expert; both sub-layers read and write through the 4-stream gated residual bus.';
  return {
    tag: 'BACKBONE / BLOCK ' + groupIdx + ' (' + posInGroup + '/4)',
    name: label(i) + ' · ' + (isFullLayer(i) ? 'QSA' : 'DeltaNet') + (hasPle ? ' + PLE (layer 2)' : ''),
    attnKind,
    hasPle,
    groupIdx,
    posInGroup,
    desc,
    rows: [
      ['Attention type', attnKind],
      ['N-gram PLE', hasPle ? 'Yes (ple_layer_ids = [2])' : 'No'],
      ['3:1 rhythm group', '' + groupIdx + ' / 10 · position ' + posInGroup + ''],
      ['Residual and FFN', '4-stream gated residual · 8/256 MoE']
    ]
  };
}
