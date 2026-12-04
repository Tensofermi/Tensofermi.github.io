// Unified symbol glossary and group descriptions for NVIDIA Nemotron 3 Super 120B-A12B.
const axisNames = {
  B: '批次中的序列条数',
  S: '单条序列的 token 长度（原生 262,144 / 扩展 1,048,576）',
  T: '当前前向参与计算的 token 总行数（B × S）',
  N: '路由到当前专家的 token 行数'
};

const factorNames = {
  H: '单路主干残差流（4,096 维）',
  X: '经前置 RMSNorm 归一化后的 4,096 维层输入',
  Y: '当前单算子混合器的 4,096 维输出',
  Win: 'Mamba-2 联合输入投影权重（4,096 × 18,560）',
  Zin: '拼接后的门控 z、卷积输入 xBC 与步长 dt',
  Ygn: '经分组门控 RMSNorm 调制后的 8,192 维特征',
  Wout: 'Mamba-2 输出回投权重（8,192 × 4,096）',
  Wq: '32 头查询投影权重（4,096 × 4,096）',
  Wk: '2 头键投影权重（4,096 × 256）',
  Wv: '2 头值投影权重（4,096 × 256）',
  Wo: '注意力输出回投权重（4,096 × 4,096）',
  Q: '32 头无位置编码查询矩阵（128 维/头）',
  K: '2 头键矩阵（128 维/头）',
  V: '2 头值矩阵（128 维/头）',
  'Krepᵀ': '按 16:1 组广播对齐 32 头后的键转置',
  Vrep: '按 16:1 组广播对齐 32 头后的值矩阵',
  S: '单头查询与键点积注意力分数',
  P: '经因果 Softmax 的注意力概率权重',
  O: '单头注意力加权输出（128 维）',
  'concat(O)': '32 头拼接后的 4,096 维注意力输出',
  Wrouter: '512 个专家的 FP32 线性路由权重（4,096 × 512）',
  Lroute: '每个 token 对 512 个专家的原始路由 logit',
  Wfc1: 'LatentMoE 潜空间降维权重 fc1_latent_proj（4,096 × 1,024）',
  Xlat: '压缩 4× 后的 1,024 维潜空间输入表示',
  Xe: '路由给专家 e 的 1,024 维潜空间 token 行',
  WupE: '路由专家 e 的升维权重（1,024 × 2,688）',
  Ue: '路由专家 e 的 ReLU² 前线性激活输入',
  Ae: '路由专家 e 经 ReLU² 后的稀疏中间特征',
  WdnE: '路由专家 e 的降维权重（2,688 × 1,024）',
  Ye: '路由专家 e 的 1,024 维潜空间输出',
  Ylat: '22 个入选专家在潜空间加权汇总后的输出',
  Wfc2: 'LatentMoE 潜空间升维权重 fc2_latent_proj（1,024 × 4,096）',
  Yrouted: '升回 4,096 维的路由专家总输出',
  WupS: '全维共享专家升维权重（4,096 × 5,376）',
  Us: '共享专家的 ReLU² 前线性输入',
  As: '共享专家经 ReLU² 后的 5,376 维特征',
  WdnS: '全维共享专家降维权重（5,376 × 4,096）',
  Yshared: '全维共享专家输出（4,096 维）',
  Xlast: '末层 norm_f 后的序列末位置 4,096 维向量',
  'Wlmᵀ': '非绑定词表输出头转置权重（4,096 × 131,072）',
  logits: '131,072 个词表候选 logit 分数'
};

const indexTerms = {
  bt: [tex`b,t`, 'b 为批内序列号，t 为 token 位置'],
  td: [tex`t,d`, 't 为 token 位置，d 为隐藏通道'],
  eps: [tex`\varepsilon`, '防止除零的极小稳定常数（10⁻⁵）'],
  sigma: [tex`\sigma`, 'Sigmoid 函数 1/(1+e⁻ˣ)'],
  concat: [tex`\Vert`, '沿特征轴拼接张量'],
  colon: [':', '取该轴全部分量']
};

