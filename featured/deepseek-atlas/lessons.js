// A simple operator keeps the group's existing shape and implementation note.
// Multi-stage operators supply a separate shape and explanation for each step.
const lessons = {
  '旋转最后 64 维': [tex`\begin{pmatrix}u'\\v'\end{pmatrix}=\begin{pmatrix}\cos\theta&-\sin\theta\\\sin\theta&\cos\theta\end{pmatrix}\begin{pmatrix}u\\v\end{pmatrix}`,tex`x'=[\,x_{1:448}\ \Vert\ \operatorname{rot}(x_{449:512})\,]`],
  '拆出头轴': tex`Q_{tnd}=(Q_{\mathrm{flat}})_{t,512n+d}`,
  '写窗口并读取': [tex`C_{b,\,t\bmod 128,\,:}\leftarrow\operatorname{FP8}(\operatorname{RoPE}(Z_{\mathrm{norm}}[t,:],t))`,tex`\mathcal W_t=\{\max(0,t-127),\ldots,t\}`],
  '收集有效条目':tex`V_{j,:}=\mathrm{KV}_{I_j,:},\qquad 1\le j\le J`,
  '带 sink 的归一化': [
    lineStep('缩放注意力分数',tex`A_{nj}=\frac{S_{nj}}{\sqrt{512}}`,'[64, J] → [64, J]','每个头单独处理当前查询可见的 J 个位置。'),
    lineStep('加入 sink 并归一化',[tex`D_n=\exp(\beta_n)+\sum_{u=1}^{J}\exp(A_{nu})`,tex`P_{nj}=\frac{\exp(A_{nj})}{D_n}`],'[64, J] → [64, J]','每个头有一个可学习的 sink 分数 β。它参与分母，没有对应的 value 行。')
  ],
  '撤销输出上的位置旋转':tex`O_{\mathrm{rot}}=\operatorname{RoPE}^{-1}(O,t)`,
  '将头划为 8 组':tex`G_g=\operatorname{concat}\bigl((O_{\mathrm{rot}})_{8g},\ldots,(O_{\mathrm{rot}})_{8g+7}\bigr)`,
  '拆头、旋转、量化': [tex`Q_I^{(t)}=\operatorname{reshape}_{32\times128}(Q_I[t,:])`,tex`\widehat Q_I^{(t)}=\operatorname{FP4}\bigl(\operatorname{RoPE}_{64}(Q_I^{(t)},t)\bigr)`],
  '跨头合成分数': [
    lineStep('逐头执行 ReLU',tex`R_{nj}=\max(0,S_{nj})`,'[32, C] → [32, C]','负的匹配分数在合并前被置零。'),
    lineStep('用头权重求和',tex`u_j=\frac{1}{\sqrt{128\cdot32}}\sum_{n=1}^{32} A_{tn}R_{nj}`,'[32, C] → [C]','对同一候选位置，先乘对应头权重，再沿 32 个头求和。')
  ],
  '选出全局地址': [tex`\mathcal V_t=\{j:j\in\mathcal C_t,\ j\,\rho+\rho-1\le t\}`,tex`I_t=\operatorname{TopK}_{\min(512,|\mathcal V_t|)}\bigl((u_j)_{j\in\mathcal V_t}\bigr)`],
  '旋转并缓存索引键':tex`\widehat K_I=\operatorname{FP4}\bigl(\operatorname{RoPE}_{64}(K_{I,\mathrm{norm}},p)\bigr)`,
  '组内逐通道池化': [
    lineStep('在两个位置间归一化',tex`\alpha_{grc}=\frac{\exp(G_{2g+r,c})}{\sum_{u=0}^{1}\exp(G_{2g+u,c})}`,'[S, 512] → 每组 [2, 512]','固定组 g 和通道 c，只沿组内的两个位置做 softmax。'),
    lineStep('按通道加权合并',tex`Z_{gc}=\alpha_{g0c}V_{2g,c}+\alpha_{g1c}V_{2g+1,c}`,'[S, 512] → [⌊S/2⌋, 512]','每完成两个位置，产生一个压缩条目。')
  ],
  '保存主缓存':tex`\mathrm{KV}_{\mathrm{main}}=\operatorname{FP4}\bigl(\operatorname{RoPE}(Z_{\mathrm{norm}},p_g)\bigr)`,
  '裁剪与 SwiGLU': [
    lineStep('裁剪两个分支',[tex`g_{ij}=\min(G_{ij},10)`,tex`u_{ij}=\max(-10,\min(U_{ij},10))`],'两个 [N, 2304] → g, u','gate 设上限，up 同时设上下限。两支在这里仍独立。',[tex`G=(12,-1),\quad U=(-12,2)`,tex`g=(10,-1),\quad u=(-10,2)`]),
    lineStep('在 gate 上执行 SiLU',[tex`\sigma(z)=\frac{1}{1+\exp(-z)}`,tex`F_{ij}=g_{ij}\,\sigma(g_{ij})`],'[N, 2304] → [N, 2304]','逐个元素计算。up 分支保留到下一步。',[tex`F=(\operatorname{SiLU}(10),\operatorname{SiLU}(-1))`,tex`F\approx(9.99955,-0.26894)`]),
    lineStep('两支逐元素相乘',[tex`A=F\odot u`,tex`A_{ij}=F_{ij}\,u_{ij}`],'两个 [N, 2304] → [N, 2304]','同一 token、同一中间通道的两个值相乘，保留通道轴。',[tex`A=(F_1\cdot(-10), F_2\cdot2)`,tex`A\approx(-99.99546,-0.53788)`])
  ],
  '乘路由权重':tex`A'_{tj}=w_{te}\,A_{tj}`,
  '沿 4 路残差求和':tex`h_{td}=\sum_{r=0}^{3}a_{tr}H_{trd}`,
  '编码输入序列':tex`\mathrm{id}_{bt}=\operatorname{tokenize}(s_b)_t`,
  '按行读取权重':[tex`(X_{\mathrm{emb}})_{bt,:}=(E_{\mathrm{tok}})_{\mathrm{id}_{bt},:}`,tex`(X_{\mathrm{emb}})_{btd}=\sum_{v=0}^{129279}\mathbf{1}[\mathrm{id}_{bt}=v]\,(E_{\mathrm{tok}})_{vd}`],
  '展开 RGB 小块':tex`(P_X)_{p,:}=\operatorname{vec}\bigl(\mathrm{patch}_p\bigr)\in\mathbb R^{588}`,
  'SwiGLU': [
    lineStep('拆分投影结果',tex`[G\,\Vert\,U]=Z_{gu}`,'[P, 5632] → 两个 [P, 2816]','沿特征轴把融合投影等分成门控和内容两支。'),
    lineStep('激活并逐元素相乘',[tex`D_{ij}=\frac{G_{ij}}{1+\exp(-G_{ij})}`,tex`F_{ij}=D_{ij}\,U_{ij}`],'[P, 2816] → [P, 2816]','只有 G 经过 SiLU。激活后的值调节 U 对应通道。')
  ],
  '补齐并重排':[tex`X_p=\operatorname{pad}_{3}(X_{\mathrm{vis}})`,tex`U_{g,:}=\operatorname{unfold}_{3\times3,\,s=3}(X_p)_{g,:}`],
  '替换图像槽':tex`(X_{\mathrm{emb}})_{i_p,:}\leftarrow Y_{p,:},\quad i_p\in\mathcal I_{\mathrm{image}}`,
  '增加流轴并复制':tex`H^{(0)}_{btrd}=(X_{\mathrm{emb}})_{btd},\qquad r\in\{0,1,2,3\}`,
  '初始化读取系数':tex`a_0=\begin{pmatrix}1&0&0&0\end{pmatrix}`,
  '每 8 个位置取最大值':tex`v_g=\max_{0\le j<8}\,u_{8g+j}`,
  '筛块并展开地址':[tex`v_{g_{\mathrm{last}}}\leftarrow+\infty`,tex`\mathcal B=\operatorname{TopK}_{\min(2048,N_{\mathrm{blocks}})}(v)`,tex`\mathcal P=\{j:\lfloor j/8\rfloor\in\mathcal B,\ j\in\mathcal V_t\}`],
  '沿用源层缓存':tex`\mathrm{KV}^{(\ell)}_{\mathrm{global}}\leftarrow\mathrm{KV}^{(\ell_{\mathrm{src}})}_{\mathrm{global}}`,
  '读取位置列表':tex`I_t^{(\ell)}\leftarrow I_t^{(\ell_{\mathrm{idx}})}`,
  'Scatter-add':tex`Y_{td}=(Y_{\mathrm{shared}})_{td}+\sum_{e\in I_t}(Y_e)_{td}`,
  '拆分 24 个系数':[
    lineStep('按展平输入的 RMS 缩放',[tex`d_t=\sqrt{\frac{1}{20480}\sum_{j=1}^{20480}(H_f)_{tj}^{2}+\varepsilon}`,tex`\widehat M_{tj}=M_{tj}/d_t`],'[T, 24] → [T, 24]','每个 token 的 24 个投影分量共享同一分母。'),
    lineStep('拆出三组并施加仿射变换',[tex`[M_1\,\Vert\,M_2\,\Vert\,M_3]=\widehat M`,tex`u_j=\alpha_j M_j+b_j,\quad j=1,2,3`],'24 → 4 + 4 + 16','每组共享一个学习到的缩放系数，每个分量有自己的偏置。'),
    lineStep('生成读写门控',[tex`a_{\mathrm{pre}}=\sigma(u_1)+\varepsilon`,tex`a_{\mathrm{post}}=2\sigma(u_2)`],'每个 token → 两组 [4]','pre 是下一子块的读取系数，post 把当前子块的输出分配回四路。'),
    lineStep('初始化 4 × 4 混合矩阵',[tex`U=\operatorname{reshape}_{4\times4}(u_3)`,tex`A_{ij}=\frac{\exp(U_{ij})}{\sum_k\exp(U_{ik})}+\varepsilon`,tex`C^{(1)}_{ij}=\frac{A_{ij}}{\sum_k A_{kj}+\varepsilon}`],'每个 token → [4, 4]','先按行做 softmax 并加上 ε，再按列归一化。'),
    lineStep('迭代行、列归一化',[tex`B_{ij}^{(n)}=\frac{C_{ij}^{(n)}}{\sum_k C_{ik}^{(n)}+\varepsilon}`,tex`C_{ij}^{(n+1)}=\frac{B_{ij}^{(n)}}{\sum_k B_{kj}^{(n)}+\varepsilon}`,tex`C=C^{(20)}`],'[4, 4] → [4, 4]','从 n = 1 到 19 重复行、列归一化，用最终的 C 混合四路旧残差。')
  ],
  '逐元素相加':tex`H'_{rd}=R_{rd}+U_{rd}`,
  '取最近四个地址':tex`c_j=\operatorname{map}(\mathrm{id}_{t-j}),\qquad 0\le j<4`,
  '逐阶构造哈希':[tex`z_n=\bigoplus_{j=0}^{n-1}(c_j m_j),\quad n\in\{2,3,4\}`,tex`a_{nm}=(z_n\bmod p_{nm})+o_{nm}`],
  '取表行并拼接':tex`(E_{\mathrm{mem}})_{t,:}=\operatorname{concat}_{m=1}^{24}\bigl(\operatorname{dequant}(M[a_{tm},:])\bigr)`,
  '拆分并计算各路相关度':[tex`[K_1\,\Vert\,K_2\,\Vert\,K_3\,\Vert\,K_4\,\Vert\,V]=Z_{kv}`,tex`q_r=\operatorname{RMSNorm}_{\gamma_q}(H_r),\quad k_r=\operatorname{RMSNorm}_{\gamma_k}(K_r)`,tex`s_r=\frac{\sum_{d=1}^{5120}q_{rd}k_{rd}}{\sqrt{5120}}`],
  '带符号平方根门控':[
    lineStep('由相关度生成门控',[tex`u_r=\operatorname{copysign}\bigl(\sqrt{\max(|s_r|,10^{-6})},s_r\bigr)`,tex`g_r=m_t\,\sigma(u_r)`],'每个 token 的 [4] → [4]','m 为位置掩码，图像位置为零。'),
    lineStep('将记忆写回各路',tex`H'_{rd}=H_{rd}+g_r V_d`,'[4, 5120] + [4, 1] ⊙ [1, 5120]','同一 value 由各路自己的门控缩放，再与该路旧残差相加。')
  ],
  '截取编码器输出':[tex`M=\min(S,128)`,tex`R_j=(H_{\mathrm{enc}})_{S-M+j},\qquad 0\le j<M`],
  '写回滚动窗口':tex`C_{t\bmod128,:}\leftarrow \mathrm{KV}_{t,:}`,
  '切换输入范围':tex`(X_{\mathrm{emb}})_{b,t+1,:}=(E_{\mathrm{tok}})_{\mathrm{id}_{b,t+1},:}`,
  '选择末位置':tex`(X_{\mathrm{last}})_{b,:}=X_{b,S-1,:}`,
  '采样或贪心':[tex`\tau=0:\quad \mathrm{id}_{t+1}=\arg\max_v (L_{\mathrm{vocab}})_v`,tex`\tau>0:\quad p_v=\frac{\exp((L_{\mathrm{vocab}})_v/\tau)}{\sum_j\exp((L_{\mathrm{vocab}})_j/\tau)},\quad \mathrm{id}_{t+1}\sim p`],
  '按层收集再拼接':[tex`\bar H_\ell=\tfrac14\sum_{r=0}^{3}H_{\ell,r}`,tex`Z=[\bar H_{37}\,\Vert\,\bar H_{38}\,\Vert\,\bar H_{39}]`],
  '构造草稿位置':tex`\mathbf{ID}_{\mathrm{draft}}=(\mathrm{id}_{\mathrm{current}},\mathrm{id}_{\mathrm{noise}},\mathrm{id}_{\mathrm{noise}},\mathrm{id}_{\mathrm{noise}},\mathrm{id}_{\mathrm{noise}})`,
  '选择验证长度':[tex`p_i=\sigma(c_i)`,tex`P_{\mathrm{survive}}(k)=\prod_{i=1}^{k}p_i`],
  '接受草稿前缀':[
    lineStep('目标模型转为概率分布',tex`p_i(v)=\frac{\exp((L_{\mathrm{target}})_{iv}/\tau)}{\sum_w\exp((L_{\mathrm{target}})_{iw}/\tau)}`,'[K+1, 129280]','对草稿位置 1…K 与末位奖励位置 K+1 的主模型 logits 做温度 Softmax。'),
    lineStep('计算草稿词元的接受概率',tex`\rho_i=\min\!\left(1,\,\frac{p_i(x_i)}{\max(q_i(x_i),\,10^{-8})}\right)`,'[K] → [K]','取出草稿提议词元 xᵢ 在主模型 pᵢ 与草稿模型 qᵢ 下的概率之比并截断到 1。'),
    lineStep('拒绝采样判定通过标记',tex`u_i\sim\mathcal U(0,1),\qquad a_i=\mathbf 1[u_i<\rho_i]\in\{0,1\}`,'[K] → {0, 1}^K','独立抽取均匀随机数与接受概率比较；τ=0 贪心时等价于检查 xᵢ 是否等于 argmax pᵢ。'),
    lineStep('计算连续前缀通过指示量',tex`\pi_k=\prod_{i=1}^{k}a_i`,'[K] → {0, 1}^K','按位置做累乘（cumprod）：一旦某位 aᵢ = 0，该位及之后所有 πₖ 立刻归零。'),
    lineStep('求出连续接受长度',tex`n_{\mathrm{accepted}}=\sum_{k=1}^{K}\pi_k`,'[K] → 整数 0…K','统计从开头连续通过的草稿 token 数；若 n_accepted < K，首个被拒位置为 j* = n_accepted + 1。'),
    lineStep('首次拒绝：残差分布补采',[
      tex`p_{\mathrm{res}}(v)=\frac{\max(0,\,p_{j^*}(v)-q_{j^*}(v))}{\sum_w\max(0,\,p_{j^*}(w)-q_{j^*}(w))}`,
      tex`x_{\mathrm{tail}}\sim p_{\mathrm{res}}`
    ],'分岔 A · n_accepted < K','只保留主模型高于草稿模型的正概率差并重新归一化，确保补采出的替代 token 严格符合主模型分布。'),
    lineStep('全部通过：主模型采奖励 token',tex`x_{\mathrm{tail}}\sim p_{K+1}`,'分岔 B · n_accepted = K','全部 K 个草稿均通过时，直接利用主模型已在第 K+1 位置算好的分布多采 1 个免费 token。'),
    lineStep('拼接本轮提交词元序列',tex`Y_{\mathrm{commit}}=[\,x_1,\ldots,x_{n_{\mathrm{accepted}}},\,x_{\mathrm{tail}}\,]`,'产出 n_accepted + 1 个 token','无论接受多少个草稿，本轮必定提交 n_accepted + 1 个严格无偏词元（至少 1 个、至多 K + 1 个）。')
  ],
  '合并主干窗口与草稿位置':tex`V=[\,\mathrm{KV}_{\mathrm{window}}\,;\,\mathrm{KV}_{\mathrm{draft}}\,]`,
  '汇合':tex`Y_{td}=\operatorname{shared}(X_d)_{td}+\sum_{e\in I_t}(Y_e)_{td}`
};


