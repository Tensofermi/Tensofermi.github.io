// 10-step token walkthrough for Qwen4-35B-A3B ("follow one token through the graph")
const tokenPath = [
  ['Vocabulary id', 'ids', 'Encode the input sequence', 'text', 'In the example sentence “cat | sees | cat”, follow the last “cat” (t = 2). The tokenizer encodes it as an integer id in the 248,320-entry vocabulary; the raw id is also kept as the lookup key for the layer-2 N-gram PLE.'],
  ['Look up as a vector', 'lookup', 'Read embedding rows', 'text', 'Reads a 2,048-dim vector from the untied embedding table by integer id. At this point the first and last “cat” have exactly the same initial representation.'],
  ['M-RoPE and 4-stream expansion', 'hcExpand', 'Copy into 4 parallel residual streams', 'embed', 'After building the partial 3D M-RoPE frequencies for the first 64 dims, interleaved as [11, 11, 10], the 2,048-dim embedding is copied into 4 parallel residual streams (8,192 dims) for the trunk.'],
  ['Layer-2 N-gram PLE', 'pleHash', 'Look up the 20.48B hash table and concatenate 16 heads', 'backbone', 'At the entry of L01 (1-based ple_layer_ids = [2] in the config), “sees | cat” and “cat | sees | cat” are looked up in the 20.48B table with 16 prime hash heads, then injected into the 4 streams through a signed-sqrt gate and a dilated conv.'],
  ['4-stream gated read', 'hcRead', 'Read the sub-layer input as a weighted 4-stream mean', 'backbone', 'At each sub-layer entry the 4 streams get a grouped zero-centred RMSNorm; a 256-dim low-rank bottleneck produces per-channel gates, and the 4-stream mean gives the 2,048-dim input X, while the 4-stream 2σ write weights are computed.'],
  ['Gated DeltaNet recurrence', 'gdnRec', 'Outer-product correction gives the new FP32 state', 'backbone', 'In the 30 linear-attention layers (three quarters of the trunk), the last “cat” first decays the old state with the per-head scalar forget gate α, then writes the outer-product correction of the prediction residual with the delta rule. Each layer keeps only a constant 2.0 MiB FP32 state.'],
  ['QSA compressed-block index', 'qsaIndex', 'Causally pick the Top-512 blocks and append the current tail block', 'backbone', 'Every 4th layer (L03/07/…/39) enters QSA: the 4:1 MQA indexer scores 4-token mean-compressed blocks with a 4-head ReLU, picks the Top-512 blocks (2,048 tok) and appends the current unfilled tail block.'],
  ['Sparse GQA and output gate', 'qsaAttn', 'FP32 softmax over the sparse set', 'backbone', '16:2 GQA runs causal attention with M-RoPE on the first 64 dims only over the sparse KV set chosen by the indexer (≤ 2,051 slots), then multiplies by the sigmoid output gate and writes back into the 4 streams with 2σ.'],
  ['8/256 MoE + shared gate', 'moeRoute', 'Pick the Top-8 and renormalise the weights', 'backbone', 'The feed-forward of all 40 layers uses FP32 softmax routing to pick 8 of 256 SwiGLU experts (512 wide) and renormalise their weights, with 1 sigmoid scalar-gated shared expert added in parallel.'],
  ['4-stream collapse and vocabulary projection', 'logits', 'Project onto the 248,320-entry vocabulary', 'output', 'After 40 layers, the final hyper_connection_mixer collapses the 4 streams back into one 2,048-dim stream, and the untied LM head gives 248,320 candidate scores (a 2B hybrid MTP can draft several steps at inference).']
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
    '<button type="button" class="trace-open" data-locate="' + currentTrace + '">Find in the main graph</button>' +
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
  [tex`\mathrm{id}_{bt}`, 'Vocabulary id'],
  [tex`X_{\mathrm{emb}}`, '2048-dim token vector'],
  ['H', '4-stream residual bus'],
  ['X', 'Gated read-out input'],
  ['Y', 'Sub-layer output written back']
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
