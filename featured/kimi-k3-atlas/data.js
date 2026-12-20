// Kimi K3 (moonshotai/Kimi-K3) official config dimensions & 0-based layer topology (L00–L92).
const config = {
  layers: 93,
  hiddenSize: 7168,
  vocabSize: 163840,
  numHeads: 96,
  headDim: 128,
  // 1-based full_attn_layers in config.json are [4,8,12,...,92,93] -> 0-based [3,7,11,...,91,92]
  mlaLayers: [3, 7, 11, 15, 19, 23, 27, 31, 35, 39, 43, 47, 51, 55, 59, 63, 67, 71, 75, 79, 83, 87, 91, 92],
  attnResBlockSize: 12,
  denseLayers: [0],
  kvLoraRank: 512,
  qLoraRank: 1536,
  qkNopeDim: 128,
  qkRopeDim: 64,
  vHeadDim: 128,
  convKernel: 4,
  routedExperts: 896,
  activeExperts: 16,
  sharedExperts: 2,
  latentMoeDim: 3584,
  moeInterDim: 3072,
  denseInterDim: 33792,
  situBeta: 4.0,
  situLinearBeta: 25.0
};

const info = {
  text: {
    tag: 'INPUT / TEXT', name: 'Text embedding',
    desc: 'The tokenizer maps the input text to integer ids in a 163,840-entry vocabulary, then looks up 7,168-dim token vectors (not tied to the LM head).',
    rows: [['Vocabulary', '163,840'], ['Hidden size', '7,168'], ['Tied weights', 'No']]
  },
  vision: {
    tag: 'INPUT / VISION', name: 'MoonViT-V2 vision encoder',
    desc: 'Images are cut into 14 × 14 patches with 2D RoPE and processed by a 27-layer, 1,024-wide (12-head) vision encoder; PatchMergerMLPV2 then merges 2 × 2 neighbours and projects to 7,168 dims.',
    rows: [['Vision layers', '27 layers'], ['Hidden size / heads', '1,024 / 12'], ['Spatial merge', '2 × 2 → 7,168']]
  },
  embed: {
    tag: 'INPUT / ATTNRES INIT', name: 'Multimodal embedding and block-residual initialisation',
    desc: 'Writes the vision vectors into the media placeholder positions, and stores the initial representation as archive anchor 0, the start of the depth-attention memory pool used by Block AttnRes over the next 93 layers.',
    rows: [['Hidden width', '7,168'], ['AttnRes block length', 'Archived every 12 layers']]
  },
  backbone: {
    tag: 'HYBRID BACKBONE', name: '93-layer hybrid trunk',
    desc: 'A 3 : 1 hybrid attention rhythm (69 KDA linear delta-attention layers + 24 Gated NoPE MLA global-attention layers; the last layer L92 adds one more MLA). Along depth, AttnRes replaces the usual fixed residual addition.',
    rows: [['Layers', 'L00–L92 (93 layers)'], ['Attention mix', '69 KDA + 24 MLA'], ['Total / active parameters', '2.8T / ~104B']]
  },
  attnres: {
    tag: 'DEPTH / ATTNRES', name: 'Block AttnRes depth-attention residual',
    desc: 'Instead of blindly adding up every earlier layer, the running sum of the current block is archived as a past-block snapshot every 12 layers; at each sub-layer entry a learned pseudo-query reads the past blocks and the current block with softmax depth weights.',
    rows: [['Block size', '12 layers'], ['Archive layers', 'L00 / 12 / 24 / 36 / 48 / 60 / 72 / 84'], ['Normalisation', 'RMSNorm']]
  },
  kda: {
    tag: 'LINEAR ATTENTION', name: 'Kimi Delta Attention (KDA)',
    desc: 'Linear-complexity delta attention: q/k/v go through a causal short conv (k = 4) and L2 normalisation, and a per-channel forget gate α and a generalised Householder step β update a fixed-size state matrix S_t (96 × 128 × 128). Memory does not grow with the context.',
    rows: [['Heads × head width', '96 × 128'], ['Short-conv kernel', 'kernel = 4'], ['Constant state per layer', '96 × 128 × 128']]
  },
  mla: {
    tag: 'GLOBAL ATTENTION', name: 'Gated NoPE MLA',
    desc: 'Global multi-head latent attention inserted every 4th layer (and at the last layer L92): q_lora = 1536 and kv_lora = 512 low-rank compression, no position encoding (NoPE; KDA carries position implicitly), and a sigmoid gate before the output projection.',
    rows: [['KV latent / extra dims', '512 + 64 (NoPE)'], ['Q latent', '1,536'], ['Output gate', 'Full-rank sigmoid gate']]
  },
  dense: {
    tag: 'FEED-FORWARD / DENSE', name: 'L00 dense SiTU-GLU MLP',
    desc: 'Only the first layer L00 uses a fully dense feed-forward (intermediate 33,792, first_k_dense_replace = 1) with the SiTU-GLU gated activation (β = 4.0, β_lin = 25.0); L01–L92 switch to sparse LatentMoE.',
    rows: [['Used in', 'L00 only'], ['Intermediate size', '33,792'], ['Activation', 'SiTU-GLU (β=4, 25)']]
  },
  moe: {
    tag: 'WIDTH / LATENT MOE', name: 'Stable LatentMoE',
    desc: 'Sparse feed-forward of L01–L92: the routed branch first projects 7,168 dims down to a 3,584-dim latent space, activates 16 / 896 routed experts there in parallel (intermediate 3,072, SiTU-GLU), then after RMSNorm projects back to 7,168 and adds 2 shared experts.',
    rows: [['Routed experts', '16 / 896 (latent 3,584)'], ['Shared expert', '2 (fused width 6,144)'], ['Router', 'Sigmoid + bias correction']]
  },
  output: {
    tag: 'OUTPUT / LM HEAD', name: 'Final AttnRes and vocabulary head',
    desc: 'After the trunk, a final depth AttnRes aggregation and RMSNorm are applied, then the untied vocabulary matrix gives 163,840 candidate logits from which the next token is sampled.',
    rows: [['Input size', '7,168'], ['Output vocabulary', '163,840'], ['Context limit', '1,048,576']]
  }
};

