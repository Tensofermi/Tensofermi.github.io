// Kimi K3 formula lessons — grounded directly in moonshotai/Kimi-K3 modeling_kimi_linear.py & modeling_kimi_k3.py.
const lessons = {
  '编码输入序列': tex`\mathrm{id}_{bt}=\operatorname{tokenize}(s_b)_t`,
  '按行读取词嵌入': [
    tex`(X_{\mathrm{emb}})_{bt,:}=(E_{\mathrm{tok}})_{\mathrm{id}_{bt},:}`,
    tex`(X_{\mathrm{emb}})_{btd}=\sum_{v=0}^{163839}\mathbf{1}[\mathrm{id}_{bt}=v]\,(E_{\mathrm{tok}})_{vd}`
  ],
  '展开 RGB 图像块': tex`(P_X)_{p,:}=\operatorname{vec}\bigl(\mathrm{patch}_p\bigr)\in\mathbb R^{588}`,
  '加 2D 位置并拆 QKV': [
    tex`[Q\,\Vert\,K\,\Vert\,V]=Z_{qkv}`,
    tex`\widetilde Q_n=\operatorname{RoPE}_{2D}(Q_n),\quad \widetilde K_n=\operatorname{RoPE}_{2D}(K_n)`
  ],
  '视觉注意力 Softmax': tex`(P_n)_{ij}=\frac{\exp(S_{ij}/\sqrt{128})}{\sum_{u=1}^{P}\exp(S_{iu}/\sqrt{128})}`,
  '2×2 空间合并': tex`U_{g,:}=\operatorname{concat}_{u\in\mathcal N_{2\times2}(g)}(X_{\mathrm{vis}})_{u,:}`,
  '视觉块 GELU': tex`F_{ij}=\frac{A_{ij}}{2}\left(1+\operatorname{erf}\frac{A_{ij}}{\sqrt2}\right)`,
  '替换媒体占位符': tex`(X_{\mathrm{emb}})_{i_p,:}\leftarrow Y_{p,:},\quad i_p\in\mathcal I_{\mathrm{media}}`,
  '初始化块残差池': [
    tex`B^{(0)}=[\,X_{\mathrm{emb}}\,]`,
    tex`P^{(0)}=X_{\mathrm{emb}}`
  ],

  // Block AttnRes (_apply_attn_res)
  '拼接历史块与当前块': tex`V_t=[\,B_{t,0},\,\ldots,\,B_{t,M-1},\,P_t\,]\in\mathbb R^{(M+1)\times 7168}`,
  '归一化各块并打分': [
    lineStep('对每个块做 RMSNorm', tex`K_{tm}=\operatorname{RMSNorm}(V_{tm})`, '[M+1, 7168] → [M+1, 7168]', '把历史块和当前块累积和都归一化到同一尺度，再做深度打分。'),
    lineStep('与可学习伪查询求点积', tex`s_{tm}=\sum_{d=1}^{7168}\bigl(\gamma_d (w_{\mathrm{res}})_d\bigr) K_{tmd}`, '[M+1, 7168] → [M+1]', '每个子层入口拥有独立的深度查询向量 w_res，决定回看哪些早期块。')
  ],
  '深度 Softmax 加权读出': [
    lineStep('沿块轴归一化权重', tex`\alpha_{tm}=\frac{\exp(s_{tm})}{\sum_{u=0}^{M}\exp(s_{tu})}`, '[M+1] → [M+1]', '权重非负且和为 1，按内容动态分配给初始嵌入、历史块与当前块。'),
    lineStep('加权聚合得到入口表示', tex`h_{td}=\sum_{m=0}^{M}\alpha_{tm}\,V_{tmd}`, '[M+1] × [M+1, 7168] → [7168]', '将选出的各层块表示融合成当前子层的单路输入 h。')
  ],
  '归档当前块快照': tex`B'\leftarrow[\,B\,;\,P_t\,],\qquad P_t\leftarrow \mathbf 0`,
  '累加到当前块残差': tex`P'_t=P_t+Y_t`,

  // Kimi Delta Attention (KDA)
  '因果短卷积与 SiLU': [
    lineStep('沿序列做长度 4 因果卷积', tex`U_{tc}=\sum_{\delta=0}^{3} W^{(\mathrm{conv})}_{c,\delta}\,Z_{t-\delta,c}`, '[T, 12288] → [T, 12288]', '每个通道独立卷积最近 4 个 token，赋予 KDA 精细的局部位置感。'),
    lineStep('施加 SiLU 并拆出 96 头', tex`X'_{thd}=\operatorname{SiLU}(U_{t,128h+d})`, '[T, 12288] → [T, 96, 128]', 'Q、K、V 各自独立通过短卷积与 SiLU，再拆分为 96 个 128 维头。')
  ],
  'Q 与 K 的 L2 归一化': tex`\hat q_{th}=\frac{q_{th}}{\|q_{th}\|_2+\varepsilon},\qquad \hat k_{th}=\frac{k_{th}}{\|k_{th}\|_2+\varepsilon}`,
  '通道遗忘门与更新步长': [
    lineStep('通道级对数遗忘门 g', tex`g_{thd}=-5\,\sigma\!\bigl(\exp(A_h)\,(F_{thd}+b^{(\mathrm{dt})}_{hd})\bigr)`, '[T, 96, 128]', '对应 fla 核函数 fused_kda_gate（lower_bound=-5.0）的平滑有界实现，将对数衰减量严格约束在 (-5, 0) 内。'),
    lineStep('转为衰减因子与步长 β', tex`\alpha_{thd}=\exp(g_{thd}),\qquad \beta_{th}=\sigma(b_{th})`, 'α:[96,128], β:[96]', 'α ∈ (e⁻⁵, 1) 控制旧记忆按通道衰减，β ∈ (0, 1) 控制当前键值对写入强度。')
  ],
  'Delta Rule 状态递推': [
    lineStep('按通道衰减旧状态', tex`\widetilde S_{th}=\operatorname{Diag}(\alpha_{th})\,S_{t-1,h}`, '[128, 128] → [128, 128]', '先按通道遗忘门 α 逐行衰减旧状态矩阵（注意顺序：先衰减 D，再在后续步骤做 Householder 擦除 R，即 R·D·S_{t-1}）。'),
    lineStep('从衰减状态读出预测值', tex`\hat v_{th}=\widetilde S_{th}^{\top}\hat k_{th}`, '[128, 128] × [128] → [128]', '用当前归一化键查询衰减后的旧状态，得到旧记忆对当前值的预测。'),
    lineStep('计算值残差（Delta）', tex`e_{th}=v_{th}-\hat v_{th}`, '[128] − [128] → [128]', '当前真实值减去旧记忆预测值，只把“还没记住的差值”写回状态。'),
    lineStep('写入外积修正得新状态', [
      tex`S_{th}=\widetilde S_{th}+\beta_{th}\hat k_{th}e_{th}^{\top}`,
      tex`S_{th}=\bigl(I-\beta_{th}\hat k_{th}\hat k_{th}^{\top}\bigr)\operatorname{Diag}(\alpha_{th})S_{t-1,h}+\beta_{th}\hat k_{th}v_{th}^{\top}`
    ], '恒定 [96, 128, 128] / 层', '将 e_{th} 代入即得 Kimi K3 技术报告公式 (1)：先由 D=Diag(α) 衰减旧状态，再由 R=I−βkkᵀ 沿键方向擦除并写入新值。'),
    lineStep('用查询读出本步输出', tex`o_{th}=S_{th}^{\top}\hat q_{th}`, '[128, 128] × [128] → [128]', '单步解码 O(1) 复杂度，状态显存与序列长度无关。')
  ],
  '门控归一化输出': [
    lineStep('逐头 RMSNorm 并乘 Sigmoid 门', tex`\tilde o_{thd}=\operatorname{RMSNorm}(o_{th})_d\cdot\sigma(G_{thd})`, '[T, 96, 128] → [T, 12288]', '全秩门控 g_proj 动态过滤各头输出通道，再拼回 12,288 维。')
  ],

  // Gated NoPE MLA
  '拆出 96 头无位置查询': tex`Q_{th,:}=[\,Q_{\mathrm{nope},th}\ \Vert\ Q_{\mathrm{tail},th}\,]\in\mathbb R^{192}`,
  '拆分 KV 潜变量与共享尾键': tex`[\,C_{kv}\ \Vert\ K_{\mathrm{shared}}\,]=Z_{kva},\qquad C_{kv}\in\mathbb R^{512},\ K_{\mathrm{shared}}\in\mathbb R^{64}`,
  '拼接 96 头键与值': [
    tex`[\,K_{\mathrm{nope},th}\ \Vert\ V_{th}\,]=Z_{kvb,th}`,
    tex`K_{th}=[\,K_{\mathrm{nope},th}\ \Vert\ K_{\mathrm{shared},t}\,]\in\mathbb R^{192}`
  ],
  '因果缩放 Softmax': [
    lineStep('缩放与因果掩码', tex`A_{h,ij}=\frac{S_{h,ij}}{\sqrt{192}}+M_{ij}`, '[96, T, T]', 'MLA 层禁用 RoPE（NoPE），严格保持下三角因果掩码。'),
    lineStep('沿历史位置做 Softmax', tex`P_{h,ij}=\frac{\exp(A_{h,ij})}{\sum_{u\le i}\exp(A_{h,iu})}`, '[96, T, T]', '在 1M 上下文窗口内对历史位置归一化并做全局检索。')
  ],
  '乘输出 Sigmoid 门控': tex`(O_{\mathrm{gated}})_{t,:}=\operatorname{concat}_h(O_{th})\odot \sigma(G_{t,:})`,

  // SiTU-GLU (SituAndMul)
  'SiTU-GLU 门控激活': [
    lineStep('门分支双曲正切与 Sigmoid', tex`a_{ij}=4\,\tanh\!\left(\frac{G_{ij}}{4}\right)\sigma(G_{ij})`, '[N, D] → [N, D]', 'Kimi K3 采用的 SiTU 激活（β=4.0），对极端正值做双曲正切有界压缩。', [tex`G=(8,-1)\Rightarrow a\approx(3.8548,-0.2635)`]),
    lineStep('内容分支有界压缩并相乘', tex`u_{ij}=25\,\tanh\!\left(\frac{U_{ij}}{25}\right),\qquad F_{ij}=a_{ij}\,u_{ij}`, '[N, D] → [N, D]', 'up 分支经 β_lin=25.0 软限幅后再与门分支逐元素相乘，用于抑制大规模训练中的激活尖峰（技术报告 §2）。', [tex`U=(30,2)\Rightarrow u\approx(20.84,1.996)`])
  ],

  // Stable LatentMoE Router
  'Sigmoid 打分与偏置选址': [
    lineStep('Sigmoid 独立打分', tex`s_{te}=\sigma\bigl((L_{\mathrm{route}})_{te}\bigr)`, '[T, 896] → [T, 896]', '每个专家独立计算 Sigmoid 亲和度，避免 Softmax 恶性竞争。', [tex`s=(0.82,0.71,0.65,0.28)`]),
    lineStep('加分位数平衡偏置并选 Top-16', tex`r_{te}=s_{te}+b_e,\qquad I_t=\operatorname{TopK}_{16}\bigl((r_{te})_{e=1}^{896}\bigr)`, '[T, 896] → [T, 16]', '用无辅助损失偏置 b 维持 896 个专家负载均衡，只用于排序选址。', [tex`b=(0,-0.15,0.12,0)\Rightarrow I=\{1,3\}`]),
    lineStep('取原分数重归一化', tex`w_{te}=\frac{s_{te}}{\sum_{j\in I_t}s_{tj}+10^{-20}},\qquad e\in I_t`, '[T, 16] → [T, 16]', '权重来自未加偏置的原始 Sigmoid 分数，归一化后和为 1。', [tex`(w_1,w_3)\approx(0.558,0.442)`])
  ],
  '按专家收集潜空间行': tex`X_e=X_{\mathrm{lat}}[\{t:e\in I_t\},:]`,
  '潜空间加权汇合': tex`(Y_{\mathrm{lat}})_{td}=\sum_{e\in I_t}w_{te}\,(Y_e)_{td}`,
  '汇合路由与共享分支': tex`Y_{td}=(Y_{\mathrm{routed}})_{td}+(Y_{\mathrm{shared}})_{td}`,

  // Output Head
  '取序列末位置': tex`(X_{\mathrm{last}})_{b,:}=X_{b,S-1,:}`,
  '采样或贪心选下一 ID': [
    tex`\tau=0:\quad \mathrm{id}_{t+1}=\arg\max_v (L_{\mathrm{vocab}})_v`,
    tex`\tau>0:\quad p_v=\frac{\exp((L_{\mathrm{vocab}})_v/\tau)}{\sum_j\exp((L_{\mathrm{vocab}})_j/\tau)},\quad \mathrm{id}_{t+1}\sim p`
  ]
};

const afterProduct = {
  '视觉对齐第一层': [lineStep('逐元素 GELU', tex`F_{ij}=\frac{A_{ij}}{2}\left(1+\operatorname{erf}\frac{A_{ij}}{\sqrt2}\right)`, '[P′, 4096] → [P′, 4096]', 'PatchMergerMLPV2 两层无偏置 MLP 的中间非线性激活。')],
  '视觉对齐第二层': [rms('视觉投影后 RMSNorm', 'Y', 7168, 'P′', tex`Y_{\mathrm{norm}}`)]
};

function op(name, shape, note) {
  const item = lessons[name];
  if (!item) throw Error('Missing lesson ' + name);
  return Array.isArray(item) && item[0].name ? item : lineStep(name, item, shape, note);
}
