// Unified symbol glossary and group descriptions for Llama 3.1-8B.
const axisNames = {
  B: '批次中的序列条数',
  S: '单条序列的 token 长度（上限 131,072）',
  T: '当前前向参与计算的 token 总行数'
};

const factorNames = {
  X: '经 Pre-RMSNorm 归一化后的 4,096 维子层输入',
  Wq: '无偏置查询投影权重（4,096 × 4,096，32 个 Q 头）',
  Wk: '无偏置键投影权重（4,096 × 1,024，8 个 KV 头）',
  Wv: '无偏置值投影权重（4,096 × 1,024，8 个 KV 头）',
  Qflat: '32 个查询头的扁平投影输出（4,096 维）',
  Kflat: '8 个键头的扁平投影输出（1,024 维）',
  Vflat: '8 个值头的扁平投影输出（1,024 维）',
  Q: '经 RoPE 旋转后的第 h 头查询矩阵（128 维）',
  'Krepᵀ': '由 repeat_kv 广播至第 h 头的旋转键矩阵转置',
  S: '第 h 头的原始查询-键点积分数',
  P: '第 h 头的 FP32 因果注意力概率矩阵',
  Vrep: '由 repeat_kv 广播至第 h 头的共享值矩阵（128 维）',
  O: '第 h 头加权汇总后的 128 维输出',
  Ocat: '32 个注意力头沿通道拼接后的 4,096 维矩阵',
  Wo: '无偏置多头注意力输出投影权重（4,096 × 4,096）',
  Y: '子层无偏置线性投影输出（4,096 维）',
  Wgate: 'SwiGLU 门控分支权重（4,096 × 14,336，无偏置）',
  Wup: 'SwiGLU 内容分支权重（4,096 × 14,336，无偏置）',
  G: 'SwiGLU 门控分支投影（14,336 维）',
  U: 'SwiGLU 内容分支投影（14,336 维）',
  F: '经 SiLU(G) ⊙ U 门控激活后的 14,336 维特征',
  Wdown: 'SwiGLU 降维投影权重（14,336 × 4,096，无偏置）',
  Xlast: '末位置经最终 RMSNorm 后的 4,096 维表示',
  'Wlmᵀ': '独立非绑定输出头权重转置（4,096 × 128,256）',
  logits: '128,256 个候选词元的未归一化打分'
};

const indexTerms = {
  bt: [tex`b,t`, 'b 为批内序列号，t 为 token 位置（0…131,071）'],
  t: ['t', 'token 位置索引'],
  td: [tex`t,d`, 't 为 token 位置，d 为隐藏通道（0…4,095）'],
  eps: [tex`\varepsilon`, '防除零稳定常数（10⁻⁵）'],
  concat: [tex`\Vert`, '沿特征轴拼接'],
  hadamard: [tex`\odot`, '逐元素（Hadamard）乘积'],
  colon: [':', '取该轴全部分量']
};

