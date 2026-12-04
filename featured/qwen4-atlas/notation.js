// Unified symbol glossary and group descriptions for Qwen4-35B-A3B.
const axisNames = {
  B: '批次中的序列条数',
  S: '单条序列的 token 长度（原生上限 1,048,576）',
  T: '当前前向参与计算的 token 总行数',
  N: '分配给当前专家（或全序列）的 token 行数',
  P: '图像/视频的 2×16×16 时空 patch 总数',
  'P′': '2×2 空间合并后的视觉 token 数'
};

const factorNames = {
  X: '经 4 路 Gated Residual 混合读出后的单路子层输入（2,048 维）',
  H: '4 路并行残差流张量（4 × 2,048 = 8,192 维）',
  Hnorm: '经分组零中心 RMSNorm 后的 4 路流（8,192 维）',
  Xvis: '视觉块当前 patch 特征（1,152 维）',
  Xvn: '视觉 LayerNorm 后的 patch 特征（1,152 维）',
  patch: '展平后的 2×16×16 RGB 时空像素块（1,536 维）',
  Wpatch: '3D 卷积时空块投影权重（1,536 × 1,152）',
  Wqkv: '视觉 Q/K/V 融合投影权重（1,152 × 3,456）',
  QKV: '融合投影得到的视觉 Q/K/V（3 × 1,152）',
  Qh: '第 n 个视觉头施加轴向 2D RoPE 后的查询（72 维）',
  'Khᵀ': '第 n 个视觉头施加轴向 2D RoPE 后的键转置（72 维）',
  'softmax(S/√72)': '第 n 个视觉头的双向注意力概率矩阵',
  Vh: '第 n 个视觉头的值矩阵（72 维）',
  Oh: '第 n 个视觉头加权读取输出（72 维）',
  'concat(Oh)': '16 个视觉头拼接后的 1,152 维输出',
  Wo: '注意力输出回投权重',
  U: '合并特征或 SwiGLU 上分支特征矩阵',
  W1: '第一层 / gate 分支投影权重',
  W2: '第二层 / down 分支投影权重',
  W3: 'up 分支投影权重',
  A: '第一层线性输出',
  F: '非线性激活后的中间特征矩阵',
  Y: '当前子块最终输出（2,048 维）',
  WinjHC: '4 路残差写回标量门线性权重（8,192 × 4）',
  Jhc: '4 路标量写回门原始 logit',
  Eple: '第 2 层（L01）16 头哈希查表拼接的 2,048 维 N-gram 嵌入',
  WkPle: 'PLE 4 路键投影权重（2,048 × 8,192）',
  WvPle: 'PLE 共享值投影权重（2,048 × 2,048）',
  KpleRaw: '未归一化的 4 路 PLE 键（8,192 维）',
  Vple: '4 路流共享的 2,048 维 PLE 值向量',
  WqkvGDN: 'Gated DeltaNet 融合 QKV 投影权重（2,048 × 8,192）',
  QKVgdn: '短卷积前的融合 Q(2,048)/K(2,048)/V(4,096) 张量',
  WbGDN: '32 个 V 头写入步长 β 投影权重（2,048 × 32）',
  B: '32 个 V 头的步长 logit',
  WaGDN: '32 个 V 头标量遗忘门投影权重（2,048 × 32）',
  Agate: '32 个 V 头的衰减门 logit',
  WzGDN: 'DeltaNet 输出门控投影权重（2,048 × 4,096）',
  Zgate: '32 × 128 维 Sigmoid 输出门控张量',
  Og: '经 Sigmoid 门控调制后的 4,096 维注意力输出',
  WqQSA: 'QSA 查询 Q 与输出门 G 联合投影权重（2,048 × 8,192）',
  QG: '16 × 256 维查询与 16 × 256 维输出门联合张量',
  WkQSA: 'QSA 2 头键投影权重（2,048 × 512）',
  WvQSA: 'QSA 2 头值投影权重（2,048 × 512）',
  K0: '未归一化的 2 头键（512 维）',
  V0: '2 头值矩阵（2 × 256 维）',
  Widx: '稀疏索引器 4Q+1K MQA 投影权重（2,048 × 640）',
  QKidx: '索引器 4 头查询（512 维）与 1 头键（128 维）联合张量',
  Qrot: '经 QK-Norm 与前 64 维部分 M-RoPE 的 16 头查询（256 维）',
  'Krotᵀ': '经 QK-Norm 与前 64 维部分 M-RoPE 的 2 头键转置（256 维）',
  S: '查询与键的点积注意力分数',
  P: '经稀疏因果 Softmax 的注意力概率权重',
  O: '加权读取的值输出（16 × 256 维）',
  Wrouter: '256 个路由专家的线性打分权重（2,048 × 256）',
  Lroute: '每个 token 对 256 个专家的原始路由打分',
  Xe: '分配给专家 e 的 2,048 维 token 行',
  Ye: '专家 e 的 2,048 维 SwiGLU 输出',
  WshGate: '共享专家标量门控权重（2,048 × 1）',
  Lsh: '每个 token 的共享专家门控 logit',
  Xlast: '末位置经终末 4 路坍缩后的 2,048 维向量',
  'Wlmᵀ': '非绑定词表输出头转置权重（2,048 × 248,320）',
  logits: '248,320 个候选词元打分'
};

