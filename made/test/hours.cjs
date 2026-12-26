// node test/hours.cjs [minutes]: an answer that goes on longer than the browser lets a service worker live by itself (30 seconds without
// anything to do, five minutes for one answer). A line comes every 20 seconds, and none may be missing. Takes 7 minutes, so npm test leaves it out.
const { open } = require('../tools/tab.cjs'), minutes = +(process.argv[2] ?? 7);
(async () => {
  const t = await open(); await t.write({ '/home/demo/s.js': "require('http').createServer((q,s)=>{if(q.url!=='/ev'){s.setHeader('Content-Type','text/html');return s.end('<title>s</title>')}s.writeHead(200,{'Content-Type':'text/plain'});let n=0;const i=setInterval(()=>s.write(n+++'\\n'),20000);q.on('close',()=>{clearInterval(i);console.log('left after',n)})}).listen(3000)" });
  const address = await t.page.evaluate(async () => { const p = await runtime.run({ command: 'node', args: ['s.js'] }); globalThis.said = ''; p.onOutput((s) => { said += s; }); const x = await new Promise((ok) => runtime.onPort(ok)); const f = document.createElement('iframe'); f.src = x.address; document.body.append(f); return x.address; });
  await new Promise((r) => setTimeout(r, 2000)); const f = t.page.frames().find((x) => x.url() === address + '/');
  await f.evaluate(() => { globalThis.got = []; (async () => { try { const r = (await fetch('/ev')).body.getReader(); for (;;) { const { value, done } = await r.read(); if (done) break; got.push(new TextDecoder().decode(value).trim()); } got.push('end'); } catch (e) { got.push(String(e)); } })(); });
  await new Promise((r) => setTimeout(r, minutes * 60000)); const got = await f.evaluate(() => got), want = Array.from({ length: got.length }, (_, i) => String(i)); const good = got.length >= minutes * 3 - 1 && got.join() === want.join();
  console.log(good ? `yes: ${got.length} lines in ${minutes} minutes, none is missing` : `NO: ${got.join()} ${await t.page.evaluate(() => said)}`); await t.close(); process.exit(good ? 0 : 1);
})();
