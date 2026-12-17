// The 3D tour (server/viewer) in an iframe, driven with postMessage. See the protocol comment in viewer/app.js.
import { TARGET, sameOrigin } from './config.js';
import { h, icon } from './ui.js';

export class Viewer {
  /**
   * @param {string} base  viewer folder URL, e.g. /tours/<id>/ (owner) or /t/<share token>/ (client)
   * @param {object} house the model (window.HOUSE shape), possibly with myFurniture already merged in
   */
  constructor(base, house, { furnish = 'mine', edit = false } = {}) {
    this.house = house; this.handlers = {}; this.queue = []; this.isReady = false; this.info = null;
    this.frame = h('iframe', { src: base + 'index.html?embed=1', title: '3D tour of ' + (house.name || 'the home'), allow: 'fullscreen; xr-spatial-tracking', loading: 'eager' });
    this.onMsg = (e) => {
      if (e.source !== this.frame.contentWindow || !sameOrigin(e.origin)) return;
      const m = e.data; if (!m || m.source !== 'walkthru-viewer') return;
      if (m.type === 'boot') this.frame.contentWindow.postMessage({ type: 'init', house: this.house, furnish }, TARGET);
      else if (m.type === 'ready') {
        this.isReady = true; this.info = m;
        if (edit) this.send('setEdit', { on: true });
        this.queue.splice(0).forEach((q) => this.send(q[0], q[1]));
      }
      (this.handlers[m.type] || []).forEach((f) => f(m));
    };
    window.addEventListener('message', this.onMsg);
  }
  on(type, fn) { (this.handlers[type] = this.handlers[type] || []).push(fn); return this; }
  send(type, payload = {}) {
    if (!this.isReady) { this.queue.push([type, payload]); return; }
    this.frame.contentWindow.postMessage({ type, ...payload }, TARGET);
  }
  setItems(items) { this.send('setItems', { items }); }
  destroy() { window.removeEventListener('message', this.onMsg); this.frame.remove(); }
  snapshot() {
    return new Promise((resolve) => {
      const id = Math.random().toString(36).slice(2);
      const f = (m) => { if (m.id === id) { this.handlers.snapshot = this.handlers.snapshot.filter((x) => x !== f); resolve(m.dataUrl); } };
      this.on('snapshot', f); this.send('snapshot', { id });
    });
  }
}

/** Mode buttons, floor and room pickers shown over the 3D view. Rebuilt when the viewer reports what it has. */
export function viewerBar(viewer, { plan = false, onMode } = {}) {
  const bar = h('div.vbar');
  let mode = 'walk';
  const modes = [['walk', 'Walk'], ['orbit', 'Dollhouse']];
  if (plan) modes.push(['plan', 'Plan']);
  const seg = h('div.seg', { role: 'group', 'aria-label': 'View' });
  bar.showFloor = (i) => { floors.value = String(i); viewer.send(mode === 'plan' ? 'setMode' : 'showFloor', mode === 'plan' ? { mode: 'plan', floor: i } : { index: i }); };
  const set = (m) => {
    mode = m; [...seg.children].forEach((b) => b.setAttribute('aria-pressed', b.dataset.m === m));
    const all = floors.querySelector('[data-all]'); if (all) { all.hidden = m === 'walk'; if (m === 'walk' && all.selected) floors.value = String(bar.mainFloor || 0); }
    onMode && onMode(m);
  };
  const floors = h('select', { 'aria-label': 'Floor', onchange: () => { viewer.send(mode === 'plan' ? 'setMode' : 'showFloor', mode === 'plan' ? { mode: 'plan', floor: +floors.value } : { index: +floors.value }); } });
  const rooms = h('select', { 'aria-label': 'Go to room', onchange: () => { if (rooms.value) { viewer.send('goRoom', { name: rooms.value }); set('walk'); } rooms.value = ''; } });
  const build = (info) => {
    seg.replaceChildren();
    const all = modes.slice();
    if (info.photos) all.push(['photo', 'Photos']);
    all.forEach(([m, label]) => seg.appendChild(h('button', { type: 'button', dataset: { m }, 'aria-pressed': String(m === mode), onclick: () => { viewer.send('setMode', { mode: m, floor: m === 'plan' ? +floors.value || 0 : undefined }); set(m); } }, label)));
    floors.replaceChildren(...info.levels.map((L, i) => h('option', { value: i }, L.name)), h('option', { value: Math.max(3, info.levels.length), dataset: { all: '1' } }, 'Whole house'));
    const main = info.levels.findIndex((L) => /main|ground|first/i.test(L.name)); floors.value = String(main >= 0 ? main : 0);
    bar.mainFloor = +floors.value;
    floors.hidden = info.levels.length < 2;
    rooms.replaceChildren(h('option', { value: '' }, 'Go to room…'), ...info.rooms.map((r) => h('option', { value: r.name }, r.name)));
    // measurements are an overlay you switch on and off in any view
    measure.hidden = !info.measures;
  };
  let measOn = false;
  const measure = h('button.btn.sm.toggle', { type: 'button', hidden: true, 'aria-pressed': 'false', title: 'Show or hide measurements', onclick: () => {
    measOn = !measOn; measure.setAttribute('aria-pressed', String(measOn)); viewer.send('setMeasures', { on: measOn });
  } }, icon('ruler'), h('span', 'Measurements'));
  viewer.on('ready', build);
  if (viewer.info) build(viewer.info);
  bar.append(seg, floors, rooms, measure);
  bar.setMode = set;
  return bar;
}

export function fullscreenButton(el) {
  if (!document.fullscreenEnabled) return null;
  return h('div.full', h('button.btn.sm', { type: 'button', onclick: () => (document.fullscreenElement ? document.exitFullscreen() : el.requestFullscreen()) }, icon('ext'), 'Full screen'));
}
