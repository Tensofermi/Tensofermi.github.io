// Atomic DAG builder for Qwen4-35B-A3B — splits every operator group into 1-formula-per-card atomic steps.
const atom = (name, formula, ports, extra = {}) => ({ name, formula, ports, ...extra });

const singlePorts = {
  '编码输入序列': 'text>ids',
  '按行读取词嵌入': 'ids>Xemb',
  '展开 2×16×16 时空块': 'pixels>patch',
  '双线性插值 2D 位置嵌入': 'Xvis>XvisPos',
  '求均值与方差': 'Xvis>lnStat',
  '标准化并施加仿射缩放': 'Xvis lnStat>Xvn',
  '视觉注意力 Softmax': 'S>softmax(S/√72)',
  '2×2 空间合并': 'Xvis>U',
  '逐元素 GELU': 'A>F',
  '替换图像与视频占位符': 'Xemb Y>Xemb',
  '计算 32 组逆频率与 T/H/W 相位': 'pos3d>freqs',
  '按 [11, 11, 10] 交错重组频谱': 'freqs>ropeCosSin',
  '复制为 4 路并行残差流': 'Xemb>H',
  '低秩 SiLU 缩放降维': 'Hnorm>Zhc',
  'Sigmoid 激活为 4 路逐通道门': 'Zhc>Mhc',
  '按 4 路加权均值读出子层输入': 'Mhc Hnorm>X',
  '生成 4 路标量写回门': 'Jhc>gInj',
  '按标量门注回 4 路残差流': 'H gInj Y>Hnext',
  '段内提取 2-gram 与 3-gram 窗口': 'ids>winIds',
  '16 头 SplitMix64 素数哈希': 'winIds>ngramIdx',
  '查 20.48B 哈希词表并拼接 16 头': 'ngramIdx>Eple',
  '计算各路缩放点积': 'Kple Qple>uPle',
  '有符号开方压缩与 Sigmoid 门控': 'uPle Vple>Gple',
  '长度 4 膨胀因果卷积 (d=3) 与 SiLU': 'Gple>Cple',
  '残差叠加并写入 4 路总线': 'Gple Cple>Hple',
  '沿序列做长度 4 因果卷积并加 SiLU': 'QKVgdn>convOut',
  '拆分为 16 QK 头与 32 V 头': 'convOut>qkvHeads',
  'Q/K 分组复用、L2 归一化与缩放': 'qkvHeads>qkNorm',
  '计算头级对数衰减量 g': 'Agate>logDecay',
  '转为标量衰减因子 α 与步长 β': 'logDecay B>alphaBeta',
  '按头级标量衰减旧状态': 'Sprev alpha>Sdec',
  '从衰减状态读出预测值': 'Sdec k>vhat',
  '计算步长缩放值残差': 'vhat v beta>delta',
  '外积修正得新 FP32 状态': 'Sdec delta>Scur',
  '用缩放查询读出本步输出': 'Scur q>gdnOut',
  '逐头 RMSNorm 与 Sigmoid 门控': 'gdnOut Zgate>Og',
  '拆分查询 Q 与输出门 G': 'QG>qRaw G',
  '对 16 个 Q 头与 2 个 K 头做 RMSNorm': 'qRaw K0>qkNormed',
  '仅旋转前 64 维（后 192 维保持 NoPE）': 'qkNormed>Qrot Krot',
  '拆分 4 Q 头与 1 共享 K 头': 'QKidx>idxQ idxKraw',
  '每 4 token 均值池化并加块首 M-RoPE': 'idxKraw>idxKblk',
  '4 头 ReLU 点积求和得块相关度': 'idxQ idxKblk>blkScore',
  '因果精选 Top-512 块并拼当前尾块': 'blkScore>topkIdx',
  '缩放并屏蔽非 Top-K 位置': 'S>A',
  '在稀疏集合上做 FP32 Softmax': 'A>P',
  '乘 Sigmoid 输出门控': 'O G>Og',
  'FP32 Softmax 概率分布': 'Lroute>probs',
  '选 Top-8 并重归一化权重': 'probs>topWeights',
  '按专家收集 token 行': 'X>Xe',
  'SwiGLU 门控激活': 'G U>F',
  '加权汇总 8 个专家输出': 'Ye>Yrouted',
  '施加共享专家 Sigmoid 标量门': 'Y Lsh>Yshared',
  '汇合路由与共享分支': 'Yrouted Yshared>Y',
  '取序列末位置': 'X>Xlast',
  '拼接主干表示与偏移词嵌入': 'Hmain>Hmtp',
  '共享 LM Head 输出多步草稿分布': 'Hmtp>mtpLogits'
};

const unitRecipes = {
  '拆分 QKV 并施加轴向 2D RoPE': [
    atom('沿通道拆分视觉 Q、K、V', 0, 'QKV>visQ visK Vh'),
    atom('对视觉 Q、K 施加轴向 2D RoPE', 1, 'visQ visK>Qh Khᵀ')
  ],
  '采样或贪心选下一 ID': [
    atom('温度为零：贪心取最大分数编号', 0, 'logits>greedyId'),
    atom('正温度：Softmax 概率采样', 1, 'logits>sampledId')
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
      grouped ? '按路求 2,048 通道均方' : '按行求通道均方',
      mean + tex`=\frac{1}{` + width + tex`}\sum_{k=1}^{` + width + '}' + entry(x, row + 'k') + '^2',
      input + '>' + output + 'Mean',
      { shape: singleRow, terms: [[mean, grouped ? '该残差流 2,048 个通道平方的均值' : '该行所有通道平方的均值']] }
    ),
    atom(
      '加 ε 后开平方得均方根',
      divisor + tex`=\sqrt{` + mean + tex`+\varepsilon}`,
      output + 'Mean>' + output + 'Div',
      { shape: singleRow, terms: [[mean, '上一步逐路/逐行均方']] }
    ),
    atom(
      '除以均方根并乘零中心增益 (1+w)',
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
  if (name === '按行读取词嵌入') return [atom(name, 0, singlePorts[name], { equivalent: 1 })];
  if (name === '外积修正得新 FP32 状态') return [atom(name, 0, singlePorts[name], { equivalent: 1, equivalenceLabel: 'Gated Delta Rule 闭式', widget: 'kdaState' })];
  if (name === '因果精选 Top-512 块并拼当前尾块') return [atom(name, 0, singlePorts[name], { widget: 'resampleDemo' })];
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
