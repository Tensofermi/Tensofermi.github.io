// Atomic DAG builder for Llama 3.1-8B — 1 core formula per card with RMSNorm split & interactive widgets.
const atom = (name, formula, ports, extra = {}) => ({ name, formula, ports, ...extra });

const singlePorts = {
  'Tiktoken BPE tokenisation': 'text>ids',
  'Embedding lookup': 'ids>H0',
  'Llama 3.1 three-band smoothed frequency scaling': 'invFreq>scaledFreq',
  'Reshape into 32 Q heads and 8 KV heads': 'Qflat Kflat Vflat>Q K V',
  'Front/back half pairing rotate_half': 'Q K>Qrot Krot',
  'repeat_kv maps the 32:8 head groups': 'Ktilde V>Krepᵀ Vrep',
  'Scale by √128 and apply the causal mask': 'S>A',
  'FP32 causal softmax': 'A>P',
  'Concatenate the 32 head outputs': 'O>Ocat',
  'Residual add, single stream': 'H Y>Hnext',
  'Element-wise SiLU-gated product': 'G U>F',
  'Take the last position': 'X>Xlast'
};

const unitRecipes = {
  'Base inverse frequencies and wavelengths': [
    atom('Compute base inverse frequency θ_i and wavelength λ_i', 0, 'theta>invFreq', { shape: '[64]' }),
    atom('Compute the high/low-frequency wavelength cut-offs', 1, 'origCtx>wlBounds', { shape: 'scalar thresholds' })
  ],
  'Build the cos / sin phase table for the whole sequence': [
    atom('Compute position phases and concatenate to 128 dims', 0, 'scaledFreq>phi', { shape: '[B, S, 128]' }),
    atom('Look up cosine C_t and sine R_t', 1, 'phi>cosSin', { shape: '2 × [B, S, 128]' })
  ],
  'Sample, or take the argmax': [
    atom('Temperature zero: greedy, take the highest score', 0, 'logits>greedyId'),
    atom('Positive temperature: sample from the softmax', 1, 'logits>sampledId')
  ]
};

function rmsNormParts(s) {
  const [inp, out, width] = s.rmsSymbols;
  return [
    atom('FP32 row mean of squared channels m_t', s.formulas[0], inp + '>ms', { shape: '[T, 1]' }),
    atom('Add ε = 10⁻⁵ and take the square root: RMS ν_t', s.formulas[1], 'ms>rmsDiv', { shape: '[T, 1]' }),
    atom('Divide by the RMS, cast back to BF16, multiply by gain γ (no bias)', s.formulas[2], inp + ' rmsDiv>' + out, { shape: '[T, ' + width + ']' })
  ];
}

function opsFor(s) {
  const name = s.name;
  if (s.factors) {
    const [left, , , right, , out] = s.factors;
    const eq = equations(s);
    return [atom(name, eq[0], [left, right].join(' ') + '>' + out, { product: s, equivalent: eq[1] })];
  }
  if (s.rmsSymbols) return rmsNormParts(s);
  if (name === 'Embedding lookup') return [atom(name, 0, singlePorts[name], { equivalent: 1 })];
  if (name === 'Apply the pairwise planar rotary position encoding (RoPE)') {
    return [atom(name, 0, 'Qrot Krot>Qtilde Ktilde', { equivalent: 1, equivalenceLabel: 'One pair’s rotation matrix', widget: 'ropeDemo' })];
  }
  if (name === 'repeat_kv maps the 32:8 head groups') {
    return [atom(name, 0, singlePorts[name], { widget: 'gqaDemo' })];
  }
  if (name === 'Element-wise SiLU-gated product') {
    return [atom(name, 0, singlePorts[name], { widget: 'swigluDemo' })];
  }
  if (name === 'Llama 3.1 three-band smoothed frequency scaling') {
    return [atom(name, 0, 'invFreq wlBounds>scaledFreq')];
  }
  if (unitRecipes[name]) return unitRecipes[name];
  if (!singlePorts[name]) throw Error('Missing Llama 3.1 atomic definition: ' + name);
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
