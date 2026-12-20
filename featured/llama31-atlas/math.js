// Standard LaTeX helpers for Llama 3.1-8B, compiled to native MathML by atlas-cli.mjs.
const tex = String.raw;
const lineStep = (name, formulas, shape, note = '', example = []) =>
  ({ name, formulas: Array.isArray(formulas) ? formulas : [formulas], shape, note, example });

const symbols = {
  X: 'X', H: 'H',
  Wq: 'W_q', Wk: 'W_k', Wv: 'W_v', Wo: 'W_o',
  Qflat: tex`Z_q`, Kflat: tex`Z_k`, Vflat: tex`Z_v`,
  Q: tex`\widetilde Q_h`, 'Krepᵀ': tex`\widetilde K^{\mathrm{rep}\top}_h`,
  S: 'S_h', P: 'P_h', Vrep: tex`V^{\mathrm{rep}}_h`, O: 'O_h',
  Ocat: tex`O_{\mathrm{cat}}`, Y: 'Y',
  Wgate: tex`W_{\mathrm{gate}}`, Wup: tex`W_{\mathrm{up}}`, Wdown: tex`W_{\mathrm{down}}`,
  G: 'G', U: 'U', F: 'F',
  Xlast: tex`X_{\mathrm{last}}`, 'Wlmᵀ': tex`W_{\mathrm{lm}}^{\top}`, logits: tex`L_{\mathrm{vocab}}`
};

function sym(label) {
  if (Object.hasOwn(symbols, label)) return symbols[label];
  if (/^(\d+|[A-Za-z]|\d+[A-Z])$/.test(label)) return String(label);
  throw Error('Missing mathematical symbol: ' + label);
}

function entry(symbol, indices) {
  return /^[A-Za-z]$/.test(symbol) ? symbol + '_{' + indices + '}' : tex`\bigl(` + symbol + tex`\bigr)_{` + indices + '}';
}

function equations(step) {
  if (!step.factors) return step.formulas;
  const [a, , k, b, , y] = step.factors;
  const A = sym(a), B = sym(b), Y = sym(y);
  return [
    Y + ' = ' + A + tex`\,` + B,
    entry(Y, 'ij') + tex` = \sum_{k=1}^{` + sym(k) + '} ' + entry(A, tex`ik`) + tex`\,` + entry(B, tex`kj`)
  ];
}

function rmsNorm(name, inSym = 'H', outSym = 'X', width = 4096) {
  return {
    ...lineStep(
      name,
      [
        tex`m_t=\frac{1}{` + width + tex`}\sum_{k=1}^{` + width + '}' + inSym + tex`_{tk}^{2}`,
        tex`\nu_t=\sqrt{m_t+\varepsilon}`,
        outSym + tex`_{td}=\gamma_d\,\frac{` + inSym + tex`_{td}}{\nu_t}`
      ],
      '[T, ' + width + '] → [T, ' + width + ']',
      'LlamaRMSNorm computes the row RMS ν_t in FP32 (ε = 10⁻⁵) and rescales, with no mean subtraction μ and no bias β, then casts back to BF16 and multiplies by the channel gain γ.',
      [tex`h=(2,-1,1,0),\,\gamma=(1,1.2,0.8,1)\Rightarrow \nu\approx 1.2247,\,x\approx(1.633,-0.980,0.653,0)`]
    ),
    rmsSymbols: [inSym, outSym, width]
  };
}

function toyTex(r, c, pairs) {
  const factor = v => v < 0 ? '(' + v + ')' : String(v);
  return 'Y_{' + (r + 1) + ',' + (c + 1) + '}=' +
    pairs.map(([a, b]) => factor(a) + tex`\cdot` + factor(b)).join('+') + '=' +
    pairs.reduce((sum, [a, b]) => sum + a * b, 0);
}

function htmlEscape(s) {
  return String(s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

function typeset(source) {
  const markup = mathMarkup[source];
  if (!markup) throw Error('Missing pre-rendered formula ' + source);
  return '<div class="math-line">' + markup + '</div>';
}
