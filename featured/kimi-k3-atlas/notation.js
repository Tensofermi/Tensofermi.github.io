// Unified symbol glossary and group descriptions for Kimi K3.
const axisNames = {
  B: '批次中的序列条数',
  S: '单条序列的 token 长度（上限 1,048,576）',
  T: '当前前向参与计算的 token 总行数',
  N: '分配给当前专家（或全序列）的 token 行数',
  P: '单张图像的 14×14 patch 总数',
  'P′': '2×2 空间合并后的视觉 token 数',
  M: '当前已归档的 AttnRes 历史块数量（每 12 层增加 1 个）'
};

const factorNames = {
  X: '经 AttnRes 深度聚合与前置 RMSNorm 后的子层输入（7,168 维）',
  Xvis: '视觉块当前 patch 特征（1,024 维）',
  Xvn: '视觉归一化后的 patch 特征',
  patch: '展平后的 RGB 14×14 图像块（588 维）',
  Wpatch: '图像块投影权重矩阵',
  Wqkv: '视觉 Q/K/V 融合投影权重（1,024 × 4,608）',
  QKV: '融合投影得到的视觉 Q/K/V（3 × 1,536）',
  Qh: '第 n 个视觉头旋转后的查询（128 维）',
  'Khᵀ': '第 n 个视觉头旋转后的键转置（128 维）',
  'softmax(S/8)': '第 n 个视觉头的双向注意力概率矩阵',
  Vh: '第 n 个视觉头的值矩阵（128 维）',
  Oh: '第 n 个视觉头加权读取输出（128 维）',
  'concat(Oh)': '12 个视觉头拼接后的 1,536 维输出',
  Wo: '多头输出回投权重',
  U: '合并或上分支特征矩阵',
  W1: '第一层 / gate 分支投影权重',
  W2: '第二层 / down 分支投影权重',
  W3: 'up 分支投影权重',
  A: '第一层线性输出',
  F: '激活后的中间特征矩阵',
  Y: '当前子块最终输出（7,168 维）',
  Wq: 'KDA 查询投影权重', Wk: 'KDA 键投影权重', Wv: 'KDA 值投影权重',
  Qo: '短卷积前的 KDA 查询投影', Ko: '短卷积前的 KDA 键投影', Vo: '短卷积前的 KDA 值投影',
  Wfa: '遗忘门低秩降维权重（7168→128）', Wfb: '遗忘门展开权重（128→12288）',
  Fsub: '128 维低秩遗忘门中间向量',
  Wb: '预测 96 头更新步长 β 的投影权重', B: '96 头步长 logit',
  Wg: '全秩输出门控权重（7168→12288）', G: '门控分支投影',
  Og: '经输出门控调制后的 12,288 维特征',
  Wqa: 'MLA 查询压缩权重（7168→1536）', R: '未归一化的 1,536 维查询潜变量',
  Qlow: '归一化后的 1,536 维查询潜变量', Wqb: 'MLA 查询展开权重（1536→18432）',
  Qflat: '展开后的 96×192 扁平查询',
  Wkva: 'MLA 压缩 KV + 共享尾键权重（7168→576）', Z: '合并投影中间结果',
  Ckv: '归一化后的 512 维 KV 潜变量', Wkvb: '从 512 维展开 96 头键与值的权重',
  Q: '单头查询矩阵（192 维）', 'Kᵀ': '单头键矩阵转置（NoPE，192 维）',
  S: '查询与键的点积注意力分数', P: '经因果 Softmax 的注意力权重', V: '单头值矩阵（128 维）', O: '单头加权读取输出',
  Wrouter: '896 个路由专家的线性打分权重', Lroute: '每个 token 对 896 个专家的原始分数',
  WdownL: 'LatentMoE 潜空间降维权重（7168→3584）', Xlat: '3,584 维潜空间表示',
  Xe: '分配给专家 e 的潜空间 token 行（3,584 维）', Ye: '专家 e 在潜空间的输出（3,584 维）',
  YlatN: '归一化后的潜空间汇合输出', WupL: 'LatentMoE 潜空间升维权重（3584→7168）',
  Yrouted: '升回 7,168 维的路由专家总输出',
  Xlast: '末位置经最终 AttnRes 与 RMSNorm 的 7,168 维向量',
  'Wlmᵀ': '非绑定词表输出头转置权重', logits: '163,840 个候选词元打分'
};

const indexTerms = {
  bt: [tex`b,t`, 'b 为批内序列号，t 为 token 位置'],
  t: ['t', '当前 token 在序列中的位置'],
  td: [tex`t,d`, 't 为 token 位置，d 为隐藏维度通道'],
  ij: [tex`i,j`, 'i 为矩阵行索引，j 为列索引'],
  eps: [tex`\varepsilon`, '防止除零的极小稳定常数（10⁻⁵）'],
  sigma: [tex`\sigma`, 'Sigmoid 函数 1/(1+e⁻ˣ)'],
  concat: [tex`\Vert`, '沿特征轴拼接张量'],
  colon: [':', '取该轴全部分量']
};