const indexTerms = {
  bt: [tex`b,t`, 'b 为批内序列号，t 为 token 位置'],
  t: ['t', '当前 token 在序列中的位置'],
  td: [tex`t,d`, 't 为 token 位置，d 为隐藏维度通道'],
  ij: [tex`i,j`, 'i 为矩阵行索引，j 为列索引'],
  eps: [tex`\varepsilon`, '防止除零的极小稳定常数（10⁻⁶）'],
  sigma: [tex`\sigma`, 'Sigmoid 函数 1/(1+e⁻ˣ)'],
  concat: [tex`\Vert`, '沿特征轴拼接张量'],
  colon: [':', '取该轴全部分量']
};

const localTerms = {
  '编码输入序列': [['s_b', '批内第 b 条输入文本'], [tex`\operatorname{tokenize}`, '切分为词元编号'], [tex`\mathrm{id}_{bt}`, '0 至 248,319 的整数词表编号'], indexTerms.bt],
  '按行读取词嵌入': [[tex`\mathrm{id}_{bt}`, '当前位置词表编号'], [tex`E_{\mathrm{tok}}`, '248,320 × 2,048 非绑定词嵌入表'], [tex`X_{\mathrm{emb}}`, '查表所得 2,048 维输入嵌入'], ['v', '遍历词表行索引'], indexTerms.bt, indexTerms.colon],
  '展开 2×16×16 时空块': [[tex`\mathrm{tube}_p`, '第 p 个 2×16×16 RGB 时空像素块'], ['P_X', '展平后的像素矩阵（每行 1,536 维）'], indexTerms.colon],
  '双线性插值 2D 位置嵌入': [[tex`X_{\mathrm{vis}}`, '1,152 维视觉 patch 特征'], [tex`E_{\mathrm{pos}}`, '48×48（2,304）可学习 2D 位置网格'], [tex`\alpha_{pq}`, '双线性插值 4 邻点权重']],
  '求均值与方差': [[tex`X_{\mathrm{vis}}`, '当前视觉块输入'], [tex`\mu_p`, '第 p 个 patch 的通道均值'], [tex`\sigma_p^2`, '第 p 个 patch 的通道方差']],
  '标准化并施加仿射缩放': [[tex`X_{\mathrm{vis,norm}}`, 'LayerNorm 输出'], [tex`\gamma_j,\beta_j`, '可学习缩放与偏置'], indexTerms.eps],
  '拆分 QKV 并施加轴向 2D RoPE': [['Z_{qkv}', '视觉融合 QKV 投影'], ['Q,K,V', '16 头 × 72 维视觉查询、键、值'], [tex`\operatorname{RoPE}_{2\mathrm{D}}^{\mathrm{axial}}`, '沿高宽双轴分别旋转（全 72 维）'], indexTerms.concat],
  '视觉注意力 Softmax': [['S_{ij}', '第 n 视觉头 patch 点积分数'], ['P_n', '双向视觉注意力概率矩阵'], ['P', '当前图像/视频 patch 总数']],
  '2×2 空间合并': [[tex`X_{\mathrm{vis}}`, '27 层 ViT 输出'], ['U', '4 个相邻 patch 拼成的 4,608 维向量'], ['g', '合并后网格位置']],
  '替换图像与视频占位符': [[tex`X_{\mathrm{emb}}`, '多模态序列嵌入张量'], ['Y', '已投影对齐的 2,048 维视觉特征'], [tex`\mathcal I_{\mathrm{img}},\mathcal I_{\mathrm{vid}}`, '图像/视频占位符索引集合']],
  '计算 32 组逆频率与 T/H/W 相位': [[tex`\omega_k`, '基频 10⁷ 下的第 k 对旋转逆频率'], [tex`p^{(a)}_t`, '时间 T、高度 H、宽度 W 三轴坐标'], [tex`\theta^{(a)}_{tk}`, '三轴对应旋转相位角']],
  '按 [11, 11, 10] 交错重组频谱': [[tex`\Phi_{t,k}`, '重组后的 64 维部分 M-RoPE 旋转角'], [tex`\theta^{(T)},\theta^{(H)},\theta^{(W)}`, 'T/H/W 三轴相位']],
  '复制为 4 路并行残差流': [[tex`X_{\mathrm{emb}}`, '2,048 维多模态输入嵌入'], [tex`H^{(0)}`, '4 路 × 2,048 = 8,192 维初始残差流'], indexTerms.concat],
  '低秩 SiLU 缩放降维': [[tex`\widehat H`, '分组 RMSNorm 后的 4 路流'], [tex`W_{\mathrm{down}}^{\mathrm{hc}}`, '8,192 → 256 混合降维矩阵'], [tex`Z_{\mathrm{hc}}`, '256 维低秩混合瓶颈表示']],
  'Sigmoid 激活为 4 路逐通道门': [[tex`Z_{\mathrm{hc}}`, '256 维瓶颈特征'], [tex`W_{\mathrm{up}}^{\mathrm{hc}}`, '256 → 8,192 升维矩阵'], [tex`M_{\mathrm{hc}}`, '4 路 × 2,048 维逐通道读出门'], indexTerms.sigma],
  '按 4 路加权均值读出子层输入': [[tex`M_{\mathrm{hc}}`, '4 路逐通道门控权重'], [tex`\widehat H`, '归一化后的 4 路流'], ['X', '汇总得到的 2,048 维子层输入']],
  '生成 4 路标量写回门': [[tex`J_{\mathrm{hc}}`, '4 路写回门线性 logit'], ['g_{tc}', '每路流的 (0, 2) 标量注入权重'], indexTerms.sigma],
  '按标量门注回 4 路残差流': [['H', '写入前的 4 路残差总线'], ['g_{tc}', '第 c 路流的标量注入门'], ['Y', '当前注意力或 MoE 子层输出'], ["H'", '更新后的 4 路残差流']],
  '段内提取 2-gram 与 3-gram 窗口': [[tex`\mathrm{id}_{t-k}`, '前移 k 步的原始词表编号'], ['s_t', '当前段起始位置（上一个 eos 之后）'], [tex`\mathrm{id}_{\mathrm{eos}}`, '段界填充编号（248,044）'], [tex`\tilde{\mathrm{id}}_{t,k}`, '跨段隔离后的窗口 ID']],
  '16 头 SplitMix64 素数哈希': [['m_k', 'SplitMix64 生成的 63 位奇数乘子'], ['p_r', '第 r 头的 10⁷ 级素数词表长度'], [tex`\mathrm{off}_r`, '第 r 头在拼接大表中的起始偏移'], [tex`\mathrm{idx}_{tr}`, '第 r 个哈希头查表索引']],
  '查 20.48B 哈希词表并拼接 16 头': [[tex`E_{\mathrm{ngram}}`, '160,003,584 × 128 维 N-gram 词表（20.48B）'], [tex`E_{\mathrm{ple}}`, '16 头 × 128 维拼接后的 2,048 维词组嵌入']],
  '计算各路缩放点积': [[tex`K_{\mathrm{ple}}`, '分组归一化后的 4 路 PLE 键'], [tex`Q_{\mathrm{ple}}`, '分组归一化后的 4 路隐藏查询'], ['u_{tc}', '第 c 路流对当前 N-gram 的匹配分']],
  '有符号开方压缩与 Sigmoid 门控': [['u_{tc}', '原始缩放点积'], [tex`\tilde u_{tc}`, 'Signed-sqrt 压缩后的门控 logit'], [tex`V_{\mathrm{ple}}`, '共享 2,048 维词组值'], ['G_{tc,:}', '门控过滤后的 4 路词组特征'], indexTerms.sigma],
  '长度 4 膨胀因果卷积 (d=3) 与 SiLU': [['G', '门控后的 4 路 PLE 特征'], [tex`W^{(\mathrm{ple})}`, '长度 4、膨胀率 3 的深度因果卷积核'], ['C', '膨胀卷积提取的局部词组上下文']],
  '残差叠加并写入 4 路总线': [[tex`Y_{\mathrm{ple}}`, '门控特征与膨胀卷积残差和'], ['H', 'L01（第 2 层）的 4 路残差流']],
  '沿序列做长度 4 因果卷积并加 SiLU': [[tex`Z_{qkv}^{\mathrm{gdn}}`, '融合 Q/K/V 线性投影（8,192 维）'], [tex`W^{(\mathrm{conv})}`, '每通道独立的长度 4 深度因果卷积核'], ['U', '短卷积 + SiLU 输出']],
  '拆分为 16 QK 头与 32 V 头': [['Q,K', '16 个 128 维查询/键头'], ['V', '32 个 128 维值头（2× 分组值注意力）']],
  'Q/K 分组复用、L2 归一化与缩放': [['q,k', '原始 16 头查询与键'], [tex`\hat k_{th}`, '复用至 32 头并 L2 归一化的键'], [tex`\tilde q_{th}`, 'L2 归一化并除以 √128 的查询'], indexTerms.eps],
  '计算头级对数衰减量 g': [[tex`A_{\log,h}`, '第 h 个 V 头可学习衰减率对数'], [tex`(A_g)_{th}`, '衰减门线性投影'], [tex`b_{\mathrm{dt},h}`, '时间步偏置'], ['g_{th}', '非正头级对数衰减量']],
  '转为标量衰减因子 α 与步长 β': [['g_{th}', '头级对数衰减量 ≤ 0'], [tex`\alpha_{th}`, '(0, 1] 内的头级标量遗忘门'], [tex`\beta_{th}`, '(0, 1) 内的头级 Delta 更新步长'], indexTerms.sigma],
  '按头级标量衰减旧状态': [['S_{t-1,h}', '上一时刻 128×128 FP32 状态矩阵'], [tex`\alpha_{th}`, '头级标量遗忘门 exp(g)'], [tex`\widetilde S_{th}`, '衰减后的旧状态矩阵']],
  '从衰减状态读出预测值': [[tex`\widetilde S_{th}`, '衰减后的旧状态矩阵'], [tex`\hat k_{th}`, '当前归一化键向量'], [tex`\hat v_{th}`, '旧记忆对当前值的预测']],
  '计算步长缩放值残差': [['v_{th}', '当前真实值向量'], [tex`\hat v_{th}`, '旧记忆预测值'], [tex`\beta_{th}`, '头级写入步长'], [tex`\delta_{th}`, '缩放后的 Delta 修正向量']],
  '外积修正得新 FP32 状态': [[tex`\widetilde S_{th}`, '衰减后的旧状态'], ['S_{t-1,h}', '上一时刻状态矩阵'], [tex`\alpha_{th}`, '头级标量遗忘门'], [tex`\beta_{th}`, '写入步长'], [tex`\hat k_{th}`, '归一化键'], [tex`\delta_{th}`, '步长缩放残差'], ['v_{th}', '当前真实值'], ['S_{th}', '更新后的 FP32 状态（每层 2.0 MiB）']],
  '用缩放查询读出本步输出': [['S_{th}', '当前最新状态矩阵'], [tex`\tilde q_{th}`, '归一化并缩放后的查询'], ['o_{th}', '第 h 个 V 头的 128 维输出']],
  '逐头 RMSNorm 与 Sigmoid 门控': [['o_{th}', 'DeltaNet 递推输出'], ['Z_g', '4,096 维输出门控投影'], [tex`\tilde o_{thd}`, 'RMSNorm 后乘 Sigmoid 门控的输出'], indexTerms.sigma],
  '拆分查询 Q 与输出门 G': [['Z_{qg}', '8,192 维联合投影'], ['Q_{th}', '第 h 头 256 维查询'], ['G_{th}', '第 h 头 256 维输出门 logit'], indexTerms.concat],
  '对 16 个 Q 头与 2 个 K 头做 RMSNorm': [['Q_{th},(K_0)_{tg}', '原始查询与键'], [tex`\hat q_{th},\hat k_{tg}`, '逐头 256 维零中心 RMSNorm 输出']],
  '仅旋转前 64 维（后 192 维保持 NoPE）': [[tex`\operatorname{RoPE}_{64}`, '前 64 维 3D 交错 M-RoPE 旋转'], [tex`\widetilde Q,\widetilde K`, '部分旋转后的查询与键'], indexTerms.concat],
  '拆分 4 Q 头与 1 共享 K 头': [[tex`Z_{qk}^{\mathrm{idx}}`, '索引器 640 维联合投影'], [tex`\tilde q^{\mathrm{idx}}_{th}`, '4 个 128 维索引查询头（含前 64 维 M-RoPE）'], [tex`K^{\mathrm{idx}}`, '单共享 128 维索引键']],
  '每 4 token 均值池化并加块首 M-RoPE': [[tex`\bar k_b`, '第 b 个 4-token 块的均值压缩键'], [tex`\mathrm{pos}_{4b}`, '该压缩块首个 token 的 3D 位置'], [tex`\tilde k^{\mathrm{idx}}_b`, '归一化并旋转后的块索引键']],
  '4 头 ReLU 点积求和得块相关度': [[tex`\tilde q^{\mathrm{idx}}_{th}`, '4 个索引查询头'], [tex`\tilde k^{\mathrm{idx}}_b`, '第 b 个 4-token 压缩块键'], ['s_{t,b}', '位置 t 对历史块 b 的稀疏相关度']],
  '因果精选 Top-512 块并拼当前尾块': [['s_{t,:}', '所有合法历史完整块的得分'], [tex`\mathcal I_{\mathrm{tail}}(t)`, '当前未满 4 token 的尾块内历史槽位'], [tex`\mathcal I_t`, '最终送入稀疏注意力的 KV 索引集合（≤ 2,051）']],
  '缩放并屏蔽非 Top-K 位置': [['S_{h,ij}', '第 h 头点积分数'], [tex`\mathcal I_i`, '索引器为位置 i 选出的稀疏 KV 索引集'], ['A_{h,ij}', '稀疏因果掩码后分数']],
  '在稀疏集合上做 FP32 Softmax': [['A_{h,ij}', '掩码后稀疏分数'], ['P_{h,ij}', '仅在稀疏集合 I_i 上归一化的注意力权重']],
  '乘 Sigmoid 输出门控': [['O_{th}', '16 个 QSA 头输出'], ['G', '4,096 维输出门控投影'], [tex`O_{\mathrm{gated}}`, '门控调制后送入 W_o 的特征'], indexTerms.sigma],
  'FP32 Softmax 概率分布': [[tex`L_{\mathrm{route}}`, '256 专家原始路由分数'], ['p_{te}', 'FP32 Softmax 路由概率']],
  '选 Top-8 并重归一化权重': [['p_{t,:}', '256 专家概率分布'], ['I_t', '位置 t 入选的 8 个专家编号'], ['w_{te}', 'Top-8 重归一化混合权重（和为 1）']],
  '按专家收集 token 行': [['X', '2,048 维 MoE 输入'], ['X_e', '路由给专家 e 的 token 子批'], ['I_t', '入选专家集合']],
  'SwiGLU 门控激活': [['G_{ij}', 'gate 分支输出'], ['U_{ij}', 'up 分支输出'], ['F_{ij}', 'SiLU(G) ⊙ U 激活结果']],
  '加权汇总 8 个专家输出': [['w_{te}', '重归一化路由权重'], ['Y_e', '第 e 个路由专家输出'], [tex`Y_{\mathrm{routed}}`, '8 专家加权和']],
  '施加共享专家 Sigmoid 标量门': [[tex`l_{\mathrm{sh}}`, '共享专家标量门 logit'], [tex`Y^{\mathrm{raw}}`, '共享 SwiGLU 原始输出'], [tex`Y_{\mathrm{shared}}`, '标量门控后的共享专家输出'], indexTerms.sigma],
  '汇合路由与共享分支': [[tex`Y_{\mathrm{routed}}`, '8 个路由专家汇总输出'], [tex`Y_{\mathrm{shared}}`, '1 个门控共享专家输出'], ['Y', '完整 Sparse MoE 子层输出']],
  '取序列末位置': [['X', '终末 4 路坍缩后的单路 2,048 维输出'], [tex`X_{\mathrm{last}}`, '用于预测下一词元的末位置向量']],
  '采样或贪心选下一 ID': [[tex`L_{\mathrm{vocab}}`, '248,320 个词表打分'], [tex`\tau`, '采样温度'], [tex`\mathrm{id}_{t+1}`, '新生成的下一词元编号']],
  '拼接主干表示与偏移词嵌入': [[tex`h^{\mathrm{main}}_t`, '主干末层输出向量'], [tex`E_{\mathrm{tok}}`, '复用主干词嵌入表'], [tex`H^{\mathrm{mtp}}_t`, '送入 1 层全注意力 MTP 块的融合表示'], indexTerms.concat],
  '共享 LM Head 输出多步草稿分布': [[tex`H^{\mathrm{mtp,out}}_t`, '1 层全注意力 MTP 块输出'], [tex`W_{\mathrm{lm}}^{\top}`, '共享词表输出头权重'], [tex`L^{\mathrm{mtp}}_{t+2}`, '前瞻草稿 token 的词表打分']]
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
      [out, '零中心 RMSNorm 归一化后的输出'],
      [step.normGrouped ? tex`\nu_{tc}` : tex`\nu_t`, step.normGrouped ? '第 c 路流内 2,048 个通道的均方根' : '该行全部通道的均方根'],
      [tex`w_d`, '零初始化缩放偏移（有效增益 1 + w_d）'],
      indexTerms.eps
    ];
  }
  return localTerms[step.name] || [];
}

