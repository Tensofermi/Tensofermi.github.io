// NVIDIA Nemotron 3 Super 120B-A12B formula lessons — grounded directly in modeling_nemotron_h.py @ 2dc98e2a.
const lessons = {
  // Input & Residual
  'Encode the input sequence': tex`\mathrm{id}_{bt}=\operatorname{tokenize}(s_b)_t`,
  'Read embedding rows': [
    tex`(X_{\mathrm{emb}})_{bt,:}=(E_{\mathrm{tok}})_{\mathrm{id}_{bt},:}`,
    tex`(X_{\mathrm{emb}})_{btd}=\sum_{v=0}^{131071}\mathbf{1}[\mathrm{id}_{bt}=v]\,(E_{\mathrm{tok}})_{vd}`
  ],
  'Residual add, single stream': tex`H'_{td}=H_{td}+Y_{td}`,

  // Mamba-2 SSM (NemotronHMamba2Mixer)
  'Split z, xBC and the step dt': tex`[\,z_t\ \Vert\ u_t\ \Vert\ \widetilde{\Delta}_t\,]=(Z_{\mathrm{in}})_{t,:},\qquad z_t\in\mathbb R^{8192},\ u_t\in\mathbb R^{10240},\ \widetilde{\Delta}_t\in\mathbb R^{128}`,
  'Causal depth-wise conv and SiLU': [
    lineStep('Length-4 causal conv along the sequence', tex`v_{tc}=b^{(\mathrm{conv})}_c+\sum_{\delta=0}^{3}W^{(\mathrm{conv})}_{c,\delta}\,u_{t-\delta,c}`, '[T, 10240] → [T, 10240]', 'A per-channel depth-wise causal conv (with bias) over the 10,240 combined channels of x, B and C; at decode only a 10,240×4 rolling window is kept.'),
    lineStep('Apply SiLU and split out x, B, C', tex`[\,x_t\ \Vert\ B_t\ \Vert\ C_t\,]=\operatorname{SiLU}(v_t),\qquad \operatorname{SiLU}(a)=\frac{a}{1+e^{-a}}`, '[T, 10240] → x:[128,64], B/C:[8,128]', 'After the activation it splits into the input x (128 heads × 64 dims) and the state projections B, C (8 groups × 128 dims, each group shared by 16 Mamba heads).', [tex`a=(2,-1)\Rightarrow \operatorname{SiLU}(a)\approx(1.7616,-0.2689)`])
  ],
  'Time-step discretisation and decay gate': [
    lineStep('Softplus time step and clamp', tex`\Delta_{th}=\max\!\bigl(10^{-3},\,\operatorname{softplus}(\widetilde{\Delta}_{th}+b^{(\Delta)}_h)\bigr)`, '[T, 128] → [T, 128]', 'Each of the 128 Mamba heads has its own scalar time step Δ, kept positive with the lower bound time_step_min = 0.001.', [tex`u=(-1.0,0.5)\Rightarrow \operatorname{softplus}(u)\approx(0.3133,0.9741)`]),
    lineStep('Per-head negative decay rate and discrete factor', tex`A_h=-\exp(A_{\log,h}),\qquad \bar{A}_{th}=\exp(\Delta_{th}\,A_h)`, '[128] → [T, 128]', 'A_log is turned into a negative exponential in FP32 so that A_h < 0, so the decay factor dA = exp(Δ·A) lies strictly in (0, 1), which is numerically stable.'),
    lineStep('Broadcast B over 8 groups and discretise', tex`\bar{B}_{thn}=\Delta_{th}\,B_{t,\lfloor h/16\rfloor,n}`, '[T, 8, 128] → [T, 128, 128]', 'The 8 groups of state matrices B and C are each repeated 16 times to cover 128 heads, then multiplied by the time step Δ to give the discrete input matrix dB.')
  ],
  'Selective state recurrence and read-out': [
    lineStep('Recurrent update of the constant FP32 state', [
      tex`S_{thpn}=\bar{A}_{th}\,S_{t-1,hpn}+\bar{B}_{thn}\,x_{thp}`,
      tex`S_{th}=\bar{A}_{th}\,S_{t-1,h}+\Delta_{th}\,x_{th}\otimes B_{t,\lfloor h/16\rfloor}`
    ], 'Constant [128, 64, 128] per layer (4.00 MiB FP32)', 'At decode, an O(1) single-step recurrence updates the fixed-size state S_t; at prefill, chunk_size = 128 splits it equivalently into intra-chunk semi-separable matrix products + inter-chunk state passing (SSD).'),
    lineStep('State read-out and D skip connection', tex`y_{thp}=\sum_{n=1}^{128}S_{thpn}\,C_{t,\lfloor h/16\rfloor,n}+D_h\,x_{thp}`, '[T, 128, 64] → [T, 8192]', 'The current selective output vector C_t reads a summary of the history from the state matrix S_t, plus a direct residual of the per-head scalar D_h times the current input x_t.')
  ],
  'Grouped gated RMSNorm': [
    lineStep('First multiply by the SiLU gate branch z', tex`\tilde{y}_{tc}=y_{tc}\cdot\operatorname{SiLU}(z_{tc})`, '[T, 8192] → [T, 8192]', 'MambaRMSNormGated sets norm_before_gate = False: the SSM output y is first modulated element-wise by the gate branch SiLU(z).'),
    lineStep('RMSNorm each of the 8 groups separately', tex`(Y_{\mathrm{gn}})_{t,g,k}=\gamma_{g,k}\,\frac{\tilde{y}_{t,g,k}}{\sqrt{\frac{1}{1024}\sum_{u=1}^{1024}\tilde{y}_{t,g,u}^{2}+\varepsilon}}`, '8 groups × [T, 1024] → [T, 8192]', 'RMS-normalises each of 8 independent channel groups (8,192 / 8 = 1,024 dims each) and multiplies by the learned gain γ.')
  ],

  // Sparse NoPE 16:1 GQA Attention (NemotronHAttention)
  'Split out 32 Q heads and 2 KV heads (NoPE)': tex`Q\in\mathbb R^{B\times 32\times S\times 128},\quad K,V\in\mathbb R^{B\times 2\times S\times 128}\quad(\text{no RoPE})`,
  '16:1 KV group broadcast': tex`(K_{\mathrm{rep}})_{b,h,:,:}=K_{b,\lfloor h/16\rfloor,:,:},\qquad (V_{\mathrm{rep}})_{b,h,:,:}=V_{b,\lfloor h/16\rfloor,:,:}`,
  'Causal scaled softmax': [
    lineStep('Scaling and lower-triangular causal mask', tex`A_{h,ij}=\frac{S_{h,ij}}{\sqrt{128}}+M_{ij}`, '[32, S, S]', 'Scales the dot products by 1/√128 and masks future positions (M_ij = −∞ for j > i); with no position-encoding decay it natively supports retrieval over 256K and even 1M context.'),
    lineStep('FP32 causal softmax', tex`P_{h,ij}=\frac{\exp(A_{h,ij})}{\sum_{u\le i}\exp(A_{h,iu})}`, '[32, S, S]', 'Normalised along the past-key axis into attention probabilities in FP32, then cast back to BF16.')
  ],

  // LatentMoE (NemotronHMoE + NemotronHTopkRouter + NemotronHMLP)
  'Sigmoid scoring and biased Top-22': [
    lineStep('Independent sigmoid scores', tex`s_{te}=\sigma\bigl((L_{\mathrm{route}})_{te}\bigr)`, '[T, 512] → [T, 512]', 'Linear routing in FP32 on the full 4,096-dim hidden input, with an independent sigmoid score per expert.', [tex`l=(1.4,0.9,0.7,-0.5)\Rightarrow s\approx(0.8022,0.7109,0.6682,0.3775)`]),
    lineStep('Add the balancing bias and pick the Top-22', tex`r_{te}=s_{te}+b_e,\qquad I_t=\operatorname{TopK}_{22}\bigl((r_{te})_{e=1}^{512}\bigr)`, '[T, 512] → [T, 22]', 'Adds the auxiliary-loss-free FP32 balancing bias e_score_correction_bias for ranking and picks 22 experts (n_group = 1, topk_group = 1 in the config: straight from the whole pool).', [tex`b=(0,-0.12,0.14,0)\Rightarrow I=\{E_0,E_2\}`]),
    lineStep('Normalise the raw scores and scale by 5.0', tex`w_{te}=5.0\cdot\frac{s_{te}}{\sum_{j\in I_t}s_{tj}+10^{-20}},\qquad e\in I_t`, '[T, 22] → [T, 22]', 'Normalises the Top-22 using the raw sigmoid scores without the bias, then multiplies everything by routed_scaling_factor = 5.0.', [tex`(w_0,w_2)\approx(2.7278,2.2722)`])
  ],
  'Gather latent rows per expert': tex`X_e=X_{\mathrm{lat}}[\{t:e\in I_t\},:]`,
  'Latent ReLU² activation': tex`(A_e)_{ij}=\max\!\bigl(0,\,(U_e)_{ij}\bigr)^2`,
  'Shared expert ReLU² activation': tex`(A_{\mathrm{sh}})_{ij}=\max\!\bigl(0,\,(U_{\mathrm{sh}})_{ij}\bigr)^2`,
  'Weighted merge in latent space': tex`(Y_{\mathrm{lat}})_{td}=\sum_{e\in I_t}w_{te}\,(Y_e)_{td}`,
  'Merge routed and shared branches': tex`Y_{td}=(Y_{\mathrm{routed}})_{td}+(Y_{\mathrm{shared}})_{td}`,

  // Output Head
  'Take the last position': tex`(X_{\mathrm{last}})_{b,:}=X_{b,S-1,:}`,
  'Sample, or take the argmax id': [
    tex`\tau=0:\quad \mathrm{id}_{t+1}=\arg\max_v (L_{\mathrm{vocab}})_v`,
    tex`\tau>0:\quad p_v=\frac{\exp((L_{\mathrm{vocab}})_v/\tau)}{\sum_j\exp((L_{\mathrm{vocab}})_j/\tau)},\quad \mathrm{id}_{t+1}\sim p`
  ],

  // MTP auxiliary speculative head
  'MTP speculative draft block (*E)': [
    lineStep('Fuse the last hidden state with the candidate token embedding', tex`H^{(\mathrm{mtp})}_{t}=\operatorname{Proj}\bigl([\,\operatorname{RMSNorm}(H^{(88)}_{t})\ \Vert\ \operatorname{RMSNorm}(E_{\mathrm{tok}}[\mathrm{id}_{t+1}])\,]\bigr)`, '[B, S, 8192] → [B, S, 4096]', 'The multi-token prediction head aligns and fuses the trunk’s last-layer representation with the sampled/draft token embedding, so the following *E block can guess the next future position.'),
    lineStep('Pass through the *E block and reuse the LM head', tex`\widehat{L}^{(+k)}_{t}=\operatorname{RMSNorm}\!\bigl(\mathrm{Block}_{E}(\mathrm{Block}_{*}(H^{(\mathrm{mtp})}_{t}))\bigr)\,W_{\mathrm{lm}}^{\top}`, '[B, S, 4096] → [B, S, 131072]', 'mtp_hybrid_override_pattern = "*E" is 1 GQA layer + 1 LatentMoE layer; at deployment (vLLM/SGLang/TRT-LLM) the same weights draft several steps iteratively and the trunk verifies them in parallel.')
  ]
};

const afterProduct = {};

function op(name, shape, note, example = []) {
  const item = lessons[name];
  if (!item) throw Error('Missing lesson ' + name);
  return Array.isArray(item) && item[0].name ? item : lineStep(name, item, shape, note, example);
}
