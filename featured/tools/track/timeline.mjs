// Project Tracker: the timeline. Lanes are rows, days run left to right, steps are bars, milestones
// diamonds, dependencies curved arrows; events are flags with a line down through the lanes.
// Everything is drawn from the scheduled doc (model.mjs); dragging only reports what to change.
import { fromDay, weekday } from './model.mjs';

export const EVENT_COLORS = { incident: '#d9363e', request: '#c7851a', change: '#7c5cd6', external: '#1696b8', note: '#6b7686' };
const HEAD_H = 46;
const ROW_H = 40;
const BAR_H = 24;
const LANE_PAD = 8;
const EV_ROW = 26;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const ZOOMS = [[38, 'Day', 'D'], [22, 'Week', 'W'], [8, 'Month', 'M']];
const FONT = '500 12px "Segoe UI", system-ui, -apple-system, "PingFang SC", "Noto Sans SC", sans-serif';

const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
let ctx;
function textW(s, font = FONT) {
  ctx ||= document.createElement('canvas').getContext('2d');
  ctx.font = font;
  return Math.ceil(ctx.measureText(s).width);
}
const short = d => { const x = new Date(d * 86400000); return MONTHS[x.getUTCMonth()].slice(0, 3) + ' ' + x.getUTCDate(); };
export function dateRange(n) {
  if (n.kind === 'milestone') return short(n.s);
  const days = n.e - n.s;
  return days === 1 ? short(n.s) : `${short(n.s)} – ${short(n.e - 1)} · ${days} d`;
}
export { short as shortDate };

function pack(items) {
  const rows = [];
  for (const it of items) {
    let r = rows.findIndex(end => end + 8 <= it.x0);
    if (r < 0) { r = rows.length; rows.push(-Infinity); }
    rows[r] = it.xEnd;
    it.row = r;
  }
  return Math.max(1, rows.length);
}

function edgePath(x1, y1, x2, y2) {
  if (Math.abs(y1 - y2) < 1 && x2 >= x1) return `M${x1} ${y1}H${x2 - 1}`;
  const dx = x2 - x1;
  if (dx >= 14) {
    const k = Math.max(7, Math.min(dx / 2, 46));
    return `M${x1} ${y1}C${x1 + k} ${y1} ${x2 - k} ${y2} ${x2 - 1} ${y2}`;
  }
  const k = 26;
  return `M${x1} ${y1}C${x1 + k} ${y1} ${x2 - k} ${y2} ${x2 - 1} ${y2}`;
}

