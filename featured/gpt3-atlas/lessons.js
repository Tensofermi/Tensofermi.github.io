// GPT-3 175B formula lessons (Brown et al., 2020; Radford et al., 2019; Child et al., 2019).
const lessons = {
  'Byte-level BPE tokenisation': tex`\mathrm{id}_{bt}=\operatorname{BPE}(s_b)_t\in\{0,\ldots,50256\}`,
  'Embedding lookup': [
    tex`(X_{\mathrm{tok}})_{bt,:}=(E_{\mathrm{tok}})_{\mathrm{id}_{bt},:}`,
    tex`(X_{\mathrm{tok}})_{btd}=\sum_{v=0}^{50256}\mathbf{1}[\mathrm{id}_{bt}=v]\,(E_{\mathrm{tok}})_{vd}`
  ],
  'Look up by position index': tex`(X_{\mathrm{pos}})_{t,:}=(W_{\mathrm{pos}})_{t,:},\qquad 0\le t<2048`,
  'Add token and position embeddings': tex`H^{(0)}_{bt,:}=(X_{\mathrm{tok}})_{bt,:}+(X_{\mathrm{pos}})_{t,:}`,

  'Add the QKV bias and split into 96 heads': [
    lineStep('Add the fused projection bias', tex`Z'_{qkv}=Z_{qkv}+\mathbf 1 b_{qkv}^{\top}`, '[T, 36864] → [T, 36864]', 'Every GPT-3 linear layer has a learned bias.'),
    lineStep('Split out Q, K, V and 96 heads', tex`[\,Q\,\Vert\,K\,\Vert\,V\,]=Z'_{qkv},\qquad Q_h,K_h,V_h\in\mathbb R^{T\times 128}`, '[T, 36864] → 3 × [T, 96, 128]', '96 heads × 128 = 12,288; each layer caches the full K and V.')
  ],

  'Full causal mask and softmax': [
    lineStep('Scale by √128 and apply the lower-triangular mask', tex`A_{h,ij}=\begin{cases}S_{h,ij}/\sqrt{128}, & j\le i\\ -\infty, & j>i\end{cases}`, '[96, T, T]', 'Dense layer (even layers on this page): position i sees every earlier position 0…i.'),
    lineStep('Softmax over past positions', tex`P_{h,ij}=\frac{\exp(A_{h,ij})}{\sum_{u=0}^{i}\exp(A_{h,iu})}`, '[96, T, T]', 'Each head is normalised into its own probability distribution.')
  ],

  'Locally banded sparse mask and softmax': [
    lineStep('Illustration: banded + strided anchor set', tex`\mathcal A_i=\{j\le i:\ i-j<w\ \lor\ j\bmod w=0\}`, 'Illustrative rule: local band w + strided anchors', '[Basis] The GPT-3 paper (§2.1) only says dense attention alternates with locally banded sparse attention similar to the Sparse Transformer; it does not publish the parity, band width w or stride. A representative “band + stride” mask from the Sparse Transformer is used here to show the idea.'),
    lineStep('Scale and softmax over the sparse set', tex`P_{h,ij}=\begin{cases}\dfrac{\exp(S_{h,ij}/\sqrt{128})}{\sum_{u\in\mathcal A_i}\exp(S_{h,iu}/\sqrt{128})}, & j\in\mathcal A_i\\ 0, & j\notin\mathcal A_i\end{cases}`, '[96, T, T]', 'Positions outside the set get −∞ (probability exactly 0). Alternating with dense layers still covers the whole receptive field; the matrix stays [T, T] so it can multiply the values.')
  ],

  'Concatenate the 96 head outputs': tex`(O_{\mathrm{cat}})_{t,:}=\operatorname{concat}_{h=0}^{95}(O_h)_{t,:}`,
  'Add the output bias': tex`Y'_t=Y_t+b_o`,
  'Residual add, single stream': tex`H'_{td}=H_{td}+Y'_{td}`,

  'Add the up-projection bias and apply GELU': [
    lineStep('Add the first-layer bias', tex`D_{tj}=A_{tj}+(b_1)_j`, '[T, 49152] → [T, 49152]', 'Up-project to 4 × d_model = 49,152.'),
    lineStep('Apply the tanh-approximated GELU', tex`F_{tj}=\frac{D_{tj}}{2}\left(1+\tanh\!\left(\sqrt{\frac{2}{\pi}}\bigl(D_{tj}+0.044715\,D_{tj}^3\bigr)\right)\right)`, '[T, 49152] → [T, 49152]', 'GPT-2’s classic single-branch, ungated tanh-approximated GELU (unlike the modern gated SwiGLU).', [tex`D=(-2,0,2)\Rightarrow F\approx(-0.045,0,1.955)`])
  ],
  'Add the down-projection bias': tex`Y'_t=Y_t+b_2`,

  'Take the last position': tex`(X_{\mathrm{last}})_{b,:}=X_{b,T-1,:}`,
  'Sample, or take the argmax': [
    tex`\tau=0:\quad \mathrm{id}_{t+1}=\arg\max_v (L_{\mathrm{vocab}})_v`,
    tex`\tau>0:\quad p_v=\frac{\exp((L_{\mathrm{vocab}})_v/\tau)}{\sum_j\exp((L_{\mathrm{vocab}})_j/\tau)},\quad \mathrm{id}_{t+1}\sim p`
  ]
};

const afterProduct = {};
function op(name, shape, note) {
  const item = lessons[name];
  if (!item) throw Error('Missing GPT-3 lesson ' + name);
  return Array.isArray(item) && item[0].name ? item : lineStep(name, item, shape, note);
}
