// 10-step token walkthrough for Llama 3.1-8B ("跟着一个 token 读图")
const tokenPath = [
  ['Tiktoken 编号', 'bpe', 'Tiktoken BPE 分词', 'tok', '在例句「猫｜看｜猫」中跟踪末位“猫”（t = 2）。Tiktoken BPE 将其切分为 128,256 大词表内的整数 ID。'],
  ['词嵌入查表', 'tokLookup', '词嵌入查表', 'tok', '按编号读取非绑定词嵌入矩阵 E_tok，得到 4,096 维初始残差流 H^(0)。注意：与 GPT-3 不同，这里不加绝对位置向量，首尾两个“猫”此时仍完全一致。'],
  ['128K 平滑 RoPE 表', 'ropeTable', 'Llama 3.1 三段平滑频率缩放', 'rope', '模型入口一次性以 θ = 500,000 计算 64 组频率对（29 高频不变 / 6 中频平滑插值 / 29 低频 ÷8），生成位置 t = 2 对应的 128 维 (cos, sin) 旋转表并广播到全部 32 层。'],
  ['Pre-RMSNorm', 'preRms', '除以均方根并乘增益 γ（无偏置）', 'backbone', '进入 L00 子层前先在 FP32 下计算均方根 ν_t = √(mean(h²)+10⁻⁵)，直接缩放并乘增益 γ——去掉了 GPT-3 LayerNorm 的减均值 μ 与偏置 β。'],
  ['独立 Q/K/V (32:8)', 'qkvProj', '重排为 32 个 Q 头与 8 个 KV 头', 'backbone', '三条无偏置投影分别产出 32 个 128 维 Q 头（4,096 维）和 8 组 128 维 K/V 头（1,024 维），先把 KV 宽度压到 Q 的 1/4。'],
  ['RoPE 旋转注入', 'applyRope', '施加成对平面旋转位置编码（RoPE）', 'backbone', '用前后半维配对的 rotate_half 与 (C_2, R_2) 对末位“猫”的 Q、K 做保范数平面旋转——从这一步起，t = 2 与 t = 0 的两个“猫”才在注意力点积中携带精确相对距离差 (2 − 0)。'],
  ['GQA 32:8 注意力', 'gqaScore', 'repeat_kv 映射 32:8 头组', 'backbone', 'repeat_kv 把 8 组旋转后的 K 与 V 逻辑共享给 32 个 Q 头（每 4 头共用 1 组，全模型仅需 128 KiB/tok BF16 KV），经 /√128 与 FP32 因果 Softmax 加权读取上下文。'],
  ['单路残差相加', 'resAdd', '单路残差相加', 'backbone', '拼接 32 头输出并经无偏置 W_o 投影回 4,096 维后，直接加回未归一化的单路主残差流 H。'],
  ['SwiGLU 门控前馈', 'swigluGate', 'SiLU 门控逐元素相乘', 'backbone', '第二次 Pre-RMSNorm 后，gate_proj 与 up_proj 并行升维至 14,336（3.5×），经 SiLU(G) ⊙ U 动态门控并由 down_proj 映回残差，取代经典单分支 GELU。'],
  ['非绑定 LM Head', 'untiedHead', '独立无偏置 LM Head', 'output', '走完全部 32 层并经最终 RMSNorm 后，取末位“猫”的 4,096 维表示右乘独立学习的 4,096 × 128,256 非绑定输出头 W_lmᵀ，输出 128,256 个词表 logit 并采样下一词元。']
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

// Every convention symbol matches an existing glossary symbol so KaTeX pre-compilation always includes it.
const conventions = [
  [tex`\mathrm{id}_{bt}`, 'Tiktoken 编号'],
  [tex`E_{\mathrm{tok}}`, '非绑定词表'],
  [tex`\widetilde\theta_i`, '128K RoPE 频率'],
  ['H', '单路残差流'],
  ['X', 'RMSNorm 输入']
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
  const p = 'L' + state.layer;
  const locations = {
    bpe: [['tok'], 'tok-op0', '-dag'],
    tokLookup: [['tok'], 'tok-op1', '-dag'],
    ropeTable: [['rope'], 'rope', '-dag'],
    preRms: [['backbone'], p + '-rms1', '-dag'],
    qkvProj: [['backbone', p + '-attn'], p + '-attn-qkv', '-dag'],
    applyRope: [['backbone', p + '-attn'], p + '-attn-rope', '-dag'],
    gqaScore: [['backbone', p + '-attn'], p + '-attn-score', '-dag'],
    resAdd: [['backbone'], p + '-add1', '-dag'],
    swigluGate: [['backbone', p + '-ffn'], p + '-ffn-gate', '-dag'],
    untiedHead: [['output'], 'output-op1', '-dag']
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
