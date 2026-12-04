// Llama 3.1-8B formula lessons grounded in huggingface/transformers @ c7dbc44b01662fbf53f9e39bd0ab1902f3e4a20c.
const lessons = {
  'Tiktoken BPE 分词': tex`\mathrm{id}_{bt}=\operatorname{BPE}(s_b)_t\in\{0,\ldots,128255\}`,
  '词嵌入查表': [
    tex`H^{(0)}_{bt,:}=(E_{\mathrm{tok}})_{\mathrm{id}_{bt},:}`,
    tex`H^{(0)}_{btd}=\sum_{v=0}^{128255}\mathbf{1}[\mathrm{id}_{bt}=v]\,(E_{\mathrm{tok}})_{vd}`
  ],

  '基础逆频率与波长': [
    tex`\theta_i = 500000^{-2i/128},\qquad \lambda_i = \frac{2\pi}{\theta_i},\qquad i\in\{0,\ldots,63\}`,
    tex`\lambda_{\mathrm{high}} = \frac{8192}{4} = 2048,\qquad \lambda_{\mathrm{low}} = \frac{8192}{1} = 8192`
  ],
  'Llama 3.1 三段平滑频率缩放': [
    tex`s_i=\frac{8192/\lambda_i - 1}{4 - 1},\qquad \widetilde\theta_i=\begin{cases}\theta_i, & \lambda_i < 2048\ \text{(高频 29 对)}\\ (1-s_i)\dfrac{\theta_i}{8}+s_i\,\theta_i, & 2048\le\lambda_i\le 8192\ \text{(中频 6 对)}\\ \theta_i/8, & \lambda_i > 8192\ \text{(低频 29 对)}\end{cases}`
  ],
  '生成全序列 cos / sin 相位表': [
    tex`\phi_{ti} = t\,\widetilde\theta_i,\qquad \Phi_t = [\,\phi_{t,0},\ldots,\phi_{t,63}\,\Vert\,\phi_{t,0},\ldots,\phi_{t,63}\,]`,
    tex`C_t = \cos(\Phi_t),\qquad R_t = \sin(\Phi_t)\in\mathbb R^{128}`
  ],

  '重排为 32 个 Q 头与 8 个 KV 头': [
    tex`Q_h\in\mathbb R^{T\times 128}\ (h=0\ldots 31),\qquad K_g,V_g\in\mathbb R^{T\times 128}\ (g=0\ldots 7)`
  ],
  '前后半维配对 rotate_half': [
    tex`\operatorname{rotate\_half}(u)=[\,-u_{64:128}\,\Vert\,u_{0:64}\,]`
  ],
  '施加成对平面旋转位置编码（RoPE）': [
    tex`\widetilde q_{th} = q_{th}\odot C_t + \operatorname{rotate\_half}(q_{th})\odot R_t,\qquad \widetilde k_{tg} = k_{tg}\odot C_t + \operatorname{rotate\_half}(k_{tg})\odot R_t`,
    tex`\begin{pmatrix}\widetilde q_{th,i}\\ \widetilde q_{th,i+64}\end{pmatrix}=\begin{pmatrix}\cos\phi_{ti} & -\sin\phi_{ti}\\ \sin\phi_{ti} & \cos\phi_{ti}\end{pmatrix}\begin{pmatrix}q_{th,i}\\ q_{th,i+64}\end{pmatrix}`
  ],

  'repeat_kv 映射 32:8 头组': [
    tex`\widetilde K^{\mathrm{rep}}_h = \widetilde K_{\lfloor h/4\rfloor},\qquad V^{\mathrm{rep}}_h = V_{\lfloor h/4\rfloor},\qquad h\in\{0,\ldots,31\}`
  ],
  '按 √128 缩放并施加因果掩码': [
    tex`A_{h,ij}=\begin{cases}S_{h,ij}/\sqrt{128}, & j\le i\\ -\infty, & j>i\end{cases}`
  ],
  'FP32 因果 Softmax': [
    tex`P_{h,ij}=\frac{\exp(A_{h,ij})}{\sum_{u=0}^{i}\exp(A_{h,iu})}`
  ],

  '拼接 32 头输出': tex`(O_{\mathrm{cat}})_{t,:}=\operatorname{concat}_{h=0}^{31}(O_h)_{t,:}`,
  '单路残差相加': tex`H'_{td}=H_{td}+Y_{td}`,

  'SwiGLU 门控激活': [
    lineStep(
      'SiLU 门控逐元素相乘',
      [
        tex`F_{tj}=\operatorname{SiLU}(G_{tj})\,U_{tj},\qquad \operatorname{SiLU}(x)=\frac{x}{1+e^{-x}}`
      ],
      '[T, 14336] ⊙ [T, 14336] → [T, 14336]',
      '双分支无偏置门控：gate 分支经平滑非单调的 SiLU 后逐元素调制 up 内容分支。',
      [tex`G=(2,0,-1,-2),\,U=(1.5,1.2,2,1)\Rightarrow F\approx(2.642,0,-0.538,-0.238)`]
    )
  ],

  '取序列末位置': tex`(X_{\mathrm{last}})_{b,:}=X_{b,T-1,:}`,
  '采样或贪心选下一词元': [
    tex`\tau=0:\quad \mathrm{id}_{t+1}=\arg\max_v (L_{\mathrm{vocab}})_v`,
    tex`\tau>0:\quad p_v=\frac{\exp((L_{\mathrm{vocab}})_v/\tau)}{\sum_j\exp((L_{\mathrm{vocab}})_j/\tau)},\quad \mathrm{id}_{t+1}\sim p`
  ]
};

const afterProduct = {};
function op(name, shape, note) {
  const item = lessons[name];
  if (!item) throw Error('Missing Llama 3.1 lesson ' + name);
  return Array.isArray(item) && item[0].name ? item : lineStep(name, item, shape, note);
}
