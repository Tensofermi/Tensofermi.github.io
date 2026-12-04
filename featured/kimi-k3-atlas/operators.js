// Kimi K3 operator graph definitions grounded in moonshotai/Kimi-K3 official source.
const mm = (name, a, m, k, b, n, out, note = '') => ({
  name, factors: [a, m, k, b, n, out], note
});
const section = (title, source, ops) => ({
  title, source, ops: ops.flat().flatMap(o => [o, ...(afterProduct[o.name] || [])])
});

const expertBody = (inSym, inDim, interDim) => [
  mm('gate 投影', inSym, 'N', inDim, 'W1', interDim, 'G', '为门控分支生成投影。'),
  mm('up 投影', inSym, 'N', inDim, 'W3', interDim, 'U', '为内容分支生成投影。'),
  op('SiTU-GLU 门控激活', '[N, ' + interDim + '] ⊙ [N, ' + interDim + '] → [N, ' + interDim + ']'),
  mm('down 投影', 'F', 'N', interDim, 'W2', inDim, inSym === 'Xe' ? 'Ye' : 'Y', '将激活特征映回当前分支宽度。')
];

const book = {
  ids: section('分词与整型 ID', 'modeling_kimi_linear.py#L1149', [
    op('编码输入序列', '文本 → int[B, S]', '词表大小 163,840，含多模态媒体占位符。')
  ]),
  lookup: section('词表查表', 'modeling_kimi_linear.py#L1096', [
    op('按行读取词嵌入', '[B, S] → [B, S, 7168]', '词嵌入表不与 LM Head 绑定，独立学习。')
  ]),
  vpatch: section('14×14 图像分块', 'modeling_kimi_k3.py#L286', [
    op('展开 RGB 图像块', '[P, 3, 14, 14] → [P, 588]'),
    mm('Patch 线性投影', 'patch', 'P', 588, 'Wpatch', 1024, 'Xvis', '无偏置投影至 MoonViT-V2 宽度 1,024。')
  ]),
  vit: section('MoonViT 块 × 27', 'modeling_kimi_k3.py#L461', [
    rms('视觉注意力前归一化', 'Xvis', 1024, 'P'),
    mm('融合 QKV 投影', 'Xvn', 'P', 1024, 'Wqkv', 4608, 'QKV', 'qkv_hidden_size = 1,536（12 头 × 128 维），故 Q/K/V 融合投影为 3 × 1,536 = 4,608。'),
    op('加 2D 位置并拆 QKV', '[P, 4608] → 3 × [P, 12, 128]'),
    mm('每头视觉打分', 'Qh', 'P', 128, 'Khᵀ', 'P', 'S', '12 个视觉头分别计算图像 patch 间全双向注意力分数。'),
    op('视觉注意力 Softmax', '[12, P, P] → [12, P, P]'),
    mm('每头读取视觉值', 'softmax(S/8)', 'P', 'P', 'Vh', 128, 'Oh'),
    mm('视觉多头输出投影', 'concat(Oh)', 'P', 1536, 'Wo', 1024, 'Y', '拼接 12 × 128 = 1,536 维并映回视觉主干宽度 1,024（随后接残差与 MLP2）。')
  ]),
  vmerge: section('PatchMergerMLPV2', 'modeling_kimi_k3.py#L783', [
    op('2×2 空间合并', '[H, W, 1024] → [P′, 4096]', '每 2×2 相邻 patch 拼成 4,096 维特征行。'),
    mm('视觉对齐第一层', 'U', 'P′', 4096, 'W1', 4096, 'A'),
    mm('视觉对齐第二层', 'F', 'P′', 4096, 'W2', 7168, 'Y', '对齐至语言主干隐藏宽度 7,168 并做后置 RMSNorm。')
  ]),
  merge: section('写入多模态槽位', 'modeling_kimi_k3.py#L1140', [
    op('替换媒体占位符', '[P′, 7168] → [B, S, 7168]')
  ]),
  resInit: section('Block AttnRes 初始化', 'modeling_kimi_linear.py#L1185', [
    op('初始化块残差池', 'B^(0): [T, 1, 7168], P^(0): [T, 7168]', '初始嵌入作为首个历史块锚点写入 B，随后每 12 层归档一次。')
  ]),

  // AttnRes
  attnres: section('Block AttnRes 深度聚合', 'modeling_kimi_linear.py#L1075', [
    op('拼接历史块与当前块', '[T, M, 7168] + [T, 7168] → [T, M+1, 7168]'),
    op('归一化各块并打分', '[T, M+1, 7168] → [T, M+1]'),
    op('深度 Softmax 加权读出', '[T, M+1] × [T, M+1, 7168] → [T, 7168]'),
    rms('子层前置 RMSNorm', 'h', 7168)
  ]),
  resArchive: section('12 层边界归档', 'modeling_kimi_linear.py#L995', [
    op('归档当前块快照', 'B: [T, M, 7168] → [T, M+1, 7168]', '仅在 L00 / 12 / 24 / 36 / 48 / 60 / 72 / 84 触发：将当前块归档并重置局部和。')
  ]),
  resUpdate: section('块内残差累加', 'modeling_kimi_linear.py#L1023', [
    op('累加到当前块残差', '[T, 7168] + [T, 7168] → [T, 7168]', '子层输出直接加到当前块的局部前缀和 P_t 上。')
  ]),

  // KDA
  kdaQkv: section('KDA 投影与短卷积', 'modeling_kimi_linear.py#L580', [
    mm('线性投影 Q', 'X', 'T', 7168, 'Wq', 12288, 'Qo'),
    mm('线性投影 K', 'X', 'T', 7168, 'Wk', 12288, 'Ko'),
    mm('线性投影 V', 'X', 'T', 7168, 'Wv', 12288, 'Vo'),
    op('因果短卷积与 SiLU', '[T, 12288] → [T, 96, 128]'),
    op('Q 与 K 的 L2 归一化', '[T, 96, 128] → [T, 96, 128]', 'L2 归一化约束特征值谱半径，确保 Delta 递推数值稳定。')
  ]),
  kdaGate: section('通道遗忘门与步长', 'modeling_kimi_linear.py#L601', [
    mm('遗忘门低秩降维', 'X', 'T', 7168, 'Wfa', 128, 'Fsub'),
    mm('遗忘门展开到全通道', 'Fsub', 'T', 128, 'Wfb', 12288, 'F'),
    mm('头级步长投影 β', 'X', 'T', 7168, 'Wb', 96, 'B', '每个注意力头独立预测写入步长 logit。'),
    op('通道遗忘门与更新步长', 'α:[T, 96, 128], β:[T, 96]')
  ]),
  kdaRec: section('Delta Rule 状态递推', 'modeling_kimi_linear.py#L610', [
    op('Delta Rule 状态递推', 'S_t: 恒定 [96, 128, 128] / 层', '预填充使用并行分块 chunk_kda，解码使用 O(1) fused_recurrent_kda。')
  ]),
  kdaOut: section('KDA 门控输出投影', 'modeling_kimi_linear.py#L651', [
    mm('全秩输出门控投影', 'X', 'T', 7168, 'Wg', 12288, 'G'),
    op('门控归一化输出', '[T, 96, 128] → [T, 12288]'),
    mm('回投隐藏宽度', 'Og', 'T', 12288, 'Wo', 7168, 'Y')
  ]),

  // Gated NoPE MLA
  mlaQ: section('MLA 低秩查询 Q', 'modeling_kimi_linear.py#L418', [
    mm('低秩查询压缩', 'X', 'T', 7168, 'Wqa', 1536, 'R'),
    rms('查询潜变量归一化', 'R', 1536),
    mm('展开 96 头查询', 'Qlow', 'T', 1536, 'Wqb', 18432, 'Qflat', '96 头 × (128 + 64) = 18,432。'),
    op('拆出 96 头无位置查询', '[T, 18432] → [T, 96, 192]')
  ]),
  mlaKv: section('MLA 低秩压缩 KV', 'modeling_kimi_linear.py#L426', [
    mm('压缩 KV 与共享尾键', 'X', 'T', 7168, 'Wkva', 576, 'Z', '512 维 KV 潜变量 + 64 维共享尾键，单层仅需缓存 576 维/token。'),
    op('拆分 KV 潜变量与共享尾键', '[T, 576] → [T, 512] + [T, 64]'),
    rms('KV 潜变量归一化', 'Ckv', 512),
    mm('展开 96 头键与值', 'Ckv', 'T', 512, 'Wkvb', 24576, 'Z', '96 头 × (128 键 + 128 值) = 24,576。'),
    op('拼接 96 头键与值', 'K:[T, 96, 192], V:[T, 96, 128]')
  ]),
  mlaAttn: section('NoPE 全局因果注意力', 'modeling_kimi_linear.py#L454', [
    mm('每头查询与键打分', 'Q', 'T', 192, 'Kᵀ', 'T', 'S', '每头独立计算，NoPE 无旋转位置编码。'),
    op('因果缩放 Softmax', '[96, T, T] → [96, T, T]'),
    mm('按权重读取 Value', 'P', 'T', 'T', 'V', 128, 'O')
  ]),
  mlaOut: section('MLA 门控输出投影', 'modeling_kimi_linear.py#L470', [
    mm('输出门控投影', 'X', 'T', 7168, 'Wg', 12288, 'G'),
    op('乘输出 Sigmoid 门控', '[T, 12288] ⊙ [T, 12288] → [T, 12288]'),
    mm('MLA 输出回投', 'Og', 'T', 12288, 'Wo', 7168, 'Y')
  ]),

  // Dense MLP (L00)
  denseMlp: section('L00 稠密 SiTU-GLU MLP', 'modeling_kimi_linear.py#L273', [
    ...expertBody('X', 7168, 33792)
  ]),

  // Stable LatentMoE (L01-L92)
  moeRoute: section('896 专家 Sigmoid 路由器', 'modeling_kimi_linear.py#L703', [
    mm('路由线性打分', 'X', 'T', 7168, 'Wrouter', 896, 'Lroute', 'FP32 精确打分，每列对应 1 个专家。'),
    op('Sigmoid 打分与偏置选址', '[T, 896] → Top-16 索引与归一化权重')
  ]),
  moeDown: section('潜空间降维投影', 'modeling_kimi_linear.py#L822', [
    mm('隐藏维降至潜空间', 'X', 'T', 7168, 'WdownL', 3584, 'Xlat', '宽度减半（7168 → 3584），大幅压缩 896 专家通信与参数开销。')
  ]),
  moeExperts: section('16 个入选潜空间专家', 'modeling_kimi_linear.py#L841', [
    op('按专家收集潜空间行', '[T, 3584] → 各专家 [N, 3584]'),
    ...expertBody('Xe', 3584, 3072),
    op('潜空间加权汇合', '16 路专家输出按权重相加 → [T, 3584]')
  ]),
  moeUp: section('潜空间归一化与升维', 'modeling_kimi_linear.py#L830', [
    rms('潜空间汇合后 RMSNorm', 'Ylat', 3584),
    mm('升维回隐藏宽度', 'YlatN', 'T', 3584, 'WupL', 7168, 'Yrouted')
  ]),
  moeShared: section('2 个共享专家', 'modeling_kimi_linear.py#L798', [
    ...expertBody('X', 7168, 6144)
  ]),
  moeJoin: section('汇合路由与共享分支', 'modeling_kimi_linear.py#L837', [
    op('汇合路由与共享分支', '[T, 7168] + [T, 7168] → [T, 7168]')
  ]),

  // Output Head
  outRead: section('最终深度聚合与读出', 'modeling_kimi_linear.py#L1226', [
    op('拼接历史块与当前块', '[T, 9, 7168]'),
    op('归一化各块并打分', '[T, 9, 7168] → [T, 9]'),
    op('深度 Softmax 加权读出', '[T, 9] × [T, 9, 7168] → [T, 7168]'),
    rms('最终 RMSNorm', 'h', 7168),
    op('取序列末位置', '[B, S, 7168] → [B, 7168]')
  ]),
  logits: section('词表投影', 'modeling_kimi_linear.py#L1275', [
    mm('投影到 163,840 词表', 'Xlast', 'B', 7168, 'Wlmᵀ', 163840, 'logits', '独立非绑定 lm_head 权重矩阵。')
  ]),
  sample: section('选择下一词元', 'modeling_kimi_linear.py#L1280', [
    op('采样或贪心选下一 ID', '[B, 163840] → int[B]')
  ])
};

