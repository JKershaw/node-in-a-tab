// Tries what network.md says about a relay, in a real tab: node test/relay.cjs [part of a name]. The check with `git` gets isomorphic-git with the npm of this computer.
// Here is a stand-in for all of it: a server that speaks WebSocket and passes the bytes on, as a relay does, a site behind it that refuses
// web pages, with a real `git` on it, and the modules that whoever uses this would bring. The bytes aren't encrypted, because that is the module's business.
const assert = require('assert'), http = require('http'), net = require('net'), fs = require('fs'), os = require('os'), path = require('path'), { createHash } = require('crypto'), { spawn, spawnSync } = require('child_process'), { open } = require('../tools/tab.cjs');
const checks = [], check = (name, fn) => checks.push([name, fn]), only = process.argv[2] && new RegExp(process.argv[2]), H = '/home/demo/', wait = (ms) => new Promise((r) => setTimeout(r, ms));
const top = fs.mkdtempSync(path.join(os.tmpdir(), 'niat-relay-')), said = [], passed = []; let t, at, site, loads = 0;

// ---- The site behind it
const siteServer = http.createServer((q, s) => {
  if (/\/(info\/refs|git-(upload|receive)-pack)/.test(q.url)) {
    const [p, query = ''] = q.url.split('?'), g = spawn('git', ['http-backend'], { env: { PATH: process.env.PATH, GIT_PROJECT_ROOT: top, GIT_HTTP_EXPORT_ALL: '1', REMOTE_USER: 'ann', PATH_INFO: p, QUERY_STRING: query, REQUEST_METHOD: q.method, CONTENT_TYPE: q.headers['content-type'] ?? '', ...(q.headers['content-length'] && { CONTENT_LENGTH: q.headers['content-length'] }) } }), l = [];
    q.pipe(g.stdin).on('error', () => {}); g.stdout.on('data', (b) => l.push(b)).on('end', () => { const b = Buffer.concat(l), i = b.indexOf('\r\n\r\n'), head = b.subarray(0, i).toString().split('\r\n').map((x) => x.split(': ')); s.writeHead(+(head.find(([k]) => k === 'Status')?.[1].slice(0, 3) ?? 200), head.filter(([k]) => k !== 'Status')); s.end(b.subarray(i + 4)); }); return;
  }
  if (q.url === '/login') { s.writeHead(302, { 'Set-Cookie': ['a=1; HttpOnly', 'b=2'], Location: '/in', ETag: '"x"' }); return s.end(); }
  if (q.url === '/big') return void s.end(Buffer.alloc(20 << 20, 'x'));
  let n = 0; q.on('data', (b) => { n += b.length; }).on('end', () => s.end(JSON.stringify({ method: q.method, url: q.url, host: q.headers.host, own: q.headers['x-own'] ?? null, agent: q.headers['user-agent'] ?? null, n })));
}).on('upgrade', (q, s) => { s.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: own\r\nConnection: Upgrade\r\n\r\n'); s.pipe(s); });

// ---- The relay, and the modules. `said` is what they told, `passed` which hosts were asked for
const MODULES = {
  '/ws.js': () => `const words=(await import('./more.js')).words;export async function connect(host){const w=new WebSocket('ws://localhost:${at}/'+host);w.binaryType='arraybuffer';await new Promise((ok,no)=>{w.onopen=ok;w.onerror=()=>no(new Error(words))});
    return{readable:new ReadableStream({start(c){w.onmessage=e=>e.data.byteLength?c.enqueue(new Uint8Array(e.data)):c.close();w.onclose=()=>{try{c.close()}catch{}}},cancel(){w.close()}}),writable:new WritableStream({async write(b){w.send(b);while(w.bufferedAmount>1e6)await new Promise(r=>setTimeout(r,2))},close(){w.send(new Uint8Array(0))}})}}`,
  '/more.js': () => 'export const words="the relay is not there"',
  // One host for each thing that can happen
  '/odd.js': () => `const tell=(s)=>fetch('http://localhost:${at}/say?'+encodeURIComponent(s),{method:'POST'});const enc=new TextEncoder(),later=(ms)=>new Promise(r=>setTimeout(r,ms));tell('loaded '+(typeof importScripts)+' '+/native/.test(WebSocket)+' '+(typeof process));
    export function connect(host){tell('connect '+host);let c;const what=host.split('.')[0];if(what==='sync')throw new Error('at once');
      const both=(more={})=>({readable:new ReadableStream({start(x){c=x},cancel(){tell('cancel')},...more.r},more.q),writable:new WritableStream({close(){tell('close')},abort(){tell('abort')},...more.w})});
      return({
        plain:async()=>{throw new Error('the relay said no')},coded:async()=>{throw Object.assign(new Error('its certificate is no good'),{code:'CERT_HAS_EXPIRED'})},browser:async()=>{throw new DOMException('the line went dead','NetworkError')},nothing:async()=>undefined,late:async()=>{await later(4500);return both({r:{start(x){c=x;x.enqueue(enc.encode('late but here'));x.close()}}})},
        after:async()=>both({r:{async start(x){x.enqueue(enc.encode('some of it'));await later(200);x.error(Object.assign(new Error('cut off'),{code:'ECONNRESET'}))}}}),
        atonce:async()=>{let i=0;return both({r:{pull(x){if(i<20){x.enqueue(new Uint8Array(20000).fill(65+i++));return}x.error(new Error('the end of it'))}}})},
        taken:async()=>both({w:{write(){throw Object.assign(new Error('can not write'),{code:'EPIPE'})}}}),
        ends:async()=>both({r:{start(x){x.enqueue(enc.encode('bye'));x.close()}}}),
        echo:async()=>both({w:{write(b){c.enqueue(b)},close(){tell('close');c.close()}}}),
        well:async()=>{let n=0;return both({q:{highWaterMark:0},r:{pull(x){n+=65536;x.enqueue(new Uint8Array(65536));if(n%(1<<20)===0)tell('gave '+(n>>20));if(n===8<<20)x.close()}}})},
        sink:async()=>{let n=0;return both({w:{async write(b){n+=b.length;await later(20);tell('took '+n)},close(){tell('all '+n)}}})},
        stuck:async()=>both({w:{write(){return new Promise(()=>{})}}}),
        first:async()=>both({r:{async start(x){c=x;await later(3500);x.enqueue(enc.encode('220 hello'))}}}),
      })[what]()}`,
  '/none.js': () => 'export const x=1', '/bad.js': () => 'export const = 1',
};
const relay = http.createServer((q, s) => {
  s.setHeader('Access-Control-Allow-Origin', '*'); if (q.url.startsWith('/say?')) { said.push(decodeURIComponent(q.url.slice(5))); return s.end(); }
  const m = MODULES[q.url]; if (!m) { s.statusCode = 404; return s.end(); } loads++; s.setHeader('Content-Type', 'text/javascript'); s.end(m());
}).on('upgrade', (q, a) => {
  passed.push(q.url.slice(1)); a.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${createHash('sha1').update(q.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')}\r\n\r\n`);
  const b = net.connect(site, '127.0.0.1'), frame = (p) => { const h = p.length < 126 ? Buffer.from([130, p.length]) : p.length < 65536 ? Buffer.from([130, 126, p.length >> 8, p.length & 255]) : Buffer.concat([Buffer.from([130, 127, 0, 0, 0, 0]), Buffer.from([p.length >>> 24, p.length >> 16 & 255, p.length >> 8 & 255, p.length & 255])]); if (!a.write(Buffer.concat([h, p]))) { b.pause(); a.once('drain', () => b.resume()); } };
  b.on('data', frame).on('end', () => { if (!a.destroyed) frame(Buffer.alloc(0)); }).on('error', () => a.destroy()); a.on('error', () => {}).on('close', () => b.destroy()); let rest = Buffer.alloc(0);
  a.on('data', (d) => { rest = Buffer.concat([rest, d]); for (;;) { if (rest.length < 6) return; let n = rest[1] & 127, i = 2; if (n === 126) { if (rest.length < 8) return; n = rest.readUInt16BE(2); i = 4; } else if (n === 127) { if (rest.length < 14) return; n = Number(rest.readBigUInt64BE(2)); i = 10; } if (rest.length < i + 4 + n) return; const k = rest.subarray(i, i + 4), p = Buffer.from(rest.subarray(i + 4, i + 4 + n)); for (let j = 0; j < n; j++) p[j] ^= k[j & 3]; const op = rest[0] & 15; rest = rest.subarray(i + 4 + n); if (op === 8) return void a.end(); if (op !== 2 && op !== 0) continue; if (n) b.write(p); else b.end(); } });
});
const ODD = ['sync', 'plain', 'coded', 'browser', 'nothing', 'late', 'after', 'atonce', 'taken', 'ends', 'echo', 'well', 'sink', 'stuck', 'first'].map((x) => x + '.test');
let now; const using = async (module, hosts) => { const k = JSON.stringify([module, hosts]); if (now === k) return; now = k; await t.page.evaluate(async (r) => { await runtime.stop(); globalThis.runtime = await start({ name: 'demo', relay: r }); }, module && { hosts, module: module.includes(':') ? module : `http://localhost:${at}${module}` }); };
const node = async (src, limit) => { await t.write({ [H + 'x.js']: src }); return t.run({ command: 'node', args: ['x.js'] }, limit); };
const until = async (what, ms = 3000) => { for (const end = Date.now() + ms; !said.includes(what);) { if (Date.now() > end) throw new Error(`"${what}" was never said: ${said}`); await wait(10); } };
const GET = "const https=require('https'),http=require('http'),tls=require('tls');const get=(u,o={},body)=>new Promise(ok=>{const q=(u.startsWith('https')?https:http).request(u,o,r=>{let n=0,s='';r.on('data',d=>{n+=d.length;if(n<5000)s+=d}).on('end',()=>ok({status:r.statusCode,headers:r.headers,n,s}))});q.on('error',e=>ok({code:e.code,message:e.message}));q.end(body)});const show=x=>console.log(JSON.stringify(x));const to=(what,more)=>tls.connect({host:what+'.test',port:443,servername:what+'.test',...more});";

check('https, fetch, a cookie, a redirect, every header and a body go through as they are', async () => {
  await using('/ws.js', ['GitHub.com', 'mail.test.']); passed.length = 0;
  const r = await node(`${GET}(async()=>{show(await get('https://github.com/login'));show(JSON.parse((await get('https://GITHUB.com/x',{method:'POST',headers:{'X-Own':'1','User-Agent':'me'}},Buffer.alloc(3000000))).s));const r=await fetch('https://github.com/login',{redirect:'manual'});show([r.status,r.headers.getSetCookie()]);show((await (await fetch('https://mail.test/login')).json()).url);show((await get('https://github.com/big')).n);
    show(await new Promise(ok=>https.get('https://github.com/up',{headers:{Connection:'Upgrade',Upgrade:'own'}}).on('upgrade',(r,s)=>{s.write('hello');s.once('data',d=>{ok([r.statusCode,String(d)]);s.destroy()})})))})()`);
  const l = r.out.trim().split('\n').map(JSON.parse); assert.equal(r.code, 0); assert.equal(l[0].status, 302); assert.deepEqual([l[0].headers['set-cookie'], l[0].headers.location, l[0].headers.etag], [['a=1; HttpOnly', 'b=2'], '/in', '"x"']);
  assert.deepEqual(l[1], { method: 'POST', url: '/x', host: 'github.com', own: '1', agent: 'me', n: 3000000 }); assert.deepEqual(l[2], [302, ['a=1; HttpOnly', 'b=2']]); assert.equal(l[3], '/in'); assert.equal(l[4], 20 << 20); assert.deepEqual(l[5], [101, 'hello']); assert.ok(passed.includes('github.com') && passed.includes('mail.test') && new Set(passed).size === 2, passed.join());
});
check('git clones, commits and pushes through it, and asks nothing of the API', async () => {
  const sh = (c, cwd = top) => { const r = spawnSync('sh', ['-c', c], { cwd, encoding: 'utf8' }); if (r.status) throw new Error(r.stderr); return r.stdout; };
  sh('mkdir -p ann && git init -q --bare -b main ann/thing.git && git init -q -b main w && cd w && git config user.name a && git config user.email a@b && for i in 1 2 3 4; do echo $i > f && git add f && git commit -qm c$i; done && git push -q ../ann/thing.git main main:other && git -C ../ann/thing.git config http.receivepack true');
  await using('/ws.js', ['github.com']); let api = 0; const watch = (q) => { if (/api\.github|raw\.github/.test(q.url())) api++; }; t.page.on('request', watch); 
  // It is called `git`, so that everything that looks at who asks takes it for that
  fs.writeFileSync(top + '/git.js', "const git=require('isomorphic-git'),http=require('isomorphic-git/http/node'),fs=require('fs');(async()=>{const dir='/home/demo/c',o={fs,http,dir};await git.clone({...o,url:'https://github.com/ann/thing.git'});console.log((await git.log(o)).length,(await git.listBranches({...o,remote:'origin'})).join());fs.writeFileSync(dir+'/new','from a tab');await git.add({...o,filepath:'new'});await git.commit({...o,message:'by hand',author:{name:'z',email:'z@z'}});const r=await git.push({...o,remote:'origin',ref:'main'});console.log(r.ok)})()"); sh('npm init -y && npm install --no-audit --no-fund isomorphic-git@1.27.1'); require('esbuild-wasm').buildSync({ entryPoints: [top + '/git.js'], bundle: true, platform: 'node', outfile: top + '/git-program' }); await t.write({ [H + 'g/git']: fs.readFileSync(top + '/git-program', 'utf8') });
  const r = await t.run({ command: 'node', args: [H + 'g/git', 'clone', 'https://github.com/ann/thing.git'] }, 30000); t.page.off('request', watch); assert.match(r.out, /^4 .*main.*other.*\ntrue\n$/m, r.out); assert.equal(sh('git -C ann/thing.git show main:new'), 'from a tab'); assert.equal(api, 0);
});
check('the module is loaded once, when it is first needed, with the browser\'s own WebSocket', async () => {
  await using('/odd.js', ODD); said.length = 0; loads = 0; assert.equal((await node('console.log(1)')).out, '1\n'); assert.equal(loads, 0);
  const r = await node(`${GET}let n=2;for(let i=0;i<2;i++){const s=to('echo',{},);s.end('x'+i);s.on('data',d=>show(String(d))).on('close',()=>--n||show([typeof WebSocket,typeof importScripts]))}`); assert.deepEqual(r.out.trim().split('\n').sort(), ['"x0"', '"x1"', '["function","undefined"]']); assert.equal(loads, 1); assert.deepEqual(said.filter((x) => /loaded/.test(x)), ['loaded function true undefined']);
});
check('a connection that fails: message and code, before the handshake', async () => {
  await using('/odd.js', ODD); const r = await node(`${GET}(async()=>{for(const h of ['sync','plain','coded','browser'])show(await get('https://'+h+'.test/'));show(await fetch('https://coded.test/').catch(e=>[e.message,e.cause.code]));show((await get('https://nothing.test/')).code);const s=to('plain');s.on('secureConnect',()=>show('no')).on('error',e=>show([e instanceof Error,e.code])).on('close',b=>show(b))})()`);
  assert.deepEqual(r.out.trim().split('\n').map(JSON.parse), [{ code: 'ECONNREFUSED', message: 'at once' }, { code: 'ECONNREFUSED', message: 'the relay said no' }, { code: 'CERT_HAS_EXPIRED', message: 'its certificate is no good' }, { code: 'ECONNREFUSED', message: 'the line went dead' }, ['fetch failed', 'CERT_HAS_EXPIRED'], 'ECONNREFUSED', [true, 'ECONNREFUSED'], true]);
});
check('a stream that fails: what came before it is still read, and then the error', async () => {
  await using('/odd.js', ODD); said.length = 0; const r = await node(`${GET}const see=(h,f)=>new Promise(ok=>{let n=0;const s=to(h);s.on('data',d=>{n+=d.length}).on('error',e=>ok(show([h,n,e.code,e.message])));f?.(s)});(async()=>{await see('after');await see('atonce');await see('taken',s=>s.write('x'));await see('after',s=>s.once('secureConnect',()=>{s.pause();setTimeout(()=>s.write('x'),600)}))})()`);
  const l = r.out.trim().split('\n').map(JSON.parse); assert.deepEqual(l[0], ['after', 10, 'ECONNRESET', 'cut off']); assert.deepEqual(l[1], ['atonce', l[1][1], 'ECONNREFUSED', 'the end of it']); assert.ok(l[1][1] >= 380000, `${l[1][1]} bytes`); assert.deepEqual(l[2], ['taken', 0, 'EPIPE', 'can not write']); assert.deepEqual(l[3].slice(2), ['ECONNRESET', 'cut off']); await until('abort'); await until('cancel');
});
check('a module that can\'t be loaded, or exports something else', async () => {
  for (const [m, like] of [['/gone.js', /Failed to fetch.*Access-Control/], ['/bad.js', /Unexpected token/], ['/none.js', /doesn't export connect/], ['nowhere:x', /nowhere:x/]]) { await using(m, ['a.test']); const r = JSON.parse((await node(`${GET}get('https://a.test/').then(show)`)).out); assert.equal(r.code, 'ECONNREFUSED'); assert.match(r.message, like); }
});
check('the end: of readable, of the program, and a program that ends right after writing', async () => {
  await using('/odd.js', ODD); let r = await node(`${GET}const s=to('ends');let o='';s.on('data',d=>o+=d).on('end',()=>show(o)).on('close',()=>show('closed'))`); assert.equal(r.out, '"bye"\n"closed"\n'); assert.equal(r.code, 0);
  said.length = 0; r = await node(`${GET}const s=to('sink',{},);s.on('secureConnect',()=>{s.write('x'.repeat(300000));s.destroySoon()})`); assert.equal(r.code, 0); await until('all 300000'); await until('cancel');
  said.length = 0; r = await node(`${GET}const s=to('echo');s.on('data',()=>{s.destroy();setTimeout(()=>{},300)});s.write('x')`); await until('close');
  const t0 = Date.now(); r = await node(`${GET}const s=to('stuck');s.on('secureConnect',()=>{s.write('x');s.destroySoon()})`); assert.equal(r.code, 0); assert.ok(Date.now() - t0 < 6000);
});
check('when one side is slow, the other waits', async () => {
  await using('/odd.js', ODD); said.length = 0; let r = await node(`${GET}const s=to('well');let n=0;s.once('secureConnect',()=>{s.pause();setTimeout(()=>{show('now');s.on('data',d=>{n+=d.length}).on('end',()=>show(n)).resume()},1000)})`); assert.equal(r.out, `"now"\n${8 << 20}\n`);
  r = t.run({ command: 'node', args: ['-e', `${GET}const s=to('well');s.once('secureConnect',()=>s.pause());setTimeout(()=>process.exit(),1200)`] }); said.length = 0; await r; assert.deepEqual(said.filter((x) => /gave/.test(x)), []);
  said.length = 0; r = await node(`${GET}const s=to('sink');s.once('secureConnect',()=>{let n=0;const w=()=>{while(n<4e6){n+=50000;if(!s.write(Buffer.alloc(50000)))return s.once('drain',w)}show(s.writableLength<1e5);s.end();setTimeout(()=>process.exit(),50)};w();setTimeout(()=>show(n<1500000),150)})`, 60000); assert.equal(r.out, 'true\ntrue\n', r.out);
});
check('a slow connection, and one where the other side speaks first, don\'t run into the three seconds', async () => {
  await using('/odd.js', ODD); const r = await node(`${GET}for(const h of ['late','first'])to(h).on('data',function(d){show(String(d));this.destroy()}).on('error',e=>show(e.message))`); assert.deepEqual(r.out.trim().split('\n').sort(), ['"220 hello"', '"late but here"']);
});
check('threads have it too, and the name that is examined is that of the host', async () => {
  await using('/odd.js', ODD); const r = await node(`${GET}const {Worker}=require('worker_threads');new Worker("const s=require('tls').connect(443,'ends.test',()=>console.log(s.getPeerCertificate().issuer));s.on('data',d=>console.log(String(d)))",{eval:true}).on('exit',()=>{to('ends',{servername:'other.test'}).on('error',e=>show(e.code))})`); assert.equal(r.out, 'CN=examined by the relay\nbye\n"ERR_TLS_CERT_ALTNAME_INVALID"\n');
});
check('other hosts, other ports and what isn\'t encrypted stay as they are, and so does all without a relay', async () => {
  const src = `${GET}(async()=>{for(const u of ['https://echo.test:8443/','http://echo.test/','http://echo.test:443/','https://nobody-here.example/'])show(await get(u));const s=require('net').connect(443,'echo.test',()=>s.write('*1\\r\\n'));s.on('error',e=>show([e.code,e.message]))})()`;
  await using('/odd.js', ODD); said.length = 0; const a = await node(src); assert.ok(!said.length, said.join()); await using(null); const b = await node(src); assert.equal(a.out, b.out); assert.equal(a.out.trim().split('\n').length, 5); assert.doesNotMatch(a.out, /relay|UNAVAILABLE/); assert.match((await node(`${GET}get('https://echo.test/').then(show)`)).out, /ECONNREFUSED|ENOTFOUND/);
});
check('a module that lies beside node-in-a-tab.js', async () => {
  const f = path.join(__dirname, '../dist/relay-of-a-test.js'); fs.writeFileSync(f, MODULES['/odd.js']()); try { await using(`${t.base}dist/relay-of-a-test.js`, ODD); assert.equal((await node(`${GET}to('ends').on('data',d=>show(String(d)))`)).out, '"bye"\n'); } finally { fs.rmSync(f); }
});

(async () => {
  const listen = (s, host) => new Promise((ok) => s.listen(0, host, () => ok(s.address().port))); site = await listen(siteServer, '127.0.0.1'); at = await listen(relay); t = await open({ log: !!process.env.LOG }); let bad = 0;
  try { for (const [name, fn] of checks) { if (only && !only.test(name)) continue; const t0 = Date.now(); let e; try { await fn(); } catch (x) { e = x; } if (e) bad++; console.log(`${e ? 'NO ' : 'yes'} ${name} ${Date.now() - t0} ms${e ? `\n    ${e.message.slice(0, 1500)}` : ''}`); } }
  finally { await t.close(); siteServer.closeAllConnections(); siteServer.close(); relay.closeAllConnections(); relay.close(); fs.rmSync(top, { recursive: true, force: true }); }
  console.log(bad ? `${bad} went wrong` : 'all right'); process.exit(bad ? 1 : 0);
})();
