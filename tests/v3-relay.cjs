'use strict';
// A relay that whoever uses the runtime brings along. The module here stands in for one: the service behind it is a few lines of its own.
const { test, js } = require('./lib.cjs');
const v = 3, fresh = true, time = 30000;
const module_ = js`const enc = new TextEncoder(), dec = new TextDecoder('latin1');
export async function connect(host, own) {
  if (host === 'broken.test') throw Object.assign(new Error('the relay is having a rest'), { code: 'ERR_REST' });
  if (host === 'nocode.test') throw new Error('no code on this one');
  let out, got = '', total = 0, need = -1, sent = 0, cancelled = false;
  const say = (s) => out.enqueue(enc.encode(s));
  const readable = new ReadableStream({ start(c) { out = c; }, pull(c) { if (!sent) return; const n = Math.min(65536, sent); sent -= n; c.enqueue(new Uint8Array(n).fill(120)); if (!sent) c.close(); }, cancel() { cancelled = true; } });
  const writable = new WritableStream({ write(b) {
    if (!(b instanceof Uint8Array)) throw new Error('not bytes');
    if (need >= 0) { total += b.length; } else { got += dec.decode(b); const i = got.indexOf('\r\n\r\n'); if (i < 0) return; need = Number(/content-length: (\d+)/i.exec(got)?.[1] ?? 0); total = got.length - i - 4; }
    if (total < need) return;
    const head = got.slice(0, got.indexOf('\r\n\r\n')), way = head.split(' ')[1]; got = ''; const had = total; need = -1; total = 0;
    if (way === '/cookies') say('HTTP/1.1 200 OK\r\nSet-Cookie: a=1; HttpOnly\r\nSet-Cookie: b=2\r\nETag: "x"\r\nContent-Length: 2\r\n\r\nok');
    else if (way === '/moved') say('HTTP/1.1 302 Found\r\nLocation: https://elsewhere.test/there\r\nContent-Length: 0\r\n\r\n');
    else if (way === '/head') say('HTTP/1.1 200 OK\r\nContent-Length: ' + head.length + '\r\n\r\n' + head);
    else if (way === '/own') { (async () => { const s = JSON.stringify({ native: ['fetch', 'WebSocket', 'setTimeout', 'clearTimeout'].map((n) => /native code/.test(Function.prototype.toString.call(globalThis[n]))), certificates: own.certificates, asked: await own.ask({ a: [1, new Uint8Array([2])] }).then((x) => [x.heard.a[0], x.heard.a[1] instanceof Uint8Array, x.at]), no: await own.ask({ no: 1 }).catch((e) => [e.message, e.code]) }); say('HTTP/1.1 200 OK\r\nContent-Length: ' + s.length + '\r\n\r\n' + s); })(); }
    else if (way === '/up') say('HTTP/1.1 200 OK\r\nContent-Length: ' + String(had).length + '\r\n\r\n' + had);
    else if (way === '/big') { say('HTTP/1.1 200 OK\r\nConnection: close\r\n\r\n'); sent = 5_000_000; const n = Math.min(65536, sent); sent -= n; out.enqueue(new Uint8Array(n).fill(120)); }
    else if (way === '/cut') { say('HTTP/1.1 200 OK\r\nContent-Length: 100\r\n\r\nhalf'); setTimeout(() => out.error(Object.assign(new Error('the line was cut'), { code: 'ERR_CUT' })), 50); }
    else say('HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n');
  } });
  return { readable, writable };
}`;
const begin = (t, missing) => t.eval(async ([source, missing]) => {
  await runtime.stop(); const { start } = await import(new URL('./dist/node-in-a-tab.js', location.href).href);
  const module = missing ? new URL('/not-there/relay.js', location.href).href : 'data:text/javascript,' + encodeURIComponent(source); // from another origin, as programs are
  globalThis.runtime = await start({ name: 'you', relay: { hosts: ['service.test', 'broken.test', 'nocode.test'], module, answer: async (q) => { if (q?.no) throw Object.assign(new Error('not for you'), { code: 'ERR_NO' }); return { heard: q, at: typeof document, n: globalThis.__asked = (globalThis.__asked ?? 0) + 1 }; } } }); __t.off = undefined; __t.begin();
}, [module_, missing]);
const ask = js`const https = require('https'); const ask = (host, path, o = {}, body) => new Promise((f) => { const q = https.request({ host, path, ...o }, (r) => { let n = 0, s = ''; r.on('data', (d) => { n += d.length; if (n < 5000) s += d; }).on('end', () => f({ status: r.statusCode, headers: r.headers, n, s })).on('error', (e) => f({ late: e.code, m: e.message })); }); q.on('error', (e) => f({ code: e.code, m: e.message })); q.end(body); }); `;

test('relay-shows-what-the-browser-hides', { v, time, fresh }, async t => {
  await begin(t);
  await t.json(ask + js`(async () => { const c = await ask('service.test', '/cookies'), m = await ask('service.test', '/moved'), h = await ask('service.test', '/head', { headers: { 'User-Agent': 'mine/1', Cookie: 'k=1' } });
    console.log(JSON.stringify({ cookies: c.headers['set-cookie'], tag: c.headers.etag, body: c.s, moved: [m.status, m.headers.location], agent: /user-agent: mine\/1/i.test(h.s), cookie: /cookie: k=1/i.test(h.s) })); })()`,
    { cookies: ['a=1; HttpOnly', 'b=2'], tag: '"x"', body: 'ok', moved: [302, 'https://elsewhere.test/there'], agent: true, cookie: true }, 'what comes through the relay');
});
test('relay-carries-much-both-ways', { v, time, fresh }, async t => {
  await begin(t);
  await t.json(ask + js`(async () => { const up = await ask('service.test', '/up', { method: 'POST', headers: { 'Content-Length': 3000000 } }, Buffer.alloc(3000000, 97)), big = await ask('service.test', '/big');
    const f = await fetch('https://service.test/up', { method: 'POST', body: 'abc' }); console.log(JSON.stringify({ up: up.s, big: big.n, fetched: await f.text() })); })()`, { up: '3000000', big: 5000000, fetched: '3' }, 'much through the relay');
});
test('relay-that-fails', { v, time, fresh }, async t => {
  await begin(t);
  await t.json(ask + js`(async () => { const a = await ask('broken.test', '/'), b = await ask('nocode.test', '/'), c = await ask('service.test', '/cut'); console.log(JSON.stringify({ a: a.code, said: /having a rest/.test(a.m), b: b.code, cut: c.late ?? c.code })); })()`,
    { a: 'ERR_REST', said: true, b: 'ECONNREFUSED', cut: 'ERR_CUT' }, 'a relay that fails');
});
test('relay-module-that-is-not-there', { v, time, fresh }, async t => {
  await begin(t, true); await t.json(ask + js`(async () => { const a = await ask('service.test', '/'); console.log(JSON.stringify({ a: a.code })); })()`, { a: 'ECONNREFUSED' }, 'a module that can not be loaded');
});
test('relay-gets-what-the-browser-has', { v, time, fresh }, async t => {
  await begin(t); const look = ask + js`(async () => { console.log((await ask('service.test', '/own')).s); })()`;
  await t.json(look, { native: [true, true, true, true], certificates: null, asked: [1, true, 'object'], no: ['not for you', 'ERR_NO'] }, 'what the module is given');
  await t.files({ 'own.pem': 'words of a certificate' }); await t.json(look, { certificates: 'words of a certificate' }, 'with NODE_EXTRA_CA_CERTS', { env: { NODE_EXTRA_CA_CERTS: t.path('own.pem') } });
});
