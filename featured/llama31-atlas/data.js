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
    tag: 'INPUT / TIKTOKEN BPE EMBEDDING', name: '词表嵌入',
    desc: '采用 128,256 大小的 Tiktoken BPE 词表（比 Llama 2 的 32K 扩大 4 倍，显著降低中英文与代码切分长度）。按整数编号查表取出 4,096 维词向量；与 GPT-3 不同，词表不加绝对位置向量，也不与输出头绑定。',
    rows: [['词表大小', '128,256'], ['隐藏维度 d_model', '4,096'], ['嵌入参数量', '525.34M（非绑定）']]
  },
  rope: {
    tag: 'POSITION / 128K SMOOTH ROPE', name: 'Llama 3.1 RoPE 频表',
    desc: '在 LlamaModel.forward 入口一次性计算全序列 (cos, sin) 旋转表并广播到全部 32 层注意力。以 θ = 500,000 为底，按波长将 64 对频率分成三段：29 对高频不变、6 对中频平滑插值、29 对低频除以 8，实现 8K → 128K 平滑外推。',
    rows: [['底数 θ', '500,000'], ['频率三段', '29 高频 / 6 过渡 / 29 低频(÷8)'], ['支持上下文', '131,072 (128K)']]
  },
  backbone: {
    tag: 'DECODER-ONLY / 32 LAYERS', name: '32 层现代稠密主干',
    desc: '32 层结构完全一致的无偏置 Pre-RMSNorm 解码器（每层 218.11M 参数，主干共 6.98B，全模型精确 8.03B 全稠密激活）。每层依次执行 Pre-RMSNorm → 32:8 GQA + RoPE → 残差相加 → Pre-RMSNorm → SwiGLU → 残差相加。',
    rows: [['总层数', 'L00–L31 (32 层同构)'], ['每层参数', '218.11M (Attn 41.94M + FFN 176.16M)'], ['总参数量', '8,030,261,248 (8.03B)']]
  },
  rms: {
    tag: 'PRE-RMSNORM (NO BIAS)', name: '前置 RMSNorm',
    desc: 'LlamaRMSNorm 先在归一化内部转为 FP32 计算各通道均方根分母 √(mean(h²) + 10⁻⁵) 并缩放，随后先转回输入精度（BF16）再乘通道可学习增益 γ（self.weight * hidden_states.to(input_dtype)）。相比 GPT-3 的 LayerNorm，去掉了减均值 μ 与偏置 β。',
    rows: [['归一化维度', '4,096'], ['稳定项 ε', '10⁻⁵ (仅归一化内部 FP32)'], ['参数量', '仅 γ (4,096 · BF16 乘)']]
  },
  gqa: {
    tag: 'GROUPED-QUERY ATTENTION (32:8)', name: '分组查询注意力 (GQA)',
    desc: '全模型 32 层均采用 32 个 Query 头与 8 个 KV 头（4:1 分组共享），无任何线性偏置。Q/K 经成对平面 RoPE 旋转后，eager 参考实现通过 repeat_kv（expand + reshape，会实际拷贝一份张量）扩展至 32 头；KV 缓存仍只存 8 头（较 MHA 省 4 倍），融合注意力内核（如 FlashAttention / vLLM）可直接按组索引免复制。',
    rows: [['头数配置', '32 Q 头 / 8 KV 头 × 128 维'], ['单层 BF16 KV', '4 KiB/tok（32 层 128 KiB/tok）'], ['线性偏置', '全无（attention_bias = false）']]
  },
  ffn: {
    tag: 'SWIGLU FEED-FORWARD (3.5×)', name: 'SwiGLU 门控前馈网络',
    desc: '现代大模型标准三矩阵门控前馈：用无偏置 gate_proj 与 up_proj 并行将 4,096 维升至 14,336 维（3.5×），经 SiLU(G) ⊙ U 动态门控后由 down_proj 映回 4,096 维。单层占 176.16M 参数（占全层约 80.8%）。',
    rows: [['中间维度 d_ff', '14,336 (3.5 × d_model)'], ['激活门控', 'SiLU(G) ⊙ U（三矩阵无偏置）'], ['单层参数量', '176.16M / 层']]
  },
  output: {
    tag: 'FINAL RMSNORM & UNTIED LM HEAD', name: '最终 RMSNorm 与非绑定输出头',
    desc: '32 层残差流结束后执行最终 RMSNorm，提取序列末位置 4,096 维向量，经独立学习的无偏置 lm_head 投影至 128,256 维词表 logit（tie_word_embeddings = false，额外贡献 525.34M 参数）。',
    rows: [['输出词表', '128,256'], ['权重绑定', '否（独立 W_lm，525.34M）'], ['计算精度', 'BF16（权重总计 ~14.96 GiB）']]
  }
};

function layerInfo(i) {
  const label = 'L' + String(i).padStart(2, '0');
  return {
    tag: 'DECODER / LAYER ' + String(i).padStart(2, '0'),
    name: label + ' · GQA 32:8 + SwiGLU',
    desc: 'Llama 3.1-8B 全部 32 层完全同构：每层包含 2 次 FP32 Pre-RMSNorm、1 个 32:8 分组查询因果注意力（带 128K 平滑 RoPE，单层仅需 4 KiB/tok KV 缓存）以及 1 个 14,336 维无偏置 SwiGLU 前馈块。',
    rows: [
      ['注意力机制', '32 Q / 8 KV × 128 维 GQA + RoPE'],
      ['前馈网络', '4,096 → 14,336 (SwiGLU) → 4,096'],
      ['单层参数量', '218.11M（Attn 41.94M + MLP 176.16M）'],
      ['单层 KV', '4 KiB/tok (BF16)']
    ]
  };
}
