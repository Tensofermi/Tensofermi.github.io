// Inline atomic operator DAG renderer & SmoothStep orthogonal SVG wire router
const graphs = new Map();

function graphFor(key) {
  if (!graphs.has(key)) {
    const nodes = atomicGraph(key);
    const levels = Array.from({ length: 1 + Math.max(0, ...nodes.map(n => n.level)) }, () => []);
    nodes.forEach(n => levels[n.level].push(n));
    levels.flat().forEach((n, i) => {
      n.number = String(i + 1).padStart(2, '0');
    });
    graphs.set(key, { nodes, levels });
  }
  return graphs.get(key);
}

function compactGlossary(terms) {
  if (!terms.length) return '';
  return '<div class="unit-gloss" aria-label="本步符号含义">' +
    terms.map(([source, description]) =>
      '<span class="g-item"><span class="g-sym">' + typeset(source) + '</span><span class="g-desc">' + htmlEscape(description) + '</span></span>'
    ).join('') +
  '</div>';
}

function renderUnit(id, node, graph) {
  const address = id + '-a' + node.id;
  const step = node.step;
  const from = node.parents.map(parent =>
    '<a href="#' + id + '-a' + parent + '" data-jump-atom="' + id + '-a' + parent + '" title="' + htmlEscape(graph.nodes[parent].name) + '" aria-label="来自第 ' + graph.nodes[parent].number + ' 步 ' + htmlEscape(graph.nodes[parent].name) + '">' + graph.nodes[parent].number + '</a>'
  ).join('、');

  const source = node.equivalent ? [node.formula, node.equivalent] : [node.formula];
  const rawTex = source.map(s => '\\[\n' + s + '\n\\]').join('\n\n');

  const shapeText = node.product
    ? shape(node.product.factors[1], node.product.factors[2]) + ' · ' + shape(node.product.factors[2], node.product.factors[4]) + ' → ' + shape(node.product.factors[1], node.product.factors[4])
    : (node.shape || '');

  const axes = node.product ? shapeTerms(node.product) : (node.shape ? shapeTerms({ shape: node.shape }) : []);
  const used = new Set(node.terms.map(([s]) => s));
  const allTerms = node.terms.concat(axes.filter(([s]) => !used.has(s)));

  const example = node.example && node.example.length
    ? '<details class="unit-example"><summary>缩维示例 · ' + (step.exampleTitle === '路由' ? '4 个专家选 2 个' : '单个 token 的两通道') + '</summary><div class="unit-example-body">' + node.example.map(typeset).join('') + '</div></details>'
    : '';

  return '<article class="unit-card" tabindex="-1" id="' + address + '" data-unit="' + node.id + '" data-level="' + node.level + '" data-parents="' + node.parents.join(',') + '">' +
    '<header>' +
      '<span class="unit-number">' + node.number + '</span>' +
      '<h4>' + htmlEscape(node.name) + '</h4>' +
      '<span class="unit-meta">' +
        (shapeText ? '<span class="unit-dims" title="张量形状">' + htmlEscape(shapeText) + '</span>' : '') +
        (from ? '<span class="unit-from">← ' + from + '</span>' : '') +
      '</span>' +
    '</header>' +
    '<div class="unit-math">' + typeset(node.formula) + '</div>' +
    (node.equivalent
      ? '<div class="unit-equivalent"><span>' + (node.product ? '单元素' : (node.equivalenceLabel || '等价')) + '</span>' + typeset(node.equivalent) + '</div>'
      : '') +
    compactGlossary(allTerms) +
    (node.note ? '<p class="unit-note">' + htmlEscape(node.note) + '</p>' : '') +
    '<div class="unit-extras">' +
      (node.product ? matrixExample(address, node.product.factors) : example) +
      '<details class="tex-source"><summary><span>LaTeX</span><button type="button" class="copy-tex" data-copy-tex="' + htmlEscape(rawTex) + '">复制</button></summary><pre><code>' + htmlEscape(rawTex) + '</code></pre></details>' +
    '</div>' +
  '</article>';
}

