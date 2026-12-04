// NVIDIA Nemotron 3 Super 120B-A12B formula lessons — grounded directly in modeling_nemotron_h.py @ 2dc98e2a.
const lessons = {
  // Input & Residual
  '编码输入序列': tex`\mathrm{id}_{bt}=\operatorname{tokenize}(s_b)_t`,
  '按行读取词嵌入': [
    tex`(X_{\mathrm{emb}})_{bt,:}=(E_{\mathrm{tok}})_{\mathrm{id}_{bt},:}`,
    tex`(X_{\mathrm{emb}})_{btd}=\sum_{v=0}^{131071}\mathbf{1}[\mathrm{id}_{bt}=v]\,(E_{\mathrm{tok}})_{vd}`
  ],
  '单路残差相加': tex`H'_{td}=H_{td}+Y_{td}`,

  // Mamba-2 SSM (NemotronHMamba2Mixer)
  '拆分 z、xBC 与步长 dt': tex`[\,z_t\ \Vert\ u_t\ \Vert\ \widetilde{\Delta}_t\,]=(Z_{\mathrm{in}})_{t,:},\qquad z_t\in\mathbb R^{8192},\ u_t\in\mathbb R^{10240},\ \widetilde{\Delta}_t\in\mathbb R^{128}`,
  '因果深度卷积与 SiLU': [
    lineStep('沿序列做长度 4 因果卷积', tex`v_{tc}=b^{(\mathrm{conv})}_c+\sum_{\delta=0}^{3}W^{(\mathrm{conv})}_{c,\delta}\,u_{t-\delta,c}`, '[T, 10240] → [T, 10240]', '对 x、B、C 合并后的 10,240 个通道做逐通道深度因果卷积（含偏置），在解码期仅维护 10,240×4 滚动窗口。'),
    lineStep('施加 SiLU 并拆出 x、B、C', tex`[\,x_t\ \Vert\ B_t\ \Vert\ C_t\,]=\operatorname{SiLU}(v_t),\qquad \operatorname{SiLU}(a)=\frac{a}{1+e^{-a}}`, '[T, 10240] → x:[128,64], B/C:[8,128]', '激活后拆为 128 头×64 维输入 x 与 8 组×128 维状态投影 B、C（每组共享给 16 个 Mamba 头）。', [tex`a=(2,-1)\Rightarrow \operatorname{SiLU}(a)\approx(1.7616,-0.2689)`])
  ],
  '时间步离散化与衰减门': [
    lineStep('Softplus 时间步与截断', tex`\Delta_{th}=\max\!\bigl(10^{-3},\,\operatorname{softplus}(\widetilde{\Delta}_{th}+b^{(\Delta)}_h)\bigr)`, '[T, 128] → [T, 128]', '128 个 Mamba 头各有独立标量时间步 Δ，保证正值且下界为 time_step_min = 0.001。', [tex`u=(-1.0,0.5)\Rightarrow \operatorname{softplus}(u)\approx(0.3133,0.9741)`]),
    lineStep('头级负衰减率与离散因子', tex`A_h=-\exp(A_{\log,h}),\qquad \bar{A}_{th}=\exp(\Delta_{th}\,A_h)`, '[128] → [T, 128]', 'A_log 在 FP32 下取负指数确保 A_h < 0，故衰减因子 dA = exp(Δ·A) 严格落在 (0, 1) 内，数值稳定。'),
    lineStep('按 8 组广播并离散化 B', tex`\bar{B}_{thn}=\Delta_{th}\,B_{t,\lfloor h/16\rfloor,n}`, '[T, 8, 128] → [T, 128, 128]', '8 组状态矩阵 B、C 各重复 16 次对齐 128 个头，再乘以时间步 Δ 得到离散输入矩阵 dB。')
  ],
  '选择性状态递推与读出': [
    lineStep('递推更新恒定 FP32 状态', [
      tex`S_{thpn}=\bar{A}_{th}\,S_{t-1,hpn}+\bar{B}_{thn}\,x_{thp}`,
      tex`S_{th}=\bar{A}_{th}\,S_{t-1,h}+\Delta_{th}\,x_{th}\otimes B_{t,\lfloor h/16\rfloor}`
    ], '恒定 [128, 64, 128] / 层 (4.00 MiB FP32)', '解码期 O(1) 单步递推更新固定大小状态 S_t；预填充期在 chunk_size=128 上等价分解为块内半可分矩阵乘 + 块间状态传递（SSD）。'),
    lineStep('状态读出与 D 跳跃连接', tex`y_{thp}=\sum_{n=1}^{128}S_{thpn}\,C_{t,\lfloor h/16\rfloor,n}+D_h\,x_{thp}`, '[T, 128, 64] → [T, 8192]', '用当前选择性输出向量 C_t 从状态矩阵 S_t 读出历史摘要，并加上每头标量 D_h 乘以当前输入 x_t 的直连残差。')
  ],
  '分组门控 RMSNorm': [
    lineStep('先乘 SiLU 门控分支 z', tex`\tilde{y}_{tc}=y_{tc}\cdot\operatorname{SiLU}(z_{tc})`, '[T, 8192] → [T, 8192]', 'MambaRMSNormGated 设 norm_before_gate=False：先用门控分支 SiLU(z) 逐元素调制 SSM 输出 y。'),
    lineStep('按 8 组独立做 RMSNorm', tex`(Y_{\mathrm{gn}})_{t,g,k}=\gamma_{g,k}\,\frac{\tilde{y}_{t,g,k}}{\sqrt{\frac{1}{1024}\sum_{u=1}^{1024}\tilde{y}_{t,g,u}^{2}+\varepsilon}}`, '8 组 × [T, 1024] → [T, 8192]', '沿 8 个独立通道组（每组 8,192 / 8 = 1,024 维）分别做均方根归一化并乘学习增益 γ。')
  ],

  // Sparse NoPE 16:1 GQA Attention (NemotronHAttention)
  '拆出 32 Q 头与 2 KV 头（NoPE）': tex`Q\in\mathbb R^{B\times 32\times S\times 128},\quad K,V\in\mathbb R^{B\times 2\times S\times 128}\quad(\text{无 RoPE})`,
  '16:1 KV 组广播': tex`(K_{\mathrm{rep}})_{b,h,:,:}=K_{b,\lfloor h/16\rfloor,:,:},\qquad (V_{\mathrm{rep}})_{b,h,:,:}=V_{b,\lfloor h/16\rfloor,:,:}`,
  '因果缩放 Softmax': [
    lineStep('缩放与下三角因果掩码', tex`A_{h,ij}=\frac{S_{h,ij}}{\sqrt{128}}+M_{ij}`, '[32, S, S]', '按 1/√128 缩放点积并屏蔽未来位置（M_ij = -∞，j > i）；无位置编码衰减，原生支持 256K 乃至 1M 上下文检索。'),
    lineStep('FP32 因果 Softmax', tex`P_{h,ij}=\frac{\exp(A_{h,ij})}{\sum_{u\le i}\exp(A_{h,iu})}`, '[32, S, S]', '在 FP32 精度下沿历史键轴归一化为注意力概率分布，再转回 BF16。')
  ],

  // LatentMoE (NemotronHMoE + NemotronHTopkRouter + NemotronHMLP)
  'Sigmoid 打分与偏置 Top-22': [
    lineStep('Sigmoid 独立打分', tex`s_{te}=\sigma\bigl((L_{\mathrm{route}})_{te}\bigr)`, '[T, 512] → [T, 512]', '在全 4,096 维隐藏输入上用 FP32 线性路由并经 Sigmoid 独立打分。', [tex`l=(1.4,0.9,0.7,-0.5)\Rightarrow s\approx(0.8022,0.7109,0.6682,0.3775)`]),
    lineStep('加平衡偏置选 Top-22', tex`r_{te}=s_{te}+b_e,\qquad I_t=\operatorname{TopK}_{22}\bigl((r_{te})_{e=1}^{512}\bigr)`, '[T, 512] → [T, 22]', '加入 FP32 无辅助损失平衡偏置 e_score_correction_bias 排序选出 22 个专家（config 中 n_group=1, topk_group=1，全池直选）。', [tex`b=(0,-0.12,0.14,0)\Rightarrow I=\{E_0,E_2\}`]),
    lineStep('原分归一化并乘缩放 5.0', tex`w_{te}=5.0\cdot\frac{s_{te}}{\sum_{j\in I_t}s_{tj}+10^{-20}},\qquad e\in I_t`, '[T, 22] → [T, 22]', '用未加偏置的原始 Sigmoid 分数做 Top-22 归一化，再统一乘以 routed_scaling_factor = 5.0。', [tex`(w_0,w_2)\approx(2.7278,2.2722)`])
  ],
  '按专家收集潜空间行': tex`X_e=X_{\mathrm{lat}}[\{t:e\in I_t\},:]`,
  '潜空间 ReLU² 激活': tex`(A_e)_{ij}=\max\!\bigl(0,\,(U_e)_{ij}\bigr)^2`,
  '共享专家 ReLU² 激活': tex`(A_{\mathrm{sh}})_{ij}=\max\!\bigl(0,\,(U_{\mathrm{sh}})_{ij}\bigr)^2`,
  '潜空间加权汇合': tex`(Y_{\mathrm{lat}})_{td}=\sum_{e\in I_t}w_{te}\,(Y_e)_{td}`,
  '汇合路由与共享分支': tex`Y_{td}=(Y_{\mathrm{routed}})_{td}+(Y_{\mathrm{shared}})_{td}`,

  // Output Head
  '取序列末位置': tex`(X_{\mathrm{last}})_{b,:}=X_{b,S-1,:}`,
  '采样或贪心选下一 ID': [
    tex`\tau=0:\quad \mathrm{id}_{t+1}=\arg\max_v (L_{\mathrm{vocab}})_v`,
    tex`\tau>0:\quad p_v=\frac{\exp((L_{\mathrm{vocab}})_v/\tau)}{\sum_j\exp((L_{\mathrm{vocab}})_j/\tau)},\quad \mathrm{id}_{t+1}\sim p`
  ],

  // MTP auxiliary speculative head
  'MTP 推测草稿块 (*E)': [
    lineStep('融合末层隐藏与候选词嵌入', tex`H^{(\mathrm{mtp})}_{t}=\operatorname{Proj}\bigl([\,\operatorname{RMSNorm}(H^{(88)}_{t})\ \Vert\ \operatorname{RMSNorm}(E_{\mathrm{tok}}[\mathrm{id}_{t+1}])\,]\bigr)`, '[B, S, 8192] → [B, S, 4096]', '多词元预测头将主干末层表示与已采样/草稿 token 嵌入对齐融合，供后续 *E 块推测下一个未来位置。'),
    lineStep('经过 *E 块并复用 LM Head', tex`\widehat{L}^{(+k)}_{t}=\operatorname{RMSNorm}\!\bigl(\mathrm{Block}_{E}(\mathrm{Block}_{*}(H^{(\mathrm{mtp})}_{t}))\bigr)\,W_{\mathrm{lm}}^{\top}`, '[B, S, 4096] → [B, S, 131072]', 'mtp_hybrid_override_pattern="*E" 由 1 层 GQA + 1 层 LatentMoE 构成；部署时（vLLM/SGLang/TRT-LLM）复用同一套权重迭代起草多步并由主干并行验证。')
  ]
};

const afterProduct = {};

function op(name, shape, note, example = []) {
  const item = lessons[name];
  if (!item) throw Error('Missing lesson ' + name);
  return Array.isArray(item) && item[0].name ? item : lineStep(name, item, shape, note, example);
}
