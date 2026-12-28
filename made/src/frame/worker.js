// The service worker of every address that shows a program's page. It passes on what the page asks for to the kernel,
// through a line that it gets from the small page (page.js). The browser may end it at any time: then it asks for a new line.
const OURS = '/~node-in-a-tab/', SMALL = '/node-in-a-tab.html', OWN = '/node-in-a-tab.sw.js', PIECE = 1 << 20;
// `known`: to which tab each page, worker and small page belongs, by the browser's own number for it. An address says nothing about that, because tabs share it
const lines = new Map(), known = new Map(), wanting = new Map(), asking = new Map(); let number = 0;

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('message', (e) => {
  const q = e.data, from = e.source;
  if (q.t === 'line') { open(q.key, e.ports[0], from.id, q.pages); e.ports[1]?.postMessage('there'); }
  // The small page is about to load again, and the browser then says that it was this one that asked
  else if (q.t === 'ticket') { const back = e.ports[0]; e.waitUntil(lineOf(q.key, 10000).then((l) => { if (l) learn(from.id, q.key); back.postMessage(!!l); })); }
  else if (q.t === 'mine') learn(q.of ?? from.id, q.key);
  // From here on a WebSocket has a line of its own to the kernel, and doesn't care whether this worker lives
  else if (q.t === 'socket') { const [end] = e.ports; e.waitUntil(lineFor(from.id).then((l) => { if (l && l !== 'several') l.port.postMessage({ ...q, end }, [end]); else end.postMessage({ t: 'closed', code: 1006, reason: '', clean: false, failed: true }); })); }
  else if (q.t === 'error') e.waitUntil(lineFor(from.id).then((l) => l?.port.postMessage(q)));
  // 'stay' only keeps the browser from ending this worker while an answer still goes on
});

function open(key, port, frame, pages = []) {
  const l = { key, port, frame, asks: new Map() }; lines.set(key, l); for (const id of pages) learn(id, key, false);
  port.onmessage = ({ data: x }) => l.asks.get(x.id)?.(x);
  for (const f of wanting.get(key) ?? []) f(l); wanting.delete(key);
}
// The hidden frame of the tab remembers it as well, for the worker that comes after this one
function learn(client, key, tell = true) {
  if (known.get(client) === key) return; known.delete(client); known.set(client, key); if (known.size > 5000) known.delete(known.keys().next().value);
  for (const f of asking.get(client) ?? []) f(key); asking.delete(client);
  if (tell && lines.has(key)) self.clients.get(lines.get(key).frame).then((c) => c?.postMessage({ t: 'yours', id: client }));
}
const inTime = (p, ms, otherwise) => Promise.race([p, new Promise((ok) => setTimeout(ok, ms, otherwise))]);
const small = async () => (await self.clients.matchAll({ includeUncontrolled: true, type: 'window' })).filter((c) => new URL(c.url).pathname === SMALL);
const keyOf = (c) => new URL(c.url).search.slice(1);
// The lines that there are. One whose small page is gone belongs to a tab that is gone
async function all() {
  const s = await small(), here = new Set(s.map(keyOf)); for (const k of [...lines.keys()]) if (!here.has(k)) lines.delete(k);
  return s;
}
async function lineOf(key, ms = 5000) {
  const l = lines.get(key); if (l) return l;
  const p = new Promise((ok) => { if (!wanting.has(key)) wanting.set(key, []); wanting.get(key).push(ok); });
  for (const c of await small()) if (keyOf(c) === key) c.postMessage({ t: 'line' });
  return inTime(p, ms);
}
async function lineFor(client, navigation) {
  const l = lines.get(known.get(client)); if (l) return l;
  const s = await all(); if (!s.length) return undefined;
  if (s.length === 1 && !known.has(client)) return lineOf(keyOf(s[0]));
  const key = known.get(client) ?? (client ? await whose(client, s) : undefined);
  if (key) return s.some((x) => keyOf(x) === key) ? lineOf(key) : undefined;      // never the program of another tab
  return navigation ? 'several' : lineOf(keyOf(s.at(-1)));   // several tabs run something under this address: the page itself has to find out to which it belongs
}
// This worker is new and doesn't know a page yet. The hidden frames bring what they have remembered along with their lines, and
// the pages are asked, also for the frames in them that have no script of ours. A second is enough for the pages, but the frames are waited for
async function whose(client, s) {
  const { url } = await self.clients.get(client) ?? {};
  for (const c of await self.clients.matchAll({ type: 'window' })) if (new URL(c.url).pathname !== SMALL) c.postMessage({ nodeInATab: 'whose', client, url });
  return Promise.race([new Promise((ok) => { if (known.has(client)) return ok(known.get(client)); if (!asking.has(client)) asking.set(client, []); asking.get(client).push(ok); }), Promise.all([...s.map((x) => lineOf(keyOf(x))), new Promise((ok) => setTimeout(ok, 1000))]).then(() => { asking.delete(client); return known.get(client); })]);
}

