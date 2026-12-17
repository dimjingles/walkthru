import { authedImage, get, post } from '../api.js';
import { go } from '../main.js';
import { bg, clear, h, icon, modal, money, plural, toast } from '../ui.js';

export const STATUS_LABEL = { draft: 'Draft', uploading: 'Uploading', processing: 'Processing', ready: 'Ready', failed: 'Needs attention' };

export function statusBadge(s) { return h('span.badge.' + s, h('span.dot'), STATUS_LABEL[s] || s); }

export function facts(l) {
  const f = [];
  if (l.beds != null) f.push(h('span', h('b', String(l.beds)), ' bd'));
  if (l.baths != null) f.push(h('span', h('b', String(l.baths)), ' ba'));
  if (l.sqft) f.push(h('span', h('b', Math.round(l.sqft).toLocaleString()), ' sq ft'));
  if (l.rooms && l.rooms.length) f.push(h('span', plural(l.rooms.length, 'room')));
  return h('div.facts', f);
}

export async function newListing() {
  const body = h('div.stack',
    h('label.field', 'Address', h('input', { name: 'address', required: true, placeholder: '30 Caroline Avenue, Toronto', maxlength: 300 })),
    h('div.grid3',
      h('label.field', 'Price', h('input', { name: 'price', type: 'number', min: 0, step: 1000, inputmode: 'numeric' })),
      h('label.field', 'Beds', h('input', { name: 'beds', type: 'number', min: 0, step: 1 })),
      h('label.field', 'Baths', h('input', { name: 'baths', type: 'number', min: 0, step: 0.5 }))),
    h('fieldset.field.howto', h('legend', 'How will you make the 3D model?'),
      h('label.check', h('input', { type: 'radio', name: 'how', value: 'draw', checked: true }), h('span', h('b', 'Draw the floor plan here'), h('br'), h('span.tiny.muted', 'Rooms, doors and windows, in a few minutes. Trace the listing\'s floor plan if you have one.'))),
      h('label.check', h('input', { type: 'radio', name: 'how', value: 'scan' }), h('span', h('b', 'Scan it with the Walkthru app'), h('br'), h('span.tiny.muted', 'On an iPhone or iPad with LiDAR. Sign in with this account and pick this listing.')))));
  const form = await modal('New listing', body, [{ label: 'Cancel', value: null }, { label: 'Create listing', primary: true }]);
  if (!form) return null;
  const f = Object.fromEntries(new FormData(form));
  const data = { address: f.address.trim() };
  for (const k of ['price', 'beds', 'baths']) if (f[k] !== '') data[k] = Number(f[k]);
  const l = await post('/listings', data);
  toast('Listing created');
  go(f.how === 'draw' ? `/listings/${l.id}/plan` : '/listings/' + l.id);
  return l;
}

export async function renderListings(root) {
  let filter = 'all', q = '';
  const grid = h('div.listing-grid');
  const counts = {};
  const chips = h('div.chips', { role: 'group', 'aria-label': 'Filter by status' });
  const search = h('input.search', { type: 'search', placeholder: 'Search address', 'aria-label': 'Search listings', oninput: () => { q = search.value.toLowerCase(); draw(); } });
  root.append(
    h('div.page-head', h('div.titles', h('div.eyebrow', 'Your homes'), h('h1', 'Listings')),
      h('button.btn.primary', { onclick: () => newListing().catch((e) => toast(e.message, { error: true })) }, icon('plus'), 'New listing')),
    h('div.toolbar', search, chips), grid);
  clear(grid, [0, 1, 2].map(() => h('div.card', h('div.skeleton', { style: { aspectRatio: '16/10' } }), h('div', { style: { padding: '14px' } }, h('div.skeleton', { style: { height: '18px', width: '60%' } })))));

  const { listings } = await get('/listings');
  for (const l of listings) counts[l.status] = (counts[l.status] || 0) + 1;
  const opts = [['all', `All (${listings.length})`], ...Object.keys(STATUS_LABEL).filter((s) => counts[s]).map((s) => [s, `${STATUS_LABEL[s]} (${counts[s]})`])];
  chips.append(...opts.map(([k, label]) => h('button.chip', { type: 'button', 'aria-pressed': String(k === filter), onclick: (e) => {
    filter = k; [...chips.children].forEach((c) => c.setAttribute('aria-pressed', String(c === e.currentTarget))); draw();
  } }, label)));
  chips.hidden = listings.length < 2;

  function card(l) {
    const cover = h('div.cover', l.cover_url ? null : h('div.ph', (l.address || '?').replace(/^\d+\s*/, '').slice(0, 1).toUpperCase()), statusBadge(l.status));
    if (l.cover_url) authedImage(l.cover_url).then((u) => { if (u) Object.assign(cover.style, bg(u)); else cover.prepend(h('div.ph', (l.address || '?').slice(0, 1))); });
    return h('a.card.lcard', { href: '#/listings/' + l.id },
      cover,
      h('div.body',
        l.price ? h('div.price', money(l.price)) : null,
        h('div', { style: { fontWeight: 600 } }, l.title || l.address),
        l.title && l.title !== l.address ? h('div.small.muted', l.address) : null,
        facts(l),
        l.status === 'processing' && l.job ? h('div.tiny.muted', 'Processing: ', l.job.step || 'queued') : null,
        l.status === 'draft' ? h('div.tiny.muted', 'Waiting for a scan from the app') : null));
  }

  function draw() {
    const rows = listings.filter((l) => (filter === 'all' || l.status === filter) && (!q || `${l.address} ${l.title}`.toLowerCase().includes(q)));
    if (!listings.length) {
      clear(grid, h('div.card.empty', { style: { gridColumn: '1/-1' } }, icon('home'), h('h2', 'Add your first home'),
        h('p', 'Create a listing, scan it room by room with the Walkthru app, and you get a 3D tour to walk, furnish and share.'),
        h('button.btn.primary', { onclick: () => newListing() }, icon('plus'), 'New listing')));
      return;
    }
    clear(grid, rows.length ? rows.map(card) : h('p.muted', { style: { gridColumn: '1/-1' } }, 'No listings match.'));
  }
  draw();
}
