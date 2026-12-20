// NVIDIA Nemotron 3 Super 120B-A12B (nvidia/NVIDIA-Nemotron-3-Super-120B-A12B-BF16)
// Official config dimensions & 0-based 88-layer single-operator hybrid topology (L00–L87).
const config = {
  layers: 88,
  pattern: 'MEMEMEM*EMEMEMEM*EMEMEMEM*EMEMEMEMEM*EMEMEMEMEM*EMEMEMEMEM*EMEMEMEMEM*EMEMEMEM*EMEMEMEME',
  hiddenSize: 4096,
  vocabSize: 131072,
  maxContextConfig: 262144,
  maxContextExtended: 1048576,
  normEps: 1e-5,
  // Mamba-2 SSM ('M', 40 layers)
  mambaExpand: 2,
  mambaNumHeads: 128,
  mambaHeadDim: 64,
  mambaInterDim: 8192,
  ssmStateSize: 128,
  mambaNGroups: 8,
  convKernel: 4,
  convDim: 10240,       // 8192 + 2 * 8 * 128
  inProjDim: 18560,     // 8192 (z) + 10240 (xBC) + 128 (dt)
  chunkSize: 128,
  timeStepMin: 0.001,
  timeStepMax: 0.1,
  timeStepFloor: 0.0001,
  // Sparse NoPE 16:1 GQA Attention ('*', 8 layers)
  numAttnHeads: 32,
  numKvHeads: 2,
  headDim: 128,
  gqaGroups: 16,
  // LatentMoE ('E', 40 layers)
  moeLatentSize: 1024,
  routedExperts: 512,
  activeExperts: 22,
  moeInterDim: 2688,
  sharedExperts: 1,
  sharedInterDim: 5376,
  routedScalingFactor: 5.0,
  nGroup: 1,
  topkGroup: 1,
  // MTP auxiliary head
  mtpLayers: 1,
  mtpPattern: '*E'
};

const LAYER_TYPES = [...config.pattern].map(ch => (ch === 'M' ? 'mamba' : ch === '*' ? 'attn' : 'moe'));
const MAMBA_LAYERS = LAYER_TYPES.map((t, i) => (t === 'mamba' ? i : -1)).filter(i => i >= 0);
const ATTN_LAYERS = LAYER_TYPES.map((t, i) => (t === 'attn' ? i : -1)).filter(i => i >= 0);
const MOE_LAYERS = LAYER_TYPES.map((t, i) => (t === 'moe' ? i : -1)).filter(i => i >= 0);