const localTerms = {
  '编码输入序列': [['s_b', '批内第 b 条输入文本'], [tex`\operatorname{tokenize}`, '切分为词元编号'], [tex`\mathrm{id}_{bt}`, '0 至 131,071 的整数词表编号'], indexTerms.bt],
  '按行读取词嵌入': [[tex`\mathrm{id}_{bt}`, '当前位置词表编号'], [tex`E_{\mathrm{tok}}`, '131,072 × 4,096 独立词嵌入表'], [tex`X_{\mathrm{emb}}`, '查表所得 4,096 维词向量'], ['v', '遍历词表行索引'], indexTerms.bt, indexTerms.colon],
  '单路残差相加': [['H_{td}', '进入本层前的残差流'], ['Y_{td}', '当前单算子（M / * / E）输出'], ["H'_{td}", '写入下一层的新残差流'], indexTerms.td],

  // Mamba-2
  '拆分 z、xBC 与步长 dt': [[tex`Z_{\mathrm{in}}`, 'in_proj 输出的 18,560 维联合投影'], ['z_t', '8,192 维输出门控分支'], ['u_t', '10,240 维待卷积通道（x + B + C）'], [tex`\widetilde{\Delta}_t`, '128 头原始时间步投影'], indexTerms.concat, indexTerms.colon],
  '沿序列做长度 4 因果卷积': [['u_{t-\\delta,c}', '最近 4 个时间步的通道输入'], [tex`W^{(\mathrm{conv})}`, '10,240 通道独立的长度 4 深度因果卷积核'], [tex`b^{(\mathrm{conv})}`, '卷积通道偏置（use_conv_bias=true）'], ['v_{tc}', '因果卷积后的局部上下文特征']],
  '施加 SiLU 并拆出 x、B、C': [['v_t', '因果卷积输出'], ['x_t', '128 头 × 64 维 SSM 输入'], ['B_t,C_t', '8 组 × 128 维选择性输入/输出投影'], [tex`\operatorname{SiLU}`, 'a / (1 + e⁻ᵃ) 平滑门控激活'], indexTerms.concat],
  'Softplus 时间步与截断': [[tex`\widetilde{\Delta}_{th}`, '第 h 头原始时间步投影'], [tex`b^{(\Delta)}_h`, '头级可学习时间步偏置 dt_bias'], [tex`\Delta_{th}`, '经 softplus 与下界 10⁻³ 截断后的正步长']],
  '头级负衰减率与离散因子': [[tex`A_{\log,h}`, '第 h 头可学习对数衰减参数'], ['A_h', '负实数连续衰减率 −exp(A_log)'], [tex`\bar{A}_{th}`, '落在 (0,1) 内的离散衰减因子 exp(Δ·A)']],
  '按 8 组广播并离散化 B': [[tex`\Delta_{th}`, '第 h 头时间步'], ['B_{t,\\lfloor h/16\\rfloor,n}', '每组共享给 16 个头的状态投影 B'], [tex`\bar{B}_{thn}`, '离散化输入矩阵 dB = Δ·B']],
  '递推更新恒定 FP32 状态': [['S_{t-1,h}', '上一时刻恒定 64×128 状态矩阵'], [tex`\bar{A}_{th}`, '头级离散衰减因子 dA'], [tex`\bar{B}_{thn}`, '离散输入矩阵 dB'], ['x_{thp}', '第 h 头第 p 通道输入'], ['S_{th}', '更新后的 FP32 状态（4.00 MiB/层）']],
  '状态读出与 D 跳跃连接': [['S_{thpn}', '更新后的状态矩阵元素'], ['C_{t,\\lfloor h/16\\rfloor,n}', '选择性状态读出向量 C'], ['D_h', '第 h 头可学习直连跳跃权重'], ['y_{thp}', '第 h 头第 p 通道 SSM 输出']],
  '先乘 SiLU 门控分支 z': [['y_{tc}', 'SSM 递推与跳跃输出'], ['z_{tc}', 'in_proj 拆出的 8,192 维门控分支'], [tex`\tilde{y}_{tc}`, '先门控再归一化的中间特征']],
  '按 8 组独立做 RMSNorm': [[tex`\tilde{y}_{t,g,k}`, '第 g 组内第 k 个门控输出通道'], [tex`\gamma_{g,k}`, '组内通道缩放权重'], [tex`Y_{\mathrm{gn}}`, '8 组（每组 1,024 维）归一化输出'], indexTerms.eps],

  // Attention
  '拆出 32 Q 头与 2 KV 头（NoPE）': [['Q', '32 个 128 维无旋转位置查询头'], ['K,V', '仅 2 个 128 维键值头（1.0 KiB/tok/层）']],
  '16:1 KV 组广播': [['K,V', '缓存中的 2 个 KV 头'], [tex`K_{\mathrm{rep}},V_{\mathrm{rep}}`, '每组复制 16 份对齐 32 个查询头']],
  '缩放与下三角因果掩码': [['S_{h,ij}', '第 h 头点积分数'], ['M_{ij}', '下三角因果掩码（未来位置 -∞）'], ['A_{h,ij}', '按 1/√128 缩放并掩码后的分数']],
  'FP32 因果 Softmax': [['A_{h,ij}', '掩码后注意力打分'], ['P_{h,ij}', 'FP32 精确归一化的注意力权重']],

  // LatentMoE
  'Sigmoid 独立打分': [[tex`L_{\mathrm{route}}`, '512 专家 FP32 原始路由打分'], ['s_{te}', '独立 Sigmoid 亲和度'], indexTerms.sigma],
  '加平衡偏置选 Top-22': [['s_{te}', '原始 Sigmoid 分数'], ['b_e', 'FP32 负载均衡偏置 e_score_correction_bias'], ['I_t', '位置 t 选中的 22 个专家编号']],
  '原分归一化并乘缩放 5.0': [['s_{te}', '入选专家未加偏置的原始分'], ['w_{te}', '归一化并乘以 routed_scaling_factor=5.0 的最终权重']],
  '按专家收集潜空间行': [[tex`X_{\mathrm{lat}}`, '1,024 维潜空间输入'], ['X_e', '分配给专家 e 的潜空间 token 行'], ['I_t', 'Top-22 入选专家集合']],
  '潜空间 ReLU² 激活': [['U_e', '专家 e 的 2,688 维升维输出'], ['A_e', 'Squared ReLU = max(0, U_e)² 稀疏特征']],
  '共享专家 ReLU² 激活': [[tex`U_{\mathrm{sh}}`, '共享专家的 5,376 维升维输出'], [tex`A_{\mathrm{sh}}`, 'Squared ReLU 激活输出']],
  '潜空间加权汇合': [['w_{te}', '含 ×5.0 缩放的路由权重'], ['Y_e', '专家 e 在 1,024 维潜空间的输出'], [tex`Y_{\mathrm{lat}}`, '22 个专家加权求和结果']],
  '汇合路由与共享分支': [[tex`Y_{\mathrm{routed}}`, '经 fc2_latent_proj 升回 4,096 维的路由输出'], [tex`Y_{\mathrm{shared}}`, '全维共享专家输出'], ['Y', '完整 LatentMoE 层输出']],

  // Output & MTP
  '取序列末位置': [['X', '经最终 norm_f 归一化后的主干输出'], [tex`X_{\mathrm{last}}`, '用于预测下一 token 的末位置向量']],
  '采样或贪心选下一 ID': [[tex`L_{\mathrm{vocab}}`, '131,072 个词表打分'], [tex`\tau`, '采样温度（官方推荐 1.0）'], [tex`\mathrm{id}_{t+1}`, '生成的下一词元编号']],
  '融合末层隐藏与候选词嵌入': [[tex`H^{(88)}_t`, '88 层主干最终隐藏输出'], [tex`E_{\mathrm{tok}}`, '词嵌入表'], [tex`H^{(\mathrm{mtp})}_t`, '对齐融合后的 4,096 维 MTP 输入'], indexTerms.concat],
  '经过 *E 块并复用 LM Head': [[tex`\mathrm{Block}_*,\mathrm{Block}_E`, 'MTP 内部 1 层 GQA + 1 层 LatentMoE'], [tex`W_{\mathrm{lm}}^{\top}`, '复用的主干词表输出头'], [tex`\widehat{L}^{(+k)}_t`, '第 k 步草稿词表打分']]
};

