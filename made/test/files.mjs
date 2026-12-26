// The files, in Node alone: against a simple model, with errors in the middle of changes, and how quick they are.
import { createMemory, Errno } from '../src/memory.js';
import { makeSystem } from '../src/files.js';
import assert from 'node:assert';
const sab = createMemory(), s = makeSystem(sab, 0, 1, () => {}); s.format();
const t = (x) => new TextEncoder().encode(x), d = (b) => new TextDecoder().decode(b), code = (f) => { try { f(); } catch (e) { return e.code ?? String(e.stack); } };
s.writeFile('/tmp/a', t('hello')); assert.equal(d(s.readFile('/tmp/a')), 'hello');
s.link('/tmp/a', '/tmp/b'); s.symlink('b', '/tmp/c'); assert.equal(d(s.readFile('/tmp/c')), 'hello'); assert.equal(s.stat('/tmp/a').nlink, 2);
s.rename('/tmp/a', '/tmp/d'); assert.equal(code(() => s.stat('/tmp/a')), 'ENOENT'); assert.equal(s.stat('/tmp/b').nlink, 2);
s.unlink('/tmp/b'); assert.equal(code(() => s.readFile('/tmp/c')), 'ENOENT'); assert.equal(s.realpath('/tmp/./../tmp/d'), '/tmp/d');
s.mkdirs('/x/y/z'); assert.equal(code(() => s.rmdir('/x')), 'ENOTEMPTY'); assert.equal(code(() => s.rename('/x', '/x/y/q')), 'EINVAL'); assert.equal(s.stat('/x').nlink, 3);
const fd = s.open('/tmp/d', 0); s.unlink('/tmp/d'); const b = new Uint8Array(9); assert.equal(s.read(fd, b, 0, 9), 5); s.close(fd);
s.removeAll('/x'); s.unlink('/tmp/c');
// against a model
const base = s.m.available(), model = new Map(), rnd = (n) => Math.floor(Math.random() * n);
for (let i = 0; i < 30000; i++) {
  const p = '/tmp/m' + rnd(300), k = rnd(10);
  if (i % 7 === 0) assert.equal(code(() => s.mkdir('/tmp/' + 'n'.repeat(300))), 'ENAMETOOLONG'); if (i % 11 === 0) assert.equal(code(() => s.m.tx(() => { s.writeFile('/tmp/undone', new Uint8Array(rnd(9000)).fill(255)); s.mkdir('/tmp/undone2'); throw new Errno('EIO'); })), 'EIO');
  if (k < 4) { const v = new Uint8Array(rnd(5) ? rnd(3000) : rnd(200000)).fill(rnd(256)); s.writeFile(p, v); model.set(p, v); } else if (k < 6) { const old = model.get(p); if (old) { const fd = s.open(p, 1 | 0o2000); const add = new Uint8Array(rnd(5000)).fill(7); s.write(fd, add); s.close(fd); const n = new Uint8Array(old.length + add.length); n.set(old); n.set(add, old.length); model.set(p, n); } } else if (k < 7) { if (model.delete(p)) s.unlink(p); } else if (k < 8) { const q = '/tmp/m' + rnd(300); if (model.has(p) && p !== q) { s.rename(p, q); model.set(q, model.get(p)); model.delete(p); } } else if (k < 9) { const v = model.get(p); if (v) { const n = rnd(9000), fd = s.open(p, 2); s.truncate(fd, n); s.close(fd); const w = new Uint8Array(n); w.set(v.subarray(0, n)); model.set(p, w); } } else if (model.has(p)) assert.deepEqual(Buffer.from(s.readFile(p)), Buffer.from(model.get(p)));
}
for (const [p, v] of model) { assert.ok(Buffer.from(s.readFile(p)).equals(Buffer.from(v))); s.unlink(p); }
assert.equal(s.readdir('/tmp').length, 0); console.log('model: same. lost blocks:', base - s.m.available(), 'bytes, memory', sab.byteLength >> 20, 'MB');
// pipes
const [r, w] = s.pipe(); let n = 0; const big = new Uint8Array(50000).fill(3); for (let i = 0; i < 100; i++) { const k = s.write(w, big); if (k > 0) n += k; const g = s.read(r, big, 0, 30000); n -= g > 0 ? g : 0; } s.close(w); for (let g; (g = s.read(r, big, 0, 50000)) > 0;) n -= g; assert.equal(n, 0); s.close(r);
// speed
const time = (n, f) => { for (let i = 0; i < 2000; i++) f(i % n); const t0 = performance.now(); for (let i = 0; i < n; i++) f(i); return ((performance.now() - t0) / n * 1000).toFixed(2) + ' us'; };
s.mkdirs('/home/me/p/node_modules/x/lib'); s.writeFile('/home/me/p/node_modules/x/lib/i.js', new Uint8Array(2000).fill(65));
console.log('read 2 KB', time(1e5, () => s.readFile('/home/me/p/node_modules/x/lib/i.js')), ' stat', time(1e5, () => s.stat('/home/me/p/node_modules/x/lib/i.js')), ' create', time(20000, (i) => s.writeFile('/tmp/n' + i, big.subarray(0, 100))));
// used up
let mb = 0; const huge = new Uint8Array(32 << 20); const why = code(() => { for (;;) { s.writeFile('/tmp/h' + mb, huge); mb += 32; } }); console.log('full after', mb, 'MB:', why); s.unlink('/tmp/h0'); s.writeFile('/tmp/again', huge.subarray(0, 20 << 20));
// somebody who is ended while holding the lock, in the middle of a change: a real worker, that is terminated there
{
  const { Worker } = await import('node:worker_threads');
  const sab = createMemory(), k = makeSystem(sab, 0, 1, () => {}); k.format(); k.openSlot(1, 50, 0, '/tmp', 0o22, 0);
  const p = makeSystem(sab, 1, 50, () => { throw new Error('dead'); }); p.writeFile('/tmp/a', t('old'));
  const free = k.m.available(), names = () => k.readdir('/tmp').map((x) => d(x[0])).join(), flag = new Int32Array(new SharedArrayBuffer(4));
  const w = new Worker(`const { workerData: { sab, flag, dir } } = require('worker_threads'); import(dir + '/files.js').then(({ makeSystem }) => { const p = makeSystem(sab, 1, 50, () => {}); p.m.tx(() => { p.m.set(7, 12345); p.m.alloc(5000); Atomics.store(flag, 0, 1); Atomics.notify(flag, 0); Atomics.wait(flag, 0, 1); }); });`, { eval: true, workerData: { sab, flag, dir: new URL('../src', import.meta.url).href } });
  await Atomics.waitAsync(flag, 0, 0).value; await w.terminate();   // the root is gone, a block is taken, and it holds the lock
  Atomics.store(k.m.H, 64 + 16 + 1, 2);                               // its slot says that it has ended
  assert.equal(names(), 'a'); assert.equal(d(k.readFile('/tmp/a')), 'old'); assert.equal(k.m.available(), free);
  assert.throws(() => p.writeFile('/tmp/b', t('x')), /dead/); assert.equal(names(), 'a'); console.log('ended in the middle: undone, and it changes nothing any more');
}
