// The tree of files, open files, pipes and terminals in shared memory: what the kernel of Linux does in C.
// Every function here is one change. On failure it throws an Errno, and nothing has changed.
import { makeMemory, Errno, fail, ROOT, KEPT, STRAY, BOXES, SAVING, S_MAIN, S_THREADS, NEXT_PID, WATCHES, FD_DIR, SLOT0, SLOT_SIZE, S_PID, S_STATE, S_FDS, S_TTY, S_CWD, S_COUNT, S_WRITING, RUNNING } from './memory.js';

export const S_IFMT = 0o170000, S_IFREG = 0o100000, S_IFDIR = 0o040000, S_IFLNK = 0o120000, S_IFCHR = 0o020000, S_IFIFO = 0o010000, S_IFSOCK = 0o140000;
export const O_CREAT = 0o100, O_EXCL = 0o200, O_TRUNC = 0o1000, O_APPEND = 0o2000, O_NONBLOCK = 0o4000, O_DIRECTORY = 0o200000, O_NOFOLLOW = 0o400000;
export const AGAIN = -11, PIPE_SIZE = 65536;
const O_TCP = 1 << 26;                                      // marks an end of a pipe that stands for a connection
// An inode, 128 bytes. A file's data is a list of [address, end] pairs, four of them in the inode itself.
const N_MODE = 2, N_LINKS = 3, N_OPENS = 4, N_SIZE = 5, N_SIZEH = 6, N_NEWS = 7, N_ATIME = 8, N_MTIME = 10, N_CTIME = 12, N_BIRTH = 14,
  N_PARENT = 16, N_NAME = 17, N_EXT = 18, N_EXTAB = 19, N_INLINE = 20, N_TABLE = 20, N_COUNT = 21, N_FILL = 22, N_DEV = 28;
// An open file: what several descriptors, also of several programs, can share
const F_TYPE = 2, F_REFS = 3, F_FLAGS = 4, F_OBJ = 5, F_OBJ2 = 6, F_PARENT = 7, F_POS = 8, F_POSH = 9;
export const T_FILE = 1, T_PIPE = 2, T_TTY = 3;
// A pipe, and a terminal, which has two of them
const P_READERS = 2, P_WRITERS = 3, P_RING = 4, P_HEAD = 5, P_LEN = 6, P_EOF = 7, P_RWAIT = 8, P_WWAIT = 16, P_RESET = 24;
const Y_REFS = 2, Y_IN = 3, Y_OUT = 4, Y_RAW = 5, Y_COLS = 6, Y_ROWS = 7, Y_FRONT = 8, Y_NUMBER = 9;
const W_NEXT = 2, W_SLOT = 3, W_INODE = 4, W_DEEP = 5, W_ID = 6;
export const DEV_NULL = 1, DEV_TTY = 2, DEV_ZERO = 3, DEV_RANDOM = 4;
// What has happened to an inode since the last save: itself, that it is new, and something further down
export const N_SELF = 1, N_NEW = 2, N_BELOW = 4;
// Whether the save knows it by its address. Then the address isn't given to anything else before the save has let go of it
const N_KNOWN = 8;
const TOMB = 1, PATH_MAX = 4096;

const date = Date.now, { stringify } = JSON;                 // kept before a program can replace them
const enc = new TextEncoder(), dec = new TextDecoder('utf-8', { ignoreBOM: true });
export function toBytes(p) {
  if (typeof p !== 'string') return p;
  const n = p.length, b = new Uint8Array(n);
  for (let i = 0; i < n; i++) { const c = p.charCodeAt(i); if (c > 127) return enc.encode(p); b[i] = c; }
  return b;
}
export function toText(b) { if (b.length < 200) { let s = ''; for (let i = 0; i < b.length; i++) { if (b[i] > 127) return dec.decode(b); s += String.fromCharCode(b[i]); } return s; } return dec.decode(b.buffer instanceof SharedArrayBuffer ? b.slice() : b); }