function renderFlow(id, key, theme, title, options = {}) {
  const group = book[key];
  const graph = graphFor(key);
  const tone = (typeof themes !== 'undefined' && themes[theme]) || theme || 'blue';
  const hideTitle = Boolean(options.hideTitle);
  const maxCols = Math.max(1, ...graph.levels.map(l => Math.min(2, l.length)));

  const head = hideTitle
    ? '<header class="group-head compact"><p class="group-purpose">' + htmlEscape(groupContext[key] || '') + '</p>' +
        '<a class="op-source" href="' + sourceHref(group.source) + '" target="_blank" rel="noopener">' + (group.source.startsWith('report') ? '技术报告' : '源码') + ' · ' + htmlEscape(group.source) + ' ↗</a></header>'
    : '<header class="group-head"><div><h3>' + htmlEscape(title || group.title) + '</h3><p class="group-purpose">' + htmlEscape(groupContext[key] || '') + '</p></div>' +
        '<div class="group-right"><span class="op-badge">' + graph.nodes.length + ' 步原子运算</span>' +
        '<a class="op-source" href="' + sourceHref(group.source) + '" target="_blank" rel="noopener">' + (group.source.startsWith('report') ? '技术报告' : '源码') + ' · ' + htmlEscape(group.source) + ' ↗</a></div></header>';

  return '<section class="formula-group ' + tone + (maxCols > 1 ? ' has-branches' : ' is-linear') + '" data-port="' + id + '" id="group-' + id + '">' +
    head +
    '<div class="unit-graph" data-flow="' + id + '"><svg class="unit-wires" aria-hidden="true"></svg>' +
    '<div class="unit-origin" data-origin>模块输入</div>' +
    graph.levels.map(level => {
      const cols = Math.min(2, level.length);
      return '<div class="unit-level cols-' + cols + '" style="--count:' + cols + '">' +
        level.map(node => renderUnit(id, node, graph)).join('') +
      '</div>';
    }).join('') +
    '</div></section>';
}

// Convert a polyline into a crisp SVG path with quadratic rounded corners.
function roundedPolyline(pts, radius = 8) {
  const clean = [];
  for (const p of pts) {
    const prev = clean[clean.length - 1];
    if (!prev || Math.hypot(p[0] - prev[0], p[1] - prev[1]) > 0.6) clean.push(p);
  }
  // Drop redundant collinear points
  const pts2 = [clean[0]];
  for (let i = 1; i < clean.length - 1; i++) {
    const a = pts2[pts2.length - 1], b = clean[i], c = clean[i + 1];
    const collinear = (Math.abs(a[0] - b[0]) < 0.6 && Math.abs(b[0] - c[0]) < 0.6) ||
                      (Math.abs(a[1] - b[1]) < 0.6 && Math.abs(b[1] - c[1]) < 0.6);
    if (!collinear) pts2.push(b);
  }
  if (clean.length > 1) pts2.push(clean[clean.length - 1]);
  if (pts2.length < 2) return '';

  let d = 'M ' + pts2[0][0].toFixed(1) + ' ' + pts2[0][1].toFixed(1);
  for (let i = 1; i < pts2.length - 1; i++) {
    const p0 = pts2[i - 1], p1 = pts2[i], p2 = pts2[i + 1];
    const d1 = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
    const d2 = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
    const r = Math.min(radius, d1 / 2.2, d2 / 2.2);
    const sx = p1[0] - ((p1[0] - p0[0]) / d1) * r;
    const sy = p1[1] - ((p1[1] - p0[1]) / d1) * r;
    const ex = p1[0] + ((p2[0] - p1[0]) / d2) * r;
    const ey = p1[1] + ((p2[1] - p1[1]) / d2) * r;
    d += ' L ' + sx.toFixed(1) + ' ' + sy.toFixed(1) +
         ' Q ' + p1[0].toFixed(1) + ' ' + p1[1].toFixed(1) + ' ' + ex.toFixed(1) + ' ' + ey.toFixed(1);
  }
  const last = pts2[pts2.length - 1];
  d += ' L ' + last[0].toFixed(1) + ' ' + last[1].toFixed(1);
  return d;
}

