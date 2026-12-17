import { shareUrl, viewerBase } from '../config.js';
import { del, get, patch, post } from '../api.js';
import { go } from '../main.js';
import { toViewerItem } from '../furniture.js';
import { ago, bg, clear, confirmDialog, copyText, h, icon, menu, money, plural, toast } from '../ui.js';
import { Viewer, fullscreenButton, viewerBar } from '../viewer.js';
import { facts, statusBadge } from './listings.js';
import { itemDirectory } from './items.js';

const TABS = [['overview', 'Overview'], ['studio', 'Design studio'], ['items', 'Items'], ['settings', 'Settings']];

export async function renderListing(root, lid, tab) {
  const l = await get('/listings/' + lid);
  document.title = (l.title || l.address) + ' · Walkthru';
  const head = h('div.lhead',
    h('div.grow.stack', { style: { gap: '6px' } },
      h('a.small.muted', { href: '#/', style: { textDecoration: 'none' } }, '‹ Listings'),
      h('div.row.wrap', h('h1', l.title || l.address), statusBadge(l.status)),
      h('div.row.wrap.small.muted', l.title && l.title !== l.address ? h('span', l.address) : null, l.price ? h('b', { style: { color: 'var(--ink)' } }, money(l.price)) : null, facts(l))),
    h('div.row.actions',
      l.status === 'ready' && (l.summary || {}).source === 'plan' ? h('a.btn', { href: `#/listings/${lid}/plan` }, icon('edit'), 'Edit floor plan') : null,
      l.status === 'ready' ? h('a.btn.brass', { href: `#/listings/${lid}/studio` }, icon('sofa'), 'Design studio') : null,
      h('button.btn', { onclick: () => shareDialog(l) }, icon('share'), 'Share')));
  const tabs = h('nav.tabs', { 'aria-label': 'Listing sections' }, TABS.map(([k, label]) =>
    h('a', { href: k === 'studio' ? `#/listings/${lid}/studio` : `#/listings/${lid}/${k}`, 'aria-current': k === tab ? 'page' : null }, label)));
  const body = h('div');
  root.append(head, tabs, body);
  if (tab === 'items') return itemDirectory(body, { listing: l });
  if (tab === 'settings') return settings(body, l);
  return overview(body, l);
}

