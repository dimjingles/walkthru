import { DEMO } from './config.js';
// Small DOM toolkit: h() builds elements, plus toasts, modals, menus and formatting.

export function h(tag, props, ...kids) {
  const m = /^([a-z0-9-]+)?((?:[.#][\w-]+)*)$/i.exec(tag) || [];
  const el = document.createElement(m[1] || 'div');
  for (const part of (m[2] || '').match(/[.#][\w-]+/g) || []) {
    if (part[0] === '.') el.classList.add(part.slice(1)); else el.id = part.slice(1);
  }
  if (props && (typeof props !== 'object' || props instanceof Node || Array.isArray(props))) { kids.unshift(props); props = null; }
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k === 'class') el.className += (el.className ? ' ' : '') + v;
    else if (k === 'html') el.innerHTML = v;
    else if (k === 'value' && 'value' in el) el.value = v;
    else if (k === 'checked' || k === 'disabled' || k === 'selected' || k === 'hidden') el[k] = !!v;
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  append(el, kids);
  return el;
}

function append(el, kids) {
  for (const k of kids.flat(Infinity)) {
    if (k == null || k === false) continue;
    el.appendChild(k instanceof Node ? k : document.createTextNode(String(k)));
  }
}

export function clear(el, ...kids) { el.replaceChildren(); append(el, kids); return el; }

export const $ = (sel, root = document) => root.querySelector(sel);

// inline icons (stroke, 24px grid)
const ICONS = {
  plus: 'M12 5v14M5 12h14',
  link: 'M10 14a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1M14 10a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1',
  home: 'M3 11 12 4l9 7v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z',
  list: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01',
  user: 'M20 21a8 8 0 0 0-16 0M12 13a5 5 0 1 0 0-10 5 5 0 0 0 0 10z',
  share: 'M4 12v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7M16 6l-4-4-4 4M12 2v14',
  cube: 'M21 16V8l-9-5-9 5v8l9 5zM3.3 7 12 12l8.7-5M12 22V12',
  rotate: 'M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  trash: 'M3 6h18M8 6V4h8v2M6 6l1 15h10l1-15',
  ext: 'M14 4h6v6M10 14 20 4M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  target: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  back: 'M15 18l-6-6 6-6',
  download: 'M12 3v12M7 10l5 5 5-5M4 21h16',
  print: 'M6 9V3h12v6M6 18H4v-7h16v7h-2M8 14h8v7H8z',
  search: 'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.3-4.3',
  pin: 'M12 22s7-6.5 7-12a7 7 0 0 0-14 0c0 5.5 7 12 7 12zM12 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z',
  edit: 'M4 20h4L19 9l-4-4L4 16zM14 6l4 4',
  sofa: 'M4 11V8a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v3M2 13a2 2 0 0 1 4 0v2h12v-2a2 2 0 0 1 4 0v5H2zM5 18v2M19 18v2',
  camera: 'M3 7h4l2-3h6l2 3h4v13H3zM12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8z',
  close: 'M6 6l12 12M18 6 6 18',
  eye: 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  phone: 'M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z',
  mail: 'M3 5h18v14H3zM3 6l9 7 9-7',
  ruler: 'M3 17 17 3l4 4L7 21zM7 13l2 2M10 10l2 2M13 7l2 2',
};
export function icon(name, cls) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('fill', 'none'); s.setAttribute('stroke', 'currentColor');
  s.setAttribute('stroke-width', '1.8'); s.setAttribute('stroke-linecap', 'round'); s.setAttribute('stroke-linejoin', 'round');
  s.setAttribute('aria-hidden', 'true'); if (cls) s.setAttribute('class', cls);
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', ICONS[name] || ''); s.appendChild(p);
  return s;
}

export function toast(msg, opts = {}) {
  const t = h('div.toast' + (opts.error ? '.err' : ''), msg, opts.action ? h('button', { onclick: () => { opts.action.fn(); t.remove(); } }, opts.action.label) : null);
  document.getElementById('toasts').appendChild(t);
  setTimeout(() => t.remove(), opts.ms || (opts.action ? 6000 : 3200));
}

export function modal(title, body, buttons = []) {
  return new Promise((resolve) => {
    const back = h('div.modal-back', { role: 'dialog', 'aria-modal': 'true', 'aria-label': title });
    const close = (v) => { back.remove(); document.removeEventListener('keydown', onKey); resolve(v); };
    const onKey = (e) => { if (e.key === 'Escape') close(null); };
    document.addEventListener('keydown', onKey);
    back.addEventListener('mousedown', (e) => { if (e.target === back) close(null); });
    const form = h('form', { onsubmit: (e) => { e.preventDefault(); const b = buttons.find((x) => x.primary); if (b) close(b.value !== undefined ? b.value : form); } },
      h('header', h('h2.grow', title), h('button.btn.ghost.sm.icon', { type: 'button', 'aria-label': 'Close', onclick: () => close(null) }, icon('close'))),
      h('div.body', body),
      buttons.length ? h('footer', buttons.map((b) => h('button.btn' + (b.primary ? '.primary' : '') + (b.danger ? '.danger' : ''),
        { type: b.primary ? 'submit' : 'button', onclick: b.primary ? null : () => close(b.value) }, b.label))) : null);
    back.appendChild(h('div.modal', form));
    document.body.appendChild(back);
    const f = form.querySelector('input, select, textarea'); if (f) setTimeout(() => f.focus(), 30);
  });
}

export async function confirmDialog(title, text, okLabel = 'Delete') {
  const v = await modal(title, h('p.muted', text), [{ label: 'Cancel', value: false }, { label: okLabel, primary: true, value: true }]);
  return v === true;
}

export async function prompt(title, label, value = '', okLabel = 'Save') {
  const input = h('input', { value, name: 'v', required: true, maxlength: 120 });
  const r = await modal(title, h('label.field', label, input), [{ label: 'Cancel', value: null }, { label: okLabel, primary: true }]);
  return r ? input.value.trim() : null;
}

export function menu(anchor, entries) {
  document.querySelectorAll('.menu').forEach((m) => m.remove());
  const m = h('div.menu', { role: 'menu' }, entries.map((e) => e === '-' ? h('hr') :
    h('button' + (e.danger ? '.danger' : ''), { role: 'menuitem', onclick: () => { m.remove(); e.fn(); } }, e.icon ? icon(e.icon) : null, e.label)));
  document.body.appendChild(m);
  const r = anchor.getBoundingClientRect(), mw = m.offsetWidth, mh = m.offsetHeight;
  m.style.left = Math.max(8, Math.min(window.innerWidth - mw - 8, r.right - mw)) + 'px';
  m.style.top = (r.bottom + 6 + mh > window.innerHeight ? Math.max(8, r.top - mh - 6) : r.bottom + 6) + 'px';
  const off = (e) => { if (!m.contains(e.target)) { m.remove(); document.removeEventListener('mousedown', off, true); } };
  setTimeout(() => document.addEventListener('mousedown', off, true));
  m.querySelector('button')?.focus();
}

const fmtCache = {};
export function money(v, cur = 'CAD', opts = {}) {
  if (v == null || Number.isNaN(v)) return '—';
  const key = cur + (opts.cents ? 'c' : '');
  try {
    fmtCache[key] = fmtCache[key] || new Intl.NumberFormat(undefined, { style: 'currency', currency: cur, maximumFractionDigits: opts.cents ? 2 : 0, minimumFractionDigits: opts.cents ? 2 : 0 });
    return fmtCache[key].format(v);
  } catch { return '$' + Math.round(v).toLocaleString(); }
}
export function inches(v) {
  if (v == null) return '';
  const r = Math.round(v * 10) / 10;
  return (r % 1 ? r.toFixed(1) : r) + '"';
}
export function feetInches(inch) {
  const ft = Math.floor(inch / 12), i = Math.round(inch - ft * 12);
  return ft ? `${ft}' ${i}"` : `${i}"`;
}
export function dims(s) { return s ? `${inches(s[0])} W × ${inches(s[1])} D × ${inches(s[2])} H` : ''; }
export function plural(n, one, many) { return `${n} ${n === 1 ? one : (many || one + 's')}`; }
export function ago(iso) {
  if (!iso) return '';
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return Math.round(s / 60) + ' min ago';
  if (s < 86400) return Math.round(s / 3600) + ' h ago';
  if (s < 86400 * 30) return Math.round(s / 86400) + ' d ago';
  return new Date(iso).toLocaleDateString();
}
export function debounce(fn, ms) { let t; const d = (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; d.flush = () => { clearTimeout(t); fn(); }; return d; }
export function initials(s) { return (s || '?').split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase(); }
export function bg(url) { return url ? { backgroundImage: `url("${url.replace(/"/g, '%22')}")` } : {}; }
export function copyText(text) {
  if (navigator.clipboard) return navigator.clipboard.writeText(text).then(() => toast('Link copied'));
  const t = h('textarea', { value: text }); document.body.appendChild(t); t.select(); document.execCommand('copy'); t.remove(); toast('Link copied');
}

/** Give the user a text file. Browsers get a download; the hosted preview can't download, so it shows the text to copy. */
export function saveText(text, filename, type = 'text/csv') {
  if (!DEMO) {
    const a = h('a', { href: URL.createObjectURL(new Blob([text], { type })), download: filename });
    document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 800);
    return;
  }
  const ta = h('textarea', { readonly: true, rows: 10, style: { fontFamily: 'ui-monospace, monospace', fontSize: '12px' } }, text);
  modal(filename, [h('p.small.muted', 'Downloads are off in this preview. Copy the text and paste it into a spreadsheet.'), ta],
    [{ label: 'Close', value: null }, { label: 'Copy', primary: true, value: true }]).then((ok) => { if (ok) copyText(text); });
}
