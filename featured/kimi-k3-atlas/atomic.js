// Atomic DAG builder for Kimi K3 — splits every operator group into 1-formula-per-card atomic steps.
const atom = (name, formula, ports, extra = {}) => ({ name, formula, ports, ...extra });

const singlePorts = {
  'Encode the input sequence': 'text>ids',
  'Read embedding rows': 'ids>Xemb',
  'Unfold RGB image patches': 'pixels>patch',
  '2×2 spatial merge': 'Xvis>U',
  'Vision attention softmax': 'S>softmax(S/8)',
  'Replace the media placeholders': 'Xemb Y>Xemb',
  'Concatenate past blocks and the current block': 'B P>Vblocks',
  'RMSNorm each block': 'Vblocks>Kblocks',
  'Dot product with the learned pseudo-query': 'Kblocks>resScores',
  'Normalise the weights along the block axis': 'resScores>resAlpha',
  'Weighted aggregation into the entry representation': 'resAlpha Vblocks>h',
  'Archive a snapshot of the current block': 'B P>Bnext',
  'Accumulate into the current block’s residual': 'P Y>Pnext',
  'Length-4 causal conv along the sequence': 'Qo Ko Vo>convOut',
  'Apply SiLU and split into 96 heads': 'convOut>qkvHeads',
  'L2 normalisation of Q and K': 'qkvHeads>qkNorm',
  'Per-channel log forget gate g': 'F>logDecay',
  'Turn into decay factors and step β': 'logDecay B>alphaBeta',
  'Decay the old state per channel': 'Sprev alpha>Sdec',
  'Read the prediction from the decayed state': 'Sdec k>vhat',
  'Compute the value residual (delta)': 'vhat v>deltaErr',
  'Write the outer-product correction to get the new state': 'Sdec deltaErr>Scur',
  'Read this step’s output with the query': 'Scur q>kdaOut',
  'Per-head RMSNorm times the sigmoid gate': 'kdaOut G>Og',
  'Split into 96 position-free query heads': 'Qflat>Q',
  'Split the KV latent and the shared tail key': 'Z>Ckv Kshared',
  'Concatenate the keys and values of 96 heads': 'Z Kshared>K V',
  'Scaling and causal mask': 'S>A',
  'Softmax over past positions': 'A>P',
  'Multiply by the sigmoid output gate': 'O G>Og',
  'Gate branch: tanh and sigmoid': 'G>situGate',
  'Content branch: bounded squashing and multiply': 'U situGate>F',
  'Independent sigmoid scores': 'Lroute>rawScore',
  'Add the quantile balancing bias and pick Top-16': 'rawScore>chosen',
  'Renormalise the raw scores': 'rawScore chosen>weights',
  'Gather latent rows per expert': 'Xlat>Xe',
  'Weighted merge in latent space': 'Ye>Ylat',
  'Merge routed and shared branches': 'Yrouted Yshared>Y',
  'Element-wise GELU': 'A>F',
  'Take the last position': 'X>Xlast'
};

const unitRecipes = {
  'Add 2D position and split QKV': [
    atom('Split Q, K, V along channels', 0, 'QKV>visQ visK Vh'),
    atom('2D RoPE on the vision Q and K', 1, 'visQ visK>Qh Khᵀ')
  ],
  'Initialise the block residual pool': [
    atom('Write the initial embedding as past block 0', 0, 'Xemb>B0'),
    atom('Initialise the current block’s local running sum', 1, 'Xemb>P0')
  ],
  'Sample, or take the argmax id': [
    atom('Temperature zero: greedy, take the highest score', 0, 'logits>greedyId'),
    atom('Positive temperature: sample from the softmax', 1, 'logits>sampledId')
  ]
};

function normParts(s) {
  const [x, y] = s.normSymbols, row = s.perToken ? 't' : 'i', col = s.perToken ? 'd' : 'j';
  const [, width] = s.shape.match(/\[[^,\]]+,\s*(\d+)\]/);
  const input = s.perToken ? 'h' : (x === tex`C_{kv}` ? 'Ckv' : x === tex`Y_{\mathrm{lat}}` ? 'Ylat' : x === tex`X_{\mathrm{vis}}` ? 'Xvis' : x === 'Y' ? 'Y' : 'R');
  const output = s.perToken ? 'X' : (y === tex`Q_{\mathrm{low}}` ? 'Qlow' : y === tex`C_{kv,\mathrm{norm}}` ? 'Ckv' : y === tex`Y_{\mathrm{lat,norm}}` ? 'YlatN' : y === tex`X_{\mathrm{vis,norm}}` ? 'Xvn' : 'Ynorm');
  const mean = 'm_{' + row + '}', divisor = tex`\nu_{` + row + '}', normalized = 'u_{' + row + col + '}';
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
    const leftPort = left === 'concat(Oh)' ? 'Oh' : left;
    const reads = [leftPort, right].join(' ');
    return [atom(name, eq[0], reads + '>' + out, { product: s, equivalent: eq[1] })];
  }
  if (s.normSymbols) return normParts(s);
  if (name === 'Read embedding rows') return [atom(name, 0, singlePorts[name], { equivalent: 1 })];
  if (name === 'Write the outer-product correction to get the new state') return [atom(name, 0, singlePorts[name], { equivalent: 1, equivalenceLabel: 'Report formula (1), expanded', widget: 'kdaState' })];
  if (unitRecipes[name]) return unitRecipes[name];
  if (!singlePorts[name]) throw Error('Missing Kimi K3 atomic definition: ' + name);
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
