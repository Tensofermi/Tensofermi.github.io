// Atomic DAG renderer and orthogonal wire router.
const graphs = new Map();

function graphFor(key) {
  if (!graphs.has(key)) {
    const nodes = atomicGraph(key);
    const maxLevel = Math.max(0, ...nodes.map(n => n.level));
    const levels = Array.from({ length: maxLevel + 1 }, () => []);
    nodes.forEach(n => levels[n.level].push(n));
    levels.flat().forEach((n, i) => {
      n.number = String(i + 1).padStart(2, '0');
    });
    graphs.set(key, { nodes, levels });
  }
  return graphs.get(key);
}

function renderUnit(id, node, graph, highlightAtomId) {
  const address = id + '-a' + node.id;
  const step = node.step;
  const isHot = highlightAtomId === address || highlightAtomId === String(node.id);

  const from = node.parents.map(parent => {
    const pNode = graph.nodes[parent];
    return '<a class="unit-ref" href="#' + id + '-a' + parent + '" data-jump-atom="' + id + '-a' + parent + '" title="' + htmlEscape(pNode.name) + '" aria-label="来自第 ' + pNode.number + ' 步 ' + htmlEscape(pNode.name) + '">#' + pNode.number + '</a>';
  }).join('');

  const source = node.equivalent ? [node.formula, node.equivalent] : [node.formula];
  const rawTex = source.map(s => '\\[\n' + s + '\n\\]').join('\n\n');

  const shapeBox = node.product
    ? '<div class="unit-dims" aria-label="矩阵乘法形状">' + htmlEscape(shape(node.product.factors[1], node.product.factors[2]) + ' · ' + shape(node.product.factors[2], node.product.factors[4]) + ' → ' + shape(node.product.factors[1], node.product.factors[4])) + '</div>'
    : (node.shape ? '<div class="unit-dims">' + htmlEscape(node.shape) + '</div>' : '');

  const axes = node.product ? shapeTerms(node.product) : (node.shape ? shapeTerms({ shape: node.shape }) : []);
  const used = new Set(node.terms.map(([s]) => s));
  const allTerms = node.terms.concat(axes.filter(([s]) => !used.has(s)));

  const example = node.example && node.example.length
    ? '<details class="unit-example"><summary>缩维数值示例 · ' + (step.exampleTitle === '路由' ? '4 个专家选 2 个' : '单个 token 的两通道') + '</summary><div class="unit-example-body">' + node.example.map(typeset).join('') + '</div></details>'
    : '';

  return '<article class="unit-card' + (isHot ? ' is-highlighted' : '') + '" tabindex="-1" id="' + address + '" data-unit="' + node.id + '" data-parents="' + node.parents.join(',') + '">' +
    '<header class="unit-head">' +
      '<span class="unit-number">' + node.number + '</span>' +
      '<h4>' + htmlEscape(node.name) + '</h4>' +
      (from ? '<span class="unit-from" aria-label="上游输入"><span>←</span>' + from + '</span>' : '') +
    '</header>' +
    '<div class="unit-math">' + typeset(node.formula) + '</div>' +
    (node.equivalent
      ? '<div class="unit-equivalent"><span class="eq-tag">' + (node.product ? '单元素展开' : (node.equivalenceLabel || '等价写法')) + '</span>' + typeset(node.equivalent) + '</div>'
      : '') +
    shapeBox +
    (allTerms.length ? '<div class="unit-gloss"><h5>本步符号</h5>' + symbolList(allTerms) + '</div>' : '') +
    (node.note ? '<p class="unit-note">' + htmlEscape(node.note) + '</p>' : '') +
    (node.product ? matrixExample(address, node.product.factors) : example) +
    '<details class="tex-source"><summary><span>LaTeX 源码</span><button type="button" class="copy-tex-btn" data-copy-tex="' + htmlEscape(rawTex) + '">复制</button></summary><pre><code>' + htmlEscape(rawTex) + '</code></pre></details>' +
    '</article>';
}