async function overview(root, l) {
  const frame = h('div.viewer-frame');
  const left = h('div.stack', frame);
  const right = h('div.stack');
  root.append(h('div.overview', left, right));
  let viewer = null, poll = null;
  const designsP = get(`/listings/${l.id}/designs`);

  if (l.status === 'ready') {
    const designs = (await designsP).designs;
    const first = designs[0];
    const house = await get(first ? `/designs/${first.id}/house` : `/listings/${l.id}/model`);
    viewer = new Viewer(viewerBase(l.id), house, { furnish: 'mine' });
    const pick = h('select', { 'aria-label': 'Furnishing', onchange: async () => {
      if (pick.value === 'empty') { viewer.send('setFurnish', { value: 'empty' }); return; }
      if (pick.value === 'designer') { viewer.send('setFurnish', { value: 'designer' }); return; }
      const d = await get('/designs/' + pick.value);
      viewer.setItems(d.items.map(toViewerItem).filter(Boolean));
    } }, designs.map((d) => h('option', { value: d.id }, d.name)),
      (house.levels || []).some((L) => (L.furniture || []).length) ? h('option', { value: 'designer' }, 'Original staging') : null,
      h('option', { value: 'empty' }, 'Empty rooms'));
    const bar = viewerBar(viewer); bar.append(pick);
    frame.append(...[viewer.frame, bar, fullscreenButton(frame)].filter(Boolean));
    if (house.rooms && house.rooms.length) {
      left.append(h('div.card.pad.stack', h('h3', 'Rooms'), h('div.rooms-list', house.rooms.map((r) =>
        h('button', { type: 'button', onclick: () => { viewer.send('goRoom', { name: r.name }); bar.setMode('walk'); frame.scrollIntoView({ behavior: 'smooth', block: 'center' }); } }, r.name)))));
    }
  } else {
    const msg = {
      draft: ['Waiting for a scan', 'Open the Walkthru app on an iPhone or iPad with LiDAR, sign in, and scan this listing room by room. The 3D tour appears here when it is processed.'],
      uploading: ['Uploading the scan', 'The app is sending the scan. Keep it open until the upload finishes.'],
      processing: ['Building the 3D tour', 'This usually takes a few minutes. ' + (l.job && l.job.step ? 'Now: ' + l.job.step + '.' : '')],
      failed: ['The scan could not be processed', l.error || 'Try reprocessing, or rescan the rooms that had warnings.'],
    }[l.status] || ['Not ready yet', ''];
    if (l.status === 'draft') msg[1] = 'Draw the floor plan here to make the 3D model in a few minutes, or scan the home with the Walkthru app on an iPhone or iPad with LiDAR.';
    frame.append(h('div.notready', h('div.stack', icon('cube'), h('h2', l.status === 'draft' ? 'No 3D model yet' : msg[0]), h('p', { style: { color: '#c6ced6' } }, msg[1]),
      h('div.row.wrap', { style: { justifyContent: 'center' } },
        l.status === 'draft' || l.status === 'failed' ? h('a.btn.brass', { href: `#/listings/${l.id}/plan` }, icon('edit'), 'Draw the floor plan') : null,
        l.status === 'failed' ? h('button.btn', { onclick: async () => { await post(`/listings/${l.id}/reprocess`); toast('Reprocessing started'); go(`/listings/${l.id}`); } }, 'Reprocess') : null))));
    if (l.status === 'processing' || l.status === 'uploading') {
      const started = Date.now();
      poll = setInterval(async () => {
        const n = await get('/listings/' + l.id).catch(() => null);
        if ((n && n.status !== l.status) || Date.now() - started > 30 * 60 * 1000) { clearInterval(poll); if (n && n.status !== l.status) location.reload(); }
      }, 8000);
    }
  }

  left.append(h('div.stats',
    h('div', h('div.v', l.price ? money(l.price) : '—'), h('div.k', 'Price')),
    h('div', h('div.v', l.beds ?? '—'), h('div.k', 'Bedrooms')),
    h('div', h('div.v', l.baths ?? '—'), h('div.k', 'Bathrooms')),
    h('div', h('div.v', l.sqft ? Math.round(l.sqft).toLocaleString() : '—'), h('div.k', 'Square feet'))));
  left.append(h('div.card.pad.stack', h('div.row', h('h3.grow', 'Description'), h('a.btn.sm.ghost', { href: `#/listings/${l.id}/settings` }, icon('edit'), 'Edit')),
    l.description ? h('p', { style: { whiteSpace: 'pre-wrap' } }, l.description) : h('p.muted', 'No description yet.')));
  if ((l.rooms || []).some((r) => (r.warnings || []).length)) {
    left.append(h('div.card.pad.stack', h('h3', 'Scan notes'), (l.rooms || []).filter((r) => (r.warnings || []).length).map((r) =>
      h('div.small', h('b', r.name + ': '), r.warnings.join('; ')))));
  }

  // designs
  const { designs } = await designsP;
  right.append(h('div.card.pad.stack',
    h('div.row', h('h3.grow', 'Designs'), l.status === 'ready' ? h('a.btn.sm', { href: `#/listings/${l.id}/studio` }, 'Open studio') : null),
    h('div.dcards', designs.map((d) => h('a.dcard', { href: `#/listings/${l.id}/studio/${d.id}` },
      h('div.thumb', { style: bg(d.cover) }),
      h('div.grow', h('div', { style: { fontWeight: 600 } }, d.name), h('div.tiny.muted', plural(d.totals.count, 'item'), ' · ', d.shared ? 'Shared with clients' : 'Private')),
      h('div', { style: { fontWeight: 700 } }, money(d.totals.total, d.currency))))),
    h('p.tiny.muted', 'A design is a furnishing plan: real products placed in the rooms, with prices. Make several to compare.')));
  // sharing
  right.append(shareCard(l));
  right.append(h('div.card.pad', h('dl.dl',
    h('dt', 'Status'), h('dd', statusBadge(l.status)),
    h('dt', 'Created'), h('dd', ago(l.created_at)),
    h('dt', 'Updated'), h('dd', ago(l.updated_at)),
    l.summary && l.summary.floors ? [h('dt', 'Floors'), h('dd', String(l.summary.floors))] : null,
    h('dt', 'Model version'), h('dd', String(l.model_version || 0)))));
  return () => { if (viewer) viewer.destroy(); clearInterval(poll); };
}

