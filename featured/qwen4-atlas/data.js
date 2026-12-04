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
    tag: 'INPUT / TEXT', name: '文本嵌入',
    desc: '分词器将输入文本切分为 248,320 词表内的整数 ID，再按行查表取出 2,048 维词向量（不与 LM Head 绑定权重）；原始 ID 同时保留供第 2 层（L01）N-gram PLE 哈希查表使用。',
    rows: [['词表大小', '248,320 (Padded)'], ['隐藏维度', '2,048'], ['权重绑定', '否']]
  },
  vision: {
    tag: 'INPUT / VISION', name: '27 层原生视觉编码器',
    desc: '图像/视频按 2×16×16 做 3D 卷积切块（1,536 → 1,152 维），叠加双线性插值 2D 位置嵌入与轴向 2D RoPE，经 27 层 16 头 ViT 后由 PatchMerger 做 2×2 空间合并并投影至 2,048 维。',
    rows: [['视觉深度', '27 层 · 16 头 (d=72)'], ['时空分块', '2 × 16 × 16 → 1,152'], ['空间合并', '2 × 2 → 4,608 → 2,048']]
  },
  embed: {
    tag: 'INPUT / 4-STREAM & M-ROPE', name: '多模态融合、3D M-RoPE 与 4 路流展开',
    desc: '在媒体占位符位置写入 2,048 维视觉特征，按 [11, 11, 10] 交错生成前 64 维部分 3D M-RoPE 频率，并将单路隐藏状态复制为 4 路并行残差流（8,192 维）送入 40 层主干。',
    rows: [['部分 M-RoPE', '前 64 / 256 维 [11,11,10]'], ['残差流数', '4 路 × 2,048 = 8,192'], ['原生上下文', '1,048,576']]
  },
  backbone: {
    tag: 'HYBRID BACKBONE', name: '40 层 3:1 混合主干',
    desc: '采用 10 组 ×（3 层 Gated DeltaNet + 1 层 Qwen Sparse Attention）节律，全 40 层运行在 4 路门控残差总线上，并在第 2 层（0-based L01，ple_layer_ids=[2]）入口注入 20.48B N-gram PLE。',
    rows: [['总层数', 'L00–L39 (40 层)'], ['注意力配比', '30 DeltaNet + 10 QSA'], ['PLE 注入层', 'L01 (1-based 第 2 层)']]
  },
  hc: {
    tag: 'RESIDUAL / 4-STREAM HC', name: '4 路门控残差总线 (Gated Residual)',
    desc: '每个注意力与 MoE 子层入口对 4 路流做分组 RMSNorm（2,048 维/组），通过 256 维低秩瓶颈生成逐通道混合权重并求 4 路均值送入子层；出口再按 2σ 标量注入权重把子层输出写回 4 路流。',
    rows: [['并行流数', '4 路 (8,192 维)'], ['混合低秩维', '256 (SiLU → Sigmoid)'], ['写回门控', '2σ ∈ (0, 2) / 路']]
  },
  ple: {
    tag: 'LAYER 2 / 20.48B PLE', name: '第 2 层 N-gram PLE 注入',
    desc: '在 0-based L01（即配置中 1-based ple_layer_ids=[2]）入口触发：用 16 个素数模数哈希头并行查表 2-gram 与 3-gram（总约 1.60 亿行 × 128 维 = 20.48B 参数，可驻留主机内存），经有符号开方门控与膨胀卷积（k=4, d=3）注入 4 路流。',
    rows: [['N-gram / 头数', '2/3-gram · 16 哈希头'], ['词表参数', '160,003,584 × 128 (20.48B)'], ['膨胀短卷积', 'k = 4, dilation = 3']]
  },
  deltanet: {
    tag: 'LINEAR ATTENTION (30/40)', name: 'Gated DeltaNet 线性注意力',
    desc: '占 30 层的线性递推注意力：Q/K 各 16 头经分组值复用配对 32 个 V 头（头宽 128），通过长度 4 因果短卷积与 L2 归一化，用头级标量遗忘门 α=exp(g) 与步长 β 更新恒定 FP32 状态矩阵，最后经 Sigmoid 门控 RMSNorm 回投。',
    rows: [['头配置', '16 QK : 32 V × 128'], ['每层恒定状态', '32 × 128 × 128 (FP32 2 MiB)'], ['输出门控', 'RMSNormGated (Sigmoid)']]
  },
  qsa: {
    tag: 'SPARSE FULL ATTENTION (10/40)', name: 'Qwen Sparse Attention (QSA)',
    desc: '每第 4 层（L03/07/…/39）的稀疏全局注意力：16 Q 头配 2 KV 头（头宽 256、QK-Norm、前 64 维 3D M-RoPE），由 4:1 MQA 压缩索引器精选 Top-512 块（2,048 token + 尾块）执行稀疏注意力，并在输出投影前乘 Sigmoid 门控。',
    rows: [['GQA 配置', '16 Q : 2 KV × 256'], ['稀疏预算', 'Top-512 块 (2,048 tok + 尾块)'], ['每层 KV 缓存', '2.0 KiB/tok (+64 B 索引键)']]
  },
  moe: {
    tag: 'WIDTH / SPARSE MOE', name: '256 选 8 稀疏 MoE + 门控共享专家',
    desc: '全 40 层统一采用稀疏 MoE：FP32 Softmax 路由器从 256 个 SwiGLU 专家中选 Top-8 并重归一化权重（中间维 512），同时并行运行 1 个受标量 Sigmoid 门控调制的共享专家（中间维 512）。',
    rows: [['路由专家', '8 / 256 (Softmax 重归一化)'], ['共享专家', '1 个 × Sigmoid 标量门'], ['专家中间维', '512 (SwiGLU)']]
  },
  output: {
    tag: 'OUTPUT / LM HEAD & MTP', name: '4 路汇合、词表输出头与混合 MTP',
    desc: '40 层结束后由终末 Gated Residual 将 4 路流（8,192 维）分组归一化并加权均值坍缩回单路 2,048 维，右乘非绑定 LM Head 输出 248,320 个词表打分；部署时可挂载 1 层全注意力混合 MTP 头做多步推测解码。',
    rows: [['流坍缩', '4 × 2,048 → 2,048'], ['输出词表', '248,320 (非绑定)'], ['推测解码', '1 层全注意力 MTP (~2B)']]
  },
  mtp: {
    tag: 'SPECULATIVE / HYBRID MTP', name: '1 层全注意力混合 MTP 头',
    desc: '配置于 config.json 的 1 层 Multi-Token Prediction 预测头（约 2B 参数，复用主干词嵌入，采用 full_attention 与 10⁷ RoPE 基频），在多步训练后用于推理阶段并发起草后续 token。',
    rows: [['MTP 层数', '1 层 (full_attention)'], ['共享词嵌入', '是 (复用主干嵌入)'], ['参数规模', '~2B (推理可选加载)']]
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
  const attnKind = isFullLayer(i) ? 'QSA 稀疏全注意力' : 'Gated DeltaNet';
  const hasPle = isPleLayer(i);
  const groupIdx = Math.floor(i / 4) + 1;
  const posInGroup = (i % 4) + 1;
  const desc =
    (hasPle
      ? '本层为 1-based 第 2 层（配置 ple_layer_ids=[2]，代码判断 layer_idx + 1 == 2）：入口先查 20.48B N-gram PLE 词表并经门控膨胀卷积注入 4 路残差流。'
      : '') +
    (isFullLayer(i)
      ? '本层执行 Qwen Sparse Attention（16:2 GQA、头宽 256、前 64 维 M-RoPE），由 4:1 MQA 索引器从 4-token 压缩块中精选 Top-512 块（2,048 token + 尾块）完成稀疏全局检索。'
      : '本层执行 Gated DeltaNet 线性增量注意力（16 QK : 32 V × 128），通过长度 4 因果卷积与头级标量遗忘门更新 2.0 MiB FP32 恒定状态，解码复杂度 O(1)。') +
    ' 前馈采用 256 选 8 路由 + 1 个 Sigmoid 门控共享 SwiGLU 专家，两个子层均经由 4 路 Gated Residual 总线读写。';
  return {
    tag: 'BACKBONE / BLOCK ' + groupIdx + ' (' + posInGroup + '/4)',
    name: label(i) + ' · ' + (isFullLayer(i) ? 'QSA' : 'DeltaNet') + (hasPle ? ' + PLE(第2层)' : ''),
    attnKind,
    hasPle,
    groupIdx,
    posInGroup,
    desc,
    rows: [
      ['注意力类型', attnKind],
      ['N-gram PLE', hasPle ? '是（ple_layer_ids=[2]）' : '否'],
      ['3:1 节律组', '第 ' + groupIdx + ' / 10 组 · 第 ' + posInGroup + ' 层'],
      ['残差与前馈', '4 路 Gated Residual · 8/256 MoE']
    ]
  };
}
