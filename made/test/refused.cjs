// Tries what calls.md and network.md say about hosts that refuse web pages, `refused` and `onNoAnswer`, in a real tab: node test/refused.cjs [part of a name].
// The hosts are one server here that answers over https in the ways a host can, so that the browser's own rules decide. A stand-in for the
// relay passes the bytes on to a second server, without encryption, as in test/relay.cjs. It needs `openssl` for a certificate.
for (const k in process.env) if (/^(https?|all)_proxy$/i.test(k)) delete process.env[k];     // the made-up hosts are on this computer
const assert = require('assert'), http = require('http'), https = require('https'), net = require('net'), fs = require('fs'), os = require('os'), path = require('path'), { createHash } = require('crypto'), { execFileSync } = require('child_process'), { open } = require('../tools/tab.cjs');
const checks = [], check = (name, fn) => checks.push([name, fn]), only = process.argv[2] && new RegExp(process.argv[2]), H = '/home/demo/';
const top = fs.mkdtempSync(path.join(os.tmpdir(), 'niat-refused-')), direct = [], relayed = []; let t, at, site;

// ---- The hosts, as the browser meets them. The first part of the name says how a host behaves
const outside = (q, s) => {
  const kind = q.headers.host.split(/[.:-]/)[0], cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*, authorization', 'Access-Control-Allow-Methods': kind === 'noput' ? 'GET' : 'GET, POST, PUT, DELETE' };
  q.resume(); q.on('end', () => {
    direct.push(`${q.method} ${q.headers.host}${q.url}`);
    if (kind === 'open') { s.writeHead(q.method === 'OPTIONS' ? 204 : 200, cors); return s.end('direct'); }
    // asks: lets the browser's question through and then refuses the answer. noput: allows web pages, but not PUT
    if ((kind === 'asks' || kind === 'noput') && q.method === 'OPTIONS') { s.writeHead(204, cors); return s.end(); }
    if (kind === 'noput') { s.writeHead(200, cors); return s.end('direct'); }
    s.writeHead(200); s.end('unreadable');
  });
};
const behind = http.createServer((q, s) => { let body = ''; q.on('data', (b) => { body += b; }).on('end', () => { relayed.push(`${q.method} ${q.headers.host}${q.url}`); s.setHeader('Set-Cookie', 'a=1'); s.end(`relay ${q.method} ${body.length} ${q.headers['x-own'] ?? ''}`); }); });
const relay = http.createServer((q, s) => { s.setHeader('Access-Control-Allow-Origin', '*'); s.setHeader('Content-Type', 'text/javascript'); s.end(`export async function connect(host){if(host.startsWith('broken'))throw new Error('the relay said no');const w=new WebSocket('ws://localhost:${at}/');w.binaryType='arraybuffer';await new Promise((ok,no)=>{w.onopen=ok;w.onerror=no});
  return{readable:new ReadableStream({start(c){w.onmessage=e=>e.data.byteLength?c.enqueue(new Uint8Array(e.data)):c.close();w.onclose=()=>{try{c.close()}catch{}}},cancel(){w.close()}}),writable:new WritableStream({write(b){w.send(b)},close(){w.send(new Uint8Array(0))}})}}`); })