function shapeTerms(step) {
  const dimensions = step.factors ? [step.factors[1], step.factors[2], step.factors[4]].join(' ') : step.shape;
  const names = [...new Set((dimensions || '').match(/(?<![A-Za-z0-9])(?:P′|[BSTNP])(?![A-Za-z0-9])/g) || [])];
  return names.filter(n => axisNames[n]).map(n => [sym(n), axisNames[n]]);
}

const groupContext = {
  ids: '分词器将输入文本映射为 248,320 词表内的整数 ID，原始 ID 同时留作第 2 层 N-gram PLE 查表键。',
  lookup: '按整数 ID 查独立词嵌入表得到 2,048 维向量（不与 LM Head 绑定）。',
  vpatch: '2×16×16 3D 卷积切块映射至 1,152 维，并叠加双线性插值的 48×48 2D 位置嵌入。',
  vit: '27 层原生 ViT 使用 16 头（d=72）全向注意力与轴向 2D RoPE，后接 4,304 维 GELU-tanh MLP。',
  vmerge: 'PatchMerger 先对单 patch 做 LayerNorm，再合并 2×2 邻块为 4,608 维并经两层 MLP 对齐至 2,048 维。',
  merge: '把对齐后的图像/视频特征通过 masked_scatter 写入序列中的媒体占位符位置。',
  mrope: '按 [11, 11, 10] 交错生成前 64 维部分 3D M-RoPE 频率（rope_theta = 10⁷），其余 192 维保持 NoPE。',
  hcExpand: '将 2,048 维嵌入沿通道维复制 4 份，构造贯穿全 40 层的 4 路并行残差总线（8,192 维）。',
  hcRead: '对 4 路流做分组零中心 RMSNorm，经 256 维低秩瓶颈生成逐通道读出门均值输出 X，并预测 4 路 2σ 写回门。',
  hcWrite: '将注意力或 MoE 子层输出按各自 2σ 标量权重注回 4 路并行残差流。',
  pleHash: '仅在 L01（1-based 第 2 层）执行：用 16 个素数哈希头检索 2-gram/3-gram 词表（20.48B，支持主机内存卸载）。',
  pleInject: '将 2,048 维词组嵌入投影为 4 路键与 1 路共享值，经有符号开方门控与膨胀卷积（k=4, d=3）注入 4 路流。',
  gdnQkv: '联合投影 8,192 维 Q/K/V，统一经长度 4 因果短卷积与 SiLU，将 16 个 Q/K 头 2× 复用到 32 个 V 头并做 L2 归一化。',
  gdnGate: '为 32 个 V 头生成头级标量遗忘门 α = exp(−e^{A_log}·softplus(a+b_dt)) 与 Delta 写入步长 β = σ(b)。',
  gdnRec: '在 FP32 中按 Gated Delta Rule 更新每层恒定 2.0 MiB 状态矩阵（32×128×128），解码复杂度 O(1)。',
  gdnOut: '对 32 个 V 头输出执行逐头 RMSNorm 并乘 Sigmoid 门控，再经 W_o 回投至 2,048 维。',
  qsaQkv: '一次投影 16 头 Q 与 4,096 维输出门 G，配 2 头 GQA KV、逐头 QK-Norm 与前 64 维 3D M-RoPE。',
  qsaIndex: '4:1 MQA 索引器把历史键每 4 token 均值压缩为 1 块，用 4 头 ReLU 求和打分并精选 Top-512 块（2,048 tok + 尾块）。',
  qsaAttn: '16:2 GQA 仅在索引器选出的稀疏集合（≤ 2,051 位置）上执行缩放点积与 Softmax，长文计算量封顶。',
  qsaOut: '将 16 头输出乘以全秩 Sigmoid 输出门控，再通过 W_o 回投至 2,048 维。',
  moeRoute: '线性打分至 256 维后在 FP32 做 Softmax 归一化，选出 Top-8 专家并重归一化权重和为 1。',
  moeExperts: '8 个入选 SwiGLU 专家（中间维 512）并行计算并按路由权重加权汇总回 2,048 维。',
  moeShared: '1 个共享 SwiGLU 专家（中间维 512）处理全部 token，输出再乘标量 Sigmoid 门控。',
  moeJoin: '把 8 路路由专家输出与门控共享专家输出相加，构成完整 MoE 子层输出。',
  outCollapse: '40 层结束后由终末 hyper_connection_mixer 将 4 路流加权均值坍缩回单路 2,048 维并取末位置。',
  logits: '将 2,048 维末位置向量投影为 248,320 个词表候选分数。',
  sample: '根据采样温度与 top-p/top-k 参数选取下一个 token 编号。',
  mtp: '约 2B 参数的 1 层全注意力混合 MTP 头，复用主干词嵌入并在推理引擎中支持多步推测解码。'
};
