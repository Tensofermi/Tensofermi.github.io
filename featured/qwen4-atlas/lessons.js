// Qwen4-35B-A3B formula lessons — grounded directly in huggingface/transformers modeling_qwen4_moe.py @ c7dbc44b.
const lessons = {
  // Text & Vision Input
  '编码输入序列': tex`\mathrm{id}_{bt}=\operatorname{tokenize}(s_b)_t`,
  '按行读取词嵌入': [
    tex`(X_{\mathrm{emb}})_{bt,:}=(E_{\mathrm{tok}})_{\mathrm{id}_{bt},:}`,
    tex`(X_{\mathrm{emb}})_{btd}=\sum_{v=0}^{248319}\mathbf{1}[\mathrm{id}_{bt}=v]\,(E_{\mathrm{tok}})_{vd}`
  ],
  '展开 2×16×16 时空块': tex`(P_X)_{p,:}=\operatorname{vec}\bigl(\mathrm{tube}_p\bigr)\in\mathbb R^{1536}`,
  '双线性插值 2D 位置嵌入': tex`X_{\mathrm{vis}}\leftarrow X_{\mathrm{vis}}+\sum_{q=1}^{4}\alpha_{pq}\,(E_{\mathrm{pos}})_{i_{pq},:}`,
  '视觉块前置 LayerNorm': [
    lineStep('求均值与方差', tex`\mu_p=\frac{1}{1152}\sum_{k=1}^{1152}(X_{\mathrm{vis}})_{pk},\qquad \sigma_p^2=\frac{1}{1152}\sum_{k=1}^{1152}\bigl((X_{\mathrm{vis}})_{pk}-\mu_p\bigr)^2`, '[P, 1152] → [P, 1]', '视觉编码器使用标准 LayerNorm（eps = 10⁻⁶），而非文本主干的零中心 RMSNorm。'),
    lineStep('标准化并施加仿射缩放', tex`(X_{\mathrm{vis,norm}})_{pj}=\gamma_j\,\frac{(X_{\mathrm{vis}})_{pj}-\mu_p}{\sqrt{\sigma_p^2+\varepsilon}}+\beta_j`, '[P, 1152] → [P, 1152]', '将 1,152 维视觉 patch 特征标准化后送入 16 头注意力。')
  ],
  '拆分 QKV 并施加轴向 2D RoPE': [
    tex`[\,Q\,\Vert\,K\,\Vert\,V\,]=Z_{qkv}`,
    tex`\widetilde Q_n=\operatorname{RoPE}_{2\mathrm{D}}^{\mathrm{axial}}(Q_n),\qquad \widetilde K_n=\operatorname{RoPE}_{2\mathrm{D}}^{\mathrm{axial}}(K_n)`
  ],
  '视觉注意力 Softmax': tex`(P_n)_{ij}=\frac{\exp(S_{ij}/\sqrt{72})}{\sum_{u=1}^{P}\exp(S_{iu}/\sqrt{72})}`,
  '2×2 空间合并': tex`U_{g,:}=\operatorname{concat}_{u\in\mathcal N_{2\times2}(g)}\operatorname{LN}\bigl((X_{\mathrm{vis}})_{u,:}\bigr)`,
  '替换图像与视频占位符': tex`(X_{\mathrm{emb}})_{i_p,:}\leftarrow Y_{p,:},\qquad i_p\in\mathcal I_{\mathrm{img}}\cup\mathcal I_{\mathrm{vid}}`,
  '交错生成 64 维 3D M-RoPE': [
    lineStep('计算 32 组逆频率与 T/H/W 相位', tex`\omega_k=10000000^{-2k/64},\qquad \theta^{(a)}_{tk}=p^{(a)}_t\,\omega_k\quad(a\in\{T,H,W\},\,k=0\dots 31)`, '[3, B, S, 32]', '仅对 256 维注意力头的前 25%（64 维 = 32 对频率）施加旋转位置编码，其余 192 维保持 NoPE。'),
    lineStep('按 [11, 11, 10] 交错重组频谱', tex`\Phi_{t,k}=\begin{cases}\theta^{(H)}_{tk},&k\equiv 1\!\!\pmod 3,\,k<33\\\theta^{(W)}_{tk},&k\equiv 2\!\!\pmod 3,\,k<30\\\theta^{(T)}_{tk},&\text{otherwise}\end{cases}`, '[B, S, 64]', 'H 占 11 对、W 占 11 对、T 占 10 对，每 3 槽交错铺排以平衡时空高频与低频分辨率。')
  ],
  '复制为 4 路并行残差流': tex`H^{(0)}=[\,X_{\mathrm{emb}}\,\Vert\,X_{\mathrm{emb}}\,\Vert\,X_{\mathrm{emb}}\,\Vert\,X_{\mathrm{emb}}\,]\in\mathbb R^{T\times 8192}`,

  // 4-Stream Gated Residual (Qwen4MoeTextGatedResidual)
  '低秩 SiLU 缩放降维': tex`(Z_{\mathrm{hc}})_{tr}=\operatorname{SiLU}\!\left(\frac{1}{4}\sum_{k=1}^{8192}\widehat H_{tk}\,(W_{\mathrm{down}}^{\mathrm{hc}})_{kr}\right)`,
  '生成逐通道混合门并 4 路均值读出': [
    lineStep('Sigmoid 激活为 4 路逐通道门', tex`(M_{\mathrm{hc}})_{tcd}=\sigma\bigl((Z_{\mathrm{hc}} W_{\mathrm{up}}^{\mathrm{hc}})_{t,2048c+d}\bigr)`, '[T, 4, 2048]', '256 维瓶颈回投至 4×2,048 维，为每路残差流的每个通道赋予独立的 (0, 1) 读出门。'),
    lineStep('按 4 路加权均值读出子层输入', tex`X_{td}=\frac{1}{4}\sum_{c=0}^{3}(M_{\mathrm{hc}})_{tcd}\,\widehat H_{tcd}`, '[T, 4, 2048] → [T, 2048]', '混合后的 2,048 维单路张量直接作为注意力或 MoE 子层输入（不再额外做前置 RMSNorm）。')
  ],
  '生成 4 路标量写回门': tex`g_{tc}=2\,\sigma\!\left(\frac{1}{4}(J_{\mathrm{hc}})_{tc}\right)`,
  '按标量门注回 4 路残差流': tex`H'_{t,c,:}=H_{t,c,:}+g_{tc}\,Y_{t,:}\qquad(c\in\{0,1,2,3\})`,

  // Layer 2 (L01) N-gram PLE (Qwen4MoeTextNGramEmbedding + Qwen4MoeTextPLELayer)
  '段内提取 2-gram 与 3-gram 窗口': tex`\tilde{\mathrm{id}}_{t,k}=\begin{cases}\mathrm{id}_{t-k},&t-k\ge s_t\\\mathrm{id}_{\mathrm{eos}},&\text{otherwise}\end{cases}\qquad(k\in\{0,1,2\})`,
  '16 头 SplitMix64 素数哈希': tex`h^{(n)}_t=\bigoplus_{k=0}^{n-1}\bigl(\tilde{\mathrm{id}}_{t,k}\cdot m_k\bigr),\qquad \mathrm{idx}_{tr}=\bigl(h^{(n)}_t\bmod p_r\bigr)+\mathrm{off}_r`,
  '查 20.48B 哈希词表并拼接 16 头': tex`(E_{\mathrm{ple}})_{t,:}=\operatorname{concat}_{r=0}^{15}\bigl((E_{\mathrm{ngram}})_{\mathrm{idx}_{tr},:}\bigr)\in\mathbb R^{2048}`,
  '有符号开方流门控': [
    lineStep('计算各路缩放点积', tex`u_{tc}=\frac{1}{\sqrt{2048}}\sum_{d=1}^{2048}(K_{\mathrm{ple}})_{tcd}\,(Q_{\mathrm{ple}})_{tcd}`, '[T, 4, 2048] → [T, 4, 1]', '用当前 4 路隐藏状态对 PLE 键做余弦风格打分，决定每路流吸收多少词组记忆。'),
    lineStep('有符号开方压缩与 Sigmoid 门控', tex`\tilde u_{tc}=\operatorname{sign}(u_{tc})\sqrt{\max(|u_{tc}|,10^{-6})},\qquad G_{tc,:}=\sigma(\tilde u_{tc})\,(V_{\mathrm{ple}})_{t,:}`, '[T, 4, 2048]', 'Signed-sqrt 抑制极端大点积饱和，使 Sigmoid 门在训练与长文推理中保持平滑梯度。', [tex`u=(2.25,-0.64)\Rightarrow \tilde u=(1.5,-0.8),\,\sigma\approx(0.8176,0.3100)`])
  ],
  '膨胀短卷积并注入 4 路残差': [
    lineStep('长度 4 膨胀因果卷积 (d=3) 与 SiLU', tex`C_{tc}=\operatorname{SiLU}\!\left(\sum_{\delta=0}^{3} W^{(\mathrm{ple})}_{c,\delta}\,\bigl(\operatorname{RMSNorm}_{2048}(G)\bigr)_{t-3\delta,c}\right)`, '[T, 8192] → [T, 8192]', 'dilation = ngram_size = 3，感受野跨度 (4−1)×3 = 9 步，与 3-gram 窗口对齐且无重叠冗余。'),
    lineStep('残差叠加并写入 4 路总线', tex`Y_{\mathrm{ple}}=G+C,\qquad H\leftarrow H+Y_{\mathrm{ple}}`, '[T, 8192]', '在 L01（1-based 第 2 层）的 attn_hyper_connection 之前直接注入 4 路流。')
  ],

  // Gated DeltaNet (30 linear_attention layers)
  '因果短卷积与 SiLU 拆分': [
    lineStep('沿序列做长度 4 因果卷积并加 SiLU', tex`U_{tc}=\operatorname{SiLU}\!\left(\sum_{\delta=0}^{3}W^{(\mathrm{conv})}_{c,\delta}\,(Z_{qkv}^{\mathrm{gdn}})_{t-\delta,c}\right)`, '[T, 8192] → [T, 8192]', '对融合后的 8,192 维 Q/K/V（2,048 + 2,048 + 4,096）统一做深度因果短卷积。'),
    lineStep('拆分为 16 QK 头与 32 V 头', tex`Q\in\mathbb R^{T\times 16\times 128},\quad K\in\mathbb R^{T\times 16\times 128},\quad V\in\mathbb R^{T\times 32\times 128}`, '[T, 8192] → Q, K, V', '采用分组值注意力：每个 Q/K 头对应 2 个连续的 V 头（32 / 16 = 2）。')
  ],
  'Q/K 分组复用、L2 归一化与缩放': tex`\hat k_{th}=\frac{k_{t,\lfloor h/2\rfloor}}{\sqrt{\|k_{t,\lfloor h/2\rfloor}\|_2^2+\varepsilon}},\qquad \tilde q_{th}=\frac{1}{\sqrt{128}}\,\frac{q_{t,\lfloor h/2\rfloor}}{\sqrt{\|q_{t,\lfloor h/2\rfloor}\|_2^2+\varepsilon}}`,
  '头级遗忘门与更新步长': [
    lineStep('计算头级对数衰减量 g', tex`g_{th}=-\exp(A_{\log,h})\,\operatorname{softplus}\bigl((A_g)_{th}+b_{\mathrm{dt},h}\bigr)`, '[T, 32]', '在 FP32 中计算，确保 g ≤ 0；与 Kimi K3 的通道级向量遗忘门不同，Qwen4 为每 V 头使用标量遗忘门。', [tex`A_{\log}=0,\;a+b_{\mathrm{dt}}=(0.5,-1.0)\Rightarrow g\approx(-0.9741,-0.3133)`]),
    lineStep('转为标量衰减因子 α 与步长 β', tex`\alpha_{th}=\exp(g_{th})\in(0,1],\qquad \beta_{th}=\sigma(B_{th})\in(0,1)`, 'α:[T, 32], β:[T, 32]', 'α 缩放旧状态，β 控制当前键值预测误差写入新状态的步长。', [tex`\alpha=\exp(g)\approx(0.3775,0.7311)`])
  ],
  'Gated Delta Rule 状态递推': [
    lineStep('按头级标量衰减旧状态', tex`\widetilde S_{th}=\alpha_{th}\,S_{t-1,h}`, '[32, 128, 128] → [32, 128, 128]', '先将上一时刻 FP32 状态矩阵乘以标量遗忘门 α = exp(g)（modeling_qwen4_moe.py#L436）。'),
    lineStep('从衰减状态读出预测值', tex`\hat v_{th}=\widetilde S_{th}^{\top}\hat k_{th}`, '[128, 128] × [128] → [128]', '用 L2 归一化键向量查询衰减后的状态，得到旧记忆对当前值的预测（L439）。'),
    lineStep('计算步长缩放值残差', tex`\delta_{th}=\beta_{th}\bigl(v_{th}-\hat v_{th}\bigr)`, '[128] → [128]', '仅把真实值与旧记忆预测值之间的差值按步长 β 缩放后写回（L440）。'),
    lineStep('外积修正得新 FP32 状态', [
      tex`S_{th}=\widetilde S_{th}+\hat k_{th}\,\delta_{th}^{\top}`,
      tex`S_{th}=\alpha_{th}\bigl(I-\beta_{th}\hat k_{th}\hat k_{th}^{\top}\bigr)S_{t-1,h}+\beta_{th}\hat k_{th}v_{th}^{\top}`
    ], '恒定 [32, 128, 128] / 层 (2.0 MiB FP32)', '将 δ 代入即得标准 Gated Delta Rule 闭式：先标量遗忘 α，再沿键方向擦除旧值并写入新值（L441）。'),
    lineStep('用缩放查询读出本步输出', tex`o_{th}=S_{th}^{\top}\tilde q_{th}`, '[128, 128] × [128] → [128]', '解码单步复杂度 O(1)，30 层状态总显存恒定 60.0 MiB（FP32，不含上下文长度项）。')
  ],
  '逐头 RMSNorm 与 Sigmoid 门控': tex`\tilde o_{thd}=\operatorname{RMSNorm}(o_{th})_d\cdot \sigma\bigl((Z_g)_{thd}\bigr)`,

  // Qwen Sparse Attention (10 full_attention layers)
  '拆分查询 Q 与输出门 G': tex`[\,Q_{th}\ \Vert\ G_{th}\,]=Z_{qg,th}\in\mathbb R^{512}\qquad(h=0\dots 15)`,
  '逐头 QK-Norm 与部分 M-RoPE': [
    lineStep('对 16 个 Q 头与 2 个 K 头做 RMSNorm', tex`\hat q_{th}=\operatorname{RMSNorm}(Q_{th}),\qquad \hat k_{tg}=\operatorname{RMSNorm}((K_0)_{tg})`, 'Q:[T,16,256], K:[T,2,256]', '每头 256 维独立做零中心 RMSNorm（1 + w），稳定长上下文注意力尺度。'),
    lineStep('仅旋转前 64 维（后 192 维保持 NoPE）', tex`\widetilde Q_{th}=[\,\operatorname{RoPE}_{64}(\hat q_{th,:64})\ \Vert\ \hat q_{th,64:}\,],\qquad \widetilde K_{tg}=[\,\operatorname{RoPE}_{64}(\hat k_{tg,:64})\ \Vert\ \hat k_{tg,64:}\,]`, 'rotary_dim = 64 / 256', 'partial_rotary_factor = 0.25：前 64 维携带 3D M-RoPE 位置信息，后 192 维专注纯语义匹配。')
  ],
  '索引器 MQA 拆分与 4-token 块压缩': [
    lineStep('拆分 4 Q 头与 1 共享 K 头', tex`[\,Q^{\mathrm{idx}}\ \Vert\ K^{\mathrm{idx}}\,]=Z_{qk}^{\mathrm{idx}},\qquad \tilde q^{\mathrm{idx}}_{th}=\operatorname{RoPE}_{64}\bigl(\operatorname{RMSNorm}(Q^{\mathrm{idx}}_{th})\bigr)`, 'Q_idx:[T,4,128], K_idx:[T,128]', '索引器采用 4:1 MQA、头宽 128，每 4 个 token 仅缓存 1 个压缩键（每层仅 64 B/tok）。'),
    lineStep('每 4 token 均值池化并加块首 M-RoPE', tex`\bar k_b=\frac{1}{4}\sum_{u=0}^{3}K^{\mathrm{idx}}_{4b+u},\qquad \tilde k^{\mathrm{idx}}_b=\operatorname{RoPE}_{64}\bigl(\operatorname{RMSNorm}(\bar k_b),\,\mathrm{pos}_{4b}\bigr)`, '[T, 128] → [⌊T/4⌋, 128]', '先在 FP32 对非重叠 4-token 块求均值，再做 RMSNorm 并用块首 token 的 M-RoPE 频率旋转（L1345–1348）。')
  ],
  '4 头 ReLU 块打分与 Top-512 选址': [
    lineStep('4 头 ReLU 点积求和得块相关度', tex`s_{t,b}=\frac{1}{\sqrt{128}}\sum_{h=1}^{4}\operatorname{ReLU}\!\bigl(\langle \tilde q^{\mathrm{idx}}_{th},\,\tilde k^{\mathrm{idx}}_b\rangle\bigr)`, '[T, 4, 128] × [⌊T/4⌋, 128] → [T, ⌊T/4⌋]', '仅累加各头正向匹配度（ReLU 去负值），避免负相关头抵消强相关头的召回信号（L1357）。'),
    lineStep('因果精选 Top-512 块并拼当前尾块', tex`\mathcal I_t=\operatorname{Expand}_4\!\bigl(\operatorname{TopK}_{512}(s_{t,:})\bigr)\cup\mathcal I_{\mathrm{tail}}(t),\qquad |\mathcal I_t|\le 2048+3`, '预算 512 块 = 2,048 tok + ≤3 尾 tok', '屏蔽未来块与未满 4 token 的当前尾块后选 Top-512 完整块，再额外附加当前尾块中已就绪的 0–3 个 token（L1224–1237）。')
  ],
  '稀疏因果掩码与 Softmax': [
    lineStep('缩放并屏蔽非 Top-K 位置', tex`A_{h,ij}=\begin{cases}S_{h,ij}/\sqrt{256},&j\in\mathcal I_i\\-\infty,&j\notin\mathcal I_i\end{cases}`, '[16, T, T] (每行最多 2,051 有效列)', '8 个 Q 头共享 1 个 KV 头（16:2 GQA），且仅对索引器选出的稀疏集合 I_i 计算有效权重。'),
    lineStep('在稀疏集合上做 FP32 Softmax', tex`P_{h,ij}=\frac{\exp(A_{h,ij})}{\sum_{u\in\mathcal I_i}\exp(A_{h,iu})}`, '[16, T, |I_i|]', '长上下文中单步注意力计算量从 O(T) 封顶为 O(2,048)。')
  ],
  '乘 Sigmoid 输出门控': tex`(O_{\mathrm{gated}})_{t,:}=\operatorname{concat}_h(O_{th})\odot \sigma(G_{t,:})`,

  // Sparse MoE (all 40 layers)
  'Softmax 路由与 Top-8 归一化': [
    lineStep('FP32 Softmax 概率分布', tex`p_{te}=\frac{\exp\bigl((L_{\mathrm{route}})_{te}\bigr)}{\sum_{u=1}^{256}\exp\bigl((L_{\mathrm{route}})_{tu}\bigr)}`, '[T, 256] → [T, 256]', 'Qwen4 路由器在 FP32 对全部 256 个专家做 Softmax 竞争归一化（L719）。', [tex`L=(2.0,1.2,0.2,-0.5)\Rightarrow p\approx(0.589,0.265,0.097,0.048)`]),
    lineStep('选 Top-8 并重归一化权重', tex`I_t=\operatorname{TopK}_8(p_{t,:}),\qquad w_{te}=\frac{p_{te}}{\sum_{j\in I_t}p_{tj}}\quad(e\in I_t)`, '[T, 256] → [T, 8]', 'norm_topk_prob = True：将选出的 8 个专家概率重新归一化使其和为 1（L720–722）。', [tex`I=\{1,2\}\Rightarrow (w_1,w_2)\approx(0.690,0.310)`])
  ],
  '按专家收集 token 行': tex`X_e=X[\{t:e\in I_t\},:]`,
  'SwiGLU 门控激活': tex`F_{ij}=\operatorname{SiLU}(G_{ij})\,U_{ij},\qquad \operatorname{SiLU}(x)=\frac{x}{1+e^{-x}}`,
  '加权汇总 8 个专家输出': tex`(Y_{\mathrm{routed}})_{td}=\sum_{e\in I_t}w_{te}\,(Y_e)_{td}`,
  '施加共享专家 Sigmoid 标量门': tex`(Y_{\mathrm{shared}})_{t,:}=\sigma\bigl((l_{\mathrm{sh}})_t\bigr)\,Y^{\mathrm{raw}}_{t,:}`,
  '汇合路由与共享分支': tex`Y_{td}=(Y_{\mathrm{routed}})_{td}+(Y_{\mathrm{shared}})_{td}`,

  // Output Head & Hybrid MTP
  '取序列末位置': tex`(X_{\mathrm{last}})_{b,:}=X_{b,S-1,:}`,
  '采样或贪心选下一 ID': [
    tex`\tau=0:\quad \mathrm{id}_{t+1}=\arg\max_v (L_{\mathrm{vocab}})_v`,
    tex`\tau>0:\quad p_v=\frac{\exp((L_{\mathrm{vocab}})_v/\tau)}{\sum_j\exp((L_{\mathrm{vocab}})_j/\tau)},\quad \mathrm{id}_{t+1}\sim p`
  ],
  '1 层全注意力混合 MTP 预测': [
    lineStep('拼接主干表示与偏移词嵌入', tex`H^{\mathrm{mtp}}_t=\operatorname{Proj}\!\bigl([\,\operatorname{RMSNorm}(h^{\mathrm{main}}_t)\ \Vert\ \operatorname{RMSNorm}(E_{\mathrm{tok}}[\mathrm{id}_{t+1}])\,]\bigr)`, '[T, 4096] → [T, 2048]', '复用主干词嵌入（mtp_use_dedicated_embeddings = false），经 1 层全注意力（rope_theta = 10⁷）与 MoE 预测多步草稿。'),
    lineStep('共享 LM Head 输出多步草稿分布', tex`L^{\mathrm{mtp}}_{t+2}=H^{\mathrm{mtp,out}}_t\,W_{\mathrm{lm}}^{\top}`, '[T, 2048] → [T, 248320]', '约 2B 参数，训练时多步监督，推理时由 vLLM/SGLang 加载实现推测解码加速。')
  ]
};

const afterProduct = {
  '视觉对齐第一层': [lineStep('逐元素 GELU', tex`F_{ij}=\frac{A_{ij}}{2}\left(1+\operatorname{erf}\frac{A_{ij}}{\sqrt2}\right)`, '[P′, 4608] → [P′, 4608]', 'Qwen4MoeVisionPatchMerger 两层带偏置 MLP 的中间激活（modeling_qwen4_moe.py#L1801）。')]
};

function op(name, shape, note) {
  const item = lessons[name];
  if (!item) throw Error('Missing lesson ' + name);
  return Array.isArray(item) && item[0].name ? item : lineStep(name, item, shape, note);
}
