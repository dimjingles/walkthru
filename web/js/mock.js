// In-browser stand-in for the Walkthru API, used by the hosted preview (no server). It implements the same routes
// and response shapes as server/app/routers/{auth,listings,public,designs}.py closely enough for every screen,
// keeps data in localStorage (memory if that is blocked), and starts with the 30 Caroline Avenue demo home.
import { CAT, toViewerItem } from './furniture.js';

const KEY = 'walkthru.preview.v1';
const now = () => new Date().toISOString();
const id = (n = 6) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => b.toString(16).padStart(2, '0')).join('');
let DB = null;
let houseCache = {};

class MockError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const err = (s, m) => { throw new MockError(s, m); };

function seed() {
  const lid = 'caroline30';
  const d1 = 'ourfurn001', d2 = 'emptycanv1';
  const items = [
    { name: 'West Elm Pelham scalloped chandelier (41")', vendor: 'West Elm', category: 'pendant', room: 'Dining room',
      url: 'https://www.westelm.ca/products/pelham-scalloped-chandelier-41-f1222/', size_in: [41, 10.8, 7.2], color: '#efe4cc', accent: '#b08d57',
      finish: 'Antique brass, ivory linen', level: 'main', at: [5.4, 18.6], face: 90, status: 'shortlist', price: null,
      viewer: { type: 'scallopPendant', bottom: 5.5, size: [3.42, 0.9, 0.6] }, notes: 'Only the 41" length is published; depth, shade height and hanging height are estimates.' },
    { name: 'Three-seat sofa (placeholder)', category: 'sofa', room: 'Living room', size_in: [84, 37, 33], color: '#8f9a88', price: 2400, level: 'main', at: [9.0, 12.6], face: 180, notes: 'Example price. Swap for a real product link.' },
    { name: 'Round coffee table (placeholder)', category: 'coffeeTable', room: 'Living room', size_in: [36, 36, 16], color: '#c9a77a', accent: '#2a2a2a', price: 650, level: 'main', at: [9.0, 9.4], viewer: { round: true }, notes: 'Example price.' },
    { name: 'Wool area rug 8x10 (placeholder)', category: 'rug', room: 'Living room', size_in: [96, 120, 0.5], color: '#d8cfc0', accent: '#7a6a5a', price: 900, level: 'main', at: [8.6, 10.2], notes: 'Example price.' },
  ].map((x, n) => item({ ...x, design_id: d1, listing_id: lid, position: n }));
  return {
    user: { id: 'demo', email: 'you@example.com', name: 'Preview user', role: 'agent', brokerage: 'Walkthru Realty', phone: '' },
    listings: [{ id: lid, address: '30 Caroline Avenue, Toronto', title: '30 Caroline Avenue', description: 'Three-level semi-detached house in Leslieville. Modelled from the listing video, photos and a hand-measured floor plan.',
      price: null, beds: 3, baths: 2.5, sqft: 1980, status: 'ready', visibility: 'private', share_token: null, rooms: [], summary: {}, error: null,
      cover_path: '', model_version: 1, created_at: now(), updated_at: now(), house: 'demo/30-caroline.json' }],
    designs: [
      { id: d1, listing_id: lid, name: 'Our furniture', notes: '', budget: 12000, currency: 'CAD', shared: true, position: 0, created_at: now(), updated_at: now() },
      { id: d2, listing_id: lid, name: 'Empty canvas', notes: '', budget: null, currency: 'CAD', shared: false, position: 1, created_at: now(), updated_at: now() },
    ],
    items,
    models: {},   // listing id -> house JSON for homes drawn in the planner
    plans: {},
  };
}

function item(x) {
  const cat = x.category || 'decor';
  return { id: id(), url: '', name: 'New item', vendor: '', sku: '', price: null, currency: 'CAD', qty: 1, image_url: '', category: cat,
    size_in: (CAT[cat] || CAT.decor).size.slice(), color: '#b8b2a8', accent: '#3a2e26', finish: '', dims_text: '', description: '', room: '', status: 'idea',
    notes: '', level: null, at: null, face: 0, elev: 0, viewer: {}, position: 0, created_at: now(), updated_at: now(), ...x };
}