const localTerms = {
  'Tiktoken BPE 分词': [['s_b', '批内第 b 条原始文本'], [tex`\operatorname{BPE}`, 'Tiktoken 字节级 BPE 分词器'], [tex`\mathrm{id}_{bt}`, '0 至 128,255 的词表整数编号'], indexTerms.bt],
  '词嵌入查表': [[tex`\mathrm{id}_{bt}`, '词表整数编号'], [tex`E_{\mathrm{tok}}`, '128,256 × 4,096 非绑定词嵌入表'], [tex`H^{(0)}`, '直接送入 L00 的初始残差流（无绝对位置相加）'], ['v', '遍历词表行索引'], indexTerms.bt, indexTerms.colon],
  '基础逆频率与波长': [[tex`\theta_i`, '第 i 个旋转平面的基础逆频率'], [tex`\lambda_i`, '第 i 个旋转平面旋转一整圈对应的波长'], [tex`\lambda_{\mathrm{high}}`, '高频波长阈值 8192 / 4 = 2048'], [tex`\lambda_{\mathrm{low}}`, '低频波长阈值 8192 / 1 = 8192'], ['i', '成对特征旋转平面编号（0…63，对应 1D 序列位置）']],
  'Llama 3.1 三段平滑频率缩放': [[tex`\theta_i`, '原始基础逆频率'], [tex`\lambda_i`, '原始波长 2π / θ_i'], ['s_i', '中频段线性平滑插值权重（0…1）'], [tex`\widetilde\theta_i`, '面向 128K 缩放后的逆频率']],
  '生成全序列 cos / sin 相位表': [[tex`\phi_{ti}`, '位置 t 在第 i 对旋转平面的相位角'], [tex`\widetilde\theta_i`, '缩放后逆频率'], [tex`\Phi_t`, '拼接成 128 维的完整相位向量'], ['C_t,R_t', '供 32 层共享的 128 维余弦与正弦旋转表'], indexTerms.t, indexTerms.concat],
  '重排为 32 个 Q 头与 8 个 KV 头': [['Q_h', '第 h 个查询头（共 32 头，每头 128 维）'], ['K_g,V_g', '第 g 组键与值头（共 8 组，每头 128 维）']],
  '前后半维配对 rotate_half': [['u', '单个 128 维查询或键向量'], [tex`\operatorname{rotate\_half}`, '将后 64 维取负并置于前 64 维之前（前后两半配对）'], indexTerms.concat],
  '施加成对平面旋转位置编码（RoPE）': [[tex`q_{th},k_{tg}`, '旋转前的查询与键头向量'], [tex`\widetilde q_{th},\widetilde k_{tg}`, '注入相对位置相位后的查询与键头'], ['C_t,R_t', '位置 t 的余弦与正弦表'], [tex`\phi_{ti}`, '第 i 旋转平面的角度 t·θ̃_i'], indexTerms.hadamard],
  'repeat_kv 映射 32:8 头组': [[tex`\widetilde K^{\mathrm{rep}}_h`, '逻辑广播到第 h 头的共享旋转键'], [tex`V^{\mathrm{rep}}_h`, '逻辑广播到第 h 头的共享值'], [tex`\widetilde K_{\lfloor h/4\rfloor}`, '第 ⌊h/4⌋ 组实际缓存的键头（每 4 个 Q 头共享 1 组）'], ['h', '查询头编号（0…31）']],
  '按 √128 缩放并施加因果掩码': [['S_{h,ij}', '第 h 头原始查询-键点积分数'], ['A_{h,ij}', '除以 √128 并屏蔽未来位置 j > i 后的打分']],
  'FP32 因果 Softmax': [['A_{h,ij}', '缩放并掩码后的因果打分'], ['P_{h,ij}', 'FP32 计算再转回 BF16 的注意力权重']],
  '拼接 32 头输出': [['O_h', '第 h 头 128 维加权输出'], [tex`O_{\mathrm{cat}}`, '拼接 32 头得到的 4,096 维矩阵']],
  '单路残差相加': [['H_{td}', '进入本子层前的旧残差流'], ['Y_{td}', '当前 GQA 或 SwiGLU 子层无偏置增量'], ["H'_{td}", '更新后的单路残差流']],
  'SiLU 门控逐元素相乘': [['G_{tj}', 'gate_proj 产生的 14,336 维门控投影'], ['U_{tj}', 'up_proj 产生的 14,336 维内容投影'], ['F_{tj}', 'SwiGLU 门控激活后的中间特征'], [tex`\operatorname{SiLU}`, '平滑非单调激活函数 x · σ(x)']],
  '取序列末位置': [['X', '最终 RMSNorm 后的隐藏表示'], [tex`X_{\mathrm{last}}`, '用于预测下一词元的末位置 4,096 维向量']],
  '采样或贪心选下一词元': [[tex`L_{\mathrm{vocab}}`, '128,256 个候选词元分数'], [tex`\tau`, '采样温度'], [tex`\mathrm{id}_{t+1}`, '新生成的词元编号']]
};

