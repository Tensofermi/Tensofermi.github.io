// Atomic DAG builder for Kimi K3 — splits every operator group into 1-formula-per-card atomic steps.
const atom = (name, formula, ports, extra = {}) => ({ name, formula, ports, ...extra });

const singlePorts = {
  '编码输入序列': 'text>ids',
  '按行读取词嵌入': 'ids>Xemb',
  '展开 RGB 图像块': 'pixels>patch',
  '2×2 空间合并': 'Xvis>U',
  '视觉注意力 Softmax': 'S>softmax(S/8)',
  '替换媒体占位符': 'Xemb Y>Xemb',
  '拼接历史块与当前块': 'B P>Vblocks',
  '对每个块做 RMSNorm': 'Vblocks>Kblocks',
  '与可学习伪查询求点积': 'Kblocks>resScores',
  '沿块轴归一化权重': 'resScores>resAlpha',
  '加权聚合得到入口表示': 'resAlpha Vblocks>h',
  '归档当前块快照': 'B P>Bnext',
  '累加到当前块残差': 'P Y>Pnext',
  '沿序列做长度 4 因果卷积': 'Qo Ko Vo>convOut',
  '施加 SiLU 并拆出 96 头': 'convOut>qkvHeads',
  'Q 与 K 的 L2 归一化': 'qkvHeads>qkNorm',
  '通道级对数遗忘门 g': 'F>logDecay',
  '转为衰减因子与步长 β': 'logDecay B>alphaBeta',
  '按通道衰减旧状态': 'Sprev alpha>Sdec',
  '从衰减状态读出预测值': 'Sdec k>vhat',
  '计算值残差（Delta）': 'vhat v>deltaErr',
  '写入外积修正得新状态': 'Sdec deltaErr>Scur',
  '用查询读出本步输出': 'Scur q>kdaOut',
  '逐头 RMSNorm 并乘 Sigmoid 门': 'kdaOut G>Og',
  '拆出 96 头无位置查询': 'Qflat>Q',
  '拆分 KV 潜变量与共享尾键': 'Z>Ckv Kshared',
  '拼接 96 头键与值': 'Z Kshared>K V',
  '缩放与因果掩码': 'S>A',
  '沿历史位置做 Softmax': 'A>P',
  '乘输出 Sigmoid 门控': 'O G>Og',
  '门分支双曲正切与 Sigmoid': 'G>situGate',
  '内容分支有界压缩并相乘': 'U situGate>F',
  'Sigmoid 独立打分': 'Lroute>rawScore',
  '加分位数平衡偏置并选 Top-16': 'rawScore>chosen',
  '取原分数重归一化': 'rawScore chosen>weights',
  '按专家收集潜空间行': 'Xlat>Xe',
  '潜空间加权汇合': 'Ye>Ylat',
  '汇合路由与共享分支': 'Yrouted Yshared>Y',
  '逐元素 GELU': 'A>F',
  '取序列末位置': 'X>Xlast'
};

const unitRecipes = {
  '加 2D 位置并拆 QKV': [
    atom('沿通道拆分 Q、K、V', 0, 'QKV>visQ visK Vh'),
    atom('对视觉 Q、K 施加 2D RoPE', 1, 'visQ visK>Qh Khᵀ')
  ],
  '初始化块残差池': [
    atom('将初始嵌入写入历史块 0', 0, 'Xemb>B0'),
    atom('初始化当前块局部累积和', 1, 'Xemb>P0')
  ],
  '采样或贪心选下一 ID': [
    atom('温度为零：贪心取最大分数编号', 0, 'logits>greedyId'),
    atom('正温度：Softmax 概率采样', 1, 'logits>sampledId')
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
    const leftPort = left === 'concat(Oh)' ? 'Oh' : left;
    const reads = [leftPort, right].join(' ');
    return [atom(name, eq[0], reads + '>' + out, { product: s, equivalent: eq[1] })];
  }
  if (s.normSymbols) return normParts(s);
  if (name === '按行读取词嵌入') return [atom(name, 0, singlePorts[name], { equivalent: 1 })];
  if (name === '写入外积修正得新状态') return [atom(name, 0, singlePorts[name], { equivalent: 1, equivalenceLabel: '报告公式 (1) 展开', widget: 'kdaState' })];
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
