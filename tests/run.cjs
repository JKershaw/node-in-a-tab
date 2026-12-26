'use strict';
// node run.cjs FOLDER [NAME…]    VERSION=1 runs only those of version 1
const { spawn } = require('child_process'), path = require('path'), fs = require('fs'), net = require('net'), http = require('http');
const { chromium } = require('playwright');
const { tests, T, inPage } = require('./lib.cjs');
for (const f of fs.readdirSync(__dirname).sort()) if (/^v\d.*\.cjs$/.test(f)) require('./' + f);

const [folder, ...names] = process.argv.slice(2), only = process.env.VERSION;
const stop = m => { console.error(m); process.exit(2); };
if (!folder) stop('Usage: [VERSION=1] node run.cjs FOLDER [NAME…]');
if (!fs.existsSync(path.join(folder, 'serve.js'))) stop(`There is no serve.js in ${folder}`);
for (const n of names) if (!tests.some(t => t.name === n)) stop(`There is no test ${n}`);
const chosen = tests.filter(t => (!names.length || names.includes(t.name)) && (!only || String(t.v) === only));
if (!chosen.length) stop('No test fits');
const JOBS = 5, BUDGET = 108000; // for each version, so that with starting and cleaning it is less than two minutes
const count = {};
let server, browser, closing, log = '';
const line = s => s.replace(/\s*\n\s*/g, ' ⏎ ').slice(0, 500);
function report(t, wrong) { (count[t.v] ??= [0, 0])[1]++; if (wrong) console.log(`FAIL ${t.name}: ${line(wrong)}`); else { count[t.v][0]++; console.log(`ok ${t.name}`); } }
const within = (p, ms, m) => { let c; return Promise.race([p, new Promise((_, no) => { c = setTimeout(() => no(new Error(m)), ms); })]).finally(() => clearTimeout(c)); };

async function serve() {
  const port = await new Promise(ok => { const s = net.createServer().listen(0, () => { const p = s.address().port; s.close(() => ok(p)); }); });
  server = spawn('node', ['serve.js'], { cwd: folder, env: { ...process.env, PORT: port }, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
  for (const o of [server.stdout, server.stderr]) o.on('data', d => { log = (log + d).slice(-2000); });
  let gone; server.on('exit', c => { gone = c ?? 'a signal'; });
  const base = `http://localhost:${port}/`;
  for (let i = 0; i < 200; i++) {
    if (gone !== undefined) throw new Error(`serve.js ended with ${gone}: ${line(log)}`);
    if (await new Promise(ok => http.get(base, r => { r.resume(); ok(true); }).on('error', () => ok(false)))) return base;
    await new Promise(r => setTimeout(r, 100));
  }
  throw new Error('serve.js did not answer within 20 s');
}
const close = () => closing ??= (async () => {
  if (browser) await within(browser.close(), 5000, '').catch(() => {});
  if (server?.pid) { const all = s => { try { process.kill(-server.pid, s); return true; } catch { return false; } };
    all('SIGTERM'); for (let i = 0; i < 30 && all(0); i++) await new Promise(r => setTimeout(r, 100)); all('SIGKILL'); }
})();
for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => close().then(() => process.exit(130)));

let broken = 0, dead = '';
async function open(base) {
  if (dead) throw new Error(dead);
  const context = await browser.newContext();
  try {
    const page = await context.newPage(); page.setDefaultTimeout(8000); await page.addInitScript(inPage);
    await page.goto(base, { waitUntil: 'commit', timeout: 10000 });
    await page.waitForFunction(() => globalThis.runtime?.run, null, { timeout: 15000, polling: 20 }).catch(() => { throw new Error('the page had no globalThis.runtime with run() after 15 s'); });
    await page.evaluate(() => __t.begin()); broken = 0;
    return { context, page };
  } catch (e) { context.close().catch(() => {}); if (++broken >= 3) dead = e.message; throw e; }
}
const drop = async h => { if (h) await within(h.context.close(), 5000, '').catch(() => {}); };
async function one(t, holder, base, until) {
  if (Date.now() > until) return report(t, `not run, because the time for version ${t.v} was over`);
  let h = t.fresh ? null : holder.h, wrong, test;
  try {
    if (!h) { h = await within(open(base), 25000, 'the page did not start within 25 s'); if (!t.fresh) holder.h = h; }
    const time = Math.max(1000, Math.min(t.time, until + 3000 - Date.now()));
    test = new T(t.name, h.page, base); await within(t.fn(test), time, `not finished after ${time / 1000} s`);
  } catch (e) { wrong = String(e?.message ?? e).replace(/^(page|frame|locator)\.\w+: /, '').replace(/^(Error: )?WRONG /, '').replace(/^Error: /, '').replace(/\n\s+at [\s\S]*$/, '') || 'it failed without a message'; }
  // Nothing may be left: what the test started is ended, or else its whole page is.
  if (!wrong && !t.fresh) try { await within(h.page.evaluate(d => __t.clean().then(() => { runtime.files.remove(d).catch(() => {}); }), test.dir), 4000, 'its programs could not be ended with force()'); } catch (e) { wrong = line(e.message.replace(/^.*?WRONG /s, '').replace(/\n\s+at [\s\S]*$/, '')); }
  if (wrong || t.fresh) { await drop(h); if (!t.fresh) holder.h = null; }
  report(t, wrong);
}
(async () => {
  const versions = [...new Set(chosen.map(t => t.v))].sort();
  setTimeout(() => { console.log('Stopped, because it took too long'); close().then(() => process.exit(1)); setTimeout(() => process.exit(1), 9000); }, versions.length * 125000 + 40000).unref();
  const base = await serve();
  // Where a proxy leads to the web, the browser takes it for the registry too, and only this computer is asked directly
  const env = { ...process.env }; if (env.HTTPS_PROXY || env.https_proxy) env.NO_PROXY = env.no_proxy = 'localhost,.localhost,127.0.0.1';
  browser = await chromium.launch({ env, handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false });
  for (const v of versions) {
    const mine = chosen.filter(t => t.v === v), until = Date.now() + BUDGET, first = {};
    if (v === 3) try { first.h = await open(base); if (!await first.h.page.evaluate(() => fetch('https://registry.npmjs.org/ms/2.1.3').then(r => r.ok, () => false))) console.log('(the browser on this computer cannot reach registry.npmjs.org, so most tests of version 3 have to fail)'); } catch {}
    for (const t of mine.filter(t => t.alone)) await one(t, first, base, until);
    const rest = mine.filter(t => !t.alone).sort((a, b) => b.time - a.time);
    await Promise.all(Array.from({ length: Math.min(JOBS, rest.length) }, async (_, i) => { const holder = i ? {} : first; while (rest.length) await one(rest.shift(), holder, base, until); await drop(holder.h); }));
    if (!mine.some(t => !t.alone)) await drop(first.h);
  }
  await close();
  for (const [v, [a, b]] of Object.entries(count)) console.log(`version ${v}: ${a} of ${b}`);
  process.exit(Object.values(count).every(([a, b]) => a === b) ? 0 : 1);
})().catch(async e => { console.log(`Nothing could be tested: ${line(String(e?.message ?? e))}`); await close(); process.exit(1); });
