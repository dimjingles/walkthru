/* Walkthru marketing site: small progressive enhancements. Every section works without JS. */
(function () {
  'use strict';
  document.documentElement.classList.remove('no-js');
  var $ = function (s, el) { return (el || document).querySelector(s); };
  var $$ = function (s, el) { return Array.prototype.slice.call((el || document).querySelectorAll(s)); };
  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* header: shadow on scroll, mobile menu */
  var header = $('.site-header');
  if (header) {
    var onScroll = function () { header.classList.toggle('scrolled', window.scrollY > 8); };
    window.addEventListener('scroll', onScroll, { passive: true }); onScroll();
    var toggle = $('.nav-toggle', header);
    if (toggle) toggle.addEventListener('click', function () {
      var open = header.dataset.open === 'true';
      header.dataset.open = String(!open); toggle.setAttribute('aria-expanded', String(!open));
    });
    $$('.nav-links a', header).forEach(function (a) { a.addEventListener('click', function () { header.dataset.open = 'false'; if (toggle) toggle.setAttribute('aria-expanded', 'false'); }); });
  }

  /* reveal on scroll */
  if ('IntersectionObserver' in window && !reduced) {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } });
    }, { rootMargin: '0px 0px -8% 0px' });
    $$('.reveal').forEach(function (el) { io.observe(el); });
  } else $$('.reveal').forEach(function (el) { el.classList.add('in'); });

  /* tour modes: tabs swap the stage figure */
  $$('[data-tour]').forEach(function (tour) {
    var tabs = $$('[role="tab"]', tour), figs = $$('.tour-stage > figure', tour), timer = null, i = 0;
    function show(n, user) {
      i = n;
      tabs.forEach(function (t, k) { t.setAttribute('aria-selected', String(k === n)); t.tabIndex = k === n ? 0 : -1; });
      figs.forEach(function (f, k) { f.classList.toggle('on', k === n); f.setAttribute('aria-hidden', String(k !== n)); });
      if (user && timer) { clearInterval(timer); timer = null; }
    }
    tabs.forEach(function (t, k) {
      t.addEventListener('click', function () { show(k, true); });
      t.addEventListener('keydown', function (e) {
        if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { var n = (k + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length; show(n, true); tabs[n].focus(); e.preventDefault(); }
      });
    });
    show(0);
    if (!reduced) timer = setInterval(function () { show((i + 1) % tabs.length); }, 4200);
  });

  /* design studio demo: a link is pasted, the item imports, the total updates */
  var studio = $('[data-studio]');
  if (studio) {
    var field = $('.field', studio), list = $('.items', studio), totalEl = $('[data-total]', studio), pin = $('.pin', studio);
    var demo = [
      { url: 'https://oakandlinen.example/products/scalloped-chandelier-41', name: 'Scalloped chandelier, 41"', meta: 'Antique brass · Dining room', price: 1199, color: '#f3e3c3', icon: 'lamp', pin: [43, 20] },
      { url: 'https://northfield.example/p/boucle-swivel-chair-ivory', name: 'Bouclé swivel chair', meta: 'Ivory · Living room', price: 849, color: '#ece7de', icon: 'chair', pin: [74, 70] },
      { url: 'https://hearthandloom.example/rugs/hand-knotted-wool-8x10', name: 'Hand-knotted wool rug, 8×10', meta: 'Oat · Living room', price: 1420, color: '#e7dccb', icon: 'rug', pin: [52, 84] }
    ];
    var icons = {
      lamp: '<svg viewBox="0 0 24 24" fill="none" stroke="#7a5413" stroke-width="1.6" stroke-linecap="round"><path d="M12 2v5M6 13a6 6 0 0 1 12 0z"/><path d="M10 16a2 2 0 0 0 4 0"/></svg>',
      chair: '<svg viewBox="0 0 24 24" fill="none" stroke="#3d4a55" stroke-width="1.6" stroke-linecap="round"><path d="M7 11V7a5 5 0 0 1 10 0v4"/><path d="M5 11h14v4H5zM8 15l-1 6M16 15l1 6"/></svg>',
      rug: '<svg viewBox="0 0 24 24" fill="none" stroke="#6d5a3c" stroke-width="1.6"><rect x="4" y="6" width="16" height="12" rx="1"/><rect x="7" y="9" width="10" height="6" rx="1"/></svg>'
    };
    var base = parseFloat(studio.dataset.base || '0'), total = base, step = 0, running = false;
    function fmt(n) { return '$' + n.toLocaleString('en-US'); }
    function type(text, done) {
      var k = 0; field.classList.add('typing');
      (function tick() { field.textContent = text.slice(0, k); k += 3; if (k <= text.length + 2) setTimeout(tick, 22); else done(); })();
    }
    function addOne() {
      if (step >= demo.length) { // reset for another loop
        $$('li.added', list).forEach(function (li) { li.remove(); }); total = base; totalEl.textContent = fmt(total); step = 0;
      }
      var d = demo[step++];
      type(d.url, function () {
        var li = document.createElement('li'); li.className = 'new loading added';
        li.innerHTML = '<span class="sw" style="background:' + d.color + '"></span><span>Importing…<small>' + d.url.replace(/^https:\/\//, '').split('/')[0] + '</small></span><span class="price"></span>';
        list.insertBefore(li, list.firstChild);
        setTimeout(function () {
          li.classList.remove('loading');
          li.innerHTML = '<span class="sw" style="background:' + d.color + '">' + icons[d.icon] + '</span><span>' + d.name + '<small>' + d.meta + '</small></span><span class="price">' + fmt(d.price) + '</span>';
          total += d.price; totalEl.textContent = fmt(total);
          field.classList.remove('typing'); field.textContent = 'Paste a product link…';
          if (pin) { pin.style.left = d.pin[0] + '%'; pin.style.top = d.pin[1] + '%'; pin.hidden = false; }
        }, 1100);
      });
    }
    function loop() { if (!running) return; addOne(); setTimeout(loop, 4200); }
    if (reduced) { addOne(); }
    else if ('IntersectionObserver' in window) {
      new IntersectionObserver(function (es) { es.forEach(function (e) { if (e.isIntersecting && !running) { running = true; setTimeout(loop, 600); } else if (!e.isIntersecting) running = false; }); }, { threshold: .35 }).observe(studio);
    }
  }

  /* directory filters */
  $$('[data-directory]').forEach(function (dir) {
    var pills = $$('.pill', dir), rows = $$('tbody tr', dir), sumEl = $('[data-sum]', dir), countEl = $('[data-count]', dir);
    function apply(room) {
      var sum = 0, n = 0;
      rows.forEach(function (r) { var on = room === 'all' || r.dataset.room === room; r.hidden = !on; if (on) { sum += parseFloat(r.dataset.price) * parseFloat(r.dataset.qty || '1'); n++; } });
      pills.forEach(function (p) { p.setAttribute('aria-pressed', String(p.dataset.room === room)); });
      if (sumEl) sumEl.textContent = '$' + sum.toLocaleString('en-US');
      if (countEl) countEl.textContent = n + (n === 1 ? ' item' : ' items');
    }
    pills.forEach(function (p) { p.addEventListener('click', function () { apply(p.dataset.room); }); });
    apply('all');
  });

  /* pricing: monthly / annual */
  var billing = $('[data-billing]');
  if (billing) {
    var btns = $$('button', billing);
    function setBill(mode) {
      btns.forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.mode === mode)); });
      $$('[data-monthly]').forEach(function (el) { el.textContent = mode === 'annual' ? el.dataset.annual : el.dataset.monthly; });
      $$('[data-per]').forEach(function (el) { el.textContent = mode === 'annual' ? el.dataset.perAnnual : el.dataset.per; });
    }
    btns.forEach(function (b) { b.addEventListener('click', function () { setBill(b.dataset.mode); }); });
  }

  /* waitlist / demo request form → POST /api/waitlist (Cloudflare Pages Function in /functions) */
  $$('form[data-waitlist]').forEach(function (form) {
    var msg = $('.form-msg', form), btn = $('button[type="submit"]', form);
    var params = new URLSearchParams(location.search), plan = $('input[name="plan"]', form);
    if (plan && params.get('plan')) plan.value = params.get('plan');
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var data = {}; new FormData(form).forEach(function (v, k) { data[k] = String(v).trim(); });
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email || '')) { msg.className = 'form-msg err'; msg.textContent = 'Please enter a valid email address.'; $('input[name="email"]', form).focus(); return; }
      data.page = location.pathname; data.referrer = document.referrer || '';
      btn.disabled = true; var label = btn.textContent; btn.textContent = 'Sending…'; msg.className = 'form-msg'; msg.textContent = '';
      fetch(form.getAttribute('action') || '/api/waitlist', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) })
        .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok) throw new Error(j.error || 'Something went wrong.'); return j; }); })
        .then(function () { form.reset(); msg.className = 'form-msg ok'; msg.textContent = 'Thanks, you\u2019re on the list. We\u2019ll be in touch within two business days.'; })
        .catch(function (err) { msg.className = 'form-msg err'; msg.textContent = (err && err.message && err.message !== 'Failed to fetch') ? err.message : 'We couldn\u2019t send that just now. Please try again in a minute.'; })
        .then(function () { btn.disabled = false; btn.textContent = label; });
    });
  });

  $$('[data-year]').forEach(function (el) { el.textContent = new Date().getFullYear(); });
})();
