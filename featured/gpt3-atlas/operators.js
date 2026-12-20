// GPT-3 175B operator graph definitions.
const mm = (name, a, m, k, b, n, out, note = '') => ({
  name, factors: [a, m, k, b, n, out], note
});
const section = (title, source, ops) => ({
  title, source, ops: ops.flat()
});

const book = {
  bpe: section('Byte-level BPE tokenisation', 'gpt2#encoder.py', [
    op('Byte-level BPE tokenisation', 'text → int[B, S]', 'GPT-2’s vocabulary (50,257 tokens); there is no unknown token <UNK>.')
  ]),
  tokLookup: section('Embedding lookup', 'gpt2#model.py#L154', [
    op('Embedding lookup', '[B, S] → [B, S, 12288]', 'The embedding matrix E_tok has about 618M parameters; as in GPT-2 it is shared with the output head.')
  ]),
  posLookup: section('Learned absolute position embedding', 'gpt2#model.py#L152', [
    op('Look up by position index', 'Positions 0…2047 → [S, 12288]', 'The 2,048-token window comes from GPT-3 §2.1; the learned absolute table follows GPT-2.')
  ]),
  embAdd: section('Add the embeddings to start the residual stream', 'gpt2#model.py#L157', [
    op('Add token and position embeddings', '[B, S, 12288] + [S, 12288] → [B, S, 12288]')
  ]),
  preLn: section('Pre-LayerNorm (Pre-LN)', 'gpt2#model.py#L28', [
    layerNorm('Pre-LayerNorm', 'H', 'X', 12288)
  ]),
  qkv: section('Fused QKV projection and head split', 'gpt2#model.py#L102', [
    mm('Fused QKV projection', 'X', 'T', 12288, 'Wqkv', 36864, 'QKV', '96 heads × 128 is from GPT-3 Table 2.1; the fused projection and biases follow the GPT-2 code.'),
    op('Add the QKV bias and split into 96 heads', '[T, 36864] → 3 × [T, 96, 128]')
  ]),
  denseScore: section('Full causal multi-head attention (dense)', 'gpt3#S2.1', [
    mm('Per-head query–key dot products', 'Q', 'T', 128, 'Kᵀ', 'T', 'S', 'Each head scores every pair in the history on its own.'),
    op('Full causal mask and softmax', '[96, T, T] → [96, T, T]'),
    mm('Read values by weight', 'P', 'T', 'T', 'V', 128, 'O')
  ]),
  bandedScore: section('Locally banded sparse attention (banded · illustrative)', 'sparse#arXiv:1904.10509', [
    mm('Dot products at the sparse candidates', 'Q', 'T', 128, 'Kᵀ', 'T', 'S', 'Only the illustrative local band and strided anchors keep their scores; everything else gets −∞.'),
    op('Locally banded sparse mask and softmax', '[96, T, T] → [96, T, T]'),
    mm('Read values by sparse weight', 'P', 'T', 'T', 'V', 128, 'O')
  ]),
  attnOut: section('Concatenate heads and project out', 'gpt2#model.py#L111', [
    op('Concatenate the 96 head outputs', '[T, 96, 128] → [T, 12288]'),
    mm('Attention output projection', 'Ocat', 'T', 12288, 'Wo', 12288, 'Y'),
    op('Add the output bias', '[T, 12288] + [12288] → [T, 12288]')
  ]),
  resAdd: section('Residual add, single stream', 'gpt2#model.py#L127', [
    op('Residual add, single stream', '[T, 12288] + [T, 12288] → [T, 12288]', 'GPT-2’s Pre-LN design: the sub-layer update is added straight back to the unnormalised main stream H (after the FFN this is L129).')
  ]),
  ffnUp: section('4× up-projection and GELU', 'gpt2#model.py#L118', [
    mm('Layer-1 4× up-projection', 'X', 'T', 12288, 'W1', 49152, 'A', 'The 4× width (49,152) and about 604M parameters per matrix follow GPT-2’s standard ratio.'),
    op('Add the up-projection bias and apply GELU', '[T, 49152] → [T, 49152]')
  ]),
  ffnDown: section('Down-project back to the residual', 'gpt2#model.py#L119', [
    mm('Layer-2 down-projection', 'F', 'T', 49152, 'W2', 12288, 'Y', 'Maps the 49,152-dim intermediate representation back to 12,288 dims.'),
    op('Add the down-projection bias', '[T, 12288] + [12288] → [T, 12288]')
  ]),
  finalLn: section('Final LayerNorm and last-position read-out', 'gpt2#model.py#L167', [
    layerNorm('Final LayerNorm', 'H', 'X', 12288),
    op('Take the last position', '[B, T, 12288] → [B, 12288]')
  ]),
  tiedHead: section('Tied vocabulary projection', 'gpt2#model.py#L171', [
    mm('Vocabulary projection reusing E_tokᵀ', 'Xlast', 'B', 12288, 'Etokᵀ', 50257, 'logits', 'GPT-2’s weight tying: the transposed embedding matrix is reused directly.')
  ]),
  sample: section('Pick the next token', 'gpt2#sample.py', [
    op('Sample, or take the argmax', '[B, 50257] → int[B]')
  ])
};

