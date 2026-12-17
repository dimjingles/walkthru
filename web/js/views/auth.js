import { ASSET } from '../config.js';
import { auth, post } from '../api.js';
import { go } from '../main.js';
import { h } from '../ui.js';

export function renderAuth(root, kind) {
  const signup = kind === 'signup';
  const err = h('div.error', { hidden: true, role: 'alert' });
  const fields = signup ? [
    h('label.field', 'Your name', h('input', { name: 'name', autocomplete: 'name', required: true, maxlength: 200 })),
  ] : [];
  const role = signup ? h('label.field', 'I mostly', h('select', { name: 'role' },
    h('option', { value: 'agent' }, 'Show homes to clients (agent)'), h('option', { value: 'designer' }, 'Design and furnish spaces'))) : null;
  const btn = h('button.btn.primary', { type: 'submit', style: { minHeight: '46px' } }, signup ? 'Create account' : 'Sign in');
  const form = h('form', { onsubmit: async (e) => {
    e.preventDefault(); err.hidden = true; btn.disabled = true;
    const f = Object.fromEntries(new FormData(form));
    try {
      const r = await post(signup ? '/auth/signup' : '/auth/login', { ...f, device: 'web' }, { public: true });
      auth.set(r.token); auth.user = r.user;
      const next = sessionStorage.getItem('walkthru.next'); sessionStorage.removeItem('walkthru.next');
      go(next && !next.startsWith('/log') && !next.startsWith('/sign') ? next : '/');
    } catch (ex) { err.textContent = ex.message; err.hidden = false; btn.disabled = false; }
  } },
    h('div.stack', { style: { gap: '6px', marginBottom: '6px' } }, h('div.eyebrow', 'Walkthru'), h('h1', signup ? 'Create your account' : 'Welcome back')),
    err, ...fields,
    h('label.field', 'Email', h('input', { name: 'email', type: 'email', autocomplete: 'email', required: true })),
    h('label.field', 'Password', signup ? h('span.hint', 'At least 8 characters') : null,
      h('input', { name: 'password', type: 'password', autocomplete: signup ? 'new-password' : 'current-password', required: true, minlength: signup ? 8 : null })),
    role, btn,
    h('p.switch', signup ? 'Already have an account? ' : 'New to Walkthru? ', h('a', { href: signup ? '#/login' : '#/signup' }, signup ? 'Sign in' : 'Create an account')));
  root.append(h('div.auth',
    h('section.art',
      h('a.brand', { href: '#/login' }, h('img', { src: ASSET + 'img/icon.svg', alt: '' }), 'Walkthru'),
      h('div', h('h1', 'Scan a home. Walk it in 3D. Furnish it with real products.'),
        h('ul', h('li', 'Tours your clients can walk on any phone or laptop, from one link.'),
          h('li', 'Paste a link from any store to drop that sofa or chandelier into the room at its real size.'),
          h('li', 'Every item, price and room in one list, ready to share or order.'))),
      h('p.small', { style: { color: '#8d97a1' } }, 'Made for agents, stagers and designers.')),
    h('section.form', form)));
}
