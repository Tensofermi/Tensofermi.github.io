// Atomic DAG builder for GPT-3 175B — 1 core formula per card with explicit LayerNorm mean/variance split.
const atom = (name, formula, ports, extra = {}) => ({ name, formula, ports, ...extra });

const singlePorts = {
  'Byte-level BPE tokenisation': 'text>ids',
  'Embedding lookup': 'ids>Xtok',
  'Look up by position index': 'pos>Xpos',
  'Add token and position embeddings': 'Xtok Xpos>H0',
  'Add the fused projection bias': 'QKV>QKVb',
  'Split out Q, K, V and 96 heads': 'QKVb>Q K V',
  'Scale by √128 and apply the lower-triangular mask': 'S>A',
  'Softmax over past positions': 'A>P',
  'Illustration: banded + strided anchor set': 'pos>bandSet',
  'Scale and softmax over the sparse set': 'S bandSet>P',
  'Concatenate the 96 head outputs': 'O>Ocat',
  'Add the output bias': 'Y>Yb',
  'Residual add, single stream': 'H Yb>Hnext',
  'Add the first-layer bias': 'A>D',
  'Apply the tanh-approximated GELU': 'D>F',
  'Add the down-projection bias': 'Y>Yb',
  'Take the last position': 'X>Xlast'
};

const unitRecipes = {
  'Sample, or take the argmax': [
    atom('Temperature zero: greedy, take the highest score', 0, 'logits>greedyId'),
    atom('Positive temperature: sample from the softmax', 1, 'logits>sampledId')
  ]
};

function layerNormParts(s) {
  const [inp, out, width] = s.lnSymbols;
  return [
    atom('Per-row channel mean μ', s.formulas[0], inp + '>mu', { shape: '[T, 1]' }),
    atom('Per-row channel variance σ²', s.formulas[1], inp + ' mu>var', { shape: '[T, 1]' }),
    atom('Normalise and apply the affine γ, β', s.formulas[2], inp + ' mu var>' + out, { shape: '[T, ' + width + ']' })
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
  if (name === 'Embedding lookup') return [atom(name, 0, singlePorts[name], { equivalent: 1 })];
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
