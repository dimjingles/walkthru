// API client for the Walkthru server (/api/v1). The sign-in token lives in localStorage.
// In the hosted preview (no server) every call is answered in the browser by mock.js.
import { DEMO } from './config.js';
import { saveText } from './ui.js';

const BASE = '/api/v1';
const KEY = 'walkthru.token';

export class ApiError extends Error {
  constructor(status, message, body) { super(message); this.status = status; this.body = body; }
}

export const auth = {
  get token() { try { return localStorage.getItem(KEY); } catch { return null; } },
  set(token) { try { token ? localStorage.setItem(KEY, token) : localStorage.removeItem(KEY); } catch { /* private mode */ } },
  user: null,
};

const listeners = new Set();
export function onSignedOut(fn) { listeners.add(fn); }

function detail(body, status) {
  if (!body) return `Request failed (${status})`;
  if (typeof body.detail === 'string') return body.detail;
  if (Array.isArray(body.detail)) return body.detail.map((d) => (d.loc ? d.loc.slice(-1)[0] + ': ' : '') + d.msg).join('; ');
  return `Request failed (${status})`;
}

export async function api(path, { method = 'GET', body, raw, signal, public: pub } = {}) {
  if (DEMO) {
    const { mockApi } = await import('./mock.js');
    try { return await mockApi(method, path, body); } catch (e) { throw new ApiError(e.status || 500, e.message); }
  }
  const headers = {};
  if (auth.token && !pub) headers.Authorization = `Bearer ${auth.token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  let res;
  try {
    res = await fetch(BASE + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined, signal });
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    throw new ApiError(0, "Can't reach Walkthru. Check your connection and try again.");
  }
  if (raw) { if (!res.ok) throw new ApiError(res.status, `Request failed (${res.status})`); return res; }
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  if (res.status === 401 && !pub && auth.token) { auth.set(null); auth.user = null; listeners.forEach((f) => f()); }
  if (!res.ok) throw new ApiError(res.status, detail(data, res.status), data);
  return data;
}

export const get = (p, o) => api(p, o);
export const post = (p, body, o) => api(p, { ...o, method: 'POST', body: body ?? {} });
export const patch = (p, body) => api(p, { method: 'PATCH', body });
export const put = (p, body) => api(p, { method: 'PUT', body });
export const del = (p) => api(p, { method: 'DELETE' });

export async function download(path, filename) {
  if (DEMO) { const r = await api(path); saveText(r.csv, r.filename || filename); return; }
  const res = await api(path, { raw: true });
  const blob = await res.blob();
  const cd = res.headers.get('Content-Disposition') || '';
  const m = /filename="([^"]+)"/.exec(cd);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = (m && m[1]) || filename; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

// images behind sign-in (listing covers): fetched with the token, shown from a blob URL
const blobCache = new Map();
export async function authedImage(url) {
  if (!url || DEMO) return null;
  if (blobCache.has(url)) return blobCache.get(url);
  const p = fetch(url, { headers: auth.token ? { Authorization: `Bearer ${auth.token}` } : {} })
    .then((r) => (r.ok ? r.blob() : null)).then((b) => (b ? URL.createObjectURL(b) : null)).catch(() => null);
  blobCache.set(url, p);
  return p;
}