export function createTimeline(root, handlers) {
  root.innerHTML = '<div class="tk-scroll"></div><div class="tk-tip" hidden></div>';
  const scroll = root.firstChild;
  const tip = root.lastChild;
  let geo = null;     // the last layout: { X, from, dayW, items }
  let drag = null;

  function render(doc, { dayW, sel, compact }) {
    const T = doc.T;
    const labelW = compact ? 118 : 196;
    const evDays = doc.events.map(e => e.date).filter(d => d != null);
    const finish = doc.nodes.length ? Math.max(...doc.nodes.map(n => n.e)) : T;
    let from = Math.min(doc.summary.start, T, ...evDays) - 3;
    let to = Math.max(finish + 1, T + 1, ...evDays.map(d => d + 1)) + 10;
    const minDays = Math.ceil(Math.max(0, root.clientWidth - labelW) / dayW) + 1;
    if (to - from < minDays) to = from + minDays;
    const X = d => (d - from) * dayW;
    const W = (to - from) * dayW;
    const mid = d => X(d) + dayW / 2;

    // --- layout --------------------------------------------------------------------------------
    const selEvent = doc.events.find(e => e.id === sel);
    const hit = new Set(selEvent ? selEvent.hits : []);
    const items = new Map();
    const lanes = doc.lanes.map(l => {
      const nodes = doc.nodes.filter(n => n.lane === l.id).sort((a, b) => a.s - b.s || a.line - b.line);
      const geoms = nodes.map(n => {
        const label = (n.state === 'done' ? '✓ ' : '') + n.title + (n.slip > 0 ? `  +${n.slip}d` : n.slip < 0 ? `  ${n.slip}d` : '');
        const priW = n.pri && n.pri !== 'P3' && n.pri !== 'P2' ? textW(n.pri + ' ', '700 11px ' + FONT.split(' ').slice(2).join(' ')) + 2 : 0;
        const lw = textW(label) + priW;
        if (n.kind === 'milestone') {
          const x = X(n.s);
          return { n, x0: x - 11, x1: x + 11, xEnd: x + 16 + lw, label, lw, priW };
        }
        const x0 = X(n.s);
        const x1 = Math.max(x0 + 8, X(n.e));
        const inside = lw + 18 <= x1 - x0;
        const blockPad = n.blocks.length ? 4 : 0;
        return { n, x0, x1, xEnd: inside ? x1 : x1 + 8 + lw + blockPad, inside, label, lw, priW };
      });
      const rows = pack(geoms);
      return { l, geoms, rows };
    });
    const evGeoms = doc.events.filter(e => e.date != null).sort((a, b) => a.date - b.date).map(e => {
      const title = e.title.length > 34 ? e.title.slice(0, 33) + '…' : e.title;
      const w = 22 + textW(title);
      return { e, title, w, x0: mid(e.date) - 10, xEnd: mid(e.date) - 10 + w };
    });
    const evRows = evGeoms.length ? Math.min(4, pack(evGeoms)) : 0;
    for (const g of evGeoms) g.row = Math.min(g.row, 3);
    const evH = evRows ? evRows * EV_ROW + 12 : 0;
    let y = evH;
    for (const lane of lanes) {
      lane.top = y;
      lane.h = lane.rows * ROW_H + LANE_PAD * 2;
      for (const g of lane.geoms) {
        g.cy = y + LANE_PAD + g.row * ROW_H + ROW_H / 2;
        items.set(g.n.id, g);
      }
      y += lane.h;
    }
    const bodyH = Math.max(y + 24, root.clientHeight - HEAD_H - 2);

    // --- header ----------------------------------------------------------------------------------
    let head = '';
    let body = '';
    let bg = '';
    for (let d = from; d < to; d++) {
      const date = new Date(d * 86400000);
      const dom = date.getUTCDate();
      const wd = weekday(d);
      if (dom === 1 || d === from) {
        const x = X(d);
        if (dom === 1) { head += `<line class="tk-mline" x1="${x}" x2="${x}" y1="0" y2="${HEAD_H}"/>`; bg += `<line class="tk-mline" x1="${x}" x2="${x}" y1="0" y2="${bodyH}"/>`; }
        const name = MONTHS[date.getUTCMonth()] + ' ' + date.getUTCFullYear();
        const room = dom === 1 ? Infinity : (new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1)) / 86400000 - d) * dayW;
        const label = room > textW(name, '600 12px sans-serif') + 16 ? name : room > textW(name.slice(0, 3), '600 12px sans-serif') + 14 ? name.slice(0, 3) : '';
        head += `<text class="tk-month" x="${x + 8}" y="17">${label}</text>`;
      }
      if (dayW >= 7 && (wd === 0 || wd === 6)) bg += `<rect class="tk-weekend" x="${X(d)}" y="0" width="${dayW}" height="${bodyH}"/>`;
      if (dayW >= 18) {
        head += `<text class="tk-day${wd === 0 || wd === 6 ? ' we' : ''}${d === T ? ' now' : ''}" x="${mid(d)}" y="37">${dom}</text>`;
        if (wd === 1 && dom !== 1) bg += `<line class="tk-gridline" x1="${X(d)}" x2="${X(d)}" y1="0" y2="${bodyH}"/>`;
      } else if (wd === 1) {
        head += `<line class="tk-tick" x1="${X(d)}" x2="${X(d)}" y1="${HEAD_H - 8}" y2="${HEAD_H}"/><text class="tk-day wk" x="${X(d) + 4}" y="37">${dom}</text>`;
        if (dom !== 1) bg += `<line class="tk-gridline" x1="${X(d)}" x2="${X(d)}" y1="0" y2="${bodyH}"/>`;
      }
    }
    const tx = mid(T);
    head += `<g class="tk-now" transform="translate(${tx} 0)"><rect x="-21" y="${HEAD_H - 19}" width="42" height="16" rx="8"/><text y="${HEAD_H - 7}">Today</text></g>`;

    // --- lanes background --------------------------------------------------------------------------
    lanes.forEach((lane, i) => {
      if (i % 2 === 1) bg += `<rect class="tk-band" x="0" y="${lane.top}" width="${W}" height="${lane.h}"/>`;
      bg += `<line class="tk-laneline" x1="0" x2="${W}" y1="${lane.top + lane.h}" y2="${lane.top + lane.h}"/>`;
      if (sel === lane.l.id || hit.has(lane.l.id)) bg += `<rect class="tk-band-sel" x="0" y="${lane.top}" width="${W}" height="${lane.h}" style="--c:${lane.l.colorHex}"/>`;
    });
    if (evH) bg += `<rect class="tk-evband" x="0" y="0" width="${W}" height="${evH}"/><line class="tk-laneline" x1="0" x2="${W}" y1="${evH}" y2="${evH}"/>`;

    // --- events ----------------------------------------------------------------------------------
    let evs = '';
    for (const g of evGeoms) {
      const e = g.e;
      const c = EVENT_COLORS[e.type];
      const x = mid(e.date);
      const yy = 6 + g.row * EV_ROW + EV_ROW / 2;
      const on = sel === e.id;
      bg += `<line class="tk-evline${on ? ' on' : ''}" x1="${x}" x2="${x}" y1="${yy}" y2="${bodyH}" style="--c:${c}"/>`;
      evs += `<g class="tk-ev${on ? ' tk-sel' : ''}" data-id="${esc(e.id)}" style="--c:${c}" transform="translate(${x} ${yy})"><title>${esc(e.title)}\n${fromDay(e.date)} · ${e.type}${e.note ? '\n' + esc(e.note) : ''}</title>`
        + `<rect class="tk-ev-bg" x="-10" y="-10" width="${g.w}" height="20" rx="10"/><circle r="4.5"/><text x="9" y="4">${esc(g.title)}</text></g>`;
    }

    // --- dependency edges ----------------------------------------------------------------------------
    let edges = '';
    for (const n of doc.nodes) {
      const to = items.get(n.id);
      for (const dep of n.deps) {
        const fr = items.get(dep.id);
        if (!fr || !to) continue;
        const x1 = fr.n.kind === 'milestone' ? X(fr.n.s) + 10 : fr.x1;
        const x2 = n.kind === 'milestone' ? X(n.s) - 10 : to.x0;
        if (Math.abs(fr.cy - to.cy) < 1 && x2 - x1 < 3 && x2 >= x1) continue;
        const cls = ['tk-edge'];
        if (dep.conflict) cls.push('bad');
        if (sel === n.id || sel === dep.id) cls.push('on');
        if (fr.n.lane !== n.lane) cls.push('x');
        if (!n.active || !fr.n.active) cls.push('off');
        const marker = dep.conflict ? 'bad' : cls.includes('on') ? 'on' : 'n';
        edges += `<path class="${cls.join(' ')}" d="${edgePath(x1, fr.cy, x2, to.cy)}" marker-end="url(#tk-ar-${marker})"/>`;
      }
    }

    // --- items -----------------------------------------------------------------------------------
    let bars = '';
    for (const lane of lanes) for (const g of lane.geoms) {
      const n = g.n;
      const color = lane.l.colorHex;
      const cls = ['tk-item', n.kind === 'milestone' ? 'tk-mile' : 'tk-step', 'st-' + n.state];
      if (sel === n.id) cls.push('tk-sel');
      if (hit.has(n.id)) cls.push('tk-hit');
      if (n.overdue) cls.push('late');
      if (n.kind === 'milestone' && n.pri === 'P0') cls.push('p0');
      const tipText = [n.title, dateRange(n), 'Status: ' + n.state + (n.progress != null && n.state === 'doing' ? ` (${n.progress}%)` : ''),
        n.pri ? 'Priority: ' + n.pri : '', n.owner ? 'Owner: ' + n.owner : '',
        n.plan ? `Plan: ${n.kind === 'milestone' ? short(n.plan.s) : short(n.plan.s) + ' – ' + short(n.plan.range ? n.plan.e - 1 : n.plan.s)}${n.slip ? ` (${n.slip > 0 ? '+' : ''}${n.slip} d)` : ''}` : '',
        ...n.openBlocks.map(b => 'Blocked: ' + b.title), n.overdue ? 'Overdue' : '', n.note].filter(Boolean).join('\n');
      const pri = g.priW ? `<tspan class="tk-pri ${n.pri}">${n.pri} </tspan>` : '';
      const slipIdx = g.label.lastIndexOf('  ');
      const labelHtml = n.slip ? esc(g.label.slice(0, slipIdx)) + `<tspan class="tk-slip${n.slip < 0 ? ' early' : ''}" dx="6">${esc(g.label.slice(slipIdx + 2))}</tspan>` : esc(g.label);
      if (n.kind === 'milestone') {
        const x = X(n.s);
        let plan = '';
        if (n.plan && n.plan.s !== n.s) {
          const px = X(n.plan.s) - x;
          plan = `<line class="tk-plan-link" x1="${px}" x2="${px < 0 ? -11 : 11}" y1="0" y2="0"/><path class="tk-plan-d" transform="translate(${px} 0)" d="M0 -5L5 0L0 5L-5 0Z"/>`;
        }
        bars += `<g class="${cls.join(' ')}" data-id="${esc(n.id)}" style="--c:${color}" transform="translate(${x} ${g.cy})"><title>${esc(tipText)}</title>${plan}`
          + `<path class="tk-diamond" d="M0 -10.5L10.5 0L0 10.5L-10.5 0Z"/><text class="tk-label out" x="16" y="4">${pri}${labelHtml}</text></g>`;
        continue;
      }
      const w = g.x1 - g.x0;
      let inner = '';
      if (n.plan && n.plan.range) {
        const px0 = X(n.plan.s) - g.x0;
        const px1 = X(n.plan.e) - g.x0;
        inner += `<rect class="tk-plan" x="${px0}" y="${BAR_H + 3}" width="${Math.max(2, px1 - px0)}" height="3" rx="1.5"/>`;
      }
      inner += `<rect class="tk-bar" width="${w}" height="${BAR_H}" rx="6"/>`;
      if (n.state === 'blocked') inner += `<rect class="tk-hatch" width="${w}" height="${BAR_H}" rx="6"/>`;
      if (n.state === 'doing' && n.progress) inner += `<rect class="tk-prog" x="3" y="${BAR_H - 6}" width="${Math.max(2, (w - 6) * n.progress / 100)}" height="3" rx="1.5"/>`;
      inner += `<text class="tk-label ${g.inside ? 'in' : 'out'}" x="${g.inside ? 9 : w + 8 + (n.blocks.length ? 4 : 0)}" y="${BAR_H / 2 + 4}">${pri}${labelHtml}</text>`;
      for (const b of n.blocks) {
        const bx = Math.min(Math.max(b.since != null ? X(b.since) + dayW / 2 - g.x0 : 10, 7), w - 7);
        inner += b.open
          ? `<g class="tk-blk" transform="translate(${bx} 0)"><title>Blocked: ${esc(b.title)}${b.since != null ? ' (since ' + short(b.since) + ')' : ''}</title><circle r="6.5"/><path d="M0 -3.4V0.6"/><circle class="dot" cy="2.9" r="0.95"/></g>`
          : `<g class="tk-blk done" transform="translate(${bx} 0)"><title>Resolved: ${esc(b.title)}${b.until != null ? ' (' + short(b.until) + ')' : ''}</title><circle r="4.5"/></g>`;
      }
      if (n.kind === 'step') inner += `<rect class="tk-handle" x="${w - 7}" y="0" width="11" height="${BAR_H}"/>`;
      bars += `<g class="${cls.join(' ')}" data-id="${esc(n.id)}" style="--c:${color}" transform="translate(${g.x0} ${g.cy - BAR_H / 2})"><title>${esc(tipText)}</title>${inner}</g>`;
    }

    const labels = (evH ? `<div class="tk-lane-label tk-ev-label" style="top:${0}px;height:${evH}px"><div><strong>Events</strong><small>${doc.events.length} logged</small></div></div>` : '')
      + lanes.map(lane => {
        const l = lane.l;
        const steps = lane.geoms.filter(g => g.n.kind === 'step');
        const done = steps.filter(g => g.n.state === 'done').length;
        const blocked = steps.filter(g => g.n.state === 'blocked').length;
        const meta = l.state !== 'active' ? `<em>${l.state}</em>` : steps.length ? `${done}/${steps.length} done${blocked ? ` · <b>${blocked} blocked</b>` : ''}` : 'empty';
        return `<div class="tk-lane-label${sel === l.id ? ' tk-sel' : ''}${hit.has(l.id) ? ' tk-hit' : ''} ls-${l.state}" data-id="${esc(l.id)}" style="top:${lane.top}px;height:${lane.h}px;--c:${l.colorHex}" title="${esc(l.title)}${l.note ? '\n' + esc(l.note) : ''}">`
          + `<span class="tk-lane-dot"></span><div><strong>${esc(l.title)}</strong><small>${meta}</small></div></div>`;
      }).join('');

    const defs = `<defs>
      <pattern id="tk-hatch-p" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="3" height="7" class="tk-hatch-line"/></pattern>
      ${['n', 'on', 'bad'].map(k => `<marker id="tk-ar-${k}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path class="tk-ar ${k}" d="M1 1L9 5L1 9z"/></marker>`).join('')}
    </defs>`;

    const keepL = scroll.scrollLeft;
    const keepT = scroll.scrollTop;
    scroll.innerHTML = `<div class="tk-grid" style="width:${labelW + W}px;grid-template-columns:${labelW}px ${W}px;grid-template-rows:${HEAD_H}px ${bodyH}px">`
      + `<div class="tk-corner"><div class="tk-zoom" role="group" aria-label="Zoom">${ZOOMS.map(([w, label, abbr]) => `<button type="button" data-zoom="${w}" aria-pressed="${String(w === dayW)}" title="${label}">${compact ? abbr : label}</button>`).join('')}</div>`
      + `<button type="button" class="tk-to-today" data-today title="Scroll to today" aria-label="Scroll to today"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v18"/><circle cx="12" cy="12" r="3.2"/></svg></button></div>`
      + `<svg class="tk-head" width="${W}" height="${HEAD_H}">${head}</svg>`
      + `<div class="tk-labels" style="height:${bodyH}px">${labels}</div>`
      + `<svg class="tk-svg" width="${W}" height="${bodyH}">${defs}<g>${bg}</g><line class="tk-today" x1="${tx}" x2="${tx}" y1="0" y2="${bodyH}"/><g>${edges}</g><g>${bars}</g><g>${evs}</g></svg>`
      + `</div>`;
    scroll.scrollLeft = keepL;
    scroll.scrollTop = keepT;
    const contentEnd = Math.max(X(finish), ...[...items.values()].map(g => g.xEnd), ...evGeoms.map(g => g.xEnd));
    geo = { X, from, to, dayW, labelW, items, T, start: doc.summary.start, finish, contentEnd };
    return geo;
  }

  function scrollToDay(day, align = 0.3) {
    if (!geo) return;
    const visible = scroll.clientWidth - geo.labelW;
    scroll.scrollLeft = Math.max(0, geo.X(day) - visible * align);
  }
  // First view: the whole plan if it fits, otherwise today a third of the way in.
  function home() {
    if (!geo) return;
    const visible = scroll.clientWidth - geo.labelW;
    const x0 = geo.X(geo.start);
    const xt = geo.X(geo.T);
    if (geo.contentEnd - x0 + geo.dayW <= visible) scroll.scrollLeft = Math.max(0, Math.min(x0 - geo.dayW, geo.contentEnd + 12 - visible));
    else if (xt - (x0 - geo.dayW) < visible - 160) scroll.scrollLeft = Math.max(0, x0 - geo.dayW);
    else scrollToDay(geo.T, 0.35);
  }
  function scrollToItem(id) {
    const g = geo?.items.get(id);
    if (!g) return;
    const visible = scroll.clientWidth - geo.labelW;
    const left = scroll.scrollLeft;
    if (g.x0 < left + 10 || g.x0 > left + visible - 40) scroll.scrollLeft = Math.max(0, g.x0 - visible * 0.25);
    const top = scroll.scrollTop;
    const h = scroll.clientHeight - HEAD_H;
    if (g.cy < top + 20 || g.cy > top + h - 20) scroll.scrollTop = Math.max(0, g.cy - h / 2);
  }

  // --- pointer: select, drag to move, drag the right edge to stretch ------------------------------
  scroll.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    const el = e.target.closest('.tk-item, .tk-ev, .tk-lane-label');
    if (!el || !el.dataset.id) return;
    const id = el.dataset.id;
    const g = geo?.items.get(id);
    if (!el.classList.contains('tk-item') || !g) { drag = { id, el, simple: true, x: e.clientX }; return; }
    const mode = e.target.classList.contains('tk-handle') ? 'resize' : 'move';
    drag = { id, el, g, mode, x: e.clientX, moved: false, dd: 0, transform: el.getAttribute('transform') };
    el.setPointerCapture?.(e.pointerId);
  });
  scroll.addEventListener('pointermove', e => {
    if (!drag || drag.simple) return;
    const dx = e.clientX - drag.x;
    if (!drag.moved && Math.abs(dx) < 4) return;
    if (!drag.moved) { drag.moved = true; drag.el.classList.add('dragging'); }
    const { g, el } = drag;
    const n = g.n;
    const dd = Math.round(dx / geo.dayW);
    drag.dd = dd;
    if (drag.mode === 'move') {
      const [, ty] = /translate\(([^ ]+) ([^)]+)\)/.exec(drag.transform).slice(1);
      const x = (n.kind === 'milestone' ? geo.X(n.s) : g.x0) + dd * geo.dayW;
      el.setAttribute('transform', `translate(${x} ${ty})`);
      tip.textContent = (n.kind === 'milestone' ? short(n.s + dd) : `${short(n.s + dd)} – ${short(n.e - 1 + dd)}`) + (dd ? `  (${dd > 0 ? '+' : ''}${dd} d)` : '');
    } else {
      const len = Math.max(1, n.e - n.s + dd);
      const w = len * geo.dayW;
      el.querySelectorAll('.tk-bar, .tk-hatch').forEach(r => r.setAttribute('width', w));
      el.querySelector('.tk-handle')?.setAttribute('x', w - 7);
      const label = el.querySelector('.tk-label.out');
      if (label) label.setAttribute('x', w + 8);
      tip.textContent = `${short(n.s)} – ${short(n.s + len - 1)} · ${len} d`;
    }
    const r = root.getBoundingClientRect();
    tip.hidden = false;
    tip.style.left = (e.clientX - r.left + 12) + 'px';
    tip.style.top = (e.clientY - r.top - 34) + 'px';
  });
  const end = e => {
    if (!drag) return;
    const d = drag;
    drag = null;
    tip.hidden = true;
    if (d.simple) { if (Math.abs(e.clientX - d.x) < 4 && e.type === 'pointerup') handlers.onSelect(d.id); return; }
    if (!d.moved) { if (e.type === 'pointerup') handlers.onSelect(d.id); return; }
    d.el.classList.remove('dragging');
    if (e.type !== 'pointerup' || !d.dd) { handlers.onRedraw(); return; }
    if (d.mode === 'move') handlers.onShift(d.id, d.dd);
    else handlers.onResize(d.id, Math.max(1, d.g.n.e - d.g.n.s + d.dd));
  };
  scroll.addEventListener('pointerup', end);
  scroll.addEventListener('pointercancel', end);
  scroll.addEventListener('click', e => {
    const z = e.target.closest('[data-zoom]');
    if (z) { handlers.onZoom(+z.dataset.zoom); return; }
    if (e.target.closest('[data-today]')) { scrollToDay(geo.T, 0.35); return; }
    if (!e.target.closest('.tk-item, .tk-ev, .tk-lane-label, .tk-corner') && e.target.closest('.tk-svg')) handlers.onSelect(null);
  });

  return { render, scrollToDay, scrollToItem, home, get geo() { return geo; }, scroll };
}