function shareCard(l) {
  const card = h('div.card.pad.stack');
  const draw = () => {
    const url = l.share_token && l.visibility !== 'private' ? shareUrl(l.share_token) : null;
    clear(card,
      h('div.row', h('h3.grow', 'Client link'), h('span.badge', l.visibility === 'private' ? 'Off' : l.visibility === 'public' ? 'Public' : 'Anyone with the link')),
      url ? h('div.share-box', h('input', { value: url, readonly: true, onfocus: (e) => e.target.select(), 'aria-label': 'Share link' }),
        h('button.btn', { onclick: () => copyText(url) }, icon('copy'), 'Copy')) :
        h('p.small.muted', 'Turn on the link to let clients walk the tour and see the furnishing plans you share, on any phone or computer. No account needed.'),
      h('div.row.wrap',
        url ? h('a.btn.sm', { href: url, target: '_blank', rel: 'noopener' }, icon('eye'), 'Preview as client') : null,
        h('button.btn.sm' + (url ? '' : '.primary'), { onclick: async () => {
          if (url) { await del(`/listings/${l.id}/share`); l.visibility = 'private'; l.share_token = null; toast('Link turned off'); }
          else { const r = await post(`/listings/${l.id}/share`); l.share_token = r.share_token; l.visibility = 'link'; toast('Link is on'); }
          draw();
        } }, url ? 'Turn off link' : 'Turn on client link'),
        url ? h('button.btn.sm.ghost', { onclick: (e) => menu(e.currentTarget, [
          { label: 'New link (old one stops working)', fn: async () => { const r = await post(`/listings/${l.id}/share`); l.share_token = r.share_token; draw(); toast('New link made'); } },
          { label: l.visibility === 'public' ? 'Unlist from gallery' : 'List publicly', fn: async () => { const n = await patch(`/listings/${l.id}`, { visibility: l.visibility === 'public' ? 'link' : 'public' }); Object.assign(l, n); draw(); } },
        ]) }, icon('more')) : null));
  };
  draw();
  return card;
}

function shareDialog(l) {
  import('../ui.js').then(({ modal }) => modal('Share ' + (l.title || l.address), shareCard(l), [{ label: 'Done', primary: true, value: true }]));
}

function settings(root, l) {
  const f = (name, label, attrs = {}) => h('label.field', label, h(attrs.tag || 'input', { name, value: l[name] ?? '', ...attrs, tag: null }));
  const err = h('div.error', { hidden: true });
  const form = h('form.card.pad.stack', { style: { maxWidth: '720px' }, onsubmit: async (e) => {
    e.preventDefault(); err.hidden = true;
    const d = Object.fromEntries(new FormData(form));
    const body = { address: d.address.trim(), title: d.title.trim(), description: d.description };
    for (const k of ['price', 'beds', 'baths', 'sqft']) if (d[k] !== '') body[k] = Number(d[k]);
    try { Object.assign(l, await patch('/listings/' + l.id, body)); toast('Saved'); } catch (ex) { err.textContent = ex.message; err.hidden = false; }
  } },
    h('h2', 'Listing details'), err,
    f('address', 'Address', { required: true, maxlength: 300 }),
    f('title', 'Title', { maxlength: 200, placeholder: 'e.g. Sunny semi near Withrow Park' }),
    h('div.grid2', f('price', 'Price', { type: 'number', min: 0, step: 1000 }), f('sqft', 'Square feet', { type: 'number', min: 0 })),
    h('div.grid2', f('beds', 'Bedrooms', { type: 'number', min: 0, step: 1 }), f('baths', 'Bathrooms', { type: 'number', min: 0, step: 0.5 })),
    h('label.field', 'Description', h('textarea', { name: 'description', rows: 6, maxlength: 20000 }, l.description || '')),
    h('div.row', h('button.btn.primary', { type: 'submit' }, 'Save changes')));
  const danger = h('div.card.pad.stack', { style: { maxWidth: '720px', marginTop: '18px' } },
    h('h2', 'Delete listing'), h('p.small.muted', 'Deletes the scan, the 3D tour, every design and its items. Client links stop working. This cannot be undone.'),
    h('div', h('button.btn.danger', { onclick: async () => {
      if (!await confirmDialog('Delete this listing?', `${l.address} and everything in it will be deleted for good.`)) return;
      await del('/listings/' + l.id); toast('Listing deleted'); go('/');
    } }, icon('trash'), 'Delete listing')));
  root.append(form, danger);
}
