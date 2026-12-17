// Where a new piece goes: which room (from what it is and what the product name says) and a sensible spot in it
// (a sofa against a long wall facing into the room, a coffee table in front of the sofa, a nightstand beside the bed,
// a rug or chandelier centred, a plant in a free corner), clear of doors and of the pieces already placed.
// Works on any house model: room shapes are found by looking for walls around each room's centre.

const FT = 12;
const IN_ROOM = (...w) => w;
// rooms a category belongs in, best first (matched against room names)
const ROOMS = {
  sofa: IN_ROOM('living', 'family', 'great', 'lounge', 'den', 'basement', 'rec'),
  sectional: IN_ROOM('family', 'living', 'great', 'basement', 'rec', 'den'),
  armchair: IN_ROOM('living', 'family', 'primary', 'bedroom', 'den', 'office'),
  coffeeTable: IN_ROOM('living', 'family', 'great', 'den'),
  sideTable: IN_ROOM('living', 'family', 'den'),
  ottoman: IN_ROOM('living', 'family', 'primary', 'bedroom'),
  tv: IN_ROOM('family', 'living', 'den', 'basement', 'rec'),
  rug: IN_ROOM('living', 'dining', 'family', 'primary', 'bedroom'),
  bed: IN_ROOM('primary', 'master', 'bedroom', 'guest'),
  nightstand: IN_ROOM('primary', 'master', 'bedroom'),
  dresser: IN_ROOM('primary', 'master', 'bedroom'),
  diningTable: IN_ROOM('dining', 'kitchen', 'great'),
  chair: IN_ROOM('dining', 'kitchen', 'office'),
  stool: IN_ROOM('kitchen'),
  bench: IN_ROOM('entry', 'foyer', 'mud', 'dining', 'hall', 'bedroom'),
  sideboard: IN_ROOM('dining', 'living', 'family'),
  console: IN_ROOM('entry', 'foyer', 'hall', 'living'),
  desk: IN_ROOM('office', 'study', 'den', 'bedroom'),
  bookcase: IN_ROOM('office', 'study', 'living', 'den', 'family'),
  pendant: IN_ROOM('dining', 'kitchen', 'entry', 'foyer', 'living'),
  wallLight: IN_ROOM('bath', 'powder', 'bedroom', 'hall', 'entry'),
  floorLamp: IN_ROOM('living', 'family', 'bedroom', 'den', 'office'),
  tableLamp: IN_ROOM('primary', 'bedroom', 'living', 'office'),
  art: IN_ROOM('living', 'dining', 'primary', 'bedroom', 'hall', 'entry'),
  mirror: IN_ROOM('entry', 'foyer', 'bath', 'powder', 'bedroom', 'hall'),
  plant: IN_ROOM('living', 'dining', 'family', 'entry', 'office'),
  curtains: IN_ROOM('living', 'primary', 'bedroom', 'dining'),
  appliance: IN_ROOM('kitchen', 'laundry'),
};
// words in a product's name that point to a room, checked before the category
const NAME_HINTS = [
  [/\b(dining|buffet|banquette)\b/i, ['dining']], [/\b(bedside|bed|headboard|duvet|dresser)\b/i, ['primary', 'bedroom']],
  [/\b(bath|vanity|towel|shower)\b/i, ['bath', 'powder']], [/\b(outdoor|patio|garden|adirondack)\b/i, ['yard', 'deck', 'patio', 'porch']],
  [/\b(office|desk|task chair)\b/i, ['office', 'study']], [/\b(entry|entryway|hallway|foyer|coat)\b/i, ['entry', 'foyer', 'hall', 'mud']],
  [/\b(kitchen|counter stool|bar stool|island)\b/i, ['kitchen']], [/\b(kids?|nursery|crib|bunk)\b/i, ['bedroom 2', 'bedroom', 'second bedroom', 'third bedroom']],
  [/\b(media|tv stand|entertainment)\b/i, ['family', 'living', 'den']],
];
const WALL = new Set(['sofa', 'sectional', 'bed', 'dresser', 'sideboard', 'bookcase', 'console', 'desk', 'tv', 'appliance', 'bench', 'curtains']);
const CENTER = new Set(['rug', 'diningTable', 'pendant', 'ottoman', 'coffeeTable', 'decor']);
const CORNER = new Set(['plant', 'floorLamp', 'armchair']);
const HUNG = new Set(['art', 'mirror', 'wallLight']);
const SOFT = new Set(['rug', 'pendant', 'art', 'mirror', 'wallLight', 'curtains']);   // don't count as clashes

