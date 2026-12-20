// 10-step token walkthrough for NVIDIA Nemotron 3 Super 120B-A12B ("follow one token through the graph")
const tokenPath = [
  ['Vocabulary id', 'ids', 'Encode the input sequence', 'text', 'In the example sentence “cat | sees | cat”, follow the last “cat” (t = 2). The tokenizer splits it into an integer id in the 131,072-entry vocabulary.'],
  ['Look up as a vector', 'lookup', 'Read embedding rows', 'text', 'Reads a 4,096-dim row from the untied embedding table. At this point the first and last “cat” have the same initial representation and carry no positional context yet.'],
  ['Single-operator normalisation', 'preNorm', 'Divide each channel by the RMS and multiply by the gain γ', 'backbone', 'Enter the first layer L00 [M] of the 88-layer heterogeneous trunk. Every Nemotron-H layer has one operator only: first an FP32 pre-RMSNorm, then the single mixer.'],
  ['Mamba-2 projection and conv', 'mambaProj', 'Length-4 causal conv along the sequence', 'backbone', 'in_proj produces 18,560 dims (z + xBC + dt) in one go; the length-4 causal depth-wise conv lets the last “cat” sense the nearby word order at once, giving the whole model an implicit sense of position.'],
  ['Mamba-2 state recurrence', 'mambaScan', 'Recurrent update of the constant FP32 state', 'backbone', 'Decays the old state by dA = exp(dt·A) and writes the outer product dt·B⊗x. Each layer’s state is a constant 128×64×128 (4.00 MiB FP32), and decode is always O(1).'],
  ['Grouped gated output', 'mambaOut', 'RMSNorm each of the 8 groups separately', 'backbone', 'The state read-out C·S_t + D·x_t is first multiplied by the SiLU(z) gate, then a grouped RMSNorm over 8 groups (1,024 dims each) and out_proj map it back to 4,096 dims for the residual add.'],
  ['Sparse NoPE attention', 'attnScore', 'Query–key dot-product scores', 'backbone', 'At L07 [*], one of only 8 global-attention layers in the model: no RoPE (NoPE), 32 Q heads sharing 2 KV heads (16:1 GQA), only 8.0 KiB/tok of KV across the 8 layers.'],
  ['4× latent down-projection', 'moeDown', 'Hidden width down to the latent space fc1_latent_proj', 'backbone', 'Enter one of the 40 LatentMoE layers such as L01 [E]: the router first does FP32 sigmoid scoring and a biased Top-22 (×5.0) on the full 4,096 dims, while fc1 compresses the input 4× into a 1,024-dim latent space.'],
  ['ReLU² experts and merge', 'moeExperts', 'Weighted merge in latent space', 'backbone', 'The 22 selected experts run 2-matrix ReLU² (max(0,u)²) in the 1,024-dim latent space; the weighted merge is projected back to 4,096 dims by fc2 and added to the full-width shared expert (5,376).'],
  ['Read-out, scores and MTP', 'logits', 'Project onto the 131,072-entry vocabulary', 'output', 'After the 88 layers, norm_f is applied and the last position taken; the untied lm_head gives 131,072 vocabulary logits. Deployments can also enable the built-in shared-weight *E MTP head to draft several steps in parallel.']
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

// Every symbol below matches an exact key present in book/notation terms so MathML compilation stays 100% self-contained.
const conventions = [
  [tex`\mathrm{id}_{bt}`, 'Vocabulary id'],
  [tex`X_{\mathrm{emb}}`, '4096-dim token vector'],
  ['H', 'Single residual stream'],
  ['S_{th}', 'Mamba constant state'],
  [tex`X_{\mathrm{lat}}`, '1024-dim latent space']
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
