// The small page. It is seen in a few places. Hidden, in the page that runs everything: there it keeps the line between the
// service worker and the kernel, or is the place where the kernel itself lives (src/index.js, `makeHouse`). And for a moment in a frame, when the service worker isn't there yet or doesn't know the frame.
import { measure, limit } from '../figures.js';
const SMALL = '/node-in-a-tab.html', key = location.search.slice(1), hidden = location.pathname === SMALL;
const say = (s) => { document.body.textContent = s; };
const above = () => { const l = []; for (let w = window; w !== w.parent;) { w = w.parent; l.push(w); } return l; };
async function worker() {
  if (!navigator.serviceWorker) throw new Error('This browser gives no service worker here, and without one no page can be shown.');
  const r = await navigator.serviceWorker.register('/node-in-a-tab.sw.js', { scope: '/', updateViaCache: 'none' }), w = r.active ?? r.waiting ?? r.installing;
  if (w.state !== 'activated') await new Promise((ok, no) => { w.addEventListener('statechange', () => { if (w.state === 'activated') ok(); if (w.state === 'redundant') no(new Error('The service worker for this page didn\'t start.')); }); });
  return () => r.active ?? w;
}
if (hidden && key === 'kernel') {
  addEventListener('message', ({ source, data, ports }) => {
    if (source !== parent) return; if (data?.nodeInATab === 'there') return parent.postMessage({ nodeInATab: 'there' }, '*'); if (data?.nodeInATab === 'memory') return void measure().then((parts) => ports[0].postMessage({ parts }), (e) => ports[0].postMessage({ why: e.message })); if (data?.nodeInATab !== 'kernel') return;
    const w = new Worker(URL.createObjectURL(new Blob([data.code], { type: 'text/javascript' })), { name: 'kernel' }); w.onerror = (e) => { e.preventDefault(); console.error('Node in a tab:', e.message); ports[0].close(); }; w.postMessage(data.start, ports);
  });
  parent.postMessage({ nodeInATab: 'kernel', can: crossOriginIsolated, limit: limit() }, '*');
} else if (hidden) {
  const ask = () => parent.postMessage({ nodeInATab: 'line', key }, '*'), pages = new Set(); let ready;       // `pages`: what the service worker knows to belong to this tab. It forgets that when the browser ends it
  addEventListener('message', async (e) => { if (e.source !== parent) return; const w = await ready; if (e.data?.nodeInATab === 'line') w().postMessage({ t: 'line', key, pages: [...pages] }, e.ports); else if (e.data?.nodeInATab === 'stay') w().postMessage({ t: 'stay' }); });
  navigator.serviceWorker?.addEventListener('message', (e) => { if (e.data?.t === 'line') ask(); else if (e.data?.t === 'yours') { pages.add(e.data.id); if (pages.size > 1000) pages.delete(pages.values().next().value); } });
  ready = worker(); ready.then(ask, (e) => parent.postMessage({ nodeInATab: 'failed', key, why: e.message }, '*'));
} else (async () => {
  const frames = above(); if (!frames.length) return say('This page comes out of a program that runs in another tab. It can only be shown there.');
  const whose = new Promise((ok) => { addEventListener('message', (e) => { if (e.data?.nodeInATab === 'whose' && frames.includes(e.source)) ok(e.data.key); }); });
  for (const w of frames) w.postMessage({ nodeInATab: 'whose' }, '*');
  try {
    const w = await worker(), found = await Promise.race([whose, new Promise((ok) => setTimeout(ok, 5000))]);
    if (!found) return say('Nothing around this page runs a program for it.');
    const c = new MessageChannel(), there = new Promise((ok) => { c.port1.onmessage = (e) => ok(e.data); }); w().postMessage({ t: 'ticket', key: found }, [c.port2]);
    if (await there) location.reload(); else say('The program could not be reached. Loading this page again may help.');
  } catch (e) { say(e.message); }
})();