const localTerms = {
  '编码输入序列': [['s_b', '批内第 b 条输入文本'], [tex`\operatorname{tokenize}`, '切分为词元编号'], [tex`\mathrm{id}_{bt}`, '0 至 163,839 的整数词表编号'], indexTerms.bt],
  '按行读取词嵌入': [[tex`\mathrm{id}_{bt}`, '当前位置词表编号'], [tex`E_{\mathrm{tok}}`, '163,840 × 7,168 词嵌入表'], [tex`X_{\mathrm{emb}}`, '查表所得 7,168 维输入嵌入'], ['v', '遍历词表行索引'], indexTerms.bt, indexTerms.colon],
  '展开 RGB 图像块': [[tex`\mathrm{patch}_p`, '第 p 个 14×14 RGB 图像块'], ['P_X', '展平后的像素矩阵（每行 588 维）'], indexTerms.colon],
  '加 2D 位置并拆 QKV': [['Z_{qkv}', '视觉融合 QKV 投影'], ['Q,K,V', '视觉查询、键、值'], [tex`\operatorname{RoPE}_{2D}`, '按图像二维坐标施加旋转位置编码'], indexTerms.concat],
  '视觉注意力 Softmax': [['S_{ij}', '第 n 视觉头 patch 点积分数'], ['P_n', '双向视觉注意力概率矩阵'], ['P', '单图 patch 总数']],
  '2×2 空间合并': [[tex`X_{\mathrm{vis}}`, '27 层 MoonViT 输出'], ['U', '4 个相邻 patch 拼成的 4,096 维向量'], ['g', '合并后网格位置']],
  '替换媒体占位符': [[tex`X_{\mathrm{emb}}`, '多模态序列嵌入张量'], ['Y', '已投影对齐的 7,168 维视觉特征'], [tex`\mathcal I_{\mathrm{media}}`, '媒体占位符索引集合']],
  '初始化块残差池': [[tex`B^{(0)}`, 'AttnRes 历史块快照池（初始含嵌入块）'], [tex`P^{(0)}`, '当前块内局部累积残差'], [tex`X_{\mathrm{emb}}`, '多模态输入嵌入']],
  '拼接历史块与当前块': [['V_t', '位置 t 可供深度查询的所有块集合'], ['B_{t,m}', '第 m 个已归档历史块快照'], ['P_t', '当前 12 层块内的局部累积和'], ['M', '已归档块数']],
  '对每个块做 RMSNorm': [['V_{tm}', '第 m 个候选块表示'], ['K_{tm}', '归一化后的块键向量']],
  '与可学习伪查询求点积': [['K_{tmd}', '归一化后的块表示第 d 通道'], [tex`w_{\mathrm{res}}`, '本子层可学习的深度伪查询向量'], [tex`\gamma_d`, 'AttnRes 归一化增益'], ['s_{tm}', '对第 m 个块的深度注意力分数']],
  '沿块轴归一化权重': [['s_{tm}', '各块深度打分'], [tex`\alpha_{tm}`, '第 m 个块的深度 Softmax 权重']],
  '加权聚合得到入口表示': [[tex`\alpha_{tm}`, '各块权重（和为 1）'], ['V_{tmd}', '各块原始表示'], ['h_{td}', '聚合后的单路入口向量']],
  '归档当前块快照': [['B', '历史块快照池'], ['P_t', '刚满 12 层的当前块累积和']],
  '累加到当前块残差': [['P_t', '当前块局部累积残差'], ['Y_t', '当前注意力或 MoE 子层输出']],
  '沿序列做长度 4 因果卷积': [['Z', 'Q/K/V 线性投影'], [tex`W^{(\mathrm{conv})}`, '每通道独立的长度 4 深度因果卷积核'], ['U', '卷积后局部上下文特征']],
  '施加 SiLU 并拆出 96 头': [['U', '短卷积输出'], ["X'", '拆为 96 头 × 128 维的特征']],
  'Q 与 K 的 L2 归一化': [['q_{th},k_{th}', '第 h 头的原始查询与键'], [tex`\hat q_{th},\hat k_{th}`, 'L2 单位归一化后的查询与键'], indexTerms.eps],
  '通道级对数遗忘门 g': [['F_{thd}', '低秩展开的通道遗忘 logit'], ['A_h', '头级可学习衰减率对数'], [tex`b^{(\mathrm{dt})}`, '通道级时间步偏置'], ['g_{thd}', '(-5, 0) 内的通道级对数衰减量'], indexTerms.sigma],
  '转为衰减因子与步长 β': [['g_{thd}', '平滑有界对数遗忘量 ∈ (-5, 0)'], [tex`\alpha_{thd}`, '(e⁻⁵, 1) 内的通道级遗忘门'], [tex`\beta_{th}`, '头级 Delta 更新步长'], indexTerms.sigma],
  '按通道衰减旧状态': [['S_{t-1,h}', '上一时刻 128×128 递推状态矩阵'], [tex`\alpha_{th}`, '通道级遗忘门（逐行缩放旧状态）'], [tex`\widetilde S_{th}`, '已按遗忘门衰减的旧状态矩阵']],
  '从衰减状态读出预测值': [[tex`\widetilde S_{th}`, '衰减后的旧状态矩阵'], [tex`\hat k_{th}`, '当前归一化键向量'], [tex`\hat v_{th}`, '旧记忆对当前位置值的预测向量']],
  '计算值残差（Delta）': [['v_{th}', '当前位置的真实值向量'], [tex`\hat v_{th}`, '旧记忆预测值向量'], ['e_{th}', '待写入的新信息残差（Delta）']],
  '写入外积修正得新状态': [[tex`\widetilde S_{th}`, '衰减后的旧状态矩阵'], ['S_{t-1,h}', '上一时刻状态矩阵'], [tex`\alpha_{th}`, '通道遗忘门 D=Diag(α)'], [tex`\beta_{th}`, '头级写入步长'], [tex`\hat k_{th}`, '当前归一化键向量'], ['e_{th}', '值残差向量'], ['v_{th}', '当前真实值向量'], ['S_{th}', '更新后的新状态矩阵（恒定 128×128）']],
  '用查询读出本步输出': [['S_{th}', '更新后的当前状态矩阵'], [tex`\hat q_{th}`, '当前归一化查询'], ['o_{th}', '第 h 头的 128 维线性注意力输出']],
  '逐头 RMSNorm 并乘 Sigmoid 门': [['o_{th}', 'KDA 递推输出'], ['G_{thd}', '全秩输出门控投影'], [tex`\tilde o_{thd}`, '门控调制后的输出'], indexTerms.sigma],
  '拆出 96 头无位置查询': [['Q_{th,:}', '第 h 头 192 维总查询'], [tex`Q_{\mathrm{nope}}`, '128 维内容查询'], [tex`Q_{\mathrm{tail}}`, '64 维尾查询（NoPE 无旋转）'], indexTerms.concat],
  '拆分 KV 潜变量与共享尾键': [['Z_{kva}', '576 维联合投影'], [tex`C_{kv}`, '512 维 KV 潜变量'], [tex`K_{\mathrm{shared}}`, '64 维跨头共享尾键'], indexTerms.concat],
  '拼接 96 头键与值': [['Z_{kvb}', '由 512 维潜变量展开的键值'], [tex`K_{\mathrm{nope}},V`, '每头 128 维键与值'], ['K_{th}', '拼回 192 维的完整键'], indexTerms.concat],
  '缩放与因果掩码': [['S_{h,ij}', '第 h 头点积分数'], ['M_{ij}', '下三角因果掩码（未来位置 -∞）'], ['A_{h,ij}', '缩放后分数']],
  '沿历史位置做 Softmax': [['A_{h,ij}', '掩码后分数'], ['P_{h,ij}', '因果注意力概率权重']],
  '乘输出 Sigmoid 门控': [['O_{th}', '96 个 MLA 头输出'], ['G', '全秩输出门控投影'], [tex`O_{\mathrm{gated}}`, '门控调制后送入 W_o 的特征'], indexTerms.sigma],
  '门分支双曲正切与 Sigmoid': [['G_{ij}', 'gate 投影值'], ['a_{ij}', 'SiTU 门激活（β=4.0）'], indexTerms.sigma],
  '内容分支有界压缩并相乘': [['U_{ij}', 'up 投影值'], ['u_{ij}', '经 25·tanh(U/25) 有界化的内容支'], ['F_{ij}', 'SiTU-GLU 最终激活输出']],
  'Sigmoid 独立打分': [[tex`L_{\mathrm{route}}`, '896 专家原始路由分数'], ['s_{te}', '独立 Sigmoid 亲和度'], indexTerms.sigma],
  '加分位数平衡偏置并选 Top-16': [['s_{te}', '原始 Sigmoid 分数'], ['b_e', '专家负载均衡偏置'], ['I_t', '位置 t 入选的 16 个专家编号']],
  '取原分数重归一化': [['s_{te}', '入选专家的原始分数'], ['w_{te}', '归一化后的专家混合权重（和为 1）']],
  '按专家收集潜空间行': [[tex`X_{\mathrm{lat}}`, '3,584 维潜空间输入'], ['X_e', '路由给专家 e 的 token 行'], ['I_t', '入选专家集合']],
  '潜空间加权汇合': [['w_{te}', '专家权重'], ['Y_e', '第 e 个专家潜空间输出'], [tex`Y_{\mathrm{lat}}`, '加权汇总后的 3,584 维输出']],
  '汇合路由与共享分支': [[tex`Y_{\mathrm{routed}}`, '升回 7,168 维的路由分支'], [tex`Y_{\mathrm{shared}}`, '2 个共享专家分支'], ['Y', '完整 LatentMoE 子层输出']],
  '逐元素 GELU': [['A_{ij}', '第一层投影输出'], ['F_{ij}', 'GELU 激活结果']],
  '取序列末位置': [['X', '最终归一化后的主干输出'], [tex`X_{\mathrm{last}}`, '用于预测下一词元的末位置向量']],
  '采样或贪心选下一 ID': [[tex`L_{\mathrm{vocab}}`, '163,840 个词表打分'], [tex`\tau`, '采样温度'], [tex`\mathrm{id}_{t+1}`, '新生成的下一词元编号']]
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
  const names = [...new Set((dimensions || '').match(/(?<![A-Za-z0-9])(?:P′|[BSTNPM])(?![A-Za-z0-9])/g) || [])];
  return names.filter(n => axisNames[n]).map(n => [sym(n), axisNames[n]]);
}

