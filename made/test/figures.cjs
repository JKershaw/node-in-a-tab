// Tries `figures()` and `pid`, in a real tab. node test/figures.cjs [part of a name]
// Only the whole Chromium tells how much memory there is in use, the small one for tests doesn't. SLOW=1 lets the browser take its time, as
// everywhere outside of tests: 10 to 60 seconds for each number
const assert = require('assert'), pw = require('playwright'), launch = pw.chromium.launch.bind(pw.chromium), slow = !!process.env.SLOW;
pw.chromium.launch = (o) => launch({ ...o, channel: 'chromium', args: [...o.args, ...slow ? [] : ['--enable-blink-features=ForceEagerMeasureMemory']] });
const { open } = require('../tools/tab.cjs'), only = process.argv[2] && new RegExp(process.argv[2]), checks = [], check = (name, fn) => checks.push([name, fn]), MB = 2 ** 20; let t;
const lasting = "setInterval(()=>{},99)";
// Asks until the number is between two others, in MB. When a program ends while the browser measures, that number may take a minute
const between = async (from, to) => { let r; for (const until = Date.now() + 150000; Date.now() < until;) { r = await t.page.evaluate(() => runtime.figures()); if (r.memory > from * MB && r.memory < to * MB) return r; await new Promise((ok) => setTimeout(ok, 300)); } assert.fail(`${Math.round(r.memory / MB)} MB, and not between ${from} and ${to}`); };

