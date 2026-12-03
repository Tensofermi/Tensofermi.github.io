// Linked 10-step Token Walkthrough ("跟着一个 token 读图")
const tokenPath = [
  {
    label: '词表编号', key: 'ids', stepName: '编码输入序列', node: 'text',
    text: '在示意序列「猫｜看｜猫」中，跟踪末位的“猫”（t = 2）。两个“猫”若切分为同一词元，便拥有相同的整数编号。预填充一次处理整段位置，这里仅跟踪末位一行。'
  },
  {
    label: '查表成向量', key: 'lookup', stepName: '按行读取权重', node: 'text',
    text: '用“猫”的编号读取词嵌入表中的一整行，得到 5,120 维向量。此时首尾两个“猫”的词嵌入完全相同，尚未融合位置与上下文信息。'
  },
  {
    label: '四路状态', key: 'streams', stepName: '增加流轴并复制', node: 'embed',
    text: '将末位“猫”的向量复制为 4 条残差流（Single-Pass mHC）。进入 L00 时四路相同，此后每一层的注意力与专家子块都会动态读写并分化这四路状态。'
  },
  {
    label: '读出子层输入', key: 'subnorm', stepName: '沿 4 路残差求和', node: 'backbone', sub: 'att', op: 'subnorm',
    text: '固定当前位置，先用上一子块预测的读取系数将四路 H 加权求和为单路 h，再做 RMSNorm 得到 5,120 维输入 X，送入注意力投影。'
  },
  {
    label: '读上下文', key: 'weight', stepName: '按权重汇合', node: 'backbone', sub: 'att', op: 'weight',
    text: '末位“猫”读取局部滑窗与全局稀疏挑出的可见位置（包括前面的“猫”和“看”）。经带 sink 的加权求和后，首尾两个“猫”正式获得不同的上下文表示。'
  },
  {
    label: '专家汇合', key: 'scatter', stepName: 'Scatter-add', node: 'backbone', sub: 'moe', op: 'scatter',
    text: '注意力增量写回四路残差后，MoE 重新读出自己的 X。1 个共享专家与 6 个入选路由专家并行计算，贡献相加后再交回写回阶段。'
  },
  {
    label: '写回四路', key: 'post', stepName: '逐元素相加', node: 'backbone', sub: 'mhc', op: 'post',
    text: '用 20 轮 Sinkhorn 得到的 4×4 双随机矩阵混合旧四路残差，再把本次子层输出按 4 个写入门控叠加回去，成为下一子层入口的 H。'
  },
  {
    label: '末位置读出', key: 'readout', stepName: '选择末位置', node: 'output', sub: 'main', op: 'readout',
    text: '经过 40 层主干后，对末位“猫”的四路残差做最终加权读出与 RMSNorm，提取用于预测下一词元的 5,120 维向量。'
  },
  {
    label: '词表打分', key: 'logits', stepName: '投影到词表', node: 'output', sub: 'main', op: 'logits',
    text: '将 5,120 维末位置向量右乘转置词表矩阵，投影成 129,280 个候选词元的 logit 分数。'
  },
  {
    label: '选下一 ID', key: 'sample', stepName: '采样或贪心', node: 'output', sub: 'main', op: 'sample',
    text: '在词表分数上取最大值（τ=0）或按温度采样，生成新的整数词表编号；下一轮 Decode 将以此编号重新查表并走完 40 层。'
  }
];

const traceDrawer = $('#trace-drawer');
const traceStages = $('#trace-stages');
const traceStageBar = $('#trace-stage-bar');
const traceConventions = $('#trace-conventions');

function resolveTraceSide() {
  return state.mode === 'decode' ? 'decoder' : 'encoder';
}

function activeTraceNode() {
  const item = tokenPath[state.traceIndex];
  if (!item) return null;
  return item.node === 'backbone' ? resolveTraceSide() : item.node;
}
window.activeTraceNode = activeTraceNode;

