// Atomic DAG builder for NVIDIA Nemotron 3 Super 120B-A12B.
// Splits every operator group into 1-formula-per-card atomic steps with explicit port dependencies.
const atom = (name, formula, ports, extra = {}) => ({ name, formula, ports, ...extra });

const singlePorts = {
  'Encode the input sequence': 'text>ids',
  'Read embedding rows': 'ids>Xemb',
  'Residual add, single stream': 'H Y>Hnext',

  // Mamba-2
  'Split z, xBC and the step dt': 'Zin>gate xbc dtRaw',
  'Length-4 causal conv along the sequence': 'xbc>convOut',
  'Apply SiLU and split out x, B, C': 'convOut>xHeads Bgrp Cgrp',
  'Softplus time step and clamp': 'dtRaw>dt',
  'Per-head negative decay rate and discrete factor': 'dt>dA',
  'Broadcast B over 8 groups and discretise': 'dt Bgrp>dB',
  'Recurrent update of the constant FP32 state': 'dA dB xHeads>Scur',
  'State read-out and D skip connection': 'Scur Cgrp xHeads>ySsm',
  'First multiply by the SiLU gate branch z': 'ySsm gate>yGated',
  'RMSNorm each of the 8 groups separately': 'yGated>Ygn',

  // Attention (NoPE 16:1 GQA)
  'Split out 32 Q heads and 2 KV heads (NoPE)': 'Q K V>qkvHeads',
  '16:1 KV group broadcast': 'qkvHeads>Krepᵀ Vrep',
  'Scaling and lower-triangular causal mask': 'S>A',
  'FP32 causal softmax': 'A>P',

  // LatentMoE
  'Independent sigmoid scores': 'Lroute>rawScore',
  'Add the balancing bias and pick the Top-22': 'rawScore>chosen',
  'Normalise the raw scores and scale by 5.0': 'rawScore chosen>weights',
  'Gather latent rows per expert': 'Xlat>Xe',
  'Latent ReLU² activation': 'Ue>Ae',
  'Shared expert ReLU² activation': 'Us>As',
  'Weighted merge in latent space': 'Ye>Ylat',
  'Merge routed and shared branches': 'Yrouted Yshared>Y',

  // Output & MTP
  'Take the last position': 'X>Xlast',
  'Fuse the last hidden state with the candidate token embedding': 'H>hMtp',
  'Pass through the *E block and reuse the LM head': 'hMtp>mtpLogits'
};

const unitRecipes = {
  'Sample, or take the argmax id': [
    atom('Temperature zero: greedy, take the highest score', 0, 'logits>greedyId'),
    atom('Positive temperature: sample from the softmax', 1, 'logits>sampledId')
  ]
};

function normParts(s) {
  const [x, y] = s.normSymbols, row = s.perToken ? 't' : 'i', col = s.perToken ? 'd' : 'j';
  const [, width] = s.shape.match(/\[[^,\]]+,\s*(\d+)\]/);
  const input = s.perToken ? 'H' : 'X';
  const output = s.perToken ? 'X' : 'Xnorm';
  const mean = 'm_{' + row + '}', divisor = tex`\nu_{` + row + '}';
  const singleRow = s.shape.split(' → ')[0].replace(/,\s*\d+\]/, ', 1]');
  return [
    atom('Mean square over each row’s channels', mean + tex`=\frac{1}{` + width + tex`}\sum_{k=1}^{` + width + '}' + entry(x, row + 'k') + '^2', input + '>normMean', { shape: singleRow, terms: [['m', 'Mean of the squares of every channel in the row']] }),
    atom('Add ε, take the square root: the RMS', divisor + tex`=\sqrt{` + mean + tex`+\varepsilon}`, 'normMean>normDiv', { shape: singleRow, terms: [['m', 'Row mean square from the previous step']] }),
    atom('Divide each channel by the RMS and multiply by the gain γ', entry(y, row + col) + tex`=\gamma_{` + col + tex`}\,\frac{` + entry(x, row + col) + '}{' + divisor + '}', input + ' normDiv>' + output, { shape: s.shape })
  ];
}

function opsFor(s) {
  const name = s.name;
  if (s.factors) {
    const [left, , , right, , out] = s.factors;
    const eq = equations(s);
    const leftPort = left === 'concat(O)' ? 'O' : left;
    const reads = [leftPort, right].join(' ');
    return [atom(name, eq[0], reads + '>' + out, { product: s, equivalent: eq[1] })];
  }
  if (s.normSymbols) return normParts(s);
  if (name === 'Read embedding rows') return [atom(name, 0, singlePorts[name], { equivalent: 1 })];
  if (name === 'Recurrent update of the constant FP32 state') {
    return [atom(name, 0, singlePorts[name], { equivalent: 1, equivalenceLabel: 'Outer-product form', widget: 'kdaState' })];
  }
  if (name === 'Weighted merge in latent space') {
    return [atom(name, 0, singlePorts[name], { widget: 'resampleDemo' })];
  }
  if (unitRecipes[name]) return unitRecipes[name];
  if (!singlePorts[name]) throw Error('Missing Nemotron 3 atomic definition: ' + name);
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