function isMlaLayer(i) {
  return config.mlaLayers.includes(i);
}

function isArchiveLayer(i) {
  return i % config.attnResBlockSize === 0;
}

function layerInfo(i) {
  const label = n => 'L' + String(n).padStart(2, '0');
  const attnKind = isMlaLayer(i) ? 'Gated MLA' : 'KDA';
  const ffnKind = i === 0 ? 'Dense MLP' : 'LatentMoE';
  const archived = isArchiveLayer(i);
  const blockIdx = Math.floor(i / config.attnResBlockSize);
  const numArchivedBlocks = blockIdx + 1; // archived at L00, L12, ...
  const desc = (attnKind === 'KDA'
    ? 'This layer runs the linear-complexity KDA delta state update (constant state 96 × 128 × 128), with no growing KV cache.'
    : 'This layer runs global Gated NoPE MLA retrieval (low-rank KV latent 512 + 64) over the whole context history.') +
    (i === 0 ? ' The first layer’s feed-forward is a 33,792-wide dense SiTU-GLU MLP.' : ' The feed-forward is a 3,584-dim latent 16-of-896 LatentMoE + 2 shared experts.') +
    (archived ? ' This layer is also a Block AttnRes archive point: at its entry the previous block’s running sum is written to the past-block pool.' : '');
  return {
    tag: 'BACKBONE / BLOCK ' + blockIdx,
    name: label(i) + ' · ' + attnKind + (i === 0 ? ' · Dense' : ''),
    attnKind,
    ffnKind,
    archived,
    blockIdx,
    numArchivedBlocks,
    desc,
    rows: [
      ['Attention type', attnKind],
      ['Feed-forward type', ffnKind],
      ['AttnRes past blocks', String(numArchivedBlocks) + ' blocks + current block'],
      ['Archives here', archived ? 'Yes (12-layer boundary)' : 'No (accumulates within the block)']
    ]
  };
}
