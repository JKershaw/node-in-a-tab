'use strict';
const { test, js } = require('./lib.cjs');
const v = 1;
// Others work on the same computer: the best of several rounds counts, and nothing else runs meanwhile.
const best = (name, limit, what, body) => test(name, { v, alone: true, time: 9000 }, async t => {
  const r = await t.node(js`const fs = require('fs'); let n = 0; fs.mkdirSync('d'); fs.writeFileSync('small', 'x'.repeat(1000)); const go = () => { ${body} }; let best = Infinity; const end = Date.now() + 2500; for (let k = 0; k < 40 && Date.now() < end; k++) { const s = performance.now(); for (let i = 0; i < 100; i++) go(); best = Math.min(best, (performance.now() - s) / 100) } console.log(best)`, { ms: 8000 });
  t.ok(r.code === 0 && +r.out >= 0, `measuring failed: ${r.out}`); t.ok(+r.out <= limit, `${what} takes ${(+r.out).toFixed(4)} ms, should be less than ${limit}`);
});
best('speed-of-reading', 0.05, 'reading a file of 1000 bytes', `fs.readFileSync('small')`);
best('speed-of-stat', 0.01, 'stat', `fs.statSync('small')`);
best('speed-of-creating', 0.1, 'creating a file', `fs.writeFileSync('d/' + n++, 'x')`);
test('speed-of-an-empty-program', { v, alone: true, time: 10000 }, async t => {
  await t.files({ 'empty.js': '' });
  const m = await t.eval(async folder => { let best = Infinity; const end = Date.now() + 6000; for (let round = 0; round < 4 && best > 100 && Date.now() < end; round++) { const l = []; for (let i = 0; i < 7; i++) { const s = performance.now(); await (await runtime.run({ command: 'node', args: ['empty.js'], folder })).ended; l.push(performance.now() - s); } best = Math.min(best, l.sort((a, b) => a - b)[3]); } return best; }, t.dir);
  t.ok(m <= 100, `an empty program is over after ${Math.round(m)} ms, should be 100`);
});
// The memory that the browser's processes have for themselves, as the system counts it
function memory() {
  const fs = require('fs'), up = new Map(); let sum = 0;
  for (const p of fs.readdirSync('/proc')) if (/^\d+$/.test(p)) try { up.set(+p, +fs.readFileSync(`/proc/${p}/stat`, 'latin1').replace(/^.*\) /s, '').split(' ')[1]); } catch {}
  for (const p of up.keys()) { let a = p; while (a > 1 && a !== process.pid) a = up.get(a); if (a !== process.pid || p === a) continue;
    try { if (fs.readFileSync(`/proc/${p}/cmdline`, 'latin1').includes('--type=renderer')) for (const m of fs.readFileSync(`/proc/${p}/smaps_rollup`, 'latin1').matchAll(/^Private_\w+:\s+(\d+) kB/gm)) sum += +m[1] / 1024; } catch {} }
  return sum;
}
test('memory-of-a-program', { v, alone: true, fresh: true, time: 18000 }, async t => {
  const n = 6, up = async () => { const p = await t.prog(`console.log('up'); setInterval(() => {}, 1e6)`); await p.until('up'); }; await up(); await t.sleep(1000); const a = memory(); t.ok(a > 0, 'the memory of the browser could not be read from /proc');
  for (let i = 0; i < n; i++) await up(); let each = Infinity; for (let i = 0; i < 8 && each > 20; i++) { await t.sleep(1000); each = Math.min(each, (memory() - a) / n); }
  t.ok(each <= 20, `a program that does nothing takes ${each.toFixed(1)} MB, should be 20`);
});
