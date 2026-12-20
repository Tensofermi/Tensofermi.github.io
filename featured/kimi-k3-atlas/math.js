// Standard LaTeX helpers for Kimi K3, pre-rendered to native MathML by compile-math.mjs.
const tex = String.raw;
const lineStep = (name, formulas, shape, note = '', example = []) =>
  ({ name, formulas: Array.isArray(formulas) ? formulas : [formulas], shape, note, example });

const symbols = {
  Xemb: tex`X_{\mathrm{emb}}`, Xvis: tex`X_{\mathrm{vis}}`, Xvn: tex`X_{\mathrm{vis,norm}}`,
  patch: 'P_X', Wpatch: 'W_p', Wqkv: tex`W_{qkv}`, QKV: tex`Z_{qkv}`,
  Qh: tex`\widetilde Q_n`, 'Khᵀ': tex`\widetilde K_n^{\top}`, 'softmax(S/8)': 'P_n',
  Vh: 'V_n', Oh: 'O_n', 'concat(Oh)': tex`\operatorname{concat}_n(O_n)`, Wo: 'W_o',
  'RMS(Y)': tex`Y_{\mathrm{norm}}`, W1: 'W_1', W2: 'W_2', W3: 'W_3', 'P′': "P'",
  H: 'H', h: 'h', X: 'X', B: 'B', V: 'V', K: 'K', Q: 'Q', O: 'O', P: 'P', S: 'S', Y: 'Y', Z: 'Z',
  Wq: 'W_q', Wk: 'W_k', Wv: 'W_v', Wg: 'W_g', Wb: tex`W_{\beta}`,
  Wfa: tex`W_{f,a}`, Wfb: tex`W_{f,b}`, Fsub: tex`F_{\mathrm{low}}`, F: 'F',
  Qo: tex`Q_0`, Ko: tex`K_0`, Vo: tex`V_0`,
  Wqa: tex`W_{q,a}`, Wqb: tex`W_{q,b}`, Qlow: tex`Q_{\mathrm{low}}`, Qflat: tex`Q_{\mathrm{flat}}`,
  Wkva: tex`W_{kv,a}`, Wkvb: tex`W_{kv,b}`, Ckv: tex`C_{kv}`, Krot: tex`K_{\mathrm{shared}}`,
  Kpass: tex`K_{\mathrm{nope}}`, 'Kᵀ': tex`K^{\top}`, Og: tex`O_{\mathrm{gated}}`,
  Wrouter: 'W_r', Lroute: tex`L_{\mathrm{route}}`,
  WdownL: tex`W_{\mathrm{down,lat}}`, WupL: tex`W_{\mathrm{up,lat}}`,
  Xlat: tex`X_{\mathrm{lat}}`, Xe: 'X_e', Ye: 'Y_e', Ylat: tex`Y_{\mathrm{lat}}`,
  YlatN: tex`Y_{\mathrm{lat,norm}}`, Yrouted: tex`Y_{\mathrm{routed}}`,
  Yshared: tex`Y_{\mathrm{shared}}`,
  Xlast: tex`X_{\mathrm{last}}`, 'Wlmᵀ': tex`W_{\mathrm{lm}}^{\top}`, logits: tex`L_{\mathrm{vocab}}`,
  Wres: tex`w_{\mathrm{res}}`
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

function rms(name, x, width, rows = 'T', output) {
  const X = sym(x);
  const Y = output || ({
    h: 'X', R: tex`Q_{\mathrm{low}}`, Ckv: tex`C_{kv,\mathrm{norm}}`,
    Ylat: tex`Y_{\mathrm{lat,norm}}`, Xvis: tex`X_{\mathrm{vis,norm}}`, Y: tex`Y_{\mathrm{norm}}`,
    U: tex`U_{\mathrm{norm}}`
  }[x] || 'X_n');
  const perToken = x === 'h';
  const row = perToken ? 't' : 'i', col = perToken ? 'd' : 'j';
  const denominator = tex`\nu_{` + row + '}';
  return {
    ...lineStep(
      name,
      [
        denominator + tex`=\sqrt{\frac{1}{` + width + tex`}\sum_{k=1}^{` + width + '}' + entry(X, row + 'k') + tex`^{2}+\varepsilon}`,
        entry(Y, row + col) + tex`=\gamma_{` + col + tex`}\,\frac{` + entry(X, row + col) + '}{' + denominator + '}'
      ],
      '[' + rows + ', ' + width + '] → [' + rows + ', ' + width + ']',
      'Each row computes its RMS denominator on its own, then the learned per-channel scale γ adjusts it.'
    ),
    normSymbols: [X, Y],
    perToken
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
