// A stand-in for Node in a tab: the same page and calls, with the real Node behind it. BREAK=... makes it wrong on purpose.
'use strict';
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto'), { spawn, execFileSync } = require('child_process');
// The real Node, and the npm beside it: next to its package, or where an installed Node keeps it
const beside = node => { const d = path.dirname(fs.realpathSync(node)); return ['../lib/node_modules/npm', '../../npm'].map(x => path.join(d, x)).find(x => fs.existsSync(x + '/bin/npm-cli.js')); };
const REAL = path.resolve(process.env.REAL_NODE || '/work/real/node_modules/node/bin/node'), SPARE = '/opt/node24/bin/node';
if (!fs.existsSync(REAL)) { console.error(`There is no Node at ${REAL}. Set REAL_NODE to one of version 24.`); process.exit(1); }
const NPM = beside(REAL) ?? (!process.env.REAL_NODE && fs.existsSync(SPARE) ? beside(SPARE) : undefined);
console.log(`Node: ${REAL}\nnpm: ${NPM ?? 'none beside it, so the tests of npm have to fail'}`);
const PORT = +process.env.PORT || 3000, BREAK = process.env.BREAK || '';
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'standin-')); fs.chmodSync(root, 0o755);
const sys = root + '/sys'; fs.mkdirSync(sys + '/bin', { recursive: true });
for (const f of ['agent.js', 'helper.py', 'preload.js']) fs.copyFileSync(path.join(__dirname, f), path.join(sys, f));
fs.writeFileSync(sys + '/bin/node', '', { mode: 0o755 }); fs.mkdirSync(sys + '/npm'); // what they are is laid over them later
if (NPM) for (const x of ['npm', 'npx']) fs.symlinkSync(`../npm/bin/${x}-cli.js`, `${sys}/bin/${x}`);
for (const x of ['xdg-open', 'open']) fs.writeFileSync(`${sys}/bin/${x}`, '#!/bin/sh\necho "$1" >> /mnt/links\n', { mode: 0o755 });
// A certificate that this computer needs for the registry is handed on
const ca = process.env.NODE_EXTRA_CA_CERTS; if (ca && fs.existsSync(ca)) fs.copyFileSync(ca, sys + '/ca.crt');
execFileSync('chmod', ['-R', 'a+rX', sys]);

const sessions = new Map(), jars = new Map(); let count = 0;
const owner = port => [...sessions.values()].find(s => s.ports.has(port));
function begin(id, name, res) {
  const dir = `${root}/${++count}`; for (const d of ['tmp', 'home/' + name]) fs.mkdirSync(`${dir}/${d}`, { recursive: true });
  execFileSync('chown', ['-R', '1000:1000', dir]); fs.chmodSync(dir + '/tmp', 0o1777);
  const own = `${dir}/mnt`; fs.cpSync(sys, own, { recursive: true, verbatimSymlinks: true});
  fs.writeFileSync(own + '/links', '', { mode: 0o666 }); fs.chmodSync(own + '/links', 0o666);
  const cmd = 'mount -t devpts -o newinstance,ptmxmode=0666,mode=620 devpts /dev/pts && mount --bind "$1/mnt" /mnt && mount --bind "$2" /mnt/bin/node && { [ -z "$4" ] || mount --bind "$4" /mnt/npm; } && mount --bind "$1/home" /home && mount --bind "$1/tmp" /tmp && cd / && ' + (BREAK === 'root' ? '' : 'setpriv --reuid 1000 --regid 1000 --clear-groups ') + '/mnt/bin/node /mnt/agent.js "$3"; exit $?';
  const p = spawn('unshare', ['-m', '-p', '-f', '--mount-proc', '--kill-child', 'sh', '-c', cmd, 'sh', dir, REAL, name, NPM ?? ''], { stdio: ['pipe', 'pipe', 'inherit'], env: { PATH: process.env.PATH, BREAK } });
  const s = { id, p, dir, res, ports: new Set(), adds: new Map(), add: '' }; sessions.set(id, s); p.stdin.on('error', () => {});
  let b = ''; p.stdout.setEncoding('utf8').on('data', d => { b += d; const ls = b.split('\n'); b = ls.pop();
    for (const l of ls) { if (l.startsWith('{"ev":"port"')) { const m = JSON.parse(l); if (m.open) { s.ports.add(m.port); } } res.write(`data: ${l}\n\n`); } });
  s.gone = new Promise(ok => p.on('exit', ok));
  return s;
}
async function end(s) { if (!sessions.delete(s.id)) return; if (BREAK !== 'jarstays') for (const p of s.ports) jars.delete(p); s.p.kill('SIGKILL'); await s.gone; s.res.end(); fs.rmSync(s.dir, { recursive: true, force: true, maxRetries: 3 }); }
const bytes = q => new Promise(ok => { const c = []; q.on('data', d => c.push(d)).on('end', () => ok(Buffer.concat(c))); });