function renderFlow(id, key, theme, title, options = {}) {
  const group = book[key];
  const graph = graphFor(key);
  const toneClass = themes[theme] || theme || 'blue';
  const highlightAtom = options.highlightAtom || null;

  return '<section class="formula-group ' + toneClass + '" data-port="' + id + '" id="group-' + id + '">' +
    '<header class="group-head">' +
      '<div><h3>' + htmlEscape(title || group.title) + '</h3><p class="group-purpose">' + htmlEscape(groupContext[key] || '') + '</p></div>' +
      '<div class="group-meta">' +
        '<span class="op-count">' + graph.nodes.length + ' 个原子运算</span>' +
        '<a class="op-source" href="' + sourceHref(group.source) + '" target="_blank" rel="noopener">' + (group.source.startsWith('report') ? '技术报告' : '参考实现') + ' · ' + htmlEscape(group.source) + ' ↗</a>' +
      '</div>' +
    '</header>' +
    '<div class="unit-graph" data-flow="' + id + '">' +
      '<svg class="unit-wires" aria-hidden="true"></svg>' +
      '<div class="unit-origin" data-origin>模块输入</div>' +
      graph.levels.map(level =>
        '<div class="unit-level" style="--count:' + Math.min(2, level.length) + '">' +
          level.map(node => renderUnit(id, node, graph, highlightAtom)).join('') +
        '</div>'
      ).join('') +
    '</div>' +
  '</section>';
}

function drawUnitWires() {
  for (const flow of document.querySelectorAll('.unit-graph')) {
    const base = flow.getBoundingClientRect();
    if (!base.width) continue;
    const originEl = flow.querySelector('[data-origin]');
    if (!originEl) continue;
    const origin = originEl.getBoundingClientRect();
    const cards = Array.from(flow.querySelectorAll('[data-unit]'));
    const rects = new Map(cards.map(el => [el.dataset.unit, el.getBoundingClientRect()]));
    const marker = 'arrow-' + flow.dataset.flow;
    let lines = '<defs><marker id="' + marker + '" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="8" markerHeight="8" markerUnits="userSpaceOnUse" orient="auto"><path d="M0 0 L8 4 L0 8 Z"/></marker></defs>';

    for (const el of cards) {
      const to = rects.get(el.dataset.unit);
      const parents = el.dataset.parents ? el.dataset.parents.split(',') : ['origin'];
      parents.forEach((parent, i) => {
        const from = parent === 'origin' ? origin : rects.get(parent);
        if (!from || !to) return;
        const x = from.left - base.left + from.width / 2;
        const y = from.bottom - base.top;
        const tx = to.left - base.left + to.width * (i + 1) / (parents.length + 1);
        const ty = to.top - base.top - 1;
        const mid = (ty + y) / 2;
        const rail = 5 + ((Number(parent) || 0) % 4) * 3.5;
        let d;
        if (ty - y < 56 && ty > y) {
          d = 'M' + x + ' ' + y + ' V' + mid + ' H' + tx + ' V' + ty;
        } else {
          d = 'M' + x + ' ' + y + ' v7 H' + rail + ' V' + (ty - 9 - i * 3) + ' H' + tx + ' V' + ty;
        }
        lines += '<path class="wire" d="' + d + '" marker-end="url(#' + marker + ')"/>';
      });
    }
    const svg = flow.querySelector('svg');
    if (svg) svg.innerHTML = lines;
  }
}

let unitWireFrame;
function scheduleUnitWires() {
  cancelAnimationFrame(unitWireFrame);
  unitWireFrame = requestAnimationFrame(drawUnitWires);
}

function pulseHighlight(el) {
  if (!el) return;
  document.querySelectorAll('.unit-card.is-highlighted').forEach(node => {
    if (node !== el) node.classList.remove('is-highlighted');
  });
  el.classList.remove('is-highlighted');
  void el.offsetWidth;
  el.classList.add('is-highlighted');
}

document.addEventListener('toggle', event => {
  if (event.target.closest && event.target.closest('.unit-card')) {
    scheduleUnitWires();
  }
}, true);

document.addEventListener('click', event => {
  const copyBtn = event.target.closest('[data-copy-tex]');
  if (copyBtn) {
    event.preventDefault();
    event.stopPropagation();
    const texText = copyBtn.dataset.copyTex;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(texText).then(() => {
        copyBtn.textContent = '已复制';
        setTimeout(() => { copyBtn.textContent = '复制'; }, 1400);
      }).catch(() => {});
    }
    return;
  }

  const jump = event.target.closest('[data-jump-atom]');
  if (jump) {
    event.preventDefault();
    const target = document.getElementById(jump.dataset.jumpAtom);
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      target.focus({ preventScroll: true });
      pulseHighlight(target);
    }
  }
});

window.addEventListener('resize', scheduleUnitWires);
