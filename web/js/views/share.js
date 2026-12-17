// What a client sees from the agent's link: the walkable home, the listing details, and the furnishing plans with a
// shoppable list of every piece. No account needed.
import { ASSET, DEMO, publicViewerBase } from '../config.js';
import { get } from '../api.js';
import { catLabel, toViewerItem } from '../furniture.js';
import { bg, clear, copyText, dims, h, icon, initials, money, plural } from '../ui.js';
import { Viewer, fullscreenButton, viewerBar } from '../viewer.js';
import { facts } from './listings.js';

export async function renderShare(root, token) {
  document.body.classList.remove('studio-mode');
  clear(root, h('div.loading', h('span.spinner')));
  let l, designs;
  try {
    [l, { designs }] = await Promise.all([get('/public/' + token, { public: true }), get(`/public/${token}/designs`, { public: true })]);
  } catch (e) {
    clear(root, h('div.empty', { style: { minHeight: '80vh', justifyContent: 'center' } }, icon('home'), h('h2', 'This tour isn’t available'),
      h('p', 'The link may have been turned off or replaced. Ask the person who sent it for a new one.')));
    return;
  }
  document.title = (l.title || l.address) + ' · 3D tour';
  const ready = l.status === 'ready';
  let design = designs[0] || null;
  const hero = h('div.share-hero');
  const page = h('div.share-page',
    h('div.share-top', h('a.brand', { href: DEMO ? '#/' : '/', style: { color: 'var(--navy)', fontSize: '13px' } }, h('img', { src: ASSET + 'img/icon.svg', alt: '' }), 'Walkthru'),
      h('span.spacer'), h('button.btn.sm', { type: 'button', onclick: () => copyText(location.href) }, icon('share'), 'Share')),
    hero);
  clear(root, page);

  let viewer = null;
  if (ready) {
    const house = await get(design ? `/public/${token}/designs/${design.id}/house` : `/public/${token}/model`, { public: true });
    viewer = new Viewer(publicViewerBase(token), house, { furnish: design ? 'mine' : 'designer' });
    const bar = viewerBar(viewer);
    if (designs.length || (house.levels || []).some((L) => (L.furniture || []).length)) {
      const pick = h('select', { 'aria-label': 'Furnishing', onchange: () => {
        if (pick.value === 'empty') { viewer.send('setFurnish', { value: 'empty' }); return; }
        if (pick.value === 'staging') { viewer.send('setFurnish', { value: 'designer' }); return; }
        design = designs.find((d) => d.id === pick.value); viewer.setItems(design.items.map(toViewerItem).filter(Boolean)); drawShop();
      } }, designs.map((d) => h('option', { value: d.id }, d.name)),
        (house.levels || []).some((L) => (L.furniture || []).length) ? h('option', { value: 'staging' }, 'As staged') : null,
        h('option', { value: 'empty' }, 'Empty rooms'));
      bar.append(pick);
    }
    hero.append(...[viewer.frame, bar, fullscreenButton(hero)].filter(Boolean));
  } else {
    hero.append(h('div.viewer-frame', { style: { position: 'absolute', inset: 0, aspectRatio: 'auto', borderRadius: 0 } },
      h('div.notready', h('div.stack', icon('cube'), h('h2', 'The 3D tour is on its way'), h('p', { style: { color: '#c6ced6' } }, 'Check back soon.')))));
  }

  const shop = h('div.card.pad.stack');
  const a = l.agent;
  page.append(h('div.share-body',
    h('div.stack', { style: { gap: '18px' } },
      h('div.stack', { style: { gap: '6px' } },
        h('h1', l.title || l.address), l.title && l.title !== l.address ? h('div.muted', l.address) : null,
        h('div.row.wrap', l.price ? h('b', { style: { fontSize: '22px' } }, money(l.price)) : null, facts(l))),
      l.description ? h('p', { style: { whiteSpace: 'pre-wrap' } }, l.description) : null,
      designs.length ? shop : null),
    h('div.stack',
      a ? h('div.card.pad.stack',
        h('div.agent', h('div.avatar', initials(a.name || a.email)), h('div', h('div', { style: { fontWeight: 700 } }, a.name || 'Your agent'), a.brokerage ? h('div.small.muted', a.brokerage) : null)),
        h('div.row.wrap', a.phone ? h('a.btn', { href: 'tel:' + a.phone.replace(/[^\d+]/g, '') }, icon('phone'), a.phone) : null,
          a.email ? h('a.btn', { href: `mailto:${a.email}?subject=${encodeURIComponent(l.address)}` }, icon('mail'), 'Email') : null)) : null,
      h('div.card.pad.stack', h('h3', 'Getting around'),
        h('p.small.muted', 'Drag to look around. On a computer, move with W A S D or the arrow keys; on a phone, use the round pad. Dollhouse shows each floor from above.')))));

  function drawShop() {
    if (!design) return;
    const groups = {};
    for (const i of design.items) (groups[i.room || 'Other'] = groups[i.room || 'Other'] || []).push(i);
    const total = design.items.reduce((s, i) => s + (i.price || 0) * (i.qty || 0), 0);
    clear(shop,
      h('div.row', h('div.grow', h('div.eyebrow', 'Furnishing plan'), h('h2', design.name)), h('div', { style: { textAlign: 'right' } }, h('div.num', { style: { fontWeight: 700, fontSize: '20px' } }, money(total, design.currency)), h('div.tiny.muted', plural(design.items.length, 'piece')))),
      designs.length > 1 ? h('div.chips', designs.map((d) => h('button.chip', { type: 'button', 'aria-pressed': String(d.id === design.id), onclick: () => {
        design = d; if (viewer) viewer.setItems(d.items.map(toViewerItem).filter(Boolean)); drawShop();
      } }, d.name))) : null,
      Object.entries(groups).map(([room, list]) => [h('h3', { style: { marginTop: '10px' } }, room),
        list.map((i) => h('div.shop-item',
          h('div.img', { style: bg(i.image) }),
          h('div', h('div', { style: { fontWeight: 600 } }, i.name), h('div.tiny.muted', [i.vendor, i.finish || catLabel(i.category)].filter(Boolean).join(' · ')), h('div.tiny.muted', dims(i.size_in)),
            i.url ? h('a.small', { href: i.url, target: '_blank', rel: 'noopener noreferrer nofollow' }, 'View product ↗') : null),
          h('div.price.num', i.price == null ? '' : money((i.price || 0) * (i.qty || 1), i.currency), i.qty > 1 ? h('div.tiny.muted', `${i.qty} × ${money(i.price, i.currency)}`) : null)))]),
      h('p.tiny.muted', 'Prices are from the stores when the items were added and may have changed.'));
  }
  drawShop();
  return () => viewer && viewer.destroy();
}