const sourceRoot = 'https://huggingface.co/moonshotai/Kimi-K3/blob/main/';
const examples = new Map();
function sourceHref(ref) {
  return sourceRoot + ref;
}
const shape = (m, n) => String(m) + ' × ' + String(n);

function matrixExample(id, f) {
  const [, m, k, , n] = f;
  const ar = m === 1 ? 1 : 2, ak = k === 1 ? 1 : 3, bc = n === 1 ? 1 : 2;
  const left = [[1, 2, -1], [2, 0, 3]].slice(0, ar).map(r => r.slice(0, ak));
  const right = [[2, -1], [1, 3], [-2, 2]].slice(0, ak).map(r => r.slice(0, bc));
  const value = examples.get(id) || { row: 0, col: 0, open: false };
  const terms = (i, j) => left[i].map((x, t) => x * right[t][j]);
  const product = left.map((_, i) => right[0].map((_, j) => terms(i, j).reduce((a, b) => a + b, 0)));
  const matrix = (name, data, tone, mark, clickable) =>
    '<div class="samplematrix"><small>' + name + '</small><div class="samplegrid ' + tone + '" style="--cols:' + data[0].length + '">' +
    data.map((r, i) => r.map((x, j) => {
      const cls = mark(i, j) ? ' class="hit"' : '';
      return clickable
        ? '<button type="button" data-cell="' + id + '" data-r="' + i + '" data-c="' + j + '" aria-label="输出第 ' + (i + 1) + ' 行第 ' + (j + 1) + ' 列" aria-pressed="' + mark(i, j) + '"' + cls + '>' + x + '</button>'
        : '<span' + cls + '>' + x + '</span>';
    }).join('')).join('') + '</div></div>';
  const selected = left[value.row].map((x, i) => [x, right[i][value.col]]);
  return '<details class="demo" data-demo="' + id + '"' + (value.open ? ' open' : '') + '><summary>手算一个输出元素</summary><div class="example"><p>缩维示例 · 点选输出元素，查看对应行和列内积。</p><div class="sampleflow">' +
    matrix('左矩阵', left, 'lhs', i => i === value.row, false) + '<span>×</span>' +
    matrix('右矩阵', right, 'rhs', (_, j) => j === value.col, false) + '<span>=</span>' +
    matrix('输出', product, 'res', (i, j) => i === value.row && j === value.col, true) +
    '</div><output>' + typeset(toyTex(value.row, value.col, selected)) + '</output></div></details>';
}

