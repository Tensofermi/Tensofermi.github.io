// A simple operator keeps the group's existing shape and implementation note.
// Multi-stage operators supply a separate shape and explanation for each step.
const lessons = {
  'Rotate the last 64 dims': [tex`\begin{pmatrix}u'\\v'\end{pmatrix}=\begin{pmatrix}\cos\theta&-\sin\theta\\\sin\theta&\cos\theta\end{pmatrix}\begin{pmatrix}u\\v\end{pmatrix}`,tex`x'=[\,x_{1:448}\ \Vert\ \operatorname{rot}(x_{449:512})\,]`],
  'Split out the head axis': tex`Q_{tnd}=(Q_{\mathrm{flat}})_{t,512n+d}`,
  'Write the window and read': [tex`C_{b,\,t\bmod 128,\,:}\leftarrow\operatorname{FP8}(\operatorname{RoPE}(Z_{\mathrm{norm}}[t,:],t))`,tex`\mathcal W_t=\{\max(0,t-127),\ldots,t\}`],
  'Gather the valid entries':tex`V_{j,:}=\mathrm{KV}_{I_j,:},\qquad 1\le j\le J`,
  'Normalisation with a sink': [
    lineStep('Scale the attention scores',tex`A_{nj}=\frac{S_{nj}}{\sqrt{512}}`,'[64, J] → [64, J]','Each head handles the J positions visible to the current query on its own.'),
    lineStep('Add the sink and normalise',[tex`D_n=\exp(\beta_n)+\sum_{u=1}^{J}\exp(A_{nu})`,tex`P_{nj}=\frac{\exp(A_{nj})}{D_n}`],'[64, J] → [64, J]','Each head has a learned sink score β. It joins the denominator but has no value row.')
  ],
  'Undo the position rotation on the output':tex`O_{\mathrm{rot}}=\operatorname{RoPE}^{-1}(O,t)`,
  'Split the heads into 8 groups':tex`G_g=\operatorname{concat}\bigl((O_{\mathrm{rot}})_{8g},\ldots,(O_{\mathrm{rot}})_{8g+7}\bigr)`,
  'Split heads, rotate, quantise': [tex`Q_I^{(t)}=\operatorname{reshape}_{32\times128}(Q_I[t,:])`,tex`\widehat Q_I^{(t)}=\operatorname{FP4}\bigl(\operatorname{RoPE}_{64}(Q_I^{(t)},t)\bigr)`],
  'Combine scores across heads': [
    lineStep('ReLU per head',tex`R_{nj}=\max(0,S_{nj})`,'[32, C] → [32, C]','Negative match scores are zeroed before merging.'),
    lineStep('Sum with the head weights',tex`u_j=\frac{1}{\sqrt{128\cdot32}}\sum_{n=1}^{32} A_{tn}R_{nj}`,'[32, C] → [C]','For each candidate position, multiply by the head weight, then sum over the 32 heads.')
  ],
  'Select global addresses': [tex`\mathcal V_t=\{j:j\in\mathcal C_t,\ j\,\rho+\rho-1\le t\}`,tex`I_t=\operatorname{TopK}_{\min(512,|\mathcal V_t|)}\bigl((u_j)_{j\in\mathcal V_t}\bigr)`],
  'Rotate and cache the index keys':tex`\widehat K_I=\operatorname{FP4}\bigl(\operatorname{RoPE}_{64}(K_{I,\mathrm{norm}},p)\bigr)`,
  'Per-channel pooling within a group': [
    lineStep('Normalise across the two positions',tex`\alpha_{grc}=\frac{\exp(G_{2g+r,c})}{\sum_{u=0}^{1}\exp(G_{2g+u,c})}`,'[S, 512] → [2, 512] per group','For a fixed group g and channel c, softmax only over the two positions in the group.'),
    lineStep('Weighted merge per channel',tex`Z_{gc}=\alpha_{g0c}V_{2g,c}+\alpha_{g1c}V_{2g+1,c}`,'[S, 512] → [⌊S/2⌋, 512]','Every two positions produce one compressed entry.')
  ],
  'Store the main cache':tex`\mathrm{KV}_{\mathrm{main}}=\operatorname{FP4}\bigl(\operatorname{RoPE}(Z_{\mathrm{norm}},p_g)\bigr)`,
  'Clipping and SwiGLU': [
    lineStep('Clip both branches',[tex`g_{ij}=\min(G_{ij},10)`,tex`u_{ij}=\max(-10,\min(U_{ij},10))`],'two [N, 2304] → g, u','The gate gets an upper bound; up gets both bounds. The two branches are still independent here.',[tex`G=(12,-1),\quad U=(-12,2)`,tex`g=(10,-1),\quad u=(-10,2)`]),
    lineStep('SiLU on the gate',[tex`\sigma(z)=\frac{1}{1+\exp(-z)}`,tex`F_{ij}=g_{ij}\,\sigma(g_{ij})`],'[N, 2304] → [N, 2304]','Computed element by element. The up branch is kept for the next step.',[tex`F=(\operatorname{SiLU}(10),\operatorname{SiLU}(-1))`,tex`F\approx(9.99955,-0.26894)`]),
    lineStep('Multiply the two branches element-wise',[tex`A=F\odot u`,tex`A_{ij}=F_{ij}\,u_{ij}`],'two [N, 2304] → [N, 2304]','The two values of the same token and intermediate channel are multiplied; the channel axis is kept.',[tex`A=(F_1\cdot(-10), F_2\cdot2)`,tex`A\approx(-99.99546,-0.53788)`])
  ],
  'Multiply by the routing weight':tex`A'_{tj}=w_{te}\,A_{tj}`,
  'Sum over the 4 residual streams':tex`h_{td}=\sum_{r=0}^{3}a_{tr}H_{trd}`,
  'Encode the input sequence':tex`\mathrm{id}_{bt}=\operatorname{tokenize}(s_b)_t`,
  'Read weight rows':[tex`(X_{\mathrm{emb}})_{bt,:}=(E_{\mathrm{tok}})_{\mathrm{id}_{bt},:}`,tex`(X_{\mathrm{emb}})_{btd}=\sum_{v=0}^{129279}\mathbf{1}[\mathrm{id}_{bt}=v]\,(E_{\mathrm{tok}})_{vd}`],
  'Unfold RGB patches':tex`(P_X)_{p,:}=\operatorname{vec}\bigl(\mathrm{patch}_p\bigr)\in\mathbb R^{588}`,
  'SwiGLU': [
    lineStep('Split the projection result',tex`[G\,\Vert\,U]=Z_{gu}`,'[P, 5632] → two [P, 2816]','Splits the fused projection evenly along the feature axis into gate and content branches.'),
    lineStep('Activate and multiply element-wise',[tex`D_{ij}=\frac{G_{ij}}{1+\exp(-G_{ij})}`,tex`F_{ij}=D_{ij}\,U_{ij}`],'[P, 2816] → [P, 2816]','Only G passes through SiLU. The activated values scale the matching channels of U.')
  ],
  'Pad and rearrange':[tex`X_p=\operatorname{pad}_{3}(X_{\mathrm{vis}})`,tex`U_{g,:}=\operatorname{unfold}_{3\times3,\,s=3}(X_p)_{g,:}`],
  'Replace the image slots':tex`(X_{\mathrm{emb}})_{i_p,:}\leftarrow Y_{p,:},\quad i_p\in\mathcal I_{\mathrm{image}}`,
  'Add a stream axis and copy':tex`H^{(0)}_{btrd}=(X_{\mathrm{emb}})_{btd},\qquad r\in\{0,1,2,3\}`,
  'Initialise the read coefficients':tex`a_0=\begin{pmatrix}1&0&0&0\end{pmatrix}`,
  'Max over every 8 positions':tex`v_g=\max_{0\le j<8}\,u_{8g+j}`,
  'Filter blocks and expand addresses':[tex`v_{g_{\mathrm{last}}}\leftarrow+\infty`,tex`\mathcal B=\operatorname{TopK}_{\min(2048,N_{\mathrm{blocks}})}(v)`,tex`\mathcal P=\{j:\lfloor j/8\rfloor\in\mathcal B,\ j\in\mathcal V_t\}`],
  'Reuse the source layer’s cache':tex`\mathrm{KV}^{(\ell)}_{\mathrm{global}}\leftarrow\mathrm{KV}^{(\ell_{\mathrm{src}})}_{\mathrm{global}}`,
  'Read the position list':tex`I_t^{(\ell)}\leftarrow I_t^{(\ell_{\mathrm{idx}})}`,
  'Scatter-add':tex`Y_{td}=(Y_{\mathrm{shared}})_{td}+\sum_{e\in I_t}(Y_e)_{td}`,
  'Split the 24 coefficients':[
    lineStep('Rescale by the RMS of the flattened input',[tex`d_t=\sqrt{\frac{1}{20480}\sum_{j=1}^{20480}(H_f)_{tj}^{2}+\varepsilon}`,tex`\widehat M_{tj}=M_{tj}/d_t`],'[T, 24] → [T, 24]','The 24 projected components of each token share one denominator.'),
    lineStep('Split into three groups and apply the affine map',[tex`[M_1\,\Vert\,M_2\,\Vert\,M_3]=\widehat M`,tex`u_j=\alpha_j M_j+b_j,\quad j=1,2,3`],'24 → 4 + 4 + 16','Each group shares one learned scale; each component has its own bias.'),
    lineStep('Produce the read and write gates',[tex`a_{\mathrm{pre}}=\sigma(u_1)+\varepsilon`,tex`a_{\mathrm{post}}=2\sigma(u_2)`],'per token → two groups of [4]','pre is the next sub-block’s read coefficients; post distributes the current sub-block’s output back to the four streams.'),
    lineStep('Initialise the 4 × 4 mixing matrix',[tex`U=\operatorname{reshape}_{4\times4}(u_3)`,tex`A_{ij}=\frac{\exp(U_{ij})}{\sum_k\exp(U_{ik})}+\varepsilon`,tex`C^{(1)}_{ij}=\frac{A_{ij}}{\sum_k A_{kj}+\varepsilon}`],'per token → [4, 4]','Row-wise softmax plus ε first, then column normalisation.'),
    lineStep('Alternate row and column normalisation',[tex`B_{ij}^{(n)}=\frac{C_{ij}^{(n)}}{\sum_k C_{ik}^{(n)}+\varepsilon}`,tex`C_{ij}^{(n+1)}=\frac{B_{ij}^{(n)}}{\sum_k B_{kj}^{(n)}+\varepsilon}`,tex`C=C^{(20)}`],'[4, 4] → [4, 4]','Repeat the row and column normalisation from n = 1 to 19, and mix the four old residual streams with the final C.')
  ],
  'Element-wise add':tex`H'_{rd}=R_{rd}+U_{rd}`,
  'Take the last four addresses':tex`c_j=\operatorname{map}(\mathrm{id}_{t-j}),\qquad 0\le j<4`,
  'Build hashes order by order':[tex`z_n=\bigoplus_{j=0}^{n-1}(c_j m_j),\quad n\in\{2,3,4\}`,tex`a_{nm}=(z_n\bmod p_{nm})+o_{nm}`],
  'Fetch table rows and concatenate':tex`(E_{\mathrm{mem}})_{t,:}=\operatorname{concat}_{m=1}^{24}\bigl(\operatorname{dequant}(M[a_{tm},:])\bigr)`,
  'Split and score each stream':[tex`[K_1\,\Vert\,K_2\,\Vert\,K_3\,\Vert\,K_4\,\Vert\,V]=Z_{kv}`,tex`q_r=\operatorname{RMSNorm}_{\gamma_q}(H_r),\quad k_r=\operatorname{RMSNorm}_{\gamma_k}(K_r)`,tex`s_r=\frac{\sum_{d=1}^{5120}q_{rd}k_{rd}}{\sqrt{5120}}`],
  'Signed-square-root gate':[
    lineStep('Gates from the relevance scores',[tex`u_r=\operatorname{copysign}\bigl(\sqrt{\max(|s_r|,10^{-6})},s_r\bigr)`,tex`g_r=m_t\,\sigma(u_r)`],'per token [4] → [4]','m is the position mask; it is zero at image positions.'),
    lineStep('Write the memory back to each stream',tex`H'_{rd}=H_{rd}+g_r V_d`,'[4, 5120] + [4, 1] ⊙ [1, 5120]','The same value is scaled by each stream’s own gate and added to that stream’s old residual.')
  ],
  'Take the encoder output':[tex`M=\min(S,128)`,tex`R_j=(H_{\mathrm{enc}})_{S-M+j},\qquad 0\le j<M`],
  'Write back to the rolling window':tex`C_{t\bmod128,:}\leftarrow \mathrm{KV}_{t,:}`,
  'Switch the input range':tex`(X_{\mathrm{emb}})_{b,t+1,:}=(E_{\mathrm{tok}})_{\mathrm{id}_{b,t+1},:}`,
  'Pick the last position':tex`(X_{\mathrm{last}})_{b,:}=X_{b,S-1,:}`,
  'Sample or greedy':[tex`\tau=0:\quad \mathrm{id}_{t+1}=\arg\max_v (L_{\mathrm{vocab}})_v`,tex`\tau>0:\quad p_v=\frac{\exp((L_{\mathrm{vocab}})_v/\tau)}{\sum_j\exp((L_{\mathrm{vocab}})_j/\tau)},\quad \mathrm{id}_{t+1}\sim p`],
  'Gather per layer, then concatenate':[tex`\bar H_\ell=\tfrac14\sum_{r=0}^{3}H_{\ell,r}`,tex`Z=[\bar H_{37}\,\Vert\,\bar H_{38}\,\Vert\,\bar H_{39}]`],
  'Build the draft positions':tex`\mathbf{ID}_{\mathrm{draft}}=(\mathrm{id}_{\mathrm{current}},\mathrm{id}_{\mathrm{noise}},\mathrm{id}_{\mathrm{noise}},\mathrm{id}_{\mathrm{noise}},\mathrm{id}_{\mathrm{noise}})`,
  'Choose the verification length':[tex`p_i=\sigma(c_i)`,tex`P_{\mathrm{survive}}(k)=\prod_{i=1}^{k}p_i`],
  'Accept the draft prefix':[
    lineStep('Target model to a probability distribution',tex`p_i(v)=\frac{\exp((L_{\mathrm{target}})_{iv}/\tau)}{\sum_w\exp((L_{\mathrm{target}})_{iw}/\tau)}`,'[K+1, 129280]','Temperature softmax over the main model’s logits at draft positions 1…K and the final bonus position K+1.'),
    lineStep('Acceptance probability of each draft token',tex`\rho_i=\min\!\left(1,\,\frac{p_i(x_i)}{\max(q_i(x_i),\,10^{-8})}\right)`,'[K] → [K]','Take the ratio of draft token xᵢ’s probability under the main model pᵢ and the draft model qᵢ, capped at 1.'),
    lineStep('Rejection-sampling pass flags',tex`u_i\sim\mathcal U(0,1),\qquad a_i=\mathbf 1[u_i<\rho_i]\in\{0,1\}`,'[K] → {0, 1}^K','Draw an independent uniform random number and compare it with the acceptance probability; with greedy τ = 0 this is the same as checking whether xᵢ equals argmax pᵢ.'),
    lineStep('Prefix-survival indicators',tex`\pi_k=\prod_{i=1}^{k}a_i`,'[K] → {0, 1}^K','Running product over positions (cumprod): once some aᵢ = 0, that πₖ and every later one drops to zero.'),
    lineStep('Length of the accepted prefix',tex`n_{\mathrm{accepted}}=\sum_{k=1}^{K}\pi_k`,'[K] → integer 0…K','Counts how many draft tokens pass in a row from the start; if n_accepted < K, the first rejected position is j* = n_accepted + 1.'),
    lineStep('First rejection: resample from the residual distribution',[
      tex`p_{\mathrm{res}}(v)=\frac{\max(0,\,p_{j^*}(v)-q_{j^*}(v))}{\sum_w\max(0,\,p_{j^*}(w)-q_{j^*}(w))}`,
      tex`x_{\mathrm{tail}}\sim p_{\mathrm{res}}`
    ],'Branch A · n_accepted < K','Keeps only the positive part of the main-minus-draft probability difference and renormalises, so the replacement token follows the main model’s distribution exactly.'),
    lineStep('All accepted: the main model samples a bonus token',tex`x_{\mathrm{tail}}\sim p_{K+1}`,'Branch B · n_accepted = K','When all K drafts pass, one extra free token is sampled from the main model’s distribution already computed at position K+1.'),
    lineStep('Concatenate the tokens committed this round',tex`Y_{\mathrm{commit}}=[\,x_1,\ldots,x_{n_{\mathrm{accepted}}},\,x_{\mathrm{tail}}\,]`,'Produces n_accepted + 1 tokens','However many drafts are accepted, each round commits n_accepted + 1 strictly unbiased tokens (at least 1, at most K + 1).')
  ],
  'Merge the trunk window and the draft positions':tex`V=[\,\mathrm{KV}_{\mathrm{window}}\,;\,\mathrm{KV}_{\mathrm{draft}}\,]`,
  'Merge':tex`Y_{td}=\operatorname{shared}(X_d)_{td}+\sum_{e\in I_t}(Y_e)_{td}`
};