// Distribute port offsets cleanly along an edge to prevent overlapping exits/entries.
function portOffset(index, count, width, maxSpread = 56) {
  if (count <= 1) return 0;
  const span = Math.min(width * 0.44, maxSpread * (count - 1));
  return -span / 2 + (span * index) / (count - 1);
}

// Smart SmoothStep orthogonal router:
// - Sorts incoming & outgoing ports by horizontal counterpart position to eliminate crossings.
// - Routes consecutive-level edges cleanly through inter-row channels.
// - Routes skip connections along dedicated spaced left/right side lanes with dashed styling.
function drawUnitWires() {
  for (const flow of document.querySelectorAll('.unit-graph')) {
    const base = flow.getBoundingClientRect();
    if (!base.width) continue;
    const originEl = flow.querySelector('[data-origin]');
    if (!originEl) continue;

    const toRel = r => ({
      left: r.left - base.left,
      right: r.right - base.left,
      top: r.top - base.top,
      bottom: r.bottom - base.top,
      width: r.width,
      height: r.height,
      cx: r.left - base.left + r.width / 2
    });

    const rects = new Map();
    const levels = new Map();
    rects.set('origin', toRel(originEl.getBoundingClientRect()));
    levels.set('origin', -1);

    const cards = Array.from(flow.querySelectorAll('[data-unit]'));
    for (const el of cards) {
      rects.set(el.dataset.unit, toRel(el.getBoundingClientRect()));
      levels.set(el.dataset.unit, Number(el.dataset.level || 0));
    }

    // Track per-level bounding boxes so side rails never intersect any card
    let minCardLeft = base.width;
    let maxCardRight = 0;
    const levelBottom = new Map();
    const levelTop = new Map();
    for (const [id, r] of rects) {
      const lv = levels.get(id);
      levelBottom.set(lv, Math.max(levelBottom.get(lv) ?? -Infinity, r.bottom));
      levelTop.set(lv, Math.min(levelTop.get(lv) ?? Infinity, r.top));
      if (id !== 'origin') {
        minCardLeft = Math.min(minCardLeft, r.left);
        maxCardRight = Math.max(maxCardRight, r.right);
      }
    }

    // Build edge list
    const edges = [];
    for (const el of cards) {
      const toId = el.dataset.unit;
      const parents = el.dataset.parents ? el.dataset.parents.split(',').filter(Boolean) : ['origin'];
      for (const fromId of parents) {
        if (!rects.has(fromId) || !rects.has(toId)) continue;
        const lvFrom = levels.get(fromId);
        const lvTo = levels.get(toId);
        const skip = lvTo - lvFrom > 1;
        edges.push({ fromId, toId, lvFrom, lvTo, skip });
      }
    }

    // Group outgoing & incoming edges and sort by horizontal counterpart to minimize crossings
    const outMap = new Map();
    const inMap = new Map();
    for (const e of edges) {
      if (!outMap.has(e.fromId)) outMap.set(e.fromId, []);
      if (!inMap.has(e.toId)) inMap.set(e.toId, []);
      outMap.get(e.fromId).push(e);
      inMap.get(e.toId).push(e);
    }

    // Determine side (left/right) for each skip edge and assign non-overlapping rail lanes
    const leftSkips = [];
    const rightSkips = [];
    const centerX = base.width / 2;
    for (const e of edges) {
      if (!e.skip) continue;
      const fr = rects.get(e.fromId), tr = rects.get(e.toId);
      // Prefer right rail if source & target are clearly on the right half and space exists
      const rightSpace = base.width - maxCardRight;
      const preferRight = (fr.cx + tr.cx) / 2 > centerX + 24 && rightSpace >= 22;
      e.side = preferRight ? 'right' : 'left';
      (preferRight ? rightSkips : leftSkips).push(e);
    }
    // Sort skips by span so shorter skips sit closer to cards, longer skips sit further out
    const sortBySpan = (a, b) => (a.lvTo - a.lvFrom) - (b.lvTo - b.lvFrom) || a.lvFrom - b.lvFrom;
    leftSkips.sort(sortBySpan);
    rightSkips.sort(sortBySpan);

    // Assign lane index per unique (side, fromId) so multiple skips from the same node share a trunk cleanly
    const assignLanes = list => {
      const trunks = new Map();
      for (const e of list) {
        const key = e.fromId;
        if (!trunks.has(key)) trunks.set(key, trunks.size);
        e.lane = trunks.get(key);
      }
    };
    assignLanes(leftSkips);
    assignLanes(rightSkips);

    // Split outgoing port layout so straight main edges stay dead-center while skips depart neatly to their rail side
    for (const [id, list] of outMap) {
      const mainOut = list.filter(e => !e.skip).sort((a, b) => rects.get(a.toId).cx - rects.get(b.toId).cx);
      const leftOut = list.filter(e => e.skip && e.side === 'left').sort((a, b) => a.lane - b.lane);
      const rightOut = list.filter(e => e.skip && e.side === 'right').sort((a, b) => a.lane - b.lane);
      const w = rects.get(id).width;
      mainOut.forEach((e, idx) => { e.outOffset = portOffset(idx, mainOut.length, w, 34); });
      leftOut.forEach((e, idx) => { e.outOffset = -Math.min(w * 0.28, 56 + idx * 14); });
      rightOut.forEach((e, idx) => { e.outOffset = Math.min(w * 0.28, 56 + idx * 14); });
    }
    for (const [id, list] of inMap) {
      list.sort((a, b) => {
        const ax = a.skip ? (a.side === 'left' ? -1e4 + a.lane : 1e4 - a.lane) : rects.get(a.fromId).cx;
        const bx = b.skip ? (b.side === 'left' ? -1e4 + b.lane : 1e4 - b.lane) : rects.get(b.fromId).cx;
        return ax - bx;
      });
      list.forEach((e, idx) => { e.inIdx = idx; e.inCount = list.length; });
    }

    const marker = 'arrow-' + flow.dataset.flow;
    const markerSkip = 'arrow-skip-' + flow.dataset.flow;
    let svgMarkup = '<defs>' +
      '<marker id="' + marker + '" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" markerUnits="userSpaceOnUse" orient="auto"><path d="M0 0.5 L7.5 4 L0 7.5 L1.8 4 Z" class="tip-main"/></marker>' +
      '<marker id="' + markerSkip + '" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" markerUnits="userSpaceOnUse" orient="auto"><path d="M0 0.5 L7.5 4 L0 7.5 L1.8 4 Z" class="tip-skip"/></marker>' +
    '</defs>';

    const dots = [];
    const pathsOut = [];

    for (const e of edges) {
      const from = rects.get(e.fromId);
      const to = rects.get(e.toId);
      const x1 = from.cx + (e.outOffset || 0);
      const y1 = from.bottom;
      const x2 = to.cx + portOffset(e.inIdx, e.inCount, to.width, 36);
      const y2 = to.top - 1.5;

      let pts;
      if (!e.skip) {
        const chTop = levelBottom.get(e.lvFrom);
        const chBot = levelTop.get(e.lvTo);
        const midY = (chTop + chBot) / 2;
        if (Math.abs(x1 - x2) < 1.5) {
          pts = [[x1, y1], [x2, y2]];
        } else {
          pts = [[x1, y1], [x1, midY], [x2, midY], [x2, y2]];
        }
      } else {
        const exitY = Math.min(y1 + 10 + e.lane * 3, (levelBottom.get(e.lvFrom) + levelTop.get(e.lvFrom + 1)) / 2 + 2);
        const enterY = Math.max(y2 - 11 - (e.inIdx * 3), (levelBottom.get(e.lvTo - 1) + levelTop.get(e.lvTo)) / 2 - 2);
        const railX = e.side === 'left'
          ? Math.max(6, minCardLeft - 14 - e.lane * 9)
          : Math.min(base.width - 6, maxCardRight + 14 + e.lane * 9);
        pts = [[x1, y1], [x1, exitY], [railX, exitY], [railX, enterY], [x2, enterY], [x2, y2]];
      }

      const d = roundedPolyline(pts, 7);
      const cls = 'wire' + (e.skip ? ' skip' : '');
      const tip = e.skip ? markerSkip : marker;
      pathsOut.push(
        '<path class="' + cls + '" data-from="' + e.fromId + '" data-to="' + e.toId + '" d="' + d + '" marker-end="url(#' + tip + ')"/>'
      );
      if (e.fromId !== 'origin') {
        dots.push('<circle class="wire-port' + (e.skip ? ' skip' : '') + '" data-from="' + e.fromId + '" data-to="' + e.toId + '" cx="' + x1.toFixed(1) + '" cy="' + (y1 + 0.5).toFixed(1) + '" r="2.4"/>');
      }
    }

    const svg = flow.querySelector('svg');
    if (svg) svg.innerHTML = svgMarkup + pathsOut.join('') + dots.join('');
  }
}

