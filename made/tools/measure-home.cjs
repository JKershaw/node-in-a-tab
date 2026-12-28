// npm run measure-home: the numbers of version 4. A home folder that is saved into the browser's own storage and comes back in a
// tab that is loaded anew, and how long saving takes after one small file has changed, also with all else kept apart. MB and FILES say how large it is.
const fs = require('fs'), os = require('os'), path = require('path'), { open } = require('./tab.cjs');
const MB = +(process.env.MB || 200), FILES = +(process.env.FILES || 20000);
(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'niat-home-')), t = await open({ profile });
  try {
    const before = await t.page.evaluate(async ([MB, FILES]) => {
      const db = await new Promise((ok, no) => { const q = indexedDB.open('measure', 1); q.onupgradeneeded = () => q.result.createObjectStore('p'); q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error); });
      const store = (pieces) => new Promise((ok, no) => { const t = db.transaction('p', 'readwrite', { durability: 'relaxed' }), s = t.objectStore('p'); s.clear(); pieces.forEach((p, i) => s.put(p, i)); t.oncomplete = ok; t.onerror = () => no(t.error); });
      const median = (l) => l.sort((a, b) => a - b)[l.length >> 1], small = async (how) => { const l = []; for (let i = 0; i < 41; i++) { await runtime.files.write('/home/demo/note.txt', `change ${i}`); const t0 = performance.now(); await runtime.save(how); l.push(performance.now() - t0); } return median(l); };
      await runtime.save(); const empty = await small();
      const made = await go({ command: 'node', args: ['-e', `const fs = require('fs'), c = require('crypto'); let s = c.randomBytes(1 << 20); const size = Math.floor(${MB} * 1048576 / ${FILES}); for (let i = 0; i < ${FILES}; i++) { const d = 'p/m' + (i % 700) + '/lib'; if (i < 700) fs.mkdirSync(d, { recursive: true }); const at = (i * 7919) % (s.length - size); fs.writeFileSync(d + '/f' + i + '.js', s.subarray(at, at + size)); }`] }, 100000); if (made.code !== 0) throw new Error(made.out);
      let t0 = performance.now(); const { pieces } = await runtime.save(), first = performance.now() - t0; const full = await small(); t0 = performance.now(); await runtime.save({ apart: ['p'] }); const move = performance.now() - t0, apart = await small({ apart: ['p'] }); await runtime.save(); await store((await runtime.save()).pieces); db.close(); return { empty, first, full, move, apart, pieces: pieces.length, size: pieces.reduce((n, p) => n + p.size, 0) };
    }, [MB, FILES]);
    await t.page.close(); const back = [];
    for (let i = 0; i < 3; i++) back.push(await t.visit(async () => {
      const t0 = performance.now(), db = await new Promise((ok) => { const q = indexedDB.open('measure', 1); q.onsuccess = () => ok(q.result); }), pieces = await new Promise((ok) => { const q = db.transaction('p').objectStore('p').getAll(); q.onsuccess = () => ok(q.result); }); db.close();
      await runtime.restore({ pieces }); const ms = performance.now() - t0, r = await go({ command: 'node', args: ['-p', "const fs=require('fs');fs.readdirSync('p',{recursive:true}).length+' '+fs.readFileSync('note.txt','utf8')"] }); const t1 = performance.now(), again = (await runtime.save()).pieces; return { ms, there: r.out.trim(), same: again.every((p, i) => pieces.includes(p)), save: performance.now() - t1 };
    }));
    const ms = (n) => `${n.toFixed(n < 10 ? 1 : 0)} ms`;
    console.log([`A home folder of ${MB} MB in ${FILES} files, in ${before.pieces} pieces: comes back in ${back.map((b) => ms(b.ms)).join(', ')} (wanted: 3 seconds). What came back: ${back[0].there}. Pieces kept as they were: ${back.every((b) => b.same)}`, `Saving after a change to one small file: ${ms(before.full)} there, and ${ms(before.empty)} in an empty one (wanted: no longer). The first save of all: ${ms(before.first)}`, `With those ${MB} MB kept apart: ${ms(before.apart)} (wanted: no longer than in an empty one). The save that moved them apart: ${ms(before.move)}`].join('\n'));
  } finally { await t.close(); fs.rmSync(profile, { recursive: true, force: true }); }
})();
