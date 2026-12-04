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
    tag: 'INPUT / TEXT', name: '文本输入与词表嵌入',
    desc: '分词器将输入文本映射为 131,072 词表内的整数 ID，再从独立词嵌入表读取 4,096 维词向量（不与 LM Head 绑定权重）。',
    rows: [['词表大小', '131,072'], ['隐藏维度', '4,096'], ['权重绑定', '否（独立嵌入）']]
  },
  backbone: {
    tag: 'HYBRID BACKBONE', name: '88 层异构单算子主干',
    desc: '区别于传统「注意力 + FFN」成对堆叠，Nemotron-H 每层只包含一个算子（Pre-RMSNorm → 单一混合器 → 残差相加）：40 层 Mamba-2 SSM（M）、8 层无位置 16:1 GQA 注意力（*）与 40 层潜空间 MoE（E）按固定节律交织。',
    rows: [['总层数', 'L00–L87（88 层）'], ['单算子配比', '40 M + 8 * + 40 E'], ['总参 / 激活', '120.7B / ~12B']]
  },
  mamba: {
    tag: 'MAMBA-2 SSM (M)', name: 'Mamba-2 选择性状态空间',
    desc: '占 40/88 层：in_proj 一次性投出门控 z（8,192）、卷积通道 xBC（10,240）与步长 dt（128），经长度 4 因果卷积与 SiLU 后按 dA = exp(dt·A) 递推更新每层恒定 FP32 状态 S_t（128×64×128 = 4.00 MiB），再经分组门控 RMSNorm 映回 4,096 维。',
    rows: [['头数 × 头宽', '128 × 64 (d_inner=8,192)'], ['状态 / 组数', 'N=128 · G=8 (16 头/组)'], ['恒定缓存/层', '4.00 MiB SSM (FP32) + 80 KiB Conv']]
  },
  attn: {
    tag: 'SPARSE NOPE GQA (*)', name: '稀疏无位置 16:1 GQA 注意力',
    desc: '全模型仅在 L07/16/25/36/47/58/69/78 穿插 8 层全局因果注意力。modeling_nemotron_h.py 中严格不施加 RoPE（NoPE），位置信息由交错的 Mamba-2 携带；32 个查询头共享 2 个 KV 头（16:1 GQA），8 层合计 BF16 KV 仅 8.0 KiB/token。',
    rows: [['出现层位', '仅 8 层 (L07/16/25/36/47/58/69/78)'], ['头配置', '32 Q / 2 KV × 128 (16:1 GQA)'], ['位置与 KV', 'NoPE · 8.0 KiB/tok (BF16)']]
  },
  moe: {
    tag: 'LATENT MOE (E)', name: '潜空间路由 MoE (ReLU²)',
    desc: '占 40/88 层：先在全 4,096 维上由 FP32 Sigmoid + 平衡偏置选出 512 个专家中的 Top-22（归一化并 ×5.0），再将输入经 fc1_latent_proj 压至 1,024 维潜空间执行 2 矩阵 ReLU² 专家（省 4× 权重与访存带宽），升回 4,096 维后加上全维共享专家输出。',
    rows: [['潜空间压缩', '4,096 → 1,024 → 4,096 (4×)'], ['路由 / 共享', '22 / 512 (2,688) + 1 共享 (5,376)'], ['激活 / 缩放', 'ReLU² · 路由权重 × 5.0']]
  },
  output: {
    tag: 'OUTPUT / LM HEAD', name: '末层归一化与词表输出头',
    desc: '88 层主干结束后执行最终 RMSNorm（norm_f），取出序列末位置 4,096 维向量并右乘非绑定输出矩阵，得到 131,072 个词表 logit 并采样生成下一 token。',
    rows: [['输入维度', '4,096'], ['输出词表', '131,072（非绑定）'], ['上下文支持', '256K 原生 / 1M 扩展']]
  },
  mtp: {
    tag: 'SPECULATIVE / MTP', name: 'MTP 多词元推测头 (*E)',
    desc: 'checkpoint 内置 1 个共享权重的多词元预测模块（num_nextn_predict_layers=1，拓扑 *E = 1 层 GQA + 1 层 LatentMoE，约 +2.91B 参数），供 vLLM / SGLang / TRT-LLM 原生推测解码加速；标准 HF NemotronHForCausalLM 推理默认忽略 mtp.* 键。',
    rows: [['MTP 拓扑', '1 层 × (*E) = Attn + LatentMoE'], ['权重复用', '多步共享推测头权重'], ['部署用途', '原生推测解码（HF 主干忽略）']]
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
    ? '单算子 Mamba-2 层（第 ' + ord + '/40 个 M 层）：Pre-RMSNorm → in_proj(18,560) → Conv1d(k=4)+SiLU → FP32 选择性状态递推 [128, 64, 128] → 分组门控 RMSNorm → out_proj → 残差相加。'
    : type === 'attn'
    ? '单算子稀疏全局注意力层（第 ' + ord + '/8 个 * 层）：Pre-RMSNorm → 32 Q / 2 KV 无位置编码 (NoPE) 因果注意力 → o_proj → 残差相加；本层 BF16 KV 仅 1.0 KiB/token。'
    : '单算子潜空间 MoE 层（第 ' + ord + '/40 个 E 层）：Pre-RMSNorm → 4,096→1,024 降维 + 512 选 22 ReLU² 潜空间专家（×5.0）+ 全维共享专家（5,376）→ 残差相加。';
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
      ['层位与算子', label(i) + ' · ' + kindLabel],
      ['同类型序号', '第 ' + ord + ' / ' + totalOfType + ' 层'],
      ['层内结构', 'Pre-RMSNorm → 单混合器 → 残差相加']
    ]
  };
}
