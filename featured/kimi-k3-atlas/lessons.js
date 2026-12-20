// Kimi K3 formula lessons — grounded directly in moonshotai/Kimi-K3 modeling_kimi_linear.py & modeling_kimi_k3.py.
const lessons = {
  'Encode the input sequence': tex`\mathrm{id}_{bt}=\operatorname{tokenize}(s_b)_t`,
  'Read embedding rows': [
    tex`(X_{\mathrm{emb}})_{bt,:}=(E_{\mathrm{tok}})_{\mathrm{id}_{bt},:}`,
    tex`(X_{\mathrm{emb}})_{btd}=\sum_{v=0}^{163839}\mathbf{1}[\mathrm{id}_{bt}=v]\,(E_{\mathrm{tok}})_{vd}`
  ],
  'Unfold RGB image patches': tex`(P_X)_{p,:}=\operatorname{vec}\bigl(\mathrm{patch}_p\bigr)\in\mathbb R^{588}`,
  'Add 2D position and split QKV': [
    tex`[Q\,\Vert\,K\,\Vert\,V]=Z_{qkv}`,
    tex`\widetilde Q_n=\operatorname{RoPE}_{2D}(Q_n),\quad \widetilde K_n=\operatorname{RoPE}_{2D}(K_n)`
  ],
  'Vision attention softmax': tex`(P_n)_{ij}=\frac{\exp(S_{ij}/\sqrt{128})}{\sum_{u=1}^{P}\exp(S_{iu}/\sqrt{128})}`,
  '2×2 spatial merge': tex`U_{g,:}=\operatorname{concat}_{u\in\mathcal N_{2\times2}(g)}(X_{\mathrm{vis}})_{u,:}`,
  'Vision block GELU': tex`F_{ij}=\frac{A_{ij}}{2}\left(1+\operatorname{erf}\frac{A_{ij}}{\sqrt2}\right)`,
  'Replace the media placeholders': tex`(X_{\mathrm{emb}})_{i_p,:}\leftarrow Y_{p,:},\quad i_p\in\mathcal I_{\mathrm{media}}`,
  'Initialise the block residual pool': [
    tex`B^{(0)}=[\,X_{\mathrm{emb}}\,]`,
    tex`P^{(0)}=X_{\mathrm{emb}}`
  ],

  // Block AttnRes (_apply_attn_res)
  'Concatenate past blocks and the current block': tex`V_t=[\,B_{t,0},\,\ldots,\,B_{t,M-1},\,P_t\,]\in\mathbb R^{(M+1)\times 7168}`,
  'Normalise each block and score it': [
    lineStep('RMSNorm each block', tex`K_{tm}=\operatorname{RMSNorm}(V_{tm})`, '[M+1, 7168] → [M+1, 7168]', 'Normalises the past blocks and the current block’s running sum to the same scale before scoring them along depth.'),
    lineStep('Dot product with the learned pseudo-query', tex`s_{tm}=\sum_{d=1}^{7168}\bigl(\gamma_d (w_{\mathrm{res}})_d\bigr) K_{tmd}`, '[M+1, 7168] → [M+1]', 'Each sub-layer entry has its own depth query vector w_res, deciding which earlier blocks to look back at.')
  ],
  'Depth softmax weighted read-out': [
    lineStep('Normalise the weights along the block axis', tex`\alpha_{tm}=\frac{\exp(s_{tm})}{\sum_{u=0}^{M}\exp(s_{tu})}`, '[M+1] → [M+1]', 'The weights are non-negative and sum to 1, assigned by content to the initial embedding, the past blocks and the current block.'),
    lineStep('Weighted aggregation into the entry representation', tex`h_{td}=\sum_{m=0}^{M}\alpha_{tm}\,V_{tmd}`, '[M+1] × [M+1, 7168] → [7168]', 'Fuses the selected block representations into the single input h of the current sub-layer.')
  ],
  'Archive a snapshot of the current block': tex`B'\leftarrow[\,B\,;\,P_t\,],\qquad P_t\leftarrow \mathbf 0`,
  'Accumulate into the current block’s residual': tex`P'_t=P_t+Y_t`,

  // Kimi Delta Attention (KDA)
  'Causal short conv and SiLU': [
    lineStep('Length-4 causal conv along the sequence', tex`U_{tc}=\sum_{\delta=0}^{3} W^{(\mathrm{conv})}_{c,\delta}\,Z_{t-\delta,c}`, '[T, 12288] → [T, 12288]', 'Each channel convolves the last 4 tokens on its own, giving KDA a fine sense of local position.'),
    lineStep('Apply SiLU and split into 96 heads', tex`X'_{thd}=\operatorname{SiLU}(U_{t,128h+d})`, '[T, 12288] → [T, 96, 128]', 'Q, K and V each go through their own short conv and SiLU, then split into 96 heads of 128 dims.')
  ],
  'L2 normalisation of Q and K': tex`\hat q_{th}=\frac{q_{th}}{\|q_{th}\|_2+\varepsilon},\qquad \hat k_{th}=\frac{k_{th}}{\|k_{th}\|_2+\varepsilon}`,
  'Channel forget gate and update step': [
    lineStep('Per-channel log forget gate g', tex`g_{thd}=-5\,\sigma\!\bigl(\exp(A_h)\,(F_{thd}+b^{(\mathrm{dt})}_{hd})\bigr)`, '[T, 96, 128]', 'A smooth bounded version of the fla kernel fused_kda_gate (lower_bound = −5.0), keeping the log decay strictly inside (−5, 0).'),
    lineStep('Turn into decay factors and step β', tex`\alpha_{thd}=\exp(g_{thd}),\qquad \beta_{th}=\sigma(b_{th})`, 'α:[96,128], β:[96]', 'α ∈ (e⁻⁵, 1) controls how old memory decays per channel; β ∈ (0, 1) controls how strongly the current key–value pair is written.')
  ],
  'Delta-rule state recurrence': [
    lineStep('Decay the old state per channel', tex`\widetilde S_{th}=\operatorname{Diag}(\alpha_{th})\,S_{t-1,h}`, '[128, 128] → [128, 128]', 'First decays the old state matrix row by row with the channel forget gate α (note the order: decay D first, then the Householder erase R in later steps, i.e. R·D·S_{t-1}).'),
    lineStep('Read the prediction from the decayed state', tex`\hat v_{th}=\widetilde S_{th}^{\top}\hat k_{th}`, '[128, 128] × [128] → [128]', 'Queries the decayed old state with the current normalised key, giving old memory’s prediction of the current value.'),
    lineStep('Compute the value residual (delta)', tex`e_{th}=v_{th}-\hat v_{th}`, '[128] − [128] → [128]', 'The current true value minus the old memory’s prediction: only “what hasn’t been memorised yet” is written back to the state.'),
    lineStep('Write the outer-product correction to get the new state', [
      tex`S_{th}=\widetilde S_{th}+\beta_{th}\hat k_{th}e_{th}^{\top}`,
      tex`S_{th}=\bigl(I-\beta_{th}\hat k_{th}\hat k_{th}^{\top}\bigr)\operatorname{Diag}(\alpha_{th})S_{t-1,h}+\beta_{th}\hat k_{th}v_{th}^{\top}`
    ], 'Constant [96, 128, 128] per layer', 'Substituting e_{th} gives formula (1) of the Kimi K3 technical report: D = Diag(α) first decays the old state, then R = I − βkkᵀ erases along the key direction and writes the new value.'),
    lineStep('Read this step’s output with the query', tex`o_{th}=S_{th}^{\top}\hat q_{th}`, '[128, 128] × [128] → [128]', 'One decode step is O(1); state memory does not depend on the sequence length.')
  ],
  'Gated normalised output': [
    lineStep('Per-head RMSNorm times the sigmoid gate', tex`\tilde o_{thd}=\operatorname{RMSNorm}(o_{th})_d\cdot\sigma(G_{thd})`, '[T, 96, 128] → [T, 12288]', 'The full-rank gate g_proj filters each head’s output channels dynamically, then they are joined back to 12,288 dims.')
  ],

  // Gated NoPE MLA
  'Split into 96 position-free query heads': tex`Q_{th,:}=[\,Q_{\mathrm{nope},th}\ \Vert\ Q_{\mathrm{tail},th}\,]\in\mathbb R^{192}`,
  'Split the KV latent and the shared tail key': tex`[\,C_{kv}\ \Vert\ K_{\mathrm{shared}}\,]=Z_{kva},\qquad C_{kv}\in\mathbb R^{512},\ K_{\mathrm{shared}}\in\mathbb R^{64}`,
  'Concatenate the keys and values of 96 heads': [
    tex`[\,K_{\mathrm{nope},th}\ \Vert\ V_{th}\,]=Z_{kvb,th}`,
    tex`K_{th}=[\,K_{\mathrm{nope},th}\ \Vert\ K_{\mathrm{shared},t}\,]\in\mathbb R^{192}`
  ],
  'Causal scaled softmax': [
    lineStep('Scaling and causal mask', tex`A_{h,ij}=\frac{S_{h,ij}}{\sqrt{192}}+M_{ij}`, '[96, T, T]', 'MLA layers disable RoPE (NoPE) and keep a strict lower-triangular causal mask.'),
    lineStep('Softmax over past positions', tex`P_{h,ij}=\frac{\exp(A_{h,ij})}{\sum_{u\le i}\exp(A_{h,iu})}`, '[96, T, T]', 'Normalises over past positions within the 1M context window for global retrieval.')
  ],
  'Multiply by the sigmoid output gate': tex`(O_{\mathrm{gated}})_{t,:}=\operatorname{concat}_h(O_{th})\odot \sigma(G_{t,:})`,

  // SiTU-GLU (SituAndMul)
  'SiTU-GLU gated activation': [
    lineStep('Gate branch: tanh and sigmoid', tex`a_{ij}=4\,\tanh\!\left(\frac{G_{ij}}{4}\right)\sigma(G_{ij})`, '[N, D] → [N, D]', 'Kimi K3’s SiTU activation (β = 4.0): a bounded hyperbolic-tangent squash of extreme positive values.', [tex`G=(8,-1)\Rightarrow a\approx(3.8548,-0.2635)`]),
    lineStep('Content branch: bounded squashing and multiply', tex`u_{ij}=25\,\tanh\!\left(\frac{U_{ij}}{25}\right),\qquad F_{ij}=a_{ij}\,u_{ij}`, '[N, D] → [N, D]', 'The up branch is soft-limited with β_lin = 25.0, then multiplied element-wise by the gate branch, to suppress activation spikes in large-scale training (technical report §2).', [tex`U=(30,2)\Rightarrow u\approx(20.84,1.996)`])
  ],

  // Stable LatentMoE Router
  'Sigmoid scoring and biased selection': [
    lineStep('Independent sigmoid scores', tex`s_{te}=\sigma\bigl((L_{\mathrm{route}})_{te}\bigr)`, '[T, 896] → [T, 896]', 'Each expert computes its own sigmoid affinity, avoiding the winner-takes-all competition of softmax.', [tex`s=(0.82,0.71,0.65,0.28)`]),
    lineStep('Add the quantile balancing bias and pick Top-16', tex`r_{te}=s_{te}+b_e,\qquad I_t=\operatorname{TopK}_{16}\bigl((r_{te})_{e=1}^{896}\bigr)`, '[T, 896] → [T, 16]', 'An auxiliary-loss-free bias b keeps the load of the 896 experts balanced; it is used only for ranking.', [tex`b=(0,-0.15,0.12,0)\Rightarrow I=\{1,3\}`]),
    lineStep('Renormalise the raw scores', tex`w_{te}=\frac{s_{te}}{\sum_{j\in I_t}s_{tj}+10^{-20}},\qquad e\in I_t`, '[T, 16] → [T, 16]', 'The weights come from the raw sigmoid scores without the bias, normalised to sum to 1.', [tex`(w_1,w_3)\approx(0.558,0.442)`])
  ],
  'Gather latent rows per expert': tex`X_e=X_{\mathrm{lat}}[\{t:e\in I_t\},:]`,
  'Weighted merge in latent space': tex`(Y_{\mathrm{lat}})_{td}=\sum_{e\in I_t}w_{te}\,(Y_e)_{td}`,
  'Merge routed and shared branches': tex`Y_{td}=(Y_{\mathrm{routed}})_{td}+(Y_{\mathrm{shared}})_{td}`,

  // Output Head
  'Take the last position': tex`(X_{\mathrm{last}})_{b,:}=X_{b,S-1,:}`,
  'Sample, or take the argmax id': [
    tex`\tau=0:\quad \mathrm{id}_{t+1}=\arg\max_v (L_{\mathrm{vocab}})_v`,
    tex`\tau>0:\quad p_v=\frac{\exp((L_{\mathrm{vocab}})_v/\tau)}{\sum_j\exp((L_{\mathrm{vocab}})_j/\tau)},\quad \mathrm{id}_{t+1}\sim p`
  ]
};

const afterProduct = {
  'Vision projector, layer 1': [lineStep('Element-wise GELU', tex`F_{ij}=\frac{A_{ij}}{2}\left(1+\operatorname{erf}\frac{A_{ij}}{\sqrt2}\right)`, '[P′, 4096] → [P′, 4096]', 'The non-linear activation between the two bias-free layers of the PatchMergerMLPV2.')],
  'Vision projector, layer 2': [rms('RMSNorm after the vision projection', 'Y', 7168, 'P′', tex`Y_{\mathrm{norm}}`)]
};

function op(name, shape, note) {
  const item = lessons[name];
  if (!item) throw Error('Missing lesson ' + name);
  return Array.isArray(item) && item[0].name ? item : lineStep(name, item, shape, note);
}
