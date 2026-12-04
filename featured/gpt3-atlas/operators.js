// GPT-3 175B operator graph definitions.
const mm = (name, a, m, k, b, n, out, note = '') => ({
  name, factors: [a, m, k, b, n, out], note
});
const section = (title, source, ops) => ({
  title, source, ops: ops.flat()
});

const book = {
  bpe: section('Byte-level BPE 分词', 'gpt2#encoder.py', [
    op('Byte-level BPE 分词', '文本 → int[B, S]', '沿用 GPT-2 词表（50,257 个 token），无未知词 <UNK>。')
  ]),
  tokLookup: section('词嵌入查表', 'gpt2#model.py#L154', [
    op('词嵌入查表', '[B, S] → [B, S, 12288]', '词表嵌入矩阵 E_tok 约 6.18 亿参数；按 GPT-2 实现与最终输出头共享权重。')
  ]),
  posLookup: section('可学习绝对位置嵌入', 'gpt2#model.py#L152', [
    op('按位置索引查表', '位置 0…2047 → [S, 12288]', '上下文窗口 2,048 由 GPT-3 §2.1 给出；绝对可学习位置表沿用 GPT-2 结构。')
  ]),
  embAdd: section('嵌入相加初始化残差流', 'gpt2#model.py#L157', [
    op('词嵌入与位置嵌入相加', '[B, S, 12288] + [S, 12288] → [B, S, 12288]')
  ]),
  preLn: section('前置 LayerNorm (Pre-LN)', 'gpt2#model.py#L28', [
    layerNorm('Pre-LayerNorm', 'H', 'X', 12288)
  ]),
  qkv: section('融合 QKV 投影与分头', 'gpt2#model.py#L102', [
    mm('融合 QKV 线性投影', 'X', 'T', 12288, 'Wqkv', 36864, 'QKV', '96 头 × 128 维由 GPT-3 表 2.1 给出；融合投影与偏置项沿用 GPT-2 实现。'),
    op('加 QKV 偏置并拆为 96 头', '[T, 36864] → 3 × [T, 96, 128]')
  ]),
  denseScore: section('全因果多头注意力 (Dense)', 'gpt3#S2.1', [
    mm('每头查询与键点积', 'Q', 'T', 128, 'Kᵀ', 'T', 'S', '每头独立计算全部历史两两相关性。'),
    op('全因果掩码与 Softmax', '[96, T, T] → [96, T, T]'),
    mm('按权重读取 Value', 'P', 'T', 'T', 'V', 128, 'O')
  ]),
  bandedScore: section('局部带状稀疏注意力 (Banded · 示意)', 'sparse#arXiv:1904.10509', [
    mm('稀疏候选位置点积', 'Q', 'T', 128, 'Kᵀ', 'T', 'S', '仅在示意的局部带宽与步长锚点位置保留有效打分，其余置 -∞。'),
    op('局部带状稀疏掩码与 Softmax', '[96, T, T] → [96, T, T]'),
    mm('按稀疏权重读取 Value', 'P', 'T', 'T', 'V', 128, 'O')
  ]),
  attnOut: section('多头拼接与输出投影', 'gpt2#model.py#L111', [
    op('拼接 96 头输出', '[T, 96, 128] → [T, 12288]'),
    mm('注意力输出投影', 'Ocat', 'T', 12288, 'Wo', 12288, 'Y'),
    op('加输出偏置', '[T, 12288] + [12288] → [T, 12288]')
  ]),
  resAdd: section('单路残差相加', 'gpt2#model.py#L127', [
    op('单路残差相加', '[T, 12288] + [T, 12288] → [T, 12288]', '沿用 GPT-2 Pre-LN 架构，将子层更新直接加回未归一化的主残差流 H（FFN 后对应 L129）。')
  ]),
  ffnUp: section('4× 升维与 GELU', 'gpt2#model.py#L118', [
    mm('第一层 4× 升维投影', 'X', 'T', 12288, 'W1', 49152, 'A', '4× 宽（49,152）与单矩阵约 6.04 亿参数沿用 GPT-2 标准比例。'),
    op('加升维偏置与 GELU 激活', '[T, 49152] → [T, 49152]')
  ]),
  ffnDown: section('降维投影回残差', 'gpt2#model.py#L119', [
    mm('第二层降维投影', 'F', 'T', 49152, 'W2', 12288, 'Y', '将 49,152 维中间表示映回 12,288 维。'),
    op('加降维偏置', '[T, 12288] + [12288] → [T, 12288]')
  ]),
  finalLn: section('最终 LayerNorm 与末位读出', 'gpt2#model.py#L167', [
    layerNorm('最终 LayerNorm', 'H', 'X', 12288),
    op('取序列末位置', '[B, T, 12288] → [B, 12288]')
  ]),
  tiedHead: section('权重绑定词表投影', 'gpt2#model.py#L171', [
    mm('复用 E_tokᵀ 投影词表', 'Xlast', 'B', 12288, 'Etokᵀ', 50257, 'logits', '沿用 GPT-2 权重绑定实现，直接复用词嵌入矩阵转置。')
  ]),
  sample: section('选择下一词元', 'gpt2#sample.py', [
    op('采样或贪心选下一词元', '[B, 50257] → int[B]')
  ])
};

