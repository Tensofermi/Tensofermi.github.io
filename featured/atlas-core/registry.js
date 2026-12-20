// Single source of truth for all Architecture Atlas pages.
// Adding a new open-source model only requires appending an entry here —
// the cross-model comparison dialog and inter-model links update automatically.
window.ATLAS_REGISTRY = [
  {
    id: 'gpt3',
    name: 'GPT-3 175B',
    shortName: 'GPT-3 175B · the baseline',
    path: '../gpt3-atlas/',
    year: 2020,
    org: 'OpenAI',
    hfRepo: null,
    sourceRepo: 'openai/gpt-2',
    pinnedSha: '9b63575ef42771a015060c964af2c3da4cf7c8ab',
    compare: {
      params: '175B, fully dense (100%)',
      topology: '96-layer decoder',
      position: 'Learned absolute table W_pos (2K limit)',
      attentionKv: 'Dense / banded, alternating (parity assumed here) · 4.50 MiB/tok',
      ffn: '4× dense MLP (tanh GELU)',
      residual: 'Single stream, Pre-LayerNorm add'
    }
  },
  {
    id: 'llama31',
    name: 'Llama 3.1 8B',
    shortName: 'Llama 3.1 8B · the modern dense recipe',
    path: '../llama31-atlas/',
    year: 2024,
    org: 'Meta',
    hfRepo: 'meta-llama/Llama-3.1-8B',
    sourceRepo: 'huggingface/transformers',
    pinnedSha: 'c7dbc44b01662fbf53f9e39bd0ab1902f3e4a20c',
    compare: {
      params: '8.03B, fully dense (100%)',
      topology: '32 identical bias-free decoder layers',
      position: 'Three-band smoothed RoPE (θ = 500K, 128K context)',
      attentionKv: '32:8 GQA (repeat_kv) · 128 KiB/tok (4× smaller)',
      ffn: '3.5× dense SwiGLU (14,336 wide, no bias)',
      residual: 'Single stream, Pre-RMSNorm add (FP32 only inside the norm)'
    }
  },
  {
    id: 'deepseek',
    name: 'DeepSeek V4.1 Flash',
    shortName: 'DeepSeek V4.1 Flash · sparse and speculative',
    path: '../deepseek-atlas/',
    year: 2026,
    org: 'DeepSeek',
    hfRepo: 'deepseek-ai/DeepSeek-V4.1-Flash',
    pinnedSha: '314113f8a7dadb388215396ba5fbee2c610a04d6',
    extraShas: {
      deepspec: '005e03b81cec38b7da6399833d609ee89a2587f2'
    },
    compare: {
      params: '552B trunk + 196B Engram (~16B active/tok)',
      topology: '20 encoder + 20 decoder layers (tail-window replay)',
      position: 'RoPE (1M context)',
      attentionKv: 'CSA2 (SWA 128 + Top-512 indexer) · 890 B/tok',
      ffn: '6/384 routed + 1 shared (SwiGLU) + Engram',
      residual: '4-stream single-pass mHC'
    }
  },
  {
    id: 'kimi',
    name: 'Kimi K3',
    shortName: 'Kimi K3 · hybrid linear attention, depth-wise residuals',
    path: '../kimi-k3-atlas/',
    year: 2026,
    org: 'Moonshot AI',
    hfRepo: 'moonshotai/Kimi-K3',
    pinnedSha: '0352df43ab9ad7b90c37b473adbcdda2d4a7a66b',
    compare: {
      params: '2.8T total (~104B active/tok)',
      topology: '93 layers, 3:1 hybrid (69 KDA + 24 MLA)',
      position: 'KDA: implicit position from short conv; MLA: none (NoPE)',
      attentionKv: 'KDA constant FP32 414 MiB + MLA 27 KiB/tok',
      ffn: '16/896 latent MoE + 2 shared (SiTU-GLU)',
      residual: 'Block AttnRes depth attention (archived every 12 layers)'
    }
  },
  {
    id: 'qwen4',
    name: 'Qwen4-35B-A3B',
    shortName: 'Qwen4-35B-A3B · sparse indexing and n-gram PLE',
    path: '../qwen4-atlas/',
    year: 2026,
    org: 'Qwen Team',
    hfRepo: 'Qwen/Qwen4-35B-A3B',
    sourceRepo: 'huggingface/transformers',
    pinnedSha: 'c7dbc44b01662fbf53f9e39bd0ab1902f3e4a20c',
    extraShas: {
      hf: '849378c8db0d4537b7c6731738147378729d8920'
    },
    compare: {
      params: '35B trunk + 20B PLE + 2B MTP (~3B active/tok)',
      topology: '40 layers, 3:1 hybrid (30 DeltaNet + 10 QSA · PLE at L01)',
      position: 'Interleaved 3D M-RoPE on the first 64/256 dims [11,11,10] (1M native)',
      attentionKv: 'DeltaNet constant FP32 60 MiB + QSA Top-2048 sparse · 20.6 KiB/tok',
      ffn: '8/256 softmax routing + 1 gated shared expert (SwiGLU 512)',
      residual: '4-stream gated residual (rank-256 read / 2σ write)'
    }
  },
  {
    id: 'nemotron3',
    name: 'Nemotron 3 Super 120B',
    shortName: 'Nemotron 3 Super · Mamba-2 and latent MoE',
    path: '../nemotron3-atlas/',
    year: 2026,
    org: 'NVIDIA',
    hfRepo: 'nvidia/NVIDIA-Nemotron-3-Super-120B-A12B-BF16',
    pinnedSha: '2dc98e2afe4face0e4ce40972a915c45368bd34a',
    compare: {
      params: '120.7B total (~12.2B active/tok)',
      topology: '88 single-mixer layers (40 Mamba-2 + 8 GQA + 40 LatentMoE)',
      position: 'Implicit position from the Mamba-2 causal conv; attention without RoPE (NoPE, 1M)',
      attentionKv: 'Mamba-2 constant 163.1 MiB + 8 GQA layers at 16:1, only 8.0 KiB/tok',
      ffn: '22/512 latent MoE (4096→1024, ReLU², ×5.0) + 1 full-width shared',
      residual: 'Single stream, Pre-RMSNorm (one mixer per layer) + optional *E MTP'
    }
  }
];

// Single source of truth for pinned commit SHAs across all model pages and atlas-cli.
window.atlasPinnedSha = function (modelId, key) {
  const entry = (window.ATLAS_REGISTRY || []).find(m => m.id === modelId);
  if (!entry) throw new Error('Unknown model in ATLAS_REGISTRY: ' + modelId);
  const sha = key ? entry.extraShas && entry.extraShas[key] : entry.pinnedSha;
  if (!sha) throw new Error('Missing pinned SHA for ' + modelId + (key ? '.' + key : ''));
  return sha;
};