const levelOf = (house, id) => (house.levels || []).find((L) => L.id === id);
const sizeFt = (it) => (it.size_in || [24, 24, 24]).map((v) => (v || 0) / FT);
const faceDeg = (nx, nd) => Math.round(Math.atan2(nx, -nd) * 180 / Math.PI);   // front of the piece points along (nx, nd)

/** Footprint [x0, d0, x1, d1] of a piece at `at` facing `face` degrees. */
export function footprint(at, face, w, d) {
  const a = ((face % 180) + 180) % 180, swap = Math.abs(a - 90) < 45;
  const hw = (swap ? d : w) / 2, hd = (swap ? w : d) / 2;
  return [at[0] - hw, at[1] - hd, at[0] + hw, at[1] + hd];
}
const overlap = (p, q) => Math.max(0, Math.min(p[2], q[2]) - Math.max(p[0], q[0])) * Math.max(0, Math.min(p[3], q[3]) - Math.max(p[1], q[1]));

/** Rough rectangle of a room: walls found by looking out from its centre, and halfway to a neighbouring room where nothing separates them. */
export function roomBox(house, room) {
  const L = levelOf(house, room.level);
  const p = room.label || room.at;
  const sides = { w: { dist: 14 }, e: { dist: 14 }, n: { dist: 14 }, s: { dist: 14 } };   // n = toward the front (smaller d)
  const dirs = { w: [-1, 0], e: [1, 0], n: [0, -1], s: [0, 1] };
  for (const w of (L && L.walls) || []) {
    const [ax, ad] = w.a, [bx, bd] = w.b, t = w.t || 0.4;
    for (const [k, [ux, ud]] of Object.entries(dirs)) {
      // ray p + s*u against segment a-b
      const ex = bx - ax, ed = bd - ad, den = ux * ed - ud * ex;
      if (Math.abs(den) < 1e-9) continue;
      const s = ((ax - p[0]) * ed - (ad - p[1]) * ex) / den, r = ((ax - p[0]) * ud - (ad - p[1]) * ux) / den;
      if (s > 0.2 && r >= -0.01 && r <= 1.01 && s - t / 2 < sides[k].dist) sides[k] = { dist: s - t / 2, wall: w };
    }
  }
  // open plan: stop halfway to another room's centre inside the box
  for (const q of house.rooms || []) {
    if (q === room || q.level !== room.level) continue;
    const c = q.label || q.at, dx = c[0] - p[0], dd = c[1] - p[1];
    const inside = dx > -sides.w.dist && dx < sides.e.dist && dd > -sides.n.dist && dd < sides.s.dist;
    if (!inside || Math.hypot(dx, dd) < 1) continue;
    if (Math.abs(dx) >= Math.abs(dd)) { const k = dx > 0 ? 'e' : 'w', h = Math.abs(dx) / 2; if (h < sides[k].dist) sides[k] = { dist: h, open: true }; }
    else { const k = dd > 0 ? 's' : 'n', h = Math.abs(dd) / 2; if (h < sides[k].dist) sides[k] = { dist: h, open: true }; }
  }
  const box = [p[0] - sides.w.dist, p[1] - sides.n.dist, p[0] + sides.e.dist, p[1] + sides.s.dist];
  // doors and wide openings on the room's walls: keep the floor in front of them clear
  const keepOut = [], windows = [];
  for (const [k, sd] of Object.entries(sides)) {
    if (!sd.wall || !sd.wall.open) continue;
    const w = sd.wall, len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]), ux = (w.b[0] - w.a[0]) / len, ud = (w.b[1] - w.a[1]) / len;
    for (const o of w.open) {
      const s0 = [w.a[0] + ux * o.at, w.a[1] + ud * o.at], s1 = [w.a[0] + ux * (o.at + o.w), w.a[1] + ud * (o.at + o.w)];
      const lo = k === 'w' || k === 'e' ? [Math.min(s0[1], s1[1]), Math.max(s0[1], s1[1])] : [Math.min(s0[0], s1[0]), Math.max(s0[0], s1[0])];
      if (o.type === 'window') { windows.push({ side: k, span: lo, sill: o.sill || 2.5 }); continue; }
      const deep = 3;
      if (k === 'w') keepOut.push([box[0], lo[0], box[0] + deep, lo[1]]);
      if (k === 'e') keepOut.push([box[2] - deep, lo[0], box[2], lo[1]]);
      if (k === 'n') keepOut.push([lo[0], box[1], lo[1], box[1] + deep]);
      if (k === 's') keepOut.push([lo[0], box[3] - deep, lo[1], box[3]]);
    }
  }
  for (const [k, sd] of Object.entries(sides)) {
    // open sides lead to the next room: keep a 3 ft path along them clear of tall pieces
    if (!sd.open) continue;
    const deep = 1.5;
    if (k === 'w') keepOut.push([box[0], box[1], box[0] + deep, box[3]]);
    if (k === 'e') keepOut.push([box[2] - deep, box[1], box[2], box[3]]);
    if (k === 'n') keepOut.push([box[0], box[1], box[2], box[1] + deep]);
    if (k === 's') keepOut.push([box[0], box[3] - deep, box[2], box[3]]);
  }
  return { box, sides, keepOut, windows, center: [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2] };
}