let unitWireFrame;
function scheduleUnitWires() {
  cancelAnimationFrame(unitWireFrame);
  unitWireFrame = requestAnimationFrame(drawUnitWires);
}

function pulseCard(el) {
  if (!el) return;
  document.querySelectorAll('.unit-card.flash-hit').forEach(n => n.classList.remove('flash-hit'));
  el.classList.remove('flash-hit');
  void el.offsetWidth;
  el.classList.add('flash-hit');
}

// Interactive hover highlighting: illuminate incoming & outgoing wires for hovered card
function setGraphHover(flow, unitId) {
  if (!flow) return;
  if (unitId === null) {
    flow.classList.remove('is-hovering');
    flow.querySelectorAll('.wire.is-in, .wire.is-out, .wire-port.is-in, .wire-port.is-out, .unit-card.is-rel').forEach(el => {
      el.classList.remove('is-in', 'is-out', 'is-rel');
    });
    return;
  }
  flow.classList.add('is-hovering');
  const related = new Set([unitId]);
  flow.querySelectorAll('.wire, .wire-port').forEach(el => {
    const isOut = el.dataset.from === unitId;
    const isIn = el.dataset.to === unitId;
    el.classList.toggle('is-out', isOut);
    el.classList.toggle('is-in', isIn);
    if (isOut) related.add(el.dataset.to);
    if (isIn) related.add(el.dataset.from);
  });
  flow.querySelectorAll('.unit-card').forEach(card => {
    card.classList.toggle('is-rel', related.has(card.dataset.unit));
  });
}

