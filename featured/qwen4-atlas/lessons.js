// Qwen4-35B-A3B formula lessons — grounded directly in huggingface/transformers modeling_qwen4_moe.py @ c7dbc44b.
const lessons = {
  // Text & Vision Input
  'Encode the input sequence': tex`\mathrm{id}_{bt}=\operatorname{tokenize}(s_b)_t`,
  'Read embedding rows': [
    tex`(X_{\mathrm{emb}})_{bt,:}=(E_{\mathrm{tok}})_{\mathrm{id}_{bt},:}`,
    tex`(X_{\mathrm{emb}})_{btd}=\sum_{v=0}^{248319}\mathbf{1}[\mathrm{id}_{bt}=v]\,(E_{\mathrm{tok}})_{vd}`
  ],
  'Unfold 2×16×16 spatio-temporal patches': tex`(P_X)_{p,:}=\operatorname{vec}\bigl(\mathrm{tube}_p\bigr)\in\mathbb R^{1536}`,
  'Bilinearly interpolated 2D position embedding': tex`X_{\mathrm{vis}}\leftarrow X_{\mathrm{vis}}+\sum_{q=1}^{4}\alpha_{pq}\,(E_{\mathrm{pos}})_{i_{pq},:}`,
  'Vision block pre-LayerNorm': [
    lineStep('Mean and variance', tex`\mu_p=\frac{1}{1152}\sum_{k=1}^{1152}(X_{\mathrm{vis}})_{pk},\qquad \sigma_p^2=\frac{1}{1152}\sum_{k=1}^{1152}\bigl((X_{\mathrm{vis}})_{pk}-\mu_p\bigr)^2`, '[P, 1152] → [P, 1]', 'The vision encoder uses a standard LayerNorm (eps = 10⁻⁶), not the text trunk’s zero-centred RMSNorm.'),
    lineStep('Standardise and apply the affine scale', tex`(X_{\mathrm{vis,norm}})_{pj}=\gamma_j\,\frac{(X_{\mathrm{vis}})_{pj}-\mu_p}{\sqrt{\sigma_p^2+\varepsilon}}+\beta_j`, '[P, 1152] → [P, 1152]', 'Standardises the 1,152-dim vision patch features before the 16-head attention.')
  ],
  'Split QKV and apply axial 2D RoPE': [
    tex`[\,Q\,\Vert\,K\,\Vert\,V\,]=Z_{qkv}`,
    tex`\widetilde Q_n=\operatorname{RoPE}_{2\mathrm{D}}^{\mathrm{axial}}(Q_n),\qquad \widetilde K_n=\operatorname{RoPE}_{2\mathrm{D}}^{\mathrm{axial}}(K_n)`
  ],
  'Vision attention softmax': tex`(P_n)_{ij}=\frac{\exp(S_{ij}/\sqrt{72})}{\sum_{u=1}^{P}\exp(S_{iu}/\sqrt{72})}`,
  '2×2 spatial merge': tex`U_{g,:}=\operatorname{concat}_{u\in\mathcal N_{2\times2}(g)}\operatorname{LN}\bigl((X_{\mathrm{vis}})_{u,:}\bigr)`,
  'Replace the image and video placeholders': tex`(X_{\mathrm{emb}})_{i_p,:}\leftarrow Y_{p,:},\qquad i_p\in\mathcal I_{\mathrm{img}}\cup\mathcal I_{\mathrm{vid}}`,
  'Interleaved 64-dim 3D M-RoPE': [
    lineStep('Compute 32 inverse frequencies and T/H/W phases', tex`\omega_k=10000000^{-2k/64},\qquad \theta^{(a)}_{tk}=p^{(a)}_t\,\omega_k\quad(a\in\{T,H,W\},\,k=0\dots 31)`, '[3, B, S, 32]', 'Rotary position encoding applies only to the first 25% of each 256-dim attention head (64 dims = 32 frequency pairs); the other 192 dims stay NoPE.'),
    lineStep('Reassemble the spectrum interleaved as [11, 11, 10]', tex`\Phi_{t,k}=\begin{cases}\theta^{(H)}_{tk},&k\equiv 1\!\!\pmod 3,\,k<33\\\theta^{(W)}_{tk},&k\equiv 2\!\!\pmod 3,\,k<30\\\theta^{(T)}_{tk},&\text{otherwise}\end{cases}`, '[B, S, 64]', 'H takes 11 pairs, W 11 and T 10, interleaved in slots of 3 to balance high- and low-frequency resolution in space and time.')
  ],
  'Copy into 4 parallel residual streams': tex`H^{(0)}=[\,X_{\mathrm{emb}}\,\Vert\,X_{\mathrm{emb}}\,\Vert\,X_{\mathrm{emb}}\,\Vert\,X_{\mathrm{emb}}\,]\in\mathbb R^{T\times 8192}`,

  // 4-Stream Gated Residual (Qwen4MoeTextGatedResidual)
  'Low-rank SiLU down-projection': tex`(Z_{\mathrm{hc}})_{tr}=\operatorname{SiLU}\!\left(\frac{1}{4}\sum_{k=1}^{8192}\widehat H_{tk}\,(W_{\mathrm{down}}^{\mathrm{hc}})_{kr}\right)`,
  'Per-channel mixing gates and a 4-stream mean read-out': [
    lineStep('Sigmoid into 4-stream per-channel gates', tex`(M_{\mathrm{hc}})_{tcd}=\sigma\bigl((Z_{\mathrm{hc}} W_{\mathrm{up}}^{\mathrm{hc}})_{t,2048c+d}\bigr)`, '[T, 4, 2048]', 'The 256-dim bottleneck projects back to 4 × 2,048 dims, giving every channel of every residual stream its own (0, 1) read gate.'),
    lineStep('Read the sub-layer input as a weighted 4-stream mean', tex`X_{td}=\frac{1}{4}\sum_{c=0}^{3}(M_{\mathrm{hc}})_{tcd}\,\widehat H_{tcd}`, '[T, 4, 2048] → [T, 2048]', 'The mixed 2,048-dim single stream is the attention or MoE sub-layer input directly (no extra Pre-RMSNorm).')
  ],
  'Produce 4-stream scalar write gates': tex`g_{tc}=2\,\sigma\!\left(\frac{1}{4}(J_{\mathrm{hc}})_{tc}\right)`,
  'Write back into the 4 residual streams with the scalar gates': tex`H'_{t,c,:}=H_{t,c,:}+g_{tc}\,Y_{t,:}\qquad(c\in\{0,1,2,3\})`,

  // Layer 2 (L01) N-gram PLE (Qwen4MoeTextNGramEmbedding + Qwen4MoeTextPLELayer)
  'Extract 2-gram and 3-gram windows within the segment': tex`\tilde{\mathrm{id}}_{t,k}=\begin{cases}\mathrm{id}_{t-k},&t-k\ge s_t\\\mathrm{id}_{\mathrm{eos}},&\text{otherwise}\end{cases}\qquad(k\in\{0,1,2\})`,
  '16-head SplitMix64 prime hashing': tex`h^{(n)}_t=\bigoplus_{k=0}^{n-1}\bigl(\tilde{\mathrm{id}}_{t,k}\cdot m_k\bigr),\qquad \mathrm{idx}_{tr}=\bigl(h^{(n)}_t\bmod p_r\bigr)+\mathrm{off}_r`,
  'Look up the 20.48B hash table and concatenate 16 heads': tex`(E_{\mathrm{ple}})_{t,:}=\operatorname{concat}_{r=0}^{15}\bigl((E_{\mathrm{ngram}})_{\mathrm{idx}_{tr},:}\bigr)\in\mathbb R^{2048}`,
  'Signed-sqrt stream gate': [
    lineStep('Scaled dot product per stream', tex`u_{tc}=\frac{1}{\sqrt{2048}}\sum_{d=1}^{2048}(K_{\mathrm{ple}})_{tcd}\,(Q_{\mathrm{ple}})_{tcd}`, '[T, 4, 2048] → [T, 4, 1]', 'The current 4-stream hidden state scores the PLE keys cosine-style, deciding how much phrase memory each stream absorbs.'),
    lineStep('Signed-sqrt squashing and sigmoid gate', tex`\tilde u_{tc}=\operatorname{sign}(u_{tc})\sqrt{\max(|u_{tc}|,10^{-6})},\qquad G_{tc,:}=\sigma(\tilde u_{tc})\,(V_{\mathrm{ple}})_{t,:}`, '[T, 4, 2048]', 'The signed sqrt keeps extreme dot products from saturating, so the sigmoid gate keeps smooth gradients in training and long-context inference.', [tex`u=(2.25,-0.64)\Rightarrow \tilde u=(1.5,-0.8),\,\sigma\approx(0.8176,0.3100)`])
  ],
  'Dilated short conv, injected into 4 streams': [
    lineStep('Length-4 dilated causal conv (d = 3) and SiLU', tex`C_{tc}=\operatorname{SiLU}\!\left(\sum_{\delta=0}^{3} W^{(\mathrm{ple})}_{c,\delta}\,\bigl(\operatorname{RMSNorm}_{2048}(G)\bigr)_{t-3\delta,c}\right)`, '[T, 8192] → [T, 8192]', 'dilation = ngram_size = 3: the receptive field spans (4−1)×3 = 9 steps, aligned with the 3-gram window without overlap.'),
    lineStep('Add the residual and write into the 4-stream bus', tex`Y_{\mathrm{ple}}=G+C,\qquad H\leftarrow H+Y_{\mathrm{ple}}`, '[T, 8192]', 'Injected straight into the 4 streams before attn_hyper_connection at L01 (1-based layer 2).')
  ],

  // Gated DeltaNet (30 linear_attention layers)
  'Causal short conv and SiLU split': [
    lineStep('Length-4 causal conv along the sequence plus SiLU', tex`U_{tc}=\operatorname{SiLU}\!\left(\sum_{\delta=0}^{3}W^{(\mathrm{conv})}_{c,\delta}\,(Z_{qkv}^{\mathrm{gdn}})_{t-\delta,c}\right)`, '[T, 8192] → [T, 8192]', 'A depth-wise causal short conv over the fused 8,192-dim Q/K/V (2,048 + 2,048 + 4,096).'),
    lineStep('Split into 16 QK heads and 32 V heads', tex`Q\in\mathbb R^{T\times 16\times 128},\quad K\in\mathbb R^{T\times 16\times 128},\quad V\in\mathbb R^{T\times 32\times 128}`, '[T, 8192] → Q, K, V', 'Grouped value attention: each Q/K head maps to 2 consecutive V heads (32 / 16 = 2).')
  ],
  'Group-reuse Q/K, L2-normalise and scale': tex`\hat k_{th}=\frac{k_{t,\lfloor h/2\rfloor}}{\sqrt{\|k_{t,\lfloor h/2\rfloor}\|_2^2+\varepsilon}},\qquad \tilde q_{th}=\frac{1}{\sqrt{128}}\,\frac{q_{t,\lfloor h/2\rfloor}}{\sqrt{\|q_{t,\lfloor h/2\rfloor}\|_2^2+\varepsilon}}`,
  'Per-head forget gate and update step': [
    lineStep('Per-head log decay g', tex`g_{th}=-\exp(A_{\log,h})\,\operatorname{softplus}\bigl((A_g)_{th}+b_{\mathrm{dt},h}\bigr)`, '[T, 32]', 'Computed in FP32 so that g ≤ 0. Unlike Kimi K3’s per-channel vector forget gate, Qwen4 uses one scalar forget gate per V head.', [tex`A_{\log}=0,\;a+b_{\mathrm{dt}}=(0.5,-1.0)\Rightarrow g\approx(-0.9741,-0.3133)`]),
    lineStep('Turn into scalar decay α and step β', tex`\alpha_{th}=\exp(g_{th})\in(0,1],\qquad \beta_{th}=\sigma(B_{th})\in(0,1)`, 'α:[T, 32], β:[T, 32]', 'α scales the old state; β sets the step with which the current key–value prediction error is written into the new state.', [tex`\alpha=\exp(g)\approx(0.3775,0.7311)`])
  ],
  'Gated delta-rule state recurrence': [
    lineStep('Decay the old state by the per-head scalar', tex`\widetilde S_{th}=\alpha_{th}\,S_{t-1,h}`, '[32, 128, 128] → [32, 128, 128]', 'First multiplies the previous FP32 state matrix by the scalar forget gate α = exp(g) (modeling_qwen4_moe.py#L436).'),
    lineStep('Read the prediction from the decayed state', tex`\hat v_{th}=\widetilde S_{th}^{\top}\hat k_{th}`, '[128, 128] × [128] → [128]', 'Queries the decayed state with the L2-normalised key, giving old memory’s prediction of the current value (L439).'),
    lineStep('Step-scaled value residual', tex`\delta_{th}=\beta_{th}\bigl(v_{th}-\hat v_{th}\bigr)`, '[128] → [128]', 'Writes back only the difference between the true value and old memory’s prediction, scaled by the step β (L440).'),
    lineStep('Outer-product correction gives the new FP32 state', [
      tex`S_{th}=\widetilde S_{th}+\hat k_{th}\,\delta_{th}^{\top}`,
      tex`S_{th}=\alpha_{th}\bigl(I-\beta_{th}\hat k_{th}\hat k_{th}^{\top}\bigr)S_{t-1,h}+\beta_{th}\hat k_{th}v_{th}^{\top}`
    ], 'Constant [32, 128, 128] per layer (2.0 MiB FP32)', 'Substituting δ gives the standard closed form of the gated delta rule: a scalar forget α first, then erasing the old value along the key direction and writing the new one (L441).'),
    lineStep('Read this step’s output with the scaled query', tex`o_{th}=S_{th}^{\top}\tilde q_{th}`, '[128, 128] × [128] → [128]', 'One decode step is O(1); the state of all 30 layers takes a constant 60.0 MiB (FP32, no term in the context length).')
  ],
  'Per-head RMSNorm and sigmoid gate': tex`\tilde o_{thd}=\operatorname{RMSNorm}(o_{th})_d\cdot \sigma\bigl((Z_g)_{thd}\bigr)`,

  // Qwen Sparse Attention (10 full_attention layers)
  'Split the query Q and the output gate G': tex`[\,Q_{th}\ \Vert\ G_{th}\,]=Z_{qg,th}\in\mathbb R^{512}\qquad(h=0\dots 15)`,
  'Per-head QK-norm and partial M-RoPE': [
    lineStep('RMSNorm the 16 Q heads and 2 K heads', tex`\hat q_{th}=\operatorname{RMSNorm}(Q_{th}),\qquad \hat k_{tg}=\operatorname{RMSNorm}((K_0)_{tg})`, 'Q:[T,16,256], K:[T,2,256]', 'Each 256-dim head gets its own zero-centred RMSNorm (1 + w), stabilising the attention scale at long context.'),
    lineStep('Rotate only the first 64 dims (the last 192 stay NoPE)', tex`\widetilde Q_{th}=[\,\operatorname{RoPE}_{64}(\hat q_{th,:64})\ \Vert\ \hat q_{th,64:}\,],\qquad \widetilde K_{tg}=[\,\operatorname{RoPE}_{64}(\hat k_{tg,:64})\ \Vert\ \hat k_{tg,64:}\,]`, 'rotary_dim = 64 / 256', 'partial_rotary_factor = 0.25: the first 64 dims carry the 3D M-RoPE position, the last 192 focus on pure semantic matching.')
  ],
  'Indexer MQA split and 4-token block compression': [
    lineStep('Split 4 Q heads and 1 shared K head', tex`[\,Q^{\mathrm{idx}}\ \Vert\ K^{\mathrm{idx}}\,]=Z_{qk}^{\mathrm{idx}},\qquad \tilde q^{\mathrm{idx}}_{th}=\operatorname{RoPE}_{64}\bigl(\operatorname{RMSNorm}(Q^{\mathrm{idx}}_{th})\bigr)`, 'Q_idx:[T,4,128], K_idx:[T,128]', 'The indexer uses 4:1 MQA with head width 128, caching one compressed key per 4 tokens (only 64 B/tok per layer).'),
    lineStep('Mean-pool every 4 tokens and add the block-start M-RoPE', tex`\bar k_b=\frac{1}{4}\sum_{u=0}^{3}K^{\mathrm{idx}}_{4b+u},\qquad \tilde k^{\mathrm{idx}}_b=\operatorname{RoPE}_{64}\bigl(\operatorname{RMSNorm}(\bar k_b),\,\mathrm{pos}_{4b}\bigr)`, '[T, 128] → [⌊T/4⌋, 128]', 'First averages non-overlapping 4-token blocks in FP32, then applies RMSNorm and rotates with the M-RoPE frequency of the block’s first token (L1345–1348).')
  ],
  '4-head ReLU block scoring and Top-512 selection': [
    lineStep('4-head ReLU dot products summed into block relevance', tex`s_{t,b}=\frac{1}{\sqrt{128}}\sum_{h=1}^{4}\operatorname{ReLU}\!\bigl(\langle \tilde q^{\mathrm{idx}}_{th},\,\tilde k^{\mathrm{idx}}_b\rangle\bigr)`, '[T, 4, 128] × [⌊T/4⌋, 128] → [T, ⌊T/4⌋]', 'Only the heads’ positive matches are summed (ReLU drops negatives), so negatively correlated heads cannot cancel the recall signal of strongly matching ones (L1357).'),
    lineStep('Causally pick the Top-512 blocks and append the current tail block', tex`\mathcal I_t=\operatorname{Expand}_4\!\bigl(\operatorname{TopK}_{512}(s_{t,:})\bigr)\cup\mathcal I_{\mathrm{tail}}(t),\qquad |\mathcal I_t|\le 2048+3`, 'Budget of 512 blocks = 2,048 tok + ≤ 3 tail tok', 'Masks future blocks and the current tail block with fewer than 4 tokens, selects the Top-512 complete blocks, then appends the 0–3 ready tokens of the current tail block (L1224–1237).')
  ],
  'Sparse causal mask and softmax': [
    lineStep('Scale and mask non-Top-K positions', tex`A_{h,ij}=\begin{cases}S_{h,ij}/\sqrt{256},&j\in\mathcal I_i\\-\infty,&j\notin\mathcal I_i\end{cases}`, '[16, T, T] (at most 2,051 valid columns per row)', '8 Q heads share 1 KV head (16:2 GQA), and valid weights are computed only on the sparse set I_i chosen by the indexer.'),
    lineStep('FP32 softmax over the sparse set', tex`P_{h,ij}=\frac{\exp(A_{h,ij})}{\sum_{u\in\mathcal I_i}\exp(A_{h,iu})}`, '[16, T, |I_i|]', 'At long context the attention cost of one step is capped from O(T) at O(2,048).')
  ],
  'Multiply by the sigmoid output gate': tex`(O_{\mathrm{gated}})_{t,:}=\operatorname{concat}_h(O_{th})\odot \sigma(G_{t,:})`,

  // Sparse MoE (all 40 layers)
  'Softmax routing and Top-8 normalisation': [
    lineStep('FP32 softmax probabilities', tex`p_{te}=\frac{\exp\bigl((L_{\mathrm{route}})_{te}\bigr)}{\sum_{u=1}^{256}\exp\bigl((L_{\mathrm{route}})_{tu}\bigr)}`, '[T, 256] → [T, 256]', 'The Qwen4 router runs a competitive FP32 softmax over all 256 experts (L719).', [tex`L=(2.0,1.2,0.2,-0.5)\Rightarrow p\approx(0.589,0.265,0.097,0.048)`]),
    lineStep('Pick the Top-8 and renormalise the weights', tex`I_t=\operatorname{TopK}_8(p_{t,:}),\qquad w_{te}=\frac{p_{te}}{\sum_{j\in I_t}p_{tj}}\quad(e\in I_t)`, '[T, 256] → [T, 8]', 'norm_topk_prob = True: the probabilities of the 8 selected experts are renormalised to sum to 1 (L720–722).', [tex`I=\{1,2\}\Rightarrow (w_1,w_2)\approx(0.690,0.310)`])
  ],
  'Gather token rows by expert': tex`X_e=X[\{t:e\in I_t\},:]`,
  'SwiGLU gated activation': tex`F_{ij}=\operatorname{SiLU}(G_{ij})\,U_{ij},\qquad \operatorname{SiLU}(x)=\frac{x}{1+e^{-x}}`,
  'Weighted sum of the 8 expert outputs': tex`(Y_{\mathrm{routed}})_{td}=\sum_{e\in I_t}w_{te}\,(Y_e)_{td}`,
  'Apply the shared expert’s sigmoid scalar gate': tex`(Y_{\mathrm{shared}})_{t,:}=\sigma\bigl((l_{\mathrm{sh}})_t\bigr)\,Y^{\mathrm{raw}}_{t,:}`,
  'Merge routed and shared branches': tex`Y_{td}=(Y_{\mathrm{routed}})_{td}+(Y_{\mathrm{shared}})_{td}`,

  // Output Head & Hybrid MTP
  'Take the last position': tex`(X_{\mathrm{last}})_{b,:}=X_{b,S-1,:}`,
  'Sample, or take the argmax id': [
    tex`\tau=0:\quad \mathrm{id}_{t+1}=\arg\max_v (L_{\mathrm{vocab}})_v`,
    tex`\tau>0:\quad p_v=\frac{\exp((L_{\mathrm{vocab}})_v/\tau)}{\sum_j\exp((L_{\mathrm{vocab}})_j/\tau)},\quad \mathrm{id}_{t+1}\sim p`
  ],
  '1-layer full-attention hybrid MTP prediction': [
    lineStep('Concatenate the trunk representation and the shifted embedding', tex`H^{\mathrm{mtp}}_t=\operatorname{Proj}\!\bigl([\,\operatorname{RMSNorm}(h^{\mathrm{main}}_t)\ \Vert\ \operatorname{RMSNorm}(E_{\mathrm{tok}}[\mathrm{id}_{t+1}])\,]\bigr)`, '[T, 4096] → [T, 2048]', 'Reuses the trunk embeddings (mtp_use_dedicated_embeddings = false) and predicts multi-step drafts through 1 full-attention layer (rope_theta = 10⁷) and an MoE.'),
    lineStep('The shared LM head outputs multi-step draft distributions', tex`L^{\mathrm{mtp}}_{t+2}=H^{\mathrm{mtp,out}}_t\,W_{\mathrm{lm}}^{\top}`, '[T, 2048] → [T, 248320]', 'About 2B parameters, trained with multi-step supervision; at inference vLLM/SGLang load it for speculative-decoding speed-ups.')
  ]
};

const afterProduct = {
  'Vision projector, layer 1': [lineStep('Element-wise GELU', tex`F_{ij}=\frac{A_{ij}}{2}\left(1+\operatorname{erf}\frac{A_{ij}}{\sqrt2}\right)`, '[P′, 4608] → [P′, 4608]', 'The activation between the two biased layers of the Qwen4MoeVisionPatchMerger MLP (modeling_qwen4_moe.py#L1801).')]
};

function op(name, shape, note) {
  const item = lessons[name];
  if (!item) throw Error('Missing lesson ' + name);
  return Array.isArray(item) && item[0].name ? item : lineStep(name, item, shape, note);
}