function glossaryFor(key, step) {
  if (step.factors) {
    const f = step.factors;
    const terms = [0, 3, 5].map(i => [sym(f[i]), factorNames[f[i]] || f[i]]);
    terms.push(['i,j,k', 'i 选输出行，j 选输出列，k 遍历共同内积维度累加乘积。']);
    if (f.some(l => typeof l === 'string' && l.includes('ᵀ'))) terms.push([tex`\top`, '矩阵转置。']);
    return terms;
  }
  if (step.rmsSymbols) {
    const [inp, out] = step.rmsSymbols;
    return [
      [inp, '进入 RMSNorm 前的 4,096 维残差流'],
      [out, '经均方根归一化后的子层输入'],
      ['m_t', '位置 t 全部 4,096 通道平方均值（不减均值 μ）'],
      [tex`\nu_t`, '位置 t 的 FP32 均方根分母 √(m_t + ε)'],
      [tex`\gamma_d`, '通道级可学习缩放增益（无偏置 β）'],
      indexTerms.eps
    ];
  }
  return localTerms[step.name] || [];
}

function shapeTerms(step) {
  const dimensions = step.factors ? [step.factors[1], step.factors[2], step.factors[4]].join(' ') : step.shape;
  const names = [...new Set((dimensions || '').match(/(?<![A-Za-z0-9])[BST](?![A-Za-z0-9])/g) || [])];
  return names.filter(n => axisNames[n]).map(n => [n, axisNames[n]]);
}

const groupContext = {
  bpe: '用 128,256 大小的 Tiktoken BPE 词表切分文本，压缩率远高于 GPT-3 的 50K 词表与 Llama 2 的 32K 词表。',
  tokLookup: '直接查表得到 4,096 维初始残差流 H^(0)；不加可学习绝对位置表，位置信息改由各层 RoPE 旋转注入。',
  ropeTable: 'Llama 3.1 核心长上下文机制：按波长对 64 个旋转平面分段缩放（29 高频保持 / 6 中频平滑插值 / 29 低频 ÷8），无痛支持 128K。',
  preRms: '每个子层入口执行 Pre-RMSNorm：仅归一化内部用 FP32 求均方根并缩放，随后先转回 BF16 再乘通道增益 γ（无均值中心化与偏置项）。',
  qkvProj: '三条独立无偏置线性投影：Q 保持 32 头（4,096 维），K、V 均收缩为 8 头（1,024 维），奠定 4:1 GQA 架构。',
  applyRope: '通过前后半维配对 rotate_half 与预计算 (cos, sin)，对 Q、K 的 64 对特征平面执行保范数旋转（作用于 1D 序列位置，区别于视觉 2D 空间位置编码），使注意力点积天然编码相对位置差。',
  gqaScore: 'eager 实现用 repeat_kv（expand + reshape，会实际拷贝内存）将 8 组 KV 头扩展至 32 个 Q 头；KV 缓存本身仅存 8 头、较 MHA 省 4 倍至 128 KiB/tok（融合内核可直接按组读取免复制），并在 FP32 下执行因果 Softmax。',
  attnOut: '拼接 32 个 128 维注意力头并经无偏置 W_o 投影回 4,096 维。',
  resAdd: '将注意力或 SwiGLU 增量直接加回单路主残差流，构成无衰减梯度通道。',
  swigluGate: 'SwiGLU 双分支并行升维至 14,336 维（3.5×），通过 SiLU(G) ⊙ U 动态门控每个特征通道，取代 GPT-3 单分支 GELU。',
  swigluDown: '用无偏置 down_proj 将 14,336 维门控特征投影回 4,096 维残差流。',
  finalRms: '32 层主干完成后执行最终 RMSNorm，并切片取出用于预测下一词元的末位置向量。',
  untiedHead: '使用独立学习的 4,096 × 128,256 非绑定权重矩阵投影至完整词表打分。',
  sample: '按贪心或温度 Softmax 采样输出下一个 token ID。'
};