document.addEventListener('pointerover', event => {
  const card = event.target.closest && event.target.closest('.unit-card');
  if (!card) return;
  const flow = card.closest('.unit-graph');
  setGraphHover(flow, card.dataset.unit);
});

document.addEventListener('pointerout', event => {
  const card = event.target.closest && event.target.closest('.unit-card');
  if (!card) return;
  if (event.relatedTarget && card.contains(event.relatedTarget)) return;
  const flow = card.closest('.unit-graph');
  const nextCard = event.relatedTarget && event.relatedTarget.closest && event.relatedTarget.closest('.unit-card');
  if (nextCard && nextCard.closest('.unit-graph') === flow) return;
  setGraphHover(flow, null);
});

document.addEventListener('toggle', event => {
  if (event.target.closest && event.target.closest('.unit-card')) scheduleUnitWires();
}, true);

document.addEventListener('click', event => {
  const copyBtn = event.target.closest('[data-copy-tex]');
  if (copyBtn) {
    event.preventDefault();
    event.stopPropagation();
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(copyBtn.dataset.copyTex).then(() => {
        copyBtn.textContent = '已复制';
        setTimeout(() => { copyBtn.textContent = '复制'; }, 1300);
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
      pulseCard(target);
    }
  }
});

window.addEventListener('resize', scheduleUnitWires);
