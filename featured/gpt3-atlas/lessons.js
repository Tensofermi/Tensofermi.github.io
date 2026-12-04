// GPT-3 175B formula lessons (Brown et al., 2020; Radford et al., 2019; Child et al., 2019).
const lessons = {
  'Byte-level BPE 分词': tex`\mathrm{id}_{bt}=\operatorname{BPE}(s_b)_t\in\{0,\ldots,50256\}`,
  '词嵌入查表': [
    tex`(X_{\mathrm{tok}})_{bt,:}=(E_{\mathrm{tok}})_{\mathrm{id}_{bt},:}`,
    tex`(X_{\mathrm{tok}})_{btd}=\sum_{v=0}^{50256}\mathbf{1}[\mathrm{id}_{bt}=v]\,(E_{\mathrm{tok}})_{vd}`
  ],
  '按位置索引查表': tex`(X_{\mathrm{pos}})_{t,:}=(W_{\mathrm{pos}})_{t,:},\qquad 0\le t<2048`,
  '词嵌入与位置嵌入相加': tex`H^{(0)}_{bt,:}=(X_{\mathrm{tok}})_{bt,:}+(X_{\mathrm{pos}})_{t,:}`,

  '加 QKV 偏置并拆为 96 头': [
    lineStep('加上融合投影偏置', tex`Z'_{qkv}=Z_{qkv}+\mathbf 1 b_{qkv}^{\top}`, '[T, 36864] → [T, 36864]', 'GPT-3 线性层均含可学习偏置项。'),
    lineStep('拆出 Q、K、V 与 96 个头', tex`[\,Q\,\Vert\,K\,\Vert\,V\,]=Z'_{qkv},\qquad Q_h,K_h,V_h\in\mathbb R^{T\times 128}`, '[T, 36864] → 3 × [T, 96, 128]', '96 头 × 128 维 = 12,288；每层完整缓存 K、V。')
  ],

  '全因果掩码与 Softmax': [
    lineStep('按 √128 缩放并施加下三角掩码', tex`A_{h,ij}=\begin{cases}S_{h,ij}/\sqrt{128}, & j\le i\\ -\infty, & j>i\end{cases}`, '[96, T, T]', '偶数层：当前位置 i 可见所有历史位置 0…i。'),
    lineStep('沿历史位置做 Softmax', tex`P_{h,ij}=\frac{\exp(A_{h,ij})}{\sum_{u=0}^{i}\exp(A_{h,iu})}`, '[96, T, T]', '每个头独立归一化为概率分布。')
  ],

  '局部带状稀疏掩码与 Softmax': [
    lineStep('演示用局部带状稀疏集合（示意）', tex`\mathcal A_i=\{j\le i:\ i-j<w\ \lor\ j\bmod w=0\}`, '演示规则：局部带宽 w + 步长锚点', '【依据说明】GPT-3 原论文（§2.1）仅说明奇数层使用类似 Sparse Transformer 的局部带状稀疏注意力，未公开带宽 w 或具体步长规则；此处给出一种用于原理演示的代表性稀疏掩码。'),
    lineStep('在稀疏集合上缩放并 Softmax', tex`P_{h,ij}=\frac{\exp(S_{h,ij}/\sqrt{128})}{\sum_{u\in\mathcal A_i}\exp(S_{h,iu}/\sqrt{128})},\quad j\in\mathcal A_i`, '[96, T, |Aᵢ|]', '非集合位置权重恒为 0，与偶数层全因果 Dense 交替覆盖全局感受野。')
  ],

  '拼接 96 头输出': tex`(O_{\mathrm{cat}})_{t,:}=\operatorname{concat}_{h=0}^{95}(O_h)_{t,:}`,
  '加输出偏置': tex`Y'_t=Y_t+b_o`,
  '单路残差相加': tex`H'_{td}=H_{td}+Y'_{td}`,

  '加升维偏置与 GELU 激活': [
    lineStep('加第一层偏置', tex`D_{tj}=A_{tj}+(b_1)_j`, '[T, 49152] → [T, 49152]', '升维至 4 × d_model = 49,152 维。'),
    lineStep('执行 tanh 近似 GELU', tex`F_{tj}=\frac{D_{tj}}{2}\left(1+\tanh\!\left(\sqrt{\frac{2}{\pi}}\bigl(D_{tj}+0.044715\,D_{tj}^3\bigr)\right)\right)`, '[T, 49152] → [T, 49152]', 'GPT-2/3 经典无门控单分支 GELU 激活（区别于现代 SwiGLU / SiTU-GLU）。', [tex`D=(-2,0,2)\Rightarrow F\approx(-0.045,0,1.955)`])
  ],
  '加降维偏置': tex`Y'_t=Y_t+b_2`,

  '取序列末位置': tex`(X_{\mathrm{last}})_{b,:}=X_{b,S-1,:}`,
  '采样或贪心选下一词元': [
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
