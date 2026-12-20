// Atomic DAG builder for Qwen4-35B-A3B — splits every operator group into 1-formula-per-card atomic steps.
const atom = (name, formula, ports, extra = {}) => ({ name, formula, ports, ...extra });

const singlePorts = {
  'Encode the input sequence': 'text>ids',
  'Read embedding rows': 'ids>Xemb',
  'Unfold 2×16×16 spatio-temporal patches': 'pixels>patch',
  'Bilinearly interpolated 2D position embedding': 'Xvis>XvisPos',
  'Mean and variance': 'Xvis>lnStat',
  'Standardise and apply the affine scale': 'Xvis lnStat>Xvn',
  'Vision attention softmax': 'S>softmax(S/√72)',
  '2×2 spatial merge': 'Xvis>U',
  'Element-wise GELU': 'A>F',
  'Replace the image and video placeholders': 'Xemb Y>Xemb',
  'Compute 32 inverse frequencies and T/H/W phases': 'pos3d>freqs',
  'Reassemble the spectrum interleaved as [11, 11, 10]': 'freqs>ropeCosSin',
  'Copy into 4 parallel residual streams': 'Xemb>H',
  'Low-rank SiLU down-projection': 'Hnorm>Zhc',
  'Sigmoid into 4-stream per-channel gates': 'Zhc>Mhc',
  'Read the sub-layer input as a weighted 4-stream mean': 'Mhc Hnorm>X',
  'Produce 4-stream scalar write gates': 'Jhc>gInj',
  'Write back into the 4 residual streams with the scalar gates': 'H gInj Y>Hnext',
  'Extract 2-gram and 3-gram windows within the segment': 'ids>winIds',
  '16-head SplitMix64 prime hashing': 'winIds>ngramIdx',
  'Look up the 20.48B hash table and concatenate 16 heads': 'ngramIdx>Eple',
  'Scaled dot product per stream': 'Kple Qple>uPle',
  'Signed-sqrt squashing and sigmoid gate': 'uPle Vple>Gple',
  'Length-4 dilated causal conv (d = 3) and SiLU': 'Gple>Cple',
  'Add the residual and write into the 4-stream bus': 'Gple Cple>Hple',
  'Length-4 causal conv along the sequence plus SiLU': 'QKVgdn>convOut',
  'Split into 16 QK heads and 32 V heads': 'convOut>qkvHeads',
  'Group-reuse Q/K, L2-normalise and scale': 'qkvHeads>qkNorm',
  'Per-head log decay g': 'Agate>logDecay',
  'Turn into scalar decay α and step β': 'logDecay B>alphaBeta',
  'Decay the old state by the per-head scalar': 'Sprev alpha>Sdec',
  'Read the prediction from the decayed state': 'Sdec k>vhat',
  'Step-scaled value residual': 'vhat v beta>delta',
  'Outer-product correction gives the new FP32 state': 'Sdec delta>Scur',
  'Read this step’s output with the scaled query': 'Scur q>gdnOut',
  'Per-head RMSNorm and sigmoid gate': 'gdnOut Zgate>Og',
  'Split the query Q and the output gate G': 'QG>qRaw G',
  'RMSNorm the 16 Q heads and 2 K heads': 'qRaw K0>qkNormed',
  'Rotate only the first 64 dims (the last 192 stay NoPE)': 'qkNormed>Qrot Krot',
  'Split 4 Q heads and 1 shared K head': 'QKidx>idxQ idxKraw',
  'Mean-pool every 4 tokens and add the block-start M-RoPE': 'idxKraw>idxKblk',
  '4-head ReLU dot products summed into block relevance': 'idxQ idxKblk>blkScore',
  'Causally pick the Top-512 blocks and append the current tail block': 'blkScore>topkIdx',
  'Scale and mask non-Top-K positions': 'S>A',
  'FP32 softmax over the sparse set': 'A>P',
  'Multiply by the sigmoid output gate': 'O G>Og',
  'FP32 softmax probabilities': 'Lroute>probs',
  'Pick the Top-8 and renormalise the weights': 'probs>topWeights',
  'Gather token rows by expert': 'X>Xe',
  'SwiGLU gated activation': 'G U>F',
  'Weighted sum of the 8 expert outputs': 'Ye>Yrouted',
  'Apply the shared expert’s sigmoid scalar gate': 'Y Lsh>Yshared',
  'Merge routed and shared branches': 'Yrouted Yshared>Y',
  'Take the last position': 'X>Xlast',
  'Concatenate the trunk representation and the shifted embedding': 'Hmain>Hmtp',
  'The shared LM head outputs multi-step draft distributions': 'Hmtp>mtpLogits'
};

const unitRecipes = {
  'Split QKV and apply axial 2D RoPE': [
    atom('Split the vision Q, K, V along channels', 0, 'QKV>visQ visK Vh'),
    atom('Axial 2D RoPE on the vision Q and K', 1, 'visQ visK>Qh Khᵀ')
  ],
  'Sample, or take the argmax id': [
    atom('Temperature zero: greedy, take the highest score', 0, 'logits>greedyId'),
    atom('Positive temperature: sample from the softmax', 1, 'logits>sampledId')
  ]
};

function normParts(s) {
  const [x, y] = s.normSymbols;
  const grouped = Boolean(s.normGrouped);
  const width = s.normWidth || 2048;
  const row = grouped ? 't,c,' : 't,';
  const col = 'd';
  const input = s.normInputKey || 'H';
  const output = s.normOutputKey || 'Hnorm';
  const mean = grouped ? 'm_{tc}' : 'm_t';
  const divisor = grouped ? tex`\nu_{tc}` : tex`\nu_t`;
  const singleRow = grouped ? '[T, 4, 1]' : s.shape.split(' → ')[0].replace(/,\s*\d+\]/, ', 1]');
  return [
    atom(
      grouped ? 'Mean square over the 2,048 channels of each stream' : 'Mean square over each row’s channels',
      mean + tex`=\frac{1}{` + width + tex`}\sum_{k=1}^{` + width + '}' + entry(x, row + 'k') + '^2',
      input + '>' + output + 'Mean',
      { shape: singleRow, terms: [[mean, grouped ? 'Mean of the squares of this stream’s 2,048 channels' : 'Mean of the squares of every channel in the row']] }
    ),
    atom(
      'Add ε, take the square root: the RMS',
      divisor + tex`=\sqrt{` + mean + tex`+\varepsilon}`,
      output + 'Mean>' + output + 'Div',
      { shape: singleRow, terms: [[mean, 'Per-stream / per-row mean square from the previous step']] }
    ),
    atom(
      'Divide by the RMS and multiply by the zero-centred gain (1+w)',
      entry(y, row + col) + tex`=(1+w_{` + col + tex`})\,\frac{` + entry(x, row + col) + '}{' + divisor + '}',
      input + ' ' + output + 'Div>' + output,
      { shape: s.shape }
    )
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
  if (name === 'Outer-product correction gives the new FP32 state') return [atom(name, 0, singlePorts[name], { equivalent: 1, equivalenceLabel: 'Gated delta rule, closed form', widget: 'kdaState' })];
  if (name === 'Causally pick the Top-512 blocks and append the current tail block') return [atom(name, 0, singlePorts[name], { widget: 'resampleDemo' })];
  if (unitRecipes[name]) return unitRecipes[name];
  if (!singlePorts[name]) throw Error('Missing Qwen4 atomic definition: ' + name);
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
