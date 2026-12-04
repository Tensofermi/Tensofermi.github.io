// Unified symbol glossary and group descriptions for GPT-3 175B.
const axisNames = {
  B: '批次中的序列条数',
  S: '单条序列的 token 长度（上限 2,048）',
  T: '当前前向参与计算的 token 总行数'
};

const factorNames = {
  X: '经 Pre-LayerNorm 归一化后的 12,288 维子层输入',
  Wqkv: '融合生成 Q、K、V 的投影权重（12,288 × 36,864）',
  QKV: '融合投影得到的扁平 Q/K/V（尚未加偏置）',
  Q: '第 h 头的查询矩阵（128 维）',
  'Kᵀ': '第 h 头的键矩阵转置（128 维）',
  S: '第 h 头的查询与键点积分数',
  P: '第 h 头的因果注意力概率矩阵',
  V: '第 h 头的值矩阵（128 维）',
  O: '第 h 头加权汇总后的 128 维输出',
  Ocat: '96 个注意力头沿通道拼接后的 12,288 维矩阵',
  Wo: '多头注意力输出投影权重（12,288 × 12,288）',
  Y: '线性投影输出（尚未加偏置）',
  W1: 'FFN 第一层 4× 升维权重（12,288 × 49,152）',
  A: '升维线性投影输出（49,152 维）',
  F: '经 GELU 激活后的 49,152 维中间特征',
  W2: 'FFN 第二层降维权重（49,152 × 12,288）',
  Xlast: '末位置经最终 LayerNorm 的 12,288 维表示',
  'Etokᵀ': '与输入词嵌入共享的转置词表矩阵（12,288 × 50,257）',
  logits: '50,257 个候选词元的未归一化打分'
};

const indexTerms = {
  bt: [tex`b,t`, 'b 为批内序列号，t 为 token 位置（0…2047）'],
  t: ['t', 'token 位置索引'],
  td: [tex`t,d`, 't 为 token 位置，d 为隐藏通道'],
  eps: [tex`\varepsilon`, '防止方差为零的稳定常数（10⁻⁵）'],
  concat: [tex`\Vert`, '沿特征轴拼接'],
  colon: [':', '取该轴全部分量']
};

const localTerms = {
  'Byte-level BPE 分词': [['s_b', '批内第 b 条原始文本'], [tex`\operatorname{BPE}`, '字节级 BPE 切分器'], [tex`\mathrm{id}_{bt}`, '0 至 50,256 的词表整数编号'], indexTerms.bt],
  '词嵌入查表': [[tex`\mathrm{id}_{bt}`, '词表编号'], [tex`E_{\mathrm{tok}}`, '50,257 × 12,288 共享词嵌入矩阵'], [tex`X_{\mathrm{tok}}`, '查表所得词向量'], ['v', '遍历词表行索引'], indexTerms.bt, indexTerms.colon],
  '按位置索引查表': [[tex`W_{\mathrm{pos}}`, '2,048 × 12,288 可学习绝对位置表'], [tex`X_{\mathrm{pos}}`, '位置 t 的绝对位置向量'], indexTerms.t, indexTerms.colon],
  '词嵌入与位置嵌入相加': [[tex`X_{\mathrm{tok}}`, '词向量'], [tex`X_{\mathrm{pos}}`, '位置向量'], [tex`H^{(0)}`, '送入 L00 的单路初始残差流'], indexTerms.bt],
  '加上融合投影偏置': [['Z_{qkv}', 'QKV 矩阵乘积'], ['b_{qkv}', '36,864 维融合偏置向量'], ["Z'_{qkv}", '加偏置后的 QKV 投影']],
  '拆出 Q、K、V 与 96 个头': [["Z'_{qkv}", '36,864 维融合 QKV'], ['Q_h,K_h,V_h', '第 h 头的 128 维查询、键、值'], indexTerms.concat],
  '按 √128 缩放并施加下三角掩码': [['S_{h,ij}', '第 h 头原始点积分数'], ['A_{h,ij}', '缩放并屏蔽未来位置后的分数']],
  '沿历史位置做 Softmax': [['A_{h,ij}', '因果掩码后分数'], ['P_{h,ij}', '第 h 头注意力权重（每行和为 1）']],
  '示意：带状 + 步长锚点稀疏集合': [[tex`\mathcal A_i`, '示意规则下位置 i 可关注的历史位置子集（非 GPT-3 原论文公开超参）'], ['w', '用于原理演示的局部带宽 / 步长参数']],
  '在稀疏集合上缩放并 Softmax': [['S_{h,ij}', '稀疏候选点积分数'], [tex`\mathcal A_i`, '带状 + 步长因果可见集合（非集合位置置 -∞）'], ['P_{h,ij}', '稀疏归一化注意力权重（非集合位置为 0）']],
  '拼接 96 头输出': [['O_h', '第 h 头 128 维读取结果'], [tex`O_{\mathrm{cat}}`, '拼回 12,288 维的完整多头输出']],
  '加输出偏置': [['Y_t', '输出线性投影'], ['b_o', '注意力输出偏置'], ["Y'_t", '准备加回残差流的注意力更新']],
  '单路残差相加': [['H_{td}', '进入本子层前的旧残差流'], ["Y'_{td}", '当前注意力或 FFN 子层增量'], ["H'_{td}", '更新后的残差流']],
  '加第一层偏置': [['A_{tj}', '升维矩阵乘积'], ['b_1', '49,152 维升维偏置'], ['D_{tj}', '进入 GELU 前的激活输入']],
  '执行 tanh 近似 GELU': [['D_{tj}', '加偏置后的 49,152 维特征'], ['F_{tj}', '经平滑 GELU 激活后的中间特征']],
  '加降维偏置': [['Y_t', '降维矩阵乘积'], ['b_2', '12,288 维降维偏置'], ["Y'_t", '准备写回残差流的前馈更新']],
  '取序列末位置': [['X', '最终 LayerNorm 后的输出'], [tex`X_{\mathrm{last}}`, '用于预测下一词元的末位置向量']],
  '采样或贪心选下一词元': [[tex`L_{\mathrm{vocab}}`, '50,257 个候选词元分数'], [tex`\tau`, '采样温度'], [tex`\mathrm{id}_{t+1}`, '新生成的词元编号']]
};