self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url); if (u.origin !== location.origin || u.pathname === OWN || u.pathname === SMALL) return;
  if (u.pathname === OURS + 'cookies') return e.respondWith(bake(e, u));
  e.respondWith((baking.get(e.clientId) ?? Promise.resolve()).then(() => serve(e, u)));
});
// A page has set document.cookie. Whatever it asks for after that waits until the kernel has been told
const baking = new Map();
function bake(e, u) {
  const [set, address] = u.search.slice(1).split('&').map(decodeURIComponent), before = baking.get(e.clientId);
  const done = (async () => { await before; const l = await lineFor(e.clientId); if (!l || l === 'several') return; const id = ++number; l.asks.set(id, (x) => { l.asks.delete(id); tellCookies(l, x.list, e.clientId); }); l.port.postMessage({ t: 'cookie', id, address, set }); })();
  baking.set(e.clientId, done); return done.then(() => { if (baking.get(e.clientId) === done) baking.delete(e.clientId); return new Response(null, { status: 204 }); });
}
// Gives every page of this port the new list, and waits until they have it
async function tellCookies(l, list, except) {
  const pages = (await self.clients.matchAll({ type: 'window' })).filter((c) => c.id !== except && new URL(c.url).pathname !== SMALL && (known.get(c.id) ?? l.key) === l.key);
  await inTime(Promise.all(pages.map((c) => new Promise((ok) => { const m = new MessageChannel(); m.port1.onmessage = ok; c.postMessage({ nodeInATab: 'cookies', list, key: l.key }, [m.port2]); }))), 300);
}
const page = (status, text) => new Response(`<!doctype html><meta charset="utf-8"><title>${status}</title><style>:root{color-scheme:light dark}body{font:16px/1.5 sans-serif;margin:40px}</style><p>${text.replace(/[&<]/g, (c) => c === '&' ? '&amp;' : '&lt;')}</p>`, { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cross-Origin-Embedder-Policy': 'credentialless', 'Cross-Origin-Resource-Policy': 'cross-origin', 'Cache-Control': 'no-store' } });
async function serve(e, u) {
  const q = e.request, navigation = q.mode === 'navigate', address = u.pathname + u.search;
  let l = await lineFor(e.clientId, navigation);
  if (l === 'several') l = undefined;                        // a form as well: when the small page loads again, the browser sends it once more
  if (!l) return navigation ? fetch(SMALL) : Response.error();
  const client = e.resultingClientId || e.clientId; if (client) learn(client, l.key);
  return pass(l, q, address, navigation);
}
async function pass(l, q, address, navigation) {
  const id = ++number, headers = [...q.headers], reader = q.body?.getReader(); let body, more = false, next;
  if (reader) {                                              // What is there quickly goes in one piece with its length, and the rest as it comes
    const parts = []; let n = 0; const late = new Promise((ok) => setTimeout(ok, 50, 'late'));
    for (;;) { next = reader.read(); const r = await Promise.race([next, late]); if (r === 'late') { more = true; break; } next = undefined; if (r.done) break; parts.push(r.value); n += r.value.length; if (n >= PIECE) { more = true; break; } }
    body = new Uint8Array(n); let at = 0; for (const p of parts) { body.set(p, at); at += p.length; }
  }
  return new Promise((answer) => {
    let out, begun = false, over = false, sent = 0, go; const stop = () => { if (!over) { over = true; l.asks.delete(id); l.port.postMessage({ t: 'stop', id }); } };
    const hear = (x) => {
      if (x.t === 'head') {
        begun = true; const h = new Headers(); for (const [k, v] of x.headers) try { h.append(k, v); } catch { /* not a header that a browser takes */ }
        const none = [101, 204, 205, 304].includes(x.status) || q.method === 'HEAD' || !x.more; let stream = null;
        if (!none) {
          stream = new ReadableStream({ start(c) { out = c; }, pull() {}, cancel: stop }, new ByteLengthQueuingStrategy({ highWaterMark: PIECE }));
          // Only what somebody has taken is reported back, so that a program never runs ahead of a slow page
          stream = stream.pipeThrough(new TransformStream({ transform(b, c) { c.enqueue(b); l.port.postMessage({ t: 'got', id, n: b.length }); } }, undefined, new ByteLengthQueuingStrategy({ highWaterMark: 65536 })));
          const c = x.coded && { gzip: 'gzip', 'x-gzip': 'gzip', deflate: 'deflate', br: 'brotli' }[x.coded.toLowerCase()];     // nobody asked for it, and the browser only unpacks what comes from outside
          if (c) try { stream = stream.pipeThrough(new DecompressionStream(c)); h.delete('content-encoding'); h.delete('content-length'); } catch { /* it doesn't know this one */ }
        }
        const status = x.status < 200 || x.status > 599 ? 502 : x.status;
        try { answer(new Response(stream, { status, statusText: x.text.replace(/[^\t\x20-\x7e\x80-\xff]/g, ''), headers: h })); } catch { answer(new Response(stream, { status, headers: h })); }
      } else if (x.t === 'piece') out?.enqueue(x.b);
      else if (x.t === 'end') { over = true; l.asks.delete(id); try { out?.close(); } catch { /* somebody has gone already */ } }
      else if (x.t === 'fail') { over = true; l.asks.delete(id); if (begun) try { out?.error(new TypeError(x.why)); } catch { /* the same */ } else answer(navigation ? page(502, x.why) : Response.error()); }
      else if (x.t === 'took') { sent -= x.n; if (sent < PIECE) go?.(); }
    };
    let first; l.asks.set(id, (x) => { if (x.t === 'head' && x.cookies && !navigation) first = tellCookies(l, x.cookies).then(() => { first = undefined; hear(x); }); else if (first) first = first.then(() => hear(x)); else hear(x); });
    q.signal?.addEventListener('abort', stop);
    l.port.postMessage({ t: 'ask', id, method: q.method, address, headers, referrer: /^https?:/.test(q.referrer) ? q.referrer : '', to: q.destination, cors: q.mode === 'cors' && q.method !== 'GET', cookies: q.credentials !== 'omit', body, more });
    if (more) (async () => {
      try { for (;;) { const r = await (next ?? reader.read()); next = undefined; if (r.done || over) break; sent += r.value.length; l.port.postMessage({ t: 'body', id, b: r.value }); if (sent >= PIECE) await new Promise((ok) => { go = ok; }); } if (!over) l.port.postMessage({ t: 'last', id }); } catch { stop(); if (!begun) answer(Response.error()); }
    })();
  });
}
