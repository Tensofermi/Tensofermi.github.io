// 10-step token walkthrough for Kimi K3 ("跟着一个 token 读图")
const tokenPath = [
  ['词表编号', 'ids', '编码输入序列', 'text', '在示意序列「猫｜看｜猫」中跟踪末位“猫”（t = 2）。分词器将其映射为 163,840 词表内的整数 ID。'],
  ['查表成向量', 'lookup', '按行读取词嵌入', 'text', '按整数编号从独立词嵌入表取出一行 7,168 维向量。此时首尾两个“猫”的初始向量相同。'],
  ['初始化块池', 'resInit', '将初始嵌入写入历史块 0', 'embed', '把初始词向量作为第 0 个锚点存入 Block AttnRes 的历史块池 B，此后每 12 层归档一次快照。'],
  ['深度残差读出', 'attnres', '加权聚合得到入口表示', 'backbone', '在每个子层入口，用可学习伪查询对历史块与当前块累积和做 Softmax 加权，再经 RMSNorm 得到 7,168 维输入 X。'],
  ['KDA 增量递推', 'kdaRec', '写入外积修正得新状态', 'backbone', '在占 3/4 的 KDA 层中，末位“猫”先按通道遗忘门 α 衰减旧状态，再沿键方向计算误差并写入外积修正（R·D·S_{t-1} + βkvᵀ），显存恒定不随序列增长。'],
  ['MLA 全局检索', 'mlaAttn', '每头查询与键打分', 'backbone', '每第 4 层进入 Gated NoPE MLA：借助前 3 层 KDA 携带的位置感，直接对 512+64 维压缩 KV 做 1M 全局精确回忆并加输出门控。'],
  ['潜空间降维路由', 'moeDown', '隐藏维降至潜空间', 'backbone', '进入 Stable LatentMoE 时，7,168 维先压缩至 3,584 维潜空间，由 Sigmoid 路由器选出 896 个专家中的 Top-16。'],
  ['SiTU-GLU 与汇合', 'moeExperts', '内容分支有界压缩并相乘', 'backbone', '16 个专家在潜空间并行执行 SiTU-GLU（β=4, β_lin=25），汇合升回 7,168 维后再与 2 个共享专家相加。'],
  ['最终聚合读出', 'outRead', '取序列末位置', 'output', '93 层结束后做最终一次深度 AttnRes 聚合（汇总全部 8 个归档块 + 末块）与 RMSNorm，取末位“猫”向量。'],
  ['打分与采样', 'logits', '投影到 163,840 词表', 'output', '右乘非绑定输出头得到 163,840 个候选词元分数，贪心或按温度采样生成下一个 token 编号。']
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

const conventions = [
  [tex`\mathrm{id}`, '词表编号'],
  [tex`X_{\mathrm{emb}}`, '7168 维词向量'],
  ['B', 'AttnRes 块池'],
  ['h', '深度聚合读出'],
  ['X', '归一化子层输入']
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
  if (key === 'kdaRec' && isMlaLayer(state.layer)) state.layer = 1;
  if (key === 'mlaAttn' && !isMlaLayer(state.layer)) state.layer = 3;
  if ((key === 'moeDown' || key === 'moeExperts') && state.layer === 0) state.layer = 1;

  const p = 'L' + state.layer;
  const locations = {
    ids: [['text'], 'text-op0'],
    lookup: [['text'], 'text-op1'],
    resInit: [['embed'], 'embed-op1'],
    attnres: [['backbone'], p + '-ar1'],
    kdaRec: [['backbone', p + '-attn'], p + '-attn-rec'],
    mlaAttn: [['backbone', p + '-attn'], p + '-attn-attn'],
    moeDown: [['backbone', p + '-ffn'], p + '-ffn-down'],
    moeExperts: [['backbone', p + '-ffn'], p + '-ffn-exp'],
    outRead: [['output'], 'output-op0'],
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