export function makeSystem(sab, me, pid, dead) {
  const m = makeMemory(sab, me, pid, dead), { set, tx, alloc, free, wake, H } = m; let { slot } = m, home = slot;       // `home`: the slot that has our files. A thread has those of its program
  const sys = { m, umask: 0o22, all: me === 0 };           // `all`: the kernel and the page may do everything
  sys.become = (s, p) => { m.become(s, p); me = s; slot = m.slot; home = m.I[slot + S_MAIN] || slot; sys.all = me === 0; };
  const f64 = new Float64Array(1), i32 = new Int32Array(f64.buffer);
  const setTime = (w, ms) => { f64[0] = ms; set(w, i32[0]); set(w + 1, i32[1]); };
  const getTime = (w) => { i32[0] = m.I[w]; i32[1] = m.I[w + 1]; return f64[0]; };
  const sizeOf = (n) => (m.I[n + N_SIZE] >>> 0) + m.I[n + N_SIZEH] * 4294967296;
  const setSize = (n, v) => { set(n + N_SIZE, v | 0); set(n + N_SIZEH, Math.floor(v / 4294967296)); };
  const type = (n) => m.I[n + N_MODE] & S_IFMT, isDir = (n) => type(n) === S_IFDIR;
  const can = (n, mask) => sys.all || ((m.I[n + N_MODE] >> 6) & mask) === mask;
  const touch = (n, a) => { const t = date(); if (a) setTime(n + a, t); setTime(n + N_CTIME, t); };

  // Marks what has to be saved, up to the root. Whoever has the mark for something further down has it all the way up already.
  const soil = (n) => { const I = m.I; if (!(I[n + N_NEWS] & N_SELF)) set(n + N_NEWS, I[n + N_NEWS] | N_SELF); if (!isDir(n) && (I[n + N_LINKS] > 1 || !I[n + N_PARENT]) && !I[STRAY]) set(STRAY, 1); above(I[n + N_PARENT]); };
  const above = (d) => { const I = m.I; for (; d && !(I[d + N_NEWS] & N_BELOW); d = I[d + N_PARENT]) set(d + N_NEWS, I[d + N_NEWS] | N_BELOW); };

  // ---- Names: [order, length, bytes...]
  function hash(b, s, e) { let h = 0x811c9dc5; for (let i = s; i < e; i++) h = Math.imul(h ^ b[i], 16777619); h ^= h >>> 15; return h === 0 || h === TOMB ? 2 : h; }
  function newName(b, s = 0, e = b.length) { const w = alloc(e - s); set(w + 1, e - s); const U = m.U; for (let i = s, o = (w + 2) * 4; i < e; i++) U[o++] = b[i]; return w; }
  const nameBytes = (w) => m.U.slice((w + 2) * 4, (w + 2) * 4 + m.I[w + 1]);
  const nameText = (w) => toText(nameBytes(w));

  // ---- Folders: a table of [hash, inode, name], open addressing, never more than three quarters full
  function newInode(mode) {
    const n = alloc(120), I = m.I; I.fill(0, n + 2, n + 32);        // new, so there is nothing to undo
    I[n + N_MODE] = mode; I[n + N_NEWS] = N_NEW; const t = date(); f64[0] = t;
    for (const k of [N_ATIME, N_MTIME, N_CTIME, N_BIRTH]) { I[n + k] = i32[0]; I[n + k + 1] = i32[1]; }
    return n;
  }
  function newTable(cap) { const t = alloc(cap * 12); m.I.fill(0, t + 2, t + 2 + cap * 3); set(t + 1, cap); return t; }
  function find(dir, b, s, e) {
    const I = m.I, t = I[dir + N_TABLE]; if (!t) return 0;
    const cap = I[t + 1], h = hash(b, s, e), len = e - s;
    for (let i = h & (cap - 1); ; i = (i + 1) & (cap - 1)) {
      const p = t + 2 + i * 3, x = I[p];
      if (x === 0) return 0;
      if (x !== h) continue;
      const w = I[p + 2]; if (I[w + 1] !== len) continue;
      const U = m.U, o = (w + 2) * 4 - s; let j = s; while (j < e && U[o + j] === b[j]) j++;
      if (j === e) return p;
    }
  }
  function insert(dir, h, inode, name) {
    let t = m.I[dir + N_TABLE];
    if (!t || (m.I[dir + N_FILL] + 1) * 4 > m.I[t + 1] * 3) {
      let cap = 8; while (cap < (m.I[dir + N_COUNT] + 1) * 2) cap *= 2;
      const nt = newTable(cap), I = m.I;
      if (t) { for (let i = 0, p = t + 2; i < I[t + 1]; i++, p += 3) if (I[p] !== 0 && I[p] !== TOMB) { let q = I[p] & (cap - 1); while (I[nt + 2 + q * 3]) q = (q + 1) & (cap - 1); q = nt + 2 + q * 3; I[q] = I[p]; I[q + 1] = I[p + 1]; I[q + 2] = I[p + 2]; } free(t); }
      set(dir + N_TABLE, nt); set(dir + N_FILL, I[dir + N_COUNT]); t = nt;
    }
    const I = m.I, cap = I[t + 1]; let i = h & (cap - 1); while (I[t + 2 + i * 3] !== 0) i = (i + 1) & (cap - 1);
    const p = t + 2 + i * 3; set(p, h); set(p + 1, inode); set(p + 2, name);
    set(dir + N_COUNT, I[dir + N_COUNT] + 1); set(dir + N_FILL, I[dir + N_FILL] + 1);
  }
  function enter(dir, b, s, e, inode) {                    // a new name for an inode
    if (e - s > 255) fail('ENAMETOOLONG');
    if (!can(dir, 2)) fail('EACCES');
    if (m.I[dir + N_LINKS] === 0) fail('ENOENT');
    const name = newName(b, s, e); insert(dir, hash(b, s, e), inode, name);
    set(inode + N_LINKS, m.I[inode + N_LINKS] + 1); set(inode + N_PARENT, dir); set(inode + N_NAME, name);
    if (isDir(inode)) { set(inode + N_LINKS, 2); set(dir + N_LINKS, m.I[dir + N_LINKS] + 1); }
    touch(dir, N_MTIME); soil(dir); above(dir);
    if (m.I[WATCHES]) note(dir, name, 'rename');
  }
  function drop(dir, p) {                                   // the name at place p of the table is gone
    const I = m.I, inode = I[p + 1], name = I[p + 2];
    if (I[WATCHES]) note(dir, name, 'rename', inode);
    set(p, TOMB); set(p + 1, 0); set(p + 2, 0); set(dir + N_COUNT, I[dir + N_COUNT] - 1);
    if (I[inode + N_NAME] === name) { set(inode + N_NAME, 0); set(inode + N_PARENT, 0); }
    free(name);
    if (isDir(inode)) { set(dir + N_LINKS, I[dir + N_LINKS] - 1); set(inode + N_LINKS, 0); } else set(inode + N_LINKS, I[inode + N_LINKS] - 1);
    touch(inode); touch(dir, N_MTIME); soil(dir); forget(inode);
  }
  function forget(n) {                                      // gives everything back once there is no name and nobody has it open
    const I = m.I; if (I[n + N_LINKS] > 0 || I[n + N_OPENS] > 0) return; if (!(I[n + N_NEWS] & N_KNOWN)) { empty(n); free(n); return; }
    if (I[SAVING]) set(SAVING, 2); else empty(n);           // what is being saved right now stays until that is done
  }
  function empty(n) {
    const I = m.I; if (isDir(n) || type(n) === S_IFLNK) { const t = I[n + N_TABLE]; set(n + N_TABLE, 0); free(t); return; } if (type(n) !== S_IFREG) return;
    for (let i = I[n + N_EXT] - 1; i >= 0; i--) free(I[extent(n, i)]); const more = I[n + N_EXTAB]; set(n + N_EXT, 0); set(n + N_EXTAB, 0); setSize(n, 0); free(more);
  }
  const hold = (n) => set(n + N_OPENS, m.I[n + N_OPENS] + 1);
  const letGo = (n) => { set(n + N_OPENS, m.I[n + N_OPENS] - 1); forget(n); };

  // ---- Paths. walk() leaves where it came to in W.
  const W = { dir: 0, b: null, s: 0, e: 0, at: 0, inode: 0, fd: 0, slash: false };
  const DOT = 46, SLASH = 47;
  function walk(path, follow = true, from) {
    let b = toBytes(path), i = 0, links = 0;
    if (b.length === 0) fail('ENOENT'); if (b.length >= PATH_MAX) fail('ENAMETOOLONG');
    const I = m.I; let dir = b[0] === SLASH ? I[ROOT] : from || I[home + S_CWD] || I[ROOT];
    for (;;) {
      while (b[i] === SLASH) i++;
      const s = i; while (i < b.length && b[i] !== SLASH) i++;
      const e = i; while (b[i] === SLASH) i++;
      const last = i === b.length, slash = last && b[b.length - 1] === SLASH;
      if (type(dir) !== S_IFDIR) fail('ENOTDIR');
      if (s === e) { W.dir = dir; W.s = W.e = 0; W.at = 0; W.inode = dir; W.fd = 0; W.slash = slash; return dir; }
      if (!can(dir, 1)) fail('EACCES');
      if (b[s] === DOT && (e === s + 1 || (e === s + 2 && b[s + 1] === DOT))) {
        if (e === s + 2) { dir = dir === I[ROOT] ? dir : I[dir + N_PARENT] || fail('ENOENT'); }
        if (last) { W.dir = dir; W.s = W.e = 0; W.b = b; W.at = 0; W.inode = dir; W.fd = 0; W.slash = slash; return dir; }
        continue;
      }
      if (e - s > 255) fail('ENAMETOOLONG');
      if (dir === I[FD_DIR]) {                               // /proc/self/fd/3
        const f = ofd(+toText(b.subarray(s, e))) || fail('ENOENT');
        const n = I[f + F_TYPE] === T_FILE ? I[f + F_OBJ] : 0;
        if (!last) { if (!n) fail('ENOTDIR'); dir = n; continue; }
        W.dir = dir; W.b = b; W.s = s; W.e = e; W.at = 0; W.fd = f; W.inode = n; W.slash = slash; return n;
      }
      const at = find(dir, b, s, e), n = at ? I[at + 1] : 0;
      if (n && type(n) === S_IFLNK && (!last || follow || slash)) {
        if (++links > 40) fail('ELOOP');
        const t = nameBytes(I[n + N_TABLE]), rest = b.subarray(e), nb = new Uint8Array(t.length + rest.length); nb.set(t); nb.set(rest, t.length);
        b = nb; i = 0; if (b[0] === SLASH) dir = I[ROOT]; continue;
      }
      if (last) { W.dir = dir; W.b = b; W.s = s; W.e = e; W.at = at; W.inode = n; W.fd = 0; W.slash = slash; if (n && slash && !isDir(n)) fail('ENOTDIR'); return n; }
      if (!n) fail('ENOENT');
      dir = n;
    }
  }
  const must = (path, follow) => { const n = walk(path, follow); if (!n && !W.fd) fail('ENOENT'); return n; };
  function pathOf(n) {
    const I = m.I; let s = ''; if (n === I[ROOT]) return '/';
    while (n !== I[ROOT]) { if (!I[n + N_NAME]) fail('ENOENT'); s = '/' + nameText(I[n + N_NAME]) + s; n = I[n + N_PARENT]; }
    return s;
  }

  // ---- Contents
  const extent = (n, i) => (m.I[n + N_EXTAB] ? m.I[n + N_EXTAB] + 2 : n + N_INLINE) + i * 2;
  const capacity = (n) => { const c = m.I[n + N_EXT]; return c ? m.I[extent(n, c - 1) + 1] : 0; };
  function reserve(n, bytes) {
    let cap = capacity(n);
    while (cap < bytes) {
      // Little by little it doubles, up to pieces of 4 MB, and what is asked for at once is taken nearly exactly
      const want = Math.max(bytes - cap, Math.min(cap >> 1, (4 << 20) - 8), 56); let o = Math.min(22, 32 - Math.clz32(Math.min(want, 1 << 22) + 7));
      if (o > 12 && want < (1 << o) * 0.7) o--;
      const c = m.I[n + N_EXT], tab = m.I[n + N_EXTAB], room = tab ? m.room(tab) >> 3 : 4;
      if (c === room) { const t = alloc(room * 16, true), from = extent(n, 0); for (let i = 0; i < c * 2; i++) m.I[t + 2 + i] = m.I[from + i]; set(n + N_EXTAB, t); if (tab) free(tab); }
      const w = m.allocOrder(o, true), p = extent(n, c);
      cap += (1 << o) - 8; set(p, w); set(p + 1, cap); set(n + N_EXT, c + 1);
    }
  }
  function each(n, from, to, f) {                           // f(offset in shared memory, offset in the file, length)
    const I = m.I, c = I[n + N_EXT]; let lo = 0, hi = c - 1;
    while (lo < hi) { const k = (lo + hi) >> 1; if (I[extent(n, k) + 1] > from) hi = k; else lo = k + 1; }
    for (let i = lo; from < to && i < c; i++) {
      const p = extent(n, i), end = I[p + 1], start = i ? I[p - 1] : 0, k = Math.min(end, to) - from;
      f((I[p] + 2) * 4 + from - start, from, k); from += k;
    }
  }
  const zero = (n, from, to) => { if (from < to) each(n, from, to, (a, _, k) => m.U.fill(0, a, a + k)); };
  function readAt(n, pos, to, off, len) {
    const size = sizeOf(n); if (pos >= size) return 0;
    len = Math.min(len, size - pos); const cap = capacity(n), end = pos + len;
    if (pos < cap) each(n, pos, Math.min(end, cap), (a, at, k) => { const o = off + at - pos; if (k < 64) { const U = m.U; for (let i = 0; i < k; i++) to[o + i] = U[a + i]; } else to.set(m.U.subarray(a, a + k), o); });
    if (end > cap) to.fill(0, off + Math.max(cap - pos, 0), off + len);     // never written, so it is nought
    return len;
  }
  function writeAt(n, pos, src, off, len) {
    if (len === 0) return 0;
    const size = sizeOf(n), cap = capacity(n), end = pos + len;
    if (end > 2 ** 31) fail(pos >= 2 ** 40 ? 'EFBIG' : 'ENOSPC');
    reserve(n, end); const now = capacity(n);
    if (size > cap) zero(n, cap, Math.min(size, now));
    if (pos > size) zero(n, size, Math.min(pos, now));
    each(n, pos, end, (a, at, k) => m.U.set(src.subarray(off + at - pos, off + at - pos + k), a));
    if (end > size) setSize(n, end);
    const t = date(); setTime(n + N_MTIME, t); setTime(n + N_CTIME, t);
    return len;
  }
  function cut(n, len) {
    const size = sizeOf(n);
    if (len > size) zero(n, size, Math.min(len, capacity(n)));
    else { let c = m.I[n + N_EXT]; while (c && (c > 1 ? m.I[extent(n, c - 2) + 1] : 0) >= len) { free(m.I[extent(n, c - 1)]); c--; } set(n + N_EXT, c); if (!c && m.I[n + N_EXTAB]) { free(m.I[n + N_EXTAB]); set(n + N_EXTAB, 0); } }
    setSize(n, len); touch(n, N_MTIME);
  }
  const changed = (n) => { const I = m.I; soil(n); if (I[WATCHES]) note(I[n + N_PARENT], I[n + N_NAME], 'change', n); };

  // ---- Watching: a list of [slot, inode, deep, id]. Whoever changes something sends the watchers a message.
  function note(dir, name, event, inode) {
    const I = m.I;
    for (let w = I[WATCHES]; w; w = I[w + W_NEXT]) {
      const at = I[w + W_INODE]; let rel;
      if (at === inode || (at === dir && dir)) rel = name ? nameText(name) : '';
      else if (I[w + W_DEEP]) { let d = dir, s = name ? nameText(name) : ''; while (d && d !== at && d !== I[ROOT]) { s = nameText(I[d + N_NAME]) + '/' + s; d = I[d + N_PARENT]; } if (d === at) rel = s; else continue; } else continue;
      const s = I[w + W_SLOT], msg = { t: 'watch', id: I[w + W_ID], event, name: rel };
      const count = I[SLOT0 + s * SLOT_SIZE + S_COUNT]; if (count > 16384 || (count && event === 'change' && m.lastMessage(s) === stringify(msg))) continue;
      m.post(s, msg);
    }
  }
  sys.watch = (path, deep, id) => tx(() => { const n = must(path), w = alloc(28); set(w + W_NEXT, m.I[WATCHES]); set(w + W_SLOT, me); set(w + W_INODE, n); set(w + W_DEEP, deep ? 1 : 0); set(w + W_ID, id); hold(n); set(WATCHES, w); return isDir(n); });
  function unwatch(which) { let prev = WATCHES; for (let w = m.I[WATCHES]; w;) { const next = m.I[w + W_NEXT]; if (which(w)) { set(prev, next); letGo(m.I[w + W_INODE]); free(w); } else prev = w + W_NEXT; w = next; } }
  sys.unwatch = (id) => tx(() => unwatch((w) => m.I[w + W_SLOT] === me && m.I[w + W_ID] === id));

  // ---- Letterboxes: a pair for each channel of messages, so that a thread can also take a message while it is stopped.
  // [next, for each side: first, last, the slot that reads it, whether it is shut], and a letter is [length, next, kind, bytes]
  const B_NEXT = 2, B_PREV = 11, side = (b, s) => b + 3 + s * 4;
  sys.newBoxes = () => tx(() => { const b = alloc(48); m.I.fill(0, b + 2, b + 14); set(b + B_NEXT, m.I[BOXES]); if (m.I[BOXES]) set(m.I[BOXES] + B_PREV, b); set(BOXES, b); for (const s of [0, 1]) set(side(b, s) + 2, me); return b; });
  function shutBox(b, s) {
    const I = m.I, x = side(b, s), y = side(b, 1 - s); if (I[x + 3]) return; set(x + 3, 1); for (let l = I[x]; l;) { const n = I[l + 2]; free(l); l = n; } set(x, 0); set(x + 1, 0);
    if (!I[y + 3]) return wake(I[y + 2]);
    if (I[b + B_PREV]) set(I[b + B_PREV] + B_NEXT, I[b + B_NEXT]); else set(BOXES, I[b + B_NEXT]); if (I[b + B_NEXT]) set(I[b + B_NEXT] + B_PREV, I[b + B_PREV]); free(b);
  }
  sys.box = {
    own: (b, s, slot_ = me) => tx(() => { set(side(b, s) + 2, slot_); }), reader: (b, s) => m.I[side(b, s) + 2], shut: (b, s) => tx(() => shutBox(b, s)),
    // Into the box of the other side
    post: (b, s, kind, bytes) => tx(() => { const x = side(b, 1 - s), I = m.I; if (I[x + 3]) return false; const l = alloc(bytes.length + 8); I[l + 1] = bytes.length; I[l + 2] = 0; I[l + 3] = kind; m.U.set(bytes, (l + 4) * 4); if (I[x + 1]) set(I[x + 1] + 2, l); else set(x, l); set(x + 1, l); wake(I[x + 2]); return true; }),
    look: (b, s) => tx(() => { const l = m.I[side(b, s)]; return l ? m.I[l + 3] : m.I[side(b, 1 - s) + 3] ? -2 : -1; }),      // the kind of the first letter. -1: none, -2: none, and the other side is shut
    take: (b, s) => tx(() => { const x = side(b, s), I = m.I, l = I[x]; if (!l) return null; const n = I[l + 2]; set(x, n); if (!n) set(x + 1, 0); free(l); return m.U.slice((l + 4) * 4, (l + 4) * 4 + I[l + 1]); }),
  };

  // ---- Descriptors
  const table = (s = home) => m.I[s + S_FDS];
  function ofd(fd, s) { const t = table(s); return t && fd >= 0 && fd < m.room(t) >> 2 && Number.isInteger(fd) ? m.I[t + 2 + fd] : 0; }
  const file = (fd) => ofd(fd) || fail('EBADF');
  function place(f, fd = -1, s = home) {
    let t = table(s), room = t ? m.room(t) >> 2 : 0;
    if (fd < 0) { fd = 0; while (fd < room && m.I[t + 2 + fd]) fd++; }
    if (fd > 65535) fail('EMFILE');
    if (fd >= room) { const nt = alloc(Math.max(56, (fd + 1) * 4, room * 8)), n = m.room(nt) >> 2, I = m.I; for (let i = 0; i < n; i++) I[nt + 2 + i] = i < room ? I[t + 2 + i] : 0; set(s + S_FDS, nt); if (t) free(t); t = nt; }
    set(t + 2 + fd, f); set(f + F_REFS, m.I[f + F_REFS] + 1); return fd;
  }
  function newOfd(kind, flags, obj, obj2 = 0) { const f = alloc(40); m.I.fill(0, f + 2, f + 12); set(f + F_TYPE, kind); set(f + F_FLAGS, flags); set(f + F_OBJ, obj); set(f + F_OBJ2, obj2); return f; }
  function unref(f) {
    const I = m.I, r = I[f + F_REFS] - 1; set(f + F_REFS, r); if (r > 0) return;
    const a = I[f + F_OBJ], b = I[f + F_OBJ2];
    if (I[f + F_TYPE] === T_FILE) letGo(a); else if (I[f + F_TYPE] === T_TTY) ttyUnref(a); else { if (a) leave(a, P_READERS); if (b) leave(b, P_WRITERS); }
    free(f);
  }
  sys.close = (fd) => tx(() => { const f = file(fd); set(table() + 2 + fd, 0); unref(f); });
  sys.dup = (fd, to = -1) => tx(() => { const f = file(fd); if (to === fd) return fd; if (to >= 0 && ofd(to)) sys.close(to); return place(f, to); });
  sys.fds = () => tx(() => { const t = table(), r = []; if (t) for (let i = 0, n = m.room(t) >> 2; i < n; i++) if (m.I[t + 2 + i]) r.push(i); return r; });
  // What a descriptor is: a file, a pipe, a terminal
  sys.kind = (fd) => tx(() => { const f = ofd(fd); if (!f) return 'INVALID'; const k = m.I[f + F_TYPE]; return k === T_TTY ? 'TTY' : k === T_PIPE ? (m.I[f + F_FLAGS] & O_TCP ? 'TCP' : 'PIPE') : type(m.I[f + F_OBJ]) === S_IFCHR ? 'UNKNOWN' : 'FILE'; });
  sys.atOnce = (fd) => tx(() => !!(m.I[file(fd) + F_FLAGS] & O_NONBLOCK));      // whoever opened it doesn't want to wait
  sys.same = (a, b) => tx(() => file(a) === file(b));

  sys.open = (path, flags, mode = 0o666) => tx(() => {
    const acc = flags & 3, want = (acc !== 1 ? 4 : 0) | (acc !== 0 ? 2 : 0);
    let n = walk(path, !(flags & O_NOFOLLOW) && !((flags & O_CREAT) && (flags & O_EXCL)));
    if (W.fd && !n) return place(W.fd);                      // /dev/stdin, when it is a pipe or a terminal
    if (!n) {
      if (!(flags & O_CREAT)) fail('ENOENT'); if (W.slash) fail('EISDIR');
      const { dir, b, s, e } = W; n = newInode(S_IFREG | (mode & 0o7777 & ~sys.umask)); enter(dir, b, s, e, n);
    } else {
      if ((flags & O_CREAT) && (flags & O_EXCL)) fail('EEXIST');
      const t = type(n); if (t === S_IFLNK) fail('ELOOP'); if (t === S_IFSOCK) fail('ENXIO');
      if (t === S_IFDIR && (acc || flags & O_CREAT)) fail('EISDIR'); if (t !== S_IFDIR && flags & O_DIRECTORY) fail('ENOTDIR');
      if (!can(n, want)) fail('EACCES');
      if (m.I[n + N_DEV] === DEV_TTY) { const y = m.I[home + S_TTY] || fail('ENXIO'); set(y + Y_REFS, m.I[y + Y_REFS] + 1); return place(newOfd(T_TTY, acc | (flags & O_NONBLOCK), y)); }
      if (flags & O_TRUNC && t === S_IFREG && acc) { cut(n, 0); changed(n); }
    }
    hold(n); return place(newOfd(T_FILE, flags & ~(O_CREAT | O_EXCL | O_TRUNC), n));
  });
  const getPos = (f) => (m.I[f + F_POS] >>> 0) + m.I[f + F_POSH] * 4294967296, setPos = (f, v) => { set(f + F_POS, v | 0); set(f + F_POSH, Math.floor(v / 4294967296)); };
  // read and write give AGAIN when a pipe or a terminal isn't ready. Then the bell rings as soon as it is.
  sys.read = (fd, to, off, len, pos = -1) => tx(() => {
    const f = file(fd), I = m.I, k = I[f + F_TYPE], n = I[f + F_OBJ];
    if ((I[f + F_FLAGS] & 3) === 1) fail('EBADF');
    if (k !== T_FILE) { if (pos >= 0) fail('ESPIPE'); if (k === T_TTY) return pipeRead(I[n + Y_IN], to, off, len); return n ? pipeRead(n, to, off, len) : fail('EBADF'); }
    if (isDir(n)) fail('EISDIR'); if (type(n) === S_IFCHR) return endless(n, to, off, len);
    const at = pos >= 0 ? pos : getPos(f), r = readAt(n, at, to, off, len); if (pos < 0) setPos(f, at + r); return r;
  });
  sys.write = (fd, src, off = 0, len = src.length - off, pos = -1) => {
    // Large pieces are cut, so that nobody holds the lock for long
    if (len > (8 << 20) && sys.kind(fd) === 'FILE') { let d = 0; while (d < len) { const k = sys.write(fd, src, off + d, Math.min(8 << 20, len - d), pos < 0 ? -1 : pos + d); d += k; } return d; }
    return tx(() => {
      const f = file(fd), I = m.I, k = I[f + F_TYPE], n = I[f + F_OBJ];
      if ((I[f + F_FLAGS] & 3) === 0) fail('EBADF');
      if (k !== T_FILE) { if (pos >= 0) fail('ESPIPE'); if (k === T_TTY) return ttyWrite(n, src, off, len); const p = I[f + F_OBJ2]; if (!p) return fail(I[f + F_FLAGS] & O_TCP ? 'EPIPE' : 'EBADF');
        if (I[f + F_FLAGS] & O_TCP && !I[p + P_READERS] && !I[p + P_RESET]) { set(p + P_RESET, 2); return Math.min(len, PIPE_SIZE); }      // the first bytes for somebody who has gone get lost, and only then one hears of it
        return pipeWrite(p, src, off, len); }
      if (type(n) === S_IFCHR) return len;
      const end = I[f + F_FLAGS] & O_APPEND, at = end ? sizeOf(n) : pos >= 0 ? pos : getPos(f);
      writeAt(n, at, src, off, len); if (pos < 0) setPos(f, at + len); if (len) changed(n); return len;
    });
  };
  // /dev/zero and /dev/urandom never end
  const random = globalThis.crypto?.getRandomValues.bind(globalThis.crypto);
  function endless(n, to, off, len) { const d = m.I[n + N_DEV]; if (d === DEV_ZERO) { to.fill(0, off, off + len); return len; } if (d !== DEV_RANDOM) return 0; for (let i = 0; i < len; i += 65536) { const b = new Uint8Array(Math.min(65536, len - i)); random(b); to.set(b, off + i); } return len; }
  sys.seek = (fd, pos) => tx(() => setPos(file(fd), pos));
  // For node:wasi: where the next read begins, the two flags that can be set later, and whether reading or writing would wait. If it would,
  // the bell rings as soon as it wouldn't any more.
  sys.tell = (fd) => tx(() => getPos(file(fd)));
  sys.setFlags = (fd, flags) => tx(() => { const f = file(fd); set(f + F_FLAGS, (m.I[f + F_FLAGS] & ~(O_APPEND | O_NONBLOCK)) | (flags & (O_APPEND | O_NONBLOCK))); });
  sys.ready = (fd, write) => tx(() => {
    const f = file(fd), I = m.I, k = I[f + F_TYPE], n = I[f + F_OBJ]; if (k === T_FILE) return true;
    const p = k === T_TTY ? I[n + (write ? Y_OUT : Y_IN)] : write ? I[f + F_OBJ2] : n; if (!p) return true;
    const ok = write ? I[p + P_LEN] < PIPE_SIZE - 4096 || !I[p + P_READERS] : I[p + P_LEN] > 0 || I[p + P_EOF] > 0 || !I[p + P_WRITERS] || !!I[p + P_RESET]; if (!ok) waitFor(p + (write ? P_WWAIT : P_RWAIT)); return ok;
  });

  // ---- Pipes: a ring of 64 KB, which comes with the first byte
  function newPipe() { const p = alloc(120); m.I.fill(0, p + 2, p + 32); return p; }
  const waitFor = (w) => { const k = w + (me >> 5), v = m.I[k] | (1 << (me & 31)); if (m.I[k] !== v) set(k, v); };
  function wakeAll(w) { for (let k = 0; k < 8; k++) { let b = m.I[w + k]; if (!b) continue; set(w + k, 0); for (let i = 0; i < 32; i++) if (b & (1 << i)) wake(k * 32 + i); } }
  function pipeRead(p, to, off, len) {
    const I = m.I, have = I[p + P_LEN]; if (I[p + P_RESET]) fail('ECONNRESET');
    if (!have) { if (I[p + P_EOF]) { set(p + P_EOF, I[p + P_EOF] - 1); return 0; } if (I[p + P_WRITERS] === 0) return 0; waitFor(p + P_RWAIT); return AGAIN; }
    const k = Math.min(len, have), head = I[p + P_HEAD], a = (I[p + P_RING] + 2) * 4, first = Math.min(k, PIPE_SIZE - head);
    to.set(m.U.subarray(a + head, a + head + first), off); if (k > first) to.set(m.U.subarray(a, a + k - first), off + first);
    set(p + P_HEAD, (head + k) % PIPE_SIZE); set(p + P_LEN, have - k); wakeAll(p + P_WWAIT); return k;
  }
  function pipeWrite(p, src, off, len) {
    if (m.I[p + P_RESET] === 1) fail('ECONNRESET'); if (m.I[p + P_READERS] === 0) fail('EPIPE'); if (!len) return 0;
    if (!m.I[p + P_RING]) set(p + P_RING, alloc(PIPE_SIZE));
    const I = m.I, have = I[p + P_LEN], space = PIPE_SIZE - have;
    if (space < Math.min(len, 4096)) { waitFor(p + P_WWAIT); return AGAIN; }
    const k = Math.min(len, space), at = (I[p + P_HEAD] + have) % PIPE_SIZE, a = (I[p + P_RING] + 2) * 4, first = Math.min(k, PIPE_SIZE - at);
    m.U.set(src.subarray(off, off + first), a + at); if (k > first) m.U.set(src.subarray(off + first, off + k), a);
    set(p + P_LEN, have + k); wakeAll(p + P_RWAIT); return k;
  }
  function leave(p, which) {
    set(p + which, m.I[p + which] - 1); if (m.I[p + which] > 0) return;
    wakeAll(p + P_RWAIT); wakeAll(p + P_WWAIT);
    if (!m.I[p + P_READERS] && !m.I[p + P_WRITERS]) { free(m.I[p + P_RING]); free(p); }
  }
  // pipe() gives [read, write]; both ways: two ends that read and write
  sys.pipe = (both, tcp) => tx(() => {
    const p = newPipe(), q = both ? newPipe() : 0;
    set(p + P_READERS, 1); set(p + P_WRITERS, 1); if (q) { set(q + P_READERS, 1); set(q + P_WRITERS, 1); }
    const f = both ? 2 | (tcp ? O_TCP : 0) : 0; return [place(newOfd(T_PIPE, f, p, q)), place(newOfd(T_PIPE, both ? f : 1, q, p))];
  });
  sys.shutdown = (fd) => tx(() => { const f = file(fd), w = m.I[f + F_OBJ2]; if (m.I[f + F_TYPE] === T_PIPE && w) { set(f + F_OBJ2, 0); leave(w, P_WRITERS); } });
  // Hangs up at once: what is on its way is lost, and the other side is told so
  sys.reset = (fd) => tx(() => { const f = file(fd); for (const p of [m.I[f + F_OBJ], m.I[f + F_OBJ2]]) if (p) { set(p + P_RESET, 1); set(p + P_LEN, 0); wakeAll(p + P_RWAIT); wakeAll(p + P_WWAIT); } });
  sys.hasReader = (fd) => tx(() => { const p = m.I[file(fd) + F_OBJ2]; return !!p && m.I[p + P_READERS] > 0; });
  sys.pending = (fd) => tx(() => { const f = file(fd); return m.I[f + F_TYPE] === T_PIPE ? m.I[m.I[f + F_OBJ] + P_LEN] : 0; });

  // ---- Terminals. The kernel puts typed lines into the first pipe, and takes what is printed out of the second.
  sys.newTty = (cols, rows, number) => tx(() => {
    const y = alloc(40); m.I.fill(0, y + 2, y + 12); const a = newPipe(), b = newPipe(); set(a + P_READERS, 1); set(a + P_WRITERS, 1); set(b + P_READERS, 1); set(b + P_WRITERS, 1);
    set(y + Y_IN, a); set(y + Y_OUT, b); set(y + Y_COLS, cols); set(y + Y_ROWS, rows); set(y + Y_NUMBER, number); set(y + Y_REFS, 1); return y;
  });
  function ttyUnref(y) { const r = m.I[y + Y_REFS] - 1; set(y + Y_REFS, r); if (r > 0) return; for (const p of [m.I[y + Y_IN], m.I[y + Y_OUT]]) { free(m.I[p + P_RING]); free(p); } free(y); }
  function ttyWrite(y, src, off, len) {                      // a new line begins at the left
    if (m.I[y + Y_RAW] === 1) return pipeWrite(m.I[y + Y_OUT], src, off, len);
    const p = m.I[y + Y_OUT], n = Math.min(len, 16384), out = new Uint8Array(n * 2); let k = 0;
    for (let i = off; i < off + n; i++) { if (src[i] === 10) out[k++] = 13; out[k++] = src[i]; }
    if (k && PIPE_SIZE - m.I[p + P_LEN] < k) { waitFor(p + P_WWAIT); return AGAIN; }
    pipeWrite(p, out, 0, k); return n;
  }
  const taken = new Uint8Array(PIPE_SIZE);
  sys.tty = {                                                 // by address, for the kernel
    type: (y, b) => tx(() => { let d = 0; while (d < b.length) { const k = pipeWrite(m.I[y + Y_IN], b, d, b.length - d); if (k === AGAIN) break; d += k; } return d; }),
    eof: (y) => tx(() => { const p = m.I[y + Y_IN]; set(p + P_EOF, m.I[p + P_EOF] + 1); wakeAll(p + P_RWAIT); }),
    flush: (y) => tx(() => { const p = m.I[y + Y_IN]; set(p + P_LEN, 0); set(p + P_EOF, 0); }),
    echo: (y, b) => tx(() => ttyWrite(y, b, 0, b.length)),
    take: (y) => { const k = tx(() => pipeRead(m.I[y + Y_OUT], taken, 0, PIPE_SIZE)); return k > 0 ? taken.slice(0, k) : null; },
    get: (y) => tx(() => ({ raw: m.I[y + Y_RAW], cols: m.I[y + Y_COLS], rows: m.I[y + Y_ROWS], front: m.I[y + Y_FRONT], number: m.I[y + Y_NUMBER] })),
    size: (y, c, r) => tx(() => { set(y + Y_COLS, c); set(y + Y_ROWS, r); }), front: (y, g) => tx(() => set(y + Y_FRONT, g)),
    unref: (y) => tx(() => ttyUnref(y)), openFor: (y, s, fds) => tx(() => { const at = SLOT0 + s * SLOT_SIZE; for (const fd of fds) { set(y + Y_REFS, m.I[y + Y_REFS] + 1); place(newOfd(T_TTY, 2, y), fd, at); } }),
  };
  const ttyOf = (fd) => { const f = file(fd); return m.I[f + F_TYPE] === T_TTY ? m.I[f + F_OBJ] : fail('ENOTTY'); };
  sys.ttySize = (fd) => tx(() => { const y = ttyOf(fd); return [m.I[y + Y_COLS], m.I[y + Y_ROWS]]; });
  sys.ttyRaw = (fd, raw) => tx(() => { const y = ttyOf(fd), was = m.I[y + Y_RAW]; set(y + Y_RAW, raw); return was; });   // 0 lines, 1 raw, 2 raw but with \n as in lines
  sys.ttyFront = (fd, g) => tx(() => { const y = ttyOf(fd); if (g !== undefined) set(y + Y_FRONT, g); return m.I[y + Y_FRONT]; });

  // ---- The rest of what Linux offers for files
  const DEVS = { file: 1, pipe: 14, tty: 24 };
  function fill(n) {
    const I = m.I, size = isDir(n) ? 4096 : type(n) === S_IFLNK ? I[I[n + N_TABLE] + 1] : sizeOf(n), dev = I[n + N_DEV];
    return { dev: DEVS.file, mode: I[n + N_MODE], nlink: I[n + N_LINKS], uid: 1000, gid: 1000, rdev: dev ? { [DEV_NULL]: 259, [DEV_ZERO]: 261, [DEV_RANDOM]: 265 }[dev] ?? 1280 : 0, blksize: 4096, ino: n >> 5, size, blocks: type(n) === S_IFREG ? Math.ceil(Math.min(size, capacity(n)) / 4096) * 8 : isDir(n) ? 8 : 0,
      atime: getTime(n + N_ATIME), mtime: getTime(n + N_MTIME), ctime: getTime(n + N_CTIME), birth: getTime(n + N_BIRTH) };
  }
  function fillFd(f) {
    const I = m.I, k = I[f + F_TYPE]; if (k === T_FILE) return fill(I[f + F_OBJ]);
    const t = date(), y = I[f + F_OBJ];
    return { dev: DEVS[k === T_TTY ? 'tty' : 'pipe'], mode: k === T_TTY ? S_IFCHR | 0o620 : (I[f + F_FLAGS] & 3) === 2 ? S_IFSOCK | 0o777 : S_IFIFO | 0o600, nlink: 1, uid: 1000, gid: 1000, rdev: k === T_TTY ? 34816 + I[y + Y_NUMBER] : 0, blksize: k === T_TTY ? 1024 : 4096, ino: f >> 4, size: 0, blocks: 0, atime: t, mtime: t, ctime: t, birth: t };
  }
  sys.stat = (path, follow = true) => tx(() => { const n = must(path, follow); return n ? fill(n) : fillFd(W.fd); });
  sys.fstat = (fd) => tx(() => fillFd(file(fd)));
  sys.exists = (path) => tx(() => { try { return !!(walk(path) || W.fd); } catch (e) { if (e instanceof Errno) return false; throw e; } });
  sys.what = (path) => tx(() => { try { const n = walk(path); return n ? (isDir(n) ? 1 : 0) : W.fd ? 0 : -2; } catch (e) { if (e instanceof Errno) return -2; throw e; } });
  sys.access = (path, mode) => tx(() => { const n = must(path); if (n && !can(n, mode & 7)) fail('EACCES'); });
  sys.readFile = (path) => tx(() => {
    const n = must(path); if (!n) { const fd = place(W.fd); return fd; }      // a pipe: the caller reads it to its end
    if (isDir(n)) fail('EISDIR'); if (!can(n, 4)) fail('EACCES'); if (type(n) === S_IFCHR) { if (m.I[n + N_DEV] === DEV_TTY) return -1; return new Uint8Array(0); }
    const size = sizeOf(n); if (size > 2 ** 31) fail('EFBIG'); const b = new Uint8Array(size); readAt(n, 0, b, 0, size); return b;
  });
  sys.readdir = (path, types) => tx(() => {
    const n = must(path), I = m.I; if (!n || !isDir(n)) fail('ENOTDIR'); if (!can(n, 4)) fail('EACCES');
    if (n === I[FD_DIR]) return sys.fds().map((x) => [toBytes(String(x)), S_IFLNK]);
    const t = I[n + N_TABLE], r = []; if (t) for (let i = 0, p = t + 2; i < I[t + 1]; i++, p += 3) if (I[p] !== 0 && I[p] !== TOMB) r.push([nameBytes(I[p + 2]), types ? type(I[p + 1]) : 0]);
    return r.sort((a, b) => { a = a[0]; b = b[0]; const k = Math.min(a.length, b.length); for (let i = 0; i < k; i++) if (a[i] !== b[i]) return a[i] - b[i]; return a.length - b.length; });
  });
  sys.mkdir = (path, mode = 0o777) => tx(() => { if (walk(path, false) || W.fd) fail('EEXIST'); const { dir, b, s, e } = W; enter(dir, b, s, e, newInode(S_IFDIR | (mode & 0o1777 & ~sys.umask))); });
  // The name of a socket in the file system. Gives the number of its inode, by which the kernel knows it
  sys.makeSocket = (path) => tx(() => { if (walk(path, false) || W.fd) fail('EADDRINUSE'); const { dir, b, s, e } = W, n = newInode(S_IFSOCK | (0o777 & ~sys.umask)); enter(dir, b, s, e, n); return n >> 5; });
  sys.symlink = (target, path) => tx(() => { if (walk(path, false) || W.fd) fail('EEXIST'); const { dir, b, s, e } = W; const t = toBytes(target); if (!t.length) fail('ENOENT'); const n = newInode(S_IFLNK | 0o777); set(n + N_TABLE, newName(t)); enter(dir, b, s, e, n); });
  sys.readlink = (path) => tx(() => { const n = must(path, false); if (W.fd) return toBytes(n ? pathOf(n) : `${m.I[W.fd + F_TYPE] === T_TTY ? '/dev/pts/' + m.I[m.I[W.fd + F_OBJ] + Y_NUMBER] : `pipe:[${W.fd >> 4}]`}`); if (type(n) !== S_IFLNK) fail('EINVAL'); return nameBytes(m.I[n + N_TABLE]); });
  sys.link = (from, to) => tx(() => { const n = must(from, false); if (!n) fail('EXDEV'); if (isDir(n)) fail('EPERM'); if (walk(to, false) || W.fd) fail('EEXIST'); const { dir, b, s, e } = W; enter(dir, b, s, e, n); touch(n); });
  sys.unlink = (path) => tx(() => { const n = must(path, false); if (!W.at) fail(W.fd ? 'EPERM' : 'EISDIR'); if (isDir(n)) fail('EISDIR'); if (!can(W.dir, 2)) fail('EACCES'); drop(W.dir, W.at); });
  sys.rmdir = (path) => tx(() => { const n = must(path, false); if (!n || !isDir(n)) fail('ENOTDIR'); if (!W.at) fail(n === m.I[ROOT] ? 'EBUSY' : 'EINVAL'); if (m.I[n + N_COUNT]) fail('ENOTEMPTY'); if (!can(W.dir, 2)) fail('EACCES'); drop(W.dir, W.at); });
  sys.rename = (from, to) => tx(() => {
    const n = must(from, false), a = { ...W }; if (!a.at) fail('EBUSY');
    const o = walk(to, false), z = { ...W }; if (o && !z.at) fail('EBUSY'); if (z.fd) fail('EPERM');
    if (o === n) return;
    if (!can(a.dir, 2) || !can(z.dir, 2)) fail('EACCES');
    if (isDir(n)) { for (let d = z.dir; d && d !== m.I[ROOT]; d = m.I[d + N_PARENT]) if (d === n) fail('EINVAL'); if (o && !isDir(o)) fail('ENOTDIR'); if (o && m.I[o + N_COUNT]) fail('ENOTEMPTY'); } else if (o && isDir(o)) fail('EISDIR'); else if (z.slash) fail('ENOTDIR');
    hold(n);
    const links = m.I[n + N_LINKS];
    if (o) drop(z.dir, z.at);
    drop(a.dir, a.at); if (!isDir(n)) set(n + N_LINKS, links - 1);
    enter(z.dir, z.b, z.s, z.e, n); if (isDir(n)) set(n + N_LINKS, links);
    set(n + N_OPENS, m.I[n + N_OPENS] - 1);
  });
  sys.truncate = (fd, len) => tx(() => { const f = file(fd), n = m.I[f + F_OBJ]; if (m.I[f + F_TYPE] !== T_FILE || type(n) !== S_IFREG || (m.I[f + F_FLAGS] & 3) === 0) fail('EINVAL'); cut(n, len); changed(n); });
  const onEither = (x, follow) => { if (typeof x !== 'number') return must(x, follow); const f = file(x); return m.I[f + F_TYPE] === T_FILE ? m.I[f + F_OBJ] : 0; };
  sys.chmod = (x, mode) => tx(() => { const n = onEither(x, true); if (!n) return; set(n + N_MODE, type(n) | (mode & 0o7777)); touch(n); changed(n); });
  sys.chown = (x, uid, gid, follow) => tx(() => { const n = onEither(x, follow); if ((uid !== 1000 && uid !== -1 && uid !== 4294967295) || (gid !== 1000 && gid !== -1 && gid !== 4294967295)) fail('EPERM'); if (n) { touch(n); changed(n); } });
  sys.utimes = (x, atime, mtime, follow = true) => tx(() => { const n = onEither(x, follow); if (!n) return; const t = date(); setTime(n + N_CTIME, t); for (const [k, v] of [[N_ATIME, atime], [N_MTIME, mtime]]) if (v !== undefined) setTime(n + k, v); changed(n); });
  sys.realpath = (path) => tx(() => { const n = must(path); if (!n) fail('ENOENT'); if (!W.at) return pathOf(n); const d = pathOf(W.dir); return (d === '/' ? '' : d) + '/' + toText(W.b.slice(W.s, W.e)); });
  sys.fdPath = (fd) => tx(() => { const f = file(fd); return m.I[f + F_TYPE] === T_FILE ? pathOf(m.I[f + F_OBJ]) : ''; });
  sys.statfs = (path) => tx(() => { must(path); const free = Math.floor(m.available() / 4096); return { type: 0x01021994, bsize: 4096, blocks: 2 ** 19, bfree: free, bavail: free, files: 2 ** 20, ffree: 2 ** 20 }; });
  sys.chdir = (path, s = home) => tx(() => { const n = must(path); if (!n || !isDir(n)) fail('ENOTDIR'); if (!can(n, 1)) fail('EACCES'); const old = m.I[s + S_CWD]; hold(n); set(s + S_CWD, n); if (old) letGo(old); });
  sys.cwd = () => tx(() => pathOf(m.I[home + S_CWD] || m.I[ROOT]));

  // ---- Made of the above
  sys.writeFile = (path, data, { flags = 1 | O_CREAT | O_TRUNC, mode } = {}) => { const fd = sys.open(path, flags, mode); try { let d = 0; do d += sys.write(fd, data, d, data.length - d); while (d < data.length); } finally { sys.close(fd); } };
  sys.mkdirs = (path, mode) => {                            // gives the first folder that it made
    const p = toText(toBytes(path)), todo = []; let at = p, first;
    for (;;) {
      try { sys.mkdir(at, mode); first = at; break; } catch (e) {
        if (!(e instanceof Errno)) throw e;
        if (e.code === 'EEXIST') { if (sys.what(at) !== 1) fail(todo.length ? 'ENOTDIR' : 'EEXIST'); break; }
        const up = at.replace(/\/+$/, '').replace(/[^/]*$/, '').replace(/(.)\/+$/, '$1'); if (e.code !== 'ENOENT' || !up || up === at) throw e; todo.push(at); at = up;
      }
    }
    while (todo.length) { const t = todo.pop(); try { sys.mkdir(t, mode); first ??= t; } catch (e) { if (e.code !== 'EEXIST') throw e; } }
    return first;
  };
  const join = (a, b) => { const p = toBytes(a), r = new Uint8Array(p.length + 1 + b.length); r.set(p); r[p.length] = SLASH; r.set(b, p.length + 1); return r; };
  sys.join = join;
  sys.removeAll = (path) => { const s = sys.stat(path, false); if (s.ino === m.I[ROOT] >> 5) fail('EBUSY'); if ((s.mode & S_IFMT) !== S_IFDIR) return sys.unlink(path); for (const [n] of sys.readdir(path)) sys.removeAll(join(path, n)); sys.rmdir(path); };
  sys.copyFile = (from, to, excl) => {
    const a = sys.open(from, 0); try { const st = sys.fstat(a); if ((st.mode & S_IFMT) === S_IFDIR) fail('EISDIR');
      if (!excl && sys.exists(to)) { const t = sys.stat(to); if (t.ino === st.ino && t.dev === st.dev) return; }
      const b = sys.open(to, 1 | O_CREAT | (excl ? O_EXCL : 0), st.mode & 0o777); try { sys.truncate(b, 0); const buf = new Uint8Array(Math.min(4 << 20, st.size + 1)); for (let k; (k = sys.read(a, buf, 0, buf.length)) > 0;) sys.write(b, buf, 0, k); sys.chmod(b, st.mode & 0o777); } finally { sys.close(b); } } finally { sys.close(a); }
  };

  // ---- What was worked out once and may help the next program: a folder that has no path. It never takes the last 512 MB
  const keyed = (name) => { const b = toBytes(name); return [b, find(m.I[KEPT], b, 0, b.length)]; };
  sys.recall = (name) => tx(() => { const [, at] = keyed(name); if (!at) return undefined; const n = m.I[at + 1], b = new Uint8Array(sizeOf(n)); readAt(n, 0, b, 0, b.length); return b; });
  sys.keep = (name, data, needed) => { try { tx(() => { const [b, at] = keyed(name); if (at || (!needed && m.available() - data.length < (512 << 20))) return; const n = newInode(S_IFREG | 0o600); enter(m.I[KEPT], b, 0, b.length, n); writeAt(n, 0, data, 0, data.length); }); } catch (e) { if (!(e instanceof Errno)) throw e; } };

  // ---- For save.js, which goes through the tree by the numbers of its inodes
  // The kernel is never ended in the middle of something, so what it notes here for itself doesn't go through the journal
  const known = (n) => { m.I[n + N_NEWS] = N_KNOWN; }, nameless = (n) => m.I[n + N_LINKS] === 0 && m.I[n + N_OPENS] === 0;
  const putOne = (dir, name, mode, mtime, data) => {
    const b = toBytes(name), at = find(dir, b, 0, b.length); if (!b.length || b.includes(SLASH) || name === '.' || name === '..') fail('EINVAL');
    let n = at ? m.I[at + 1] : 0; const kind = mode & S_IFMT;
    if (n && kind === S_IFDIR && isDir(n)) { set(n + N_MODE, mode); soil(n); return n; }
    if (n) { if (isDir(n) && m.I[n + N_COUNT]) fail('EISDIR'); drop(dir, at); }
    if (typeof data === 'number') { enter(dir, b, 0, b.length, data); return data; }      // another name for a file that is there already
    n = newInode(mode); if (kind === S_IFLNK) set(n + N_TABLE, newName(toBytes(data))); enter(dir, b, 0, b.length, n);
    if (kind === S_IFREG && data?.length) writeAt(n, 0, data, 0, data.length); if (mtime !== undefined) setTime(n + N_MTIME, mtime); return n;
  };
  sys.saving = {
    inode: (path) => must(path), news: (n) => m.I[n + N_NEWS] & 7, know: known, atOnce: tx,
    stray: () => { const s = m.I[STRAY]; m.I[STRAY] = 0; return s; },
    soil,
    // Where a path below the folder `home` leads, or null if it leads nowhere. Links on the way are followed, and one at its end isn't. `path` is the one without links
    locate: (home, path) => tx(() => {
      let n; try { n = walk(path, false, home); } catch (e) { if (e instanceof Errno) return null; throw e; }
      const I = m.I, folder = W.dir, name = toText(W.b.subarray(W.s, W.e)); let real = name;
      for (let d = folder; d !== home; d = I[d + N_PARENT]) { if (!I[d + N_NAME] || !I[d + N_PARENT]) return { out: true }; real = nameText(I[d + N_NAME]) + '/' + real; }
      return { path: real, folder, name, n, isFolder: n !== 0 && isDir(n) };
    }),
    // Looks at a folder and ticks off what is new: its mode and time, and [name, inode, mode, news, size, mtime or where a link leads] of all in it but `without`, in the order of the bytes of their names. With `only` it only looks
    take: (n, without, only) => { const I = m.I, t = I[n + N_TABLE], r = []; if (!only) known(n); if (t) for (let i = 0, p = t + 2; i < I[t + 1]; i++, p += 3) if (I[p] !== 0 && I[p] !== TOMB) {
      const x = I[p + 1], name = nameText(I[p + 2]), kind = type(x), was = I[x + N_NEWS] & 7; if (without?.has(name)) continue; if (only) { /* nothing is ticked off */ } else if (kind === S_IFDIR) I[x + N_NEWS] = was | N_KNOWN; else if (kind === S_IFREG) known(x); else I[x + N_NEWS] = 0;
      if (kind === S_IFDIR || kind === S_IFREG || kind === S_IFLNK) r.push([name, x, I[x + N_MODE], was, kind === S_IFREG ? sizeOf(x) : 0, getTime(x + N_MTIME), kind === S_IFLNK ? nameText(I[x + N_TABLE]) : undefined]);
    } return { mode: I[n + N_MODE], mtime: getTime(n + N_MTIME), list: r.sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0) }; },
    size: (n) => tx(() => sizeOf(n)),
    read: (n, pos, to, off, len) => tx(() => readAt(n, pos, to, off, len)),
    letGo: (n) => tx(() => { m.I[n + N_NEWS] &= ~N_KNOWN; if (nameless(n)) forget(n); }),
    begin: () => tx(() => set(SAVING, 1)),
    // `all` gives what is known. What has lost its last name meanwhile gives back its contents
    end: (all) => { if (tx(() => { const s = m.I[SAVING]; set(SAVING, 0); return s; }) === 2) for (const n of all()) tx(() => { if (nameless(n)) empty(n); }); },
    // Puts something into a folder, in place of what has that name, and knows it. A folder that is there stays, with what is in it
    put: (dir, name, mode, mtime, data) => tx(() => { const n = putOne(dir, name, mode, mtime, data); m.I[n + N_NEWS] |= N_KNOWN; return n; }),
    add: (n, data) => { for (let d = 0; d < data.length; d += 8 << 20) tx(() => writeAt(n, sizeOf(n), data, d, Math.min(8 << 20, data.length - d))); },
    time: (n, mtime) => tx(() => { setTime(n + N_MTIME, mtime); }),
  };

  // ---- Only for the kernel
  sys.format = () => tx(() => {
    const r = newInode(S_IFDIR | 0o755); set(ROOT, r); set(r + N_LINKS, 2); const k = newInode(S_IFDIR | 0o700); set(KEPT, k); set(k + N_LINKS, 2);
    for (const d of ['/bin', '/dev', '/etc', '/home', '/proc', '/proc/self', '/proc/self/fd', '/tmp', '/usr', '/usr/bin', '/usr/lib', '/usr/lib/node_modules', '/usr/local']) sys.mkdir(d, 0o755);
    sys.chmod('/tmp', 0o1777);
    for (const [p, d] of [['/dev/null', DEV_NULL], ['/dev/tty', DEV_TTY], ['/dev/zero', DEV_ZERO], ['/dev/urandom', DEV_RANDOM], ['/dev/random', DEV_RANDOM]]) { const n = newInode(S_IFCHR | 0o666); set(n + N_DEV, d); walk(p); enter(W.dir, W.b, W.s, W.e, n); }
    set(FD_DIR, walk('/proc/self/fd')); set(walk('/proc') + N_MODE, S_IFDIR | 0o555);
    ['stdin', 'stdout', 'stderr'].forEach((x, i) => sys.symlink('/proc/self/fd/' + i, '/dev/' + x)); sys.symlink('/proc/self/fd', '/dev/fd');
  });
  sys.newPid = () => tx(() => { const p = m.I[NEXT_PID]; set(NEXT_PID, p + 1); return p; });
  const at = (s) => SLOT0 + s * SLOT_SIZE;
  sys.openSlot = (s, number, parent, cwd, umask, tty) => tx(() => { const w = at(s); for (let i = 0; i < SLOT_SIZE; i++) if (i !== 2) set(w + i, 0); set(w + S_PID, number); set(w + S_STATE, RUNNING); set(w + 9, umask); if (tty) { set(w + S_TTY, tty); set(tty + Y_REFS, m.I[tty + Y_REFS] + 1); } const n = cwd ?? m.I[filesOf(parent) + S_CWD]; if (typeof n === 'string') sys.chdir(n, w); else { hold(n || m.I[ROOT]); set(w + S_CWD, n || m.I[ROOT]); } });
  const filesOf = (s) => m.I[at(s) + S_MAIN] || at(s);
  // Gives descriptor `from` of one program to another as `fd`
  sys.give = (from, fromFd, to, fd) => tx(() => { const f = ofd(fromFd, filesOf(from)) || fail('EBADF'); return place(f, fd, filesOf(to)); });
  sys.openThread = (s, number, main) => tx(() => { const w = at(s); for (let i = 0; i < SLOT_SIZE; i++) if (i !== 2) set(w + i, 0); set(w + S_PID, number); set(w + S_STATE, RUNNING); set(w + S_MAIN, at(main)); });
  sys.newThread = () => tx(() => { const n = m.I[home + S_THREADS] + 1; set(home + S_THREADS, n); return n; });
  sys.closeSlot = (s) => tx(() => {
    const w = at(s), t = table(w), I = m.I;
    if (t) { for (let i = 0, n = m.room(t) >> 2; i < n; i++) if (I[t + 2 + i]) unref(I[t + 2 + i]); free(t); set(w + S_FDS, 0); }
    unwatch((x) => I[x + W_SLOT] === s);
    for (let b = I[BOXES]; b;) { const next = I[b + B_NEXT]; for (const x of [0, 1]) if (I[side(b, x) + 2] === s && !I[side(b, x) + 3]) shutBox(b, x); b = next; }
    for (let b = I[w + 3]; b;) { const n = I[b + 2]; free(b); b = n; } set(w + 3, 0); set(w + 4, 0); set(w + S_COUNT, 0);
    if (I[w + S_WRITING]) { free(I[w + S_WRITING]); set(w + S_WRITING, 0); }
    if (I[w + S_CWD]) { letGo(I[w + S_CWD]); set(w + S_CWD, 0); } if (I[w + S_TTY]) { ttyUnref(I[w + S_TTY]); set(w + S_TTY, 0); }
  });
  sys.freeSlot = (s) => tx(() => { set(at(s) + S_STATE, 0); set(at(s) + S_PID, 0); });
  sys.pathOf = pathOf; sys.isTty = (s) => m.I[at(s) + S_TTY];
  sys.handlers = (mask) => tx(() => { set(slot + 6, mask[0]); set(slot + 7, mask[1]); });
  sys.handles = (s, sig) => (Atomics.load(H, at(s) + 6 + (sig >> 5)) >>> (sig & 31)) & 1;
  return sys;
}
