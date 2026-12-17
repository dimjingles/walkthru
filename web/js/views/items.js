// Item directory: every piece added to any design, with prices, rooms, status and links. Used for one listing (its
// Items tab) and across all listings (Items in the main menu).
import { get, patch } from '../api.js';
import { DEMO } from '../config.js';
import { CATEGORIES, STATUSES, catLabel, statusLabel } from '../furniture.js';
import { bg, clear, dims, h, icon, money, plural, saveText, toast } from '../ui.js';

export async function renderItems(root) {
  root.append(h('div.page-head', h('div.titles', h('div.eyebrow', 'Everything you have added'), h('h1', 'Item directory'))));
  const body = h('div'); root.append(body);
  return itemDirectory(body, {});
}

export async function itemDirectory(root, { listing }) {
  const F = { q: '', listing: '', design: '', room: '', category: '', status: '' };
  let sort = { key: 'room', dir: 1 };
  const data = await get('/items' + (listing ? `?listing=${listing.id}` : ''));
  const all = data.items;
  const tableWrap = h('div.card.table-wrap'), cards = h('div.icards.card'), summary = h('div.card.pad.summary.stack');
  const filters = h('div.toolbar.no-print');
  root.append(filters, h('div.dir-layout', h('div', tableWrap, cards), summary));

  if (!all.length) {
    clear(root, h('div.card.empty', icon('list'), h('h2', 'No items yet'),
      h('p', 'Open a listing in the Design studio and paste a product link. Everything you add shows up here with its price, room and status.'),
      listing ? h('a.btn.primary', { href: `#/listings/${listing.id}/studio` }, 'Open design studio') : h('a.btn.primary', { href: '#/' }, 'Go to listings')));
    return;
  }

  const uniq = (k) => [...new Set(all.map((i) => i[k]).filter(Boolean))].sort();
  const sel = (key, label, options) => h('select', { 'aria-label': label, style: { width: 'auto' }, onchange: (e) => { F[key] = e.target.value; draw(); } },
    h('option', { value: '' }, label), options.map(([v, t]) => h('option', { value: v }, t)));
  const designs = [...new Map(all.map((i) => [i.design_id, i.design_name + (listing ? '' : ' · ' + i.listing_address)])).entries()];
  filters.append(...[
    h('input.search', { type: 'search', placeholder: 'Search items, vendors, notes', 'aria-label': 'Search items', oninput: (e) => { F.q = e.target.value.toLowerCase(); draw(); } }),
    !listing && uniq('listing_address').length > 1 ? sel('listing', 'All homes', [...new Map(all.map((i) => [i.listing_id, i.listing_address])).entries()]) : null,
    designs.length > 1 ? sel('design', 'All designs', designs) : null,
    uniq('room').length > 1 ? sel('room', 'All rooms', uniq('room').map((r) => [r, r])) : null,
    sel('category', 'All types', CATEGORIES.filter(([k]) => all.some((i) => i.category === k)).map(([k, l]) => [k, l])),
    sel('status', 'Any status', STATUSES.filter(([k]) => all.some((i) => i.status === k))),
    h('span.spacer'),
    h('button.btn', { type: 'button', onclick: () => exportCsv(rows()) }, icon('download'), 'CSV'),
    DEMO ? null : h('button.btn', { type: 'button', onclick: () => window.print() }, icon('print'), 'Print')].filter(Boolean));

  const val = (i, k) => k === 'subtotal' ? (i.price || 0) * (i.qty || 0) : k === 'price' ? (i.price ?? -1) : (i[k] ?? '').toString().toLowerCase();
  function rows() {
    return all.filter((i) => (!F.listing || i.listing_id === F.listing) && (!F.design || i.design_id === F.design) && (!F.room || i.room === F.room)
      && (!F.category || i.category === F.category) && (!F.status || i.status === F.status)
      && (!F.q || `${i.name} ${i.vendor} ${i.notes || ''} ${i.sku} ${i.finish} ${i.room}`.toLowerCase().includes(F.q)))
      .sort((a, b) => { const x = val(a, sort.key), y = val(b, sort.key); return (x < y ? -1 : x > y ? 1 : 0) * sort.dir || a.position - b.position; });
  }
  const studioLink = (i) => `#/listings/${i.listing_id}/studio/${i.design_id}`;
  const statusSel = (i) => h('select', { 'aria-label': 'Status', onchange: async (e) => {
    const v = e.target.value; try { await patch('/items/' + i.id, { status: v }); i.status = v; drawSummary(rows()); toast(`${i.name}: ${statusLabel(v)}`); } catch (ex) { toast(ex.message, { error: true }); }
  } }, STATUSES.map(([k, l]) => h('option', { value: k, selected: k === i.status }, l)));

  function th(key, label, cls) {
    return h('th' + (cls ? '.' + cls : ''), { 'aria-sort': sort.key === key ? (sort.dir > 0 ? 'ascending' : 'descending') : null, scope: 'col',
      onclick: () => { sort = { key, dir: sort.key === key ? -sort.dir : 1 }; draw(); } }, label, sort.key === key ? (sort.dir > 0 ? ' ↑' : ' ↓') : '');
  }
  const open = new Set();
  function toggle(i) { open.has(i.id) ? open.delete(i.id) : open.add(i.id); draw(); }

  // Everything read from the product page: photos, description, size, materials, specs and where it came from.
  function details(i) {
    const d = i.details || {};
    const photos = [...new Set([i.image, ...(d.photos || d.images || [])].filter(Boolean))].slice(0, 8);
    const big = h('div.big', { style: bg(photos[0]) });
    const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return u; } };
    const facts = [
      ['Store', i.vendor], ['SKU', i.sku], ['Type', catLabel(i.category)], ['Size', dims(i.size_in)],
      ['Colour / finish', i.finish], ['Materials', d.materials], ['Availability', d.availability], ['Option', d.variant],
      ['Price', i.price == null ? null : money(i.price, i.currency, { cents: i.price % 1 !== 0 })],
      ['Room', [i.room, i.design_name].filter(Boolean).join(' · ')]].filter(([, v]) => v);
    return h('div.item-detail',
      photos.length ? h('div.gallery', big, photos.length > 1 ? h('div.strip', photos.map((u) => h('button.ph', { type: 'button', style: bg(u), 'aria-label': 'Show photo', onclick: () => Object.assign(big.style, bg(u)) }))) : null) : null,
      h('div.stack',
        i.description ? h('p.desc', i.description) : null,
        h('dl.dl.tight', facts.map(([k, v]) => [h('dt', k), h('dd', v)])),
        Object.keys(d.specs || {}).length ? [h('h4', 'From the product page'), h('dl.dl.tight', Object.entries(d.specs).map(([k, v]) => [h('dt', k), h('dd', String(v))]))] : null,
        i.notes ? h('p.small', h('b', 'Notes: '), i.notes) : null,
        h('div.row', { style: { gap: '6px', flexWrap: 'wrap' } },
          i.url ? h('a.btn.sm', { href: i.url, target: '_blank', rel: 'noopener noreferrer' }, icon('ext'), 'Product page') : null,
          h('a.btn.sm', { href: studioLink(i) }, icon('cube'), 'See it in 3D')),
        (d.sources || []).filter((u) => u !== i.url).length ? h('p.tiny.muted', 'Details also checked on ', d.sources.filter((u) => u !== i.url).map(host).join(', '), '.') : null));
  }

  function draw() {
    const list = rows();
    const total = list.reduce((a, i) => a + (i.price || 0) * (i.qty || 0), 0);
    const cur = (list[0] && list[0].currency) || 'CAD';
    clear(tableWrap, h('table.items',
      h('thead', h('tr', h('th', { 'aria-label': 'Photo' }), th('name', 'Item'), th('room', 'Room'), !listing ? th('listing_address', 'Home') : null,
        th('design_name', 'Design'), th('status', 'Status'), th('qty', 'Qty', 'r'), th('price', 'Unit', 'r'), th('subtotal', 'Subtotal', 'r'), h('th', { 'aria-label': 'Links' }))),
      h('tbody', list.flatMap((i) => [h('tr' + (open.has(i.id) ? '.open' : ''),
        h('td', h('div.thumb', { style: bg(i.image) })),
        h('td', h('button.linkish.name', { type: 'button', 'aria-expanded': String(open.has(i.id)), title: 'Show details', onclick: () => toggle(i) }, i.name, h('span.chev', open.has(i.id) ? ' ▾' : ' ▸')), h('div.tiny.muted', [i.vendor, catLabel(i.category), i.finish].filter(Boolean).join(' · ')), h('div.tiny.muted', dims(i.size_in))),
        h('td', i.room || h('span.muted', '—')),
        !listing ? h('td.small', i.listing_address) : null,
        h('td.small', h('a', { href: studioLink(i) }, i.design_name)),
        h('td', statusSel(i)),
        h('td.r.num', i.qty),
        h('td.r.num', i.price == null ? h('span.muted', '—') : money(i.price, i.currency, { cents: i.price % 1 !== 0 })),
        h('td.r.num', i.price == null ? h('span.muted', '—') : h('b', money(i.price * (i.qty || 0), i.currency, { cents: (i.price * (i.qty || 0)) % 1 !== 0 }))),
        h('td.r.links', h('div.row', { style: { justifyContent: 'flex-end', gap: '2px' } },
          i.url ? h('a.btn.sm.ghost.icon', { href: i.url, target: '_blank', rel: 'noopener noreferrer', title: 'Product page', 'aria-label': 'Product page' }, icon('ext')) : null,
          h('a.btn.sm.ghost.icon', { href: studioLink(i), title: 'Open in studio', 'aria-label': 'Open in studio' }, icon('cube'))))),
        open.has(i.id) ? h('tr.detail-row', h('td', { colspan: listing ? 9 : 10 }, details(i))) : null].filter(Boolean))),
      h('tfoot', h('tr', h('td'), h('td', plural(list.length, 'item')), h('td', { colspan: listing ? 3 : 4 }), h('td.r.num', list.reduce((a, i) => a + (i.qty || 0), 0)), h('td'),
        h('td.r.num', money(total, cur, { cents: total % 1 !== 0 })), h('td')))));
    clear(cards, list.map((i) => h('div.irow',
      h('div.thumb', { style: bg(i.image) }),
      h('div.grow', h('button.linkish.name', { type: 'button', 'aria-expanded': String(open.has(i.id)), onclick: () => toggle(i) }, i.name, h('span.chev', open.has(i.id) ? ' ▾' : ' ▸')), h('div.meta', [i.room, i.vendor].filter(Boolean).join(' · ')), h('div.meta', statusLabel(i.status), listing ? '' : ' · ' + i.listing_address),
        h('div.row', { style: { marginTop: '6px', gap: '6px' } }, i.url ? h('a.btn.sm', { href: i.url, target: '_blank', rel: 'noopener noreferrer' }, 'Product ↗') : null, h('a.btn.sm', { href: studioLink(i) }, 'Studio'))),
      h('div.price.num', money((i.price || 0) * (i.qty || 0), i.currency), i.qty > 1 ? h('div.tiny.muted', `${i.qty} × ${money(i.price, i.currency)}`) : null),
      open.has(i.id) ? h('div.full', details(i)) : null)),
      h('div', { style: { padding: '12px 16px', fontWeight: 700, display: 'flex', justifyContent: 'space-between' } }, h('span', plural(list.length, 'item')), h('span', money(total, cur))));
    drawSummary(list);
  }

  function drawSummary(list) {
    const cur = (list[0] && list[0].currency) || 'CAD';
    const sum = (key) => { const m = {}; for (const i of list) { const k = key(i); m[k] = (m[k] || 0) + (i.price || 0) * (i.qty || 0); } return Object.entries(m).sort((a, b) => b[1] - a[1]); };
    const total = list.reduce((a, i) => a + (i.price || 0) * (i.qty || 0), 0);
    const bars = (entries) => entries.map(([k, v]) => [h('div.bar', h('span.ellipsis', k), h('b.num', money(v, cur))), h('div.progress', h('i', { style: { width: (total ? v / total * 100 : 0) + '%' } }))]);
    const noPrice = list.filter((i) => i.price == null).length;
    const ordered = list.filter((i) => ['ordered', 'delivered'].includes(i.status)).reduce((a, i) => a + (i.price || 0) * (i.qty || 0), 0);
    clear(summary,
      h('div', h('div.eyebrow', 'Total'), h('div.num', { style: { fontSize: '28px', fontWeight: 700 } }, money(total, cur)),
        h('div.small.muted', plural(list.length, 'item'), ' · ', plural(list.reduce((a, i) => a + (i.qty || 0), 0), 'piece'))),
      h('dl.dl', h('dt', 'Ordered or delivered'), h('dd.num', money(ordered, cur)), h('dt', 'Still to buy'), h('dd.num', money(total - ordered, cur)),
        noPrice ? [h('dt', 'Missing a price'), h('dd', String(noPrice))] : null),
      h('h3', 'By room'), h('div', bars(sum((i) => i.room || 'No room yet'))),
      h('h3', 'By type'), h('div', bars(sum((i) => catLabel(i.category)))),
      new Set(list.map((i) => i.currency)).size > 1 ? h('p.tiny.muted', 'Items are priced in more than one currency; totals add the numbers as they are.') : null);
  }

  function exportCsv(list) {
    const esc = (v) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    const head = ['Home', 'Design', 'Room', 'Item', 'Vendor', 'SKU', 'Type', 'Finish', 'Width (in)', 'Depth (in)', 'Height (in)', 'Qty', 'Unit price', 'Subtotal', 'Currency', 'Status', 'Link', 'Notes'];
    const lines = [head, ...list.map((i) => [i.listing_address || (listing && (listing.title || listing.address)), i.design_name, i.room, i.name, i.vendor, i.sku, catLabel(i.category), i.finish,
      ...(i.size_in || ['', '', '']), i.qty, i.price ?? '', ((i.price || 0) * (i.qty || 0)).toFixed(2), i.currency, statusLabel(i.status), i.url, i.notes])];
    saveText(lines.map((r) => r.map(esc).join(',')).join('\n'), `walkthru-items${listing ? '-' + (listing.address || '').replace(/[^\w]+/g, '-') : ''}.csv`);
  }
  draw();
}
