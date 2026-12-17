// Floor-plan editor: make a home's 3D model without a scan. Draw rooms as rectangles, drop doors, windows and
// openings on the walls, add stairs and floors, optionally trace over a floor-plan image, then save. Walls are worked
// out from the rooms (see ../plan.js), so the plan stays easy to change.
import { viewerBase } from '../config.js';
import { get, put } from '../api.js';
import { go } from '../main.js';
import { EXTERIORS, FLOORS, MAX_LEVELS, OPENING, ROOM_NAMES, TEMPLATES, area, check, defaultFloor, emptyPlan, levelArea, nearestWall, newLevel, norm, planArea, toHouse, uid, wallsOf } from '../plan.js';
import { clear, confirmDialog, h, icon, modal, toast } from '../ui.js';
import { Viewer, viewerBar } from '../viewer.js';

const SVGNS = 'http://www.w3.org/2000/svg';
const GRID = 0.25;            // snap step, feet (3 inches)
const SNAP_PX = 9;            // snap to other rooms' edges within this many screen pixels
const MIN_ROOM = 2;
const FLOOR_FILL = { oak: '#ecdcc0', vinyl: '#e6dcc6', slate: '#d5d8dc', bathTile: '#e3ecef', carpet: '#e3e0da', charcoal: '#d6d6d4' };
const TOOLS = [
  ['select', 'Select', 'M5 3l13 8-6 1.5L9 19z'],
  ['room', 'Room', 'M4 5h16v14H4z'],
  ['door', 'Door', 'M5 20V4h9v16M14 20a9 9 0 0 0-9-9'],
  ['window', 'Window', 'M3 10h18M3 14h18M3 10v4M21 10v4'],
  ['opening', 'Opening', 'M3 12h5M16 12h5M8 9v6M16 9v6'],
  ['stairs', 'Stairs', 'M4 20h4v-4h4v-4h4V8h4'],
];

// ---------- lengths in feet and inches ----------
export function fmtLen(ft) {
  if (ft == null || !isFinite(ft)) return '';
  let f = Math.floor(ft + 1e-6), i = Math.round((ft - f) * 12);
  if (i === 12) { f++; i = 0; }
  return i ? `${f}' ${i}"` : `${f}'`;
}
export function parseLen(s) {
  if (s == null) return null;
  const t = String(s).trim().toLowerCase().replace(/feet|foot|ft/g, "'").replace(/inches|inch|in/g, '"').replace(/[’′]/g, "'").replace(/[”″]/g, '"');
  if (!t) return null;
  let m = /^(\d+(?:\.\d+)?)\s*'\s*(?:(\d+(?:\.\d+)?)\s*"?)?$/.exec(t);
  if (m) return +m[1] + (m[2] ? +m[2] / 12 : 0);
  m = /^(\d+(?:\.\d+)?)\s*"$/.exec(t);
  if (m) return +m[1] / 12;
  m = /^(\d+)\s+(\d+(?:\.\d+)?)$/.exec(t);
  if (m) return +m[1] + +m[2] / 12;
  m = /^(\d+(?:\.\d+)?)\s*m$/.exec(t);
  if (m) return +m[1] * 3.28084;
  m = /^\d+(?:\.\d+)?$/.exec(t);
  return m ? +t : null;
}

const snapTo = (v, step = GRID) => Math.round(v / step) * step;
const r2 = (v) => Math.round(v * 100) / 100;

function svg(tag, attrs = {}, ...kids) {
  const el = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null && v !== false) el.setAttribute(k, v);
  for (const k of kids.flat()) if (k != null) el.appendChild(typeof k === 'string' ? document.createTextNode(k) : k);
  return el;
}

