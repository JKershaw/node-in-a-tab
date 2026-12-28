// Saving and bringing back, tried with thousands of random changes in plain Node: node test/save.mjs [SEED]. What comes back has
// to be the same tree, from the pieces of any save, also when a restored one goes on being changed and saved.
import { createMemory } from '../src/memory.js';
import { makeSystem, toText, S_IFMT, S_IFDIR, S_IFLNK } from '../src/files.js';
import { makeSaving } from '../src/save.js';
import assert from 'node:assert';

let seed = +(process.argv[2] ?? 7); const random = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return Math.floor(seed / 0x7fffffff * n) % n; };
const HOME = '/home/me', make = () => { const sys = makeSystem(createMemory(), 0, 1, () => {}); sys.format(); sys.mkdirs(HOME, 0o755); return { sys, saving: makeSaving(sys), kept: new Map() }; };
const save = async (o) => { const { pieces, fresh } = await o.saving.save(HOME, [], ['.system']); for (const { number, blob } of fresh) o.kept.set(number, blob); return { list: pieces.map((n) => o.kept.get(n)), fresh: fresh.length }; };
const restore = async (list) => { const o = make(), one = new Blob(list), found = await o.saving.restore(HOME, one, [], ['.system']); for (const { number, from, to } of found.pieces) o.kept.set(number, one.slice(from, to)); return o; };
const sum = (b) => { let h = 0; for (let i = 0; i < b.length; i += 97) h = Math.imul(h ^ b[i], 16777619); return `${b.length}:${h}`; };
const tree = ({ sys }) => { const l = [], inodes = new Map(), walk = (p) => { for (const [n] of sys.readdir(p)) { const name = toText(n), q = `${p}/${name}`; if (q === `${HOME}/.system`) continue; const s = sys.stat(q, false), t = s.mode & S_IFMT; const many = t !== S_IFDIR && t !== S_IFLNK && s.nlink > 1; if (many && !inodes.has(s.ino)) inodes.set(s.ino, inodes.size); l.push([q, s.mode.toString(8), Math.round(s.mtime), t === S_IFDIR ? 'd' : t === S_IFLNK ? `-> ${toText(sys.readlink(q))}` : `${s.nlink} ${many ? inodes.get(s.ino) : '-'} ${sum(sys.readFile(q))}`].join(' ')); if (t === S_IFDIR) walk(q); } }; walk(HOME); return l; };
const every = ({ sys }) => { const d = [HOME], f = [], walk = (p) => { for (const [n] of sys.readdir(p)) { const q = `${p}/${toText(n)}`; if (q === `${HOME}/.system`) continue; const t = sys.stat(q, false).mode & S_IFMT; if (t === S_IFDIR) { d.push(q); walk(q); } else f.push([q, t]); } }; walk(HOME); return { d, f }; };
const bytes = () => { const n = [0, 10, 300, 5000, 70000, 700000, 3000000][random(random(8) ? 5 : 7)], b = new Uint8Array(n); for (let i = 0; i < n; i += 97) b[i] = random(256); return b; };
let number = 0;
function change(o) {
  const { sys } = o, { d, f } = every(o), dir = d[random(d.length)], file = f[random(f.length || 1)]?.[0], name = () => `${dir}/${['a', 'ü', 'long name '][random(3)]}${++number}`; const inside = (a, b) => b === a || b.startsWith(a + '/');
  switch (random(14)) {
    case 0: case 1: sys.mkdir(name(), 0o755); break; case 2: case 3: case 4: case 5: sys.writeFile(name(), bytes()); break;
    case 6: case 7: if (file && (f.find(([p]) => p === file)[1] & S_IFMT) !== S_IFLNK) { const fd = sys.open(file, 1 | (random(2) ? 0o2000 : 0o1000)); try { sys.write(fd, bytes()); } finally { sys.close(fd); } } break;
    case 8: if (file) sys.unlink(file); break; case 9: { const x = d[random(d.length)]; if (x !== HOME && random(3) === 0) sys.removeAll(x); break; }
    case 10: { const x = random(2) && file ? file : d[random(d.length)]; if (x !== HOME && !inside(x, dir)) sys.rename(x, name()); break; }
    case 11: if (file) sys.link(file, name()); break; case 12: sys.symlink(['a', '../b', '/tmp'][random(3)], name()); break;
    case 13: if (file && random(2)) { sys.chmod(file, [0o755, 0o644, 0o444][random(3)]); } else if (file) sys.utimes(file, 1000, 1e12 + number, false); sys.mkdirs(`${HOME}/.system/x`, 0o755); sys.writeFile(`${HOME}/.system/x/${random(5)}`, bytes()); break;
  }
}
let o = make(), rounds = 0, most = 0;
for (let i = 0; i < 260; i++) {
  for (let n = random(random(6) ? 4 : 60); n >= 0; n--) try { change(o); } catch (e) { if (!e?.code) throw e; /* a link that leads nowhere, or a name that is taken */ }
  const { list, fresh } = await save(o), again = await save(o); assert.equal(again.fresh, 0); assert.ok(again.list.length === list.length && again.list.every((b, k) => b === list[k])); most = Math.max(most, list.length); void fresh;
  if (i % 3 === 0) { const back = await restore(list); { const a = tree(back), b = tree(o), A = new Set(a), B = new Set(b); assert.equal([...a.filter((x) => !B.has(x)).map((x) => `back: ${x}`), ...b.filter((x) => !A.has(x)).map((x) => `was:  ${x}`)].join('\n'), '', `round ${i}`); } const s = await save(back); assert.equal(s.fresh, 0, 'nothing has changed since'); rounds++; if (random(3) === 0) o = back; }
}
console.log(`save: ${rounds} times back, ${number} things made, up to ${most} pieces, all the same`);