function glossaryFor(key, step) {
  if (step.factors) {
    const f = step.factors;
    const terms = [0, 3, 5].map(i => [sym(f[i]), factorNames[f[i]] || f[i]]);
    terms.push(['i,j,k', 'i 选输出行，j 选输出列，k 遍历共同内积维度并累加乘积。']);
    if (f.some(l => typeof l === 'string' && l.includes('ᵀ'))) terms.push([tex`\top`, '矩阵转置。']);
    return terms;
  }
  if (step.normSymbols) {
    const [inp, out] = step.normSymbols;
    return [
      [inp, '归一化前的输入特征行'],
      [out, 'RMSNorm 归一化后的输出特征行'],
      [step.perToken ? tex`\nu_t` : tex`\nu_i`, '该行全部通道平方均值的平方根'],
      [step.perToken ? tex`\gamma_d` : tex`\gamma_j`, '通道级可学习缩放增益'],
      indexTerms.eps
    ];
  }
  return localTerms[step.name] || [];
}

function shapeTerms(step) {
  const dimensions = step.factors ? [step.factors[1], step.factors[2], step.factors[4]].join(' ') : step.shape;
  const names = [...new Set((dimensions || '').match(/(?<![A-Za-z0-9])[BSTN](?![A-Za-z0-9])/g) || [])];
  return names.filter(n => axisNames[n]).map(n => [sym(n), axisNames[n]]);
}

