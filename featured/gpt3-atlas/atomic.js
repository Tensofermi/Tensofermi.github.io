// Atomic DAG builder for GPT-3 175B — 1 core formula per card with explicit LayerNorm mean/variance split.
const atom = (name, formula, ports, extra = {}) => ({ name, formula, ports, ...extra });

const singlePorts = {
  'Byte-level BPE 分词': 'text>ids',
  '词嵌入查表': 'ids>Xtok',
  '按位置索引查表': 'pos>Xpos',
  '词嵌入与位置嵌入相加': 'Xtok Xpos>H0',
  '加上融合投影偏置': 'QKV>QKVb',
  '拆出 Q、K、V 与 96 个头': 'QKVb>Q K V',
  '按 √128 缩放并施加下三角掩码': 'S>A',
  '沿历史位置做 Softmax': 'A>P',
  '示意：带状 + 步长锚点稀疏集合': 'pos>bandSet',
  '在稀疏集合上缩放并 Softmax': 'S bandSet>P',
  '拼接 96 头输出': 'O>Ocat',
  '加输出偏置': 'Y>Yb',
  '单路残差相加': 'H Yb>Hnext',
  '加第一层偏置': 'A>D',
  '执行 tanh 近似 GELU': 'D>F',
  '加降维偏置': 'Y>Yb',
  '取序列末位置': 'X>Xlast'
};

const unitRecipes = {
  '采样或贪心选下一词元': [
    atom('温度为零：贪心取最大分数编号', 0, 'logits>greedyId'),
    atom('正温度：Softmax 概率采样', 1, 'logits>sampledId')
  ]
};

function layerNormParts(s) {
  const [inp, out, width] = s.lnSymbols;
  return [
    atom('求每行通道均值 μ', s.formulas[0], inp + '>mu', { shape: '[T, 1]' }),
    atom('求每行通道方差 σ²', s.formulas[1], inp + ' mu>var', { shape: '[T, 1]' }),
    atom('标准化并施加仿射变换 γ, β', s.formulas[2], inp + ' mu var>' + out, { shape: '[T, ' + width + ']' })
  ];
}

function opsFor(s) {
  const name = s.name;
  if (s.factors) {
    const [left, , , right, , out] = s.factors;
    const eq = equations(s);
    return [atom(name, eq[0], [left, right].join(' ') + '>' + out, { product: s, equivalent: eq[1] })];
  }
  if (s.lnSymbols) return layerNormParts(s);
  if (name === '词嵌入查表') return [atom(name, 0, singlePorts[name], { equivalent: 1 })];
  if (unitRecipes[name]) return unitRecipes[name];
  if (!singlePorts[name]) throw Error('Missing GPT-3 atomic definition: ' + name);
  return [atom(name, 0, singlePorts[name])];
}

function selectTerms(terms, formula) {
  const plain = formula.replace(/\\(?:operatorname|mathrm|text)\{[^}]*\}/g, ' ').replace(/\\[a-zA-Z]+/g, ' ');
  const compact = formula.replace(/[{}]/g, '');
  const used = new Set();
  return terms.filter(([symbol]) => {
    if (used.has(symbol)) return false;
    used.add(symbol);
    return symbol.split(',').some(part => {
      part = part.trim();
      if (/^[A-Za-z]$/.test(part)) return plain.includes(part);
      if (compact.includes(part.replace(/[{}]/g, ''))) return true;
      const indexed = part.match(/^([a-zA-Z])_\{?[a-z]+\}?$/);
      return indexed && plain.includes(indexed[1] + '_');
    });
  });
}

function atomicGraph(key) {
  const group = book[key], nodes = [], producers = new Map();
  group.ops.forEach((step, stepIndex) => {
    const pieces = opsFor(step), sources = equations(step);
    for (const [pieceIndex, piece] of pieces.entries()) {
      const formula = typeof piece.formula === 'number' ? sources[piece.formula] : piece.formula;
      if (!formula) throw Error('Missing core formula: ' + key + '/' + piece.name);
      const [reads, writes] = piece.ports.split('>').map(s => s.split(' ').filter(Boolean));
      const parents = [...new Set(reads.map(p => producers.get(p)).filter(n => n !== undefined))];
      const id = nodes.length;
      const level = parents.length ? 1 + Math.max(...parents.map(n => nodes[n].level)) : 0;
      const equivalent = typeof piece.equivalent === 'number' ? sources[piece.equivalent] : piece.equivalent;
      const terms = selectTerms([...(piece.terms || []), ...glossaryFor(key, step)], formula + (equivalent || ''));
      const shape = piece.shape || (pieces.length === 1 ? step.shape : '');
      nodes.push({
        ...piece, id, formula, equivalent, terms, parents, level, shape, step, stepIndex, pieceIndex,
        note: piece.note || (pieces.length === 1 ? step.note : ''),
        example: pieceIndex === pieces.length - 1 && !step.factors ? step.example : []
      });
      for (const port of writes) producers.set(port, id);
    }
  });
  return nodes;
}
