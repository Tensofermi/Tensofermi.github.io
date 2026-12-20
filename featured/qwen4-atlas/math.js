// Standard LaTeX helpers for Qwen4-35B-A3B, pre-rendered to native MathML via KaTeX.
const tex = String.raw;
const lineStep = (name, formulas, shape, note = '', example = []) =>
  ({ name, formulas: Array.isArray(formulas) ? formulas : [formulas], shape, note, example });

const symbols = {
  Xemb: tex`X_{\mathrm{emb}}`, Xvis: tex`X_{\mathrm{vis}}`, Xvn: tex`X_{\mathrm{vis,norm}}`,
  patch: 'P_X', Wpatch: 'W_p', Wqkv: tex`W_{qkv}`, QKV: tex`Z_{qkv}`,
  Qh: tex`\widetilde Q_n`, 'Khᵀ': tex`\widetilde K_n^{\top}`, 'softmax(S/√72)': 'P_n',
  Vh: 'V_n', Oh: 'O_n', 'concat(Oh)': tex`\operatorname{concat}_n(O_n)`, Wo: 'W_o',
  W1: 'W_1', W2: 'W_2', W3: 'W_3', 'P′': "P'",
  H: 'H', Hnorm: tex`\widehat H`, X: 'X', U: 'U', V: 'V', K: 'K', Q: 'Q', O: 'O', P: 'P', S: 'S', Y: 'Y', Z: 'Z', G: 'G', F: 'F', A: 'A',
  WdownHC: tex`W_{\mathrm{down}}^{\mathrm{hc}}`, WupHC: tex`W_{\mathrm{up}}^{\mathrm{hc}}`, WinjHC: tex`W_{\mathrm{inj}}^{\mathrm{hc}}`,
  Zhc: tex`Z_{\mathrm{hc}}`, Mhc: tex`M_{\mathrm{hc}}`, Jhc: tex`J_{\mathrm{hc}}`,
  Eple: tex`E_{\mathrm{ple}}`, WkPle: tex`W_{k}^{\mathrm{ple}}`, WvPle: tex`W_{v}^{\mathrm{ple}}`,
  KpleRaw: tex`K_{\mathrm{ple}}^{0}`, Vple: tex`V_{\mathrm{ple}}`,
  WqkvGDN: tex`W_{qkv}^{\mathrm{gdn}}`, QKVgdn: tex`Z_{qkv}^{\mathrm{gdn}}`,
  WzGDN: tex`W_z`, Zgate: 'Z_g', WbGDN: tex`W_{\beta}`, WaGDN: tex`W_a`, B: 'B', Agate: 'A_g',
  Og: tex`O_{\mathrm{gated}}`,
  WqQSA: tex`W_{qg}`, QG: tex`Z_{qg}`, WkQSA: tex`W_k`, WvQSA: tex`W_v`,
  K0: tex`K_0`, V0: tex`V_0`,
  Widx: tex`W_{qk}^{\mathrm{idx}}`, QKidx: tex`Z_{qk}^{\mathrm{idx}}`,
  Qrot: tex`\widetilde Q`, 'Krotᵀ': tex`\widetilde K^{\top}`,
  Wrouter: 'W_r', Lroute: tex`L_{\mathrm{route}}`,
  Xe: 'X_e', Ye: 'Y_e',
  WshGate: tex`w_{\mathrm{sh}}`, Lsh: tex`l_{\mathrm{sh}}`,
  Yrouted: tex`Y_{\mathrm{routed}}`, Yshared: tex`Y_{\mathrm{shared}}`,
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

// Qwen4MoeTextRMSNorm uses zero-centered gain (1 + w) and optional group_size=2048 over 4 streams.
function rms(name, x, width, rows = 'T', output, opts = {}) {
  const X = sym(x);
  const Y = output || ({
    H: tex`\widehat H`,
    Xvis: tex`X_{\mathrm{vis,norm}}`,
    KpleRaw: tex`K_{\mathrm{ple}}`
  }[x] || 'X_n');
  const grouped = Boolean(opts.grouped);
  const row = grouped ? 't,c,' : 't,';
  const col = 'd';
  const denom = grouped ? tex`\nu_{tc}` : tex`\nu_t`;
  const note = opts.note || (grouped
    ? 'Splits the 8,192 dims into 4 groups of 2,048, computes each group’s RMS on its own, then multiplies by the zero-centred gain (1 + w) (modeling_qwen4_moe.py#L95).'
    : 'Each row computes its RMS denominator on its own, then multiplies by the zero-centred learned gain (1 + w_d) (initialised with w = 0).');
  return {
    ...lineStep(
      name,
      [
        denom + tex`=\sqrt{\frac{1}{` + width + tex`}\sum_{k=1}^{` + width + '}' + entry(X, row + 'k') + tex`^{2}+\varepsilon}`,
        entry(Y, row + col) + tex`=(1+w_{` + col + tex`})\,\frac{` + entry(X, row + col) + '}{' + denom + '}'
      ],
      grouped
        ? '[' + rows + ', 4, ' + width + '] → [' + rows + ', 4, ' + width + ']'
        : '[' + rows + ', ' + width + '] → [' + rows + ', ' + width + ']',
      note
    ),
    normSymbols: [X, Y],
    normGrouped: grouped,
    normWidth: width,
    normInputKey: x,
    normOutputKey: opts.outPort || (grouped ? 'Hnorm' : 'Xvn')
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
