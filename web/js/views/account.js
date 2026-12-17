import { auth, patch } from '../api.js';
import { signOut } from '../main.js';
import { h, toast } from '../ui.js';

export function renderAccount(root) {
  const u = auth.user;
  const err = h('div.error', { hidden: true });
  const form = h('form.card.pad.stack', { style: { maxWidth: '560px' }, onsubmit: async (e) => {
    e.preventDefault(); err.hidden = true;
    const d = Object.fromEntries(new FormData(form));
    try { auth.user = await patch('/me', d); toast('Saved'); } catch (ex) { err.textContent = ex.message; err.hidden = false; }
  } },
    h('h2', 'Your profile'), h('p.small.muted', 'Clients see your name, brokerage, phone and email on the tours you share.'), err,
    h('label.field', 'Name', h('input', { name: 'name', value: u.name, maxlength: 200, autocomplete: 'name' })),
    h('label.field', 'Brokerage or studio', h('input', { name: 'brokerage', value: u.brokerage, maxlength: 200, autocomplete: 'organization' })),
    h('label.field', 'Phone', h('input', { name: 'phone', value: u.phone, maxlength: 50, type: 'tel', autocomplete: 'tel' })),
    h('label.field', 'Email', h('input', { value: u.email, readonly: true })),
    h('div.row', h('button.btn.primary', { type: 'submit' }, 'Save')));
  root.append(h('div.page-head', h('div.titles', h('div.eyebrow', 'Account'), h('h1', u.name || u.email))), form,
    h('div.card.pad.stack', { style: { maxWidth: '560px', marginTop: '18px' } }, h('h2', 'Sign out'),
      h('p.small.muted', 'Signs you out of this browser. The iPhone app stays signed in.'), h('div', h('button.btn', { onclick: signOut }, 'Sign out'))));
}
