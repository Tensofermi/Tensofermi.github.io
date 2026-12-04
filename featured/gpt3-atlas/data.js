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
    tag: 'INPUT / BPE EMBEDDING', name: '词表嵌入',
    desc: '沿用 GPT-2 的 Byte-level BPE 分词器（50,257 词表），按整数编号查表取出 12,288 维词向量；该词表矩阵与最终 LM Head 权重共享（Weight Tying）。',
    rows: [['词表大小', '50,257'], ['隐藏维度 d_model', '12,288'], ['权重绑定', '是（与 LM Head 共享）']]
  },
  pos: {
    tag: 'INPUT / ABSOLUTE POSITION', name: '绝对位置嵌入',
    desc: 'GPT-3 尚未使用 RoPE，而是维护一张可学习的绝对位置表 W_pos（2,048 × 12,288），按位置索引 t 直接查表并与词嵌入逐元素相加，这也硬性限定了 2,048 上下文上限。',
    rows: [['最大位置数', '2,048'], ['位置表形状', '2,048 × 12,288'], ['编码方式', '可学习绝对位置']]
  },
  embed: {
    tag: 'INPUT / RESIDUAL STREAM', name: '嵌入相加',
    desc: '将词嵌入与绝对位置嵌入逐元素相加，形成单路 12,288 维初始残差流 H^(0)。此后 96 层全部在一条标准残差流上逐层累加。',
    rows: [['残差流数', '单路（1 × 12,288）'], ['后续深度', '96 层 Pre-LN 解码器']]
  },
  backbone: {
    tag: 'DECODER-ONLY / 96 LAYERS', name: '96 层解码器主干',
    desc: '全稠密 175B 参数（每 token 100% 激活）。遵循 GPT-2 的 Pre-LayerNorm 布局，原论文 §2.1 写明在 96 层间交替使用全因果与局部带状稀疏注意力（未明示先后顺序，本页按偶数 Dense / 奇数 Banded 假设排布）。',
    rows: [['总层数', 'L00–L95 (96 层)'], ['交替假设', '48 Dense + 48 Banded (示意)'], ['参数激活率', '100% (175B 稠密)']]
  },
  ln: {
    tag: 'PRE-LAYER NORM', name: '前置 LayerNorm',
    desc: '先减均值 μ 再除标准差 σ，最后施加通道级缩放 γ 与偏置 β。与现代 RMSNorm 相比，LayerNorm 显式中心化并带可学习偏置。',
    rows: [['归一化维度', '12,288'], ['含均值 / 偏置', '是（μ, σ, γ, β）']]
  },
  denseAttn: {
    tag: 'DENSE CAUSAL MHA', name: '全因果多头注意力',
    desc: '全因果稠密层（本页假设排在偶数层）：单次融合投影生成 96 头 Q/K/V（每头 128 维），每个位置可关注所有历史位置（0…t），无 KV 潜压缩或 GQA 分组，每层需完整缓存 12,288 维 K 与 V。',
    rows: [['注意力头数', '96 头 × 128 维'], ['可见范围', '全部历史 0…t (Dense)'], ['单层 KV', '2 × 12,288 (FP16)']]
  },
  bandedAttn: {
    tag: 'LOCALLY BANDED SPARSE MHA', name: '局部带状稀疏注意力',
    desc: 'GPT-3 原论文（§2.1）仅写明交替采用“密集与类似 Sparse Transformer（Child et al., 2019）的局部带状稀疏注意力”，未公开奇偶先后、带宽 w 与步长超参。本页假设排在奇数层，并以“局部带状 + 步长锚点”掩码作原理演示。',
    rows: [['注意力头数', '96 头 × 128 维'], ['论文依据', '仅写明“交替局部带状稀疏”'], ['演示假设', '按奇数层 + Sparse Transformer 示意']]
  },
  ffn: {
    tag: 'DENSE FEED-FORWARD', name: '4× 稠密前馈网络 (GELU)',
    desc: '经典两层全连接前馈网络：升维 4 倍（12,288 → 49,152）+ 偏置 + 近似 GELU 激活（无 SwiGLU 双门控分支、无 MoE 路由），再降维回 12,288。占据全模型约 2/3 参数量。',
    rows: [['中间维度 d_ff', '49,152 (4 × d_model)'], ['激活函数', 'GELU (tanh 近似)'], ['每层参数量', '约 1.21B / 层']]
  },
  output: {
    tag: 'FINAL LN & TIED LM HEAD', name: '最终 LayerNorm 与绑定输出头',
    desc: '96 层残差流结束后执行最终 LayerNorm，取末位置向量直接右乘词嵌入矩阵转置 E_tok^T，生成 50,257 个词表 logit 并采样下一个 token。',
    rows: [['输出词表', '50,257'], ['权重来源', '复用 E_tok^T']]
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
      ? '按本页奇偶交替假设（原论文 §2.1 仅写明两类注意力交替），本层演示局部带状稀疏因果注意力（Locally Banded Sparse），随后接入 49,152 维稠密 GELU 前馈层。'
      : '按本页奇偶交替假设（原论文 §2.1 仅写明两类注意力交替），本层演示标准全因果多头注意力（Dense MHA），允许当前位置关注 0…t 全部历史位置，随后接入 49,152 维稠密 GELU 前馈层。',
    rows: [
      ['注意力模式', banded ? '局部带状稀疏 (假设奇数层)' : '全因果稠密 (假设偶数层)'],
      ['多头配置', '96 头 × 128 维 (MHA)'],
      ['前馈网络', '12,288 → 49,152 → 12,288 (GELU)'],
      ['残差规范', 'Pre-LayerNorm 单路相加']
    ]
  };
}
