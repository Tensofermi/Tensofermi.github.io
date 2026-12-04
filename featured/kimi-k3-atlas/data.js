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
    tag: 'INPUT / TEXT', name: '文本嵌入',
    desc: '分词器将输入文本映射为 163,840 词表内的整数 ID，再查表取出 7,168 维词向量（不与 LM Head 绑定权重）。',
    rows: [['词表大小', '163,840'], ['隐藏维度', '7,168'], ['权重绑定', '否']]
  },
  vision: {
    tag: 'INPUT / VISION', name: 'MoonViT-V2 视觉编码器',
    desc: '图像按 14 × 14 切块并附 2D RoPE，经 27 层 1,024 维（12 头）视觉编码器处理后，由 PatchMergerMLPV2 做 2 × 2 空间合并并投影至 7,168 维。',
    rows: [['视觉层数', '27 层'], ['隐藏维 / 头数', '1,024 / 12'], ['空间合并', '2 × 2 → 7,168']]
  },
  embed: {
    tag: 'INPUT / ATTNRES INIT', name: '多模态嵌入与块残差初始化',
    desc: '在媒体占位符位置写入视觉向量，并将初始表示作为第 0 个归档锚点，为后续 93 层的 Block AttnRes 建立深度注意力记忆池。',
    rows: [['隐藏宽度', '7,168'], ['AttnRes 块长', '每 12 层归档一次']]
  },
  backbone: {
    tag: 'HYBRID BACKBONE', name: '93 层混合主干',
    desc: '采用 3 : 1 混合注意力节律（69 层 KDA 线性增量注意力 + 24 层 Gated NoPE MLA 全局注意力，末层 L92 追加一层 MLA），深度方向以 AttnRes 替代传统固定相加残差。',
    rows: [['总层数', 'L00–L92 (93 层)'], ['注意力配比', '69 KDA + 24 MLA'], ['总参 / 激活', '2.8T / ~104B']]
  },
  attnres: {
    tag: 'DEPTH / ATTNRES', name: 'Block AttnRes 深度注意力残差',
    desc: '不再只将所有历史层盲目相加，而是每 12 层将当前块累积和归档为历史块快照；每个子层入口用可学习伪查询对历史块与当前块做 Softmax 深度加权读出。',
    rows: [['块大小', '12 层'], ['归档层', 'L00 / 12 / 24 / 36 / 48 / 60 / 72 / 84'], ['归一化', 'RMSNorm']]
  },
  kda: {
    tag: 'LINEAR ATTENTION', name: 'Kimi Delta Attention (KDA)',
    desc: '线性复杂度增量注意力：q/k/v 经因果短卷积（k=4）与 L2 归一化，用通道级遗忘门 α 与广义 Householder 步长 β 更新固定大小的状态矩阵 S_t（96 × 128 × 128），显存不随上下文增长。',
    rows: [['头数 × 头宽', '96 × 128'], ['短卷积核', 'kernel = 4'], ['每层恒定状态', '96 × 128 × 128']]
  },
  mla: {
    tag: 'GLOBAL ATTENTION', name: 'Gated NoPE MLA',
    desc: '每 4 层穿插 1 层（以及末层 L92）的全局多头潜变量注意力：采用 q_lora=1536、kv_lora=512 低秩压缩与无位置编码（NoPE，位置信息由 KDA 隐式携带），并在输出投影前乘以 Sigmoid 门控。',
    rows: [['KV 潜维 / 附加维', '512 + 64 (NoPE)'], ['Q 潜维', '1,536'], ['输出门控', 'Sigmoid 全秩门控']]
  },
  dense: {
    tag: 'FEED-FORWARD / DENSE', name: 'L00 稠密 SiTU-GLU MLP',
    desc: '仅首层 L00 使用全稠密前馈网络（中间维 33,792，对应 first_k_dense_replace=1），采用 SiTU-GLU 门控激活（β=4.0, β_lin=25.0），之后 L01–L92 转为稀疏 LatentMoE。',
    rows: [['应用层', '仅 L00'], ['中间维度', '33,792'], ['激活函数', 'SiTU-GLU (β=4, 25)']]
  },
  moe: {
    tag: 'WIDTH / LATENT MOE', name: 'Stable LatentMoE',
    desc: 'L01–L92 的稀疏前馈层：路由分支先从 7,168 维降维至 3,584 维潜空间，在潜空间并行激活 16 / 896 个路由专家（中间维 3,072，SiTU-GLU），经 RMSNorm 后升回 7,168 维并与 2 个共享专家相加。',
    rows: [['路由专家', '16 / 896 (潜维 3,584)'], ['共享专家', '2 个 (融合维 6,144)'], ['路由器', 'Sigmoid + 偏置校正']]
  },
  output: {
    tag: 'OUTPUT / LM HEAD', name: '最终 AttnRes 与词表输出头',
    desc: '主干结束后先做一次最终深度 AttnRes 聚合与 RMSNorm，再右乘非绑定词表矩阵得到 163,840 个候选 logit 并采样生成下一 token。',
    rows: [['输入维度', '7,168'], ['输出词表', '163,840'], ['上下文上限', '1,048,576']]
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
    ? '本层执行线性复杂度的 KDA 增量状态更新（恒定状态 96 × 128 × 128），无需扩张 KV 缓存。'
    : '本层执行全局 Gated NoPE MLA 检索（低秩 KV 潜维 512 + 64），覆盖完整上下文历史。') +
    (i === 0 ? ' 首层前馈使用 33,792 维稠密 SiTU-GLU MLP。' : ' 前馈使用 3,584 维潜空间 896 选 16 LatentMoE + 2 个共享专家。') +
    (archived ? ' 本层也是 Block AttnRes 的归档点：入口处将上一块累积和写入历史块池。' : '');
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
      ['注意力类型', attnKind],
      ['前馈类型', ffnKind],
      ['AttnRes 历史块数', String(numArchivedBlocks) + ' 个块 + 当前块'],
      ['本层是否归档', archived ? '是（每 12 层边界）' : '否（块内累积）']
    ]
  };
}