const afterProduct = {
  '线性投影': [lineStep('广播并加上 patch 偏置',tex`(X_{\mathrm{vis}})_{pj}=Z_{pj}+(b_p)_j`,'[P, 1024] + [1024] → [P, 1024]','同一偏置向量加到每一行。')],
  '融合 QKV 投影': [
    lineStep('加偏置，再拆成 Q、K、V',tex`[Q\,\Vert\,K\,\Vert\,V]=Z_{qkv}+\mathbf1 b_{qkv}^{\top}`,'[P, 3072] → 三个 [P, 16, 64]','沿通道拆出三个投影，再各自拆为 16 个头。'),
    lineStep('对 Q 和 K 施加二维旋转',[tex`\widetilde Q_n=\operatorname{RoPE}_{2D}(Q_n)`,tex`\widetilde K_n=\operatorname{RoPE}_{2D}(K_n)`],'两个 [P, 64] → 两个 [P, 64] / 头','旋转角取决于 patch 在图像中的行和列。V 直接用于读取。')
  ],
  '每头打分':[lineStep('沿键位置做 softmax',tex`(P_n)_{ij}=\frac{\exp(S_{ij}/8)}{\sum_{u=1}^{P}\exp(S_{iu}/8)}`,'[P, P] → [P, P]','头宽为 64，缩放因子为 1/√64。每个 patch 可以读取整张图像。')],
  '投影回残差':[
    lineStep('加输出偏置与残差',[tex`A'=A+\mathbf1 b_o^{\top}`,tex`Y=X_{\mathrm{vis}}+A'`],'[P, 1024] → [P, 1024]','将此次注意力的更新加回进入视觉块时的 patch 向量。'),
    rms('前馈前归一化','Y',1024,'P')
  ],
  '前馈输出':[lineStep('与前馈输入残差相加',tex`X_{\mathrm{vis,out}}=Y+Z`,'两个 [P, 1024] → [P, 1024]','这就是本视觉块的输出。最后一个块之后还会执行最终 RMSNorm。')],
  '第一层':[
    lineStep('加入第一层偏置',tex`D=A+\mathbf1 b_1^{\top}`,'[P′, 5120] + [5120] → [P′, 5120]'),
    lineStep('逐元素执行 GELU',tex`F_{ij}=\frac{D_{ij}}{2}\left(1+\operatorname{erf}\frac{D_{ij}}{\sqrt2}\right)`,'[P′, 5120] → [P′, 5120]','把激活后的 F 送入第二层投影。')
  ],
  '第二层':[lineStep('加入第二层偏置',tex`Y=Z+\mathbf1 b_2^{\top}`,'[P′, 5120] + [5120] → [P′, 5120]','每个图像槽得到一个语言主干宽度的向量。')],
  '前一草稿 token 的修正':[lineStep('将两路词表分数相加',tex`L_i=(L_{\mathrm{base}})_i+\Delta(\mathrm{id}_{\mathrm{prev}})`,'每位置的两个 [B, 129280] → [B, 129280]','从修正后的分数采样，再用选中 token 的嵌入修正下一位置。')]
};
function op(name,shape,note) {
  const item=lessons[name];
  if (!item) throw Error('Missing lesson '+name);
  return Array.isArray(item) && item[0].name ? item : lineStep(name,item,shape,note);
}

