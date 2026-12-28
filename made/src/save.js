// save and restore: the home folder in pieces, of which only those are made anew in which something changed. Part of the kernel.
// A piece is [ 'NIAT', length of the JSON, length of the contents ], the JSON, and the contents one after the other. Laid
// end to end the pieces can be read as well, so whoever keeps them may cut them as he likes. Of what is there twice the last
// one counts: what changes moves into a small piece at the end, and the large one stays as it is. (NOTES.md, "Saving")
// A folder that is kept apart has pieces of the very same form, as if it were a home folder itself.
import { S_IFMT, S_IFDIR, S_IFLNK, toBytes, toText } from './files.js';

const MAGIC = 0x5441494e, HEAD = 16, FULL = 1 << 20, SMALL = 1 << 16, PART = 16 << 20;
const wrong = (text) => Object.assign(new Error(text), { code: 'EINVAL' }), damaged = (why, of) => wrong(`What was saved${of ? ` of ${of}` : ''} can't be read: ${why}`);
const rest = () => new Promise((ok) => { setTimeout(ok); });   // others want to be answered meanwhile
const NONE = new Map(), isLink = (mode) => (mode & S_IFMT) === S_IFLNK, isFolder = (mode) => (mode & S_IFMT) === S_IFDIR;
const within = (path, outer) => path === outer || path.startsWith(outer + '/');

// The paths that somebody has named, without `.`, `..` and slashes that say nothing
function paths(list, what) {
  if (!Array.isArray(list)) throw wrong(`${what} has to be a list of paths below the home folder.`);
  return list.map((path) => {
    if (typeof path !== 'string' || !path || path[0] === '/' || path.includes('\0')) throw wrong(`${what} takes paths below the home folder, such as project/node_modules, and not ${JSON.stringify(path) ?? String(path)}.`);
    const parts = []; for (const p of path.split('/')) { if (!p || p === '.') continue; if (p !== '..') parts.push(p); else if (!parts.length) throw outside(what, path); else parts.pop(); }
    if (!parts.length) throw wrong(`${what} can't name the home folder itself, as ${JSON.stringify(path)} does.`); return parts.join('/');
  });
}
const outside = (what, path) => wrong(`${what} names ${JSON.stringify(path)}, which leads out of the home folder.`);