function locateTraceStep(index) {
  const item = tokenPath[index];
  if (!item) return;
  const side = item.node === 'backbone' ? resolveTraceSide() : item.node;
  state.selected = side;
  state.showAllOps = false;

  let portPrefix;
  if (item.node === 'backbone') {
    const layerIdx = state[side];
    state.sub = item.sub;
    state.op = item.op;
    state.globalOp = null;
    portPrefix = side + '-' + layerIdx + '-' + item.sub + '-' + item.op;
  } else if (item.node === 'output') {
    state.sub = 'main';
    state.op = item.op;
    state.globalOp = null;
    portPrefix = 'output-' + item.op;
  } else {
    state.sub = null;
    state.op = item.key;
    state.globalOp = null;
    portPrefix = item.node + '-' + item.key;
  }

  const graph = graphFor(item.key);
  const target = graph.nodes.find(n => n.step.name === item.stepName) || graph.nodes[0];
  const atomId = target ? portPrefix + '-a' + target.id : null;
  state.highlightAtom = atomId;
  render({ scrollToAtom: atomId });
}

function renderTraceUI() {
  traceDrawer.hidden = !state.traceOpen;
  if (!state.traceOpen) return;

  const idx = state.traceIndex;
  const item = tokenPath[idx];
  const sideName = item.node === 'backbone' ? (resolveTraceSide() === 'decoder' ? '因果解码器 ' + layerLabel(state.decoder) : '因果编码器 ' + layerLabel(state.encoder)) : titles[item.node];

  $('#trace-counter').textContent = (idx + 1) + ' / ' + tokenPath.length;
  $('#trace-prev').disabled = idx === 0;
  $('#trace-next').disabled = idx === tokenPath.length - 1;

  traceStages.querySelectorAll('button[data-trace]').forEach((b, i) => {
    const active = i === idx;
    b.setAttribute('aria-selected', String(active));
    b.classList.toggle('is-active', active);
  });

  traceStageBar.innerHTML =
    '<div class="trace-copy">' +
      '<div class="trace-copy-head"><h3>' + (idx + 1) + '. ' + htmlEscape(item.label) + '</h3><span class="trace-where">当前所在：' + htmlEscape(sideName) + '</span></div>' +
      '<p>' + htmlEscape(item.text) + '</p>' +
    '</div>' +
    '<button type="button" class="mini-btn accent" data-relocate="' + idx + '">聚焦该步公式 ↓</button>';
}
window.renderTraceUI = renderTraceUI;

function openTokenTrace(index = 0) {
  state.traceOpen = true;
  state.traceIndex = Math.max(0, Math.min(tokenPath.length - 1, index));
  locateTraceStep(state.traceIndex);
}
window.openTokenTrace = openTokenTrace;

function stepTokenTrace(delta) {
  const next = state.traceIndex + delta;
  if (next < 0 || next >= tokenPath.length) return;
  state.traceIndex = next;
  locateTraceStep(next);
}
window.stepTokenTrace = stepTokenTrace;

// Static one-time init for conventions and stage pills
traceConventions.innerHTML = [
  [tex`\mathrm{id}`, '整数词表编号'],
  [tex`X_{\mathrm{emb}}`, '查表向量'],
  ['H', '4 路残差状态'],
  ['h', '加权读出单路'],
  ['X', '归一化子层输入']
].map(([symbol, meaning]) =>
  '<span class="conv-item">' + typeset(symbol) + '<span>' + meaning + '</span></span>'
).join('');

traceStages.innerHTML = tokenPath.map((item, i) =>
  '<button type="button" role="tab" data-trace="' + i + '" aria-selected="false"><em>' + (i + 1) + '</em>' + htmlEscape(item.label) + '</button>'
).join('');

$('#toggle-trace').addEventListener('click', () => {
  if (state.traceOpen) {
    state.traceOpen = false;
    render();
  } else {
    openTokenTrace(state.traceIndex);
  }
});

$('#trace-close').addEventListener('click', () => {
  state.traceOpen = false;
  render();
});

$('#trace-prev').addEventListener('click', () => stepTokenTrace(-1));
$('#trace-next').addEventListener('click', () => stepTokenTrace(1));

traceDrawer.addEventListener('click', e => {
  const tab = e.target.closest('button[data-trace]');
  if (tab) {
    state.traceIndex = Number(tab.dataset.trace);
    locateTraceStep(state.traceIndex);
    return;
  }
  const reloc = e.target.closest('button[data-relocate]');
  if (reloc) {
    locateTraceStep(Number(reloc.dataset.relocate));
  }
});

// Sync initial trace drawer if opened via URL hash
if (state.traceOpen) {
  renderTraceUI();
}