// Cookies of each port, as the pages say
function store(port, line, fromPage) {
  const jar = jars.get(port) ?? jars.set(port, []).get(port), [kv, ...as] = line.split(';').map(x => x.trim()), i = kv.indexOf('=');
  const c = { name: kv.slice(0, i), value: kv.slice(i + 1), path: '/' };
  for (const a of as) { const [k, v = ''] = a.split(/=(.*)/s); const l = k.toLowerCase();
    if (l === 'secure' && BREAK === 'insecure') return; if (l === 'path') c.path = v; if (l === 'httponly') c.http = true; if (l === 'expires' && !('until' in c)) c.until = Date.parse(v); if (l === 'max-age') c.until = Date.now() + v * 1000; }
  if (fromPage && (c.http || jar.some(o => o.name === c.name && o.http))) return;
  const at = jar.findIndex(o => o.name === c.name && o.path === c.path); if (at >= 0) jar.splice(at, 1);
  if (!(c.until <= Date.now())) jar.push(c);
}
const cookies = (port, url, page) => (jars.get(port) ?? []).filter(c => !(c.until <= Date.now()) && !(page && c.http) && (url.split('?')[0] === c.path || url.startsWith(c.path.endsWith('/') ? c.path : c.path + '/'))).map(c => c.name + '=' + c.value).join('; ');
const SHIM = `(()=>{const x=(m,b)=>{const r=new XMLHttpRequest();r.open(m,'/__standin/cookie?p='+encodeURIComponent(location.pathname),false);r.send(b);return r.responseText};
Object.defineProperty(document,'cookie',{configurable:true,get:()=>x('GET'),set:v=>{x('POST',String(v))}});
const e=(kind,message,where)=>fetch('/__standin/error',{method:'POST',body:JSON.stringify({kind,message,where})});addEventListener('error',v=>e('error',v.message,v.filename+':'+v.lineno));addEventListener('unhandledrejection',v=>e('promise',String(v.reason?.message??v.reason)));
const l=console.error;console.error=(...a)=>{l.apply(console,a);e('logged',a.map(String).join(' '))}})();`;