function glossaryFor(key, step) {
  if (step.factors) {
    const f = step.factors;
    const terms = [0, 3, 5].map(i => [sym(f[i]), factorNames[f[i]] || f[i]]);
    terms.push(['i,j,k', 'i 选输出行，j 选输出列，k 遍历共同内积维度累加乘积。']);
    if (f.some(l => typeof l === 'string' && l.includes('ᵀ'))) terms.push([tex`\top`, '矩阵转置。']);
    return terms;
  }
  if (step.lnSymbols) {
    const [inp, out] = step.lnSymbols;
    return [
      [inp, '进入 LayerNorm 前的 12,288 维残差流'],
      [out, '归一化后的子层输入'],
      [tex`\mu_t`, '位置 t 全部 12,288 个通道的均值'],
      [tex`\sigma_t^2`, '位置 t 通道方差'],
      [tex`\gamma_d,\beta_d`, '通道级可学习缩放增益与平移偏置'],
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
  bpe: '沿用 GPT-2 的 50,257 大小 Byte-level BPE 词表，将原始文本编码为整数编号。',
  tokLookup: '按整数编号从共享词嵌入表取出 12,288 维词向量（权重绑定沿用 GPT-2 推断）。',
  posLookup: '从可学习的 2,048 行绝对位置表取出当前位置对应的位置向量（沿用 GPT-2 位置编码形式）。',
  embAdd: '将词向量与绝对位置向量直接相加，初始化单路残差流 H^(0)。',
  preLn: '沿用 GPT-2 的 Pre-LN 布局，在每个子层前先做完整 LayerNorm（减均值、除标准差、乘 γ 加 β）。',
  qkv: '按 GPT-2 实现做单次融合投影产生 96 头 Q、K、V，每层完整缓存未压缩的 12,288 维 K 与 V。',
  denseScore: '全因果稠密层（本页假设排在偶数层）在全部因果历史位置上执行标准缩放点积多头注意力。',
  bandedScore: '原论文 §2.1 仅写明密集与类似 Sparse Transformer 的局部带状稀疏注意力“交替使用”，未公开奇偶先后、带宽或步长；本页假设排在奇数层，并以“带状 + 步长锚点”掩码作原理演示。',
  attnOut: '拼接 96 个头的 128 维输出，经 W_o 与偏置投影回 12,288 维。',
  resAdd: '直接把子层输出加回未归一化的单路主残差流，构成梯度高速通道。',
  ffnUp: '将 12,288 维升维 4 倍至 49,152 维并施加经典 tanh 近似 GELU。',
  ffnDown: '将 49,152 维中间激活投影回 12,288 维，准备与残差流相加。',
  finalLn: '96 层主干完成后执行最后一次 LayerNorm 并提取序列末位置表示。',
  tiedHead: '直接复用词嵌入矩阵转置 E_tok^T，将 12,288 维映射为 50,257 个词表分数。',
  sample: '按贪心或温度 Softmax 采样产出下一个 token ID。'
};