function load() {
  if (DB) return DB;
  try { DB = JSON.parse(localStorage.getItem(KEY)); } catch { DB = null; }
  if (!DB || !DB.listings) DB = seed();
  return DB;
}
function save() { try { localStorage.setItem(KEY, JSON.stringify(DB)); } catch { /* memory only */ } }
export function resetPreview() { try { localStorage.removeItem(KEY); } catch { /* ignore */ } DB = null; houseCache = {}; }

// ───────── shapes, as the server returns them ─────────
function listingOut(l) {
  const ready = l.status === 'ready';
  return { ...l, house: undefined, title: l.title || l.address, share_url: l.share_token && l.visibility !== 'private' ? `#/s/${l.share_token}` : null,
    model_url: ready ? 'mock' : null, viewer_url: null, splat_url: null, cover_url: null, has_plan: !!DB.plans[l.id] };
}
function itemOut(i) {
  return { ...i, subtotal: Math.round((i.price || 0) * (i.qty || 0) * 100) / 100, image: i.image_url || null, placed: !!(i.level && i.at) };
}
function totals(items) {
  const t = { total: 0, count: items.length, units: 0, placed: 0, missing_price: 0, by_room: {}, by_category: {}, by_status: {} };
  for (const i of items) {
    const s = (i.price || 0) * (i.qty || 0); t.total += s; t.units += i.qty || 0;
    if (i.level && i.at) t.placed++; if (i.price == null) t.missing_price++;
    const r = i.room || 'Unassigned'; t.by_room[r] = (t.by_room[r] || 0) + s;
    t.by_category[i.category] = (t.by_category[i.category] || 0) + s; t.by_status[i.status] = (t.by_status[i.status] || 0) + s;
  }
  return t;
}
const itemsOf = (did) => DB.items.filter((i) => i.design_id === did).sort((a, b) => a.position - b.position);
function designOut(d, withItems = true, pub = false) {
  const its = itemsOf(d.id);
  const o = { ...d, notes: pub ? '' : d.notes, totals: totals(its), cover: (its.find((i) => i.image_url) || {}).image_url || null };
  if (withItems) o.items = its.map(itemOut).map((x) => (pub ? { ...x, notes: undefined } : x));
  return o;
}
const listing = (lid) => DB.listings.find((l) => l.id === lid) || err(404, 'Listing not found');
const design = (did) => DB.designs.find((d) => d.id === did) || err(404, 'Design not found');
const itemById = (iid) => DB.items.find((i) => i.id === iid) || err(404, 'Item not found');
function ensureDesign(l) {
  let ds = DB.designs.filter((d) => d.listing_id === l.id);
  if (!ds.length) { const d = { id: id(), listing_id: l.id, name: 'Design 1', notes: '', budget: null, currency: 'CAD', shared: true, position: 0, created_at: now(), updated_at: now() }; DB.designs.push(d); ds = [d]; save(); }
  return ds.sort((a, b) => a.position - b.position);
}
async function model(l) {
  if (DB.models[l.id]) return JSON.parse(JSON.stringify(DB.models[l.id]));
  if (!l.house) err(404, 'Model not ready');
  if (!houseCache[l.house]) houseCache[l.house] = await (await fetch(l.house)).json();
  return JSON.parse(JSON.stringify(houseCache[l.house]));
}
async function houseWith(d) {
  const h = await model(listing(d.listing_id));
  h.myFurniture = itemsOf(d.id).map(itemOut).map(toViewerItem).filter(Boolean);
  return h;
}
const shared = (tok) => DB.listings.find((l) => l.share_token === tok && l.visibility !== 'private') || err(404, "This tour isn't shared");
const csvEsc = (v) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };

// ───────── product links: without a server the page can't be read, so we use what the link itself says ─────────
const VENDORS = { westelm: 'West Elm', potterybarn: 'Pottery Barn', rh: 'RH', crateandbarrel: 'Crate & Barrel', cb2: 'CB2', ikea: 'IKEA', wayfair: 'Wayfair',
  article: 'Article', structube: 'Structube', eq3: 'EQ3', anthropologie: 'Anthropologie', target: 'Target', amazon: 'Amazon', allmodern: 'AllModern',
  castlery: 'Castlery', burrow: 'Burrow', arhaus: 'Arhaus', schoolhouse: 'Schoolhouse', rejuvenation: 'Rejuvenation', hay: 'HAY', muuto: 'Muuto', ruggable: 'Ruggable' };
