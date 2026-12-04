// Atomic DAG builder for NVIDIA Nemotron 3 Super 120B-A12B.
// Splits every operator group into 1-formula-per-card atomic steps with explicit port dependencies.
const atom = (name, formula, ports, extra = {}) => ({ name, formula, ports, ...extra });

const singlePorts = {
  '编码输入序列': 'text>ids',
  '按行读取词嵌入': 'ids>Xemb',
  '单路残差相加': 'H Y>Hnext',

  // Mamba-2
  '拆分 z、xBC 与步长 dt': 'Zin>gate xbc dtRaw',
  '沿序列做长度 4 因果卷积': 'xbc>convOut',
  '施加 SiLU 并拆出 x、B、C': 'convOut>xHeads Bgrp Cgrp',
  'Softplus 时间步与截断': 'dtRaw>dt',
  '头级负衰减率与离散因子': 'dt>dA',
  '按 8 组广播并离散化 B': 'dt Bgrp>dB',
  '递推更新恒定 FP32 状态': 'dA dB xHeads>Scur',
  '状态读出与 D 跳跃连接': 'Scur Cgrp xHeads>ySsm',
  '先乘 SiLU 门控分支 z': 'ySsm gate>yGated',
  '按 8 组独立做 RMSNorm': 'yGated>Ygn',

  // Attention (NoPE 16:1 GQA)
  '拆出 32 Q 头与 2 KV 头（NoPE）': 'Q K V>qkvHeads',
  '16:1 KV 组广播': 'qkvHeads>Krepᵀ Vrep',
  '缩放与下三角因果掩码': 'S>A',
  'FP32 因果 Softmax': 'A>P',

  // LatentMoE
  'Sigmoid 独立打分': 'Lroute>rawScore',
  '加平衡偏置选 Top-22': 'rawScore>chosen',
  '原分归一化并乘缩放 5.0': 'rawScore chosen>weights',
  '按专家收集潜空间行': 'Xlat>Xe',
  '潜空间 ReLU² 激活': 'Ue>Ae',
  '共享专家 ReLU² 激活': 'Us>As',
  '潜空间加权汇合': 'Ye>Ylat',
  '汇合路由与共享分支': 'Yrouted Yshared>Y',

  // Output & MTP
  '取序列末位置': 'X>Xlast',
  '融合末层隐藏与候选词嵌入': 'H>hMtp',
  '经过 *E 块并复用 LM Head': 'hMtp>mtpLogits'
};

const unitRecipes = {
  '采样或贪心选下一 ID': [
    atom('温度为零：贪心取最大分数编号', 0, 'logits>greedyId'),
    atom('正温度：Softmax 概率采样', 1, 'logits>sampledId')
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
    atom('按行求通道均方', mean + tex`=\frac{1}{` + width + tex`}\sum_{k=1}^{` + width + '}' + entry(x, row + 'k') + '^2', input + '>normMean', { shape: singleRow, terms: [['m', '该行所有通道平方的均值']] }),
    atom('加 ε 后开平方得均方根', divisor + tex`=\sqrt{` + mean + tex`+\varepsilon}`, 'normMean>normDiv', { shape: singleRow, terms: [['m', '上一步逐行均方']] }),
    atom('逐通道除以均方根并乘增益 γ', entry(y, row + col) + tex`=\gamma_{` + col + tex`}\,\frac{` + entry(x, row + col) + '}{' + divisor + '}', input + ' normDiv>' + output, { shape: s.shape })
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
  if (name === '按行读取词嵌入') return [atom(name, 0, singlePorts[name], { equivalent: 1 })];
  if (name === '递推更新恒定 FP32 状态') {
    return [atom(name, 0, singlePorts[name], { equivalent: 1, equivalenceLabel: '外积形式', widget: 'kdaState' })];
  }
  if (name === '潜空间加权汇合') {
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
