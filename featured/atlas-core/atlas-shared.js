// Shared macro-wire obstacle-aware router, theme, history, glossary density toggle & dynamic N-model comparison modal.
function formatBytes(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KiB';
  if (bytes < 1024 * 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(bytes >= 100 * 1024 * 1024 ? 1 : 2) + ' MiB';
  return (bytes / (1024 * 1024 * 1024)).toFixed(2) + ' GiB';
}

function toggleTheme() {
  const isDark = document.documentElement.dataset.theme === 'dark';
  const next = isDark ? 'light' : 'dark';
  if (next === 'dark') document.documentElement.dataset.theme = 'dark';
  else delete document.documentElement.dataset.theme;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', next === 'dark' ? '#111622' : '#fbfcfe');
  try { localStorage.setItem('site-theme', next); } catch (e) {}
}

function syncAtlasHash(params, push = false) {
  const next = params.toString() ? '#' + params.toString() : '';
  if (window.location.hash !== next) {
    const url = next || window.location.pathname + window.location.search;
    try {
      if (push) history.pushState(null, '', url);
      else history.replaceState(null, '', url);
    } catch (e) {}
  }
}

// Geometry-aware macro wire router shared across all Architecture Atlases.
// Automatically routes around any intervening sibling or expanded box so wires never cross card content,
// and aligns parallel-branch exits into clean side-by-side lanes when a split sibling is expanded.
function drawMacroWires(routeList) {
  const canvas = document.querySelector('#canvas');
  const edges = document.querySelector('#edges');
  if (!canvas || !edges) return;
  const base = canvas.getBoundingClientRect();
  if (!base.width) return;

  const defs = '<defs>' +
    '<marker id="tip-regular" viewBox="0 0 8 8" refX="7.2" refY="4" markerUnits="userSpaceOnUse" markerWidth="7.5" markerHeight="7.5" orient="auto"><polygon points="0,0.5 7.5,4 0,7.5 1.8,4" class="tip-regular"/></marker>' +
    '<marker id="tip-alt" viewBox="0 0 8 8" refX="7.2" refY="4" markerUnits="userSpaceOnUse" markerWidth="7.5" markerHeight="7.5" orient="auto"><polygon points="0,0.5 7.5,4 0,7.5 1.8,4" class="tip-alt"/></marker>' +
  '</defs>';

  const portEls = new Map();
  const ports = new Map();
  document.querySelectorAll('#diagram [data-port]').forEach(el => {
    const id = el.dataset.port;
    portEls.set(id, el);
    ports.set(id, el.getBoundingClientRect());
  });

  const active = routeList.filter(({ a, b }) => ports.has(a) && ports.has(b)).map(r => ({ ...r }));
  const outBy = new Map(), inBy = new Map();
  for (const r of active) {
    if (!outBy.has(r.a)) outBy.set(r.a, []);
    if (!inBy.has(r.b)) inBy.set(r.b, []);
    outBy.get(r.a).push(r);
    inBy.get(r.b).push(r);
  }
  for (const list of outBy.values()) {
    list.sort((u, v) => (ports.get(u.b).left + ports.get(u.b).width / 2) - (ports.get(v.b).left + ports.get(v.b).width / 2));
    list.forEach((r, i) => { r.outIdx = i; r.outN = list.length; });
  }
  for (const list of inBy.values()) {
    list.sort((u, v) => {
      const elU = portEls.get(u.a), elV = portEls.get(v.a);
      // Preserve logical left/right order when siblings stack vertically in a split row
      if (elU && elV && elU.parentElement === elV.parentElement) {
        const kids = Array.from(elU.parentElement.children);
        return kids.indexOf(elU) - kids.indexOf(elV);
      }
      return (ports.get(u.a).left + ports.get(u.a).width / 2) - (ports.get(v.a).left + ports.get(v.a).width / 2);
    });
    list.forEach((r, i) => { r.inIdx = i; r.inN = list.length; });
  }

  const spread = (idx, n, w, step) => {
    if (n <= 1) return 0;
    const span = Math.min(w * 0.42, step * (n - 1));
    return -span / 2 + (span * idx) / (n - 1);
  };

  const boxes = Array.from(document.querySelectorAll('#diagram .box, #diagram .terminal'), el => {
    const rc = el.getBoundingClientRect();
    return {
      el,
      port: el.dataset.port,
      left: rc.left - base.left,
      right: rc.right - base.left,
      top: rc.top - base.top,
      bottom: rc.bottom - base.top
    };
  });

  const markup = active.map(r => {
    const fromEl = portEls.get(r.a), toEl = portEls.get(r.b);
    const from = ports.get(r.a), to = ports.get(r.b);
    let x1 = from.left + from.width / 2 - base.left + spread(r.outIdx, r.outN, from.width, 28);
    const y1 = from.bottom - base.top;
    const x2 = to.left + to.width / 2 - base.left + spread(r.inIdx, r.inN, to.width, 28);
    const y2 = to.top - base.top - 1.5;

    // If source is an expanded box in a split row with a collapsed parallel sibling shifted right/left below it,
    // launch the wire cleanly from the open parallel side of the expanded box so both branches merge side-by-side.
    const parentRow = fromEl.parentElement;
    if (fromEl.classList.contains('open') && parentRow && parentRow.classList.contains('split')) {
      const sibling = Array.from(parentRow.children).find(ch => ch !== fromEl && ch.classList.contains('box') && !ch.classList.contains('open'));
      if (sibling) {
        const sr = sibling.getBoundingClientRect();
        const sLeft = sr.left - base.left, sRight = sr.right - base.left;
        const fLeft = from.left - base.left, fRight = from.right - base.left;
        const sCenter = (sLeft + sRight) / 2;
        const fCenter = (fLeft + fRight) / 2;
        if (sLeft - fLeft > 120 && sCenter >= fCenter) {
          // Sibling is shifted right -> exit cleanly on the left parallel lane
          x1 = Math.max(fLeft + 36, Math.min(x2 - 20, sLeft - 48));
        } else if (fRight - sRight > 120 && sCenter < fCenter) {
          // Sibling is shifted left -> exit cleanly on the right parallel lane
          x1 = Math.min(fRight - 36, Math.max(x2 + 20, sRight + 48));
        }
      }
    }

    const blocking = boxes.filter(o => {
      if (o.port === r.a || o.port === r.b) return false;
      if (o.el.contains(fromEl) || o.el.contains(toEl) || fromEl.contains(o.el) || toEl.contains(o.el)) return false;
      const fromScope = fromEl.closest('.internal') || document.querySelector('#diagram');
      const oScope = o.el.closest('.internal') || document.querySelector('#diagram');
      if (fromScope !== oScope) return false;
      if (o.bottom <= y1 + 3 || o.top >= y2 - 3) return false;
      const minX = Math.min(x1, x2) - 8, maxX = Math.max(x1, x2) + 8;
      return o.right > minX && o.left < maxX;
    });

    let d;
    if (blocking.length) {
      let minL = Infinity, maxR = -Infinity, minT = Infinity, maxB = -Infinity;
      for (const o of blocking) {
        minL = Math.min(minL, o.left);
        maxR = Math.max(maxR, o.right);
        minT = Math.min(minT, o.top);
        maxB = Math.max(maxB, o.bottom);
      }
      const centerObst = (minL + maxR) / 2;
      const avgX = (x1 + x2) / 2;
      const preferRight = avgX > centerObst + 4 || (Math.abs(avgX - centerObst) <= 4 && r.inIdx > 0);
      const canRight = maxR + 18 < base.width - 4;
      const canLeft = minL - 18 > 4;
      const goRight = preferRight ? (canRight || !canLeft) : !canLeft;
      const sideX = goRight
        ? Math.min(base.width - 6, maxR + 16)
        : Math.max(6, minL - 16);

      const exitY = Math.min(y1 + 9, (y1 + Math.max(y1 + 6, minT)) / 2);
      const enterY = Math.max(y2 - 11, (Math.min(y2 - 6, maxB) + y2) / 2);
      d = roundedPolyline([
        [x1, y1],
        [x1, exitY],
        [sideX, exitY],
        [sideX, enterY],
        [x2, enterY],
        [x2, y2]
      ], 9);
    } else {
      const dy = Math.max(18, Math.abs(y2 - y1));
      const c1y = y1 + dy * 0.48;
      const c2y = y2 - dy * 0.48;
      d = 'M ' + x1.toFixed(1) + ' ' + y1.toFixed(1) + ' C ' + x1.toFixed(1) + ' ' + c1y.toFixed(1) + ', ' +
          x2.toFixed(1) + ' ' + c2y.toFixed(1) + ', ' + x2.toFixed(1) + ' ' + y2.toFixed(1);
    }
    return '<path class="' + (r.alt ? 'alt' : '') + '" marker-end="url(#tip-' + (r.alt ? 'alt' : 'regular') + ')" d="' + d + '"/>';
  }).join('');

  edges.innerHTML = defs + markup;
  if (typeof drawUnitWires === 'function') drawUnitWires();
}

// Shared toolbar enhancements: glossary density toggle + dynamic N-model comparison modal driven by ATLAS_REGISTRY
(function initAtlasChrome() {
  const modelId = document.body.dataset.model || '';
  const tools = document.querySelector('.toolbar .tools');
  if (!tools) return;

  // Keep secondary share button compact icon-only on desktop too so toolbar stays airy
  const shareBtn = document.querySelector('#share');
  if (shareBtn) shareBtn.classList.add('icon-only');

  // 1. Glossary compact/detailed toggle button (compact icon-only with clear tooltip)
  const glossBtn = document.createElement('button');
  glossBtn.type = 'button';
  glossBtn.id = 'glossary-toggle';
  glossBtn.className = 'icon-only';
  glossBtn.title = '切换公式卡片符号表：默认展开或简洁折叠';
  glossBtn.setAttribute('aria-label', '切换符号表简洁模式');
  glossBtn.innerHTML =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M4 12h10M4 18h14M18 11l3 3-3 3"/></svg>' +
    '<span>简洁模式</span>';

  const applyCompact = compact => {
    document.body.classList.toggle('compact-glossary', compact);
    glossBtn.setAttribute('aria-pressed', String(compact));
    glossBtn.title = compact ? '当前：简洁模式（点击恢复完整符号表）' : '当前：完整符号表（点击切换简洁模式）';
    if (typeof scheduleUnitWires === 'function') scheduleUnitWires();
    if (typeof draw === 'function') requestAnimationFrame(draw);
  };

  try {
    if (localStorage.getItem('atlas-compact-glossary') === '1') applyCompact(true);
  } catch (e) {}

  glossBtn.addEventListener('click', () => {
    const next = !document.body.classList.contains('compact-glossary');
    applyCompact(next);
    try { localStorage.setItem('atlas-compact-glossary', next ? '1' : '0'); } catch (e) {}
  });

  // 2. Dynamic N-model comparison modal driven by ATLAS_REGISTRY
  const models = Array.isArray(window.ATLAS_REGISTRY) ? window.ATLAS_REGISTRY : [];
  const compareBtn = document.createElement('button');
  compareBtn.type = 'button';
  compareBtn.id = 'compare-btn';
  compareBtn.title = '横向对照图谱系列全部 ' + models.length + ' 个开源模型核心架构差异';
  compareBtn.setAttribute('aria-label', '模型架构对照');
  compareBtn.innerHTML =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h4v14H4zM10 9h4v10h-4zM16 3h4v16h-4z"/></svg>' +
    '<span>架构对照</span>';

  const refsBtn = document.querySelector('#refs');
  if (refsBtn) {
    tools.insertBefore(compareBtn, refsBtn);
    tools.insertBefore(glossBtn, compareBtn);
  } else {
    tools.appendChild(glossBtn);
    tools.appendChild(compareBtn);
  }

  if (!models.length) {
    compareBtn.hidden = true;
    return;
  }

  const dims = [
    ['params', '参数 / 激活'],
    ['topology', '层数与拓扑'],
    ['position', '位置编码'],
    ['attentionKv', '注意力与 KV'],
    ['ffn', '前馈 / MoE'],
    ['residual', '残差结构']
  ];

  const dlg = document.createElement('dialog');
  dlg.id = 'compare-dialog';
  dlg.className = 'compare-dialog';
  dlg.setAttribute('aria-labelledby', 'compare-title');
  const markCur = id => id === modelId ? ' <em class="cur-tag">当前</em>' : '';

  // Default selection: all models when <= 6, or current model + first 5 when > 6
  const selectedIds = new Set(
    models.length <= 6
      ? models.map(m => m.id)
      : [modelId, ...models.map(m => m.id).filter(id => id !== modelId)].slice(0, 6)
  );

  dlg.innerHTML =
    '<button type="button" class="close" aria-label="关闭">×</button>' +
    '<h2 id="compare-title">LLM 架构图谱横向对照（' + models.length + ' 模型）</h2>' +
    '<p class="compare-sub">全系列共用同一例句「猫｜看｜猫」与原位逐层展开范式；可自由勾选要横向对比的模型子集：</p>' +
    '<div class="compare-picker" role="group" aria-label="勾选要对比的模型">' +
      models.map(m =>
        '<label class="cmp-chip' + (selectedIds.has(m.id) ? ' is-on' : '') + '">' +
          '<input type="checkbox" value="' + m.id + '"' + (selectedIds.has(m.id) ? ' checked' : '') + '>' +
          '<span>' + m.name + (m.id === modelId ? ' · 当前' : '') + '</span>' +
        '</label>'
      ).join('') +
      '<span class="cmp-actions">' +
        '<button type="button" class="cmp-act" data-cmp-preset="all">全选 (' + models.length + ')</button>' +
        '<button type="button" class="cmp-act" data-cmp-preset="2026">仅 2026 前沿</button>' +
      '</span>' +
    '</div>' +
    '<div class="compare-table-wrap"><table class="compare-table"><thead></thead><tbody></tbody></table></div>' +
    '<div class="compare-links">' +
      models.map(m => '<a href="' + m.path + '"' + (m.id === modelId ? ' aria-current="page"' : '') + '>' + m.shortName + ' ↗</a>').join('') +
    '</div>';
  document.body.appendChild(dlg);

  const renderCompareTable = () => {
    const active = models.filter(m => selectedIds.has(m.id));
    dlg.querySelector('.compare-table thead').innerHTML =
      '<tr><th>维度</th>' +
      active.map(m => '<th><a href="' + m.path + '">' + m.name + '</a>' + markCur(m.id) + '</th>').join('') +
      '</tr>';
    dlg.querySelector('.compare-table tbody').innerHTML =
      dims.map(([k, label]) =>
        '<tr><td>' + label + '</td>' + active.map(m => '<td>' + (m.compare?.[k] || '—') + '</td>').join('') + '</tr>'
      ).join('');
    dlg.querySelectorAll('.cmp-chip').forEach(lbl => {
      const cb = lbl.querySelector('input');
      const on = selectedIds.has(cb.value);
      cb.checked = on;
      cb.disabled = on && selectedIds.size === 1;
      lbl.classList.toggle('is-on', on);
    });
    const titleEl = dlg.querySelector('#compare-title');
    if (titleEl) {
      titleEl.textContent = active.length === models.length
        ? 'LLM 架构图谱横向对照（' + models.length + ' 模型）'
        : 'LLM 架构图谱横向对照（已选 ' + active.length + ' / ' + models.length + ' 模型）';
    }
  };

  renderCompareTable();

  dlg.querySelector('.compare-picker').addEventListener('change', e => {
    const cb = e.target.closest('input[type="checkbox"]');
    if (!cb) return;
    if (cb.checked) selectedIds.add(cb.value);
    else if (selectedIds.size > 1) selectedIds.delete(cb.value);
    renderCompareTable();
  });

  dlg.querySelector('.compare-picker').addEventListener('click', e => {
    const btn = e.target.closest('[data-cmp-preset]');
    if (!btn) return;
    const preset = btn.dataset.cmpPreset;
    selectedIds.clear();
    if (preset === '2026') {
      const frontier = models.filter(m => m.year >= 2026);
      (frontier.length ? frontier : models).forEach(m => selectedIds.add(m.id));
    } else {
      models.forEach(m => selectedIds.add(m.id));
    }
    renderCompareTable();
  });

  compareBtn.addEventListener('click', () => dlg.showModal());
  dlg.querySelector('.close').addEventListener('click', () => dlg.close());
  dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });
})();
