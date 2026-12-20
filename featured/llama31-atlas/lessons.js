// Llama 3.1-8B formula lessons grounded in huggingface/transformers @ c7dbc44b01662fbf53f9e39bd0ab1902f3e4a20c.
const lessons = {
  'Tiktoken BPE tokenisation': tex`\mathrm{id}_{bt}=\operatorname{BPE}(s_b)_t\in\{0,\ldots,128255\}`,
  'Embedding lookup': [
    tex`H^{(0)}_{bt,:}=(E_{\mathrm{tok}})_{\mathrm{id}_{bt},:}`,
    tex`H^{(0)}_{btd}=\sum_{v=0}^{128255}\mathbf{1}[\mathrm{id}_{bt}=v]\,(E_{\mathrm{tok}})_{vd}`
  ],

  'Base inverse frequencies and wavelengths': [
    tex`\theta_i = 500000^{-2i/128},\qquad \lambda_i = \frac{2\pi}{\theta_i},\qquad i\in\{0,\ldots,63\}`,
    tex`\lambda_{\mathrm{high}} = \frac{8192}{4} = 2048,\qquad \lambda_{\mathrm{low}} = \frac{8192}{1} = 8192`
  ],
  'Llama 3.1 three-band smoothed frequency scaling': [
    tex`s_i=\frac{8192/\lambda_i - 1}{4 - 1},\qquad \widetilde\theta_i=\begin{cases}\theta_i, & \lambda_i < 2048\ \text{(29 high-freq. pairs)}\\ (1-s_i)\dfrac{\theta_i}{8}+s_i\,\theta_i, & 2048\le\lambda_i\le 8192\ \text{(6 mid-freq. pairs)}\\ \theta_i/8, & \lambda_i > 8192\ \text{(29 low-freq. pairs)}\end{cases}`
  ],
  'Build the cos / sin phase table for the whole sequence': [
    tex`\phi_{ti} = t\,\widetilde\theta_i,\qquad \Phi_t = [\,\phi_{t,0},\ldots,\phi_{t,63}\,\Vert\,\phi_{t,0},\ldots,\phi_{t,63}\,]`,
    tex`C_t = \cos(\Phi_t),\qquad R_t = \sin(\Phi_t)\in\mathbb R^{128}`
  ],

  'Reshape into 32 Q heads and 8 KV heads': [
    tex`Q_h\in\mathbb R^{T\times 128}\ (h=0\ldots 31),\qquad K_g,V_g\in\mathbb R^{T\times 128}\ (g=0\ldots 7)`
  ],
  'Front/back half pairing rotate_half': [
    tex`\operatorname{rotate\_half}(u)=[\,-u_{64:128}\,\Vert\,u_{0:64}\,]`
  ],
  'Apply the pairwise planar rotary position encoding (RoPE)': [
    tex`\widetilde q_{th} = q_{th}\odot C_t + \operatorname{rotate\_half}(q_{th})\odot R_t,\qquad \widetilde k_{tg} = k_{tg}\odot C_t + \operatorname{rotate\_half}(k_{tg})\odot R_t`,
    tex`\begin{pmatrix}\widetilde q_{th,i}\\ \widetilde q_{th,i+64}\end{pmatrix}=\begin{pmatrix}\cos\phi_{ti} & -\sin\phi_{ti}\\ \sin\phi_{ti} & \cos\phi_{ti}\end{pmatrix}\begin{pmatrix}q_{th,i}\\ q_{th,i+64}\end{pmatrix}`
  ],

  'repeat_kv maps the 32:8 head groups': [
    tex`\widetilde K^{\mathrm{rep}}_h = \widetilde K_{\lfloor h/4\rfloor},\qquad V^{\mathrm{rep}}_h = V_{\lfloor h/4\rfloor},\qquad h\in\{0,\ldots,31\}`
  ],
  'Scale by √128 and apply the causal mask': [
    tex`A_{h,ij}=\begin{cases}S_{h,ij}/\sqrt{128}, & j\le i\\ -\infty, & j>i\end{cases}`
  ],
  'FP32 causal softmax': [
    tex`P_{h,ij}=\frac{\exp(A_{h,ij})}{\sum_{u=0}^{i}\exp(A_{h,iu})}`
  ],

  'Concatenate the 32 head outputs': tex`(O_{\mathrm{cat}})_{t,:}=\operatorname{concat}_{h=0}^{31}(O_h)_{t,:}`,
  'Residual add, single stream': tex`H'_{td}=H_{td}+Y_{td}`,

  'SwiGLU gated activation': [
    lineStep(
      'Element-wise SiLU-gated product',
      [
        tex`F_{tj}=\operatorname{SiLU}(G_{tj})\,U_{tj},\qquad \operatorname{SiLU}(x)=\frac{x}{1+e^{-x}}`
      ],
      '[T, 14336] ⊙ [T, 14336] → [T, 14336]',
      'Two bias-free branches with a gate: the gate branch passes through the smooth, non-monotonic SiLU and then scales the up (content) branch element by element.',
      [tex`G=(2,0,-1,-2),\,U=(1.5,1.2,2,1)\Rightarrow F\approx(2.642,0,-0.538,-0.238)`]
    )
  ],

  'Take the last position': tex`(X_{\mathrm{last}})_{b,:}=X_{b,T-1,:}`,
  'Sample, or take the argmax': [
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
