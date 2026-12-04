// Shared macro-wire obstacle-aware router, theme, history, glossary density toggle & 3-model comparison modal.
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

// Geometry-aware macro wire router shared across GPT-3, DeepSeek, and Kimi Atlases.
// Automatically routes around ANY intervening sibling or expanded box so wires never cross card content.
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
    list.sort((u, v) => (ports.get(u.a).left + ports.get(u.a).width / 2) - (ports.get(v.a).left + ports.get(v.a).width / 2));
    list.forEach((r, i) => { r.inIdx = i; r.inN = list.length; });
  }

  const spread = (idx, n, w, step) => {
    if (n <= 1) return 0;
    const span = Math.min(w * 0.42, step * (n - 1));
    return -span / 2 + (span * idx) / (n - 1);
  };

  // All visible boxes/terminals as potential obstacles (converted to canvas-local coordinates)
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
    const x1 = from.left + from.width / 2 - base.left + spread(r.outIdx, r.outN, from.width, 28);
    const y1 = from.bottom - base.top;
    const x2 = to.left + to.width / 2 - base.left + spread(r.inIdx, r.inN, to.width, 28);
    const y2 = to.top - base.top - 1.5;

    // Collect obstacles strictly between y1 and y2 (excluding self, target, and any ancestor/descendant of source/target)
    const blocking = boxes.filter(o => {
      if (o.port === r.a || o.port === r.b) return false;
      if (o.el.contains(fromEl) || o.el.contains(toEl) || fromEl.contains(o.el) || toEl.contains(o.el)) return false;
      // Only consider boxes sharing the same .internal container or top-level #diagram
      const fromScope = fromEl.closest('.internal') || document.querySelector('#diagram');
      const oScope = o.el.closest('.internal') || document.querySelector('#diagram');
      if (fromScope !== oScope) return false;
      // Vertical overlap between source bottom and target top
      if (o.bottom <= y1 + 3 || o.top >= y2 - 3) return false;
      // Horizontal overlap with the straight/bezier corridor between x1 and x2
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

// Shared toolbar enhancements: glossary density toggle + 3-model comparison modal
(function initAtlasChrome() {
  const modelId = document.body.dataset.model || '';
  const tools = document.querySelector('.toolbar .tools');
  if (!tools) return;

  // 1. Glossary compact/detailed toggle button
  const glossBtn = document.createElement('button');
  glossBtn.type = 'button';
  glossBtn.id = 'glossary-toggle';
  glossBtn.title = '切换公式卡片符号表：默认展开或简洁折叠';
  glossBtn.setAttribute('aria-label', '切换符号表显示模式');
  glossBtn.innerHTML =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M4 12h10M4 18h14M18 11l3 3-3 3"/></svg>' +
    '<span>简洁模式</span>';

  const applyCompact = compact => {
    document.body.classList.toggle('compact-glossary', compact);
    glossBtn.setAttribute('aria-pressed', String(compact));
    const sp = glossBtn.querySelector('span');
    if (sp) sp.textContent = compact ? '详细符号' : '简洁模式';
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

  // 2. Three-model comparison modal trigger & dialog
  const compareBtn = document.createElement('button');
  compareBtn.type = 'button';
  compareBtn.id = 'compare-btn';
  compareBtn.title = '横向对照 GPT-3 / DeepSeek / Kimi K3 核心架构差异';
  compareBtn.setAttribute('aria-label', '三模型架构对照');
  compareBtn.innerHTML =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h4v14H4zM10 9h4v10h-4zM16 3h4v16h-4z"/></svg>' +
    '<span>三模型对照</span>';

  const refsBtn = document.querySelector('#refs');
  if (refsBtn) {
    tools.insertBefore(compareBtn, refsBtn);
    tools.insertBefore(glossBtn, compareBtn);
  } else {
    tools.appendChild(glossBtn);
    tools.appendChild(compareBtn);
  }

  const dlg = document.createElement('dialog');
  dlg.id = 'compare-dialog';
  dlg.className = 'compare-dialog';
  dlg.setAttribute('aria-labelledby', 'compare-title');
  const markCur = id => id === modelId ? ' <em class="cur-tag">当前</em>' : '';
  dlg.innerHTML =
    '<button type="button" class="close" aria-label="关闭">×</button>' +
    '<h2 id="compare-title">三代 LLM 架构横向对照</h2>' +
    '<p>三站共用同一例句「猫｜看｜猫」与原位逐层展开方式，可快速对照 2020 → 2026 的架构演进：</p>' +
    '<div class="compare-table-wrap"><table class="compare-table">' +
      '<thead><tr>' +
        '<th>维度</th>' +
        '<th><a href="../gpt3-atlas/">GPT-3 175B</a>' + markCur('gpt3') + '</th>' +
        '<th><a href="../deepseek-atlas/">DeepSeek V4.1 Flash</a>' + markCur('deepseek') + '</th>' +
        '<th><a href="../kimi-k3-atlas/">Kimi K3</a>' + markCur('kimi') + '</th>' +
      '</tr></thead>' +
      '<tbody>' +
        '<tr><td>参数 / 激活</td><td>175B 全稠密 (100%)</td><td>552B 主干 + 196B Engram（~16B/tok 激活）</td><td>2.8T 总参（~104B/tok 激活）</td></tr>' +
        '<tr><td>层数与拓扑</td><td>96 层解码器</td><td>20 编码层 + 20 解码层（尾窗重放）</td><td>93 层 3:1 混合主干（69 KDA + 24 MLA）</td></tr>' +
        '<tr><td>位置编码</td><td>绝对可学习表 W_pos（上限 2K）</td><td>RoPE（支持 1M 上下文）</td><td>KDA 短卷积隐式位置 + MLA 无位置 (NoPE)</td></tr>' +
        '<tr><td>注意力与 KV</td><td>Dense / Banded 交替 · 4.50 MiB/tok</td><td>CSA2（SWA 128 + Top-512 索引）· 890 B/tok</td><td>KDA 恒定 FP32 414 MiB + MLA 27 KiB/tok</td></tr>' +
        '<tr><td>前馈 / MoE</td><td>4× 稠密 MLP（tanh GELU）</td><td>6/384 路由 + 1 共享（SwiGLU）+ Engram</td><td>16/896 潜空间 MoE + 2 共享（SiTU-GLU）</td></tr>' +
        '<tr><td>残差结构</td><td>单路 Pre-LayerNorm 相加</td><td>4 路流 Single-Pass mHC</td><td>Block AttnRes 深度注意力（每 12 层归档）</td></tr>' +
      '</tbody>' +
    '</table></div>' +
    '<div class="compare-links">' +
      '<a href="../gpt3-atlas/"' + (modelId === 'gpt3' ? ' aria-current="page"' : '') + '>GPT-3 175B · 入门基准 ↗</a>' +
      '<a href="../deepseek-atlas/"' + (modelId === 'deepseek' ? ' aria-current="page"' : '') + '>DeepSeek V4.1 Flash · 稀疏与推测 ↗</a>' +
      '<a href="../kimi-k3-atlas/"' + (modelId === 'kimi' ? ' aria-current="page"' : '') + '>Kimi K3 · 混合线性与深度残差 ↗</a>' +
    '</div>';
  document.body.appendChild(dlg);

  compareBtn.addEventListener('click', () => dlg.showModal());
  dlg.querySelector('.close').addEventListener('click', () => dlg.close());
  dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });
})();
