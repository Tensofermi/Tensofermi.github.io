// 10-step token walkthrough for NVIDIA Nemotron 3 Super 120B-A12B ("跟着一个 token 读图")
const tokenPath = [
  ['词表编号', 'ids', '编码输入序列', 'text', '在示意序列「猫｜看｜猫」中跟踪末位“猫”（t = 2）。分词器将其切分为 131,072 词表内的整数 ID。'],
  ['查表成向量', 'lookup', '按行读取词嵌入', 'text', '从非绑定词嵌入表按行取出 4,096 维词向量。此时首尾两个“猫”初始表示相同，尚未携带上下文位置信息。'],
  ['单算子归一化', 'preNorm', '逐通道除以均方根并乘增益 γ', 'backbone', '进入 88 层异构主干的首层 L00 [M]。Nemotron-H 每层只有一个算子：先做 FP32 前置 RMSNorm，再送入唯一混合器。'],
  ['Mamba-2 投影与卷积', 'mambaProj', '沿序列做长度 4 因果卷积', 'backbone', 'in_proj 一次性投出 18,560 维（z + xBC + dt）；长度 4 的因果深度卷积让末位“猫”立刻感知近邻词序，赋予全模型隐式位置感。'],
  ['Mamba-2 状态递推', 'mambaScan', '递推更新恒定 FP32 状态', 'backbone', '按 dA = exp(dt·A) 衰减旧状态并写入外积 dt·B⊗x。每层状态恒定 128×64×128（4.00 MiB FP32），解码复杂度恒为 O(1)。'],
  ['分组门控输出', 'mambaOut', '按 8 组独立做 RMSNorm', 'backbone', '状态读出 C·S_t + D·x_t 先乘 SiLU(z) 门控，再按 8 组（每组 1,024 维）做分组 RMSNorm，经 out_proj 映回 4,096 维并做残差相加。'],
  ['稀疏 NoPE 注意力', 'attnScore', '查询与键点积打分', 'backbone', '行至 L07 [*] 等全模型仅有的 8 层全局注意力：不施加 RoPE（NoPE），32 个 Q 头共享 2 个 KV 头（16:1 GQA），8 层总 KV 仅 8.0 KiB/tok。'],
  ['潜空间 4× 降维', 'moeDown', '隐藏维压至潜空间 fc1_latent_proj', 'backbone', '进入 L01 [E] 等 40 层 LatentMoE：路由先在全 4,096 维做 FP32 Sigmoid 打分与偏置 Top-22（×5.0），同时输入经 fc1 压缩 4× 至 1,024 维潜空间。'],
  ['ReLU² 专家与汇合', 'moeExperts', '潜空间加权汇合', 'backbone', '22 个入选专家在 1,024 维潜空间执行 2 矩阵 ReLU²（max(0,u)²），加权汇合并经 fc2 升回 4,096 维，再与全维共享专家（5,376）相加。'],
  ['读出、打分与 MTP', 'logits', '投影到 131,072 词表', 'output', '88 层结束后经 norm_f 取末位置，右乘非绑定 lm_head 得 131,072 个词表 logit；推理部署还可启用内置 *E 共享权重 MTP 头并行起草多步。']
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
    '<div class="trace-flow">' + renderFlow('trace-' + key, key, 'text', book[key].title) + '</div>';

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

// Every symbol below matches an exact key present in book/notation terms so MathML compilation stays 100% self-contained.
const conventions = [
  [tex`\mathrm{id}_{bt}`, '词表编号'],
  [tex`X_{\mathrm{emb}}`, '4096 维词向量'],
  ['H', '单路残差流'],
  ['S_{th}', 'Mamba 恒定状态'],
  [tex`X_{\mathrm{lat}}`, '1024 维潜空间']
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

  if ((key === 'mambaProj' || key === 'mambaScan' || key === 'mambaOut') && layerType(state.layer) !== 'mamba') state.layer = 0;
  if (key === 'attnScore' && layerType(state.layer) !== 'attn') state.layer = 7;
  if ((key === 'moeDown' || key === 'moeExperts') && layerType(state.layer) !== 'moe') state.layer = 1;

  const p = 'L' + state.layer;
  const locations = {
    ids: [['text'], 'text-op0'],
    lookup: [['text'], 'text-op1'],
    preNorm: [['backbone'], p + '-norm'],
    mambaProj: [['backbone', p + '-mixer'], p + '-mixer-proj'],
    mambaScan: [['backbone', p + '-mixer'], p + '-mixer-scan'],
    mambaOut: [['backbone', p + '-mixer'], p + '-mixer-out'],
    attnScore: [['backbone', p + '-mixer'], p + '-mixer-score'],
    moeDown: [['backbone', p + '-mixer'], p + '-mixer-down'],
    moeExperts: [['backbone', p + '-mixer'], p + '-mixer-exp'],
    logits: [['output'], 'output-op1']
  };
  const [parents, port] = locations[key];
  [...parents, port].forEach(id => state.open.add(id));
  render();
  const graph = graphFor(key);
  const target = graph.nodes.find(n => n.name === name || n.step.name === name) || graph.nodes[0];
  const el = target && document.getElementById(port + '-dag-a' + target.id);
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
