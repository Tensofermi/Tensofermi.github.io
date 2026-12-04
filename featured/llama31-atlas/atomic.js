// Atomic DAG builder for Llama 3.1-8B — 1 core formula per card with RMSNorm split & interactive widgets.
const atom = (name, formula, ports, extra = {}) => ({ name, formula, ports, ...extra });

const singlePorts = {
  'Tiktoken BPE 分词': 'text>ids',
  '词嵌入查表': 'ids>H0',
  'Llama 3.1 三段平滑频率缩放': 'invFreq>scaledFreq',
  '重排为 32 个 Q 头与 8 个 KV 头': 'Qflat Kflat Vflat>Q K V',
  '前后半维配对 rotate_half': 'Q K>Qrot Krot',
  'repeat_kv 映射 32:8 头组': 'Ktilde V>Krepᵀ Vrep',
  '按 √128 缩放并施加因果掩码': 'S>A',
  'FP32 因果 Softmax': 'A>P',
  '拼接 32 头输出': 'O>Ocat',
  '单路残差相加': 'H Y>Hnext',
  'SiLU 门控逐元素相乘': 'G U>F',
  '取序列末位置': 'X>Xlast'
};

const unitRecipes = {
  '基础逆频率与波长': [
    atom('计算基础逆频率 θ_i 与波长 λ_i', 0, 'theta>invFreq', { shape: '[64]' }),
    atom('计算高频与低频波长分界线', 1, 'origCtx>wlBounds', { shape: '标量阈值' })
  ],
  '生成全序列 cos / sin 相位表': [
    atom('计算位置相位并拼接 128 维', 0, 'scaledFreq>phi', { shape: '[B, S, 128]' }),
    atom('查表生成余弦 C_t 与正弦 R_t', 1, 'phi>cosSin', { shape: '2 × [B, S, 128]' })
  ],
  '采样或贪心选下一词元': [
    atom('温度为零：贪心取最大分数编号', 0, 'logits>greedyId'),
    atom('正温度：Softmax 概率采样', 1, 'logits>sampledId')
  ]
};

function rmsNormParts(s) {
  const [inp, out, width] = s.rmsSymbols;
  return [
    atom('FP32 求行通道平方均值 m_t', s.formulas[0], inp + '>ms', { shape: '[T, 1]' }),
    atom('加 ε = 10⁻⁵ 开平方得均方根 ν_t', s.formulas[1], 'ms>rmsDiv', { shape: '[T, 1]' }),
    atom('除以均方根、转回 BF16 并乘增益 γ（无偏置）', s.formulas[2], inp + ' rmsDiv>' + out, { shape: '[T, ' + width + ']' })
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
  if (name === '词嵌入查表') return [atom(name, 0, singlePorts[name], { equivalent: 1 })];
  if (name === '施加成对平面旋转位置编码（RoPE）') {
    return [atom(name, 0, 'Qrot Krot>Qtilde Ktilde', { equivalent: 1, equivalenceLabel: '单对旋转矩阵', widget: 'ropeDemo' })];
  }
  if (name === 'repeat_kv 映射 32:8 头组') {
    return [atom(name, 0, singlePorts[name], { widget: 'gqaDemo' })];
  }
  if (name === 'SiLU 门控逐元素相乘') {
    return [atom(name, 0, singlePorts[name], { widget: 'swigluDemo' })];
  }
  if (name === 'Llama 3.1 三段平滑频率缩放') {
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