function proxy(port, q, r) {
  const u = new URL(q.url, 'http://x'), s = owner(port);
  const add = { 'cross-origin-embedder-policy': 'credentialless', 'cross-origin-opener-policy': 'same-origin', 'cross-origin-resource-policy': 'cross-origin' };
  if (BREAK === 'nocorp') { delete add['cross-origin-resource-policy']; delete add['cross-origin-embedder-policy']; }
  if (u.pathname === '/__standin/cookie') { if (q.method === 'GET') return r.end(cookies(port, u.searchParams.get('p'), BREAK !== 'cookies')); return bytes(q).then(b => { store(port, String(b), true); r.end(); }); }
  if (u.pathname === '/__standin/error') return bytes(q).then(b => { s?.res.write(`data: ${JSON.stringify({ ev: 'pageerror', error: { ...JSON.parse(b), port, ...(BREAK === 'kinds' && { kind: 'error' }) } })}\n\n`); r.end(); });
  const h = { ...q.headers, host: BREAK === 'host' ? q.headers.host : 'localhost:' + port }; delete h.cookie; delete h['accept-encoding'];
  const ck = cookies(port, q.url); if (ck && BREAK !== 'nocookies') h.cookie = ck;
  if (s && !s.adds.has(port)) s.adds.set(port, s.add);
  const o = http.request({ host: 'localhost', port, method: q.method, path: q.url, headers: h, agent: false }, a => {
    for (const c of a.headers['set-cookie'] ?? []) store(port, c);
    const hs = { ...a.headers, ...add }; delete hs['set-cookie']; delete hs['x-frame-options']; delete hs.connection; delete hs['keep-alive'];
    const html = /text\/html/.test(hs['content-type']) && !hs['content-encoding'];
    const script = SHIM + '\n' + ((BREAK === 'addlater' ? s?.adds.get(port) : s?.add) ?? '') + '\n';
    if (hs['content-security-policy']) { const hash = `'sha256-${crypto.createHash('sha256').update(script).digest('base64')}'`;
      const ds = hs['content-security-policy'].split(';').map(x => x.trim()).filter(x => x && !/^frame-ancestors/i.test(x)); let i = ds.findIndex(d => /^script-src\s/i.test(d));
      if (i < 0) { const d = ds.find(d => /^default-src\s/i.test(d)); if (d) i = ds.push(d.replace(/^\S+/, 'script-src')) - 1; }
      if (i >= 0 && !/'unsafe-inline'/.test(ds[i])) ds[i] = ds[i].replace(/\s'none'/, '') + ' ' + hash;
      hs['content-security-policy'] = ds.join('; '); }
    if (html && q.method !== 'HEAD') { delete hs['content-length']; r.writeHead(a.statusCode, a.statusMessage, hs); r.write(`<script>${script}</script>`); }
    else { r.writeHead(a.statusCode, a.statusMessage, hs); r.flushHeaders(); }
    if (BREAK === 'pieces') bytes(a).then(b => r.end(b)); else a.on('data', d => r.write(d)).on('end', () => r.end()).on('error', () => r.destroy());
  });
  o.on('error', e => { if (!r.headersSent) r.writeHead(502, add); r.end(String(e.message)); });
  r.on('close', () => o.destroy()); if (BREAK === 'upload') bytes(q).then(b => { if (b.length > 5e6) b[b.length - 1] ^= 1; o.end(b); }); else q.pipe(o);
}
http.createServer(async (q, r) => {
  const m = /^(\d+)--/.exec(q.headers.host ?? ''); if (m) return proxy(+m[1], q, r);
  const u = new URL(q.url, 'http://x'), s = sessions.get(u.searchParams.get('s'));
  r.setHeader('Cross-Origin-Opener-Policy', 'same-origin'); r.setHeader('Cross-Origin-Embedder-Policy', 'credentialless');
  if (u.pathname === '/') { r.setHeader('content-type', 'text/html'); if (BREAK === 'noruntime') return r.end('empty'); return r.end('<!doctype html><title>Stand-in</title><body></body><script type="module" src="try.js"></script>'); }
  if (u.pathname === '/dist/node-in-a-tab.js' || u.pathname === '/try.js') { r.setHeader('content-type', 'text/javascript'); const code = fs.readFileSync(path.join(__dirname, path.basename(u.pathname)), 'utf8'); return r.end(BREAK === 'dumbpage' ? code.replace('shell.write(k)', '0').replace('ports.append(l)', '0') : BREAK === 'nofocus' ? code.replace('screen.focus()', '0') : BREAK === 'noframe' ? code.replace('frame.src = e.address; // the', '// the') : code); }
  if (u.pathname === '/standin/events') { r.writeHead(200, { 'content-type': 'text/event-stream' }); r.write(':\n\n'); const n = begin(u.searchParams.get('s'), u.searchParams.get('name'), r); return r.on('close', () => end(n)); }
  if (s && u.pathname === '/standin/call') { const b = await bytes(q); s.p.stdin.write(b + '\n'); return r.end(); }
  if (s && u.pathname === '/standin/add') { s.add += String(await bytes(q)) + '\n;'; return r.end(); }
  if (s && u.pathname === '/standin/stop') { await end(s); return r.end(); }
  r.statusCode = 404; r.end();
}).listen(PORT, () => console.log(`http://localhost:${PORT}`));
function bye() { for (const s of sessions.values()) s.p.kill('SIGKILL'); setTimeout(() => { try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 }); } catch {} process.exit(); }, 200); }
process.on('SIGTERM', bye).on('SIGINT', bye).on('SIGHUP', bye);
