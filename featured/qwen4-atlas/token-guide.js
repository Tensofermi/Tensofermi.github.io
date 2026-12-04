// 10-step token walkthrough for Qwen4-35B-A3B ("跟着一个 token 读图")
const tokenPath = [
  ['词表编号', 'ids', '编码输入序列', 'text', '在示意序列「猫｜看｜猫」中跟踪末位“猫”（t = 2）。分词器将其编码为 248,320 词表内的整数 ID，原始 ID 同时留作第 2 层 N-gram PLE 查表键。'],
  ['查表成向量', 'lookup', '按行读取词嵌入', 'text', '按整数编号从非绑定词嵌入表取出 2,048 维向量。此时首尾两个“猫”的初始表示完全相同。'],
  ['M-RoPE 与 4 路展开', 'hcExpand', '复制为 4 路并行残差流', 'embed', '按 [11, 11, 10] 交错生成前 64 维部分 3D M-RoPE 频率后，将 2,048 维嵌入复制为 4 路并行残差流（8,192 维）送入主干。'],
  ['第 2 层 N-gram PLE', 'pleHash', '查 20.48B 哈希词表并拼接 16 头', 'backbone', '行至 L01（配置 1-based ple_layer_ids=[2]）入口，将“看｜猫”与“猫｜看｜猫”用 16 个素数哈希头检索 20.48B 词表，再经有符号开方门控与膨胀卷积注入 4 路流。'],
  ['4 路门控读出', 'hcRead', '按 4 路加权均值读出子层输入', 'backbone', '每个子层入口对 4 路流做分组零中心 RMSNorm，经 256 维低秩瓶颈产生逐通道门并求 4 路均值得到 2,048 维输入 X，同时算出 4 路 2σ 写回权重。'],
  ['Gated DeltaNet 递推', 'gdnRec', '外积修正得新 FP32 状态', 'backbone', '在占 3/4 的 30 层线性注意力中，末位“猫”先以头级标量遗忘门 α 衰减旧状态，再按 Delta Rule 写入预测残差外积修正，每层仅占恒定 2.0 MiB FP32 状态。'],
  ['QSA 压缩块索引', 'qsaIndex', '因果精选 Top-512 块并拼当前尾块', 'backbone', '每第 4 层（L03/07/…/39）进入 QSA：4:1 MQA 索引器对 4-token 均值压缩块做 4 头 ReLU 打分，精选 Top-512 块（2,048 tok）并拼上当前未满尾块。'],
  ['稀疏 GQA 与输出门', 'qsaAttn', '在稀疏集合上做 FP32 Softmax', 'backbone', '16:2 GQA 仅在索引器选出的稀疏 KV 集合（≤ 2,051 槽位）上执行前 64 维 M-RoPE 因果注意力，随后乘 Sigmoid 输出门并经 2σ 注回 4 路流。'],
  ['8/256 MoE + 共享门', 'moeRoute', '选 Top-8 并重归一化权重', 'backbone', '全 40 层前馈均采用 FP32 Softmax 路由选出 8/256 个 512 维 SwiGLU 专家并重归一化权重，同时并行叠加 1 个 Sigmoid 标量门控共享专家。'],
  ['4 路坍缩与词表投影', 'logits', '投影到 248,320 词表', 'output', '40 层结束后由终末 hyper_connection_mixer 将 4 路流坍缩回单路 2,048 维，右乘非绑定 LM Head 输出 248,320 个候选分数（推理可配 2B 混合 MTP 多步起草）。']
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

// Every symbol here appears verbatim in book glossaries so KaTeX pre-compilation always covers them.
const conventions = [
  [tex`\mathrm{id}_{bt}`, '词表编号'],
  [tex`X_{\mathrm{emb}}`, '2048 维词向量'],
  ['H', '4 路残差总线'],
  ['X', '门控读出输入'],
  ['Y', '子层输出回写']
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
  if (key === 'pleHash') state.layer = 1;
  if (key === 'gdnRec' && isFullLayer(state.layer)) state.layer = 1;
  if ((key === 'qsaIndex' || key === 'qsaAttn') && !isFullLayer(state.layer)) state.layer = 3;

  const p = 'L' + state.layer;
  const locations = {
    ids: [['text'], 'text-op0'],
    lookup: [['text'], 'text-op1'],
    hcExpand: [['embed'], 'embed-op2'],
    pleHash: [['backbone', p + '-ple'], p + '-ple-op0'],
    hcRead: [['backbone'], p + '-hc1'],
    gdnRec: [['backbone', p + '-attn'], p + '-attn-rec'],
    qsaIndex: [['backbone', p + '-attn'], p + '-attn-idx'],
    qsaAttn: [['backbone', p + '-attn'], p + '-attn-attn'],
    moeRoute: [['backbone', p + '-ffn'], p + '-ffn-route'],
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
