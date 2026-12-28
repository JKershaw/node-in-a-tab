// Tries what the pages say about versions 2 and 3, in a real tab. node test/pages.cjs [part of a name]
// Each check has a name, and the number of the lines in /work/lines.json that it belongs to.
const assert = require('assert'), { open } = require('../tools/tab.cjs');
const checks = [], check = (lines, name, fn) => checks.push({ lines, name, fn }), only = process.argv[2] && new RegExp(process.argv[2]);
const H = '/home/demo/', wait = (ms) => new Promise((r) => setTimeout(r, ms));
let t; const ev = (fn, arg) => t.page.evaluate(fn, arg);
const node = (src, more = {}) => t.write({ [H + 'x.js']: src }).then(() => t.run({ command: 'node', args: ['x.js', ...(more.args ?? [])], ...more }));
// Starts a server, waits until onPort tells of it, and gives { port, address }. `serve.end()` stops it
let number = 0;
async function serve(src, { type = 'js', args = [] } = {}) {
  const n = ++number, file = `${H}server${n}.${type}`; await t.write({ [file]: src });
  const r = await ev(async ([file, n, args]) => {
    globalThis.told ??= (() => { const l = []; runtime.onPort((x) => l.push(x)); return l; })(); const at = told.length;
    const p = await runtime.run({ command: 'node', args: [file, ...args] }); let out = ''; p.onOutput((s) => { out += s; }); (globalThis.servers ??= {})[n] = { p, out: () => out };
    for (let i = 0; i < 400; i++) { const x = told.slice(at).find((x) => x.program === p && x.open); if (x) return { port: x.port, address: x.address }; await new Promise((ok) => setTimeout(ok, 10)); } return { out };
  }, [file, n, args]); if (!r.address) throw new Error(`no port was told of: ${r.out}`);
  return { ...r, out: () => ev((n) => servers[n].out(), n), end: () => ev(async (n) => { await servers[n].p.force(); }, n) };
}
// Shows an address in a frame, and gives the frame once what is asked for is true in it
async function show(address, ready = () => document.readyState === 'complete' && document.title !== 'Node in a tab', limit = 8000) {
  const id = 'f' + ++number, e = await t.page.evaluateHandle(([a, id]) => { const f = document.createElement('iframe'); f.id = id; f.src = a; f.width = 600; document.body.append(f); return f; }, [address, id]), until = Date.now() + limit;
  for (;;) { const f = await e.asElement().contentFrame(); const ok = f && await f.evaluate(ready).catch(() => false); if (ok) return Object.assign(f, { drop: () => ev((id) => document.getElementById(id)?.remove(), id) }); if (Date.now() > until) throw new Error(`the frame doesn't get there: ${f?.url()} ${await f?.evaluate(() => document.documentElement.outerHTML.slice(0, 300)).catch((e) => e.message)}`); await wait(10); }
}
const until = async (f, ms = 5000) => { const end = Date.now() + ms; for (;;) { const r = await f().catch(() => undefined); if (r) return r; if (Date.now() > end) throw new Error('it doesn\'t come true: ' + f); await wait(20); } };
const stopWorkers = async () => { const c = await t.browser.newBrowserCDPSession(); const { targetInfos } = await c.send('Target.getTargets'); for (const x of targetInfos.filter((x) => x.type === 'service_worker')) await c.send('Target.closeTarget', { targetId: x.targetId }).catch(() => {}); await c.detach(); await wait(200); return targetInfos.filter((x) => x.type === 'service_worker').length; };

