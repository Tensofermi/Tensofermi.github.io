// 10-step token walkthrough for Llama 3.1-8B ("follow one token through the graph")
const tokenPath = [
  ['Tiktoken id', 'bpe', 'Tiktoken BPE tokenisation', 'tok', 'Follow the last “cat” (t = 2) in “cat | sees | cat”. Tiktoken BPE turns it into an integer id in the large 128,256-entry vocabulary.'],
  ['Embedding lookup', 'tokLookup', 'Embedding lookup', 'tok', 'The id selects a row of the untied embedding matrix E_tok, giving the 4,096-dim initial residual stream H^(0). Unlike GPT-3, no absolute position vector is added, so the first and last “cat” are still identical here.'],
  ['128K smoothed RoPE table', 'ropeTable', 'Llama 3.1 three-band smoothed frequency scaling', 'rope', 'At the model entry, θ = 500,000 gives 64 frequency pairs (29 high unchanged / 6 mid smoothly interpolated / 29 low ÷8), and the 128-dim (cos, sin) rotation table for position t = 2 is built once and broadcast to all 32 layers.'],
  ['Pre-RMSNorm', 'preRms', 'Divide by the RMS and multiply by gain γ (no bias)', 'backbone', 'Before the L00 sub-layer, the RMS ν_t = √(mean(h²)+10⁻⁵) is computed in FP32, then the vector is rescaled and multiplied by the gain γ: GPT-3’s LayerNorm mean subtraction μ and bias β are gone.'],
  ['Separate Q/K/V (32:8)', 'qkvProj', 'Reshape into 32 Q heads and 8 KV heads', 'backbone', 'Three bias-free projections produce 32 Q heads of 128 dims (4,096 total) and 8 K/V head groups of 128 dims (1,024 total), cutting the KV width to a quarter of Q from the start.'],
  ['Inject RoPE rotation', 'applyRope', 'Apply the pairwise planar rotary position encoding (RoPE)', 'backbone', 'rotate_half (front/back pairing) with (C_2, R_2) applies a norm-preserving planar rotation to the last “cat”’s Q and K. From this step on, the “cat” at t = 2 and the one at t = 0 carry their exact relative distance (2 − 0) in the attention dot product.'],
  ['GQA 32:8 attention', 'gqaScore', 'repeat_kv maps the 32:8 head groups', 'backbone', 'repeat_kv logically shares the 8 rotated K and V groups among the 32 Q heads (4 heads per group; the whole model needs only 128 KiB/tok of BF16 KV). After /√128 and an FP32 causal softmax, the context is read out by weight.'],
  ['Residual add, single stream', 'resAdd', 'Residual add, single stream', 'backbone', 'The 32 head outputs are concatenated, projected back to 4,096 dims by the bias-free W_o, and added straight to the unnormalised single residual stream H.'],
  ['SwiGLU gated feed-forward', 'swigluGate', 'Element-wise SiLU-gated product', 'backbone', 'After the second Pre-RMSNorm, gate_proj and up_proj project up to 14,336 (3.5×) in parallel, SiLU(G) ⊙ U gates them and down_proj maps back to the residual, replacing the classic single-branch GELU.'],
  ['Untied LM head', 'untiedHead', 'Separate bias-free LM head', 'output', 'After all 32 layers and the final RMSNorm, the last “cat”’s 4,096-dim state is multiplied by the separately learned 4,096 × 128,256 untied head W_lmᵀ, giving 128,256 vocabulary logits from which the next token is sampled.']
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

// Every convention symbol matches an existing glossary symbol so KaTeX pre-compilation always includes it.
const conventions = [
  [tex`\mathrm{id}_{bt}`, 'Tiktoken id'],
  [tex`E_{\mathrm{tok}}`, 'Untied vocabulary'],
  [tex`\widetilde\theta_i`, '128K RoPE frequencies'],
  ['H', 'Single residual stream'],
  ['X', 'RMSNorm input']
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