check('pid: what the program itself says, in a shell too, and in onPort', async () => {
  const r = await t.page.evaluate(async () => {
    const one = async (o) => { const p = await runtime.run(o), pid = p.pid; let out = ''; p.onOutput((s) => { out += s; }); const { code } = await p.ended; return { pid, out, code, same: p.pid === pid }; };
    const l = [await one({ command: 'node', args: ['-p', 'process.pid'] }), await one({ command: 'sh', args: ['-c', 'echo $$'] }), await one({ command: 'node', args: ['-p', 'process.pid'], size: { cols: 80, rows: 24 } })];
    const none = await one({ command: 'nothing-like-this' }); await runtime.files.write('/home/demo/plain', 'x'); const plain = await one({ command: '/home/demo/plain' }), next = await one({ command: 'node', args: ['-p', '1'] });
    const p = await runtime.run({ command: 'node', args: ['-e', "require('http').createServer((q,s)=>s.end('x')).listen(3456)"] }); let off; const port = await new Promise((ok) => { off = runtime.onPort((x) => { if (x.port === 3456) ok(x.program.pid); }); }); off(); await p.force();
    return { l, none, plain, next: next.pid, port: port === p.pid };
  });
  for (const x of r.l) { assert.equal(x.out.replace(/\x1b\[\d+m/g, '').trim(), String(x.pid)); assert.equal(x.code, 0); assert(x.same); }
  assert.equal(r.none.code, 127); assert.equal(r.plain.code, 126); const all = [...r.l, r.none, r.plain].map((x) => x.pid).concat(r.next); assert(all.every(Number.isInteger)); assert.equal(new Set(all).size, all.length); assert(r.port);
});
check('programs: who is alive, who started whom, since when, and threads aren\'t programs', async () => {
  const r = await t.page.evaluate(async (lasting) => {
    const from = Date.now(), before = (await runtime.figures()).programs, p = await runtime.run({ command: 'node', args: ['-e', `new (require('worker_threads').Worker)("${lasting}",{eval:true}).on('online',()=>{const c=require('child_process').spawn('sh',['-c','node -e "${lasting}" "a b"; true']);console.log('up')})`] });
    await new Promise((ok) => { p.onOutput((s) => { if (s.includes('up')) ok(); }); }); await new Promise((ok) => setTimeout(ok, 900));
    const { programs } = await runtime.figures(), to = Date.now(); await p.force(); await new Promise((ok) => setTimeout(ok, 100)); return { from, to, before, programs, pid: p.pid, after: (await runtime.figures()).programs };
  }, lasting);
  assert.deepEqual(r.before, []); assert.deepEqual(r.after, []); assert.equal(r.programs.length, 3, JSON.stringify(r.programs)); const [a, b, c] = r.programs;
  assert.deepEqual(Object.keys(a), ['pid', 'parent', 'command', 'folder', 'since']); assert.deepEqual([a.pid, a.parent, b.parent, c.parent], [r.pid, null, a.pid, b.pid]); assert.match(a.command, /^node -e new /); assert.match(b.command, /^sh -c node -e /); assert.equal(c.command, `node -e ${lasting} a b`);
  assert(r.from <= a.since && a.since <= b.since && b.since <= c.since && c.since <= r.to);
});
check('programs: in which folder each was started, also after a cd in a shell', async () => {
  const r = await t.page.evaluate(async (lasting) => {
    await runtime.files.makeFolder('/home/demo/shop'); const p = await runtime.run({ command: 'sh', args: ['-c', `cd shop && node -e "${lasting}"; true`], folder: '/home/demo' }), q = await runtime.run({ command: 'node', args: ['-e', lasting] });
    await new Promise((ok) => setTimeout(ok, 900)); const { programs } = await runtime.figures(); await p.force(); await q.force(); return programs.map((x) => [x.command.split(' ')[0], x.folder]);
  }, lasting);
  assert.deepEqual(r.sort(), [['node', '/home/demo'], ['node', '/home/demo/shop'], ['sh', '/home/demo']]);
});
check('memory: files count once, however many programs there are, and what a program holds counts', async () => {
  const idle = await between(15, 100), base = idle.memory / MB; console.log('   idle', Math.round(base), 'MB of', Math.round(idle.most / MB)); assert(idle.most > idle.memory);
  await t.page.evaluate(async (lasting) => { globalThis.l = []; for (let i = 0; i < 4; i++) l.push(await runtime.run({ command: 'node', args: ['-e', lasting] })); await runtime.files.write('/home/demo/big', new Uint8Array(300 << 20).fill(1)); }, lasting);
  // 4 programs are four times 4 MB and more of their own, so this number is from after they began
  const files = (await between(base + 330, base + 450)).memory / MB; console.log('   300 MB in a file, 4 programs:', Math.round(files), 'MB');
  await t.page.evaluate(async (lasting) => { l.push(await runtime.run({ command: 'node', args: ['-e', `globalThis.b=Buffer.alloc(200<<20,1);${lasting}`] })); }, lasting);
  const held = (await between(files + 195, files + 260)).memory / MB; console.log('   and one that holds 200 MB:', Math.round(held), 'MB');
  await t.page.evaluate(async () => { for (const p of l) await p.force(); await runtime.files.remove('/home/demo/big'); });
});
check('memory: with a shell that sleeps it takes a minute, and what others hold counts from the second number on', async () => {
  const r = await t.page.evaluate(async (lasting) => {
    await runtime.stop(); globalThis.runtime = await start({ name: 'demo' }); const p = await runtime.run({ command: 'shell', size: { cols: 80, rows: 24 } }), q = await runtime.run({ command: 'node', args: ['-e', `globalThis.b=Buffer.alloc(200<<20,1);${lasting}`] }), at = performance.now(), l = [(await runtime.figures()).memory];
    while (performance.now() - at < 150000 && !(l.at(-1) > 200 << 20)) { await new Promise((ok) => setTimeout(ok, 500)); const { memory } = await runtime.figures(); if (memory !== l.at(-1)) l.push(memory); } await p.force(); await q.force(); return { l, after: performance.now() - at };
  }, lasting);
  console.log('  ', r.l.map((n) => n && Math.round(n / MB)).join(', '), 'MB,', Math.round(r.after / 1000), 's'); assert.equal(r.l[0], null); assert(r.l.at(-1) > 225 * MB && r.l.at(-1) < 270 * MB);
});
check('less than 50 ms with 40,000 files, while npm unpacks, and while the home folder is saved', async () => {
  const r = await t.page.evaluate(async () => {
    const ask = async (until) => { const l = []; let over = false; until?.then(() => { over = true; }); for (let i = 0; until ? !over : i < 200; i++) { const at = performance.now(); await runtime.figures(); l.push(performance.now() - at); await new Promise((ok) => setTimeout(ok, 3)); } l.sort((a, b) => a - b); return { times: l.length, usual: l[l.length >> 1], longest: l.at(-1) }; };
    const none = await ask(); await go({ command: 'node', args: ['-e', "const fs=require('fs');for(let i=0;i<40000;i++){if(i%200===0)fs.mkdirSync('many/'+i/200,{recursive:true});fs.writeFileSync('many/'+Math.floor(i/200)+'/'+i,'x'.repeat(500))}"] }, 60000);
    const many = await ask(), saving = await ask(runtime.save()), npm = await ask(go({ command: 'npm', args: ['--version'] }, 60000)); await runtime.files.remove('/home/demo/many'); return { none, many, saving, npm };
  }); for (const k in r) console.log('  ', k, r[k].times, 'times, usually', r[k].usual.toFixed(1), 'ms, at most', r[k].longest.toFixed(1), 'ms'); for (const k in r) assert(r[k].longest < 50, k);
});
check('without a frame for the kernel only our own workers count, and not those of the page', async () => {
  const r = await t.page.evaluate(async (ms) => {
    await runtime.stop(); const no = await runtime.figures().catch((e) => e.code), w = new Worker(URL.createObjectURL(new Blob(['self.a=new Uint8Array(400<<20).fill(1);setInterval(()=>{},99)']))), append = Element.prototype.append;
    Element.prototype.append = function (...x) { if (x[0]?.src?.includes('?kernel')) x[0].allow = "cross-origin-isolated 'none'"; return append.apply(this, x); }; globalThis.runtime = await start({ name: 'demo' }); Element.prototype.append = append;
    const inFrame = !!document.querySelector('iframe[title=Node]'); await new Promise((ok) => setTimeout(ok, ms)); await runtime.figures(); await new Promise((ok) => setTimeout(ok, ms)); const f = await runtime.figures(); w.terminate(); return { no, inFrame, f };
  }, slow ? 21000 : 1000); console.log('  ', Math.round(r.f.memory / MB), 'MB'); assert.equal(r.no, 'ESRCH'); assert.equal(r.inFrame, false); assert(r.f.memory > 10 * MB && r.f.memory < 100 * MB);
});

(async () => {
  t = await open(); let bad = 0; const mine = checks.filter(([n]) => !only || only.test(n));
  for (const [name, fn] of mine) { try { await fn(); console.log('ok  ', name); } catch (e) { bad++; console.log('BAD ', name, '\n', e.message); } }
  await t.close(); console.log(`${mine.length - bad} of ${mine.length}`); process.exit(bad ? 1 : 0);
})();
