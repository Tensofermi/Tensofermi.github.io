// 10-step token walkthrough for GPT-3 175B ("follow one token through the graph")
const tokenPath = [
  ['BPE vocabulary id', 'bpe', 'Byte-level BPE tokenisation', 'tok', 'Follow the last “cat” (t = 2) in the example sentence “cat | sees | cat”. Byte-level BPE turns it into an integer id in the 50,257-token vocabulary.'],
  ['Embedding lookup', 'tokLookup', 'Embedding lookup', 'tok', 'The id selects a whole row of the shared embedding matrix E_tok: a 12,288-dim token vector. At this point the first and last “cat” are identical.'],
  ['Add the absolute position embedding', 'embAdd', 'Add token and position embeddings', 'embed', 'Row t = 2 of the learned position table W_pos is added. This is what tells the last “cat” apart from the first one before L00, and also what caps the context at 2,048.'],
  ['Pre-LayerNorm', 'preLn', 'Normalise and apply the affine γ, β', 'backbone', 'Each sub-block starts with a full LayerNorm: subtract the mean μ of the 12,288 channels, divide by the standard deviation √(σ²+ε), then apply γ and the bias β to get X.'],
  ['Fused QKV and head split', 'qkv', 'Split out Q, K, V and 96 heads', 'backbone', 'One 12,288 → 36,864 linear projection with a bias splits into 96 Q, K and V heads of 128 dims; every layer caches the full K and V.'],
  ['Causal attention read', 'denseScore', 'Softmax over past positions', 'backbone', 'Dense layers read the whole history (0…t); banded sparse layers read the sparse set (the two alternate; this page assumes even/odd). The values are summed with those weights, mixing in context.'],
  ['Residual add', 'resAdd', 'Residual add, single stream', 'backbone', 'The 96 head outputs are concatenated, projected back to 12,288 dims and added straight to the unnormalised single residual stream H.'],
  ['4× up-projection and GELU', 'ffnUp', 'Apply the tanh-approximated GELU', 'backbone', 'After the second Pre-LN comes a fully dense 4× up-projection (12,288 → 49,152) with a single-branch GELU: no SwiGLU gate, no sparse MoE routing.'],
  ['Final LayerNorm', 'finalLn', 'Take the last position', 'output', 'After all 96 decoder blocks, the final LayerNorm is applied and the 12,288-dim hidden state of the last “cat” is taken.'],
  ['Score with the tied vocabulary', 'tiedHead', 'Vocabulary projection reusing E_tokᵀ', 'output', 'It is multiplied by the transposed input embedding E_tok^T, giving scores for 50,257 candidate tokens; the next token is then picked greedily or by temperature sampling.']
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
  [tex`\mathrm{id}`, 'BPE id'],
  [tex`E_{\mathrm{tok}}`, 'Shared vocabulary'],
  [tex`W_{\mathrm{pos}}`, 'Absolute position table'],
  ['H', 'Single residual stream'],
  ['X', 'LayerNorm input']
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
