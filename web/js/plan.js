// Floor plans drawn in the browser, and their conversion to the 3D house model the viewer shows.
//
// A plan is simple, editable data (feet; x runs left to right as seen from the street, d runs front to back):
//   { version: 1, exterior: 'exterior' | 'brickRed' | 'siding', sidingColor: '#9fae8c',
//     levels: [{ id, name, h,                                   // h = ceiling height
//       rooms: [{ id, name, rect: [x0, d0, x1, d1], floor }],
//       openings: [{ id, type: 'door' | 'window' | 'opening', at: [x, d], w, full? }],
//       stairs: [{ id, rect: [x0, d0, x1, d1], up: 'rear' | 'front' }],
//       image?: { src, ftPerPx, x, d, opacity } }] }
// Walls are not stored: they are worked out from the room rectangles, so rooms that touch share a wall and
// edges with a room on one side only become exterior walls. Doors and windows snap to the nearest wall.

export const MAX_LEVELS = 3;
export const LEVEL_NAMES = ['Main floor', 'Second floor', 'Third floor'];
const LEVEL_IDS = ['main', 'second', 'third'];
export const FLOORS = [['oak', 'Oak'], ['vinyl', 'Vinyl plank'], ['slate', 'Slate tile'], ['bathTile', 'Bathroom tile'], ['carpet', 'Carpet'], ['charcoal', 'Concrete']];
export const EXTERIORS = [['exterior', 'Grey brick'], ['brickRed', 'Red brick'], ['siding', 'Siding']];
export const ROOM_NAMES = ['Living room', 'Kitchen', 'Dining room', 'Bedroom', 'Primary bedroom', 'Bathroom', 'Powder room', 'Entry', 'Hall', 'Office', 'Family room', 'Laundry', 'Closet', 'Den', 'Mudroom'];
export const OPENING = {
  door: { w: 2.67, label: 'Door' },
  window: { w: 3.5, label: 'Window' },
  opening: { w: 4, label: 'Opening' },
};
const EXT_T = 0.6, INT_T = 0.35, GAP = 1, SNAP_WALL = 2.5;

let seq = 0;
export const uid = (p) => p + Date.now().toString(36).slice(-4) + (seq++).toString(36) + Math.random().toString(36).slice(2, 5);
const r2 = (v) => Math.round(v * 100) / 100;

export function defaultFloor(name) {
  const n = (name || '').toLowerCase();
  if (/bath|powder|ensuite|washroom/.test(n)) return 'bathTile';
  if (/laundry|mud|utility/.test(n)) return 'slate';
  if (/kitchen/.test(n)) return 'vinyl';
  if (/garage|storage/.test(n)) return 'charcoal';
  return 'oak';
}

export function newLevel(i) {
  return { id: uid('L'), name: LEVEL_NAMES[i] || `Floor ${i + 1}`, h: i ? 8 : 9, rooms: [], openings: [], stairs: [] };
}

export function emptyPlan() {
  return { version: 1, exterior: 'exterior', sidingColor: '#9fae8c', levels: [newLevel(0)] };
}

const room = (name, rect) => ({ id: uid('r'), name, rect, floor: defaultFloor(name) });
const op = (type, at, w) => ({ id: uid('o'), type, at, w: w || OPENING[type].w });

