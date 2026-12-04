// Single source of truth for all Architecture Atlas pages.
// Adding a new open-source model only requires appending an entry here —
// the cross-model comparison dialog and inter-model links update automatically.
window.ATLAS_REGISTRY = [
  {
    id: 'gpt3',
    name: 'GPT-3 175B',
    shortName: 'GPT-3 175B · 入门基准',
    path: '../gpt3-atlas/',
    year: 2020,
    org: 'OpenAI',
    hfRepo: null,
    sourceRepo: 'openai/gpt-2',
    pinnedSha: '9b63575ef42771a015060c964af2c3da4cf7c8ab',
    compare: {
      params: '175B 全稠密 (100%)',
      topology: '96 层解码器',
      position: '绝对可学习表 W_pos（上限 2K）',
      attentionKv: 'Dense / Banded 交替（本页假设奇偶）· 4.50 MiB/tok',
      ffn: '4× 稠密 MLP（tanh GELU）',
      residual: '单路 Pre-LayerNorm 相加'
    }
  },
  {
    id: 'llama31',
    name: 'Llama 3.1 8B',
    shortName: 'Llama 3.1 8B · 现代稠密范式',
    path: '../llama31-atlas/',
    year: 2024,
    org: 'Meta',
    hfRepo: 'meta-llama/Llama-3.1-8B',
    sourceRepo: 'huggingface/transformers',
    pinnedSha: 'c7dbc44b01662fbf53f9e39bd0ab1902f3e4a20c',
    compare: {
      params: '8.03B 全稠密 (100%)',
      topology: '32 层同构无偏置解码器',
      position: '三段平滑波长 RoPE（θ=500K，支持 128K）',
      attentionKv: '32:8 GQA (repeat_kv) · 128 KiB/tok (省 4×)',
      ffn: '3.5× 稠密 SwiGLU（14,336 维，无偏置）',
      residual: '单路 Pre-RMSNorm 残差相加（仅归一化内部 FP32）'
    }
  },
  {
    id: 'deepseek',
    name: 'DeepSeek V4.1 Flash',
    shortName: 'DeepSeek V4.1 Flash · 稀疏与推测',
    path: '../deepseek-atlas/',
    year: 2026,
    org: 'DeepSeek',
    hfRepo: 'deepseek-ai/DeepSeek-V4.1-Flash',
    pinnedSha: '314113f8a7dadb388215396ba5fbee2c610a04d6',
    extraShas: {
      deepspec: '005e03b81cec38b7da6399833d609ee89a2587f2'
    },
    compare: {
      params: '552B 主干 + 196B Engram（~16B/tok 激活）',
      topology: '20 编码层 + 20 解码层（尾窗重放）',
      position: 'RoPE（支持 1M 上下文）',
      attentionKv: 'CSA2（SWA 128 + Top-512 索引）· 890 B/tok',
      ffn: '6/384 路由 + 1 共享（SwiGLU）+ Engram',
      residual: '4 路流 Single-Pass mHC'
    }
  },
  {
    id: 'kimi',
    name: 'Kimi K3',
    shortName: 'Kimi K3 · 混合线性与深度残差',
    path: '../kimi-k3-atlas/',
    year: 2026,
    org: 'Moonshot AI',
    hfRepo: 'moonshotai/Kimi-K3',
    pinnedSha: '0352df43ab9ad7b90c37b473adbcdda2d4a7a66b',
    compare: {
      params: '2.8T 总参（~104B/tok 激活）',
      topology: '93 层 3:1 混合主干（69 KDA + 24 MLA）',
      position: 'KDA 短卷积隐式位置 + MLA 无位置 (NoPE)',
      attentionKv: 'KDA 恒定 FP32 414 MiB + MLA 27 KiB/tok',
      ffn: '16/896 潜空间 MoE + 2 共享（SiTU-GLU）',
      residual: 'Block AttnRes 深度注意力（每 12 层归档）'
    }
  },
  {
    id: 'qwen4',
    name: 'Qwen4-35B-A3B',
    shortName: 'Qwen4-35B-A3B · 稀疏索引与 N-gram PLE',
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
      params: '35B 主干 + 20B PLE + 2B MTP（~3B/tok 激活）',
      topology: '40 层 3:1 混合主干（30 DeltaNet + 10 QSA · L01 PLE）',
      position: '前 64/256 维交错 3D M-RoPE [11,11,10]（1M 原生）',
      attentionKv: 'DeltaNet 恒定 FP32 60 MiB + QSA Top-2048 稀疏 · 20.6 KiB/tok',
      ffn: '8/256 Softmax 路由 + 1 门控共享（SwiGLU 512）',
      residual: '4 路 Gated Residual（低秩 256 读出 / 2σ 写回）'
    }
  },
  {
    id: 'nemotron3',
    name: 'Nemotron 3 Super 120B',
    shortName: 'Nemotron 3 Super · Mamba-2 与潜空间 MoE',
    path: '../nemotron3-atlas/',
    year: 2026,
    org: 'NVIDIA',
    hfRepo: 'nvidia/NVIDIA-Nemotron-3-Super-120B-A12B-BF16',
    pinnedSha: '2dc98e2afe4face0e4ce40972a915c45368bd34a',
    compare: {
      params: '120.7B 总参（~12.2B/tok 激活）',
      topology: '88 层单算子混合主干（40 Mamba-2 + 8 GQA + 40 LatentMoE）',
      position: 'Mamba-2 因果卷积隐式位置 + 注意力层无 RoPE (NoPE，支持 1M)',
      attentionKv: 'Mamba-2 恒定 163.1 MiB + 8 层 16:1 GQA 仅 8.0 KiB/tok',
      ffn: '22/512 潜空间 MoE（4096→1024，ReLU²，×5.0）+ 1 全维共享',
      residual: '单路 Pre-RMSNorm 残差（每层仅单一混合器）+ 可选 *E MTP'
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
