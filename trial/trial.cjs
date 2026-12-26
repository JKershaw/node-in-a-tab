// COMPARE=1 also runs it with this machine's Node and says whether both do the same.
// node trial.cjs FILE.js|FOLDER [more]: runs each (of a folder, its main.js) as a program in a worker in Chromium and prints what it prints.
const http = require('http'), fs = require('fs'), path = require('path'); const { chromium } = require('playwright');
const type = { '.js': 'text/javascript', '.html': 'text/html' };
const srv = http.createServer((q, s) => {
  const p = path.join(__dirname, path.normalize(new URL(q.url, 'http://x').pathname));
  const h = { 'cross-origin-opener-policy': 'same-origin', 'cross-origin-embedder-policy': 'credentialless', 'content-type': type[path.extname(p)] || 'text/html' };
  if (q.url === '/') { s.writeHead(200, h); return s.end('<!doctype html><title>trial</title>'); }
  fs.readFile(p, (e, d) => { s.writeHead(e ? 404 : 200, h); s.end(d); });
}).listen(0, '127.0.0.1', async () => {
  const b = await chromium.launch(), page = await b.newPage();
  try {
    await page.goto(`http://localhost:${srv.address().port}/`);
    for (const f of process.argv.slice(2)) {
      const dir = fs.statSync(f).isDirectory(), files = { '/': null, '/home': null, '/home/demo': null };
      for (const n of dir ? fs.readdirSync(f, { recursive: true }) : ['main.js']) { const p = dir ? path.join(f, n) : f; files['/home/demo/' + n] = fs.statSync(p).isDirectory() ? null : fs.readFileSync(p, 'utf8'); }
      const r = await page.evaluate(({ files }) => new Promise((done) => {
        const t = performance.now(), w = new Worker('/worker.js'), out = [], d = new TextDecoder(); let missing, bytes = [];
        const end = (x) => { w.terminate(); clearTimeout(timer); done({ out: d.decode(Uint8Array.from(bytes)), ...x, missing, total: performance.now() - t }); };
        const timer = setTimeout(() => end({ exit: 'not finished after 10 s' }), 10000);
        w.onerror = (e) => end({ failed: e.message });
        w.onmessage = ({ data: m }) => { if (m.bytes) bytes.push(...m.bytes); else if (m.missing) missing = m.missing; else end(m); };
        w.postMessage({ files, argv: ['node', '/home/demo/main.js'], cwd: '/home/demo' });
      }), { files });
      if (process.env.COMPARE) {   // the same program with the Node of this machine; only what must differ is made equal
        const main = path.resolve(dir ? path.join(f, 'main.js') : f), at = path.dirname(main);
        const real = require('child_process').spawnSync(process.execPath, ['--no-warnings', main], { cwd: at, encoding: 'utf8' });
        const same = (s) => s.replaceAll(main, '/home/demo/main.js').replaceAll(at, '/home/demo').replaceAll(process.version, 'VERSION').replace(/v24\.24\.0/g, 'VERSION').replace(/^    at .*\((?:node:|native).*$\n/gm, '').replace(/^    at (?:node:|internal).*$\n/gm, '');
        const a = same(real.stdout + real.stderr).split('\n').sort().join('\n'), b = same(r.out).split('\n').sort().join('\n');
        console.log(`${path.basename(f)}: ${a === b && real.status === r.exit && (real.stderr || real.stdout === '' || same(real.stdout) === same(r.out)) ? 'same as Node' : `DIFFERENT (exit ${real.status} and ${r.exit})\n--- Node\n${real.stdout}${real.stderr}--- here\n${r.out}`}`); continue;
      }
      process.stdout.write(r.out); console.error(`[${path.basename(f)}: exit ${r.exit ?? r.failed}, ${Math.round(r.total)} ms in all, ${JSON.stringify(r.ms)}]`);
      if (process.env.MISSING) console.error('not there, but looked at:', (r.missing || []).join(' '));
    }
  } finally { await b.close(); srv.close(); }
});