const afterProduct = {
  'Linear projection': [lineStep('Broadcast and add the patch bias',tex`(X_{\mathrm{vis}})_{pj}=Z_{pj}+(b_p)_j`,'[P, 1024] + [1024] → [P, 1024]','The same bias vector is added to every row.')],
  'Fused QKV projection': [
    lineStep('Add the bias, then split into Q, K, V',tex`[Q\,\Vert\,K\,\Vert\,V]=Z_{qkv}+\mathbf1 b_{qkv}^{\top}`,'[P, 3072] → three [P, 16, 64]','Splits three projections along the channels, then each into 16 heads.'),
    lineStep('2D rotation of Q and K',[tex`\widetilde Q_n=\operatorname{RoPE}_{2D}(Q_n)`,tex`\widetilde K_n=\operatorname{RoPE}_{2D}(K_n)`],'two [P, 64] → two [P, 64] per head','The rotation angle depends on the patch’s row and column in the image. V is used directly for reading.')
  ],
  'Per-head scores':[lineStep('Softmax over key positions',tex`(P_n)_{ij}=\frac{\exp(S_{ij}/8)}{\sum_{u=1}^{P}\exp(S_{iu}/8)}`,'[P, P] → [P, P]','The head width is 64, so the scale factor is 1/√64. Every patch can read the whole image.')],
  'Project back to the residual':[
    lineStep('Add the output bias and the residual',[tex`A'=A+\mathbf1 b_o^{\top}`,tex`Y=X_{\mathrm{vis}}+A'`],'[P, 1024] → [P, 1024]','Adds this attention update back to the patch vectors that entered the vision block.'),
    rms('Pre-FFN normalisation','Y',1024,'P')
  ],
  'Feed-forward output':[lineStep('Add to the feed-forward input residual',tex`X_{\mathrm{vis,out}}=Y+Z`,'two [P, 1024] → [P, 1024]','This is the vision block’s output. After the last block a final RMSNorm is also applied.')],
  'Layer 1':[
    lineStep('Add the first-layer bias',tex`D=A+\mathbf1 b_1^{\top}`,'[P′, 5120] + [5120] → [P′, 5120]'),
    lineStep('Element-wise GELU',tex`F_{ij}=\frac{D_{ij}}{2}\left(1+\operatorname{erf}\frac{D_{ij}}{\sqrt2}\right)`,'[P′, 5120] → [P′, 5120]','Sends the activated F into the second projection.')
  ],
  'Layer 2':[lineStep('Add the second-layer bias',tex`Y=Z+\mathbf1 b_2^{\top}`,'[P′, 5120] + [5120] → [P′, 5120]','Each image slot gets one vector of the language trunk’s width.')],
  'Correction from the previous draft token':[lineStep('Add the two vocabulary scores',tex`L_i=(L_{\mathrm{base}})_i+\Delta(\mathrm{id}_{\mathrm{prev}})`,'two [B, 129280] per position → [B, 129280]','Sample from the corrected scores, then use the chosen token’s embedding to correct the next position.')]
};
function op(name,shape,note) {
  const item=lessons[name];
  if (!item) throw Error('Missing lesson '+name);
  return Array.isArray(item) && item[0].name ? item : lineStep(name,item,shape,note);
}

