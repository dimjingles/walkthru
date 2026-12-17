// Furniture categories, their typical sizes, and the mapping from a saved item to what the 3D viewer draws.

export const CATEGORIES = [
  ['sofa', 'Sofa', [84, 38, 34]], ['sectional', 'Sectional', [112, 70, 34]], ['armchair', 'Armchair', [32, 34, 32]],
  ['chair', 'Chair', [19, 22, 32]], ['stool', 'Stool', [17, 17, 26]], ['ottoman', 'Ottoman / pouf', [30, 22, 17]],
  ['bench', 'Bench', [48, 16, 18]], ['coffeeTable', 'Coffee table', [48, 24, 16]], ['sideTable', 'Side table', [20, 20, 22]],
  ['diningTable', 'Dining table', [72, 38, 30]], ['desk', 'Desk', [54, 24, 30]], ['console', 'Console table', [60, 16, 31]],
  ['bed', 'Bed', [64, 86, 48]], ['nightstand', 'Nightstand', [22, 17, 24]], ['dresser', 'Dresser', [60, 20, 32]],
  ['sideboard', 'Sideboard / media', [70, 18, 30]], ['bookcase', 'Bookcase / shelving', [36, 14, 76]], ['tv', 'TV', [57, 3, 33]],
  ['floorLamp', 'Floor lamp', [16, 16, 64]], ['tableLamp', 'Table lamp', [14, 14, 24]], ['pendant', 'Ceiling light', [24, 24, 18]],
  ['wallLight', 'Wall light', [6, 8, 12]], ['art', 'Wall art', [24, 1.5, 32]], ['mirror', 'Mirror', [30, 1.5, 36]],
  ['rug', 'Rug', [96, 120, 0.5]], ['plant', 'Plant / planter', [24, 24, 60]], ['curtains', 'Curtains', [50, 3, 96]],
  ['appliance', 'Appliance', [30, 30, 70]], ['decor', 'Decor / other', [10, 10, 12]],
];
export const CAT = Object.fromEntries(CATEGORIES.map(([k, label, size]) => [k, { label, size }]));
export const catLabel = (k) => (CAT[k] ? CAT[k].label : k);

export const STATUSES = [
  ['idea', 'Idea'], ['shortlist', 'Shortlist'], ['approved', 'Approved'], ['ordered', 'Ordered'], ['delivered', 'Delivered'], ['returned', 'Returned'],
];
export const statusLabel = (k) => (STATUSES.find((s) => s[0] === k) || [k, k])[1];

// default height above the floor for things that hang or sit on other furniture (inches)
export const DEFAULT_ELEV_IN = { art: 60, mirror: 0, wallLight: 66, tableLamp: 0 };

const hexInt = (s, d) => { const v = parseInt(String(s || '').replace('#', ''), 16); return Number.isFinite(v) ? v : d; };

/** Same as viewer_item() on the server: a saved item -> HOUSE.myFurniture entry. */
export function toViewerItem(i) {
  if (!i.level || !i.at) return null;
  const s = (i.size_in || [24, 24, 24]).map((v) => (v || 0) / 12);
  const it = {
    id: i.id, type: 'product', category: i.category, name: i.name || 'Item', level: i.level, at: i.at, face: i.face || 0,
    size: s, color: hexInt(i.color, 0xb8b2a8), accent: hexInt(i.accent, 0x3a2e26), elev: i.elev || 0, url: i.url,
  };
  if (i.image && (i.category === 'art' || i.category === 'rug')) it.image = i.image;
  const extra = i.viewer || {};
  if (extra.type && extra.type !== 'product') it.type = extra.type;
  for (const [k, v] of Object.entries(extra)) if (!['id', 'level', 'at', 'face'].includes(k)) it[k] = v;
  return it;
}

/** Average colour of a product photo, ignoring the white studio background. Same-origin (proxied) images only. */
export function photoColor(src) {
  return new Promise((resolve) => {
    if (!src) return resolve(null);
    const img = new Image();
    img.onload = () => {
      try {
        const c = document.createElement('canvas'); c.width = c.height = 40;
        const g = c.getContext('2d'); g.drawImage(img, 0, 0, 40, 40);
        const d = g.getImageData(4, 4, 32, 32).data;
        let r = 0, gg = 0, b = 0, n = 0;
        for (let k = 0; k < d.length; k += 4) {
          const R = d[k], G = d[k + 1], B = d[k + 2], A = d[k + 3];
          if (A < 200 || (R > 232 && G > 232 && B > 232) || Math.max(R, G, B) - Math.min(R, G, B) < 6 && R > 215) continue;
          r += R; gg += G; b += B; n++;
        }
        if (n < 30) return resolve(null);
        const hx = (v) => Math.round(v / n).toString(16).padStart(2, '0');
        resolve('#' + hx(r) + hx(gg) + hx(b));
      } catch { resolve(null); }
    };
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

/** Nearest named room on a level (rooms carry a label point), for items placed in the model. */
export function roomAt(house, level, at) {
  let best = '', bd = 1e9;
  for (const r of (house && house.rooms) || []) {
    if (r.level !== level) continue;
    const p = r.label || r.at, d = Math.hypot(p[0] - at[0], p[1] - at[1]);
    if (d < bd) { bd = d; best = r.name; }
  }
  return best;
}