const info = {
  text: {
    tag: 'INPUT / TEXT', name: 'Text input and token embedding',
    desc: 'The tokenizer maps the input text to integer ids in a 131,072-entry vocabulary, then reads 4,096-dim token vectors from a separate embedding table (not tied to the LM head).',
    rows: [['Vocabulary', '131,072'], ['Hidden size', '4,096'], ['Tied weights', 'No (separate embeddings)']]
  },
  backbone: {
    tag: 'HYBRID BACKBONE', name: '88-layer heterogeneous single-operator trunk',
    desc: 'Unlike the usual paired “attention + FFN” stack, every Nemotron-H layer holds just one operator (Pre-RMSNorm → a single mixer → residual add): 40 Mamba-2 SSM layers (M), 8 position-free 16:1 GQA attention layers (*) and 40 latent MoE layers (E), interleaved in a fixed rhythm.',
    rows: [['Layers', 'L00–L87 (88 layers)'], ['Operator mix', '40 M + 8 * + 40 E'], ['Total / active parameters', '120.7B / ~12B']]
  },
  mamba: {
    tag: 'MAMBA-2 SSM (M)', name: 'Mamba-2 selective state space',
    desc: '40 of the 88 layers: in_proj produces the gate z (8,192), the conv channels xBC (10,240) and the step dt (128) in one go; after a length-4 causal conv and SiLU, each layer’s constant FP32 state S_t (128×64×128 = 4.00 MiB) is updated recurrently with dA = exp(dt·A), then a grouped gated RMSNorm maps back to 4,096 dims.',
    rows: [['Heads × head width', '128 × 64 (d_inner=8,192)'], ['State / groups', 'N = 128 · G = 8 (16 heads per group)'], ['Constant cache per layer', '4.00 MiB SSM (FP32) + 80 KiB Conv']]
  },
  attn: {
    tag: 'SPARSE NOPE GQA (*)', name: 'Sparse position-free 16:1 GQA attention',
    desc: 'The whole model has only 8 layers of global causal attention, at L07/16/25/36/47/58/69/78. modeling_nemotron_h.py applies no RoPE at all (NoPE); position comes from the interleaved Mamba-2 layers. 32 query heads share 2 KV heads (16:1 GQA), so the 8 layers together need only 8.0 KiB/token of BF16 KV.',
    rows: [['Where', 'Only 8 layers (L07/16/25/36/47/58/69/78)'], ['Head layout', '32 Q / 2 KV × 128 (16:1 GQA)'], ['Position and KV', 'NoPE · 8.0 KiB/tok (BF16)']]
  },
  moe: {
    tag: 'LATENT MOE (E)', name: 'Latent-space routed MoE (ReLU²)',
    desc: '40 of the 88 layers: an FP32 sigmoid with a balancing bias first picks the Top-22 of 512 experts on the full 4,096 dims (normalised and ×5.0); the input is then squeezed by fc1_latent_proj into a 1,024-dim latent space where 2-matrix ReLU² experts run (4× less weight and memory bandwidth), and after projecting back to 4,096 dims the full-width shared expert’s output is added.',
    rows: [['Latent compression', '4,096 → 1,024 → 4,096 (4×)'], ['Routed / shared', '22 / 512 (2,688) + 1 shared (5,376)'], ['Activation / scale', 'ReLU² · routing weights × 5.0']]
  },
  output: {
    tag: 'OUTPUT / LM HEAD', name: 'Final norm and vocabulary head',
    desc: 'After the 88-layer trunk, a final RMSNorm (norm_f) is applied, the 4,096-dim vector at the last position is taken and multiplied by the untied output matrix, giving 131,072 vocabulary logits from which the next token is sampled.',
    rows: [['Input size', '4,096'], ['Output vocabulary', '131,072 (untied)'], ['Context', '256K native / 1M extended']]
  },
  mtp: {
    tag: 'SPECULATIVE / MTP', name: 'MTP multi-token speculative head (*E)',
    desc: 'The checkpoint ships one shared-weight multi-token prediction module (num_nextn_predict_layers = 1, topology *E = 1 GQA layer + 1 LatentMoE layer, about +2.91B parameters) for native speculative-decoding speed-ups in vLLM / SGLang / TRT-LLM; standard HF NemotronHForCausalLM inference ignores the mtp.* keys by default.',
    rows: [['MTP topology', '1 layer × (*E) = attn + LatentMoE'], ['Weight reuse', 'One speculative head’s weights shared across steps'], ['Used for', 'Native speculative decoding (ignored by the HF trunk)']]
  }
};

function layerType(i) {
  return LAYER_TYPES[i];
}

function layerChar(i) {
  return config.pattern[i];
}

function layerOrdinal(i) {
  const t = layerType(i);
  const list = t === 'mamba' ? MAMBA_LAYERS : t === 'attn' ? ATTN_LAYERS : MOE_LAYERS;
  return list.indexOf(i) + 1;
}

function layerInfo(i) {
  const label = n => 'L' + String(n).padStart(2, '0');
  const type = layerType(i);
  const ch = layerChar(i);
  const ord = layerOrdinal(i);
  const totalOfType = type === 'mamba' ? MAMBA_LAYERS.length : type === 'attn' ? ATTN_LAYERS.length : MOE_LAYERS.length;
  const kindLabel = type === 'mamba' ? 'Mamba-2 SSM (M)' : type === 'attn' ? 'NoPE 16:1 GQA (*)' : 'LatentMoE (E)';
  const shortKind = type === 'mamba' ? 'Mamba-2' : type === 'attn' ? 'GQA Attn' : 'LatentMoE';
  const desc = type === 'mamba'
    ? 'Single-operator Mamba-2 layer (' + ord + '/40 M layers): Pre-RMSNorm → in_proj (18,560) → Conv1d (k = 4) + SiLU → FP32 selective state recurrence [128, 64, 128] → grouped gated RMSNorm → out_proj → residual add.'
    : type === 'attn'
    ? 'Single-operator sparse global attention layer (' + ord + '/8 * layers): Pre-RMSNorm → 32 Q / 2 KV causal attention without position encoding (NoPE) → o_proj → residual add; this layer’s BF16 KV is only 1.0 KiB/token.'
    : 'Single-operator latent MoE layer (' + ord + '/40 E layers): Pre-RMSNorm → 4,096→1,024 down-projection + 22-of-512 ReLU² latent experts (×5.0) + full-width shared expert (5,376) → residual add.';
  return {
    tag: 'BACKBONE / ' + label(i),
    name: label(i) + ' · [' + ch + '] ' + shortKind + ' (' + ord + '/' + totalOfType + ')',
    type,
    ch,
    ord,
    totalOfType,
    kindLabel,
    shortKind,
    desc,
    rows: [
      ['Layer and operator', label(i) + ' · ' + kindLabel],
      ['Index within type', '' + ord + ' / ' + totalOfType + ''],
      ['Layer structure', 'Pre-RMSNorm → single mixer → residual add']
    ]
  };
}
