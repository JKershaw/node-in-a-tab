// Folders that are kept apart, and what is left out, in plain Node: node test/apart.mjs [SEED]. First each line of files.md by
// itself, and then thousands of random changes, with other folders named each time.
import { createMemory } from '../src/memory.js';
import { makeSystem, toText, S_IFMT, S_IFDIR, S_IFLNK, S_IFREG } from '../src/files.js';
import { makeSaving } from '../src/save.js';
import assert from 'node:assert';

let seed = +(process.argv[2] ?? 7); const random = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return Math.floor(seed / 0x7fffffff * n) % n; }, one = (l) => l[random(l.length)];
const HOME = '/home/me', make = () => { const sys = makeSystem(createMemory(), 0, 1, () => {}); sys.format(); sys.mkdirs(HOME, 0o755); return { sys, saving: makeSaving(sys), kept: new Map() }; };
const save = async (o, { apart, without } = {}) => { const r = await o.saving.save(HOME, apart, without); for (const { number, blob } of r.fresh) o.kept.set(number, blob); const blobs = (l) => l.map((n) => o.kept.get(n)); return { pieces: blobs(r.pieces), apart: r.apart.map((a) => ({ folder: a.folder, pieces: blobs(a.pieces) })), fresh: r.fresh.map((f) => f.blob) }; };
const restore = async ({ pieces, apart = [], without }, o = make()) => { const all = [new Blob(pieces), ...apart.map((a) => new Blob(a.pieces))], found = await o.saving.restore(HOME, all[0], apart.map((a, i) => ({ folder: a.folder, blob: all[i + 1] })), without); [found, ...found.apart].forEach(({ pieces: l }, i) => { for (const { number, from, to } of l) o.kept.set(number, all[i].slice(from, to)); }); return o; };
const sum = (b) => { let h = 0; for (let i = 0; i < b.length; i += 97) h = Math.imul(h ^ b[i], 16777619); return `${b.length}:${h}`; };
const kind = (s) => s.mode & S_IFMT, inside = (a, b) => a === b || a.startsWith(b + '/');
// All in a folder but what is named, with each file that has two names in it. Names outside don't count
function tree({ sys }, root = '', not = []) {
  const l = [], seen = new Map(), walk = (p) => { for (const [n] of sys.readdir(`${HOME}/${p}`)) { const q = p ? `${p}/${toText(n)}` : toText(n); if (not.includes(q)) continue; const s = sys.stat(`${HOME}/${q}`, false), t = kind(s); if (t === S_IFREG) { if (!seen.has(s.ino)) seen.set(s.ino, q); } l.push([q, s.mode.toString(8), Math.round(s.mtime), t === S_IFDIR ? 'd' : t === S_IFLNK ? `-> ${toText(sys.readlink(`${HOME}/${q}`))}` : `${seen.get(s.ino)} ${sum(sys.readFile(`${HOME}/${q}`))}`].join(' ')); if (t === S_IFDIR) walk(q); } }; walk(root); return l.join('\n');
}
// What stands in pieces, also what has been replaced since: the lists of folders, and the contents of files
async function inPieces(pieces) { const names = new Set(), contents = []; for (const p of pieces) { const b = Buffer.from(await p.arrayBuffer()), j = b.readUInt32LE(4), json = JSON.parse(b.subarray(16, 16 + j)); for (const f of json.folders ?? []) for (const [n] of f[3]) names.add(n); let d = 16 + j; for (const [, size] of json.files ?? []) { contents.push(b.subarray(d, d + size)); d += size; } } return { names, contents, text: Buffer.concat(contents).toString('latin1') }; }
const equal = (a, b, why = '') => { const A = a.split('\n'), B = b.split('\n'); assert.equal([...A.filter((x) => !B.includes(x)).map((x) => `back: ${x}`), ...B.filter((x) => !A.includes(x)).map((x) => `was:  ${x}`)].slice(0, 12).join('\n'), '', why); };
const text = (o, path, s) => { o.sys.mkdirs(`${HOME}/${path}`.replace(/\/[^/]*$/, ''), 0o755); o.sys.writeFile(`${HOME}/${path}`, typeof s === 'string' ? Buffer.from(s) : s); };
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]), there = (o, p) => o.sys.exists(`${HOME}/${p}`), fails = (p, code = 'EINVAL') => assert.rejects(p, { code });
const NM = 'project/node_modules', MB = 1 << 20;
const example = () => { const o = make(); for (let i = 0; i < 60; i++) text(o, `${NM}/m${i}/PACKED${i}`, `INSIDE${i} `.repeat(300)); for (let i = 0; i < 60; i++) text(o, `project/src/s${i}`, `OWN${i} `.repeat(300)); text(o, 'project/big', new Uint8Array(1.5 * MB).fill(5)); text(o, `${NM}/m1/large`, new Uint8Array(1.2 * MB).fill(6)); text(o, 'cache/x', 'CACHED'); text(o, 'project/own/k', 'KEPT'); text(o, 'z/node_modules/q', 'OTHER'); return o; };

