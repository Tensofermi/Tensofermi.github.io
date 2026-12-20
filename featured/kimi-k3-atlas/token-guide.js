// 10-step token walkthrough for Kimi K3 ("follow one token through the graph")
const tokenPath = [
  ['Vocabulary id', 'ids', 'Encode the input sequence', 'text', 'In the example sentence “cat | sees | cat”, follow the last “cat” (t = 2). The tokenizer maps it to an integer id in the 163,840-entry vocabulary.'],
  ['Look up as a vector', 'lookup', 'Read embedding rows', 'text', 'Reads one 7,168-dim row of the separate embedding table by integer id. At this point the first and last “cat” have the same initial vector.'],
  ['Initialise the block pool', 'resInit', 'Write the initial embedding as past block 0', 'embed', 'Stores the initial token vector as anchor 0 in the Block AttnRes past-block pool B; after that a snapshot is archived every 12 layers.'],
  ['Depth residual read-out', 'attnres', 'Weighted aggregation into the entry representation', 'backbone', 'At each sub-layer entry, a learned pseudo-query weights the past blocks and the current block’s running sum with a softmax, then RMSNorm gives the 7,168-dim input X.'],
  ['KDA delta recurrence', 'kdaRec', 'Write the outer-product correction to get the new state', 'backbone', 'In the KDA layers (three quarters of the trunk), the last “cat” first decays the old state with the channel forget gate α, then computes the error along the key direction and writes the outer-product correction (R·D·S_{t-1} + βkvᵀ). Memory stays constant as the sequence grows.'],
  ['MLA global retrieval', 'mlaAttn', 'Per-head query–key scores', 'backbone', 'Every 4th layer is a Gated NoPE MLA: relying on the position sense carried by the 3 KDA layers before it, it retrieves globally over 1M tokens directly from the 512+64-dim compressed KV and adds an output gate.'],
  ['Latent down-projection and routing', 'moeDown', 'Hidden size down to the latent space', 'backbone', 'On entering the Stable LatentMoE, 7,168 dims are compressed into a 3,584-dim latent space, and the sigmoid router picks the Top-16 of 896 experts.'],
  ['SiTU-GLU and merge', 'moeExperts', 'Content branch: bounded squashing and multiply', 'backbone', 'The 16 experts run SiTU-GLU (β = 4, β_lin = 25) in parallel in the latent space; the merged result is projected back to 7,168 dims and added to the 2 shared experts.'],
  ['Final aggregated read-out', 'outRead', 'Take the last position', 'output', 'After the 93 layers, one final depth AttnRes aggregation (over all 8 archived blocks + the last block) and RMSNorm are applied, and the last “cat” vector is taken.'],
  ['Score and sample', 'logits', 'Project onto the 163,840-entry vocabulary', 'output', 'Multiplying by the untied output head gives scores for 163,840 candidate tokens; the next token id is picked greedily or by temperature sampling.']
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

const conventions = [
  [tex`\mathrm{id}`, 'Vocabulary id'],
  [tex`X_{\mathrm{emb}}`, '7168-dim token vector'],
  ['B', 'AttnRes block pool'],
  ['h', 'Depth-aggregated read-out'],
  ['X', 'Normalised sub-layer input']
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
