// Saving while programs change the same folders at the same moment, which is how it always is: node test/save-busy.mjs [SECONDS].
// Whatever is saved has to be something that can be brought back, also if the tab is closed right after it.
import { Worker, isMainThread, workerData } from 'node:worker_threads';
import { spawnSync } from 'node:child_process';
import { createMemory } from '../src/memory.js';
import { makeSystem } from '../src/files.js';
import { makeSaving } from '../src/save.js';

const HOME = '/home/me', PROGRAMS = 3;
if (!isMainThread) {
  // Files, folders and links come and go under the same names and in each other's places, as with git, npm and every editor that
  // writes a new file and renames it
  const { sab, slot } = workerData, sys = makeSystem(sab, slot, slot + 1, () => { process.exit(0); }), box = (n) => `${HOME}/p${slot % 2}/${n}`;
  const quiet = (f) => { try { f(); } catch (e) { if (!e?.code) throw e; } };
  for (let i = 0; ; i++) {
    const a = box('a' + i % 5), b = box('b' + i % 3);
    quiet(() => sys.writeFile(a, new Uint8Array(i % 7 * 50))); quiet(() => sys.unlink(a)); quiet(() => sys.mkdir(a, 0o755)); quiet(() => sys.writeFile(`${a}/HEAD`, new Uint8Array(20)));
    quiet(() => sys.symlink('x', `${a}/l`)); quiet(() => sys.rename(a, b)); quiet(() => sys.removeAll(i % 2 ? b : a)); quiet(() => sys.unlink(b));
  }
}
// A save that never ends holds up everything, this test as well. So it runs in a process of its own
if (process.argv[3] !== 'here') { const s = +process.argv[2] || 10, r = spawnSync(process.execPath, [import.meta.filename, s, 'here'], { stdio: 'inherit', timeout: (s + 20) * 1000 }); if (r.error) console.log('save-busy: NOT good, a save did not come to an end'); process.exit(r.status ?? 1); }
const make = () => { const sys = makeSystem(createMemory(), 0, 1, () => {}); sys.format(); sys.mkdirs(HOME, 0o755); return { sys, saving: makeSaving(sys) }; };
const o = make(), kept = new Map(), until = Date.now() + (+process.argv[2] || 10) * 1000, bad = new Map(); let saves = 0, aparts = 0;
// Folders that come and go are named as well, others each time. `b` is a folder at one moment and gone at the next
const HOW = [[], [['p0']], [['p0/a1', 'p1/b0', 'p1/a3']], [['p1/b1'], ['p0', 'p1/a2']], [['p0/a1', 'p1/b0', 'p1/a3']]];
const save = async () => { const r = await o.saving.save(HOME, ...HOW[(saves >> 2) % HOW.length]), { fresh } = r, pieces = [r, ...r.apart].flatMap((x) => x.pieces); aparts += r.apart.length; for (const { number, blob } of fresh) kept.set(number, blob); const here = new Set(pieces); for (const k of kept.keys()) if (!here.has(k)) kept.delete(k); saves++; const one = (l) => new Blob(l.map((n) => kept.get(n))); return [one(r.pieces), r.apart.map((a) => ({ folder: a.folder, blob: one(a.pieces) }))]; };
const tryIt = async (blob) => { try { await make().saving.restore(HOME, ...blob); } catch (e) { bad.set(e.message, (bad.get(e.message) ?? 0) + 1); } };
o.sys.mkdir(`${HOME}/p0`, 0o755); o.sys.mkdir(`${HOME}/p1`, 0o755);
const workers = []; for (let s = 1; s <= PROGRAMS; s++) { o.sys.openSlot(s, s + 1, 0, HOME, 0o22, 0); workers.push(new Worker(new URL(import.meta.url), { workerData: { sab: o.sys.m.H.buffer, slot: s } })); }
for (const w of workers) w.on('error', (e) => { console.error(e); process.exitCode = 1; });
let failed; while (Date.now() < until && !failed) { let blob; try { blob = await save(); } catch (e) { failed = e; break; } if (saves % 5 === 0) await tryIt(blob); else await new Promise((ok) => { setTimeout(ok); }); }
for (const w of workers) await w.terminate();
for (const [why, n] of bad) console.log(`${n} times: ${why}`); if (failed) console.log('save failed:', failed);
if (failed || bad.size) { console.log(`save-busy: NOT good, after ${saves} saves`); process.exit(1); }
console.log(`save-busy: ${saves} saves while ${PROGRAMS} programs were at work, ${aparts} folders kept apart, and all that were tried came back`); process.exit(0);
