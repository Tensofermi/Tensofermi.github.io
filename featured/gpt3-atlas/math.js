// Standard LaTeX helpers for GPT-3 175B, compiled to native MathML by compile-math.mjs.
const tex = String.raw;
const lineStep = (name, formulas, shape, note = '', example = []) =>
  ({ name, formulas: Array.isArray(formulas) ? formulas : [formulas], shape, note, example });

const symbols = {
  X: 'X', H: 'H', QKV: tex`Z_{qkv}`, Wqkv: tex`W_{qkv}`,
  Q: 'Q_h', 'Kᵀ': tex`K_h^{\top}`, S: 'S_h', P: 'P_h', V: 'V_h', O: 'O_h',
  Ocat: tex`O_{\mathrm{cat}}`, Wo: 'W_o', Y: 'Y',
  W1: 'W_1', W2: 'W_2', A: 'A', F: 'F',
  Xlast: tex`X_{\mathrm{last}}`, 'Etokᵀ': tex`E_{\mathrm{tok}}^{\top}`, logits: tex`L_{\mathrm{vocab}}`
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

function layerNorm(name, inSym = 'H', outSym = 'X', width = 12288) {
  return {
    ...lineStep(
      name,
      [
        tex`\mu_t=\frac{1}{` + width + tex`}\sum_{k=1}^{` + width + '}' + inSym + tex`_{tk}`,
        tex`\sigma_t^2=\frac{1}{` + width + tex`}\sum_{k=1}^{` + width + '}(' + inSym + tex`_{tk}-\mu_t)^2`,
        outSym + tex`_{td}=\gamma_d\,\frac{` + inSym + tex`_{td}-\mu_t}{\sqrt{\sigma_t^2+\varepsilon}}+\beta_d`
      ],
      '[T, ' + width + '] → [T, ' + width + ']',
      'Full LayerNorm: subtract the row mean μ, divide by the row standard deviation, then scale by γ and add the bias β.'
    ),
    lnSymbols: [inSym, outSym, width]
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