check([75, 69, 72, 112, 113, 114, 115, 118], 'a server made with http shows its page in a frame, at an origin of its own', async () => {
  const s = await serve("require('http').createServer((q,s)=>{if(q.url==='/a.js'){s.setHeader('Content-Type','text/javascript');return s.end('document.title=\"js ran\"')}s.setHeader('Content-Type','text/html');s.end('<!doctype html><title>x</title><h1>'+q.headers.host+'</h1><script src=/a.js></script>')}).listen(3000)");
  assert.equal(s.port, 3000); assert.equal(s.address, `http://3000--demo.localhost:${new URL(t.base).port}`); const f = await show(s.address, () => document.title === 'js ran');
  assert.deepEqual(await f.evaluate(() => { let up; try { up = parent.document.title; } catch (e) { up = e.name; } return [document.querySelector('h1').textContent, up, document.compatMode, document.doctype?.name, document.scripts.length]; }), ['localhost:3000', 'SecurityError', 'CSS1Compat', 'html', 1]);
  const r = await node("require('http').get('http://localhost:3000/a.js',r=>{let s='';r.on('data',d=>s+=d);r.on('end',()=>console.log(r.statusCode,s))});fetch('http://127.0.0.1:3000/').then(async r=>console.log(r.status,(await r.text()).length))"); assert.match(r.out, /200 document/); assert.match(r.out, /200 81/); await f.drop(); await s.end();
});
check([75], 'log in on a page and stay logged in', async () => {
  const s = await serve(`const http=require('http'),who={};http.createServer((q,s)=>{const c=Object.fromEntries((q.headers.cookie??'').split('; ').map(x=>x.split('=')));
    if(q.method==='POST'){let b='';q.setEncoding('utf8').on('data',d=>b+=d).on('end',()=>{who.k1=new URLSearchParams(b).get('name');s.writeHead(302,{'Set-Cookie':['sid=k1; HttpOnly; Path=/; Secure','seen=1'],Location:'/'});s.end()});return}
    s.setHeader('Content-Type','text/html; charset=utf-8');s.end(who[c.sid]?'<p id=in>Hello '+who[c.sid]+'</p>':'<form method=post action=/login><input name=name><button>Go</button></form>')}).listen(3001)`);
  const f = await show(s.address); await f.fill('input', 'Zoë & co'); await f.click('button'); await f.waitForSelector('#in'); assert.equal(await f.textContent('#in'), 'Hello Zoë & co'); assert.equal(await f.evaluate(() => document.cookie), '');
  await f.evaluate(() => { location.reload(); }); await wait(200); await f.waitForSelector('#in'); await f.drop(); const g = await show(s.address); assert.equal(await g.textContent('#in'), 'Hello Zoë & co'); assert.ok(await stopWorkers() > 0); await g.drop(); const h = await show(s.address); assert.equal(await h.textContent('#in'), 'Hello Zoë & co'); await h.drop(); await s.end();
});
check([119], 'cookies: time, path, HttpOnly, and document.cookie', async () => {
  const s = await serve(`require('http').createServer((q,s)=>{if(q.url==='/set')s.setHeader('Set-Cookie',['a=1','h=2; HttpOnly','p=3; Path=/deep','t=4; Max-Age=1','old=5; Expires=Thu, 01 Jan 1970 00:00:00 GMT','sec=6; Secure','d=7; Domain=example.com','q="x y"; Path=/']);if(q.url==='/drop')s.setHeader('Set-Cookie','a=; Max-Age=0');s.setHeader('Content-Type',q.url.endsWith('see')?'text/plain':'text/html');s.end(q.url.endsWith('see')?q.headers.cookie??'none':'<title>c</title>')}).listen(3002)`);
  const f = await show(s.address), see = (p = '/see') => f.evaluate(async (p) => (await fetch(p)).text(), p); assert.equal(await see(), 'none');
  assert.equal(await f.evaluate(async () => { await fetch('/set'); return document.cookie; }), 'a=1; t=4; sec=6; q="x y"'); assert.equal(await see(), 'a=1; h=2; t=4; sec=6; q="x y"'); assert.equal(await see('/deep/see'), 'p=3; a=1; h=2; t=4; sec=6; q="x y"');
  assert.equal(await f.evaluate(async () => { document.cookie = 'mine=8; path=/'; document.cookie = 'h=9'; document.cookie = 'x=1; HttpOnly'; const c = document.cookie; return c + ' | ' + await (await fetch('/see')).text(); }), 'a=1; t=4; sec=6; q="x y"; mine=8 | a=1; h=2; t=4; sec=6; q="x y"; mine=8');
  await wait(1100); assert.equal(await f.evaluate(async () => { await fetch('/drop'); return document.cookie; }), 'sec=6; q="x y"; mine=8');
  const o = await serve("require('http').createServer((q,s)=>s.end(q.headers.cookie??'none')).listen(3012)"); const g = await show(o.address, () => document.body?.textContent === 'none'); await g.drop(); await o.end(); await f.drop(); await s.end();
});
check([115], 'method, address, headers and body arrive as they are, in pieces, in both directions', async () => {
  const s = await serve(`const http=require('http');http.createServer((q,s)=>{if(q.url==='/'){s.setHeader('Content-Type','text/html');return s.end('<title>b</title>')}if(q.url==='/slow'){s.write('one');setTimeout(()=>s.write('two'),300);setTimeout(()=>s.end('three'),600);return}if(q.url==='/up'){let n=0;q.on('data',d=>{n+=d.length});q.on('end',()=>s.end(String(n)));return}if(q.url==='/big'){const b=Buffer.alloc(1<<20,'x');let i=0;const w=()=>{while(i++<40)if(!s.write(b))return s.once('drain',w);s.end()};return w()}
    const p=[];q.on('data',d=>p.push(d));q.on('end',()=>{s.setHeader('X-Answer',['a','b']);s.statusCode=418;s.statusMessage='Tea';s.end(JSON.stringify({m:q.method,u:q.url,h:q.headers,b:Buffer.concat(p).toString('hex')}))})}).listen(3003)`);
  const f = await show(s.address); const r = await f.evaluate(async () => { const r = await fetch('/a%20b/ü?x=1&y=%2F#z', { method: 'PATCH', headers: { 'X-Mine': 'yes' }, body: new Uint8Array([0, 255, 10, 13]) }); return { status: r.status, text: r.statusText, x: r.headers.get('x-answer'), ...await r.json() }; });
  assert.deepEqual([r.status, r.text, r.x, r.m, r.u, r.b, r.h.host, r.h['x-mine'], r.h['content-length'], r.h.origin, r.h.referer], [418, 'Tea', 'a, b', 'PATCH', '/a%20b/%C3%BC?x=1&y=%2F', '00ff0a0d', 'localhost:3003', 'yes', '4', 'http://localhost:3003', 'http://localhost:3003/']);
  assert.deepEqual(await f.evaluate(async () => { const r = (await fetch('/slow')).body.getReader(), l = [], t = performance.now(); for (;;) { const { value, done } = await r.read(); if (done) break; l.push([new TextDecoder().decode(value), Math.round((performance.now() - t) / 300)]); } return l; }), [['one', 0], ['two', 1], ['three', 2]]);
  assert.equal(await f.evaluate(async () => (await (await fetch('/big')).arrayBuffer()).byteLength), 40 << 20); assert.equal(await f.evaluate(async () => (await fetch('/up', { method: 'POST', body: new Uint8Array(20 << 20) })).text()), String(20 << 20));
  const x = await f.evaluate(async () => { const c = new AbortController(), p = fetch('/slow', { signal: c.signal }); (await p).body.getReader().read(); setTimeout(() => c.abort(), 50); await new Promise((r) => setTimeout(r, 100)); return (await fetch('/up', { method: 'POST', body: 'ok' })).text(); }); assert.equal(x, '2'); await f.drop(); await s.end();
});
check([116], 'the browser ends the service worker, and no request is lost', async () => {
  const s = await serve("let n=0;require('http').createServer((q,s)=>{if(q.url==='/n')return s.end(String(++n));s.setHeader('Content-Type','text/html');s.end('<title>w</title>')}).listen(3004)"); const f = await show(s.address);
  for (let i = 1; i <= 4; i++) { assert.ok(await stopWorkers() > 0); assert.deepEqual(await f.evaluate(async () => Promise.all([1, 2, 3].map(async () => +await (await fetch('/n', { method: 'POST', body: 'x' })).text()))).then((l) => l.sort((a, b) => a - b)), [i * 3 - 2, i * 3 - 1, i * 3]); }
  assert.ok(await stopWorkers() > 0); await f.drop(); const g = await show(s.address, () => document.title === 'w'); await g.drop(); await s.end();
});
check([120, 85], 'headers that are added, the script at the start, and Content-Security-Policy', async () => {
  const s = await serve(`require('http').createServer((q,s)=>{const p={'/':"default-src 'none'; frame-ancestors 'none'",'/inline':"script-src 'unsafe-inline'; connect-src 'self'",'/plain':''}[q.url];s.writeHead(200,{'Content-Type':'text/html; charset=utf-8','X-Frame-Options':'DENY',...(p?{'Content-Security-Policy':p}:{}),'X-Own':'1'});const h='<!-- c --><!DOCTYPE html>\\n<html lang="en"><head>\\n<title>ü</title></head><body>hi</body></html>';s.write(h.slice(0,14));setTimeout(()=>s.end(h.slice(14)),30)}).listen(3005)`);
  await ev(() => runtime.addToPages('window.added=(window.added??0)+1;\n// </script> a comment\nwindow.at=document.readyState+(document.title||"none")'));
  for (const p of ['/', '/inline', '/plain']) { const f = await show(s.address + p, () => document.title === 'ü' && document.readyState === 'complete'); assert.deepEqual(await f.evaluate(() => [window.added, window.at, document.scripts.length, document.compatMode, document.documentElement.lang, document.cookie, document.body.textContent]), [1, 'loadingnone', 0, 'CSS1Compat', 'en', '', 'hi'], p); if (p === '/plain') { const h = await f.evaluate(async () => [...(await fetch('/')).headers]); const o = Object.fromEntries(h); assert.equal(o['cross-origin-embedder-policy'], 'credentialless'); assert.equal(o['cross-origin-opener-policy'], 'same-origin'); assert.equal(o['cross-origin-resource-policy'], 'cross-origin'); assert.equal(o['x-own'], '1'); assert.equal(o['x-frame-options'], undefined); assert.equal(o['content-security-policy'], "default-src 'none'"); } await f.drop(); }
  await s.end();
});
check([120], 'the length of a page is right after our script was put in, and one that isn\'t HTML stays as it is', async () => {
  const s = await serve("require('http').createServer((q,s)=>{const b=q.url==='/t'?'<!doctype html><p>text':'<!doctype html><title>l</title><p>'+'ü'.repeat(500)+'</p><i id=end></i>';s.writeHead(200,{'Content-Type':q.url==='/t'?'text/plain':'text/html; charset=utf-8','Content-Length':Buffer.byteLength(b)});s.end(b)}).listen(3010)"); const f = await show(s.address, () => document.title === 'l');
  assert.deepEqual(await f.evaluate(async () => { const r = await fetch('/t'), t = await r.text(); return [!!document.getElementById('end'), document.querySelector('p').textContent.length, t, r.headers.get('content-length')]; }), [true, 500, '<!doctype html><p>text', '22']); await f.drop(); await s.end();
});
check([84], 'onPageError tells what goes wrong in a page', async () => {
  const s = await serve("require('http').createServer((q,s)=>{if(q.url==='/js/app.js')return s.end('\\n\\nsetTimeout(()=>{throw new TypeError(\"bad\")});\\nPromise.reject(new Error(\"soon\"));\\nconsole.error(\"said %s\",\"so\",{a:1});');if(q.url==='/no.js'){s.statusCode=404;return s.end()}s.setHeader('Content-Type','text/html');s.end('<title>e</title><script src=/js/app.js></script><script src=/no.js></script>\\n<script>\\nnope()</script>')}).listen(3006)");
  await ev(() => { globalThis.wrong = []; globalThis.off = runtime.onPageError((e) => wrong.push(e)); }); const f = await show(s.address); await until(async () => await ev(() => wrong.length) >= 5); const w = (await ev(() => { off(); return wrong; })).map((e) => `${e.port} ${e.kind} ${e.message} @${e.where}`).sort();
  assert.deepEqual(w, ['3006 error /no.js could not be loaded @index.html', '3006 error ReferenceError: nope is not defined @index.html:3', '3006 error TypeError: bad @js/app.js:3', '3006 logged said so {"a":1} @js/app.js:5', '3006 promise Error: soon @js/app.js:4']); await f.drop(); await s.end();
});
check([83, 93, 94], 'onPort: opens and closes, 426 isn\'t told of, silence is after two seconds, and which program', async () => {
  const r = await ev(async () => {
    const l = [], off = runtime.onPort((x) => l.push([x.port, x.open, x.program === p, Math.round((performance.now() - t0) / 1000)])), t0 = performance.now(); let p;
    await runtime.files.write('/home/demo/o.js', "const http=require('http'),net=require('net');http.createServer((q,s)=>{s.statusCode=426;s.end()}).listen(4001);net.createServer(()=>{}).listen(4002);const a=http.createServer((q,s)=>s.end(q.method+q.url)).listen(4003,()=>setTimeout(()=>a.close(),2600));setTimeout(()=>process.exit(),2900)");
    p = await runtime.run({ command: 'sh', args: ['-c', 'sh -c "node o.js"; true'] }); await p.ended; await new Promise((r) => setTimeout(r, 100)); off(); return l;
  }); assert.deepEqual(r.map((x) => x.slice(0, 3).join()), ['4003,true,true', '4002,true,true', '4003,false,true', '4002,false,true']); assert.equal(r[0][3], 0); assert.ok(r[1][3] >= 2);
});
check([93], 'EADDRINUSE, port 0, and nobody there', async () => {
  const r = await node("const net=require('net');const a=net.createServer(s=>s.end('hi')).listen(0,()=>{const {port,family}=a.address();const b=net.createServer().on('error',e=>{console.log(e.code,e.message.replace(port,'P'));const c=net.createServer().listen(0,'127.0.0.1',()=>{console.log(c.address().port!==port,port>1023,family);c.close(()=>net.connect(c.address()?.port??1,'127.0.0.1').on('error',e=>{console.log(e.code);net.connect(port,'localhost').on('data',d=>console.log(''+d)).on('close',()=>a.close())}))})}).listen(port)});", {}); assert.equal(r.out, 'EADDRINUSE listen EADDRINUSE: address already in use :::P\ntrue true IPv6\nECONNREFUSED\nhi\n');
  const s = await node("const cp=require('child_process');const c=cp.spawn('node',['-e',\"require('net').createServer().listen(4100,()=>console.log(1));process.on('SIGTERM',()=>{})\"]);c.stdout.once('data',()=>{c.kill('SIGKILL');c.on('exit',()=>{require('net').createServer().listen(4100,()=>{console.log('free');process.exit()})})})"); assert.equal(s.out, 'free\n');
});
check([75], 'an answer that goes on is passed on as it comes, and its end is noticed', async () => {
  const s = await serve("require('http').createServer((q,s)=>{if(q.url!=='/ev'){s.setHeader('Content-Type','text/html');return s.end('<title>s</title>')}s.writeHead(200,{'Content-Type':'text/event-stream'});let n=0;const i=setInterval(()=>s.write('data: '+n+++'\\n\\n'),50);q.on('close',()=>{clearInterval(i);console.log('left')})}).listen(3007)"); const f = await show(s.address);
  assert.deepEqual(await f.evaluate(() => new Promise((ok) => { const l = [], e = new EventSource('/ev'); e.onmessage = (m) => { l.push(m.data); if (l.length === 5) { e.close(); ok(l); } }; })), ['0', '1', '2', '3', '4']); await until(async () => /left/.test(await s.out())); await f.drop(); await s.end();
});
check([81, 2], 'without a domain for pages everything else works, and it says so', async () => {
  const p = await t.browser.newPage(); await p.goto(t.base.replace('localhost', '127.0.0.1') + 'LICENSES.txt'); const r = await p.evaluate(async () => { const { start } = await import('/dist/node-in-a-tab.js'); const said = []; const rt = await start({ name: 'Ann.B', pages: 'https://*.example.net', onStage: (s) => said.push(s) }); const port = new Promise((ok) => rt.onPort(ok)); const q = await rt.run({ command: 'node', args: ['-e', "require('http').createServer((q,s)=>s.end('x')).listen(80)"] }); const x = await port; await rt.stop(); return [x.address, x.port, x.program === q, said.length > 2]; }); assert.match(r[0], /^https:\/\/80--ann-b-\w+\.example\.net$/); assert.deepEqual(r.slice(1), [80, true, true]); await p.close();
});
check([86], 'stop() closes everything, and start() works again', async () => {
  const s = await serve("require('http').createServer((q,s)=>{s.setHeader('Content-Type','text/html');s.end('<title>one</title>')}).listen(3008)"); const f = await show(s.address); await f.drop();
  const r = await ev(async () => { const p = await runtime.run({ command: 'node', args: ['-e', 'setInterval(()=>{},999)'] }); await runtime.stop(); const e = await p.ended, left = document.querySelectorAll('iframe[hidden]').length; delete globalThis.told; globalThis.runtime = await start({ name: 'demo' }); return [e.code, left]; }); assert.deepEqual(r, [137, 0]);
  const u = await serve("require('http').createServer((q,s)=>{s.setHeader('Content-Type','text/html');s.end('<title>two</title>')}).listen(3008)"); const g = await show(u.address, () => document.title === 'two'); await g.drop(); await u.end();
});
check([113], 'two tabs that run something under the same address each see their own', async () => {
  const src = (x) => `require('http').createServer((q,s)=>{if(q.url==='/w')return s.end('${x}');s.setHeader('Content-Type','text/html');s.end('<title>${x}</title>')}).listen(3009)`; const s = await serve(src('first')); const f = await show(s.address, () => document.title === 'first');
  const old = t; t = { ...old, page: await old.page.context().newPage() }; t.write = (files) => t.page.evaluate(async (f) => { for (const k in f) await runtime.files.write(k, f[k]); }, files); await t.page.goto(t.base + 'LICENSES.txt'); await t.page.evaluate(async () => { const { start } = await import('/dist/node-in-a-tab.js'); globalThis.runtime = await start({ name: 'demo' }); });
  try { const s2 = await serve(src('second')); const g = await show(s2.address, () => document.title === 'second'); assert.equal(await g.evaluate(async () => (await fetch('/w')).text()), 'second'); assert.equal(await f.evaluate(async () => (await fetch('/w')).text()), 'first'); const g2 = await show(s2.address, () => document.title === 'second'); await g2.drop(); } finally { await t.page.close(); t = old; } const f2 = await show(s.address, () => document.title === 'first'); await f2.drop(); await f.drop(); await s.end();
});
// Two new tabs with a program each on port 3013. `late`: a busy computer, where small pages hear up to so many ms late that they may load again. `hold`: how long the second tab's hidden frame takes to come
async function twoTabs({ late = 0, hold = 0 }, fn) {
  const tabs = [];
  try {
    for (const who of ['first', 'second']) {
      const p = await t.page.context().newPage(); tabs.push({ p, who });
      if (late) await p.addInitScript((most) => { if (!/^\d+--/.test(location.hostname) || location.pathname === '/node-in-a-tab.html') return; const d = Object.getOwnPropertyDescriptor(MessagePort.prototype, 'onmessage'); Object.defineProperty(MessagePort.prototype, 'onmessage', { ...d, set(f) { d.set.call(this, document.title === 'Node in a tab' ? (e) => setTimeout(f, Math.random() * most, e) : f); } }); }, late);
      if (hold && who === 'second') await p.route(/node-in-a-tab\.html\?(?!kernel)/, async (r) => { await wait(hold); await r.continue(); });
      await p.goto(t.base + 'LICENSES.txt'); tabs.at(-1).address = await p.evaluate(async (who) => {
        const { start } = await import('/dist/node-in-a-tab.js'); document.body.replaceChildren(); globalThis.runtime = await start({ name: 'demo' }); const port = new Promise((ok) => runtime.onPort((x) => x.open && ok(x.address)));
        await runtime.files.write('/home/demo/s.js', `require('http').createServer((q,s)=>{if(q.url==='/w')return s.end('${who}');if(q.url==='/w.js'){s.setHeader('Content-Type','text/javascript');return s.end('onmessage=()=>fetch("/w").then(r=>r.text()).then(postMessage)')}let b='';q.on('data',d=>b+=d).on('end',()=>{s.setHeader('Content-Type','text/html');s.end('<title>${who}</title><p id=got>'+q.method+' '+b+'</p><form method=post action=/sent></form>')})}).listen(3013)`); await runtime.run({ command: 'node', args: ['s.js'] }); return port;
      }, who);
    }
    const frames = async ({ p, address }, n = 1) => { const l = await p.evaluateHandle(([a, n]) => Array.from({ length: n }, () => { const f = document.createElement('iframe'); f.src = a; document.body.append(f); return f; }), [address, n]); return Promise.all(Array.from({ length: n }, async (_, i) => (await l.evaluateHandle((l, i) => l[i], i)).asElement().contentFrame())); };
    const title = (f) => until(() => f.evaluate(() => document.readyState === 'complete' && document.title !== 'Node in a tab' && document.title), 15000);
    await fn(tabs, frames, title);
  } finally { for (const { p } of tabs) await p.close(); }
}
check([113], 'two tabs load the same address in the same moment, on a busy computer', () => twoTabs({ late: 300 }, async (tabs, frames, title) => {
  for (let i = 0; i < 5; i++) { const l = await Promise.all(tabs.map((x) => frames(x, 4))); assert.deepEqual(await Promise.all(l.map((l) => Promise.all(l.map(title)))), tabs.map((x) => Array(4).fill(x.who))); }
}));
check([113], 'two tabs, and the page around the frame sends a form into it', () => twoTabs({}, async (tabs, frames, title) => {
  for (const { p, who, address } of tabs) { const [f] = await frames({ p, address: 'about:blank' }); await p.evaluate((a) => { const i = [...document.querySelectorAll('iframe')].at(-1), f = document.createElement('form'); i.contentWindow.name = 'target'; f.method = 'post'; f.action = a + '/sent'; f.target = 'target'; f.innerHTML = '<input name=a value=hello>'; document.body.append(f); f.submit(); }, address); await f.waitForURL(/\/sent$/); assert.equal(await title(f), who); assert.equal(await f.evaluate(() => document.getElementById('got').textContent), 'POST a=hello'); }
}));
check([113], 'the hidden frame of the second tab comes late', () => twoTabs({ hold: 2500 }, async ([, b], frames, title) => { const [f] = await frames(b); assert.equal(await title(f), 'second'); }));
check([113, 111], 'two tabs, and the browser ends the service worker: each page still gets its own', () => twoTabs({}, async (tabs, frames, title) => {
  const pages = []; for (const x of tabs) { const [f] = await frames(x); await title(f); pages.push(f); }
  const ways = {
    'a busy page': async () => { const p = fetch('/w'), end = performance.now() + 1500; while (performance.now() < end); return (await p).text(); },
    'a worker': () => new Promise((ok) => { globalThis.w ??= new Worker('/w.js'); w.onmessage = (e) => ok(e.data); w.postMessage(1); }),
    'a worker from a blob': () => new Promise((ok) => { new Worker(URL.createObjectURL(new Blob([`fetch('${location.origin}/w').then((r) => r.text()).then(postMessage)`]))).onmessage = (e) => ok(e.data); }),
    'a frame with srcdoc': async () => (await document.getElementById('own').contentWindow.fetch('/w')).text(),
  };
  // These two are there before the worker is ended. A frame with `srcdoc` that is made afterwards gets no answer in Chromium 149, whatever the service worker
  for (const f of pages) { await f.evaluate(ways['a worker']); await f.evaluate(async () => { const i = document.createElement('iframe'); i.id = 'own'; i.srcdoc = 'x'; await new Promise((ok) => { i.onload = ok; document.body.append(i); }); }); }
  for (const [name, way] of Object.entries(ways)) for (const i of [0, 1]) { await stopWorkers(); assert.equal(await pages[i].evaluate(way), tabs[i].who, `${name} in the ${tabs[i].who}`); }
  await stopWorkers(); await pages[1].evaluate(async () => { document.cookie = 'of=second'; await fetch('/w'); }); await wait(300); assert.equal(await pages[0].evaluate(() => document.cookie), '');
  for (const i of [0, 1]) { await stopWorkers(); await pages[i].evaluate(() => { document.title = 'Node in a tab'; document.forms[0].submit(); }).catch(() => {}); await pages[i].waitForURL(/\/sent$/); assert.equal(await title(pages[i]), tabs[i].who); }
}));
check([82], 'run with a folder that isn\'t there', async () => { assert.deepEqual(await ev(async () => { const l = []; for (const folder of ['/no/such', '/etc/passwd']) try { await runtime.run({ command: 'node', args: ['-e', '1'], folder }); l.push('ran'); } catch (e) { l.push(e instanceof Error, e.code); } return l; }), [true, 'ENOENT', true, 'ENOTDIR']); });
check([89], 'serve.js: the page at /, the folder at /dist/, and the headers', async () => { for (const [p, type] of [['', 'text/html'], ['dist/node-in-a-tab.js', 'text/javascript'], ['dist/kernel.js', 'text/javascript'], ['nothing', 'text/plain']]) { const r = await fetch(t.base + p); assert.match(r.headers.get('content-type'), new RegExp(type)); assert.equal(r.status, p === 'nothing' ? 404 : 200); assert.equal(r.headers.get('cross-origin-opener-policy'), 'same-origin'); assert.equal(r.headers.get('cross-origin-embedder-policy'), 'credentialless'); } });
check([90], 'the page for trying shows the port that opened last', async () => {
  const p = await t.browser.newPage(); await p.goto(t.base); await p.waitForFunction(() => /Try/.test(document.getElementById('say').textContent), undefined, { timeout: 15000 }); await p.keyboard.type('node server.js\r'); const f = await until(async () => { const f = p.frames().find((x) => x.url().startsWith('http://3000--you.') && !x.url().includes('node-in-a-tab.html')); return f && await f.evaluate(() => /Hello/.test(document.body.textContent)) && f; }, 10000);
  assert.ok(f); assert.match(await p.textContent('#ports'), /3000/); assert.ok(await p.isVisible('#page')); await p.close();
});

module.exports = { check, node: (...a) => node(...a), serve: (...a) => serve(...a), show: (...a) => show(...a), ev: (...a) => ev(...a), until, H, tab: () => t };
if (require.main === module) (async () => {
  t = await open({ log: !!process.env.LOG }); let bad = 0;
  try { require('./network.cjs'); } catch (e) { if (e.code !== 'MODULE_NOT_FOUND') throw e; }
  for (const c of checks) { if (only && !only.test(c.name)) continue; const t0 = Date.now(); let e; try { await Promise.race([c.fn(), new Promise((_, no) => setTimeout(() => no(new Error('no end after 60 s')), 60000))]); } catch (x) { e = x; bad++; } console.log(`${e ? 'NO ' : 'yes'} ${c.name} [${c.lines}] ${Date.now() - t0} ms${e ? '\n    ' + String(e.message).slice(0, 900).replace(/\n/g, '\n    ') : ''}`); }
  console.log(bad ? `${bad} are not true` : 'all are true'); await t.close(); process.exit(bad ? 1 : 0);
})();
