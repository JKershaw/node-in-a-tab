// Runs at the start of every HTML page that a program serves: cookies, and what goes wrong in the page.
// It is put into one line, and `given` has { ours, added, nonce, key, cookies, port }.
import { makeCookies } from '../cookies.js';
import { takeOver } from './socket.js';
export default function(given) {
  const { ours, added, nonce, key } = given, me = document.currentScript, workers = navigator.serviceWorker, send = workers && ServiceWorker.prototype.postMessage;
  me?.remove();
  const tell = (x) => { try { send.call(workers.controller, x); } catch { /* nobody is there to hear it */ } };
  // document.cookie answers at once, so the page has its own list of the cookies. The service worker sends a new one before
  // it hands on an answer that changes them. What the page sets goes the way that requests go, so that none overtakes it
  const jar = makeCookies(), ask = window.fetch, waits = workers && ServiceWorkerContainer.prototype.startMessages; jar.load(given.cookies);
  Object.defineProperty(Document.prototype, 'cookie', { configurable: true, enumerable: true, get() { return jar.get(location.pathname, true); }, set(v) { v = String(v); jar.set(v, location.pathname, true); ask(`${ours}cookies?${encodeURIComponent(v)}&${encodeURIComponent(location.pathname)}`, { keepalive: true }).catch(() => {}); } });
  // The address of this page has one service worker already, and without it nothing would arrive
  if (workers) Object.defineProperty(ServiceWorkerContainer.prototype, 'register', { configurable: true, writable: true, enumerable: true, value: function register() { return Promise.reject(new DOMException('A page in Node in a tab can\'t have a service worker of its own.', 'NotSupportedError')); } });
  workers?.addEventListener('message', (e) => { if (e.data?.nodeInATab === 'cookies') { e.stopImmediatePropagation(); if (e.data.key === key) jar.load(e.data.list); e.ports[0]?.postMessage(1); } }); if (waits) waits.call(workers);
  if (workers && window.WebSocket) takeOver({ own: given.port, reach: ({ port, path }, protocols, end) => { try { send.call(workers.controller, { t: 'socket', port, protocols, path, from: given.port }, [end]); } catch { end.postMessage({ t: 'closed', code: 1006, reason: '', clean: false, failed: true }); } } });
  // Several tabs may run something under the same address. Then the service worker asks to which of them this page belongs
  // A worker made from a blob can't say it, and nothing but its address tells who made it. So the page remembers those
  const made = new Set(), { createObjectURL } = URL; URL.createObjectURL = { createObjectURL(x) { const u = createObjectURL.call(URL, x); made.add(u); if (made.size > 1000) made.delete(made.values().next().value); return u; } }.createObjectURL;
  // A frame in it that the page has written itself (`srcdoc`) has no script of ours, so this one answers for it
  const inside = (w) => { for (let i = 0; i < w.length; i++) try { send.call(w[i].navigator.serviceWorker.controller, { t: 'mine', key }); inside(w[i]); } catch { /* of another origin */ } };
  workers?.addEventListener('message', (e) => { if (e.data?.nodeInATab === 'whose') { e.stopImmediatePropagation(); tell({ t: 'mine', key }); if (made.has(e.data.url)) tell({ t: 'mine', key, of: e.data.client }); inside(window); } });
  const { href, origin } = location;
  const place = (file, line) => { if (!file) return undefined; let f = file; try { const u = new URL(file, href); f = u.origin === origin ? decodeURIComponent(u.pathname).slice(1) || 'index.html' : u.href; } catch { /* a name that isn't an address */ } return line ? `${f}:${line}` : f; };
  const fromStack = (e) => { const m = typeof e?.stack === 'string' && /(?:\(|at |@)((?:https?|file|blob):[^\s()]+?):(\d+):\d+\)?/.exec(e.stack); return m ? place(m[1], +m[2]) : undefined; };
  const words = (v) => { if (typeof v === 'string') return v; try { if (v instanceof Error || (v && typeof v === 'object' && typeof v.stack === 'string')) return `${v.name ?? 'Error'}: ${v.message}`; if (v instanceof Element) return v.outerHTML.slice(0, 200); if (v && typeof v === 'object') return JSON.stringify(v) ?? String(v); return String(v); } catch { return Object.prototype.toString.call(v); } };
  addEventListener('error', (e) => {
    if (e.target && e.target !== window) { const a = e.target.src || e.target.href; if (a) tell({ t: 'error', kind: 'error', message: `${a.startsWith(origin) ? a.slice(origin.length) : a} could not be loaded`, where: place(href) }); return; }
    tell({ t: 'error', kind: 'error', message: e.error ? words(e.error) : e.message, where: place(e.filename, e.lineno) ?? fromStack(e.error) });
  }, true);
  addEventListener('unhandledrejection', (e) => tell({ t: 'error', kind: 'promise', message: words(e.reason), where: fromStack(e.reason) }));
  const { error } = console; console.error = { error(...a) {
    const first = typeof a[0] === 'string' && /%[sdifoOc]/.test(a[0]) ? (() => { const r = a.slice(1); return [a[0].replace(/%([sdifoOc%])/g, (m, c) => c === '%' ? '%' : r.length ? c === 'c' ? (r.shift(), '') : words(r.shift()) : m), ...r]; })() : a;
    const at = String(new Error().stack).split('\n').slice(2).join('\n');
    tell({ t: 'error', kind: 'logged', message: first.map((x) => words(x)).join(' '), where: fromStack({ stack: at }) });
    return error.apply(console, a);
  } }.error;
  for (const s of added) { const x = document.createElement('script'); if (nonce) x.nonce = nonce; x.textContent = s; (document.head ?? document.documentElement).append(x); x.remove(); }
}