const groupContext = {
  ids: '分词器把原始文本切成 163,840 词表内的整数 ID。',
  lookup: '按整数 ID 读取独立词嵌入表，得到 7,168 维向量。',
  vpatch: 'MoonViT-V2 将图像切为 14×14 小块并线性投影至 1,024 维。',
  vit: '27 层视觉编码器在图像 patch 间执行带 2D RoPE 的全局注意力与前馈。',
  vmerge: 'PatchMergerMLPV2 将 2×2 相邻视觉特征合并并通过两层 MLP 对齐至 7,168 维。',
  merge: '把对齐后的视觉向量写入媒体占位符位置。',
  resInit: '将初始嵌入写入 Block AttnRes 历史块池，作为深度注意力的第 0 个锚点。',
  attnres: '对历史已归档块与当前块累积和做深度 Softmax 加权读出，再经前置 RMSNorm。',
  resArchive: '每逢 12 层边界，将当前块累积和归档为历史块快照并清空局部累加器。',
  resUpdate: '把当前注意力或 MoE 子层输出累加到当前块前缀和上。',
  kdaQkv: '投影 Q、K、V 并分别施加长度 4 的因果短卷积与 SiLU，随后对 Q/K 做 L2 归一化。',
  kdaGate: '生成通道级低秩遗忘门 α 与头级写入步长 β，控制恒定状态矩阵的擦除与写入。',
  kdaRec: '以广义 Householder Delta Rule 更新每层恒定的 96×128×128 状态矩阵并读出输出。',
  kdaOut: '经逐头 RMSNorm 与全秩 Sigmoid 输出门控过滤，再投影回 7,168 维。',
  mlaQ: '将输入经 1,536 维低秩瓶颈展开为 96 个 192 维无位置编码（NoPE）查询头。',
  mlaKv: '将输入压缩为 512 维 KV 潜变量 + 64 维共享尾键（大幅降低 KV 显存），再按需展开。',
  mlaAttn: '在 1M 因果窗口上执行全局缩放点积注意力，提供跨长距离的全局检索能力。',
  mlaOut: '将 96 头输出乘以全秩 Sigmoid 门控，再通过 W_o 回投至 7,168 维。',
  denseMlp: '仅 L00 使用的 33,792 维稠密 SiTU-GLU 前馈网络。',
  moeRoute: '以 FP32 线性打分 + Sigmoid + 无辅助损失偏置校正，从 896 专家中选出 Top-16。',
  moeDown: 'Stable LatentMoE 先把 7,168 维压缩至 3,584 维潜空间，降低专家参数与通信成本。',
  moeExperts: '16 个被选中的专家在 3,584 维潜空间并行执行 SiTU-GLU 并按路由权重汇总。',
  moeUp: '对潜空间汇合结果执行 RMSNorm，再升维映射回 7,168 维隐藏空间。',
  moeShared: '2 个共享专家（融合中间维 6,144）在全维度上处理每个 token。',
  moeJoin: '将升维后的路由分支与共享专家分支相加，形成完整前馈输出。',
  outRead: '93 层结束后做最终一次深度 AttnRes 聚合、RMSNorm，并取出序列末位置。',
  logits: '将 7,168 维末位置向量投影为 163,840 个词表候选分数。',
  sample: '根据温度参数采样或贪心选取下一个 token 编号。'
};
