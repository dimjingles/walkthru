// Walkthru web app: router and app shell.
import { ASSET, DEMO } from './config.js';
import { auth, get, onSignedOut, post } from './api.js';
import { $, clear, h, icon, initials, menu, toast } from './ui.js';
import { renderAuth } from './views/auth.js';
import { renderListings } from './views/listings.js';
import { renderListing } from './views/listing.js';
import { renderStudio } from './views/studio.js';
import { renderPlanner } from './views/planner.js';
import { renderItems } from './views/items.js';
import { renderAccount } from './views/account.js';
import { renderShare } from './views/share.js';

const app = $('#app');
let cleanup = null;

const ROUTES = [
  [/^\/login$/, (r) => renderAuth(r, 'login'), { public: true }],
  [/^\/signup$/, (r) => renderAuth(r, 'signup'), { public: true }],
  [/^\/s\/([\w-]+)$/, (r, m) => renderShare(r, m[1]), { public: true, bare: true }],
  [/^\/?$/, (r) => renderListings(r), { nav: 'listings' }],
  [/^\/listings\/(\w+)\/studio(?:\/(\w+))?$/, (r, m) => renderStudio(r, m[1], m[2]), { nav: 'listings', studio: true }],
  [/^\/listings\/(\w+)\/plan$/, (r, m) => renderPlanner(r, m[1]), { nav: 'listings', studio: true }],
  [/^\/listings\/(\w+)(?:\/(\w+))?$/, (r, m) => renderListing(r, m[1], m[2] || 'overview'), { nav: 'listings' }],
  [/^\/items$/, (r) => renderItems(r), { nav: 'items' }],
  [/^\/account$/, (r) => renderAccount(r), { nav: 'account' }],
];

export function go(path) { if (location.hash !== '#' + path) location.hash = path; else route(); }

function currentPath() {
  // share links can arrive as /s/<token> (server route) or /app/#/s/<token>
  const m = /^\/s\/([\w-]+)\/?$/.exec(location.pathname);
  if (m && !location.hash) return '/s/' + m[1];
  return decodeURIComponent((location.hash || '#/').slice(1)) || '/';
}

if (DEMO && !auth.token) auth.set('preview');

async function ensureUser() {
  if (auth.user || !auth.token) return auth.user;
  try { auth.user = await get('/me'); } catch { auth.user = null; }
  return auth.user;
}

function shell(nav, studio) {
  const link = (href, key, label, ic) => h('a', { href: '#' + href, 'aria-current': nav === key ? 'page' : null }, ic ? icon(ic) : null, h('span', label));
  const u = auth.user || {};
  const avatar = h('button.avatar', { type: 'button', 'aria-label': 'Account menu', title: u.email, onclick: (e) => menu(e.currentTarget, [
    { label: u.name || u.email, icon: 'user', fn: () => go('/account') },
    '-',
    { label: 'Sign out', fn: signOut },
  ]) }, initials(u.name || u.email));
  const top = h('header.topbar',
    h('a.brand', { href: '#/' }, h('img', { src: ASSET + 'img/icon.svg', alt: '' }), 'Walkthru'),
    h('nav.nav', { 'aria-label': 'Main' }, link('/', 'listings', 'Listings'), link('/items', 'items', 'Items'), link('/account', 'account', 'Account')),
    h('div.user', DEMO ? h('button.badge', { type: 'button', style: { border: 0, cursor: 'pointer' }, title: 'About this preview', onclick: aboutPreview }, 'Preview') : null, avatar));
  const tabs = h('nav.tabbar', { 'aria-label': 'Main' }, link('/', 'listings', 'Listings', 'home'), link('/items', 'items', 'Items', 'list'), link('/account', 'account', 'Account', 'user'));
  const main = studio ? h('div') : h('main.page');
  document.body.classList.toggle('studio-mode', !!studio);
  clear(app, top, main, tabs);
  return main;
}

async function aboutPreview() {
  const { modal } = await import('./ui.js');
  const ok = await modal('Walkthru preview', [
    h('p', 'This is the Walkthru web app running entirely in your browser, with a demo home to try. Anything you add is kept in this browser only.'),
    h('p.small.muted', 'Without the server, store pages cannot be read, so pasted product links fill in the name, store and type, and you add the price and size. Downloads and photos from store sites are off here too.'),
  ], [{ label: 'Close', value: false }, { label: 'Start over with the demo data', value: true }]);
  if (ok) { const { resetPreview } = await import('./mock.js'); resetPreview(); go('/'); location.reload(); }
}

export async function signOut() {
  try { await post('/auth/logout'); } catch { /* already gone */ }
  auth.set(null); auth.user = null; go('/login');
}

async function route() {
  if (cleanup) { try { cleanup(); } catch { /* ignore */ } cleanup = null; }
  document.querySelectorAll('.menu, .modal-back').forEach((m) => m.remove());
  const path = currentPath();
  const hit = ROUTES.map(([re, fn, opts]) => [re.exec(path), fn, opts || {}]).find(([m]) => m);
  if (!hit) { go('/'); return; }
  const [m, fn, opts] = hit;
  if (!opts.public) {
    const user = await ensureUser();
    if (!user) { sessionStorage.setItem('walkthru.next', path); go('/login'); return; }
  } else if ((path === '/login' || path === '/signup') && await ensureUser()) { go('/'); return; }
  document.body.classList.remove('studio-mode');
  const root = opts.public ? clear(app) && app : shell(opts.nav, opts.studio);
  window.scrollTo(0, 0);
  try {
    cleanup = await fn(root, m) || null;
  } catch (e) {
    console.error(e);
    clear(root, h('div.empty', h('h2', e.status === 404 ? 'Not found' : 'Something went wrong'), h('p', e.message || String(e)),
      h('a.btn', { href: '#/' }, 'Back to listings')));
  }
}

onSignedOut(() => { if (!currentPath().startsWith('/s/')) { toast('Your session ended. Please sign in again.'); go('/login'); } });
window.addEventListener('hashchange', route);
window.addEventListener('error', (e) => console.error(e.error || e.message));
route();