.on('upgrade', (q, a) => {
  a.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${createHash('sha1').update(q.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')}\r\n\r\n`);
  const b = net.connect(site, '127.0.0.1'), frame = (p) => a.write(Buffer.concat([p.length < 126 ? Buffer.from([130, p.length]) : Buffer.from([130, 126, p.length >> 8, p.length & 255]), p]));
  b.on('data', (d) => { for (let i = 0; i < d.length; i += 60000) frame(d.subarray(i, i + 60000)); }).on('end', () => { if (!a.destroyed) frame(Buffer.alloc(0)); }).on('error', () => a.destroy()); a.on('error', () => {}).on('close', () => b.destroy()); let rest = Buffer.alloc(0);
  a.on('data', (d) => { rest = Buffer.concat([rest, d]); for (;;) { if (rest.length < 6) return; let n = rest[1] & 127, i = 2; if (n === 126) { if (rest.length < 8) return; n = rest.readUInt16BE(2); i = 4; } else if (n === 127) { if (rest.length < 14) return; n = Number(rest.readBigUInt64BE(2)); i = 10; } if (rest.length < i + 4 + n) return; const k = rest.subarray(i, i + 4), p = Buffer.from(rest.subarray(i + 4, i + 4 + n)); for (let j = 0; j < n; j++) p[j] ^= k[j & 3]; const op = rest[0] & 15; rest = rest.subarray(i + 4 + n); if (op === 8) return void a.end(); if (op !== 2 && op !== 0) continue; if (n) b.write(p); else b.end(); } });
});

// A new start. `answers` is what `refused` gives, by the first part of the host's name: true, false, another thing, a rejection, or nothing for `refused` not given
const using = async (answers, hosts) => t.page.evaluate(async ([a, hosts, module]) => {
  await runtime.stop(); globalThis.asked = []; globalThis.told = []; globalThis.ran = [];
  const refused = a && (async ({ host, program }) => { asked.push([host, ran.indexOf(program)]); await new Promise((r) => setTimeout(r, a.wait ?? 100)); const x = a[host.split(/[.-]/)[0]] ?? a.all; if (x === 'throws') throw new Error('the page threw'); return x; });
  globalThis.runtime = await start({ name: 'demo', relay: hosts === null ? undefined : { module, hosts, refused } }); runtime.onNoAnswer((x) => told.push([x.host, x.why, ran.indexOf(x.program), x.program === null]));
}, [answers, hosts, `http://localhost:${at}/m.js`]);
const node = async (src, limit = 30000) => { await t.write({ [H + 'x.js']: src }); direct.length = 0; relayed.length = 0; return t.page.evaluate(async (limit) => { const p = await runtime.run({ command: 'node', args: ['x.js'] }); ran.push(p); let out = ''; p.onOutput((s) => { out += s; }); const r = await Promise.race([p.ended, new Promise((ok) => setTimeout(ok, limit, { code: 'time' }))]); await p.force(); return { out, code: r.code }; }, limit); };
const seen = () => t.page.evaluate(() => ({ asked, told }));
const GET = "const https=require('https'),http=require('http');const get=(u,o={},body)=>new Promise(ok=>{const q=(u.startsWith('https')?https:http).request(u,o,r=>{let s='';r.on('data',d=>s+=d).on('end',()=>ok(s+(r.headers['set-cookie']?' cookie':'')))});q.on('error',e=>ok(e.code));q.end(body)});const show=x=>console.log(x);const json={method:'POST',headers:{'Content-Type':'application/json','X-Own':'1'}};";
const lines = (r) => r.out.trim().split('\n'), sent = (list, m) => list.filter((x) => x.startsWith(m + ' ')).length;

check('without `refused`: the error, and `onNoAnswer` says why, once a second for each host and program', async () => {
  await using(null, []); const r = await node(`${GET}(async()=>{for(const h of ['none','none','none'])show(await get('https://'+h+'.test/'));show(await get('https://gone.invalid/'));show(await get('https://open.test/'));await new Promise(r=>setTimeout(r,1100));show(await get('https://none.test/'))})()`);
  assert.deepEqual(lines(r), ['ECONNREFUSED', 'ECONNREFUSED', 'ECONNREFUSED', 'ENOTFOUND', 'direct', 'ECONNREFUSED'], r.out);
  assert.deepEqual((await seen()).told, [['none.test', 'refuses', 0, false], ['gone.invalid', 'gone', 0, false], ['none.test', 'refuses', 0, false]]);
  await node(`${GET}get('https://none.test/')`); assert.deepEqual((await seen()).told.at(-1), ['none.test', 'refuses', 1, false]);
});
check('true: one question for many requests, the rest of the program goes on, the program notices nothing, and nobody is told', async () => {
  await using({ all: true, wait: 800 }, []); const r = await node(`${GET}let n=0;const i=setInterval(()=>n++,50);(async()=>{show((await Promise.all([1,2,3].map(x=>get('https://none.test/'+x)))).join());show(n>5);show(await (await fetch('https://none.test/f')).text());show(await get('https://none.test/later'));clearInterval(i)})()`);
  assert.deepEqual(lines(r), ['relay GET 0  cookie,relay GET 0  cookie,relay GET 0  cookie', 'true', 'relay GET 0 ', 'relay GET 0  cookie'], r.out); const s = await seen(); assert.deepEqual(s.asked, [['none.test', 0]]); assert.deepEqual(s.told, []);
  const again = await node(`${GET}get('https://none.test/').then(show)`); assert.equal(lines(again)[0], 'relay GET 0  cookie'); assert.equal(direct.length, 0); assert.equal((await seen()).asked.length, 1);
});
check('any other answer, or a rejection: the error, and the next request asks again', async () => {
  for (const x of [false, 'yes', 1, 'throws']) { await using({ all: x }, []); const r = await node(`${GET}(async()=>{show(await get('https://none.test/'));show(await get('https://none.test/'));show(await get('https://none.test/',json,'{}'))})()`); assert.deepEqual(lines(r), ['ECONNREFUSED', 'ECONNREFUSED', 'ECONNREFUSED'], `${x}: ${r.out}`); const s = await seen(); assert.equal(s.asked.length, 3, `${x}`); assert.equal(s.told.length, 1); assert.equal(relayed.length, 0); }
});
check('a POST that the browser asks about first goes through the relay once, and reaches the host no other way', async () => {
  await using({ all: true }, []); const r = await node(`${GET}get('https://none.test/p',json,'{"a":1}').then(show)`); assert.deepEqual(lines(r), ['relay POST 7 1 cookie'], r.out); assert.deepEqual(relayed, ['POST none.test/p']); assert.equal(sent(direct, 'POST'), 0, direct.join()); assert.deepEqual((await seen()).told, []);
});
check('a host that lets the question through and refuses the answer gets a POST once', async () => {
  await using({ all: true }, []); let r = await node(`${GET}get('https://asks.test/p',json,'{}').then(show)`); assert.deepEqual(lines(r), ['relay POST 2 1 cookie'], r.out); assert.equal(sent(direct, 'POST') + sent(relayed, 'POST'), 1, [...direct, ...relayed].join());
  await using({ all: false }, []); r = await node(`${GET}get('https://asks.test/p',json,'{}').then(show)`); assert.deepEqual(lines(r), ['ECONNREFUSED']); assert.equal(sent(direct, 'POST'), 1); assert.equal(sent(relayed, 'POST'), 0);
});
check('a POST or PUT that may have arrived gets the error this once, and the next one goes through the relay', async () => {
  await using({ all: true }, []); let r = await node(`${GET}(async()=>{show(await get('https://none.test/a',{method:'POST'},'x'));show(await get('https://none.test/b',{method:'POST'},'x'))})()`); assert.deepEqual(lines(r), ['ECONNREFUSED', 'relay POST 1  cookie'], r.out); assert.equal(sent(direct, 'POST'), 1, direct.join()); assert.deepEqual(relayed, ['POST none.test/b']); assert.deepEqual((await seen()).told, [['none.test', 'refuses', 0, false]]);
  await using({ all: true }, []); r = await node(`${GET}(async()=>{show(await get('https://noput.test/a',{method:'PUT'},'x'));show(await get('https://noput.test/b',{method:'PUT'},'x'))})()`); assert.deepEqual(lines(r), ['ECONNREFUSED', 'relay PUT 1  cookie'], r.out); assert.equal(sent(direct, 'PUT'), 0);
});
check('a connection that is kept alive changes over, with Expect: 100-continue and a large body', async () => {
  await using({ all: true }, []); const r = await node(`${GET}const agent=new https.Agent({keepAlive:true,maxSockets:1});(async()=>{show(await get('https://noput.test/1',{agent}));show(await get('https://noput.test/2',{agent,method:'PUT'},'x'));show(await get('https://noput.test/3',{agent}));let c=0;show(await new Promise(ok=>{const q=https.request('https://noput.test/4',{agent,method:'PUT',headers:{Expect:'100-continue'}},r=>{let s='';r.on('data',d=>s+=d).on('end',()=>ok(s+' '+c))});q.on('continue',()=>{c++;q.end('y'.repeat(3e6))})}));agent.destroy()})()`);
  assert.deepEqual(lines(r), ['direct', 'ECONNREFUSED', 'relay GET 0  cookie', 'relay PUT 3000000  1'], r.out);
});
check('`program` is what `run` returned, from a program deep inside it, and from a thread', async () => {
  await using({ all: false }, []); await node('1'); await node(`require('child_process').execSync('node -e "require(\\'https\\').get(\\'https://none.test/\\').on(\\'error\\',()=>{})"')`); assert.deepEqual((await seen()).asked, [['none.test', 1]]);
  await node(`new (require('worker_threads').Worker)("require('https').get('https://none.test/').on('error',()=>{})",{eval:true})`); assert.deepEqual((await seen()).asked.at(-1), ['none.test', 2]);
});
check('other ports, http, a host that is gone and a host that allows web pages are not asked about', async () => {
  await using({ all: true }, []); const r = await node(`${GET}(async()=>{for(const u of ['https://none.test:8443/','http://none.test/','https://gone.invalid/','https://open.test/'])show(await get(u));show(await get('https://open.test/',json,'{}'));show(await get('https://gone.invalid/',json,'{}'))})()`); assert.deepEqual(lines(r).slice(2), ['ENOTFOUND', 'direct', 'direct', 'ENOTFOUND'], r.out); assert.deepEqual((await seen()).asked, []);
});
check('github.com: the relay comes before the way through its API, and that way stays where the answer is no', async () => {
  const src = `${GET}(async()=>{show(await get('https://github.com/a/b.git/info/refs?service=git-upload-pack'));show(await get('https://github.com/a/b.git/git-upload-pack',{method:'POST',headers:{'Content-Type':'application/x-git-upload-pack-request'}},'0000'))})()`;
  await using({ all: true }, []); let r = await node(src); assert.deepEqual(lines(r), ['relay GET 0  cookie', 'relay POST 4  cookie'], r.out); assert.equal(sent(direct, 'POST'), 0);
  await using({ all: false }, []); r = await node(src); assert.equal(sent(relayed, 'GET') + sent(relayed, 'POST'), 0); assert.ok(direct.some((x) => x.includes('api.github.com')), `${direct.join()} ${r.out}`); assert.deepEqual((await seen()).told.map((x) => x.slice(0, 2)), [['github.com', 'refuses']]);
});
check('a relay that fails after a true: the program gets its error', async () => {
  await using({ all: true }, []); const r = await node(`${GET}get('https://broken-none.test/').then(show)`); assert.deepEqual(lines(r), ['ECONNREFUSED'], r.out); assert.deepEqual((await seen()).told, []);
});

(async () => {
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', top + '/k', '-out', top + '/c', '-days', '2', '-subj', '/CN=test'], { stdio: 'ignore' });
  const listen = (s) => new Promise((ok) => s.listen(0, '127.0.0.1', () => ok(s.address().port))), server = https.createServer({ key: fs.readFileSync(top + '/k'), cert: fs.readFileSync(top + '/c') }, outside), away = await listen(server);
  site = await listen(behind); at = await new Promise((ok) => relay.listen(0, () => ok(relay.address().port)));
  t = await open({ log: !!process.env.LOG, args: [`--host-resolver-rules=MAP *.test 127.0.0.1:${away}, MAP *.invalid ~NOTFOUND, MAP github.com 127.0.0.1:${away}, MAP api.github.com 127.0.0.1:${away}`, '--ignore-certificate-errors'] }); let bad = 0;
  try { for (const [name, fn] of checks) { if (only && !only.test(name)) continue; const t0 = Date.now(); let e; try { await fn(); } catch (x) { e = x; } if (e) bad++; console.log(`${e ? 'NO ' : 'yes'} ${name} ${Date.now() - t0} ms${e ? `\n    ${e.message.slice(0, 1500)}` : ''}`); } }
  finally { await t.close(); for (const s of [server, behind, relay]) { s.closeAllConnections(); s.close(); } fs.rmSync(top, { recursive: true, force: true }); }
  console.log(bad ? `${bad} went wrong` : 'all right'); process.exit(bad ? 1 : 0);
})();
