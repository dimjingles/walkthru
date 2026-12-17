// Design studio: the 3D home on the left, the design's items on the right. Paste a product link, the item appears in
// the room at its real size; drag it around in the 3D view, rotate it, swap finishes, and watch the budget.
import { DEMO, viewerBase } from '../config.js';
import { del, download, get, patch, post } from '../api.js';
import { go } from '../main.js';
import { CATEGORIES, CAT, DEFAULT_ELEV_IN, STATUSES, catLabel, photoColor, roomAt, statusLabel, toViewerItem } from '../furniture.js';
import { bg, clear, confirmDialog, debounce, dims, h, icon, menu, modal, money, plural, prompt, toast } from '../ui.js';
import { Viewer, viewerBar } from '../viewer.js';
import { pickRoom, placeIn } from '../placement.js';

export async function renderStudio(root, lid, designId) {
  const [l, dl] = await Promise.all([get('/listings/' + lid), get(`/listings/${lid}/designs`)]);
  if (l.status !== 'ready') { go('/listings/' + lid); return; }
  let designs = dl.designs;
  let design = await get('/designs/' + (designs.find((d) => d.id === designId) || designs[0]).id);
  const house = await get(`/designs/${design.id}/house`);
  document.title = `${design.name} · ${l.title || l.address} · Walkthru`;

  const S = { sel: null, placing: null, q: '', draft: null, saving: 0 };
  const rooms = (house.rooms || []).filter((r) => r.level !== 'site' || /yard|porch|deck|patio/i.test(r.name));
  const viewer = new Viewer(viewerBase(lid), house, { furnish: 'mine', edit: true });

  // ───────── layout ─────────
  const bar = viewerBar(viewer, { plan: true });
  const back = h('a.btn.sm.back', { href: `#/listings/${lid}`, title: 'Back to listing' }, icon('back'), h('span', 'Listing'));
  const snap = h('button.btn.sm.back', { type: 'button', title: 'Save this view as a picture', onclick: async () => {
    const url = await viewer.snapshot(); if (!url) return toast('Could not capture the view', { error: true });
    if (DEMO) { modal('This view', [h('img', { src: url, alt: '3D view', style: { width: '100%', borderRadius: '8px' } }), h('p.small.muted', 'Downloads are off in this preview: right-click or long-press the picture to save it.')], [{ label: 'Done', primary: true, value: true }]); return; }
    const a = h('a', { href: url, download: `${(l.title || l.address).replace(/[^\w]+/g, '-')}-${design.name.replace(/[^\w]+/g, '-')}.jpg` }); document.body.append(a); a.click(); a.remove();
  } }, icon('camera'));
  bar.prepend(back); bar.append(snap);
  const hint = h('div.placing-hint.glass', { hidden: true });
  const stage = h('div.stage', viewer.frame, bar, hint);
  const headEl = h('div.side-head'), adder = h('div.adder'), bodyEl = h('div.side-body'), foot = h('div.side-foot');
  const side = h('aside.side', { 'aria-label': 'Design' }, headEl, adder, bodyEl, foot);
  root.append(h('div.studio', stage, side));

  // ───────── helpers ─────────
  const items = () => design.items;
  const byId = (id) => design.items.find((i) => i.id === id);
  const cur = () => design.currency || 'CAD';
  const refreshViewer = debounce(() => viewer.setItems(items().map(toViewerItem).filter(Boolean)), 120);
  const savedEl = h('span.saving');
  function setSaving(d) { S.saving += d; savedEl.textContent = S.saving > 0 ? 'Saving…' : 'All changes saved'; }
  function recompute() {
    const t = { total: 0, count: items().length, placed: 0, units: 0, missing: 0 };
    for (const i of items()) { t.total += (i.price || 0) * (i.qty || 0); t.units += i.qty || 0; if (i.placed) t.placed++; if (i.price == null) t.missing++; }
    design.totals = { ...design.totals, ...t };
  }
  const pending = {};
  const flush = {};
  function saveItem(id, changes, { now = false } = {}) {
    pending[id] = { ...(pending[id] || {}), ...changes };
    if (!flush[id]) flush[id] = debounce(async () => {
      const body = pending[id]; delete pending[id]; if (!body) return;
      setSaving(1);
      try { const fresh = await patch('/items/' + id, body); const it = byId(id); if (it) Object.assign(it, { subtotal: fresh.subtotal, placed: fresh.placed, face: fresh.face, updated_at: fresh.updated_at }); }
      catch (e) { toast('Could not save: ' + e.message, { error: true }); }
      finally { setSaving(-1); }
    }, 450);
    flush[id]();
    if (now) flush[id].flush();
  }
  function update(id, changes, opts = {}) {
    const it = byId(id); if (!it) return;
    Object.assign(it, changes);
    if ('level' in changes || 'at' in changes) it.placed = !!(it.level && it.at);
    it.subtotal = (it.price || 0) * (it.qty || 0);
    recompute();
    if (opts.visual !== false) refreshViewer();
    saveItem(id, changes, opts);
    drawHead(); drawFoot();
    if (opts.redraw) drawBody();
  }

  // ───────── header: design picker, budget ─────────
  function drawHead() {
    const t = design.totals || {}, budget = design.budget;
    const pick = h('select', { 'aria-label': 'Design', onchange: () => { if (pick.value === '__new') newDesign(); else go(`/listings/${lid}/studio/${pick.value}`); } },
      designs.map((d) => h('option', { value: d.id, selected: d.id === design.id }, d.name)), h('option', { value: '__new' }, '+ New design…'));
    const pct = budget ? Math.min(100, (t.total / budget) * 100) : 0;
    clear(headEl,
      h('div.row', h('div.grow', pick), h('button.btn.icon', { type: 'button', 'aria-label': 'Design options', onclick: (e) => designMenu(e.currentTarget) }, icon('more'))),
      h('div.budget',
        h('div.row', h('span', h('b.num', { style: { fontSize: '18px' } }, money(t.total, cur())), budget ? h('span.muted', ' of ', money(budget, cur())) : null),
          budget ? h('span.small' + (t.total > budget ? '' : '.muted'), { style: t.total > budget ? { color: 'var(--red)', fontWeight: 600 } : null },
            t.total > budget ? money(t.total - budget, cur()) + ' over' : money(budget - t.total, cur()) + ' left')
            : h('button.btn.sm.ghost', { type: 'button', onclick: setBudget }, 'Set budget')),
        budget ? h('div.progress' + (t.total > budget ? '.over' : ''), h('i', { style: { width: pct + '%' } })) : null,
        h('div.tiny.muted', plural(t.count || 0, 'item'), ' · ', `${t.placed || 0} in the 3D model`, t.missing ? ` · ${t.missing} without a price` : '')));
  }
  async function setBudget() {
    const v = await prompt('Budget for ' + design.name, `Total budget (${cur()})`, design.budget || '');
    if (v === null) return;
    const n = Number(String(v).replace(/[^\d.]/g, ''));
    const fresh = await patch('/designs/' + design.id, { budget: n || null });
    design.budget = fresh.budget; drawHead();
  }
  async function newDesign(copy) {
    const name = await prompt(copy ? 'Copy design' : 'New design', 'Name', copy ? `${design.name} (copy)` : `Design ${designs.length + 1}`, 'Create');
    if (!name) { drawHead(); return; }
    const d = await post(`/listings/${lid}/designs`, { name, copy_from: copy ? design.id : undefined, currency: cur() });
    toast(copy ? 'Design copied' : 'Design created');
    go(`/listings/${lid}/studio/${d.id}`);
  }
  function designMenu(anchor) {
    menu(anchor, [
      { label: 'Rename', icon: 'edit', fn: async () => { const n = await prompt('Rename design', 'Name', design.name); if (n) { await patch('/designs/' + design.id, { name: n }); design.name = n; designs.find((d) => d.id === design.id).name = n; drawHead(); } } },
      { label: design.budget ? 'Change budget' : 'Set budget', fn: setBudget },
      { label: design.shared ? 'Hide from clients' : 'Show to clients on the share link', icon: 'eye', fn: async () => { design.shared = !design.shared; await patch('/designs/' + design.id, { shared: design.shared }); toast(design.shared ? 'Clients can see this design' : 'Hidden from clients'); } },
      '-',
      { label: 'Duplicate design', icon: 'copy', fn: () => newDesign(true) },
      { label: 'New blank design', icon: 'plus', fn: () => newDesign(false) },
      '-',
      { label: 'Download shopping list (CSV)', icon: 'download', fn: () => download(`/designs/${design.id}/items.csv`, 'items.csv') },
      { label: 'Open item directory', icon: 'list', fn: () => go(`/listings/${lid}/items`) },
      '-',
      { label: 'Delete design', icon: 'trash', danger: true, fn: async () => {
        if (!await confirmDialog('Delete this design?', `${design.name} and its ${plural(items().length, 'item')} will be deleted.`)) return;
        await del('/designs/' + design.id); toast('Design deleted'); go(`/listings/${lid}/studio`);
      } },
    ]);
  }

  // ───────── adding items from a link ─────────
  function drawAdder() {
    if (S.draft) { clear(adder, draftCard(S.draft)); return; }
    const input = h('input', { type: 'url', placeholder: 'Paste a product link (West Elm, IKEA, Wayfair…)', 'aria-label': 'Product link', inputmode: 'url', autocomplete: 'off' });
    const go1 = h('button.btn.primary', { type: 'submit' }, 'Add');
    const form = h('form.input-group', { onsubmit: async (e) => {
      e.preventDefault(); const url = input.value.trim(); if (!url) { input.focus(); return; }
      go1.disabled = true; go1.replaceChildren(h('span.spinner', { style: { width: '16px', height: '16px', borderTopColor: '#fff' } }));
      try {
        const p = await post('/import/product', { url });
        S.draft = { ...p, room: '', qty: 1, color: p.color || null };
        autoRoom(S.draft);
        if (!p.color && p.image) photoColor(p.image).then((c) => { if (c && S.draft && !S.draft.colorTouched) { S.draft.color = c; drawAdder(); } });
        if (p.error) toast(`Couldn't read that page (${p.error}). Fill in what's missing.`);
      } catch (ex) { toast(ex.message, { error: true }); }
      drawAdder();
    } }, input, go1);
    clear(adder, form, h('div.row.tiny.muted', h('span.grow', 'We read the name, price, photo and size from the page.'),
      h('button.btn.sm.ghost', { type: 'button', onclick: () => { S.draft = { name: '', category: 'sofa', size_in: CAT.sofa.size.slice(), qty: 1, currency: cur(), warnings: [], manual: true }; autoRoom(S.draft); drawAdder(); } }, 'Add without a link')));
  }
  // pick the room from what the piece is and what its name says, unless the person chose one
  function autoRoom(d) {
    if (d.roomTouched) return;
    const r = pickRoom(house, { name: d.name, category: d.category }, items());
    d.room = r && rooms.some((x) => x.name === r.name) ? r.name : '';
    d.autoRoom = !!d.room;
  }

  function draftCard(d) {
    const nameI = h('input', { value: d.name || '', required: true, maxlength: 300, 'aria-label': 'Name', placeholder: 'Item name' });
    const priceI = h('input', { type: 'number', min: 0, step: '0.01', value: d.price ?? '', placeholder: 'Price', 'aria-label': 'Price' });
    const catS = h('select', { 'aria-label': 'Type', onchange: () => {
      if (d.size_estimated !== false || d.manual) { const s = CAT[catS.value].size; [wI.value, dI.value, hI.value] = s; }
      d.category = catS.value; d.name = nameI.value;
      if (!d.roomTouched) { autoRoom(d); roomS.value = d.room; roomNote.hidden = !d.autoRoom; }
    } }, CATEGORIES.map(([k, label]) => h('option', { value: k, selected: k === d.category }, label)));
    const s = d.size_in || CAT[d.category || 'decor'].size;
    const wI = h('input', { type: 'number', min: 0, step: '0.1', value: s[0], 'aria-label': 'Width in inches' });
    const dI = h('input', { type: 'number', min: 0, step: '0.1', value: s[1], 'aria-label': 'Depth in inches' });
    const hI = h('input', { type: 'number', min: 0, step: '0.1', value: s[2], 'aria-label': 'Height in inches' });
    const colI = h('input', { type: 'color', value: d.color || '#b8b2a8', 'aria-label': 'Colour', oninput: () => { d.colorTouched = true; } });
    const roomS = h('select', { 'aria-label': 'Room', onchange: () => { d.roomTouched = true; d.room = roomS.value; roomNote.hidden = true; } },
      h('option', { value: '' }, 'Choose a room…'), rooms.map((r) => h('option', { value: r.name, selected: r.name === d.room }, r.name)));
    const roomNote = h('span.tiny.muted', { hidden: !d.autoRoom }, ' · picked for you');
    const warn = [];
    if (d.error) warn.push("The store didn't let us read the page.");
    if ((d.warnings || []).includes('price') && !d.manual) warn.push('Add the price.');
    if (d.size_estimated && !d.manual) warn.push('Size is a typical one for this type: check the product page.');
    const collect = () => ({
      url: d.url || undefined, name: nameI.value.trim() || 'New item', vendor: d.vendor || '', sku: d.sku || '', image_url: d.image_url || '',
      price: priceI.value === '' ? null : Number(priceI.value), currency: (d.currency || cur()).toUpperCase(), qty: 1,
      category: catS.value, size_in: [Number(wI.value) || 1, Number(dI.value) || 1, Number(hI.value) || 1], color: colI.value,
      description: (d.description || '').slice(0, 4000), dims_text: d.dims_text || '', finish: d.color_name || '', room: roomS.value,
      elev: (DEFAULT_ELEV_IN[catS.value] || 0) / 12,
      details: { materials: d.materials || '', availability: d.availability || '', variant: d.variant || '', specs: d.specs || {},
        images: d.images || [], sources: d.sources || [] },
    });
    const add = async (place) => {
      const body = collect();
      let spot = null;
      if (place) {
        // a sensible spot: against a wall, in front of the sofa, beside the bed... clear of doors and other pieces
        const r = rooms.find((x) => x.name === body.room) || pickRoom(house, body, items());
        if (r) {
          spot = placeIn(house, r, body, items());
          Object.assign(body, { room: r.name, level: spot.level, at: spot.at, face: spot.face });
          if (spot.elev != null) body.elev = spot.elev;
        }
      }
      const it = await post(`/designs/${design.id}/items`, body);
      design.items.push(it); S.draft = null; recompute(); refreshViewer.flush(); drawAll();
      select(it.id);
      if (place && !it.placed) startPlacing(it.id);
      else if (it.placed) { viewer.send('focus', { id: it.id }); toast(`Placed in the ${it.room ? it.room.toLowerCase() : 'room'}, ${spot ? spot.how : ''}. Drag it to move it, R to rotate.`, { ms: 5000 }); }
      else toast('Added to the list');
    };
    return h('div.draft',
      h('div.top', h('div.img', { style: bg(d.image) }),
        h('div.grow.stack', { style: { gap: '6px' } }, nameI,
          h('div.row', priceI, h('span.small.muted', d.currency || cur())),
          h('div.tiny.muted.ellipsis', [d.vendor, d.dims_text].filter(Boolean).join(' · ')))),
      warn.length ? h('div.warn', warn.join(' ')) : null,
      draftFacts(d),
      h('div.grid2', h('label.field', 'Type', catS), h('label.field', h('span', 'Room', roomNote), roomS)),
      h('div', h('div.tiny.muted', { style: { marginBottom: '5px', fontWeight: 600 } }, 'Size in inches (W × D × H)'), h('div.row', wI, dI, hI, colI)),
      h('div.row.wrap',
        h('button.btn.primary', { type: 'button', onclick: () => add(true).catch((e) => toast(e.message, { error: true })) }, icon('pin'), 'Add to room'),
        h('button.btn', { type: 'button', onclick: () => add(false).catch((e) => toast(e.message, { error: true })) }, 'Just the list'),
        h('span.spacer'), h('button.btn.ghost', { type: 'button', onclick: () => { S.draft = null; drawAdder(); } }, 'Cancel')));
  }

  // what else the page told us, so the person can check it before adding
  function draftFacts(d) {
    const facts = [];
    if (d.materials) facts.push(['Materials', d.materials]);
    if (d.color_name) facts.push(['Colour', d.color_name]);
    if (d.availability) facts.push(['Availability', d.availability]);
    const specs = Object.entries(d.specs || {}).slice(0, 4);
    for (const [k, v] of specs) facts.push([k, v]);
    if (!facts.length && !d.ai) return null;
    return h('div.facts',
      facts.length ? h('dl.dl.tight', facts.map(([k, v]) => [h('dt', k), h('dd', v)])) : null,
      d.ai ? h('div.tiny.muted', 'Filled in by reading the store page with AI. Check the price and size before ordering.') : null);
  }

  // ───────── placing ─────────
  function startPlacing(id) {
    S.placing = id; viewer.send('place', { id });
    const it = byId(id);
    clear(hint, h('span', `Click a floor to place ${it ? it.name : 'the item'}`), h('button.btn.sm', { type: 'button', onclick: stopPlacing }, 'Cancel'));
    hint.hidden = false;
  }
  function stopPlacing() { S.placing = null; hint.hidden = true; viewer.send('cancelPlace'); }

  // ───────── list ─────────
  function itemRow(it) {
    return h('button.irow', { type: 'button', 'aria-selected': String(it.id === S.sel), onclick: () => { select(it.id); if (it.placed) viewer.send('focus', { id: it.id }); } },
      h('div.thumb', { style: bg(it.image) }, h('span.swatch', { style: { background: it.color } })),
      h('div.grow', h('div.name.ellipsis', it.name), h('div.meta.ellipsis', [it.vendor, catLabel(it.category)].filter(Boolean).join(' · ')),
        it.placed ? null : h('div.unplaced', 'Not in the 3D model')),
      h('div', h('div.price.num', it.price == null ? '—' : money(it.price * (it.qty || 1), it.currency)), it.qty > 1 ? h('div.tiny.muted', `${it.qty} × ${money(it.price, it.currency)}`) : null));
  }
  function drawList() {
    const q = S.q.toLowerCase();
    const list = items().filter((i) => !q || `${i.name} ${i.vendor} ${i.room} ${i.category}`.toLowerCase().includes(q));
    const groups = {};
    for (const i of list) (groups[i.room || ''] = groups[i.room || ''] || []).push(i);
    const order = Object.keys(groups).sort((a, b) => (a === '') - (b === '') || a.localeCompare(b));
    const search = items().length > 6 ? h('div', { style: { padding: '10px 16px', borderBottom: '1px solid var(--line)' } },
      h('input', { type: 'search', placeholder: 'Filter items', value: S.q, 'aria-label': 'Filter items', oninput: (e) => { S.q = e.target.value; const pos = e.target.selectionStart; drawList(); const n = bodyEl.querySelector('input[type=search]'); n.focus(); n.setSelectionRange(pos, pos); } })) : null;
    if (!items().length) {
      clear(bodyEl, h('div.empty', icon('sofa'), h('h3', 'Furnish this home'),
        h('p.small', 'Paste a link to any product page above. It shows up in the room at its real size, and its price goes into the budget.'),
        h('p.tiny', 'Tip: in the 3D view, drag a piece to move it. Press R to rotate the selected piece.')));
      return;
    }
    clear(bodyEl, search, order.map((room) => {
      const sum = groups[room].reduce((a, i) => a + (i.price || 0) * (i.qty || 0), 0);
      return [h('div.group-head', h('span', room || 'No room yet'), h('span.num', money(sum, cur()))), groups[room].map(itemRow)];
    }));
  }

  // ───────── inspector ─────────
  function drawInspector(it) {
    const field = (label, input, hint) => h('label.field', label, hint ? h('span.hint', hint) : null, input);
    const num = (val, onchange, attrs = {}) => h('input', { type: 'number', value: val ?? '', step: 'any', ...attrs, onchange: (e) => onchange(e.target.value === '' ? null : Number(e.target.value)) });
    const text = (key, attrs = {}) => h(attrs.tag || 'input', { value: it[key] || '', ...attrs, tag: null, oninput: (e) => update(it.id, { [key]: e.target.value }, { visual: key === 'name' }) }, attrs.tag === 'textarea' ? it[key] || '' : null);
    const size = it.size_in || [24, 24, 24];
    const setSize = (k, v) => { const s = size.slice(); s[k] = Math.max(0.1, v || 0.1); update(it.id, { size_in: s }); };
    const roomList = h('datalist#roomlist', rooms.map((r) => h('option', { value: r.name })));
    const rotate = (deg) => update(it.id, { face: (((it.face || 0) + deg + 540) % 360) - 180 }, { redraw: true });
    clear(bodyEl, h('div.inspector',
      h('div.row', h('button.btn.sm.ghost', { type: 'button', onclick: () => select(null) }, icon('back'), 'All items'), h('span.spacer'), savedEl),
      h('div.hero', h('div.img', { style: bg(it.image) }),
        h('div.grow.stack', { style: { gap: '6px' } },
          h('input', { value: it.name, 'aria-label': 'Name', style: { fontWeight: 600 }, oninput: (e) => update(it.id, { name: e.target.value }, { visual: false }) }),
          h('div.small.muted', [it.vendor, it.sku && 'SKU ' + it.sku].filter(Boolean).join(' · ')),
          it.url ? h('a.small', { href: it.url, target: '_blank', rel: 'noopener noreferrer' }, 'Open product page ↗') : null)),
      h('div.actions',
        it.placed ? [
          h('button.btn.sm', { type: 'button', title: 'Rotate left (Shift+R)', onclick: () => rotate(-90) }, icon('rotate'), '−90°'),
          h('button.btn.sm', { type: 'button', title: 'Rotate right (R)', onclick: () => rotate(90) }, '+90°'),
          h('button.btn.sm', { type: 'button', onclick: () => viewer.send('focus', { id: it.id }) }, icon('target'), 'Show'),
          h('button.btn.sm', { type: 'button', onclick: () => startPlacing(it.id) }, icon('pin'), 'Move'),
        ] : [
          h('button.btn.sm.primary', { type: 'button', onclick: () => startPlacing(it.id) }, icon('pin'), 'Place in 3D'),
          it.room && rooms.find((r) => r.name === it.room) ? h('button.btn.sm', { type: 'button', onclick: () => {
            const r = rooms.find((x) => x.name === it.room); update(it.id, { level: r.level, at: (r.label || r.at).slice() }, { redraw: true, now: true }); viewer.send('focus', { id: it.id });
          } }, 'Put in ' + it.room) : null,
        ],
        h('button.btn.sm.icon', { type: 'button', 'aria-label': 'More', onclick: (e) => menu(e.currentTarget, [
          { label: 'Duplicate', icon: 'copy', fn: () => duplicate(it) },
          designs.length > 1 ? { label: 'Move to another design…', fn: () => moveTo(it) } : null,
          it.placed ? { label: 'Take out of the 3D model', fn: () => update(it.id, { level: null, at: null, unplace: true }, { redraw: true }) } : null,
          '-',
          { label: 'Delete item', icon: 'trash', danger: true, fn: () => remove(it) },
        ].filter(Boolean)) }, icon('more'))),
      h('fieldset', h('legend', 'Price'),
        h('div.grid3',
          field('Unit price', num(it.price, (v) => { update(it.id, { price: v }, { visual: false }); drawInspector(byId(it.id)); }, { min: 0, step: '0.01' })),
          field('Qty', num(it.qty, (v) => { update(it.id, { qty: Math.max(0, Math.round(v || 0)) }, { visual: false }); drawInspector(byId(it.id)); }, { min: 0, step: 1 })),
          field('Subtotal', h('input', { value: money((it.price || 0) * (it.qty || 0), it.currency, { cents: true }), readonly: true, tabindex: -1 }))),
        h('div.grid2',
          field('Status', h('select', { onchange: (e) => update(it.id, { status: e.target.value }, { visual: false }) }, STATUSES.map(([k, lab]) => h('option', { value: k, selected: k === it.status }, lab)))),
          field('Room', h('input', { value: it.room || '', list: 'roomlist', placeholder: 'Room', onchange: (e) => update(it.id, { room: e.target.value.trim() }, { visual: false }) }), null))),
      roomList,
      h('fieldset', h('legend', 'Look and size'),
        h('div.grid2',
          field('Type', h('select', { onchange: (e) => update(it.id, { category: e.target.value }) }, CATEGORIES.map(([k, lab]) => h('option', { value: k, selected: k === it.category }, lab)))),
          field('Finish', h('input', { value: it.finish || '', placeholder: 'e.g. Olive velvet, walnut', maxlength: 120, oninput: (e) => update(it.id, { finish: e.target.value }, { visual: false }) }))),
        h('div.grid3',
          field('Width (in)', num(size[0], (v) => setSize(0, v), { min: 0.1 })),
          field('Depth (in)', num(size[1], (v) => setSize(1, v), { min: 0.1 })),
          field('Height (in)', num(size[2], (v) => setSize(2, v), { min: 0.1 }))),
        it.dims_text ? h('div.tiny.muted', 'From the store: ', it.dims_text) : null,
        h('div.grid3',
          field('Colour', h('input', { type: 'color', value: it.color || '#b8b2a8', oninput: (e) => update(it.id, { color: e.target.value }) })),
          field('Trim / legs', h('input', { type: 'color', value: it.accent || '#3a2e26', oninput: (e) => update(it.id, { accent: e.target.value }) })),
          field('Off floor (in)', num(Math.round((it.elev || 0) * 12 * 10) / 10, (v) => update(it.id, { elev: Math.max(0, (v || 0) / 12) }), { min: 0 }))),
        it.image ? h('button.btn.sm.ghost', { type: 'button', style: { alignSelf: 'flex-start' }, onclick: async () => { const c = await photoColor(it.image); if (c) { update(it.id, { color: c }); drawInspector(byId(it.id)); } else toast('Could not read a colour from the photo'); } }, 'Match colour to photo') : null,
        it.placed ? field('Rotation (degrees)', num(Math.round(it.face || 0), (v) => update(it.id, { face: v || 0 }), { step: 15 })) : null),
      h('fieldset', h('legend', 'Details'),
        h('div.grid2', field('Vendor', text('vendor', { maxlength: 120 })), field('SKU', text('sku', { maxlength: 120 }))),
        field('Product link', h('input', { type: 'url', value: it.url || '', placeholder: 'https://', onchange: (e) => update(it.id, { url: e.target.value.trim() || '' }, { visual: false }) })),
        field('Notes', text('notes', { tag: 'textarea', rows: 3, maxlength: 10000, placeholder: 'Delivery date, swatch ordered, client feedback…' })))));
  }

  async function duplicate(it) {
    const c = await post(`/items/${it.id}/duplicate`); design.items.push(c); recompute(); refreshViewer(); drawAll(); select(c.id); toast('Duplicated');
  }
  async function moveTo(it) {
    const sel = h('select', { name: 'd' }, designs.filter((d) => d.id !== design.id).map((d) => h('option', { value: d.id }, d.name)));
    const r = await modal('Move item', h('label.field', 'Move to', sel), [{ label: 'Cancel', value: null }, { label: 'Move', primary: true }]);
    if (!r) return;
    await patch('/items/' + it.id, { design_id: sel.value });
    design.items = design.items.filter((i) => i.id !== it.id); recompute(); refreshViewer(); select(null); drawAll(); toast('Moved');
  }
  async function remove(it) {
    await del('/items/' + it.id);
    design.items = design.items.filter((i) => i.id !== it.id); recompute(); refreshViewer(); if (S.sel === it.id) select(null); drawAll();
    toast(`Deleted ${it.name}`, { action: { label: 'Undo', fn: async () => {
      const { id, design_id, listing_id, subtotal, image, placed, created_at, updated_at, ...rest } = it;
      const back = await post(`/designs/${design.id}/items`, rest); design.items.push(back); recompute(); refreshViewer(); drawAll();
    } } });
  }

  // ───────── selection, footer ─────────
  function select(id) {
    if (S.sel && pending[S.sel] && flush[S.sel]) flush[S.sel].flush();
    S.sel = id && byId(id) ? id : null;
    viewer.send('select', { id: S.sel });
    drawBody();
  }
  function drawBody() { if (S.sel) drawInspector(byId(S.sel)); else drawList(); }
  function drawFoot() {
    clear(foot, h('span.small.grow', h('b.num', money(design.totals.total, cur())), h('span.muted', ` · ${plural(design.totals.units || 0, 'piece')}`)),
      h('button.btn.sm', { type: 'button', onclick: () => download(`/designs/${design.id}/items.csv`, 'items.csv') }, icon('download'), 'CSV'),
      h('a.btn.sm', { href: `#/listings/${lid}/items` }, icon('list'), 'Directory'));
  }
  function drawAll() { drawHead(); drawAdder(); drawBody(); drawFoot(); }

  // ───────── events from the 3D view ─────────
  viewer.on('ready', () => { refreshViewer.flush(); viewer.send('setMode', { mode: 'orbit' }); bar.setMode('orbit'); bar.showFloor(bar.mainFloor || 0); });
  viewer.on('selected', (m) => { if (m.id !== S.sel) select(m.id); });
  const placedOrMoved = (m) => {
    const it = byId(m.id); if (!it) return;
    const room = m.room || roomAt(house, m.level, m.at);
    update(it.id, { level: m.level, at: m.at.map((v) => Math.round(v * 100) / 100), room: room || it.room }, { visual: false, now: true });
    if (S.placing === m.id) { stopPlacing(); toast(`Placed in ${room || 'the model'}`); }
    if (S.sel === it.id) drawInspector(it); else select(it.id);
  };
  viewer.on('moved', placedOrMoved);
  viewer.on('placed', placedOrMoved);
  viewer.on('key', (m) => {
    const it = byId(m.id); if (!it) return;
    if (m.key === 'KeyR') update(it.id, { face: (((it.face || 0) + (m.shift ? -90 : 90) + 540) % 360) - 180 }, { redraw: true });
    else confirmDialog('Delete this item?', it.name).then((ok) => ok && remove(it));
  });
  const onKey = (e) => {
    if (/INPUT|SELECT|TEXTAREA/.test(e.target.tagName) || e.metaKey || e.ctrlKey) return;
    if (e.key === 'Escape') { if (S.placing) stopPlacing(); else if (S.sel) select(null); }
    else if ((e.key === 'r' || e.key === 'R') && S.sel && byId(S.sel).placed) { const it = byId(S.sel); update(it.id, { face: (((it.face || 0) + (e.shiftKey ? -90 : 90) + 540) % 360) - 180 }, { redraw: true }); }
  };
  document.addEventListener('keydown', onKey);
  const onLeave = (e) => { if (S.saving > 0 || Object.keys(pending).length) { e.preventDefault(); e.returnValue = ''; } };
  window.addEventListener('beforeunload', onLeave);

  recompute(); setSaving(0); drawAll();
  return () => {
    Object.keys(pending).forEach((id) => flush[id] && flush[id].flush());
    document.removeEventListener('keydown', onKey); window.removeEventListener('beforeunload', onLeave); viewer.destroy();
  };
}