const GPT2_SHA = window.atlasPinnedSha('gpt3');
const examples = new Map();
function sourceHref(ref) {
  if (ref.startsWith('gpt2#')) {
    const sub = ref.slice(5);
    return 'https://github.com/openai/gpt-2/blob/' + GPT2_SHA + '/src/' + sub;
  }
  if (ref.startsWith('sparse#')) return 'https://arxiv.org/abs/1904.10509';
  return 'https://arxiv.org/abs/2005.14165';
}
function sourceText(ref) {
  if (ref.startsWith('gpt2#')) return 'Inferred from GPT-2 · ' + ref.slice(5);
  if (ref.startsWith('sparse#')) return 'Sparse Transformer pattern · 1904.10509';
  return 'Stated in the GPT-3 paper · ' + ref.replace(/^gpt3#/, '');
}
const shape = (m, n) => String(m) + ' × ' + String(n);

function matrixExample(id, f) {
  const [, m, k, , n] = f;
  const ar = m === 1 ? 1 : 2, ak = k === 1 ? 1 : 3, bc = n === 1 ? 1 : 2;
  const left = [[1, 2, -1], [2, 0, 3]].slice(0, ar).map(r => r.slice(0, ak));
  const right = [[2, -1], [1, 3], [-2, 2]].slice(0, ak).map(r => r.slice(0, bc));
  const value = examples.get(id) || { row: 0, col: 0, open: false };
  const terms = (i, j) => left[i].map((x, t) => x * right[t][j]);
  const product = left.map((_, i) => right[0].map((_, j) => terms(i, j).reduce((a, b) => a + b, 0)));
  const matrix = (name, data, tone, mark, clickable) =>
    '<div class="samplematrix"><small>' + name + '</small><div class="samplegrid ' + tone + '" style="--cols:' + data[0].length + '">' +
    data.map((r, i) => r.map((x, j) => {
      const cls = mark(i, j) ? ' class="hit"' : '';
      return clickable
        ? '<button type="button" data-cell="' + id + '" data-r="' + i + '" data-c="' + j + '" aria-label="Output row ' + (i + 1) + ' , column ' + (j + 1) + ' " aria-pressed="' + mark(i, j) + '"' + cls + '>' + x + '</button>'
        : '<span' + cls + '>' + x + '</span>';
    }).join('')).join('') + '</div></div>';
  const selected = left[value.row].map((x, i) => [x, right[i][value.col]]);
  return '<details class="demo" data-demo="' + id + '"' + (value.open ? ' open' : '') + '><summary>Compute one output element by hand</summary><div class="example"><p>Small worked example · pick an output element to see the row and column it comes from.</p><div class="sampleflow">' +
    matrix('Left matrix', left, 'lhs', i => i === value.row, false) + '<span>×</span>' +
    matrix('Right matrix', right, 'rhs', (_, j) => j === value.col, false) + '<span>=</span>' +
    matrix('Output', product, 'res', (i, j) => i === value.row && j === value.col, true) +
    '</div><output>' + typeset(toyTex(value.row, value.col, selected)) + '</output></div></details>';
}

function opNode(id, key, theme, title, sub = '') {
  const count = graphFor(key).nodes.length;
  const hint = sub ? sub + ' · ' + count + ' steps' : book[key].title + ' · ' + count + ' atomic steps';
  return node(id, theme, () => renderFlow(id + '-dag', key, theme, title, { hideTitle: true }), hint, title);
}

function opChain(id, items, theme) {
  const childIds = items.map((_, i) => id + '-op' + i);
  const allOpen = childIds.length > 1 && childIds.every(cid => state.open.has(cid));
  const bar = childIds.length > 1
    ? '<div class="group-toggle-bar"><button type="button" class="mini-expand" data-expand-group="' + childIds.join(',') + '" data-expand-state="' + (allOpen ? 'open' : 'closed') + '">' + (allOpen ? 'Collapse this group’s formulas' : 'Expand all ' + childIds.length + ' formulas in this group') + '</button></div>'
    : '';
  return bar + seq(...items.map(([key, title, sub], i) => {
    const pos = childIds[i];
    if (i) line(childIds[i - 1], pos);
    return row(opNode(pos, key, theme, title, sub));
  }));
}

document.addEventListener('toggle', e => {
  const el = e.target;
  if (!el.matches?.('details[data-demo]') || !el.isConnected) return;
  const saved = examples.get(el.dataset.demo) || { row: 0, col: 0 };
  saved.open = el.open;
  examples.set(el.dataset.demo, saved);
}, true);

document.addEventListener('click', e => {
  const b = e.target.closest('button[data-cell]');
  if (!b) return;
  const id = b.dataset.cell, root = b.closest('.demo'), r = Number(b.dataset.r), c = Number(b.dataset.c);
  const matrices = root.querySelectorAll('.samplegrid');
  const gridValues = el => Array.from(el.children, x => Number(x.textContent));
  const left = gridValues(matrices[0]), right = gridValues(matrices[1]);
  const k = Number(matrices[0].style.getPropertyValue('--cols')), n = Number(matrices[1].style.getPropertyValue('--cols'));
  const terms = Array.from({ length: k }, (_, i) => [left[r * k + i], right[i * n + c]]);
  [...matrices[0].children].forEach((el, i) => el.classList.toggle('hit', Math.floor(i / k) === r));
  [...matrices[1].children].forEach((el, i) => el.classList.toggle('hit', i % n === c));
  [...matrices[2].children].forEach(el => { el.classList.toggle('hit', el === b); el.setAttribute('aria-pressed', el === b); });
  root.querySelector('output').innerHTML = typeset(toyTex(r, c, terms));
  examples.set(id, { row: r, col: c, open: true });
});
