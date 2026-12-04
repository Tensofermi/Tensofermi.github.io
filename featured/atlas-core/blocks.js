// Parameterized Reusable Architecture Block Library for LLM Architecture Atlases.
// New open-source models (GLM, Qwen, Hunyuan, Llama, Mistral, etc.) can compose
// standard blocks with exact config.json dimensions and only hand-author 1-3 novel mechanisms.
window.AtlasBlocks = (function () {
  const tex = String.raw;

  // Formula-driven toy example evaluator: guarantees example numbers are computed
  // from the exact mathematical function instead of hand-typed approximations.
  function evalVectorExample(inSym, outSym, inputs, fn, digits = 4) {
    const fmt = v => {
      const r = Number(v.toFixed(digits));
      return Object.is(r, -0) ? '0' : String(r);
    };
    const outs = inputs.map(fn);
    return tex`${inSym}=(${inputs.map(fmt).join(',')})\Rightarrow ${outSym}\approx(${outs.map(fmt).join(',')})`;
  }

  function swigluExample(gVals = [2, -1], uVals = [1.5, 2]) {
    const silu = x => x / (1 + Math.exp(-x));
    const fmt = v => Number(v.toFixed(3));
    const res = gVals.map((g, i) => fmt(silu(g) * uVals[i]));
    return tex`G=(${gVals.join(',')}),\,U=(${uVals.join(',')})\Rightarrow F\approx(${res.join(',')})`;
  }

  function situExample(beta = 4.0, gVals = [8, -1]) {
    const fn = g => beta * Math.tanh(g / beta) / (1 + Math.exp(-g));
    return evalVectorExample('G', 'a', gVals, fn, 4);
  }

  function kvBytesPerToken({ layers, numKvHeads, headDim, bytesPerElem = 2, kvLoraRank = 0, qkRopeDim = 0 }) {
    if (kvLoraRank > 0) return layers * (kvLoraRank + qkRopeDim) * bytesPerElem;
    return layers * 2 * numKvHeads * headDim * bytesPerElem;
  }

  // Standard GQA / MHA attention spec generator (covers Llama, Qwen, GLM, Hunyuan, Mistral)
  function gqaSpec({ hiddenSize, numHeads, numKvHeads, headDim, rope = true, qkNorm = false, bias = false, slidingWindow = null }) {
    const qDim = numHeads * headDim;
    const kvDim = numKvHeads * headDim;
    const groupSize = Math.max(1, Math.round(numHeads / numKvHeads));
    const kind = numKvHeads === 1 ? 'MQA' : (numKvHeads < numHeads ? 'GQA (' + numHeads + ':' + numKvHeads + ')' : 'MHA');
    return {
      kind,
      qDim,
      kvDim,
      groupSize,
      scaleDenom: Math.sqrt(headDim),
      summary: kind + ' · ' + numHeads + ' Q 头 / ' + numKvHeads + ' KV 头 × ' + headDim + ' 维' +
        (qkNorm ? ' · QK-Norm' : '') + (rope ? ' · RoPE' : '') + (slidingWindow ? ' · SWA ' + slidingWindow : ''),
      kvPerLayerBytesFp16: 2 * kvDim * 2,
      formulas: {
        qProj: tex`Q = X\,W_q` + (bias ? tex` + \mathbf 1 b_q^{\top}` : ''),
        kProj: tex`K = X\,W_k` + (bias ? tex` + \mathbf 1 b_k^{\top}` : ''),
        vProj: tex`V = X\,W_v` + (bias ? tex` + \mathbf 1 b_v^{\top}` : ''),
        qkNorm: qkNorm ? tex`\hat q_{th}=\operatorname{RMSNorm}(q_{th}),\qquad \hat k_{tg}=\operatorname{RMSNorm}(k_{tg})` : null,
        rope: rope ? tex`\widetilde q_{th}=\operatorname{RoPE}_t(q_{th}),\qquad \widetilde k_{tg}=\operatorname{RoPE}_t(k_{tg})` : null,
        gqaScore: tex`S_{h,ij}=\frac{\langle \widetilde q_{ih},\, \widetilde k_{j,\lfloor h/` + groupSize + tex`\rfloor}\rangle}{\sqrt{` + headDim + tex`}}`,
        softmax: slidingWindow
          ? tex`P_{h,ij}=\frac{\exp(S_{h,ij})}{\sum_{u=\max(0,i-` + (slidingWindow - 1) + tex`)}^{i}\exp(S_{h,iu})}`
          : tex`P_{h,ij}=\frac{\exp(S_{h,ij})}{\sum_{u=0}^{i}\exp(S_{h,iu})}`,
        readValue: tex`O_{ih}=\sum_{j} P_{h,ij}\,v_{j,\lfloor h/` + groupSize + tex`\rfloor}`
      }
    };
  }

  // Standard SwiGLU FFN spec generator
  function swigluSpec({ hiddenSize, interSize, bias = false }) {
    return {
      summary: hiddenSize.toLocaleString() + ' → ' + interSize.toLocaleString() + ' (SwiGLU) → ' + hiddenSize.toLocaleString(),
      formulas: {
        gateUp: tex`G = X\,W_{\mathrm{gate}},\qquad U = X\,W_{\mathrm{up}}`,
        act: tex`F_{tj}=\operatorname{SiLU}(G_{tj})\,U_{tj},\qquad \operatorname{SiLU}(x)=\frac{x}{1+e^{-x}}`,
        down: tex`Y = F\,W_{\mathrm{down}}` + (bias ? tex` + \mathbf 1 b_2^{\top}` : '')
      },
      example: swigluExample()
    };
  }

  // Standard Sparse MoE spec generator
  function moeSpec({ hiddenSize, interSize, routedExperts, activeExperts, sharedExperts = 0, routerType = 'softmax', auxFreeBias = false }) {
    return {
      summary: activeExperts + ' / ' + routedExperts + ' 路由专家' + (sharedExperts ? ' + ' + sharedExperts + ' 共享' : '') + ' · 中间维 ' + interSize.toLocaleString(),
      formulas: {
        score: routerType === 'sigmoid'
          ? tex`s_{te}=\sigma\bigl((L_{\mathrm{route}})_{te}\bigr)`
          : tex`s_{te}=\frac{\exp((L_{\mathrm{route}})_{te})}{\sum_{u=1}^{` + routedExperts + tex`}\exp((L_{\mathrm{route}})_{tu})}`,
        topk: auxFreeBias
          ? tex`I_t=\operatorname{TopK}_{` + activeExperts + tex`}\bigl(s_{te}+b_e\bigr)`
          : tex`I_t=\operatorname{TopK}_{` + activeExperts + tex`}\bigl(s_{te}\bigr)`,
        renorm: tex`w_{te}=\frac{s_{te}}{\sum_{j\in I_t}s_{tj}+\varepsilon},\qquad e\in I_t`
      }
    };
  }

  return {
    evalVectorExample,
    swigluExample,
    situExample,
    kvBytesPerToken,
    gqaSpec,
    swigluSpec,
    moeSpec
  };
})();