/** The room a piece most likely goes in. */
export function pickRoom(house, item, others = []) {
  const rooms = (house.rooms || []).filter((r) => r.level !== 'site' || /yard|deck|patio|porch|garden/i.test(r.name));
  if (!rooms.length) return null;
  const name = `${item.name || ''}`;
  let wants = null;
  for (const [re, ws] of NAME_HINTS) if (re.test(name)) { wants = ws; break; }
  const lists = [wants, ROOMS[item.category]].filter(Boolean);
  for (const ws of lists) {
    for (const w of ws) {
      const hits = rooms.filter((r) => r.name.toLowerCase().includes(w));
      if (!hits.length) continue;
      if (hits.length === 1) return hits[0];
      // several bedrooms etc.: the one with the fewest pieces of this kind already
      const count = (r) => others.filter((o) => o.room === r.name && o.category === item.category).length;
      return hits.slice().sort((p, q) => count(p) - count(q) || (/primary|master/i.test(q.name) ? 1 : 0) - (/primary|master/i.test(p.name) ? 1 : 0))[0];
    }
  }
  return rooms.find((r) => r.level !== 'site') || rooms[0];
}

/**
 * A spot for `item` in `room`. `others` are the design's items (placed ones count as obstacles).
 * Returns { level, at: [x, d], face, elev?, how } where `how` says in words what was done.
 */
