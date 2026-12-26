// save and restore: the home folder in pieces, of which only those are made anew in which something changed. Part of the kernel.
// A piece is [ 'NIAT', length of the JSON, length of the contents ], the JSON, and the contents one after the other. Laid
// end to end the pieces can be read as well, so whoever keeps them may cut them as he likes. Of what is there twice the last
// one counts: what changes moves into a small piece at the end, and the large one stays as it is. (NOTES.md, "Saving")
import { S_IFMT, S_IFDIR, S_IFREG, S_IFLNK, N_SELF, N_NEW, toBytes } from './files.js';

const MAGIC = 0x5441494e, HEAD = 16, FULL = 1 << 20, SMALL = 1 << 16, MANY = 32, PART = 16 << 20;
const damaged = (why) => Object.assign(new Error(`What was saved can't be read: ${why}`), { code: 'EINVAL' });
const rest = () => new Promise((ok) => { setTimeout(ok); });   // others want to be answered meanwhile

export function makeSaving(sys) {
  const { list, about, target, read, clear, put, add, time, inode, news, stray } = sys.saving;
  // What is known from last time. Folders and the contents of files are things with a number of their own. Each lies in
  // one bundle, and a bundle becomes one piece, or several if it is one large file
  let things, byInode, bundles, loose, lastId, lastPiece = 0, built = 0, whole;
  const forget = () => { things = new Map(); byInode = new Map(); bundles = new Set(); loose = new Set(); lastId = 1; whole = true; };      // `loose`: without a bundle
  forget();
  const leave = (t) => { const b = t.bundle; loose.add(t); if (!b) return; b.things.delete(t); b.size -= t.size; t.bundle = null; if (!b.things.size) bundles.delete(b); };
  // It has changed. In a small bundle it stays, and out of a large one it goes, where what it was is left lying until half of the bundle is like that
  function soiled(t, size) {
    const b = t.bundle, was = t.size; if (!b) { t.size = size; return; }
    if (b.size > SMALL && !b.whole) { leave(t); b.dead += was; if (b.dead > b.size) for (const x of [...b.things]) leave(x); } else { b.size += size - was; b.old = true; } t.size = size;
  }
  function thing(n, folder, isNew) {
    let t = byInode.get(n);
    if (!t || isNew || t.folder !== folder) { t = { id: ++lastId, n, folder, size: 0, holds: new Set(), refs: 0, bundle: null }; byInode.set(n, t); things.set(t.id, t); loose.add(t); }
    return t;
  }

  function look(home, without) {
    const all = whole || stray(), gone = new Set(); whole = true;      // until this has gone well
    const root = byInode.get(home) ?? { id: 1, n: home, folder: true, size: 0, holds: new Set(), refs: 1, bundle: null }; byInode.set(home, root); if (!things.has(1)) { things.set(1, root); loose.add(root); }
    const visit = (t) => {
      const mark = news(t.n); if (!mark && !all && t.bundle) return; clear(t.n);
      let made = !t.bundle || mark & (N_SELF | N_NEW), size = 40; const holds = new Set(), into = [];
      for (const [name, n, mode, m] of list(t.n)) {
        const kind = mode & S_IFMT; if (t === root && without.includes(name)) continue;
        size += name.length + 40; if (kind !== S_IFDIR && m) made = true; if (kind === S_IFLNK) { clear(n); continue; } if (kind !== S_IFDIR && kind !== S_IFREG) continue;
        const x = thing(n, kind === S_IFDIR, m & N_NEW); if (m & N_NEW) clear(n, N_NEW);
        holds.add(x); if (kind === S_IFDIR) into.push(x); else if (m || !x.bundle) { clear(n); const { size: s } = about(n); soiled(x, s); }
      }
      for (const x of holds) if (!t.holds.has(x)) { x.refs++; gone.delete(x); } for (const x of t.holds) if (!holds.has(x) && !--x.refs) gone.add(x);
      t.holds = holds; if (made) soiled(t, size);
      for (const x of into) visit(x);
    };
    visit(root);
    const drop = (t) => { if (t.refs > 0) return; if (t.bundle) t.bundle.old = true; leave(t); loose.delete(t); things.delete(t.id); if (byInode.get(t.n) === t) byInode.delete(t.n); for (const x of t.holds) { x.refs--; drop(x); } };
    for (const t of gone) drop(t);
    whole = false; return root;
  }
  // What has no bundle comes into large ones, or into the small one that is open if it is little. When there are many small ones they become large ones
  function gather() {
    for (const folder of [true, false]) {
      const little = [...bundles].filter((b) => b.folder === folder && b.size <= SMALL && !b.whole); if (little.length > MANY) for (const b of little) for (const t of [...b.things]) leave(t);
      const mine = [...loose].filter((t) => t.folder === folder), size = mine.reduce((n, t) => n + t.size, 0), most = size <= SMALL ? SMALL : FULL; let b = size <= SMALL && little.length <= MANY ? little.find((x) => x.size + size <= SMALL) : undefined;
      for (const t of mine) { const alone = t.size > PART; if (alone || !b || b.size >= most) { const next = { folder, things: new Set(), size: 0, dead: 0, pieces: [], whole: alone, built: 0 }; bundles.add(next); if (alone) { put_(t, next); continue; } b = next; } put_(t, b); }
    }
    loose.clear();
  }
  const put_ = (t, b) => { b.things.add(t); b.size += t.size; b.old = true; t.bundle = b; };
  function piece(json, parts) {
    const j = toBytes(JSON.stringify(json)), h = new Uint8Array(HEAD), v = new DataView(h.buffer); v.setUint32(0, MAGIC, true); v.setUint32(4, j.length, true); v.setFloat64(8, parts.reduce((n, p) => n + p.length, 0), true);
    return { number: ++lastPiece, blob: new Blob([h, j, ...parts]) };
  }
  const contents = (n, from, length) => { const b = new Uint8Array(length); let d = 0; while (d < length) { const k = read(n, from + d, b, d, Math.min(4 << 20, length - d)); if (!k) break; d += k; } return d < length ? b.subarray(0, d) : b; };
  function make(b, without) {
    if (b.folder) {
      const folders = [...b.things].map((t) => { const { mode, mtime } = about(t.n), l = []; for (const [name, n, m, news_, , , time_] of list(t.n)) {
        const kind = m & S_IFMT; if (t.id === 1 && without.includes(name)) continue; if (kind === S_IFLNK) { l.push([name, target(n), time_]); continue; }
        const x = byInode.get(n); if (x && !(news_ & N_NEW) && t.holds.has(x)) l.push(kind === S_IFDIR ? [name, x.id] : [name, x.id, m, time_]);      // what came just now is for the next time
      } return [t.id, mode, mtime, l]; });
      return [piece({ folders }, [])];
    }
    const made = []; let files = [], parts = [];
    for (const t of b.things) {
      const { size } = about(t.n); if (size <= PART) { const c = contents(t.n, 0, size); parts.push(c); files.push([t.id, c.length]); continue; }
      for (let at = 0; at < size; at += PART) { const c = contents(t.n, at, Math.min(PART, size - at)); made.push(piece({ files: [[t.id, c.length, at]] }, [c])); }
    }
    if (files.length) made.push(piece({ files }, parts)); return made;
  }

  let turn = Promise.resolve(); const inTurn = (f) => { const r = turn.then(f); turn = r.catch(() => {}); return r; };
  return {
    save: (path, without = []) => inTurn(async () => {
      look(inode(path), without); gather(); const fresh = []; let since = performance.now();
      for (const b of bundles) if (b.old) { b.old = false; try { const made = make(b, without); b.pieces = made.map((p) => p.number); b.built = ++built; b.dead = 0; fresh.push(...made); } catch (e) { whole = true; throw e; } if (performance.now() - since > 30) { await rest(); since = performance.now(); } }
      const order = [...bundles].sort((a, b) => a.built - b.built); return { pieces: order.flatMap((b) => b.pieces), fresh };
    }),

    // Everything is read and compared first, and only then the first file is written
    restore: (path, blob, without = []) => inTurn(async () => {
      const found = []; let since = performance.now(); const breathe = async () => { if (performance.now() - since > 50) { await rest(); since = performance.now(); } };
      for (let at = 0; at < blob.size;) {
        const v = new DataView(await blob.slice(at, at + HEAD).arrayBuffer()); if (v.byteLength < HEAD || v.getUint32(0, true) !== MAGIC) throw damaged(at ? `behind the first ${at} bytes comes something else.` : 'it wasn\'t made by this runtime.');
        const j = v.getUint32(4, true), size = v.getFloat64(8, true), end = at + HEAD + j + size; if (!(end <= blob.size)) throw damaged('its end is missing.');
        let json; try { json = JSON.parse(await blob.slice(at + HEAD, at + HEAD + j).text()); } catch { throw damaged('a list of files is broken.'); } found.push({ at, end, data: at + HEAD + j, size, ...json }); at = end;
      }
      const folders = new Map(), files = new Map();
      for (const p of found) { for (const f of p.folders ?? []) folders.set(f[0], f); let n = 0; for (const f of p.files ?? []) { const x = f[2] ? files.get(f[0]) : { size: 0, places: [], pieces: new Set() }; if ((f[2] ?? 0) !== x?.size) throw damaged('a part of a file is missing.'); x.size += f[1]; x.pieces.add(p); n += f[1]; files.set(f[0], x); } if (n !== p.size) throw damaged('its contents have another length.'); }
      if (found.length && !folders.has(1)) throw damaged('the home folder is missing.');
      for (const [, , , l] of folders.values()) for (const e of l) if (typeof e[1] === 'number' && !(e.length === 2 ? folders : files).has(e[1])) throw damaged(`${e[0]} is missing.`);
      if (!found.length) return { pieces: [] };

      const home = inode(path), own = list(home).every(([name]) => without.includes(name)), at = new Map([[1, home]]), order = [];
      const folder = (id) => { const f = folders.get(id), n = at.get(id); order.push(f); for (const [name, to, mode, mtime] of f[3]) { if (typeof to === 'string') put(n, name, S_IFLNK | 0o777, mode, to); else if (mode === undefined) { at.set(to, put(n, name, folders.get(to)[1])); } else files.get(to).places.push([n, name, mode, mtime]); } };
      const todo = [1]; while (todo.length) { const id = todo.pop(); folder(id); for (const e of folders.get(id)[3]) if (e.length === 2) todo.push(e[1]); await breathe(); }
      // The next pieces are fetched while one is written
      const data = found.filter((p) => p.files), coming = []; const fetch_ = (i) => { if (data[i]) { (coming[i] = blob.slice(data[i].data, data[i].end).arrayBuffer()).catch(() => {}); } };
      for (let i = 0; i < 3; i++) fetch_(i);
      for (let i = 0; i < data.length; i++) {
        const b = new Uint8Array(await coming[i]); coming[i] = null; fetch_(i + 3); let d = 0;
        for (const [id, size, from = 0] of data[i].files) {
          const x = files.get(id), c = b.subarray(d, d += size); if (!x.places.length || !x.pieces.has(data[i])) continue; const [[n, name, mode, mtime], ...more] = x.places;
          if (!from) { const now = put(n, name, mode, mtime, c.length <= 8 << 20 ? c : undefined); at.set(id, now); if (c.length > 8 << 20) add(now, c); for (const [n2, name2] of more) put(n2, name2, mode, mtime, now); } else add(at.get(id), c);
          if (from || c.length > 8 << 20) time(at.get(id), mtime);
        }
        await breathe();
      }
      for (const [id, , mtime] of order.reverse()) time(at.get(id), mtime);
      forget(); if (!own) return { pieces: [] };
      // It is as it was saved, so the pieces are still good
      for (const [id, n] of at) { const t = { id, n, folder: folders.has(id), size: files.get(id)?.size ?? 0, holds: new Set(), refs: 0, bundle: null }; things.set(id, t); byInode.set(n, t); lastId = Math.max(lastId, id); clear(n); }
      things.get(1).refs = 1; for (const f of folders.values()) { const t = things.get(f[0]); t.size = 40; for (const [name, to] of f[3]) { t.size += name.length + 40; if (typeof to === 'number') { const x = things.get(to); if (!t.holds.has(x)) { t.holds.add(x); x.refs++; } } } }
      for (const p of found) {
        p.number = ++lastPiece; const own_ = new Set(p.folders), all = (p.folders ?? p.files).map(([id]) => id), ids = all.filter((id) => things.has(id) && (p.folders ? own_.has(folders.get(id)) : files.get(id).pieces.has(p))).map((id) => things.get(id)), first = ids[0]?.bundle; if (first) { first.pieces.push(p.number); continue; } if (!ids.length) continue;
        const b = { folder: !!p.folders, things: new Set(ids), size: 0, dead: 0, pieces: [p.number], whole: ids[0].size > PART, old: false, built: ++built }; for (const t of ids) { t.bundle = b; b.size += t.size; } b.dead = Math.max(0, p.size - b.size); bundles.add(b);
      }
      stray(); whole = false; for (const f of order) for (const x of list(at.get(f[0]))) if ((x[2] & S_IFMT) === S_IFLNK) clear(x[1]);
      return { pieces: found.map((p) => ({ number: p.number, from: p.at, to: p.end })) };
    }),
  };
}
