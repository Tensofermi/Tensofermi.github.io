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
    id: 'deepseek',
    name: 'DeepSeek V4.1 Flash',
    shortName: 'DeepSeek V4.1 Flash · 稀疏与推测',
    path: '../deepseek-atlas/',
    year: 2026,
    org: 'DeepSeek',
    hfRepo: 'deepseek-ai/DeepSeek-V4.1-Flash',
    pinnedSha: '314113f8a7dadb388215396ba5fbee2c610a04d6',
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
  }
];
