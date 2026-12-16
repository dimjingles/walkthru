// Cloudflare Pages Function: POST /api/waitlist
// Stores early-access sign-ups in a KV namespace bound as WAITLIST (Pages project > Settings > Functions > KV bindings).
// Optional: set NOTIFY_WEBHOOK (e.g. a Slack incoming webhook URL) to get a message for each sign-up.
const ROLES = new Set(['realtor', 'brokerage', 'designer', 'homeowner', 'other']);
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const clip = (v, n) => String(v || '').trim().slice(0, n);

export async function onRequestPost({ request, env }) {
  let data;
  try { data = await request.json(); } catch { return json({ error: 'Please send the form again.' }, 400); }
  if (data.company_site) return json({ ok: true }); // honeypot: bots fill hidden fields
  const email = clip(data.email, 200).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ error: 'Please enter a valid email address.' }, 400);
  const entry = {
    email,
    name: clip(data.name, 120),
    role: ROLES.has(data.role) ? data.role : 'other',
    volume: clip(data.volume, 40),
    plan: clip(data.plan, 40),
    page: clip(data.page, 200),
    referrer: clip(data.referrer, 300),
    country: request.cf && request.cf.country || '',
    at: new Date().toISOString(),
  };
  if (!env.WAITLIST) return json({ error: 'Sign-ups are not switched on yet. Please try again soon.' }, 503);
  const key = 'signup:' + email;
  const prev = await env.WAITLIST.get(key, 'json');
  await env.WAITLIST.put(key, JSON.stringify({ ...prev, ...entry, first: prev ? prev.first || prev.at : entry.at }));
  if (env.NOTIFY_WEBHOOK && !prev) {
    const text = `New early-access sign-up: ${entry.name || '(no name)'} <${email}>, ${entry.role}${entry.volume ? ', ' + entry.volume + ' listings/yr' : ''}${entry.plan ? ', plan ' + entry.plan : ''}`;
    try { await fetch(env.NOTIFY_WEBHOOK, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }) }); } catch { /* sign-up is saved either way */ }
  }
  return json({ ok: true });
}