const WORDS = [['sectional', 'sectional'], ['pendant', 'chandelier|pendant|ceiling light|flush mount|lantern'], ['wallLight', 'sconce|wall light'],
  ['floorLamp', 'floor lamp|arc lamp'], ['tableLamp', 'table lamp|desk lamp|lamp'], ['rug', 'rug|runner'], ['mirror', 'mirror'], ['art', 'print|poster|canvas|wall art|painting'],
  ['curtains', 'curtain|drape'], ['plant', 'plant|planter|tree'], ['nightstand', 'nightstand|bedside'], ['bed', 'bed'], ['dresser', 'dresser|chest of drawers'],
  ['diningTable', 'dining table'], ['coffeeTable', 'coffee table'], ['sideTable', 'side table|end table|accent table'], ['console', 'console'], ['desk', 'desk'],
  ['sideboard', 'sideboard|buffet|credenza|media|tv stand|cabinet|storage'], ['bookcase', 'bookcase|bookshelf|shelf|shelving'], ['stool', 'stool'], ['bench', 'bench'],
  ['ottoman', 'ottoman|pouf'], ['armchair', 'armchair|accent chair|lounge chair|swivel'], ['chair', 'chair'], ['sofa', 'sofa|couch|loveseat|settee']];
export function guessFromUrl(url) {
  const u = new URL(/^https?:\/\//i.test(url) ? url : 'https://' + url);
  const host = u.hostname.replace(/^(www|shop)\./, '');
  const vendor = VENDORS[host.split('.')[0]] || host.split('.')[0].replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  const parts = u.pathname.split('/').filter((p) => p && !/^(products?|p|ip|dp|item|shop|en|ca|us|\w{0,3})$/i.test(p));
  let slug = parts.sort((a, b) => b.split('-').length - a.split('-').length)[0] || '';
  slug = slug.replace(/\.(html?|php|aspx?)$/, '').replace(/[-_](?:[a-z]?\d{4,}|[a-z]\d+[a-z0-9]*)$/i, '');
  const name = slug.split(/[-_]+/).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(' ') || 'New item';
  const hay = (name + ' ' + u.pathname).toLowerCase().replace(/[-_/]+/g, ' ');
  const category = (WORDS.find(([, re]) => new RegExp(`(^|[^a-z])(${re})s?([^a-z]|$)`).test(hay)) || ['decor'])[0];
  return { url: u.href, name, vendor, category, size_in: CAT[category].size.slice(), size_estimated: true, price: null,
    currency: host.endsWith('.ca') ? 'CAD' : 'USD', image_url: '', images: [], image: null, sku: '', description: '', dims_text: '', color: null, color_name: '',
    fetched: false, warnings: ['price', 'size', 'image'], error: 'the preview has no server to read store pages' };
}

// The hosted preview cannot fetch store pages, but where the page may ask Claude with web search it looks the product
// up by its link, store and name. Only the product link and the name read from it are sent. Null when unavailable.
let samplePromise = null;
async function askClaude(guess) {
  try {
    if (!window.claude || typeof window.claude.use !== 'function') return null;
    samplePromise = samplePromise || window.claude.use('sample');
    const sample = await samplePromise;
    if (!sample) return null;
    const lim = sample.limits ? await sample.limits() : {};
    if (!lim.webSearch) return null;
    const cats = Object.keys(CAT).join(', ');
    const v = await sample.json(`Find this furniture or decor product and report its details from the store's own listing.
Product page: ${guess.url}
Store: ${guess.vendor}. The link suggests it is called "${guess.name}".
Search the web for that exact product (store site first). Use only facts you find; leave a field null when you are not sure. Do not guess prices.
Reply with JSON only, this shape:
{"name": string, "vendor": string, "price": number|null, "currency": "CAD"|"USD"|..., "sku": string|null,
 "category": one of [${cats}], "width_in": number|null, "depth_in": number|null, "height_in": number|null, "dims_text": string|null,
 "color_name": string|null, "materials": string|null, "description": string|null (2-3 sentences),
 "specs": {label: value} (up to 10, e.g. Seat height, Weight capacity, Assembly), "availability": string|null,
 "images": [https image URLs from the store], "source_urls": [pages you used]}`, { webSearch: true, modelTier: 'default' });
    if (!v || typeof v !== 'object' || !v.name) return null;
    const num = (x) => (typeof x === 'number' && isFinite(x) && x > 0 ? x : null);
    const str = (x, n = 400) => (typeof x === 'string' ? x.slice(0, n) : '');
    const https = (a) => (Array.isArray(a) ? a.filter((u) => typeof u === 'string' && /^https:\/\//.test(u)).slice(0, 8) : []);
    const category = CAT[v.category] ? v.category : guess.category;
    const w = num(v.width_in), d = num(v.depth_in), hgt = num(v.height_in);
    const images = https(v.images);
    return { ...guess, name: str(v.name, 200) || guess.name, vendor: str(v.vendor, 80) || guess.vendor, sku: str(v.sku, 60),
      price: num(v.price), currency: /^[A-Z]{3}$/.test(v.currency) ? v.currency : guess.currency, category,
      size_in: w && d && hgt ? [w, d, hgt] : CAT[category].size.slice(), size_estimated: !(w && d && hgt),
      dims_text: str(v.dims_text, 200), color_name: str(v.color_name, 80), materials: str(v.materials, 300), description: str(v.description, 1200),
      specs: v.specs && typeof v.specs === 'object' && !Array.isArray(v.specs)
        ? Object.fromEntries(Object.entries(v.specs).filter(([, x]) => ['string', 'number'].includes(typeof x)).slice(0, 12).map(([a, x]) => [str(a, 60), str(String(x), 200)])) : {},
      availability: str(v.availability, 80), images, image_url: images[0] || '', image: images[0] || null, sources: https(v.source_urls),
      fetched: true, ai: true, error: null,
      warnings: [num(v.price) == null ? 'price' : null, !(w && d && hgt) ? 'size' : null].filter(Boolean) };
  } catch (e) {
    if (e && e.code === 'not_granted') samplePromise = Promise.resolve(null);
    return null;
  }
}

// ───────── routes ─────────
const R = [];
const on = (m, re, fn) => R.push([m, new RegExp('^' + re + '$'), fn]);
const patchable = (o, b, keys) => { for (const k of keys) if (k in b) o[k] = b[k]; };

on('POST', '/auth/(login|signup)', (b) => { if (b && b.name) DB.user.name = b.name; if (b && b.email) DB.user.email = b.email; save(); return { token: 'preview', user: DB.user }; });
on('POST', '/auth/logout', () => ({ ok: true }));
on('GET', '/me', () => DB.user);
on('PATCH', '/me', (b) => { patchable(DB.user, b, ['name', 'brokerage', 'phone']); save(); return DB.user; });

on('GET', '/listings', () => ({ listings: DB.listings.slice().reverse().map(listingOut) }));
on('POST', '/listings', (b) => {
  const l = { id: id(5), address: b.address || 'Untitled home', title: '', description: '', price: b.price ?? null, beds: b.beds ?? null, baths: b.baths ?? null, sqft: null,
    status: 'draft', visibility: 'private', share_token: null, rooms: [], summary: {}, error: null, cover_path: '', model_version: 0, created_at: now(), updated_at: now() };
  DB.listings.push(l); save(); return listingOut(l);
});
on('GET', '/listings/(\\w+)', (b, [lid]) => listingOut(listing(lid)));
on('PATCH', '/listings/(\\w+)', (b, [lid]) => {
  const l = listing(lid); patchable(l, b, ['address', 'title', 'description', 'price', 'beds', 'baths', 'sqft', 'visibility']);
  if (l.visibility !== 'private' && !l.share_token) l.share_token = id(8);
  l.updated_at = now(); save(); return listingOut(l);
});
on('DELETE', '/listings/(\\w+)', (b, [lid]) => {
  const ds = DB.designs.filter((d) => d.listing_id === lid).map((d) => d.id);
  DB.items = DB.items.filter((i) => !ds.includes(i.design_id)); DB.designs = DB.designs.filter((d) => d.listing_id !== lid);
  DB.listings = DB.listings.filter((l) => l.id !== lid); delete DB.models[lid]; delete DB.plans[lid]; save(); return null;
});
on('POST', '/listings/(\\w+)/share', (b, [lid]) => { const l = listing(lid); l.share_token = id(8); if (l.visibility === 'private') l.visibility = 'link'; save(); return { share_token: l.share_token, url: `#/s/${l.share_token}` }; });
on('DELETE', '/listings/(\\w+)/share', (b, [lid]) => { const l = listing(lid); l.share_token = null; l.visibility = 'private'; save(); return { ok: true }; });
on('POST', '/listings/(\\w+)/reprocess', (b, [lid]) => listingOut(listing(lid)));
on('GET', '/listings/(\\w+)/model', (b, [lid]) => model(listing(lid)));
on('GET', '/listings/(\\w+)/plan', (b, [lid]) => { listing(lid); return { plan: DB.plans[lid] || null }; });
on('PUT', '/listings/(\\w+)/plan', (b, [lid]) => {
  const l = listing(lid); DB.plans[lid] = b.plan; DB.models[lid] = b.house;
  l.status = 'ready'; l.model_version = (l.model_version || 0) + 1; l.rooms = (b.house.rooms || []).map((r) => ({ name: r.name }));
  l.summary = { ...(l.summary || {}), source: 'plan', floors: (b.house.levels || []).length, sqft: b.sqft || null }; if (!l.sqft && b.sqft) l.sqft = b.sqft;
  l.updated_at = now(); save(); return listingOut(l);
});

on('GET', '/listings/(\\w+)/designs', (b, [lid]) => ({ designs: ensureDesign(listing(lid)).map((d) => designOut(d, false)) }));
on('POST', '/listings/(\\w+)/designs', (b, [lid]) => {
  const l = listing(lid), n = DB.designs.filter((d) => d.listing_id === lid).length;
  const d = { id: id(), listing_id: l.id, name: b.name || `Design ${n + 1}`, notes: '', budget: b.budget ?? null, currency: b.currency || 'CAD', shared: b.shared ?? true, position: n, created_at: now(), updated_at: now() };
  DB.designs.push(d);
  if (b.copy_from) itemsOf(b.copy_from).forEach((i) => DB.items.push({ ...i, id: id(), design_id: d.id }));
  save(); return designOut(d);
});
on('GET', '/designs/(\\w+)', (b, [did]) => designOut(design(did)));
on('PATCH', '/designs/(\\w+)', (b, [did]) => { const d = design(did); patchable(d, b, ['name', 'notes', 'budget', 'currency', 'shared', 'position']); d.updated_at = now(); save(); return designOut(d); });
on('DELETE', '/designs/(\\w+)', (b, [did]) => { DB.designs = DB.designs.filter((d) => d.id !== did); DB.items = DB.items.filter((i) => i.design_id !== did); save(); return null; });
on('POST', '/designs/(\\w+)/duplicate', (b, [did]) => {
  const s = design(did), d = { ...s, id: id(), name: `${s.name} (copy)`, shared: false, position: DB.designs.filter((x) => x.listing_id === s.listing_id).length };
  DB.designs.push(d); itemsOf(did).forEach((i) => DB.items.push({ ...i, id: id(), design_id: d.id })); save(); return designOut(d);
});
on('GET', '/designs/(\\w+)/house', (b, [did]) => houseWith(design(did)));
on('GET', '/designs/(\\w+)/items.csv', (b, [did]) => {
  const rows = [['Room', 'Item', 'Vendor', 'SKU', 'Category', 'Finish', 'Width (in)', 'Depth (in)', 'Height (in)', 'Qty', 'Unit price', 'Subtotal', 'Currency', 'Status', 'Link', 'Notes']];
  for (const i of itemsOf(did)) rows.push([i.room, i.name, i.vendor, i.sku, i.category, i.finish, ...(i.size_in || []), i.qty, i.price ?? '', ((i.price || 0) * (i.qty || 0)).toFixed(2), i.currency, i.status, i.url, i.notes]);
  return { csv: rows.map((r) => r.map(csvEsc).join(',')).join('\n'), filename: design(did).name + '.csv' };
});
on('POST', '/designs/(\\w+)/items', (b, [did]) => {
  const d = design(did), i = item({ ...b, design_id: did, listing_id: d.listing_id, position: itemsOf(did).length, currency: b.currency || d.currency });
  if (!b.size_in) i.size_in = (CAT[i.category] || CAT.decor).size.slice();
  DB.items.push(i); save(); return itemOut(i);
});
on('PATCH', '/items/(\\w+)', (b, [iid]) => {
  const i = itemById(iid);
  patchable(i, b, ['url', 'name', 'vendor', 'sku', 'price', 'currency', 'qty', 'image_url', 'category', 'size_in', 'color', 'accent', 'finish', 'dims_text', 'description', 'room', 'status', 'notes', 'level', 'at', 'face', 'elev', 'viewer', 'position', 'design_id']);
  if (b.unplace) { i.level = null; i.at = null; }
  i.updated_at = now(); save(); return itemOut(i);
});
on('DELETE', '/items/(\\w+)', (b, [iid]) => { DB.items = DB.items.filter((i) => i.id !== iid); save(); return null; });
on('POST', '/items/(\\w+)/duplicate', (b, [iid]) => {
  const s = itemById(iid), c = { ...s, id: id(), position: itemsOf(s.design_id).length, at: s.at ? [s.at[0] + 1.5, s.at[1] + 1.5] : null };
  DB.items.push(c); save(); return itemOut(c);
});
on('GET', '/items', (b, m, q) => {
  let rows = DB.items.map((i) => ({ i, d: DB.designs.find((d) => d.id === i.design_id) })).filter((r) => r.d);
  if (q.get('listing')) rows = rows.filter((r) => r.d.listing_id === q.get('listing'));
  if (q.get('q')) { const s = q.get('q').toLowerCase(); rows = rows.filter((r) => `${r.i.name} ${r.i.vendor} ${r.i.notes} ${r.i.sku}`.toLowerCase().includes(s)); }
  return { items: rows.map(({ i, d }) => { const l = DB.listings.find((x) => x.id === d.listing_id) || {}; return { ...itemOut(i), design_name: d.name, listing_address: l.title || l.address }; }),
    totals: totals(rows.map((r) => r.i)) };
});
on('POST', '/import/product', async (b) => {
  let guess; try { guess = guessFromUrl(b.url); } catch { err(400, 'Paste a link that starts with http:// or https://'); }
  return (await askClaude(guess)) || guess;
});

on('GET', '/public/([\\w-]+)', (b, [tok]) => { const l = shared(tok); const o = listingOut(l); delete o.share_token; o.agent = { name: DB.user.name, brokerage: DB.user.brokerage, email: DB.user.email, phone: DB.user.phone }; return o; });
on('GET', '/public/([\\w-]+)/model', (b, [tok]) => model(shared(tok)));
on('GET', '/public/([\\w-]+)/designs', (b, [tok]) => { const l = shared(tok); return { designs: DB.designs.filter((d) => d.listing_id === l.id && d.shared).map((d) => designOut(d, true, true)) }; });
on('GET', '/public/([\\w-]+)/designs/(\\w+)/house', (b, [tok, did]) => { const l = shared(tok), d = design(did); if (d.listing_id !== l.id || !d.shared) err(404, 'Design not found'); return houseWith(d); });

export async function mockApi(method, path, body) {
  load();
  const [p, qs] = path.split('?');
  for (const [m, re, fn] of R) {
    const hit = m === method && re.exec(p);
    if (hit) {
      await new Promise((r) => setTimeout(r, 60));   // feel like a network call
      return fn(body || {}, hit.slice(1), new URLSearchParams(qs || ''));
    }
  }
  err(404, 'Not found');
}