// starting points, so a new plan is a few edits away from the real thing
export const TEMPLATES = [
  { id: 'blank', name: 'Blank', note: 'Start from nothing', make: emptyPlan },
  { id: 'condo', name: 'Two-bedroom condo', note: 'One floor, about 750 sq ft', make: () => {
    const p = emptyPlan(), L = p.levels[0];
    L.rooms = [room('Living room', [0, 0, 16, 15]), room('Kitchen', [16, 0, 28, 10]), room('Entry', [16, 10, 28, 15]),
      room('Bedroom', [0, 15, 12, 27]), room('Hall', [12, 15, 16, 21]), room('Bathroom', [12, 21, 16, 27]), room('Primary bedroom', [16, 15, 28, 27])];
    L.openings = [op('window', [8, 0], 6), op('window', [22, 0], 4), op('window', [0, 7.5], 4), op('window', [6, 27], 4), op('window', [22, 27], 5),
      op('door', [28, 12.5], 3), op('opening', [16, 5], 6), op('opening', [16, 12.5], 3), op('opening', [14, 15], 3),
      op('door', [12, 17.5]), op('door', [14, 21], 2.4), op('door', [16, 18])];
    return p;
  } },
  { id: 'house', name: 'Two-storey house', note: 'Two floors, about 1,250 sq ft', make: () => {
    const p = emptyPlan(), L = p.levels[0], U = newLevel(1);
    p.levels.push(U);
    L.rooms = [room('Living room', [0, 0, 13, 15]), room('Entry', [13, 0, 20, 8]), room('Hall', [13, 8, 20, 15]), room('Dining room', [0, 15, 12, 27]),
      room('Kitchen', [12, 15, 20, 32]), room('Powder room', [0, 27, 6, 32]), room('Mudroom', [6, 27, 12, 32])];
    L.openings = [op('window', [6.5, 0], 6), op('door', [16.5, 0], 3), op('opening', [13, 4], 5), op('opening', [14.6, 8], 3), op('door', [14.6, 15]),
      op('opening', [6, 15], 8), op('opening', [12, 21], 6), op('door', [3, 27], 2.4), op('door', [12, 29.5]), op('door', [9, 32], 3),
      op('window', [16, 32], 5), op('window', [0, 21], 4), op('window', [20, 22], 3)];
    L.stairs = [{ id: uid('s'), rect: [16.5, 8, 20, 15], up: 'rear' }];
    U.rooms = [room('Primary bedroom', [0, 0, 13, 14]), room('Bathroom', [13, 0, 20, 8]), room('Landing', [13, 8, 20, 14]), room('Hall', [8, 14, 20, 20]),
      room('Bedroom', [0, 14, 8, 32]), room('Bedroom 2', [8, 20, 20, 32])];
    U.openings = [op('window', [6.5, 0], 5), op('window', [16.5, 0], 3), op('window', [4, 32], 3.5), op('window', [14, 32], 4), op('window', [0, 23], 3.5),
      op('door', [10.5, 14]), op('door', [14.8, 8], 2.4), op('opening', [14.6, 14], 3), op('door', [8, 17]), op('door', [12, 20])];
    return p;
  } },
];

// ---------- geometry helpers ----------
export const norm = ([x0, d0, x1, d1]) => [Math.min(x0, x1), Math.min(d0, d1), Math.max(x0, x1), Math.max(d0, d1)];
export const area = (r) => (r[2] - r[0]) * (r[3] - r[1]);
const inside = (r, x, d) => x > r[0] && x < r[2] && d > r[1] && d < r[3];

// rectangle a minus rectangle b, as up to four rectangles
export function subtract(a, b) {
  const [ax0, ad0, ax1, ad1] = a, [bx0, bd0, bx1, bd1] = b;
  if (bx0 >= ax1 || bx1 <= ax0 || bd0 >= ad1 || bd1 <= ad0) return [a];
  const out = [];
  if (bd0 > ad0) out.push([ax0, ad0, ax1, bd0]);
  if (bd1 < ad1) out.push([ax0, bd1, ax1, ad1]);
  const m0 = Math.max(ad0, bd0), m1 = Math.min(ad1, bd1);
  if (bx0 > ax0) out.push([ax0, m0, bx0, m1]);
  if (bx1 < ax1) out.push([bx1, m0, ax1, m1]);
  return out.filter((r) => area(r) > 0.01);
}
const subtractAll = (rects, holes) => holes.reduce((acc, h) => acc.flatMap((r) => subtract(r, h)), rects);

