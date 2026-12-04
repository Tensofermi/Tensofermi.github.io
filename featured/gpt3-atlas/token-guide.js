// 10-step token walkthrough for GPT-3 175B ("跟着一个 token 读图")
const tokenPath = [
  ['BPE 词表编号', 'bpe', 'Byte-level BPE 分词', 'tok', '在示意序列「猫｜看｜猫」中跟踪末位“猫”（t = 2）。Byte-level BPE 将其切分为 50,257 词表内的整数 ID。'],
  ['词嵌入查表', 'tokLookup', '词嵌入查表', 'tok', '按编号读取共享词嵌入矩阵 E_tok 的整行，得到 12,288 维词向量。此时首尾两个“猫”完全一致。'],
  ['加绝对位置嵌入', 'embAdd', '词嵌入与位置嵌入相加', 'embed', '直接加上可学习位置表 W_pos 的第 t = 2 行。这一步使末位“猫”在进入 L00 前就与句首的“猫”区分开来，但也限定了 2,048 上下文上限。'],
  ['Pre-LayerNorm', 'preLn', '标准化并施加仿射变换 γ, β', 'backbone', '每层子块前先做完整 LayerNorm：先减去 12,288 个通道的均值 μ，再除以标准差 √(σ²+ε)，最后施加 γ 与偏置 β 得到 X。'],
  ['融合 QKV 分头', 'qkv', '拆出 Q、K、V 与 96 个头', 'backbone', '通过单次 12,288 → 36,864 线性投影与偏置，拆出 96 个 128 维的 Q、K、V 头；每层 K、V 均全量缓存。'],
  ['因果注意力读取', 'denseScore', '沿历史位置做 Softmax', 'backbone', 'Dense 层读取全部历史（0…t），Banded Sparse 层按稀疏集合读取（两类层交替排布，本页假设按偶/奇交替）；按权重对 Value 加权求和，融入上下文。'],
  ['残差相加', 'resAdd', '单路残差相加', 'backbone', '拼接 96 头输出并投影回 12,288 维后，直接加回未归一化的单路主残差流 H。'],
  ['4× 升维与 GELU', 'ffnUp', '执行 tanh 近似 GELU', 'backbone', '经第二次 Pre-LN 后，通过全稠密 4× 升维（12,288 → 49,152）与单分支 GELU 激活——无 SwiGLU 门控也无 MoE 稀疏路由。'],
  ['最终 LayerNorm', 'finalLn', '取序列末位置', 'output', '走完全部 96 层解码器块后，执行最终 LayerNorm 并取出末位“猫”对应的 12,288 维隐藏表示。'],
  ['绑定词表打分', 'tiedHead', '复用 E_tokᵀ 投影词表', 'output', '直接右乘输入词嵌入矩阵的转置 E_tok^T，产出 50,257 个候选词元分数，再贪心或按温度采样下一词元。']
];

const guideBox = document.querySelector('#token-guide');
const guideTabs = document.querySelector('#token-stages');
const guideBody = document.querySelector('#token-stage');
let currentTrace = 0;

window.activeTraceTarget = function () {
  if (!guideBox.open) return null;
  return tokenPath[currentTrace][3];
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
    '<div class="trace-flow">' + renderFlow('trace-' + key, key, 'tok', book[key].title) + '</div>';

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
  [tex`\mathrm{id}`, 'BPE 编号'],
  [tex`E_{\mathrm{tok}}`, '共享词表'],
  [tex`W_{\mathrm{pos}}`, '绝对位置表'],
  ['H', '单路残差流'],
  ['X', 'LayerNorm 输入']
];

guideBox.querySelector('.trace-conventions').innerHTML = conventions
  .map(([symbol, meaning]) => '<span>' + typeset(symbol) + '<span>' + meaning + '</span></span>')
  .join('');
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
  if (key === 'denseScore' && isBandedLayer(state.layer)) state.layer = 0;

  const p = 'L' + state.layer;
  const locations = {
    bpe: [['tok'], 'tok-op0', '-dag'],
    tokLookup: [['tok'], 'tok-op1', '-dag'],
    embAdd: [['embed'], 'embed', '-dag'],
    preLn: [['backbone'], p + '-ln1', '-dag'],
    qkv: [['backbone', p + '-attn'], p + '-attn-qkv', '-dag'],
    denseScore: [['backbone', p + '-attn'], p + '-attn-score', '-dag'],
    resAdd: [['backbone'], p + '-add1', '-dag'],
    ffnUp: [['backbone', p + '-ffn'], p + '-ffn-up', '-dag'],
    finalLn: [['output'], 'output-op0', '-dag'],
    tiedHead: [['output'], 'output-op1', '-dag']
  };
  const [parents, port, suffix] = locations[key];
  [...parents, port].forEach(id => state.open.add(id));
  render();
  const graph = graphFor(key);
  const target = graph.nodes.find(n => n.name === name || n.step.name === name) || graph.nodes[0];
  const el = target && document.getElementById(port + suffix + '-a' + target.id);
  if (el) {
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.focus({ preventScroll: true });
    pulseCard(el);
  }
});

guideBox.addEventListener('toggle', () => {
  if (guideBox.open) showTokenStage(currentTrace);
  else document.querySelectorAll('#diagram .box.traced').forEach(el => el.classList.remove('traced'));
});

document.addEventListener('keydown', e => {
  if (!guideBox.open || e.target.matches('select, input, textarea') || $('#sources').open) return;
  if (e.key === 'ArrowRight') { e.preventDefault(); showTokenStage(currentTrace + 1); }
  else if (e.key === 'ArrowLeft') { e.preventDefault(); showTokenStage(currentTrace - 1); }
});
