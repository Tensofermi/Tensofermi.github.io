// Standard LaTeX helpers for NVIDIA Nemotron 3 Super 120B-A12B.
const tex = String.raw;
const lineStep = (name, formulas, shape, note = '', example = []) =>
  ({ name, formulas: Array.isArray(formulas) ? formulas : [formulas], shape, note, example });

const symbols = {
  Xemb: tex`X_{\mathrm{emb}}`,
  H: 'H', X: 'X', Y: 'Y', Z: 'Z',
  // Mamba-2
  Win: tex`W_{\mathrm{in}}`, Zin: tex`Z_{\mathrm{in}}`,
  Wout: tex`W_{\mathrm{out}}`, Ygn: tex`Y_{\mathrm{gn}}`,
  // Attention (NoPE 16:1 GQA)
  Wq: 'W_q', Wk: 'W_k', Wv: 'W_v', Wo: 'W_o',
  Q: 'Q', K: 'K', V: 'V', S: 'S', P: 'P', O: 'O',
  'Krepᵀ': tex`K_{\mathrm{rep}}^{\top}`, Vrep: tex`V_{\mathrm{rep}}`,
  'concat(O)': tex`\operatorname{concat}_h(O_h)`,
  // LatentMoE (ReLU^2)
  Wrouter: 'W_r', Lroute: tex`L_{\mathrm{route}}`,
  Wfc1: tex`W_{\mathrm{lat},1}`, Wfc2: tex`W_{\mathrm{lat},2}`,
  Xlat: tex`X_{\mathrm{lat}}`, Xe: 'X_e', Ue: 'U_e', Ae: 'A_e', Ye: 'Y_e',
  Ylat: tex`Y_{\mathrm{lat}}`, Yrouted: tex`Y_{\mathrm{routed}}`,
  WupE: tex`W_{\mathrm{up},e}`, WdnE: tex`W_{\mathrm{down},e}`,
  WupS: tex`W_{\mathrm{up,sh}}`, WdnS: tex`W_{\mathrm{down,sh}}`,
  Us: tex`U_{\mathrm{sh}}`, As: tex`A_{\mathrm{sh}}`, Yshared: tex`Y_{\mathrm{shared}}`,
  // Output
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

function rms(name, x, width, rows = 'T', output) {
  const X = sym(x);
  const Y = output || (x === 'H' ? 'X' : 'X_n');
  const perToken = x === 'H';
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
      'NemotronHRMSNorm computes each row’s RMS in FP32, multiplies by the learned gain γ and casts back to BF16.'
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