// Walls of one level, from its rooms. Each wall: { a, b, ext, out: [nx, nd] (outward normal for exterior walls) }
export function wallsOf(level) {
  const rects = level.rooms.map((r) => norm(r.rect)).filter((r) => area(r) > 0.25);
  const lines = new Map(); // key -> { axis, c, spans: [[s, e]] }
  const add = (axis, c, s, e) => {
    const key = axis + ':' + r2(c);
    if (!lines.has(key)) lines.set(key, { axis, c: r2(c), spans: [] });
    lines.get(key).spans.push([r2(s), r2(e)]);
  };
  for (const [x0, d0, x1, d1] of rects) { add('d', d0, x0, x1); add('d', d1, x0, x1); add('x', x0, d0, d1); add('x', x1, d0, d1); }
  const roomAt = (x, d) => rects.some((r) => inside(r, x, d));
  const walls = [];
  for (const { axis, c, spans } of lines.values()) {
    const cuts = [...new Set(spans.flat())].sort((p, q) => p - q);
    let cur = null;
    for (let i = 0; i < cuts.length - 1; i++) {
      const s = cuts[i], e = cuts[i + 1], m = (s + e) / 2;
      const covered = spans.some(([p, q]) => p <= s + 1e-6 && q >= e - 1e-6);
      let kind = null;
      if (covered) {
        const [px, pd, qx, qd] = axis === 'd' ? [m, c - 0.05, m, c + 0.05] : [c - 0.05, m, c + 0.05, m];
        const a = roomAt(px, pd), b = roomAt(qx, qd);
        kind = a && b ? 'int' : a ? 'ext+' : b ? 'ext-' : null; // ext+: room on the low side, so outside is +
      }
      if (cur && cur.kind === kind && Math.abs(cur.e - s) < 1e-6) { cur.e = e; continue; }
      if (cur && cur.kind) walls.push({ axis, c, ...cur });
      cur = { kind, s, e };
    }
    if (cur && cur.kind) walls.push({ axis, c, ...cur });
  }
  return walls.map((w) => {
    const ext = w.kind !== 'int', sign = w.kind === 'ext+' ? 1 : -1;
    const a = w.axis === 'd' ? [w.s, w.c] : [w.c, w.s], b = w.axis === 'd' ? [w.e, w.c] : [w.c, w.e];
    return { a, b, ext, axis: w.axis, out: ext ? (w.axis === 'd' ? [0, sign] : [sign, 0]) : null };
  });
}

// nearest wall to a point, with the distance along it
export function nearestWall(walls, x, d, max = SNAP_WALL) {
  let best = null;
  for (const w of walls) {
    const len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
    const ux = (w.b[0] - w.a[0]) / len, ud = (w.b[1] - w.a[1]) / len;
    const s = Math.max(0, Math.min(len, (x - w.a[0]) * ux + (d - w.a[1]) * ud));
    const px = w.a[0] + ux * s, pd = w.a[1] + ud * s, dist = Math.hypot(x - px, d - pd);
    if (dist <= max && (!best || dist < best.dist)) best = { wall: w, s, len, dist, point: [px, pd] };
  }
  return best;
}

export function levelArea(level) { return level.rooms.reduce((t, r) => t + area(norm(r.rect)), 0); }
export function planArea(plan) { return plan.levels.reduce((t, L) => t + levelArea(L), 0); }

// Problems worth telling the person about before they save
export function check(plan) {
  const warn = [];
  plan.levels.forEach((L, i) => {
    const rs = L.rooms.map((r) => ({ ...r, rect: norm(r.rect) }));
    if (!rs.length) warn.push(`${L.name} has no rooms yet.`);
    for (let a = 0; a < rs.length; a++) for (let b = a + 1; b < rs.length; b++) {
      const [p, q] = [rs[a].rect, rs[b].rect];
      const ox = Math.min(p[2], q[2]) - Math.max(p[0], q[0]), od = Math.min(p[3], q[3]) - Math.max(p[1], q[1]);
      if (ox > 0.3 && od > 0.3) warn.push(`${rs[a].name} and ${rs[b].name} overlap on the ${L.name.toLowerCase()}.`);
    }
    if (L.stairs.length && i === plan.levels.length - 1) warn.push(`The stairs on the ${L.name.toLowerCase()} lead nowhere: add a floor above.`);
    const walls = wallsOf(L);
    const loose = L.openings.filter((o) => !nearestWall(walls, o.at[0], o.at[1]));
    if (loose.length) warn.push(`${loose.length} door${loose.length > 1 ? 's or windows' : ' or window'} on the ${L.name.toLowerCase()} ${loose.length > 1 ? 'are' : 'is'} not on a wall.`);
  });
  return warn;
}

