// Single source of truth for all Architecture Atlas pages.
// Adding a new open-source model only requires appending an entry here —
// every page's source links read their pinned SHA from here. Each atlas stands on its own.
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