function opNode(id, key, theme, title, sub = '') {
  const count = graphFor(key).nodes.length;
  const hint = sub ? sub + ' · ' + count + ' 步' : book[key].title + ' · ' + count + ' 步原子运算';
  return node(id, theme, () => renderFlow(id + '-dag', key, theme, title, { hideTitle: true }), hint, title);
}

function opChain(id, items, theme) {
  const childIds = items.map((_, i) => id + '-op' + i);
  const allOpen = childIds.length > 1 && childIds.every(cid => state.open.has(cid));
  const bar = childIds.length > 1
    ? '<div class="group-toggle-bar"><button type="button" class="mini-expand" data-expand-group="' + childIds.join(',') + '" data-expand-state="' + (allOpen ? 'open' : 'closed') + '">' + (allOpen ? '收起本组公式' : '展开本组全部 ' + childIds.length + ' 步公式') + '</button></div>'
    : '';
  return bar + seq(...items.map(([key, title, sub], i) => {
    const pos = childIds[i];
    if (i) line(childIds[i - 1], pos);
    return row(opNode(pos, key, theme, title, sub));
  }));
}

document.addEventListener('toggle', e => {
  const el = e.target;
  if (!el.matches?.('details[data-demo]') || !el.isConnected) return;
  const saved = examples.get(el.dataset.demo) || { row: 0, col: 0 };
  saved.open = el.open;
  examples.set(el.dataset.demo, saved);
}, true);

document.addEventListener('click', e => {
  const b = e.target.closest('button[data-cell]');
  if (!b) return;
  const id = b.dataset.cell, root = b.closest('.demo'), r = Number(b.dataset.r), c = Number(b.dataset.c);
  const matrices = root.querySelectorAll('.samplegrid');
  const gridValues = el => Array.from(el.children, x => Number(x.textContent));
  const left = gridValues(matrices[0]), right = gridValues(matrices[1]);
  const k = Number(matrices[0].style.getPropertyValue('--cols')), n = Number(matrices[1].style.getPropertyValue('--cols'));
  const terms = Array.from({ length: k }, (_, i) => [left[r * k + i], right[i * n + c]]);
  [...matrices[0].children].forEach((el, i) => el.classList.toggle('hit', Math.floor(i / k) === r));
  [...matrices[1].children].forEach((el, i) => el.classList.toggle('hit', i % n === c));
  [...matrices[2].children].forEach(el => { el.classList.toggle('hit', el === b); el.setAttribute('aria-pressed', el === b); });
  root.querySelector('output').innerHTML = typeset(toyTex(r, c, terms));
  examples.set(id, { row: r, col: c, open: true });
});
