// npm run node-tests: runs Node's own tests from test/parallel that concern versions 1 to 5, as programs in a real tab.
//   NODE_SOURCE   the folder of Node's source (../node)      ONLY    a regular expression for the names
//   FAILED=1      only those that failed the last time       (with ONLY or FAILED the result goes to /tmp)
//   REAL_NODE     a real Node 24.24: finds out which tests fail with it here, too, and writes tools/real-node.json
//   AT_ONCE       how many at the same time (5)              TEST_SECONDS   seconds for each (30)      CPUS   which processors (0,1)
// Writes node-tests.txt and node-tests.json: which pass, which fail with the first line of why, and which don't count.
const fs = require('fs'), path = require('path'), cp = require('child_process');
const root = path.join(__dirname, '..'), N = path.resolve(process.env.NODE_SOURCE || path.join(root, '../node')), T = path.join(N, 'test');
if (process.platform === 'linux') cp.spawnSync('taskset', ['-cp', process.env.CPUS || '0,1', String(process.pid)]);     // what it starts stays there, too
const { rules } = require('./uncounted.cjs'), only = process.env.FAILED ? ((l) => ({ test: (n) => l.has(n) }))(new Set(Object.keys(JSON.parse(fs.readFileSync(path.join(__dirname, '../node-tests.json'))).fail))) : process.env.ONLY && new RegExp(process.env.ONLY), limit = +(process.env.TEST_SECONDS || 30) * 1000, atOnce = +(process.env.AT_ONCE || 5);
const realFile = path.join(__dirname, 'real-node.json'), real = fs.existsSync(realFile) ? JSON.parse(fs.readFileSync(realFile)) : {};
const names = fs.readdirSync(path.join(T, 'parallel')).filter((n) => /^test-.*\.(js|mjs|cjs)$/.test(n) && (!only || only.test(n))), jobs = [], uncounted = {};
for (const n of names) {
  const text = fs.readFileSync(path.join(T, 'parallel', n), 'utf8'), crypto = /require\(['"](?:node:)?crypto['"]\)|from ['"](?:node:)?crypto['"]/.test(text);
  const r = rules.find(([re, , kind]) => kind === 'text' ? re.test(text) : kind === 'crypto' ? crypto && re.test(text) : re.test(n));
  if (r) { uncounted[n] = r[1]; continue; }
  if (real[n] && !process.env.REAL_NODE) { uncounted[n] = `fails with the real Node here, too: ${real[n]}`; continue; }
  const flags = [...text.matchAll(/^\/\/ Flags: (.*)$/gm)].flatMap((m) => m[1].trim().split(/\s+/)), env = Object.fromEntries([...text.matchAll(/^\/\/ Env: (.*)$/gm)].flatMap((m) => m[1].trim().split(/\s+/)).map((x) => [x.slice(0, x.indexOf('=')), x.slice(x.indexOf('=') + 1)]));
  jobs.push({ n, flags, env });
}
const firstLine = (out, code) => { const l = out.split('\n').map((s) => s.trim()); return (l.find((s) => /^(\w*Error|\w+ \[\w+\]|AssertionError|Uncaught|Mismatched|TypeError)\b.*/.test(s) && s.length > 8) ?? l.find((s) => s && !/^(at |\^|node:|\/|\(node:|TAP|\(Use)/.test(s)) ?? `exit ${code}`).slice(0, 220) + (code === 'time' ? ' [no end within the limit]' : ''); };

(async () => {
  const results = {}; const t0 = Date.now();
  if (process.env.REAL_NODE) {                               // with the real one, in a copy, because the tests write next to themselves
    const copy = fs.mkdtempSync('/tmp/node-test-'); fs.cpSync(T, path.join(copy, 'test'), { recursive: true }); const bad = { ...real }; let i = 0;
    await Promise.all(Array.from({ length: 3 }, async (_, k) => { while (i < jobs.length) { const j = jobs[i++]; delete bad[j.n]; const r = await new Promise((ok) => cp.execFile(process.env.REAL_NODE, [...j.flags, path.join(copy, 'test/parallel', j.n)], { cwd: copy, timeout: 20000, killSignal: 'SIGKILL', maxBuffer: 1e8, env: { PATH: process.env.PATH, HOME: copy, USER: 'demo', TEST_THREAD_ID: String(k), TEST_SERIAL_ID: String(i), ...j.env } }, (e, a, b) => ok({ code: e ? e.code ?? 'time' : 0, out: `${b}\n${a}` })).stdin.end()); if (r.code !== 0) bad[j.n] = firstLine(r.out, r.code).replaceAll(copy, ''); } }));
    fs.rmSync(copy, { recursive: true, force: true }); fs.writeFileSync(realFile, JSON.stringify(bad, Object.keys(bad).sort(), 1)); console.log(`${jobs.length} tried with the real Node, ${Object.keys(bad).length} fail`); return;
  }
  // The files that the tests need, in one piece
  const list = [], parts = []; let at = 0; const wanted = new Set(jobs.map((j) => j.n));
  const add = (d) => { for (const e of fs.readdirSync(path.join(T, d), { withFileTypes: true })) { const p = `${d}/${e.name}`, f = path.join(T, p); let s; try { s = fs.statSync(f); } catch { continue; } if (s.isDirectory()) { if (!/fixtures\/(wpt\/(?!(fetch|url)).*|quic|snapshot|postject-copy)$/.test(p)) add(p); } else if (d !== 'parallel' || wanted.has(e.name) || !/^test-/.test(e.name)) { if (s.size > 5e6) continue; const b = fs.readFileSync(f); list.push([p, at, b.length, s.mode & 0o100 ? 1 : 0]); parts.push(b); at += b.length; } } };
  for (const d of ['common', 'fixtures', 'parallel']) add(d);
  const { open } = require('./tab.cjs'), t = await open({ log: !!process.env.LOG });
  const bundle = path.join(root, `dist/tests-${process.pid}.bin`); fs.writeFileSync(bundle, Buffer.concat(parts)); process.on('exit', () => fs.rmSync(bundle, { force: true }));
  const todo = [...jobs]; let done = 0, serial = 0;
  const load = async () => t.page.evaluate(async ([list, url]) => {
    const b = new Uint8Array(await (await fetch(url)).arrayBuffer()); for (let i = 0; i < list.length; i += 500) await Promise.all(list.slice(i, i + 500).map(([p, at, n]) => runtime.files.write('/node/test/' + p, b.subarray(at, at + n))));
    await runtime.files.write('/node/README.md', ''); await runtime.files.write('/tmp/marks', JSON.stringify(list.filter((x) => x[3]).map((x) => x[0])));
    return go({ command: 'node', args: ['-e', "const fs=require('fs');for(const p of JSON.parse(fs.readFileSync('/tmp/marks','utf8')))fs.chmodSync('/node/test/'+p,0o755);fs.unlinkSync('/tmp/marks')"] });
  }, [list, '/' + path.basename(bundle)]);
  await load(); console.log(`files are there after ${Date.now() - t0} ms`);
  const one = async (j) => t.page.evaluate(async ([j, limit, k]) => { try { return await go({ command: 'node', args: [...j.flags, '/node/test/parallel/' + j.n], folder: '/node', env: { TEST_THREAD_ID: String(k), TEST_SERIAL_ID: String(k), ...j.env } }, limit); } catch (e) { return { code: 'failed', out: String(e) }; } }, [j, limit, ++serial]);
  await Promise.all(Array.from({ length: atOnce }, async () => { while (todo.length) { const j = todo.shift(); let r; try { r = await Promise.race([one(j), new Promise((ok) => setTimeout(() => ok({ code: 'time', out: '', lost: true }), limit + 10000))]); } catch (e) { r = { code: 'tab', out: `Error: ${e.message}` }; } if (r.lost || r.code === 'tab') { const alive = await Promise.race([t.page.evaluate(() => Promise.race([runtime.files.list('/').then(() => 'the kernel answers'), new Promise((ok) => setTimeout(() => ok('the kernel is silent'), 5000))])).catch((e) => String(e)), new Promise((ok) => setTimeout(() => ok('the page is silent'), 8000))]); console.log(`${j.n} was lost: ${alive}`); } results[j.n] = r.code === 0 ? { ok: true } : { ok: false, why: firstLine(r.out, r.code), out: r.out.slice(0, 3000) }; if (++done % 100 === 0) fs.writeFileSync('/tmp/node-tests-now.json', JSON.stringify({ fail: Object.fromEntries(Object.entries(results).filter(([, x]) => !x.ok)) })); if (done % 200 === 0) console.log(`${done} of ${jobs.length}, ${Object.values(results).filter((x) => x.ok).length} pass`); } }));
  await Promise.race([t.close(), new Promise((ok) => setTimeout(() => { console.log('the browser doesn\'t close'); ok(); }, 10000))]);
  const pass = Object.keys(results).filter((n) => results[n].ok).sort(), fail = Object.keys(results).filter((n) => !results[n].ok).sort(), un = Object.keys(uncounted).sort();
  const head = `${pass.length} of ${jobs.length} tests pass. ${fail.length} fail. ${un.length} of ${names.length} don't count for version 5. ${Math.round((Date.now() - t0) / 1000)} seconds.`;
  const out = only ? process.env.NIAT_OUT ?? '/tmp/node-tests' : path.join(root, 'node-tests');
  fs.writeFileSync(out + '.txt', `${head}\n\n# Fail\n\n${fail.map((n) => `${n}: ${results[n].why}`).join('\n')}\n\n# Pass\n\n${pass.join('\n')}\n\n# Don't count\n\n${un.map((n) => `${n}: ${uncounted[n]}`).join('\n')}\n`);
  fs.writeFileSync(out + '.json', JSON.stringify({ pass, fail: Object.fromEntries(fail.map((n) => [n, { why: results[n].why, out: results[n].out }])), uncounted }, null, 1));
  console.log(head); process.exit(0);
})();
