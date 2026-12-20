// 10-step token walkthrough — collapsed by default so the full macro graph fits above the fold,
// with prev/next stepping, live macro-node highlight, and mode-aware in-place locate.
const tokenPath = [
  ['Vocabulary id', 'ids', 'Encode the input sequence', 'text', 'In the example sentence “cat | sees | cat”, follow the last “cat” (t = 2). If the two “cat”s are the same token, they have the same integer id. Prefill processes many positions at once; here we follow just one row.'],
  ['Look up as a vector', 'lookup', 'Read weight rows', 'text', 'The id of “cat” selects a whole row of the embedding table: 5120 numbers. At this point the first and last “cat” have the same embedding but sit at different positions.'],
  ['Four-stream state', 'streams', 'Add a stream axis and copy', 'embed', 'The last “cat”’s vector is copied four times. The four copies are identical entering the first layer; after that every layer’s attention and expert sub-layers read and update all four.'],
  ['Read the sub-layer input', 'subnorm', 'Sum over the 4 residual streams', 'backbone', 'Looking only at the current position, the four streams H are summed with their own weights into a single h, then RMSNorm gives X: this row is what the attention projections receive.'],
  ['Read the context', 'weight', 'Weighted merge', 'backbone', 'The last “cat” can read the earlier “cat” and “sees”. The current query weights the visible positions and gets a context-dependent result. The first and last “cat” started from the same embedding but can now have different representations.'],
  ['Merge the experts', 'scatter', 'Scatter-add', 'backbone', 'The attention result is first written back to the four streams; the MoE then reads its own X. The shared expert and the selected experts compute on the same position separately, and their contributions are added before writing back. The token id at this position never changes.'],
  ['Write back to four streams', 'post', 'Element-wise add', 'backbone', 'At the same position, the mixed old four-stream state and the four-stream update from this sub-layer are added element by element. The result becomes the H at the next sub-layer’s entry, which is again read, computed and written back.'],
  ['Last-position read-out', 'readout', 'Pick the last position', 'output', 'After the trunk layers, the last “cat”’s four-stream state is read out with weights and normalised, giving the 5120-dim vector used for prediction.'],
  ['Vocabulary scores', 'logits', 'Project onto the vocabulary', 'output', 'The last position’s vector is projected into 129280 scores. Each score belongs to one candidate token and expresses the model’s prediction for the next position.'],
  ['Pick the next id', 'sample', 'Sample or greedy', 'output', 'Take the maximum of the vocabulary scores, or sample, to get the vocabulary id at the new position. The next round looks up this new id and keeps extending the sequence.']
];

const guideBox = document.querySelector('#token-guide');
const guideTabs = document.querySelector('#token-stages');
const guideBody = document.querySelector('#token-stage');
let currentTrace = 0;

function traceSide() {
  return state.mode === 'decode' ? 'decoder' : 'encoder';
}

window.activeTraceTarget = function () {
  if (!guideBox.open) return null;
  const target = tokenPath[currentTrace][3];
  return target === 'backbone' ? traceSide() : target;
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

  // Sync subtle trace highlight ring on the macro graph below without scrolling.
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
  [tex`\mathrm{id}`, 'Integer vocabulary id'],
  [tex`X_{\mathrm{emb}}`, 'Vector from the lookup'],
  ['H', 'Four-stream residual state'],
  ['h', 'Single weighted read-out'],
  ['X', 'Normalised and sent into the sub-layer']
];

guideBox.querySelector('.trace-conventions').innerHTML = conventions
  .map(([symbol, meaning]) => '<span>' + typeset(symbol) + '<span>' + meaning + '</span></span>')
  .join('');

// Compact symbol chips shown on the collapsed summary bar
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
  const side = traceSide();
  const layer = side + '-' + state[side];
  const locations = {
    ids: [['text'], 'text-op0'],
    lookup: [['text'], 'text-op1'],
    streams: [['embed'], 'embed-op1'],
    subnorm: [[side, layer + '-att'], layer + '-att-x'],
    weight: [[side, layer + '-att'], layer + '-att-out'],
    scatter: [[side, layer + '-moe'], layer + '-moe-sum'],
    post: [[side, layer + '-mhc'], layer + '-mhc-op2'],
    readout: [['output'], 'head-op0'],
    logits: [['output'], 'head-op1'],
    sample: [['output'], 'head-op2']
  };
  const [parents, port] = locations[key];
  [...parents, port].forEach(p => state.open.add(p));
  render();
  const graph = graphFor(key);
  const target = graph.nodes.find(n => n.step.name === name) || graph.nodes[0];
  const element = target && document.getElementById(port + '-dag-a' + target.id);
  if (element) {
    element.scrollIntoView({ behavior: 'smooth', block: 'center' });
    element.focus({ preventScroll: true });
    pulseCard(element);
  }
});

guideBox.addEventListener('toggle', () => {
  if (guideBox.open) {
    showTokenStage(currentTrace);
  } else {
    document.querySelectorAll('#diagram .box.traced').forEach(el => el.classList.remove('traced'));
  }
});

document.addEventListener('keydown', e => {
  if (!guideBox.open || e.target.matches('select, input, textarea') || $('#sources').open) return;
  if (e.key === 'ArrowRight') { e.preventDefault(); showTokenStage(currentTrace + 1); }
  else if (e.key === 'ArrowLeft') { e.preventDefault(); showTokenStage(currentTrace - 1); }
});