const checks = {
  async 'pieces has nothing of what is apart, and apart is in the order in which it was named'() {
    const o = example(), r = await save(o, { apart: ['z/node_modules', NM, 'nowhere/x'], without: ['cache'] }); assert.deepEqual(r.apart.map((a) => a.folder), ['z/node_modules', NM]);
    const p = await inPieces(r.pieces); assert.ok(!/INSIDE|OTHER|CACHED/.test(p.text)); assert.ok(![...p.names].some((n) => /PACKED|node_modules|cache|^m\d/.test(n)));
    for (const a of r.apart) assert.ok(!/OWN|CACHED/.test((await inPieces(a.pieces)).text)); assert.match((await inPieces(r.apart[1].pieces)).text, /INSIDE59/);
  },
  async 'nor what it was earlier, when a folder is named later on'() {
    const o = example(); await save(o); text(o, `${NM}/m3/PACKED3`, 'INSIDE changed'); await save(o); o.sys.unlink(`${HOME}/${NM}/m4/PACKED4`); await save(o); text(o, 'project/more', 'x'); await save(o);
    for (const o2 of [o, await restore(await save(o))]) { const p = await inPieces((await save(o2, { apart: [NM], without: ['cache'] })).pieces); assert.ok(!/INSIDE|CACHED/.test(p.text)); assert.deepEqual([...p.names].filter((n) => /PACKED|cache|^m\d/.test(n)), []); }
    const lone = make(); text(lone, 'a/f', 'F'); text(lone, 'a/node_modules/f', 'INSIDE'); for (let i = 0; i < 3000; i++) text(lone, `a/k${i}/f`, ''); await save(lone); text(lone, 'a/g', 'G'); await save(lone); assert.ok(!(await inPieces((await save(lone, { apart: ['a/node_modules'] })).pieces)).names.has('node_modules'));
  },
  async 'a change on one side makes nothing anew on the other'() {
    const o = example(), how = { apart: [NM] }, a = await save(o, how); text(o, `${NM}/m5/new`, 'n'); text(o, `${NM}/top`, 'n'); o.sys.removeAll(`${HOME}/${NM}/m6`); const b = await save(o, how); assert.ok(same(a.pieces, b.pieces)); assert.ok(!same(a.apart[0].pieces, b.apart[0].pieces));
    text(o, 'project/src/s1', 'y'); text(o, 'project/n', 'y'); const c = await save(o, how); assert.ok(same(b.apart[0].pieces, c.apart[0].pieces)); assert.ok(!same(b.pieces, c.pieces)); const d = await save(o, how); assert.equal(d.fresh.length, 0); assert.ok(same(c.pieces, d.pieces) && same(c.apart[0].pieces, d.apart[0].pieces));
  },
  async 'when something else is named, only what has to move is made anew, and no large file outside'() {
    const o = example(), large = (l) => l.filter((b) => b.size > 1.4 * MB), a = await save(o), big = large(a.pieces); assert.equal(big.length, 1);
    for (const how of [{ apart: [NM] }, {}, { without: [NM] }, { apart: [NM, 'cache'] }, { apart: ['z'] }, {}]) { const r = await save(o, how); assert.ok(r.pieces.includes(big[0]), JSON.stringify(how)); assert.ok(!r.fresh.some((b) => b.size > 1.4 * MB)); }
    const one = await save(o, { apart: [NM, 'z'] }), two = await save(o, { apart: ['z', NM] }); assert.equal(two.fresh.length, 0); assert.ok(same(one.apart[0].pieces, two.apart[1].pieces)); const three = await save(o, { apart: [NM] }); assert.ok(same(one.apart[0].pieces, three.apart[0].pieces)); assert.ok(three.fresh.reduce((n, b) => n + b.size, 0) < 10000);
  },
  async 'paths: what counts as not named, and what fails'() {
    const o = example(); o.sys.symlink('/tmp', `${HOME}/out`); o.sys.symlink('project', `${HOME}/link`); o.sys.symlink('cache', `${HOME}/tocache`); const a = await save(o);
    for (const bad of ['/home/me/project', '/x', '..', '../x', 'project/../../x', 'out/x', '', '.', 'project/..', 5]) for (const which of ['apart', 'without']) await fails(save(o, { [which]: [bad] })); await fails(save(o, { apart: 'project' })); await fails(o.saving.save(HOME, null));
    const still = await save(o); assert.equal(still.fresh.length, 0, 'a call that failed costs nothing'); assert.ok(same(a.pieces, still.pieces));
    const folders = async (how) => (await save(o, how)).apart.map((x) => x.folder); assert.deepEqual(await folders({ apart: ['nowhere', 'nowhere/a', 'project/big', `${NM}/m1`, NM, `./project//node_modules/`, `${NM}/m2`] }), [NM]); assert.deepEqual(await folders({ apart: ['link/node_modules'] }), [NM]); assert.deepEqual(await folders({ apart: ['tocache'] }), []);
    assert.deepEqual(await folders({ apart: [NM, 'cache'], without: ['project', 'cache'] }), []); const r = await save(o, { apart: [NM], without: [`${NM}/m1`, 'project/src/s2'] }); assert.ok((await inPieces(r.apart[0].pieces)).names.has('PACKED1')); assert.ok(!(await inPieces(r.pieces)).names.has('s2')); assert.ok(!/OWN2 /.test((await inPieces(r.pieces)).text));
  },
  async 'coming back: all of it, without some of it, and next to what is there'() {
    const o = example(), how = { apart: [NM, 'z/node_modules'], without: ['cache', 'project/own'] }, r = await save(o, how);
    const all = await restore({ ...r, without: how.without }); equal(tree(all), tree(o, '', ['cache', 'project/own'])); const again = await save(all, how); assert.equal(again.fresh.length, 0);
    const some = await restore({ pieces: r.pieces, apart: r.apart.slice(1) }); assert.ok(!there(some, NM)); equal(tree(some), tree(o, '', [NM, 'cache', 'project/own'])); assert.equal((await save(some, how)).fresh.length, 0);
    const mine = make(); text(mine, 'project/own/k', 'MINE'); const back = await restore({ ...r, without: how.without }, mine); assert.equal(Buffer.from(mine.sys.readFile(`${HOME}/project/own/k`)).toString(), 'MINE'); assert.equal((await save(back, how)).fresh.length, 0); assert.ok((await inPieces((await save(back, { apart: how.apart })).pieces)).names.has('own'));
    const left = make(); text(left, 'project/src/s1', 'MINE'); text(left, `${NM}/x`, 'MINE'); await restore({ ...r, without: ['project/src', NM, 'z'] }, left); assert.deepEqual(left.sys.readdir(`${HOME}/project/src`).length, 1); assert.deepEqual(left.sys.readdir(`${HOME}/${NM}`).length, 1); assert.ok(there(left, 'z/node_modules/q')); const after = await restore(await save(left)); equal(tree(after), tree(left));
    for (const bad of ['/x', '../x']) { await fails(restore({ ...r, without: [bad] })); await fails(restore({ pieces: r.pieces, apart: [{ folder: bad, pieces: r.apart[0].pieces }] })); }
    const none = make(); await fails(restore({ pieces: r.pieces, apart: [{ folder: NM, pieces: [new Blob(['no'])] }] }, none)); await fails(restore({ pieces: r.pieces, apart: [{ folder: NM, pieces: [] }] }, none)); await fails(restore({ pieces: [], apart: r.apart }, none)); equal(tree(none), '');
    const older = example(); older.sys.removeAll(`${HOME}/project`); const mixed = await restore({ pieces: (await save(older)).pieces, apart: r.apart.slice(0, 1) }); assert.ok(there(mixed, `${NM}/m1/PACKED1`)); equal(tree(await restore(await save(mixed))), tree(mixed));
  },
  async 'a file with a name on both sides is in both, and comes back as two'() {
    const o = make(); text(o, 'nm/a', 'both'); o.sys.link(`${HOME}/nm/a`, `${HOME}/b`); o.sys.link(`${HOME}/b`, `${HOME}/c`); const how = { apart: ['nm'] }; await save(o, how);
    for (const name of ['nm/a', 'b', 'c']) { const fd = o.sys.open(`${HOME}/${name}`, 0o1001); o.sys.write(fd, Buffer.from(`written as ${name}`)); o.sys.close(fd); const r = await save(o, how); for (const l of [r.pieces, r.apart[0].pieces]) assert.match((await inPieces(l)).text, new RegExp(`written as ${name}`)); const back = await restore(r), ino = (p) => back.sys.stat(`${HOME}/${p}`).ino; assert.equal(Buffer.from(back.sys.readFile(`${HOME}/nm/a`)).toString(), `written as ${name}`); assert.notEqual(ino('nm/a'), ino('b')); assert.equal(ino('b'), ino('c')); assert.equal((await save(back, how)).fresh.length, 0); }
    o.sys.unlink(`${HOME}/nm/a`); await save(o, how); o.sys.unlink(`${HOME}/b`); text(o, 'c', 'last'); assert.match((await inPieces((await save(o, how)).pieces)).text, /last/);
  },
  async 'however many small pieces there are, one in which nothing changed stays'() { const o = make(); let was = []; for (let i = 0; i < 80; i++) { text(o, `f${i}`, new Uint8Array(60000)); const { pieces } = await save(o), again = await save(o); assert.equal(again.fresh.length, 0); assert.ok(was.filter((b) => !pieces.includes(b)).length <= 1, `file ${i}`); was = pieces; } },
};
for (const [name, f] of Object.entries(checks)) { await f(); console.log(`yes ${name}`); }