export function placeIn(house, room, item, others = []) {
  const R = roomBox(house, room);
  const [W, D, H] = sizeFt(item);
  const cat = item.category;
  const placed = others.filter((o) => o.id !== item.id && o.level === room.level && o.at);
  const solid = placed.filter((o) => !SOFT.has(o.category)).map((o) => { const [w, d] = sizeFt(o); return footprint(o.at, o.face || 0, w, d); });
  const inRoom = (o) => (o.room === room.name) || (o.at[0] > R.box[0] && o.at[0] < R.box[2] && o.at[1] > R.box[1] && o.at[1] < R.box[3]);
  const mates = placed.filter(inRoom);
  const find = (...cats) => mates.find((o) => cats.includes(o.category));
  const clamp = (at, w, d, face) => {
    const f = footprint(at, face, w, d), b = R.box;
    let [x, y] = at;
    if (f[0] < b[0]) x += b[0] - f[0]; if (f[2] > b[2]) x -= f[2] - b[2];
    if (f[1] < b[1]) y += b[1] - f[1]; if (f[3] > b[3]) y -= f[3] - b[3];
    return [x, y];
  };
  const cost = (at, face, w, d, tall = true) => {
    const f = footprint(at, face, w, d);
    let c = 0;
    for (const s of solid) c += overlap(f, s) * 6;
    if (tall) for (const k of R.keepOut) c += overlap(f, k) * 4;
    const b = R.box; c += (Math.max(0, b[0] - f[0]) + Math.max(0, f[2] - b[2]) + Math.max(0, b[1] - f[1]) + Math.max(0, f[3] - b[3])) * 20;
    return c;
  };
  const out = (at, face, how, extra = {}) => ({ level: room.level, room: room.name, at: at.map((v) => Math.round(v * 100) / 100), face, how, ...extra });
  const sideInfo = (k) => {
    const b = R.box;
    // inward normal, the wall line, and the span along it
    if (k === 'n') return { n: [0, 1], line: b[1], span: [b[0], b[2]], axis: 'x' };
    if (k === 's') return { n: [0, -1], line: b[3], span: [b[0], b[2]], axis: 'x' };
    if (k === 'w') return { n: [1, 0], line: b[0], span: [b[1], b[3]], axis: 'd' };
    return { n: [-1, 0], line: b[2], span: [b[1], b[3]], axis: 'd' };
  };
  const onWall = (k, s, depth) => { const S = sideInfo(k), off = S.line + S.n[0] * (depth / 2 + 0.05) + S.n[1] * (depth / 2 + 0.05); return S.axis === 'x' ? [s, off] : [off, s]; };
  const walls = Object.keys(R.sides).filter((k) => !R.sides[k].open);

  // 1) against a wall
  const againstWall = (w, d, tall, prefer) => {
    let best = null;
    for (const k of walls) {
      const S = sideInfo(k), len = S.span[1] - S.span[0];
      if (len < w + 0.2) continue;
      const face = faceDeg(S.n[0], S.n[1]);
      const blocked = R.windows.filter((x) => x.side === k && H > x.sill - 0.2 && cat !== 'curtains');
      for (let s = S.span[0] + w / 2 + 0.1; s <= S.span[1] - w / 2 - 0.1 + 1e-6; s += 0.25) {
        const at = onWall(k, s, d);
        let c = cost(at, face, w, d, tall);
        for (const win of blocked) c += Math.max(0, Math.min(s + w / 2, win.span[1]) - Math.max(s - w / 2, win.span[0])) * 3;
        c += Math.abs(s - (S.span[0] + S.span[1]) / 2) * 0.08;     // centred on the wall looks intentional
        c -= len * (prefer === 'long' ? 0.15 : 0.02);               // big pieces want the long walls
        if (!best || c < best.c) best = { c, at, face, k };
      }
    }
    return best;
  };

  if (HUNG.has(cat)) {
    // art and mirrors over a sofa, bed, sideboard or console when there is one, else centred on the longest clear wall
    const host = find('sofa', 'sectional', 'bed', 'sideboard', 'console', 'dresser');
    if (host && cat !== 'wallLight') {
      const [hw, hd, hh] = sizeFt(host), f = host.face || 0, rad = f * Math.PI / 180;
      const back = [host.at[0] - Math.sin(rad) * (hd / 2 - D / 2 - 0.02), host.at[1] + Math.cos(rad) * (hd / 2 - D / 2 - 0.02)];
      void hw;
      return out(back, f, `on the wall over the ${host.name || host.category}`, { elev: Math.round((hh + 0.75) * 100) / 100 });
    }
    const b = againstWall(W, D, false, 'long');
    if (b) return out(b.at, b.face, 'centred on a clear wall', { elev: cat === 'wallLight' ? 5.5 : Math.max(0, 5 - H / 2) });
  }
  if (cat === 'curtains' && R.windows.length) {
    const win = R.windows[0], s = (win.span[0] + win.span[1]) / 2, S = sideInfo(win.side);
    return out(onWall(win.side, s, D), faceDeg(S.n[0], S.n[1]), 'at the window');
  }
  if (cat === 'coffeeTable' || cat === 'ottoman') {
    const sofa = find('sofa', 'sectional');
    if (sofa) {
      const [, sd] = sizeFt(sofa), rad = (sofa.face || 0) * Math.PI / 180, fx = Math.sin(rad), fd = -Math.cos(rad);
      const gap = sd / 2 + 1.4 + D / 2;
      const at = clamp([sofa.at[0] + fx * gap, sofa.at[1] + fd * gap], W, D, sofa.face || 0);
      return out(at, sofa.face || 0, `in front of the ${sofa.name || 'sofa'}`);
    }
  }
  if (cat === 'nightstand' || cat === 'sideTable' || cat === 'tableLamp') {
    const host = cat === 'sideTable' ? find('sofa', 'sectional', 'armchair') : cat === 'nightstand' ? find('bed') : find('nightstand', 'sideTable', 'desk', 'console', 'dresser');
    if (host && cat === 'tableLamp') {
      const [, , hh] = sizeFt(host);
      return out(host.at.slice(), host.face || 0, `on the ${host.name || host.category}`, { elev: Math.round(hh * 100) / 100 });
    }
    if (host) {
      const [hw] = sizeFt(host), f = host.face || 0, rad = f * Math.PI / 180, rx = Math.cos(rad), rd = Math.sin(rad);   // the host's right-hand side
      let best = null;
      for (const sgn of [-1, 1]) {
        const off = hw / 2 + W / 2 + 0.15;
        const at = [host.at[0] + rx * off * sgn, host.at[1] + rd * off * sgn];
        // line up the backs: shift toward the wall by the depth difference
        const [, hd] = sizeFt(host), back = (hd - D) / 2;
        const at2 = [at[0] - Math.sin(rad) * back, at[1] + Math.cos(rad) * back];
        const c = cost(at2, f, W, D);
        if (!best || c < best.c) best = { c, at: at2 };
      }
      return out(best.at, f, `beside the ${host.name || host.category}`);
    }
  }
  if (cat === 'pendant') {
    const table = find('diningTable', 'coffeeTable');
    if (table) return out(table.at.slice(), 0, `over the ${table.name || 'table'}`);
    return out(R.center, 0, 'centred on the ceiling');
  }
  if (cat === 'diningTable' || cat === 'rug') {
    const wide = R.box[2] - R.box[0] >= R.box[3] - R.box[1];
    // long side of the piece along the long side of the room
    const face = (W >= D) === wide ? 0 : 90;
    let at = R.center;
    if (cat === 'rug') { const sofa = find('sofa', 'sectional'), bed = find('bed'); const host = sofa || bed; if (host) { const rad = (host.face || 0) * Math.PI / 180; at = [host.at[0] + Math.sin(rad) * 2.5, host.at[1] - Math.cos(rad) * 2.5]; } }
    return out(clamp(at, W, D, face), face, cat === 'rug' ? 'centred in the seating area' : 'centred in the room');
  }
  if (CORNER.has(cat)) {
    const b = R.box, inset = 0.25;
    let best = null;
    for (const [cx, cd] of [[b[0], b[1]], [b[2], b[1]], [b[0], b[3]], [b[2], b[3]]]) {
      const at = [cx + Math.sign(R.center[0] - cx) * (W / 2 + inset), cd + Math.sign(R.center[1] - cd) * (D / 2 + inset)];
      const toC = [R.center[0] - at[0], R.center[1] - at[1]], face = Math.round(faceDeg(toC[0], toC[1]) / 45) * 45;
      const c = cost(at, face, W, D);
      if (!best || c < best.c) best = { c, at, face };
    }
    if (best && best.c < 2) return out(best.at, cat === 'armchair' ? best.face : 0, cat === 'armchair' ? 'in a corner, angled into the room' : 'in a free corner');
  }
  if (WALL.has(cat) || CORNER.has(cat) || cat === 'chair' || cat === 'stool') {
    const b = againstWall(W, D, true, ['sofa', 'sectional', 'bed', 'sideboard', 'dresser', 'tv'].includes(cat) ? 'long' : 'any');
    if (b) {
      const what = cat === 'bed' ? 'headboard against the wall' : 'against the wall, facing into the room';
      return out(b.at, b.face, what);
    }
  }
  // anything else: the most open spot on a grid over the room
  let best = null;
  for (let x = R.box[0] + W / 2 + 0.3; x <= R.box[2] - W / 2 - 0.3; x += 0.5) {
    for (let d = R.box[1] + D / 2 + 0.3; d <= R.box[3] - D / 2 - 0.3; d += 0.5) {
      const c = cost([x, d], 0, W, D) + Math.hypot(x - R.center[0], d - R.center[1]) * 0.05;
      if (!best || c < best.c) best = { c, at: [x, d] };
    }
  }
  return out(best ? best.at : R.center, 0, 'in the most open spot');
}

/** Room and spot in one go. */
export function autoPlace(house, item, others = [], roomName) {
  const room = (roomName && (house.rooms || []).find((r) => r.name === roomName)) || pickRoom(house, item, others);
  if (!room) return null;
  return placeIn(house, room, item, others);
}