export function makeSaving(sys) {
  const { take, size: sizeOf, read, know, letGo, begin, end, atOnce, put, add, time, inode, news, stray, soil, locate } = sys.saving;
  // What is known from last time. The home folder is one group, and each folder that is kept apart is another, found by its
  // inode. In a group, folders and the contents of files are things with a number of their own. Each lies in one bundle, and
  // a bundle becomes one piece, or several if it is one large file. As long as a thing is known, its inode isn't given to
  // anything else, whatever programs do meanwhile. `json` is what a folder held when it was looked at.
  let main, aparts = new Map(), hidden = NONE, lastPiece = 0, built = 0, lastGroup = 0;      // `hidden`: folder → names in it that aren't in the group of the home folder
  const holders = new Map();                                // inode → how many groups know it. A file can have a name in two of them
  const learn = (n) => holders.set(n, (holders.get(n) ?? 0) + 1), unlearn = (n) => { const k = holders.get(n) - 1; if (k) holders.set(n, k); else { holders.delete(n); letGo(n); } };
  const makeThing = (g, id, n, folder) => { const t = { id, n, folder, size: 0, holds: new Set(), refs: 0, bundle: null, json: '', past: new Set() }; g.byInode.set(n, t); g.things.set(id, t); g.lastId = Math.max(g.lastId, id); learn(n); return t; };
  const emptyGroup = () => ({ things: new Map(), byInode: new Map(), bundles: new Set(), loose: new Set(), lastId: 0, order: null, key: ++lastGroup });      // `loose`: without a bundle
  const makeGroup = (n) => { const g = emptyGroup(), root = makeThing(g, 1, n, true); root.refs = 1; g.loose.add(root); return g; };
  const thing = (g, n, folder) => { let t = g.byInode.get(n); if (!t) { t = makeThing(g, g.lastId + 1, n, folder); g.loose.add(t); } return t; };
  const makeBundle = (folder, whole) => ({ folder, things: new Set(), size: 0, dead: 0, past: new Map(), unsure: false, pieces: [], whole, old: false, built: 0 });
  const dissolve = (g) => { for (const t of g.things.values()) unlearn(t.n); };
  const forget = () => { if (main) dissolve(main); for (const g of aparts.values()) dissolve(g); main = undefined; aparts = new Map(); hidden = NONE; };

  const leave = (g, t) => { const b = t.bundle; g.loose.add(t); if (!b) return; b.things.delete(t); b.size -= t.size; t.bundle = null; if (!b.things.size) g.bundles.delete(b); };
  // It has changed. In a small bundle it stays, and so does a large file in its own. Out of a large bundle it goes, where what it was is left lying until half of the bundle is like that
  function soiled(g, t, size) {
    const b = t.bundle, was = t.size; if (!b) { t.size = size; return; }
    if (b.whole && size <= FULL) leave(g, t); else if (b.size > SMALL && !b.whole) {
      leave(g, t); b.dead += was; t.past.add(b); const l = b.past.get(t.id); if (l) l.push(t.json); else b.past.set(t.id, [t.json]);
      if (b.dead > b.size) for (const x of [...b.things]) leave(g, x);
    } else { b.size += size - was; b.old = true; } t.size = size;
  }
  // It isn't in this group any more. No piece keeps anything of it, also not what it was earlier
  function drop(g, t) {
    if (t.refs > 0 || g.things.get(t.id) !== t) return; if (t.bundle) t.bundle.old = true; for (const b of t.past) if (b.past.has(t.id)) b.old = true;
    leave(g, t); g.loose.delete(t); g.things.delete(t.id); g.byInode.delete(t.n); unlearn(t.n); for (const x of t.holds) { x.refs--; drop(g, x); }
  }

  // Which of the paths that were named count, as [{ path, folder, name, n, apart }]: what is there, and doesn't lie in another one. What stands in both lists is in neither
  function named(home, apart, without) {
    const l = []; for (const [list, isApart] of [[without, false], [apart, true]]) for (const path of list) { const x = locate(home, path); if (x?.out) throw outside(isApart ? 'apart' : 'without', path); if (x?.n && (!isApart || x.isFolder)) l.push({ ...x, apart: isApart }); }
    return l.filter((x, i) => !l.some((y, k) => y !== x && within(x.path, y.path) && (x.path !== y.path || k < i)));
  }
  const hide = (l) => { const r = new Map(); for (const { folder, name } of l) { if (!r.has(folder)) r.set(folder, new Set()); r.get(folder).add(name); } return r; };

  // Finds what has changed, all of it at one moment: no program can change a name while this goes on. It goes only where something is new
  function look(path, apart, without) {
    const home = atOnce(() => inode(path)); if (main && main.things.get(1).n !== home) forget();
    const gone = new Map(), over = [], moved = new Set(), names = new Set(); let l, touched = false;
    try { atOnce(() => {
      if (inode(path) !== home) throw Object.assign(new Error('The home folder was replaced just now.'), { code: 'EAGAIN' });
      l = named(home, apart, without); touched = true; const all = stray(), now = hide(l), changed = new Set(); main ??= makeGroup(home);
      // Where something else is named than last time, the home folder has to be looked at although no program has changed it
      for (const [a, b] of [[now, hidden], [hidden, now]]) for (const [folder, set] of a) for (const name of set) if (!b.get(folder)?.has(name)) { const t = main.byInode.get(folder); if (t) { soil(folder); if (a === now) names.add(`${t.id}/${name}`); } }
      const collect = (t) => { if (!t || moved.has(t.id)) return; moved.add(t.id); for (const x of t.holds) collect(x); }; for (const { n } of l) collect(main.byInode.get(n));
      hidden = now;
      const visit = (g, t) => {
        if (!news(t.n) && !all && t.bundle) return;
        const { mode, mtime, list } = take(t.n, g === main ? hidden.get(t.n) : undefined), holds = new Set(), into = [], l = [];
        for (const [name, n, m, was, size, time_, to] of list) {
          if (isLink(m)) { l.push([name, to, time_]); continue; }
          const folder = isFolder(m), x = thing(g, n, folder); holds.add(x); if (folder) { into.push(x); l.push([name, x.id]); continue; }
          if (was) changed.add(n); if (changed.has(n) || !x.bundle) soiled(g, x, size); l.push([name, x.id, m, time_]);      // its other name may be in another group, which has to hear of it too
        }
        for (const x of holds) if (!t.holds.has(x)) x.refs++; for (const x of t.holds) if (!holds.has(x) && !--x.refs) gone.set(x, g);
        const json = JSON.stringify([t.id, mode, mtime, l]); t.holds = holds; if (json !== t.json || !t.bundle) { soiled(g, t, json.length); t.json = json; }
        for (const x of into) visit(g, x);
      };
      visit(main, main.things.get(1));
      const next = new Map(); for (const { n, apart } of l) if (apart) { const g = aparts.get(n) ?? makeGroup(n); next.set(n, g); visit(g, g.things.get(1)); }
      for (const [n, g] of aparts) if (!next.has(n)) over.push(g); aparts = next;
    }); } catch (e) { if (touched) forget(); throw e; }
    for (const [t, g] of gone) drop(g, t); for (const g of over) dissolve(g);
    // A piece may still hold an earlier list of a folder, with the name of what is no longer in there
    if (moved.size || names.size) for (const b of main.bundles) {
      if (b.unsure && moved.size) b.old = true; if (b.old || !b.folder) continue;
      b.old = [...b.past.values()].flat().some((json) => { const [id, , , l] = JSON.parse(json); return l.some((e) => moved.has(e[1]) || names.has(`${id}/${e[0]}`)); });
    }
    return l.filter((x) => x.apart);
  }
  const put_ = (g, t, b) => { b.things.add(t); b.size += t.size; b.old = true; t.bundle = b; };
  // What has no bundle comes into large ones, or into a small one that has room if it is little. A file of more than 1 MB has one of its own, so that it is made anew only when it has changed itself
  function gather(g) {
    for (const b of g.bundles) if (b.old && !b.whole && !b.folder) for (const t of [...b.things]) if (t.size > FULL) leave(g, t);
    if (!g.loose.size) return;
    for (const folder of [true, false]) {
      const mine = []; for (const t of g.loose) if (t.folder === folder) { if (folder || t.size <= FULL) mine.push(t); else { const b = makeBundle(false, true); g.bundles.add(b); put_(g, t, b); } }
      const size = mine.reduce((n, t) => n + t.size, 0), most = size <= SMALL ? SMALL : FULL; let b; if (size <= SMALL && mine.length) for (const x of g.bundles) if (x.folder === folder && !x.whole && x.size + x.dead + size <= SMALL) { b = x; break; }
      for (const t of mine) { if (!b || b.size >= most) { b = makeBundle(folder, false); g.bundles.add(b); } put_(g, t, b); }
    }
    g.loose.clear();
  }
  function piece(json, parts) {
    const j = toBytes(json), h = new Uint8Array(HEAD), v = new DataView(h.buffer); v.setUint32(0, MAGIC, true); v.setUint32(4, j.length, true); v.setFloat64(8, parts.reduce((n, p) => n + p.length, 0), true);
    return { number: ++lastPiece, blob: new Blob([h, j, ...parts]) };
  }
  const contents = (n, from, length) => { const b = new Uint8Array(length); let d = 0; while (d < length) { const k = read(n, from + d, b, d, Math.min(4 << 20, length - d)); if (!k) break; d += k; } return d < length ? b.subarray(0, d) : b; };
  function make(b) {
    if (b.folder) return [piece(`{"folders":[${[...b.things].map((t) => t.json).join()}]}`, [])];
    const made = []; let files = [], parts = [];
    for (const t of b.things) {
      const size = sizeOf(t.n); if (size <= PART) { const c = contents(t.n, 0, size); parts.push(c); files.push([t.id, c.length]); continue; }
      for (let at = 0, c; at < size; at += PART) { c = contents(t.n, at, Math.min(PART, size - at)); made.push(piece(JSON.stringify({ files: [[t.id, c.length, at]] }), [c])); if (c.length < PART) break; }      // it may have become shorter meanwhile
    }
    if (files.length) made.push(piece(JSON.stringify({ files }), parts)); return made;
  }

  // ---- Bringing back. First everything is read and compared
  async function parse(blob, of, breathe) {
    const found = [];
    for (let at = 0; at < blob.size;) {
      const v = new DataView(await blob.slice(at, at + HEAD).arrayBuffer()); if (v.byteLength < HEAD || v.getUint32(0, true) !== MAGIC) throw damaged(at ? `behind the first ${at} bytes comes something else.` : 'it wasn\'t made by this runtime.', of);
      const j = v.getUint32(4, true), size = v.getFloat64(8, true), end = at + HEAD + j + size; if (!(end <= blob.size)) throw damaged('its end is missing.', of);
      let json; try { json = JSON.parse(await blob.slice(at + HEAD, at + HEAD + j).text()); } catch { throw damaged('a list of files is broken.', of); } found.push({ at, end, data: at + HEAD + j, size, ...json }); at = end; await breathe();
    }
    const folders = new Map(), files = new Map();
    for (const p of found) { for (const f of p.folders ?? []) folders.set(f[0], f); let n = 0; for (const f of p.files ?? []) { const x = f[2] ? files.get(f[0]) : { size: 0, places: [], pieces: new Set() }; if ((f[2] ?? 0) !== x?.size) throw damaged('a part of a file is missing.', of); x.size += f[1]; x.pieces.add(p); n += f[1]; files.set(f[0], x); } if (n !== p.size) throw damaged('its contents have another length.', of); }
    if ((of || found.length) && !folders.has(1)) throw damaged(of ? 'the folder itself is missing.' : 'the home folder is missing.', of);
    for (const [, , , l] of folders.values()) for (const e of l) if (typeof e[1] === 'number' && !(e.length === 2 ? folders : files).has(e[1])) throw damaged(`${e[0]} is missing.`, of);
    return { blob, found, folders, files, at: new Map(), order: [] };
  }
  // Writes one group into the folder `root`. `skip` says what is left alone
  async function write(s, root, skip, breathe) {
    const { blob, found, folders, files, at, order } = s; at.set(1, root);
    const folder = (id) => { const f = folders.get(id), n = at.get(id), not = skip.get(n); order.push(f); for (const [name, to, mode, mtime] of f[3]) { if (not?.has(name)) continue; if (typeof to === 'string') put(n, name, S_IFLNK | 0o777, mode, to); else if (mode === undefined) { at.set(to, put(n, name, folders.get(to)[1])); } else files.get(to).places.push([n, name, mode, mtime]); } };
    const todo = [1]; while (todo.length) { const id = todo.pop(); folder(id); for (const e of folders.get(id)[3]) if (e.length === 2 && at.has(e[1])) todo.push(e[1]); await breathe(); }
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
  }
  // It is as it was saved, so the pieces are still good
  function adopt({ found, folders, files, at }) {
    const g = emptyGroup(), { things } = g;
    for (const [id, n] of at) makeThing(g, id, n, folders.has(id)).size = files.get(id)?.size ?? 0; for (const id of [...folders.keys(), ...files.keys()]) g.lastId = Math.max(g.lastId, id);
    things.get(1).refs = 1; for (const f of folders.values()) { const t = things.get(f[0]); if (!t) continue; t.json = JSON.stringify(f); t.size = t.json.length; for (const [, to] of f[3]) { if (typeof to === 'number') { const x = things.get(to); if (!t.holds.has(x)) { t.holds.add(x); x.refs++; } } } }
    for (const p of found) {
      p.number = ++lastPiece; const own = new Set(p.folders), ids = [], past = []; for (const x of p.folders ?? p.files) { const t = things.get(x[0]); if (t && (p.folders ? own.has(folders.get(t.id)) && folders.get(t.id) === x : files.get(t.id).pieces.has(p))) ids.push(t); else past.push(x); }
      const first = ids[0]?.bundle; if (first) { first.pieces.push(p.number); continue; } if (!ids.length) continue;
      const b = Object.assign(makeBundle(!!p.folders, !p.folders && p.files.length === 1 && ids[0].size > FULL), { things: new Set(ids), pieces: [p.number], built: ++built }); for (const t of ids) { t.bundle = b; b.size += t.size; } b.dead = Math.max(0, p.size - b.size); g.bundles.add(b);
      for (const x of past) { const t = things.get(x[0]), l = b.past.get(x[0]); if (l) l.push(JSON.stringify(x)); else b.past.set(x[0], [JSON.stringify(x)]); if (t) t.past.add(b); else b.unsure = true; }
    }
    return g;
  }

  let turn = Promise.resolve(); const inTurn = (f) => { const r = turn.then(f); turn = r.catch(() => {}); return r; };
  const pause = (most) => { let since = performance.now(); return async () => { if (performance.now() - since > most) { await rest(); since = performance.now(); } }; };
  return {
    // Each list of pieces has the `key` of its group. `same` says that it is the one that the last save gave, and restore too
    save: (path, apart = [], without = []) => inTurn(async () => {
      apart = paths(apart, 'apart'); without = paths(without, 'without'); begin();
      try {
        const l = look(path, apart, without), breathe = pause(30), fresh = [];
        try {
          const all = async (g) => {
            gather(g); for (const b of g.bundles) if (b.old) { b.old = false; g.order = null; const made = make(b); b.pieces = made.map((p) => p.number); b.built = ++built; b.dead = 0; for (const id of b.past.keys()) g.things.get(id)?.past.delete(b); b.past.clear(); b.unsure = false; fresh.push(...made); await breathe(); }
            const same = g.order?.count === g.bundles.size; if (!same) g.order = { count: g.bundles.size, pieces: [...g.bundles].sort((a, b) => a.built - b.built).flatMap((b) => b.pieces) }; return { key: g.key, same, pieces: g.order.pieces };
          };
          const mine = await all(main), others = []; for (const { path: folder, n } of l) others.push({ folder, ...await all(aparts.get(n)) });
          return { ...mine, apart: others, fresh };
        } catch (e) { forget(); throw e; }                    // nobody has got the new pieces, so the next time everything is made anew
      } finally { end(() => [...holders.keys()]); }
    }),

    // Everything is read and compared first, and only then the first file is written. `apart` is a list of { folder, blob }
    restore: (path, blob, apart = [], without = []) => inTurn(async () => {
      const breathe = pause(50), where = paths(apart.map((a) => a.folder), 'apart'); without = paths(without, 'without');
      where.forEach((a, i) => where.forEach((b, k) => { if (i !== k && within(a, b)) throw wrong(`apart names ${JSON.stringify(a)}, which lies in ${JSON.stringify(b)}, and that is named as well.`); }));
      const saved = await parse(blob, '', breathe), others = []; for (const [i, a] of apart.entries()) others.push({ ...await parse(a.blob, where[i], breathe), path: where[i] });
      if (!saved.found.length) { if (others.length) throw damaged('the home folder is missing.'); return { pieces: [], apart: [] }; }
      let own = true;                                         // whether what is there afterwards is just what was saved
      for (const s of others) { let id = 1; const parts = s.path.split('/'); for (const [i, name] of parts.entries()) { const e = saved.folders.get(id)[3].find(([n]) => n === name); if (!e) { if (i < parts.length - 1) own = false; break; } if (e.length !== 2) throw damaged(`${parts.slice(0, i + 1).join('/')} is no folder.`, s.path); id = e[1]; if (i === parts.length - 1) own = false; } }

      // What `without` names and is there already is left alone, and so is what lies in it
      const home = atOnce(() => inode(path)), alone = atOnce(() => named(home, [], without)).filter((x) => !where.some((p) => within(x.path, p) && x.path !== p)), skip = hide(alone);
      const same = (n, id) => { for (const [name, x, mode] of take(n, undefined, true).list) { const e = saved.folders.get(id)[3].find((e) => e[0] === name); if (skip.get(n)?.has(name)) { if (e) return false; } else if (!isFolder(mode) || e?.length !== 2 || !same(x, e[1])) return false; } return true; };
      own &&= atOnce(() => same(home, 1)); const mine = []; forget();
      const all = () => new Set([saved, ...others].flatMap((s) => [...s.at.values()]).concat(mine));
      try {
        await write(saved, home, skip, breathe);
        for (const s of others) {
          if (alone.some((x) => within(s.path, x.path))) { own = false; continue; }
          let n = home; const parts = s.path.split('/'), last = parts.pop();
          for (const name of parts) { const x = atOnce(() => locate(n, name)); if (x?.n && !x.isFolder) throw Object.assign(new Error(`${s.path} can't come back, because ${name} is no folder.`), { code: 'ENOTDIR' }); if (x?.n) n = x.n; else { n = put(n, name, S_IFDIR | 0o755); mine.push(n); } }
          s.in = n; s.name = last; const there = atOnce(() => locate(n, last)); if (there?.n) own = false; const root = put(n, last, s.folders.get(1)[1]); mine.push(root); await write(s, root, NONE, breathe);
        }
        for (const s of [...others, saved]) for (const [id, , mtime] of s.order.reverse()) time(s.at.get(id), mtime);
      } catch (e) { for (const n of all()) letGo(n); throw e; }
      if (!own) { for (const n of all()) letGo(n); return { pieces: [], apart: [] }; }
      main = adopt(saved); for (const s of others) aparts.set(s.at.get(1), adopt(s)); hidden = hide([...alone, ...others.map((s) => ({ folder: s.in, name: s.name }))]);
      atOnce(() => { stray(); for (const n of all()) know(n); }); const list = (s, g) => ({ key: g.key, pieces: s.found.map((p) => ({ number: p.number, from: p.at, to: p.end })) });
      return { ...list(saved, main), apart: others.map((s) => list(s, aparts.get(s.at.get(1)))) };
    }),
  };
}
