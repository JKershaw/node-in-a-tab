// For the tests: a real tab with Node in it. open() gives { page, run, close }.
const http = require('http'), { spawn } = require('child_process'), path = require('path'); const { chromium } = require('playwright');
// As in every Chrome and Edge that somebody has on a computer, a page of another origin gets a process of its own. The one for tests doesn't by itself
const ISOLATED = ['--site-per-process'];
// `profile` is a folder in which the browser keeps things, and then visit(fn) runs something in a tab that is loaded anew
exports.open = async ({ log = true, name = 'demo', profile, args = [] } = {}) => {
  const port = 20000 + Math.floor(Math.random() * 20000);
  const server = spawn(process.execPath, [path.join(__dirname, '../serve.js')], { env: { ...process.env, PORT: port }, stdio: ['ignore', 'pipe', 'inherit'] });
  const stop = () => server.kill(); process.on('exit', stop); for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => process.exit(1));
  await new Promise((ok) => server.stdout.once('data', ok));
  const how = process.env.HTTPS_PROXY ? { proxy: { server: process.env.HTTPS_PROXY, bypass: 'localhost,*.localhost,127.0.0.1' }, args: [...ISOLATED, ...args] } : { args: [...ISOLATED, ...args] }, context = profile ? await chromium.launchPersistentContext(profile, how) : await (await chromium.launch(how)).newContext(), browser = context.browser() ?? context, base = `http://localhost:${port}/`; let page = await context.newPage();
  if (log) { page.on('console', (m) => console.error('[page]', m.text())); page.on('pageerror', (e) => console.error('[page]', e.message)); page.on('worker', (w) => w.on?.('console', (m) => console.error('[worker]', m.text()))); }
  // A document with nothing in it that really comes from the server: Chromium lets no page that a test has made up show frames of this computer
  const boot = async (page) => { await page.goto(base + 'LICENSES.txt'); await page.evaluate(async (name) => { const { start } = await import('/dist/node-in-a-tab.js'); document.body.replaceChildren(); globalThis.start = start; globalThis.runtime = await start({ name }); /* runs it to its end, and ends what it has left behind */ globalThis.go = async (o, limit = 30000) => { const p = await runtime.run(o); let out = ''; p.onOutput((s) => { out += s; }); const r = await Promise.race([p.ended, new Promise((ok) => setTimeout(() => ok({ code: 'time' }), limit))]); await p.force(); await new Promise((ok) => setTimeout(ok)); return { out, code: r.code }; }; }, name); };
  await boot(page);
  return { page, base, boot: () => boot(page), browser, visit: async (fn, arg) => { const p = await context.newPage(); try { await boot(p); return await p.evaluate(fn, arg); } finally { await p.close(); } }, write: (files) => page.evaluate(async (f) => { for (const k in f) await runtime.files.write(k, f[k]); }, files), run: (o, limit) => page.evaluate(([o, l]) => go(o, l), [o, limit]), close: async () => { await browser.close(); server.kill(); } };
};