const groupContext = {
  ids: '分词器将输入文本切分为 131,072 词表内的整数编号。',
  lookup: '按整数编号从独立词嵌入表读取 4,096 维词向量。',
  preNorm: '每个单算子层（M / * / E）入口先执行 FP32 精度的前置 RMSNorm。',
  resAdd: '将当前单算子混合器输出直接加回 4,096 维主干残差流。',
  mambaProj: '一次性线性投影出门控 z、卷积通道 xBC 与时间步 dt，经 k=4 因果卷积与 SiLU 拆出 x、B、C。',
  mambaDisc: '对时间步做 softplus 截断与负衰减率离散化，将 8 组 B 广播至 128 个 Mamba 头。',
  mambaScan: '维护每层恒定 4.00 MiB (FP32) 状态矩阵 S_t，解码 O(1) 递推更新并以 C_t·S_t + D·x_t 读出。',
  mambaOut: '先乘 SiLU(z) 门控再按 8 组做分组 RMSNorm（每组 1,024 维），最后经 out_proj 回投 4,096 维。',
  attnQkv: '全模型仅 8 层的稀疏注意力：32 Q 头对 2 KV 头（16:1 GQA），严格无 RoPE（NoPE）。',
  attnScore: '将 2 个 KV 头按 16:1 广播对齐 32 个 Q 头，在最长 1M 窗口内执行因果缩放点积检索。',
  attnOut: '拼接 32 头输出并通过无偏置 o_proj 回投至 4,096 维残差流。',
  moeRoute: '在全 4,096 维输入上以 FP32 线性打分 + Sigmoid + 平衡偏置选出 512 专家中的 Top-22（权重 ×5.0）。',
  moeDown: '先经 fc1_latent_proj 将宽度压缩 4×（4,096 → 1,024），大幅削减 512 个专家参数与访存带宽。',
  moeExperts: '22 个入选专家在 1,024 维潜空间并行执行 2 矩阵 ReLU² MLP，并按路由权重汇总。',
  moeShared: '1 个全维共享专家（4,096 → 5,376 → 4,096，ReLU²）作用于未降维输入，补齐通用容量。',
  moeUp: '通过 fc2_latent_proj 将 1,024 维路由结果升回 4,096 维，再与共享专家分支相加。',
  finalNorm: '88 层主干结束后执行最终 RMSNorm（norm_f），推理时仅取序列末位置向量。',
  logits: '右乘独立非绑定 lm_head 权重矩阵，在 FP32 下输出 131,072 维词表打分。',
  sample: '按贪心或温度/核采样（推荐 T=1.0, top_p=0.95）选出下一个 token 编号。',
  mtpHead: '内置 1 层共享权重 MTP 推测头（*E = 1 注意力 + 1 LatentMoE），用于 vLLM/SGLang/TRT-LLM 推测解码加速。'
};