// ---- At random. Each content begins with a number, and `ofFile` says into which file it was written
let number = 0, tag = 0; const ofFile = new Map();
const bytes = () => { const n = [4, 10, 300, 5000, 70000, 700000, 1500000][random(random(10) ? 5 : 7)], b = Buffer.alloc(n); for (let i = 97; i < n; i += 97) b[i] = random(256); b.writeUInt32LE(++tag); return b; };
const every = ({ sys }) => { const d = [''], f = [], walk = (p) => { for (const [n] of sys.readdir(`${HOME}/${p}`)) { const q = p ? `${p}/${toText(n)}` : toText(n), t = kind(sys.stat(`${HOME}/${q}`, false)); if (t === S_IFDIR) { d.push(q); walk(q); } else f.push([q, t]); } }; walk(''); return { d, f }; };
function change(o) {
  const { sys } = o, { d, f } = every(o), dir = one(d), [file, type] = f.length ? one(f) : [], at = (p) => `${HOME}/${p}`, name = () => (dir ? dir + '/' : '') + 'n' + ++number, known = (p) => { const { ino } = sys.stat(at(p), false); for (const [t, i] of ofFile) if (i === ino) ofFile.delete(t); };
  switch (random(13)) {
    case 0: case 1: sys.mkdir(at(name()), 0o755); break; case 2: case 3: case 4: case 5: { const p = name(), b = bytes(); sys.writeFile(at(p), b); known(p); ofFile.set(b.readUInt32LE(0), sys.stat(at(p)).ino); break; }
    case 6: case 7: if (type === S_IFREG) { const more = random(2), fd = sys.open(at(file), 1 | (more ? 0o2000 : 0o1000)); try { const b = bytes(); sys.write(fd, b); if (!more) ofFile.set(b.readUInt32LE(0), sys.stat(at(file)).ino); } finally { sys.close(fd); } } break;
    case 8: if (file) sys.unlink(at(file)); break; case 9: { const x = one(d); if (x && !random(3)) sys.removeAll(at(x)); break; }
    case 10: { const x = random(2) && file ? file : one(d); if (x && !inside(dir, x)) sys.rename(at(x), at(name())); break; }
    case 11: if (type === S_IFREG) sys.link(at(file), at(name())); break; case 12: if (random(2)) sys.symlink(one(['a', '../b', '/tmp']), at(name())); else if (type === S_IFREG) sys.chmod(at(file), one([0o755, 0o644])); break;
  }
}
let o = make(), rounds = 0, how = { apart: [], without: [] }, was = null, large = 0;
for (let i = 0; i < 400; i++) {
  for (let n = random(random(6) ? 5 : 60); n > 0; n--) try { change(o); } catch (e) { if (!e?.code) throw e; }
  const { d, f } = every(o), sys = o.sys; if (!random(3)) { const pick = (l) => Array.from({ length: random(4) }, () => one(l)).filter(Boolean); how = { apart: pick(random(5) ? d : [...d, 'nowhere']), without: pick([...d, ...f.map(([p]) => p)]) }; }
  const dirs = new Set(d), all = [...how.without.map((p) => [p, 0]), ...how.apart.filter((p) => dirs.has(p)).map((p) => [p, 1])].filter(([p]) => sys.exists(`${HOME}/${p}`) || f.some(([q]) => q === p)), count = all.filter(([p], k) => !all.some(([q], j) => j !== k && inside(p, q) && (p !== q || j < k))), wanted = count.filter(([, a]) => a).map(([p]) => p), hidden = count.map(([p]) => p);
  const r = await save(o, how), again = await save(o, how); assert.equal(again.fresh.length, 0, `round ${i}`); assert.ok(same(r.pieces, again.pieces)); assert.deepEqual(r.apart.map((a) => a.folder), wanted, `round ${i}`);
  // Nothing of what is named elsewhere, and nothing that was in it earlier
  const inodes = (test) => new Set(f.filter(([p, t]) => t === S_IFREG && test(p)).map(([p]) => sys.stat(`${HOME}/${p}`).ino)), mine = inodes((p) => !hidden.some((h) => inside(p, h))), theirs = inodes((p) => hidden.some((h) => inside(p, h))), p = await inPieces(r.pieces);
  for (const c of p.contents) if (c.length >= 4) { const n = ofFile.get(c.readUInt32LE(0)); assert.ok(!theirs.has(n) || mine.has(n), `round ${i}: contents of what is apart`); }
  for (const [path] of [...d.map((p) => [p]), ...f]) if (path && hidden.some((h) => inside(path, h))) assert.ok(!p.names.has(path.split('/').at(-1)), `round ${i}: the name ${path}`);
  // A large file outside, in which nothing has changed, is never made anew
  const now = new Map(); for (const [path, t] of f) if (t === S_IFREG && !hidden.some((h) => inside(path, h))) { const s = sys.stat(`${HOME}/${path}`); if (s.size > MB) now.set(s.ino, `${sum(sys.readFile(`${HOME}/${path}`))} ${s.ctime}`); }
  const files = new Set(); for (const b of r.fresh) if (b.size > MB && r.pieces.includes(b)) for (const c of (await inPieces([b])).contents) if (c.length > MB) files.add(sum(c));
  const twins = (s) => [...now.values()].filter((x) => x.split(' ')[0] === s.split(' ')[0]).length > 1;      // what had a name on both sides and came back as two
  if (was) for (const [ino, s] of now) if (was.get(ino) === s && !twins(s)) { large++; assert.ok(!files.has(s.split(' ')[0]), `round ${i}: a large file was made anew`); } was = now;
  if (i % 3 === 0) {
    const back = await restore(r); equal(tree(back, '', wanted), tree(o, '', hidden), `round ${i}`); for (const a of wanted) equal(tree(back, a), tree(o, a), `round ${i}, ${a}`); const s = await save(back, { apart: how.apart }); assert.deepEqual([s.fresh.length, s.pieces.length], [0, r.pieces.length], 'nothing has changed since');
    const few = r.apart.filter(() => random(2)), part = await restore({ pieces: r.pieces, apart: few }); equal(tree(part, '', few.map((a) => a.folder)), tree(o, '', hidden)); for (const a of few) equal(tree(part, a.folder), tree(o, a.folder)); rounds++;
    if (!random(3)) { o = back; ofFile.clear(); was = null; }
  }
}
console.log(`apart: ${rounds} times back, ${number} things made, and ${large} times a large file stayed as it was`);