const GPT2_SHA = '9b63575ef42771a015060c964af2c3da4cf7c8ab';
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
  if (ref.startsWith('gpt2#')) return '沿用 GPT-2 推断 · ' + ref.slice(5);
  if (ref.startsWith('sparse#')) return 'Sparse Transformer 示意 · 1904.10509';
  return 'GPT-3 论文明示 · ' + ref.replace(/^gpt3#/, '');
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
        ? '<button type="button" data-cell="' + id + '" data-r="' + i + '" data-c="' + j + '" aria-label="输出第 ' + (i + 1) + ' 行第 ' + (j + 1) + ' 列" aria-pressed="' + mark(i, j) + '"' + cls + '>' + x + '</button>'
        : '<span' + cls + '>' + x + '</span>';
    }).join('')).join('') + '</div></div>';
  const selected = left[value.row].map((x, i) => [x, right[i][value.col]]);
  return '<details class="demo" data-demo="' + id + '"' + (value.open ? ' open' : '') + '><summary>手算一个输出元素</summary><div class="example"><p>缩维示例 · 点选输出元素，查看对应行和列内积。</p><div class="sampleflow">' +
    matrix('左矩阵', left, 'lhs', i => i === value.row, false) + '<span>×</span>' +
    matrix('右矩阵', right, 'rhs', (_, j) => j === value.col, false) + '<span>=</span>' +
    matrix('输出', product, 'res', (i, j) => i === value.row && j === value.col, true) +
    '</div><output>' + typeset(toyTex(value.row, value.col, selected)) + '</output></div></details>';
}

function opNode(id, key, theme, title, sub = '') {
  const count = graphFor(key).nodes.length;
  const hint = sub ? sub + ' · ' + count + ' 步' : book[key].title + ' · ' + count + ' 步原子运算';
  return node(id, theme, () => renderFlow(id + '-dag', key, theme, title, { hideTitle: true }), hint, title);
}

function opChain(id, items, theme) {
  const childIds = items.map((_, i) => id + '-op' + i);
  const allOpen = childIds.length > 1 && childIds.every(cid => state.open.has(cid));
  const bar = childIds.length > 1
    ? '<div class="group-toggle-bar"><button type="button" class="mini-expand" data-expand-group="' + childIds.join(',') + '" data-expand-state="' + (allOpen ? 'open' : 'closed') + '">' + (allOpen ? '收起本组公式' : '展开本组全部 ' + childIds.length + ' 步公式') + '</button></div>'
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