export async function renderPlanner(root, lid) {
  const [l, saved] = await Promise.all([get('/listings/' + lid), get(`/listings/${lid}/plan`)]);
  if (l.status === 'uploading' || l.status === 'processing') { toast('A scan is being processed for this listing'); go('/listings/' + lid); return; }
  document.title = `Floor plan · ${l.title || l.address} · Walkthru`;

  // images (traced floor plans) live outside the plan while editing, so undo history stays small
  const images = {};
  let P = saved.plan;
  const fresh = !P;
  if (!P) P = emptyPlan();
  for (const L of P.levels) {
    L.rooms = L.rooms || []; L.openings = L.openings || []; L.stairs = L.stairs || [];
    if (L.image && L.image.src) { images[L.id] = L.image.src; delete L.image.src; }
  }
  const S = { li: 0, tool: 'select', sel: null, drag: null, view: null, dirty: false, undo: [], redo: [], mode: '2d', guides: [], calib: null, saving: false };
  const level = () => P.levels[S.li];
  const snapshot = () => JSON.stringify(P);
  const commitFrom = (before) => {
    if (before === snapshot()) return;
    S.undo.push(before); if (S.undo.length > 150) S.undo.shift(); S.redo = []; S.dirty = true; renderSide(); renderHead();
  };
  const mutate = (fn) => { const before = snapshot(); fn(); commitFrom(before); draw(); };
  const restore = (json) => { P = JSON.parse(json); S.li = Math.min(S.li, P.levels.length - 1); if (S.sel && !findSel()) S.sel = null; S.dirty = true; draw(); renderSide(); renderHead(); };
  const undo = () => { if (!S.undo.length) return; S.redo.push(snapshot()); restore(S.undo.pop()); };
  const redo = () => { if (!S.redo.length) return; S.undo.push(snapshot()); restore(S.redo.pop()); };

  // ───────── layout ─────────
  const canvas = svg('svg', { class: 'plan-svg', role: 'application', 'aria-label': 'Floor plan editor' });
  const tools = h('div.seg.plan-tools', { role: 'toolbar', 'aria-label': 'Drawing tools' });
  const zoom = h('div.seg', { role: 'group', 'aria-label': 'Zoom' },
    h('button', { type: 'button', title: 'Zoom out', onclick: () => zoomBy(1 / 1.25) }, '−'),
    h('button', { type: 'button', title: 'Fit the plan', onclick: () => { fit(); draw(); } }, 'Fit'),
    h('button', { type: 'button', title: 'Zoom in', onclick: () => zoomBy(1.25) }, '+'));
  const modeSeg = h('div.seg', { role: 'group', 'aria-label': 'View' });
  const back = h('a.btn.sm.back', { href: `#/listings/${lid}`, title: 'Back to listing' }, icon('back'), h('span', 'Listing'));
  const bar = h('div.vbar', back, modeSeg, tools, zoom);
  const hint = h('div.placing-hint.glass', { hidden: true });
  const stage2d = h('div.plan-stage', canvas);
  const stage3d = h('div.plan-3d', { hidden: true });
  const stage = h('div.stage', stage2d, stage3d, bar, hint);
  const headEl = h('div.side-head'), bodyEl = h('div.side-body'), foot = h('div.side-foot');
  root.append(h('div.studio.planner', stage, h('aside.side', { 'aria-label': 'Floor plan' }, headEl, bodyEl, foot)));

  // ───────── view transform (feet <-> screen px) ─────────
  const size = () => { const r = stage2d.getBoundingClientRect(); return [r.width || 800, r.height || 600]; };
  const toScreen = (x, d) => [(x - S.view.x) * S.view.s, (d - S.view.d) * S.view.s];
  const toFeet = (px, py) => [px / S.view.s + S.view.x, py / S.view.s + S.view.d];
  function fit() {
    const rs = P.levels.flatMap((L) => L.rooms.map((r) => norm(r.rect)));
    const [w, hgt] = size();
    let box = rs.length ? [Math.min(...rs.map((r) => r[0])), Math.min(...rs.map((r) => r[1])), Math.max(...rs.map((r) => r[2])), Math.max(...rs.map((r) => r[3]))] : [0, 0, 30, 24];
    const img = level().image;
    if (!rs.length && img) box = [img.x, img.d, img.x + img.w * img.ftPerPx, img.d + img.h * img.ftPerPx];
    const pad = 3, bw = box[2] - box[0] + pad * 2, bh = box[3] - box[1] + pad * 2;
    // leave room for the toolbar over the top of the canvas
    const top = Math.max(50, bar.getBoundingClientRect().bottom - stage2d.getBoundingClientRect().top);
    const s = Math.max(4, Math.min(60, Math.min(w / bw, (hgt - top - 10) / bh)));
    S.view = { s, x: (box[0] + box[2]) / 2 - w / 2 / s, d: (box[1] + box[3]) / 2 - (hgt + top) / 2 / s };
  }
  function zoomBy(k, cx, cy) {
    const [w, hgt] = size(); cx = cx ?? w / 2; cy = cy ?? hgt / 2;
    const [fx, fd] = toFeet(cx, cy);
    S.view.s = Math.max(3, Math.min(120, S.view.s * k));
    S.view.x = fx - cx / S.view.s; S.view.d = fd - cy / S.view.s;
    draw();
  }

  // ───────── selection helpers ─────────
  const kindList = (k) => (k === 'room' ? level().rooms : k === 'opening' ? level().openings : level().stairs);
  function findSel() { if (!S.sel) return null; return kindList(S.sel.kind).find((o) => o.id === S.sel.id) || null; }
  function select(kind, id) { S.sel = kind ? { kind, id } : null; draw(); renderSide(); }
  function removeSel() {
    const o = findSel(); if (!o) return;
    mutate(() => { const list = kindList(S.sel.kind); list.splice(list.indexOf(o), 1); S.sel = null; });
    renderSide();
  }
  function setTool(t) {
    S.tool = t; S.calib = null;
    [...tools.children].forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.t === t)));
    const tips = {
      room: 'Drag to draw a room. Rooms that touch share a wall.',
      stairs: 'Drag to draw the stairs. They lead up to the floor above.',
      door: 'Tap a wall to add a door.', window: 'Tap a wall to add a window.', opening: 'Tap a wall to open it up.',
      calibrate: 'Drag along a length you know on the image, like a wall with a written measurement.',
      image: 'Drag to line the image up with your rooms.',
    };
    hint.hidden = !tips[t]; hint.textContent = tips[t] || '';
    canvas.dataset.tool = t;
  }
  TOOLS.forEach(([t, label, d]) => tools.appendChild(h('button', { type: 'button', dataset: { t }, title: label, 'aria-pressed': String(t === 'select'), onclick: () => setTool(t) },
    (() => { const s = svg('svg', { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' }, svg('path', { d })); return s; })(),
    h('span', label))));

  // ───────── snapping ─────────
  function edgeCandidates(skipId) {
    const xs = [], ds = [];
    const add = (r) => { r = norm(r); xs.push(r[0], r[2]); ds.push(r[1], r[3]); };
    for (const L of [level(), P.levels[S.li - 1]].filter(Boolean)) {
      for (const r of L.rooms) if (r.id !== skipId) add(r.rect);
      if (L === level()) for (const s of L.stairs) if (s.id !== skipId) add(s.rect);
    }
    return { xs, ds };
  }
  // snap a value to the nearest candidate within the pixel threshold, else to the grid
  function snapVal(v, cands, axis) {
    let best = null;
    for (const c of cands) { const dpx = Math.abs(c - v) * S.view.s; if (dpx <= SNAP_PX && (!best || dpx < best.dpx)) best = { c, dpx }; }
    if (best) { S.guides.push([axis, best.c]); return best.c; }
    return snapTo(v);
  }
  // shift a moving rect so its nearest edge lines up with another room's edge
  function snapShift(vals, cands, axis) {
    let best = null;
    for (const v of vals) for (const c of cands) { const dpx = Math.abs(c - v) * S.view.s; if (dpx <= SNAP_PX && (!best || dpx < best.dpx)) best = { dpx, delta: c - v, c }; }
    if (best) { S.guides.push([axis, best.c]); return best.delta; }
    return snapTo(vals[0]) - vals[0];
  }

  // ───────── drawing ─────────
  function draw() {
    if (S.mode !== '2d') return;
    if (!S.view) fit();
    const [w, hgt] = size();
    canvas.setAttribute('viewBox', `0 0 ${w} ${hgt}`);
    const kids = [];
    const L = level();
    // grid
    const step = S.view.s >= 14 ? 1 : S.view.s >= 6 ? 5 : 10;
    const [fx0, fd0] = toFeet(0, 0), [fx1, fd1] = toFeet(w, hgt);
    let gp = '', gp5 = '';
    for (let x = Math.ceil(fx0 / step) * step; x <= fx1; x += step) { const [px] = toScreen(x, 0); (x % 5 === 0 && step === 1 ? (gp5 += `M${px} 0V${hgt}`) : (gp += `M${px} 0V${hgt}`)); }
    for (let d = Math.ceil(fd0 / step) * step; d <= fd1; d += step) { const [, py] = toScreen(0, d); (d % 5 === 0 && step === 1 ? (gp5 += `M0 ${py}H${w}`) : (gp += `M0 ${py}H${w}`)); }
    kids.push(svg('path', { d: gp, class: 'g1' }), svg('path', { d: gp5, class: 'g5' }));
    // traced image
    if (L.image && images[L.id]) {
      const [ix, iy] = toScreen(L.image.x, L.image.d);
      kids.push(svg('image', { href: images[L.id], x: ix, y: iy, width: L.image.w * L.image.ftPerPx * S.view.s, height: L.image.h * L.image.ftPerPx * S.view.s, opacity: L.image.opacity ?? 0.5, preserveAspectRatio: 'none' }));
    }
    // floor below, as a ghost
    const below = P.levels[S.li - 1];
    if (below) for (const r of below.rooms) { const [x0, d0, x1, d1] = norm(r.rect); const [a, b] = toScreen(x0, d0); kids.push(svg('rect', { x: a, y: b, width: (x1 - x0) * S.view.s, height: (d1 - d0) * S.view.s, class: 'ghost' })); }
    // rooms
    const sel = findSel();
    for (const r of L.rooms) {
      const [x0, d0, x1, d1] = norm(r.rect); const [a, b] = toScreen(x0, d0); const rw = (x1 - x0) * S.view.s, rh = (d1 - d0) * S.view.s;
      kids.push(svg('rect', { x: a, y: b, width: rw, height: rh, fill: FLOOR_FILL[r.floor] || '#eee', class: 'room' + (sel === r ? ' sel' : '') }));
      if (rw > 40 && rh > 24) {
        const cx = a + rw / 2, cy = b + rh / 2, big = rw > 90 && rh > 46;
        let nm = r.name || 'Room';
        const fits = (t) => t.length * 7.4 < rw - 10;
        if (!fits(nm)) nm = nm.split(' ').sort((p, q) => q.length - p.length)[0];
        while (nm.length > 2 && !fits(nm)) nm = nm.slice(0, -2) + '…';
        kids.push(svg('text', { x: cx, y: cy - (big ? 6 : -4), class: 'rname' }, nm));
        if (big) kids.push(svg('text', { x: cx, y: cy + 11, class: 'rdim' }, `${fmtLen(x1 - x0)} × ${fmtLen(d1 - d0)}`));
      }
    }
    // stairs
    for (const s of L.stairs) {
      const [x0, d0, x1, d1] = norm(s.rect); const [a, b] = toScreen(x0, d0); const rw = (x1 - x0) * S.view.s, rh = (d1 - d0) * S.view.s;
      let tr = ''; const n = Math.max(2, Math.round((d1 - d0) / 0.85));
      for (let i = 1; i < n; i++) tr += `M${a} ${b + rh * i / n}h${rw}`;
      const up = s.up === 'front', ay0 = up ? b + rh - 8 : b + 8, ay1 = up ? b + 10 : b + rh - 10, ax = a + rw / 2;
      kids.push(svg('g', { class: 'stairs' + (sel === s ? ' sel' : '') }, svg('rect', { x: a, y: b, width: rw, height: rh }), svg('path', { d: tr, class: 'tread' }),
        svg('path', { d: `M${ax} ${ay0}V${ay1}M${ax - 5} ${ay1 + (up ? 6 : -6)}L${ax} ${ay1}L${ax + 5} ${ay1 + (up ? 6 : -6)}`, class: 'arrow' })));
    }
    // walls
    const walls = wallsOf(L);
    for (const wl of walls) {
      const [a, b] = toScreen(...wl.a), [c, d] = toScreen(...wl.b);
      kids.push(svg('line', { x1: a, y1: b, x2: c, y2: d, class: wl.ext ? 'wall ext' : 'wall', 'stroke-width': Math.max(wl.ext ? 3 : 2, (wl.ext ? 0.6 : 0.35) * S.view.s) }));
    }
    // doors, windows, openings
    for (const o of L.openings) {
      const hit = nearestWall(walls, o.at[0], o.at[1]);
      const isSel = sel === o;
      if (!hit) { const [px, py] = toScreen(...o.at); kids.push(svg('circle', { cx: px, cy: py, r: 6, class: 'loose' + (isSel ? ' sel' : '') })); continue; }
      const wl = hit.wall, len = hit.len, wv = Math.min(o.w, len);
      const s0 = Math.max(0, Math.min(len - wv, hit.s - wv / 2));
      const ux = (wl.b[0] - wl.a[0]) / len, ud = (wl.b[1] - wl.a[1]) / len;
      const p0 = [wl.a[0] + ux * s0, wl.a[1] + ud * s0], p1 = [wl.a[0] + ux * (s0 + wv), wl.a[1] + ud * (s0 + wv)];
      const [a, b] = toScreen(...p0), [c, d] = toScreen(...p1);
      const sw = Math.max(wl.ext ? 3 : 2, (wl.ext ? 0.6 : 0.35) * S.view.s) + 2;
      const g = svg('g', { class: 'op ' + o.type + (isSel ? ' sel' : '') });
      g.appendChild(svg('line', { x1: a, y1: b, x2: c, y2: d, class: 'gap', 'stroke-width': sw }));
      if (o.type === 'window') g.appendChild(svg('line', { x1: a, y1: b, x2: c, y2: d, class: 'glass', 'stroke-width': Math.max(2, sw / 3) }));
      if (o.type === 'door') {
        // leaf swings into the room on the side the click came from (or inward for exterior doors)
        let nx = -ud, nd = ux;
        if (wl.ext) { nx = -wl.out[0]; nd = -wl.out[1]; }
        else if (o.side === -1) { nx = -nx; nd = -nd; }
        const r = wv * S.view.s, [hx, hy] = [a + nx * r, b + nd * r];
        g.appendChild(svg('path', { d: `M${a} ${b}L${hx} ${hy}A${r} ${r} 0 0 ${(ux * nd - ud * nx) > 0 ? 1 : 0} ${c} ${d}`, class: 'swing' }));
      }
      if (o.type === 'opening') g.appendChild(svg('line', { x1: a, y1: b, x2: c, y2: d, class: 'dash', 'stroke-width': 1.5 }));
      kids.push(g);
    }
    // selection outline and handles
    if (sel && (S.sel.kind === 'room' || S.sel.kind === 'stairs')) {
      const [x0, d0, x1, d1] = norm(sel.rect); const [a, b] = toScreen(x0, d0), [c, d] = toScreen(x1, d1);
      kids.push(svg('rect', { x: a, y: b, width: c - a, height: d - b, class: 'selbox' }));
      for (const [hx, hy] of handles(sel)) kids.push(svg('rect', { x: hx - 6, y: hy - 6, width: 12, height: 12, rx: 3, class: 'handle' }));
      // dimensions along the top and left
      kids.push(svg('text', { x: (a + c) / 2, y: b - 9, class: 'dimtxt' }, fmtLen(x1 - x0)), svg('text', { x: a - 9, y: (b + d) / 2, class: 'dimtxt', transform: `rotate(-90 ${a - 9} ${(b + d) / 2})` }, fmtLen(d1 - d0)));
    }
    // rubber band while drawing a room or stairs
    if (S.drag && S.drag.type === 'new') {
      const [x0, d0, x1, d1] = norm(S.drag.rect); const [a, b] = toScreen(x0, d0), [c, d] = toScreen(x1, d1);
      kids.push(svg('rect', { x: a, y: b, width: c - a, height: d - b, class: 'band' }));
      kids.push(svg('text', { x: (a + c) / 2, y: (b + d) / 2 + 4, class: 'dimtxt big' }, `${fmtLen(x1 - x0)} × ${fmtLen(d1 - d0)}`));
    }
    // calibration line
    if (S.calib) { const [a, b] = toScreen(...S.calib.a), [c, d] = toScreen(...S.calib.b); kids.push(svg('line', { x1: a, y1: b, x2: c, y2: d, class: 'calib' })); }
    // snap guides
    for (const [axis, v] of S.guides) {
      if (axis === 'x') { const [px] = toScreen(v, 0); kids.push(svg('line', { x1: px, y1: 0, x2: px, y2: hgt, class: 'guide' })); }
      else { const [, py] = toScreen(0, v); kids.push(svg('line', { x1: 0, y1: py, x2: w, y2: py, class: 'guide' })); }
    }
    canvas.replaceChildren(...kids);
  }
  function handles(o) {
    const [x0, d0, x1, d1] = norm(o.rect); const [a, b] = toScreen(x0, d0), [c, d] = toScreen(x1, d1), mx = (a + c) / 2, my = (b + d) / 2;
    return [[a, b, 'nw'], [mx, b, 'n'], [c, b, 'ne'], [c, my, 'e'], [c, d, 'se'], [mx, d, 's'], [a, d, 'sw'], [a, my, 'w']];
  }

  // ───────── pointer input ─────────
  const pointers = new Map();
  let pinch = null;
  const local = (e) => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  canvas.addEventListener('pointerdown', (e) => {
    if (e.button > 0) return;
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, local(e));
    if (pointers.size === 2) {
      // second finger: pinch zoom / two-finger pan, and drop whatever the first finger started
      if (S.drag && S.drag.before) restore(S.drag.before);
      S.drag = null;
      const [p, q] = [...pointers.values()];
      pinch = { dist: Math.hypot(p[0] - q[0], p[1] - q[1]), mid: [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2], view: { ...S.view } };
      return;
    }
    if (pointers.size > 2) return;
    const [px, py] = local(e), [fx, fd] = toFeet(px, py);
    S.guides = [];
    const L = level();
    if (S.tool === 'room' || S.tool === 'stairs') {
      const { xs, ds } = edgeCandidates();
      const x = snapVal(fx, xs, 'x'), d = snapVal(fd, ds, 'd');
      S.drag = { type: 'new', kind: S.tool, rect: [x, d, x, d] };
    } else if (S.tool === 'door' || S.tool === 'window' || S.tool === 'opening') {
      const hit = nearestWall(wallsOf(L), fx, fd, Math.max(1.5, 14 / S.view.s));
      if (!hit) { toast('Tap on a wall. Draw rooms first: their edges become walls.'); return; }
      const o = { id: uid('o'), type: S.tool, at: hit.point.map((v) => r2(snapTo(v, 0.25))), w: OPENING[S.tool].w };
      if (S.tool === 'door' && !hit.wall.ext) { const ux = hit.wall.b[0] - hit.wall.a[0], ud = hit.wall.b[1] - hit.wall.a[1]; o.side = ((fx - hit.point[0]) * -ud + (fd - hit.point[1]) * ux) >= 0 ? 1 : -1; }
      mutate(() => L.openings.push(o));
      select('opening', o.id);
      S.drag = { type: 'opening', id: o.id, before: null };
    } else if (S.tool === 'calibrate') {
      S.calib = { a: [fx, fd], b: [fx, fd] }; S.drag = { type: 'calib' };
    } else if (S.tool === 'image') {
      if (!L.image) return;
      S.drag = { type: 'image', start: [fx, fd], orig: [L.image.x, L.image.d], before: snapshot() };
    } else {
      // select tool: handles of the selection, then openings, stairs, rooms; empty space pans
      const sel = findSel();
      if (sel && sel.rect) {
        const hnd = handles(sel).find(([hx, hy]) => Math.abs(hx - px) <= 11 && Math.abs(hy - py) <= 11);
        if (hnd) { S.drag = { type: 'resize', edge: hnd[2], id: sel.id, before: snapshot() }; return; }
      }
      const walls = wallsOf(L);
      const op = L.openings.find((o) => { const hit = nearestWall(walls, o.at[0], o.at[1]); const c = hit ? hit.point : o.at; return Math.hypot(c[0] - fx, c[1] - fd) * S.view.s < Math.max(12, o.w * S.view.s / 2); });
      if (op) { select('opening', op.id); S.drag = { type: 'opening', id: op.id, before: snapshot() }; return; }
      const inside = (r) => { const [x0, d0, x1, d1] = norm(r.rect); return fx >= x0 && fx <= x1 && fd >= d0 && fd <= d1; };
      const st = L.stairs.find(inside);
      if (st) { select('stairs', st.id); S.drag = { type: 'move', kind: 'stairs', id: st.id, start: [fx, fd], orig: norm(st.rect), before: snapshot() }; return; }
      const rm = L.rooms.filter(inside).sort((p, q) => area(norm(p.rect)) - area(norm(q.rect)))[0];
      if (rm) { select('room', rm.id); S.drag = { type: 'move', kind: 'room', id: rm.id, start: [fx, fd], orig: norm(rm.rect), before: snapshot() }; return; }
      S.drag = { type: 'pan', start: [px, py], view: { ...S.view }, moved: false };
    }
    draw();
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!pointers.has(e.pointerId)) {
      // hover cursor over handles
      const sel = findSel(); if (!sel || !sel.rect || S.tool !== 'select') return;
      const [px, py] = local(e); const hnd = handles(sel).find(([hx, hy]) => Math.abs(hx - px) <= 11 && Math.abs(hy - py) <= 11);
      canvas.style.cursor = hnd ? ({ n: 'ns', s: 'ns', e: 'ew', w: 'ew', nw: 'nwse', se: 'nwse', ne: 'nesw', sw: 'nesw' })[hnd[2]] + '-resize' : '';
      return;
    }
    pointers.set(e.pointerId, local(e));
    if (pinch && pointers.size >= 2) {
      const [p, q] = [...pointers.values()];
      const dist = Math.hypot(p[0] - q[0], p[1] - q[1]), mid = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
      const s = Math.max(3, Math.min(120, pinch.view.s * dist / pinch.dist));
      const fx = pinch.mid[0] / pinch.view.s + pinch.view.x, fd = pinch.mid[1] / pinch.view.s + pinch.view.d;
      S.view = { s, x: fx - mid[0] / s, d: fd - mid[1] / s };
      draw(); return;
    }
    const D = S.drag; if (!D) return;
    const [px, py] = local(e), [fx, fd] = toFeet(px, py);
    S.guides = [];
    const L = level();
    if (D.type === 'pan') {
      if (Math.hypot(px - D.start[0], py - D.start[1]) > 3) D.moved = true;
      S.view.x = D.view.x - (px - D.start[0]) / S.view.s; S.view.d = D.view.d - (py - D.start[1]) / S.view.s;
    } else if (D.type === 'new') {
      const { xs, ds } = edgeCandidates();
      D.rect[2] = snapVal(fx, xs, 'x'); D.rect[3] = snapVal(fd, ds, 'd');
    } else if (D.type === 'move') {
      const o = kindList(D.kind).find((r) => r.id === D.id); if (!o) return;
      const { xs, ds } = edgeCandidates(D.id);
      const r = D.orig, dx0 = fx - D.start[0], dd0 = fd - D.start[1];
      const nx = [r[0] + dx0, r[2] + dx0], nd = [r[1] + dd0, r[3] + dd0];
      const sx = snapShift(nx, xs, 'x'), sd = snapShift(nd, ds, 'd');
      o.rect = [nx[0] + sx, nd[0] + sd, nx[1] + sx, nd[1] + sd].map(r2);
      if (D.kind === 'room') moveOpeningsWith(D, o);
    } else if (D.type === 'resize') {
      const o = kindList(S.sel.kind).find((r) => r.id === D.id); if (!o) return;
      const { xs, ds } = edgeCandidates(D.id);
      const r = norm(o.rect);
      if (D.edge.includes('w')) r[0] = Math.min(snapVal(fx, xs, 'x'), r[2] - MIN_ROOM);
      if (D.edge.includes('e')) r[2] = Math.max(snapVal(fx, xs, 'x'), r[0] + MIN_ROOM);
      if (D.edge.includes('n')) r[1] = Math.min(snapVal(fd, ds, 'd'), r[3] - MIN_ROOM);
      if (D.edge.includes('s')) r[3] = Math.max(snapVal(fd, ds, 'd'), r[1] + MIN_ROOM);
      o.rect = r.map(r2);
    } else if (D.type === 'opening') {
      const o = L.openings.find((x) => x.id === D.id); if (!o) return;
      const others = { ...L, openings: [] };
      const hit = nearestWall(wallsOf(others), fx, fd, Math.max(2, 30 / S.view.s));
      o.at = hit ? hit.point.map((v) => r2(snapTo(v, 0.25))) : [r2(fx), r2(fd)];
      if (D.before === null) D.before = undefined; // created by this press: already in history
    } else if (D.type === 'calib') {
      S.calib.b = [fx, fd];
    } else if (D.type === 'image') {
      L.image.x = r2(D.orig[0] + fx - D.start[0]); L.image.d = r2(D.orig[1] + fd - D.start[1]);
    }
    draw();
  });
  const end = async (e) => {
    pointers.delete(e.pointerId);
    if (pinch) { if (pointers.size < 2) pinch = null; return; }
    const D = S.drag; S.drag = null; S.guides = [];
    if (!D) return;
    const L = level();
    if (D.type === 'pan') { if (!D.moved && S.sel) select(null); }
    else if (D.type === 'new') {
      const r = norm(D.rect);
      if (r[2] - r[0] >= MIN_ROOM && r[3] - r[1] >= MIN_ROOM) {
        if (D.kind === 'room') {
          const used = new Set(L.rooms.map((x) => x.name));
          const name = ROOM_NAMES.find((n) => !used.has(n)) || 'Room';
          const room = { id: uid('r'), name, rect: r.map(r2), floor: defaultFloor(name) };
          mutate(() => L.rooms.push(room));
          select('room', room.id);
          setTimeout(() => { const i = bodyEl.querySelector('input[name="rname"]'); if (i && matchMedia('(pointer: fine)').matches) { i.focus(); i.select(); } }, 30);
        } else {
          const st = { id: uid('s'), rect: r.map(r2), up: 'rear' };
          if (r[2] - r[0] > r[3] - r[1]) toast('Stairs run front to back. Make them longer than they are wide.');
          mutate(() => L.stairs.push(st));
          select('stairs', st.id);
        }
      } else if (Math.abs(r[2] - r[0]) + Math.abs(r[3] - r[1]) > 0.2) toast('Too small: rooms need to be at least 2 ft each way');
    } else if (D.type === 'calib') {
      const len = Math.hypot(S.calib.b[0] - S.calib.a[0], S.calib.b[1] - S.calib.a[1]);
      if (len * S.view.s < 20 || !L.image) { S.calib = null; draw(); return; }
      const input = h('input', { name: 'len', required: true, placeholder: `e.g. 12' 6"`, autocomplete: 'off' });
      const ok = await modal('How long is that line?', [h('label.field', 'Real length', input), h('p.small.muted', 'Type it the way the plan shows it, like 12\' 6" or 3.8 m. The image is scaled to match.')],
        [{ label: 'Cancel', value: null }, { label: 'Set scale', primary: true, value: true }]);
      const real = ok ? parseLen(input.value) : null;
      if (real && real > 0.5) {
        const k = real / len, a = S.calib.a;
        mutate(() => { const im = L.image; im.ftPerPx *= k; im.x = r2(a[0] - (a[0] - im.x) * k); im.d = r2(a[1] - (a[1] - im.d) * k); });
        toast('Scale set. Now draw rooms over the image.');
        setTool('room');
      } else if (ok) toast('Could not read that length', { error: true });
      S.calib = null;
    } else if (D.before !== undefined && D.before !== null) commitFrom(D.before);
    else if (D.type === 'opening') { S.dirty = true; renderHead(); }
    draw(); renderSide();
  };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
  canvas.addEventListener('wheel', (e) => { e.preventDefault(); const [px, py] = local(e); zoomBy(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0022)), px, py); }, { passive: false });

  // when a room moves, the doors and windows on its edges move with it
  function moveOpeningsWith(D, room) {
    const L = level();
    if (!D.carry) {
      const [x0, d0, x1, d1] = D.orig;
      const others = L.rooms.filter((r) => r.id !== room.id).map((r) => norm(r.rect));
      const onEdge = (o) => { const [x, d] = o.at; const nearX = Math.abs(x - x0) < 0.3 || Math.abs(x - x1) < 0.3, nearD = Math.abs(d - d0) < 0.3 || Math.abs(d - d1) < 0.3;
        return (nearX && d >= d0 - 0.3 && d <= d1 + 0.3) || (nearD && x >= x0 - 0.3 && x <= x1 + 0.3); };
      // only carry openings that are not shared with a neighbour's wall
      const shared = (o) => others.some((r) => o.at[0] >= r[0] - 0.3 && o.at[0] <= r[2] + 0.3 && o.at[1] >= r[1] - 0.3 && o.at[1] <= r[3] + 0.3);
      D.carry = L.openings.filter((o) => onEdge(o) && !shared(o)).map((o) => [o, o.at.slice()]);
    }
    const dx = room.rect[0] - D.orig[0], dd = room.rect[1] - D.orig[1];
    for (const [o, at] of D.carry) o.at = [r2(at[0] + dx), r2(at[1] + dd)];
  }

  // keyboard
  const onKey = (e) => {
    if (S.mode !== '2d' || e.target.closest('input, textarea, select') || document.querySelector('.modal-back')) return;
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
    if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }
    if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); save(); return; }
    if (mod && e.key.toLowerCase() === 'd' && S.sel && S.sel.kind === 'room') { e.preventDefault(); duplicateRoom(); return; }
    if (e.key === 'Delete' || e.key === 'Backspace') { if (S.sel) { e.preventDefault(); removeSel(); } return; }
    if (e.key === 'Escape') { if (S.tool !== 'select') setTool('select'); else select(null); return; }
    const keys = { v: 'select', r: 'room', d: 'door', w: 'window', o: 'opening', s: 'stairs' };
    if (!mod && keys[e.key.toLowerCase()]) { setTool(keys[e.key.toLowerCase()]); return; }
    const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const sel = findSel();
    if (arrows[e.key] && sel) {
      e.preventDefault();
      const k = e.shiftKey ? 1 : GRID, [dx, dd] = arrows[e.key];
      mutate(() => { if (sel.rect) sel.rect = norm(sel.rect).map((v, i) => r2(v + (i % 2 ? dd : dx) * k)); else sel.at = [r2(sel.at[0] + dx * k), r2(sel.at[1] + dd * k)]; });
    }
  };
  document.addEventListener('keydown', onKey);
  const onResize = () => draw();
  window.addEventListener('resize', onResize);
  const onLeave = (e) => { if (S.dirty) { e.preventDefault(); e.returnValue = ''; } };
  window.addEventListener('beforeunload', onLeave);

  function duplicateRoom() {
    const r = findSel(); if (!r || !r.rect) return;
    const [x0, d0, x1, d1] = norm(r.rect), w = x1 - x0;
    const copy = { ...JSON.parse(JSON.stringify(r)), id: uid(S.sel.kind === 'room' ? 'r' : 's'), rect: [x1, d0, x1 + w, d1].map(r2) };
    mutate(() => kindList(S.sel.kind).push(copy));
    select(S.sel.kind, copy.id);
  }

  // ───────── side panel ─────────
  const lenInput = (value, onset, label) => {
    const i = h('input', { value: fmtLen(value), inputmode: 'decimal', 'aria-label': label, autocomplete: 'off' });
    const apply = () => { const v = parseLen(i.value); if (v == null || v <= 0) { i.value = fmtLen(value); return; } onset(v); };
    i.addEventListener('change', apply); i.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); i.blur(); } });
    return i;
  };
  function renderHead() {
    const total = Math.round(planArea(P));
    const status = S.saving ? 'Saving…' : S.dirty ? 'Unsaved changes' : fresh && !S.undo.length ? 'New plan' : 'All changes saved';
    clear(headEl,
      h('div.row', h('div.grow', h('div', { style: { fontWeight: 700 } }, 'Floor plan'), h('div.tiny.muted', `${total.toLocaleString()} sq ft · `, status)),
        h('button.btn.sm.ghost.icon', { type: 'button', title: 'Undo (Ctrl+Z)', 'aria-label': 'Undo', disabled: !S.undo.length, onclick: undo }, icon('rotate')),
        h('button.btn.sm.ghost.icon', { type: 'button', title: 'Redo', 'aria-label': 'Redo', disabled: !S.redo.length, onclick: redo, style: { transform: 'scaleX(-1)' } }, icon('rotate'))),
      h('div.chips.levels', { role: 'tablist', 'aria-label': 'Floors' },
        P.levels.map((L, i) => h('button.chip', { type: 'button', role: 'tab', 'aria-selected': String(i === S.li), 'aria-pressed': String(i === S.li), onclick: () => { S.li = i; S.sel = null; if (S.tool === 'image' || S.tool === 'calibrate') setTool('select'); draw(); renderAll(); } }, L.name)),
        P.levels.length < MAX_LEVELS ? h('button.chip', { type: 'button', title: 'Add a floor above', onclick: addLevel }, '+ Floor') : null));
  }
  function addLevel() {
    const i = P.levels.length, below = P.levels[i - 1];
    mutate(() => {
      const L = newLevel(i);
      // start the new floor with the outline of the one below, as one big room to split up
      const rs = below.rooms.map((r) => norm(r.rect));
      if (rs.length) L.rooms = [{ id: uid('r'), name: 'Hall', rect: [Math.min(...rs.map((r) => r[0])), Math.min(...rs.map((r) => r[1])), Math.max(...rs.map((r) => r[2])), Math.max(...rs.map((r) => r[3]))], floor: 'oak' }];
      P.levels.push(L);
    });
    S.li = i; S.sel = null; draw(); renderAll();
    toast(`${level().name} added, the size of the floor below. Resize it and draw rooms inside.`);
  }
  function renderSide() {
    const L = level(), o = findSel();
    const parts = [];
    if (o && S.sel.kind === 'room') {
      const r = norm(o.rect);
      const nameIn = h('input', { name: 'rname', value: o.name, maxlength: 60, list: 'room-names', autocomplete: 'off', 'aria-label': 'Room name' });
      nameIn.addEventListener('change', () => mutate(() => { o.name = nameIn.value.trim() || 'Room'; if (!S.floorTouched) o.floor = defaultFloor(o.name); }));
      parts.push(h('div.pad.stack',
        h('div.row', h('h3.grow', 'Room'), h('button.btn.sm.ghost', { type: 'button', onclick: duplicateRoom, title: 'Duplicate (Ctrl+D)' }, icon('copy'), 'Duplicate'), h('button.btn.sm.ghost.danger', { type: 'button', onclick: removeSel }, icon('trash'), 'Delete')),
        h('label.field', 'Name', nameIn, h('datalist#room-names', ROOM_NAMES.map((n) => h('option', { value: n })))),
        h('div.grid2',
          h('label.field', 'Width (left to right)', lenInput(r[2] - r[0], (v) => mutate(() => { o.rect = [r[0], r[1], r2(r[0] + v), r[3]]; }), 'Width')),
          h('label.field', 'Depth (front to back)', lenInput(r[3] - r[1], (v) => mutate(() => { o.rect = [r[0], r[1], r[2], r2(r[1] + v)]; }), 'Depth'))),
        h('label.field', 'Floor', h('select', { onchange: (e) => { S.floorTouched = true; mutate(() => { o.floor = e.target.value; }); } }, FLOORS.map(([v, label]) => h('option', { value: v, selected: v === o.floor }, label)))),
        h('p.tiny.muted', `${Math.round(area(r))} sq ft. Drag the room to move it, or the square handles to resize. Edges snap to other rooms so they share a wall.`)));
    } else if (o && S.sel.kind === 'opening') {
      const label = OPENING[o.type].label;
      parts.push(h('div.pad.stack',
        h('div.row', h('h3.grow', label), h('button.btn.sm.ghost.danger', { type: 'button', onclick: removeSel }, icon('trash'), 'Delete')),
        h('label.field', 'Type', h('select', { onchange: (e) => mutate(() => { o.type = e.target.value; o.w = OPENING[o.type].w; renderSide(); }) },
          Object.entries(OPENING).map(([k, v]) => h('option', { value: k, selected: k === o.type }, v.label)))),
        h('label.field', 'Width', lenInput(o.w, (v) => mutate(() => { o.w = r2(Math.max(1, Math.min(40, v))); }), 'Width')),
        o.type === 'opening' ? h('label.check', h('input', { type: 'checkbox', checked: !!o.full, onchange: (e) => mutate(() => { o.full = e.target.checked; }) }), 'Full height (no wall above)') : null,
        o.type === 'door' ? h('button.btn.sm', { type: 'button', onclick: () => mutate(() => { o.side = o.side === -1 ? 1 : -1; }) }, 'Flip the swing') : null,
        h('p.tiny.muted', 'Drag it along the walls to move it. It sits on the nearest wall.')));
    } else if (o && S.sel.kind === 'stairs') {
      const r = norm(o.rect);
      const next = P.levels[S.li + 1];
      parts.push(h('div.pad.stack',
        h('div.row', h('h3.grow', 'Stairs'), h('button.btn.sm.ghost.danger', { type: 'button', onclick: removeSel }, icon('trash'), 'Delete')),
        h('label.field', 'Going up toward', h('select', { onchange: (e) => mutate(() => { o.up = e.target.value; }) },
          h('option', { value: 'rear', selected: o.up !== 'front' }, 'The back'), h('option', { value: 'front', selected: o.up === 'front' }, 'The front'))),
        h('div.grid2',
          h('label.field', 'Width', lenInput(r[2] - r[0], (v) => mutate(() => { o.rect = [r[0], r[1], r2(r[0] + v), r[3]]; }), 'Width')),
          h('label.field', 'Length', lenInput(r[3] - r[1], (v) => mutate(() => { o.rect = [r[0], r[1], r[2], r2(r[1] + v)]; }), 'Length'))),
        next ? h('p.tiny.muted', `Leads up to the ${next.name.toLowerCase()}, with an opening cut in its floor. A straight run needs about 10 to 12 ft for a 9 ft ceiling.`)
          : h('div.notice', 'There is no floor above yet. ', h('button.btn.sm', { type: 'button', onclick: addLevel }, 'Add a floor'))));
    } else {
      // the floor: rooms, height, exterior, tracing image
      const nameIn = h('input', { value: L.name, maxlength: 40, 'aria-label': 'Floor name' });
      nameIn.addEventListener('change', () => mutate(() => { L.name = nameIn.value.trim() || L.name; renderHead(); }));
      parts.push(h('div.pad.stack',
        h('div.row', h('h3.grow', L.name), P.levels.length > 1 ? h('button.btn.sm.ghost.danger', { type: 'button', onclick: async () => {
          if (!await confirmDialog(`Delete the ${L.name.toLowerCase()}?`, 'Its rooms, doors, windows and stairs go too. You can undo this.')) return;
          mutate(() => { P.levels.splice(S.li, 1); S.li = Math.max(0, S.li - 1); S.sel = null; }); renderAll();
        } }, icon('trash'), 'Delete floor') : null),
        h('div.grid2', h('label.field', 'Name', nameIn),
          h('label.field', 'Ceiling height', lenInput(L.h, (v) => mutate(() => { L.h = r2(Math.max(6.5, Math.min(14, v))); }), 'Ceiling height'))),
        L.rooms.length ? h('div.rooms-list', L.rooms.map((r) => h('button', { type: 'button', onclick: () => select('room', r.id) }, r.name))) : null,
        h('p.tiny.muted', L.rooms.length ? `${L.rooms.length} rooms, ${Math.round(levelArea(L))} sq ft. Tap a room to edit it.` : 'Pick Room in the toolbar and drag to draw the first room. Rooms that touch share a wall; edges with nothing beside them become outside walls.')));
      parts.push(imageCard(L));
      parts.push(h('div.pad.stack', { style: { borderTop: '1px solid var(--line)' } },
        h('h3', 'Outside'),
        h('div.grid2',
          h('label.field', 'Exterior', h('select', { onchange: (e) => mutate(() => { P.exterior = e.target.value; renderSide(); }) }, EXTERIORS.map(([v, label]) => h('option', { value: v, selected: v === P.exterior }, label)))),
          P.exterior === 'siding' ? h('label.field', 'Siding colour', h('input', { type: 'color', value: P.sidingColor || '#9fae8c', onchange: (e) => mutate(() => { P.sidingColor = e.target.value; }) })) : h('div'))));
      parts.push(h('div.pad.tiny.muted', { style: { borderTop: '1px solid var(--line)' } },
        h('b', 'Shortcuts: '), 'V select, R room, D door, W window, O opening, S stairs, arrows nudge, Delete removes, Ctrl+Z undo, Ctrl+D duplicate. Scroll or pinch to zoom, drag empty space to pan.'));
    }
    clear(bodyEl, parts);
    renderFoot();
  }
  function imageCard(L) {
    const file = h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: async () => {
      const f = file.files[0]; if (!f) return;
      try {
        const { src, w, hh } = await shrinkImage(f, 1800);
        images[L.id] = src;
        const rs = L.rooms.map((r) => norm(r.rect));
        const span = rs.length ? Math.max(...rs.map((r) => r[2])) - Math.min(...rs.map((r) => r[0])) : 40;
        mutate(() => { L.image = { w, h: hh, ftPerPx: r2(span / w * 1000) / 1000 || 0.02, x: 0, d: 0, opacity: 0.5 }; });
        fit(); draw(); renderSide();
        toast('Image added. Set its scale next: drag along a length you know.');
        setTool('calibrate');
      } catch (e) { toast('Could not read that image', { error: true }); }
    } });
    const has = L.image && images[L.id];
    return h('div.pad.stack', { style: { borderTop: '1px solid var(--line)' } },
      h('h3', 'Trace a floor plan'),
      has ? [
        h('label.field', 'Image strength', h('input', { type: 'range', min: 0.1, max: 1, step: 0.05, value: L.image.opacity ?? 0.5, oninput: (e) => { L.image.opacity = +e.target.value; S.dirty = true; draw(); }, onchange: () => renderHead() })),
        h('div.row.wrap',
          h('button.btn.sm', { type: 'button', onclick: () => setTool('calibrate') }, 'Set scale'),
          h('button.btn.sm', { type: 'button', onclick: () => setTool('image') }, 'Move image'),
          h('button.btn.sm.ghost.danger', { type: 'button', onclick: () => mutate(() => { delete L.image; delete images[L.id]; renderSide(); }) }, 'Remove'))]
        : [h('p.tiny.muted', 'Have the listing\'s floor plan? Add it as a picture, set its scale with one known length, and draw the rooms over it.'),
          h('div', h('button.btn.sm', { type: 'button', onclick: () => file.click() }, icon('plus'), 'Add floor-plan image'))],
      file);
  }
  function renderFoot() {
    const warns = check(P);
    clear(foot,
      h('div.grow.tiny', warns.length ? h('span', { style: { color: '#a5662c' }, title: warns.join('\n') }, `⚠ ${warns[0]}${warns.length > 1 ? ` (+${warns.length - 1} more)` : ''}`) : h('span.muted', 'Ready to save')),
      h('button.btn.sm', { type: 'button', onclick: () => setMode(S.mode === '3d' ? '2d' : '3d') }, icon('cube'), S.mode === '3d' ? 'Back to plan' : 'Preview 3D'),
      h('button.btn.sm.primary', { type: 'button', disabled: S.saving, onclick: save }, S.saving ? 'Saving…' : 'Save'));
  }
  function renderAll() { renderHead(); renderSide(); }

  // ───────── 2D / 3D ─────────
  let viewer = null;
  function setMode(m) {
    S.mode = m;
    [...modeSeg.children].forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.m === m)));
    stage2d.hidden = m !== '2d'; stage3d.hidden = m !== '3d';
    tools.hidden = zoom.hidden = m !== '2d';
    hint.hidden = m !== '2d' || !hint.textContent;
    if (viewer) { viewer.destroy(); viewer = null; clear(stage3d); }
    if (m === '3d') {
      if (!P.levels.some((L) => L.rooms.length)) { toast('Draw a room first'); setMode('2d'); return; }
      viewer = new Viewer(viewerBase(lid), toHouse(P, l.title || l.address), { furnish: 'mine' });
      const vb = viewerBar(viewer);
      viewer.on('ready', () => { viewer.send('setMode', { mode: 'orbit' }); vb.setMode('orbit'); });
      stage3d.append(viewer.frame, h('div.vbar3d', vb));
    } else draw();
    renderFoot();
  }
  [['2d', 'Plan'], ['3d', '3D']].forEach(([m, label]) => modeSeg.appendChild(h('button', { type: 'button', dataset: { m }, 'aria-pressed': String(m === '2d'), onclick: () => setMode(m) }, label)));

  // ───────── save ─────────
  async function save() {
    if (S.saving) return;
    if (!P.levels.some((L) => L.rooms.length)) { toast('Draw at least one room before saving', { error: true }); return; }
    if (l.status === 'ready' && fresh && !l._confirmed) {
      if (!await confirmDialog('Replace the 3D model?', 'This listing already has a 3D model. Saving the drawn plan replaces it. Designs and their items stay.', 'Replace')) return;
      l._confirmed = true;
    }
    S.saving = true; renderHead(); renderFoot();
    try {
      const plan = JSON.parse(snapshot());
      for (const L of plan.levels) if (L.image && images[L.id]) L.image.src = images[L.id];
      const house = toHouse(P, l.title || l.address);
      const out = await put(`/listings/${lid}/plan`, { plan, house, sqft: Math.round(planArea(P)) });
      Object.assign(l, out);
      S.dirty = false;
      toast('Floor plan saved. The 3D tour is updated.', { action: { label: 'Open design studio', fn: () => go(`/listings/${lid}/studio`) } });
    } catch (e) { toast('Could not save: ' + e.message, { error: true }); }
    finally { S.saving = false; renderHead(); renderFoot(); }
  }

  // ───────── start ─────────
  setTool('select');
  renderAll();
  requestAnimationFrame(() => { fit(); draw(); });
  if (fresh) startDialog();

  async function startDialog() {
    let pick = null;
    const opts = TEMPLATES.map((t) => h('button.tpl', { type: 'button', onclick: () => { pick = t; done(true); } },
      tplPreview(t.make()), h('div', h('b', t.name), h('div.tiny.muted', t.note))));
    let done;
    const p = new Promise((r) => { done = r; });
    const shown = modal('Draw the floor plan', [h('p.small.muted', 'Start from a template and change it to match the home, or from a blank page. You can trace over the listing\'s floor plan image too.'), h('div.tpls', opts)], [{ label: 'Blank page', value: 'blank' }]);
    const v = await Promise.race([shown, p]);
    document.querySelectorAll('.modal-back').forEach((m) => m.remove());
    if (pick && pick.id !== 'blank') { P = pick.make(); S.li = 0; S.dirty = true; S.undo = []; fit(); draw(); renderAll(); }
    else if (v !== true) setTool('room');
  }
  function tplPreview(plan) {
    const rs = plan.levels[0].rooms.map((r) => norm(r.rect));
    if (!rs.length) return svg('svg', { viewBox: '0 0 60 44', class: 'tpl-svg' }, svg('rect', { x: 6, y: 6, width: 48, height: 32, class: 'blank' }));
    const x0 = Math.min(...rs.map((r) => r[0])), d0 = Math.min(...rs.map((r) => r[1])), x1 = Math.max(...rs.map((r) => r[2])), d1 = Math.max(...rs.map((r) => r[3]));
    const k = Math.min(52 / (x1 - x0), 36 / (d1 - d0));
    return svg('svg', { viewBox: '0 0 60 44', class: 'tpl-svg' }, plan.levels[0].rooms.map((r) => { const q = norm(r.rect); return svg('rect', { x: 4 + (q[0] - x0) * k, y: 4 + (q[1] - d0) * k, width: (q[2] - q[0]) * k, height: (q[3] - q[1]) * k, fill: FLOOR_FILL[r.floor] }); }));
  }

  return () => {
    document.removeEventListener('keydown', onKey);
    window.removeEventListener('resize', onResize);
    window.removeEventListener('beforeunload', onLeave);
    if (viewer) viewer.destroy();
  };
}

// Downscale a picture so it fits in the saved plan
function shrinkImage(file, max) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      const w = Math.round(img.naturalWidth * k), hh = Math.round(img.naturalHeight * k);
      const c = document.createElement('canvas'); c.width = w; c.height = hh;
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, w, hh); g.drawImage(img, 0, 0, w, hh);
      URL.revokeObjectURL(url);
      resolve({ src: c.toDataURL('image/jpeg', 0.82), w, hh });
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('bad image')); };
    img.src = url;
  });
}