// ---------- plan -> house model (the viewer's window.HOUSE format) ----------
export function toHouse(plan, name = 'Home') {
  const hexOf = (s, dflt) => (/^#[0-9a-f]{6}$/i.test(s || '') ? parseInt(s.slice(1), 16) : dflt);
  let y = 0;
  const levels = plan.levels.slice(0, MAX_LEVELS).map((P, i) => {
    const L = { id: LEVEL_IDS[i], name: P.name || LEVEL_NAMES[i], y: r2(y), h: Math.max(6.5, Math.min(14, +P.h || 8)), gap: GAP,
      extColor: plan.exterior || 'exterior', crown: i === 0, lights: [], floors: [], ceilings: [], walls: [], slabs: [], furniture: [] };
    y += L.h + GAP;
    return L;
  });
  const stairs = [];
  const holesAbove = levels.map(() => []); // stair openings cut into the floor of the level above
  plan.levels.slice(0, MAX_LEVELS).forEach((P, i) => {
    const L = levels[i], next = levels[i + 1];
    const rooms = P.rooms.map((r) => ({ ...r, rect: norm(r.rect) })).filter((r) => area(r.rect) > 0.25);
    const ownStairs = next ? (P.stairs || []).map((s) => ({ ...s, rect: norm(s.rect) })) : [];
    // floors (minus the stair hole from the level below) and ceilings (minus this level's stairs)
    const below = i ? holesAbove[i - 1] : [];
    for (const r of rooms) {
      subtractAll([r.rect], below).forEach((rect) => L.floors.push({ rect: rect.map(r2), mat: r.floor || defaultFloor(r.name) }));
      subtractAll([r.rect], ownStairs.map((s) => s.rect)).forEach((rect) => L.ceilings.push({ rect: rect.map(r2) }));
      const cx = (r.rect[0] + r.rect[2]) / 2, cd = (r.rect[1] + r.rect[3]) / 2;
      if (!ownStairs.some((s) => inside(s.rect, cx, cd)) && !below.some((s) => inside(s, cx, cd))) L.lights.push({ at: [r2(cx), r2(cd)] });
    }
    for (const s of ownStairs) {
      const [x0, d0, x1, d1] = s.rect, up = s.up === 'front';
      const rise = next.y - L.y;
      stairs.push({ id: s.id, name: 'Stairs to the ' + next.name.toLowerCase(), x0: r2(x0), x1: r2(x1), d0: r2(up ? d1 : d0), d1: r2(up ? d0 : d1),
        y0: L.y, y1: next.y, risers: Math.max(8, Math.round(rise / 0.62)), color: 0xb59a7d, levels: [L.id] });
      holesAbove[i].push(s.rect);
    }
    // walls, with doors and windows on them
    const walls = wallsOf(P);
    const built = walls.map((w, k) => {
      const t = w.ext ? EXT_T : INT_T, ext = t / 2;
      const len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]), ux = (w.b[0] - w.a[0]) / len, ud = (w.b[1] - w.a[1]) / len;
      // lengthen each wall by half its thickness at both ends so corners close
      const a = [w.a[0] - ux * ext, w.a[1] - ud * ext], b = [w.b[0] + ux * ext, w.b[1] + ud * ext];
      // walls sit on the room edge line; push exterior walls out by half their thickness so rooms keep their full size
      if (w.ext) { a[0] += w.out[0] * t / 2; a[1] += w.out[1] * t / 2; b[0] += w.out[0] * t / 2; b[1] += w.out[1] * t / 2; }
      const hw = { id: `${L.id}-w${k + 1}`, a: a.map(r2), b: b.map(r2), t };
      if (w.ext) { hw.ext = true; hw.out = w.out; }
      return { src: w, hw, len: len + t };
    });
    for (const o of P.openings || []) {
      const hit = nearestWall(walls, o.at[0], o.at[1]);
      if (!hit) continue;
      const b = built[walls.indexOf(hit.wall)], wv = Math.min(+o.w || OPENING[o.type].w, hit.len - 0.3);
      if (wv < 1) continue;
      const at = Math.max(0.15, Math.min(hit.len - wv - 0.15, hit.s - wv / 2)) + (b.hw.t / 2);
      const x = { at: r2(at), w: r2(wv), type: o.type };
      if (o.type === 'window') Object.assign(x, { sill: r2(Math.min(3, L.h - 3.5)), head: r2(Math.min(7, L.h - 0.6)), name: 'Window' });
      else if (o.type === 'door') Object.assign(x, { head: r2(Math.min(6.9, L.h - 0.3)), name: b.src.ext ? 'Exterior door' : 'Door' });
      else Object.assign(x, { head: r2(o.full ? L.h - 0.02 : Math.min(7.4, L.h - 0.3)) });
      (b.hw.open = b.hw.open || []).push(x);
    }
    L.walls = built.map((b) => b.hw);
  });

  // rooms to jump to, named uniquely
  const rooms = [], seen = {};
  plan.levels.slice(0, MAX_LEVELS).forEach((P, i) => P.rooms.forEach((r0) => {
    const r = norm(r0.rect), base = (r0.name || 'Room').trim() || 'Room';
    seen[base] = (seen[base] || 0) + 1;
    const nm = seen[base] === 1 ? base : `${base} ${seen[base]}`;
    const c = [r2((r[0] + r[2]) / 2), r2((r[1] + r[3]) / 2)];
    rooms.push({ name: nm, level: levels[i].id, at: c, look: 0, label: c });
  }));

  const all = plan.levels.flatMap((P) => P.rooms.map((r) => norm(r.rect)));
  const first = (plan.levels[0] ? plan.levels[0].rooms : []).map((r) => norm(r.rect));
  const xs = all.flatMap((r) => [r[0], r[2]]), ds = all.flatMap((r) => [r[1], r[3]]);
  const box = xs.length ? [Math.min(...xs) - 0.6, Math.min(...ds) - 0.6, Math.max(...xs) + 0.6, Math.max(...ds) + 0.6] : [0, 0, 1, 1];
  const sqft = Math.round(planArea(plan));
  const n = levels.length;
  return {
    name,
    source: { kind: 'plan', sqft, warnings: [] },
    colors: { wall: 0xF4F2EE, exterior: 0x7C8794, brickRed: 0x9B5B4A, party: 0x9A8F86, foundation: 0x5A5F66, siding: hexOf(plan.sidingColor, 0x9FAE8C),
      trim: 0xFFFFFF, cut: 0x39424D, oak: 0xD9B98A, slate: 0x5B5F63, vinyl: 0xCDB592, carpet: 0xBDB9B1, bathTile: 0xE9E9E6, charcoal: 0x6B6D70 },
    levels,
    stairs,
    subtitle: `${n === 1 ? 'One floor' : n === 2 ? 'Two floors' : 'Three floors'}, about ${(Math.round(sqft / 10) * 10).toLocaleString('en-US')} sq ft · drawn floor plan`,
    site: { groundY: -0.6, rails: [], furniture: [],
      // a foundation under the ground floor, so the gap between grade and the floor is solid
      slabs: (first.length ? first : []).map((r) => ({ name: 'Foundation', box: [r[0] - 0.6, r[1] - 0.6, r[2] + 0.6, r[3] + 0.6].map(r2), y0: -0.62, y1: -0.02, color: 0x5a5f66 })),
      footprint: [[box[0], box[1]], [box[0], box[3]], [box[2], box[3]], [box[2], box[1]]].map((p) => p.map(r2)),
      footprintRects: (first.length ? first : [box]).map((r) => [r[0] - 0.4, r[1] - 0.4, r[2] + 0.4, r[3] + 0.4].map(r2)) },
    myFurniture: [],
    photoViews: [],
    measures: [],
    rooms,
  };
}
