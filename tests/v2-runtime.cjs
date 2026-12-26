'use strict';
const { test } = require('./lib.cjs');
const v = 2;

test('cookies-end-with-the-runtime', { v, fresh: true, time: 20000 }, async t => {
  const port = await t.port();
  const code = `require('http').createServer((q, r) => { if (q.url === '/set') r.setHeader('Set-Cookie', 'a=1; Path=/; Max-Age=1000'); r.setHeader('Content-Type', 'text/html'); r.end('<p>' + (q.headers.cookie ?? 'none') + '</p>') }).listen(${port})`;
  const show = async () => { await t.prog(code); return t.frame((await t.opened(port)).address); };
  const f = await show();
  await t.text(f, 'p', 'none', 'the cookies at first');
  t.has(await f.evaluate(async () => { await fetch('/set'); return (await fetch('/')).text(); }), 'a=1', 'the cookies after one was set');
  await t.page.reload({ waitUntil: 'commit' });
  await t.page.waitForFunction(() => globalThis.runtime?.run, null, { timeout: 10000, polling: 30 });
  await t.eval(() => __t.begin());
  await t.text(await show(), 'p', 'none', 'the cookies of the same port in a new runtime');
});
test('page-for-trying', { v, fresh: true, time: 15000 }, async t => {
  // The port has to be on the page outside the frame, and the frame has to show the port that opened last.
  const lists = (port, there, what) => t.page.waitForFunction(([p, there]) => { const b = document.body.cloneNode(true); b.querySelectorAll('iframe, script').forEach(x => x.remove()); return b.textContent.includes(p) === there; }, [String(port), there], { timeout: 4000, polling: 50 }).catch(() => t.fail(what));
  const shows = async (address, text) => { const s = Date.now(); while (Date.now() - s < 5000) { for (const f of t.page.frames()) if (f.url().startsWith(address) && await f.evaluate(() => document.body.textContent.trim()).catch(() => '') === text) return; await t.sleep(50); } t.fail(`the frame of the page for trying does not show ${text}, the page of the port that opened last`); };
  const go = async n => { const port = await t.port(), p = await t.prog(`require('http').createServer((q, r) => { r.setHeader('Content-Type', 'text/html'); r.end('<p>page ${n}</p>') }).listen(${port})`, { as: n + '.js' }); return { port, p, ...await t.opened(port) }; };
  const a = await go('one'); await lists(a.port, true, 'the page for trying does not list an open port'); await shows(a.address, 'page one'); const b = await go('two'); await lists(b.port, true, 'the page for trying does not list a second open port'); await shows(b.address, 'page two');
  await b.p.force(); await t.closed(b.port); await lists(b.port, false, 'the page for trying still lists a port that is closed');
});
