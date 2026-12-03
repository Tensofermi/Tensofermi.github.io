// 10-step token walkthrough — collapsed by default so the full macro graph fits above the fold,
// with prev/next stepping, live macro-node highlight, and mode-aware in-place locate.
const tokenPath = [
  ['词表编号', 'ids', '编码输入序列', 'text', '在示意序列「猫｜看｜猫」中，跟踪末位的“猫”（t = 2）。两个“猫”若是同一词元，就有相同的整数编号。预填充（Prefill）一次处理多个位置，这里只跟踪其中一行。'],
  ['查表成向量', 'lookup', '按行读取权重', 'text', '用“猫”的编号取词嵌入表中的一整行，得到 5120 个数。此时首尾两个“猫”的词嵌入相同，所处的位置不同。'],
  ['四路状态', 'streams', '增加流轴并复制', 'embed', '把末位“猫”的向量复制四份。进入第一层时四份相同，此后每一层的注意力和专家子层都会读出并更新这四路。'],
  ['读出子层输入', 'subnorm', '沿 4 路残差求和', 'backbone', '只看当前位置，先把四路 H 按各自的权重加起来，得到单路 h。再做 RMSNorm 得到 X，后面的注意力投影拿到的就是这行输入。'],
  ['读上下文', 'weight', '按权重汇合', 'backbone', '末位“猫”可以读取前面的“猫”和“看”。当前查询对可见位置加权，得到上下文相关的结果。首尾的“猫”从同一词嵌入出发，现在可以有不同的表示。'],
  ['专家汇合', 'scatter', 'Scatter-add', 'backbone', '注意力结果先写回四路残差；MoE 再读出自己的 X。共享专家与入选专家对同一位置分别计算，贡献相加后再写回。这个位置的 token ID 始终相同。'],
  ['写回四路', 'post', '逐元素相加', 'backbone', '在同一位置，把混合过的旧四路状态与这次子层产生的四路增量逐元素相加。结果成为下一子层入口的 H，随后再读出、计算、写回。'],
  ['末位置读出', 'readout', '选择末位置', 'output', '经过主干各层后，取末位置“猫”的四路状态，再加权读出并归一化，得到用于预测的 5120 维向量。'],
  ['词表打分', 'logits', '投影到词表', 'output', '把末位置的向量投影成 129280 个分数。每个分数对应一个候选词元，表示模型对下一位置的预测。'],
  ['选下一 ID', 'sample', '采样或贪心', 'output', '在词表分数上取最大值或采样，得到新位置的词表编号。下一轮对这个新编号查表，继续更新序列。']
];

const guideBox = document.querySelector('#token-guide');
const guideTabs = document.querySelector('#token-stages');
const guideBody = document.querySelector('#token-stage');
let currentTrace = 0;

function traceSide() {
  return state.mode === 'decode' ? 'decoder' : 'encoder';
}

window.activeTraceTarget = function () {
  if (!guideBox.open) return null;
  const target = tokenPath[currentTrace][3];
  return target === 'backbone' ? traceSide() : target;
};

function showTokenStage(index) {
  currentTrace = Math.max(0, Math.min(tokenPath.length - 1, index));
  const [label, key, , , text] = tokenPath[currentTrace];
  guideTabs.querySelectorAll('button').forEach((b, i) => b.setAttribute('aria-pressed', String(i === currentTrace)));
  $('#trace-count').textContent = (currentTrace + 1) + ' / ' + tokenPath.length;
  $('#trace-prev').disabled = currentTrace === 0;
  $('#trace-next').disabled = currentTrace === tokenPath.length - 1;

  guideBody.innerHTML =
    '<div class="trace-copy"><h3>' + htmlEscape(label) + '</h3><p>' + htmlEscape(text) + '</p></div>' +
    '<button type="button" class="trace-open" data-locate="' + currentTrace + '">在架构总图中定位</button>' +
    '<div class="trace-flow">' + renderFlow('trace-' + key, key, 'text', book[key].title) + '</div>';

  // Sync subtle trace highlight ring on the macro graph below without scrolling.
  document.querySelectorAll('#diagram .box.traced').forEach(el => el.classList.remove('traced'));
  const targetId = window.activeTraceTarget();
  if (targetId) {
    const macroEl = document.querySelector('#diagram [data-port="' + targetId + '"]');
    if (macroEl) macroEl.classList.add('traced');
  }

  requestAnimationFrame(drawUnitWires);
}

guideTabs.innerHTML = tokenPath.map(([name], i) =>
  '<button type="button" data-trace="' + i + '" aria-controls="token-stage">' + (i + 1) + '. ' + name + '</button>'
).join('');

const conventions = [
  [tex`\mathrm{id}`, '整数词表编号'],
  [tex`X_{\mathrm{emb}}`, '查表所得向量'],
  ['H', '四路残差状态'],
  ['h', '加权读出的一路'],
  ['X', '归一化后送入子层']
];

guideBox.querySelector('.trace-conventions').innerHTML = conventions
  .map(([symbol, meaning]) => '<span>' + typeset(symbol) + '<span>' + meaning + '</span></span>')
  .join('');

// Compact symbol chips shown on the collapsed summary bar
$('#summary-symbols').innerHTML = conventions
  .map(([symbol]) => '<span class="sym-chip">' + typeset(symbol) + '</span>')
  .join('');

guideTabs.addEventListener('click', event => {
  const b = event.target.closest('button[data-trace]');
  if (b) showTokenStage(Number(b.dataset.trace));
});

$('#trace-prev').addEventListener('click', () => showTokenStage(currentTrace - 1));
$('#trace-next').addEventListener('click', () => showTokenStage(currentTrace + 1));

guideBox.addEventListener('click', event => {
  const button = event.target.closest('[data-locate]');
  if (!button) return;
  const [, key, name] = tokenPath[Number(button.dataset.locate)];
  const side = traceSide();
  const layer = side + '-' + state[side];
  const locations = {
    ids: [['text'], 'text-op0'],
    lookup: [['text'], 'text-op1'],
    streams: [['embed'], 'embed-op1'],
    subnorm: [[side, layer + '-att'], layer + '-att-x'],
    weight: [[side, layer + '-att'], layer + '-att-out'],
    scatter: [[side, layer + '-moe'], layer + '-moe-sum'],
    post: [[side, layer + '-mhc'], layer + '-mhc-op2'],
    readout: [['output'], 'head-op0'],
    logits: [['output'], 'head-op1'],
    sample: [['output'], 'head-op2']
  };
  const [parents, port] = locations[key];
  [...parents, port].forEach(p => state.open.add(p));
  render();
  const graph = graphFor(key);
  const target = graph.nodes.find(n => n.step.name === name) || graph.nodes[0];
  const element = target && document.getElementById(port + '-dag-a' + target.id);
  if (element) {
    element.scrollIntoView({ behavior: 'smooth', block: 'center' });
    element.focus({ preventScroll: true });
    pulseCard(element);
  }
});

guideBox.addEventListener('toggle', () => {
  if (guideBox.open) {
    showTokenStage(currentTrace);
  } else {
    document.querySelectorAll('#diagram .box.traced').forEach(el => el.classList.remove('traced'));
  }
});

document.addEventListener('keydown', e => {
  if (!guideBox.open || e.target.matches('select, input, textarea') || $('#sources').open) return;
  if (e.key === 'ArrowRight') { e.preventDefault(); showTokenStage(currentTrace + 1); }
  else if (e.key === 'ArrowLeft') { e.preventDefault(); showTokenStage(currentTrace - 1); }
});
