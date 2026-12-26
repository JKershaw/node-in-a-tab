// fs, fs_dir, fs_event_wrap: src/node_file.cc and its neighbours, over the shared files
import { AGAIN, S_IFMT, S_IFDIR, S_IFLNK, S_IFREG, S_IFCHR, S_IFIFO, S_IFSOCK, O_CREAT, O_TRUNC, O_EXCL, toText, toBytes } from '../files.js';

export function fsBindings(L) {
  const { sys, symbols, uvException, uv, Errno, bindings, HandleWrap, AsyncWrap, ReqWrap, data } = L, values = data.values.fs;
  const { u8 } = L;
  const statValues = new Float64Array(36), bigintStatValues = new BigInt64Array(36), statFsValues = new Float64Array(8), bigintStatFsValues = new BigInt64Array(8);
  const PROMISE = symbols.fs_use_promises_symbol;
  const text = (b, encoding) => encoding === 'buffer' ? L.toBuffer(b) : encoding === undefined || encoding === 'utf8' || encoding === null ? toText(b) : L.toBuffer(b).toString(encoding);
  const plain = (e, sys_, path, dest) => e instanceof Errno ? uvException(e.code, sys_, path, dest) : e;

  // One way through for everything: at once, with a request that is answered later, or with a promise.
  // The work is done at once in any case. Only its answer comes as an event, as it does from Node's threads.
  function call(req, name, path, dest, fn) {
    if (req === undefined) { try { return fn(); } catch (e) { throw plain(e, name, path, dest); } }
    let r, err = null; try { r = fn(); } catch (e) { if (!(e instanceof Errno)) throw e; err = plain(e, name, path, dest); }
    return answer(req, err, r);
  }
  function answer(req, err, r) {
    if (ArrayBuffer.isView(r) && (r === statValues || r === bigintStatValues || r === statFsValues || r === bigintStatFsValues)) r = r.slice();
    if (req === PROMISE) return new Promise((ok, no) => { L.ref(); const w = new AsyncWrap('FSREQPROMISE'); w.f = () => { err ? no(err) : ok(r); }; L.push(() => { L.unref(); w.call('f'); w.gone(); }); });
    req.start(); L.push(() => { if (err) req.done('oncomplete', err); else if (r === undefined) req.done('oncomplete', null); else req.done('oncomplete', null, r); });
  }
  // The same for what may have to wait: a pipe or a terminal. try_() gives AGAIN until it is ready.
  function wait(req, name, try_) {
    if (req === undefined) { let r; try { L.sleepUntil(() => (r = try_()) !== AGAIN); return r; } catch (e) { throw plain(e, name); } }
    let r; try { r = try_(); } catch (e) { return answer(req, plain(e, name)); }
    if (r !== AGAIN) return answer(req, null, r);
    let ok, no; const promise = req === PROMISE ? new Promise((a, b) => { ok = a; no = b; }) : undefined; if (promise) L.ref(); else req.start();
    const p = () => { let r, err; try { r = try_(); } catch (e) { err = plain(e, name); } if (r === AGAIN) return; L.unpoll(p); return () => { if (promise) { L.unref(); err ? no(err) : ok(r); } else err ? req.done('oncomplete', err) : req.done('oncomplete', null, r); }; };
    L.poll(p); return promise;
  }

  function fillStat(s, big, into = big ? bigintStatValues : statValues, at = 0) {
    const w = big ? BigInt : Number, a = into, v = [s.dev, s.mode, s.nlink, s.uid, s.gid, s.rdev, s.blksize, s.ino, s.size, s.blocks];
    for (let i = 0; i < 10; i++) a[at + i] = w(v[i]);
    [s.atime, s.mtime, s.ctime, s.birth].forEach((t, i) => { const sec = Math.floor(t / 1000); a[at + 10 + i * 2] = w(sec); a[at + 11 + i * 2] = w(Math.round((t - sec * 1000) * 1e6)); });
    return a;
  }
  // Descriptors and modes are checked here and not in the library (GetValidatedFd, GetValidFileMode)
  const wrong = (name, what, v) => new (L.loaders.require('internal/errors').codes.ERR_INVALID_ARG_TYPE)(name, what, v), range = (name, what, v) => new (L.loaders.require('internal/errors').codes.ERR_OUT_OF_RANGE)(name, what, v);
  const fdOf = (fd) => { if (typeof fd !== 'number') throw wrong('fd', 'number', fd); if (Number.isFinite(fd) && (fd < 0 || fd > 2147483647)) throw range('fd', '>= 0 && <= 2147483647', fd); if (!Number.isInteger(fd)) throw range('fd', 'an integer', fd); return fd; };
  const modeOf = (mode) => { if (mode === undefined || mode === null) return 0; if (typeof mode !== 'number') throw L.error(TypeError, 'ERR_INVALID_ARG_TYPE', 'mode must be int32 or null/undefined'); if (!Number.isFinite(mode)) throw L.error(RangeError, 'ERR_OUT_OF_RANGE', 'mode is out of range'); if (mode < 0 || mode > 7) throw L.error(RangeError, 'ERR_OUT_OF_RANGE', 'mode is out of range: >= 0 && <= 7'); return mode; };
  const special = new Set(['ENOENT', 'ENOTDIR']);
  const statter = (name, follow) => (path, big, req, throwIfNo) => {
    if (req === undefined && throwIfNo === false) { try { return fillStat(sys.stat(path, follow), big); } catch (e) { if (e instanceof Errno && special.has(e.code)) return undefined; throw plain(e, name, path); } }
    return call(req, name, path, undefined, () => { try { return fillStat(sys.stat(path, follow), big); } catch (e) { if (throwIfNo === false && special.has(e.code)) return undefined; throw e; } });
  };
  const type = (mode) => ({ [S_IFREG]: 1, [S_IFDIR]: 2, [S_IFLNK]: 3, [S_IFIFO]: 4, [S_IFSOCK]: 5, [S_IFCHR]: 6 })[mode & S_IFMT] ?? 0;
  const where = (pos) => typeof pos === 'bigint' ? Number(pos) : typeof pos === 'number' && pos >= 0 ? pos : -1;
  const bytes = (s, encoding) => encoding === undefined || encoding === null || encoding === 'utf8' || encoding === 'utf-8' ? toBytes(s) : L.encode(s, encoding);
  // What was opened with O_NONBLOCK isn't waited for
  const soon = (fd, k, done = 0) => { if (k !== AGAIN || !sys.atOnce(fd)) return k; if (done) return 0; throw new Errno('EAGAIN'); };
  // Pieces that are still to be written when a pipe is full
  const writeAll = (fd, b, pos) => { let d = 0; return () => { for (;;) { const k = soon(fd, sys.write(fd, b, d, b.length - d, pos < 0 ? -1 : pos + d), d); if (k === AGAIN) return AGAIN; d += k; if (d >= b.length || !k) return d; } }; };
  const readAll = (fd) => { const parts = []; for (;;) { const b = new Uint8Array(65536); let k; L.sleepUntil(() => (k = soon(fd, sys.read(fd, b, 0, 65536))) !== AGAIN); if (k <= 0) break; parts.push(b.subarray(0, k)); } const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { all.set(p, at); at += p.length; } return all; };
  function readWhole(path) {
    if (typeof path === 'number') return readAll(path);
    let r = sys.readFile(path); if (typeof r !== 'number') return r;
    const fd = r < 0 ? sys.open(path, 0) : r; try { return readAll(fd); } finally { sys.close(fd); }
  }
  const mkdir = (p, mode, rec) => { if (!rec) return void sys.mkdir(p, mode); const first = sys.mkdirs(p, mode); return first && realParent(first); };
  const realParent = (p) => { try { return sys.realpath(p); } catch { return p; } };
  const times = (t) => t * 1000;
  const xs = [...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'];

  class FSReqCallback extends ReqWrap { constructor(big) { super('FSREQCALLBACK'); this.big = big; } }
  class FileHandle extends HandleWrap {
    #fd; constructor(fd) { super('FILEHANDLE'); this.#fd = fd; this.reads = 0; this.writes = 0; }
    get fd() { return this.#fd; } getAsyncId() { return super.getAsyncId(); }
    close() { const fd = this.#fd; this.#fd = -1; return call(PROMISE, 'close', undefined, undefined, () => sys.close(fd)); }
    closeSync() { const fd = this.#fd; this.#fd = -1; call(undefined, 'close', undefined, undefined, () => sys.close(fd)); }
    releaseFD() { const fd = this.#fd; this.#fd = -1; return fd; }
    onread() {}
  }
  for (const k of ['reads', 'writes']) L.hide(FileHandle.prototype, k, 0);
  L.FileHandle = FileHandle;
  class StatWatcher extends HandleWrap {
    constructor(big) { super('STATWATCHER'); this.big = big; }
    start(path, interval) {
      const look = () => { try { return { s: sys.stat(path), e: 0 }; } catch (e) { return { s: null, e: uv[e.code] ?? -5 }; } };
      const zero = { dev: 0, mode: 0, nlink: 0, uid: 0, gid: 0, rdev: 0, blksize: 0, ino: 0, size: 0, blocks: 0, atime: 0, mtime: 0, ctime: 0, birth: 0 };
      let old = look(), first = true; this.begin();
      const again = () => { this.timer = L.browser.setTimeout(() => {
        const now = look(); const a = now.s ?? zero, b = old.s ?? zero;
        if ((now.e !== old.e || Object.keys(a).some((k) => k !== 'atime' && a[k] !== b[k])) || (first && now.e)) L.push(() => { if (this.isClosed) return; const arr = this.big ? bigintStatValues : statValues; fillStat(a, this.big, arr, 0); fillStat(b, this.big, arr, 18); this.call('onchange', now.e, arr); });
        first = false; old = now; if (!this.isClosed) again();
      }, first && old.e ? 0 : interval); }; again(); return 0;
    }
    onStop() { L.browser.clearTimeout(this.timer); }
  }

  const checked = ['close', 'fstat', 'ftruncate', 'fdatasync', 'fsync', 'writeBuffer', 'writeBuffers', 'writeString', 'read', 'readBuffers', 'fchmod', 'fchown', 'futimes'];
  bindings.fs = () => { const o = fsFunctions(); for (const k of checked) { const f = o[k]; o[k] = { [k]: (fd, ...a) => f(fdOf(fd), ...a) }[k]; } return o; };
  const fsFunctions = () => ({
    ...values, statValues, bigintStatValues, statFsValues, bigintStatFsValues, kUsePromises: PROMISE, FSReqCallback, FileHandle, StatWatcher,
    access: (p, mode, req) => (mode = modeOf(mode), call)(req, 'access', p, undefined, () => sys.access(p, mode)),
    existsSync: (p) => sys.exists(p), internalModuleStat: (a, b) => sys.what(typeof a === 'string' ? a : b),
    stat: statter('stat', true), lstat: statter('lstat', false), fstat: (fd, big, req, shouldNotThrow) => call(req, 'fstat', undefined, undefined, () => fillStat(sys.fstat(fd), big)),
    statfs: (p, big, req) => call(req, 'statfs', p, undefined, () => { const s = sys.statfs(p), a = big ? bigintStatFsValues : statFsValues; [s.type, s.bsize, 4096, s.blocks, s.bfree, s.bavail, s.files, s.ffree].forEach((x, i) => { if (i < a.length) a[i] = big ? BigInt(x) : x; }); return a; }),
    open: (p, flags, mode, req) => call(req, 'open', p, undefined, () => sys.open(p, flags, mode)),
    openFileHandle: (p, flags, mode, req) => call(req, 'open', p, undefined, () => new FileHandle(sys.open(p, flags, mode))),
    close: (fd, req) => call(req, 'close', undefined, undefined, () => sys.close(fd)),
    read: (fd, buf, off, len, pos, req) => { const b = u8(buf); return wait(req, 'read', () => soon(fd, sys.read(fd, b, off, len, where(pos)))); },
    readBuffers: (fd, bufs, pos, req) => { let at = where(pos), sum = 0, i = 0; return wait(req, 'read', () => { for (; i < bufs.length; i++) { const b = u8(bufs[i]); if (!b.length) continue; const k = soon(fd, sys.read(fd, b, 0, b.length, at < 0 ? -1 : at), sum); if (k === AGAIN) return sum || AGAIN; sum += k; if (at >= 0) at += k; if (k < b.length) return sum; } return sum; }); },
    readFileUtf8: (p, flags) => { try { if (flags && typeof p !== 'number') { const fd = sys.open(p, flags, 0o666); try { return L.decodeUtf8(readAll(fd)); } finally { sys.close(fd); } } return L.decodeUtf8(readWhole(p)); } catch (e) { throw plain(e, e.code === 'EISDIR' || typeof p === 'number' ? 'read' : 'open', e.code === 'EISDIR' || typeof p === 'number' ? undefined : p); } },
    writeFileUtf8: (p, s, flags, mode) => { const b = toBytes(s); if (typeof p === 'number') { L.sleepUntil(() => undefined, 0); try { L.writeAll(p, b); } catch (e) { throw plain(e, 'write'); } return; } let fd; try { fd = sys.open(p, flags, mode); } catch (e) { throw plain(e, 'open', p); } try { L.writeAll(fd, b); } catch (e) { throw plain(e, 'write', p); } finally { sys.close(fd); } },
    writeBuffer: (fd, buf, off, len, pos, req, ctx) => wait(req, 'write', ((b) => writeSome(fd, b, where(pos)))(u8(buf, off ?? 0, len ?? undefined))),
    writeString: (fd, s, pos, encoding, req, ctx) => wait(req, 'write', writeSome(fd, bytes(s, encoding), where(pos))),
    writeBuffers: (fd, bufs, pos, req) => { const parts = bufs.map((b) => u8(b)), all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { all.set(p, at); at += p.length; } return wait(req, 'write', writeSome(fd, all, where(pos))); },
    fsync: (fd, req) => call(req, 'fsync', undefined, undefined, () => { sys.fstat(fd); }), fdatasync: (fd, req) => call(req, 'fdatasync', undefined, undefined, () => { sys.fstat(fd); }),
    ftruncate: (fd, len, req) => call(req, 'ftruncate', undefined, undefined, () => sys.truncate(fd, len)),
    rename: (a, b, req) => call(req, 'rename', a, b, () => sys.rename(a, b)), link: (a, b, req) => call(req, 'link', a, b, () => sys.link(a, b)),
    symlink: (target, p, flags, req) => call(req, 'symlink', target, p, () => sys.symlink(target, p)), readlink: (p, encoding, req) => call(req, 'readlink', p, undefined, () => text(sys.readlink(p), encoding)),
    unlink: (p, req) => call(req, 'unlink', p, undefined, () => sys.unlink(p)), rmdir: (p, req) => call(req, 'rmdir', p, undefined, () => sys.rmdir(p)),
    mkdir: (p, mode, rec, req) => call(req, 'mkdir', p, undefined, () => mkdir(p, mode, rec)),
    mkdtemp: (prefix, encoding, req) => call(req, 'mkdtemp', `${text(toBytes(prefix))}XXXXXX`, undefined, () => { for (let i = 0; ; i++) { const r = L.browser.crypto.getRandomValues(new Uint8Array(6)), end = toBytes([...r].map((x) => xs[x % 62]).join('')), a = toBytes(prefix), p = new Uint8Array(a.length + 6); p.set(a); p.set(end, a.length); try { sys.mkdir(p, 0o700); return text(p, encoding); } catch (e) { if (e.code !== 'EEXIST' || i > 100) throw e; } } }),
    readdir: (p, encoding, types, req) => call(req, 'scandir', p, undefined, () => { const l = sys.readdir(p, types), names = l.map((x) => text(x[0], encoding)); return types ? [names, l.map((x) => type(x[1]))] : names; }),
    realpath: (p, encoding, req) => call(req, 'realpath', p, undefined, () => text(toBytes(sys.realpath(p)), encoding)),
    copyFile: (a, b, mode, req) => (mode = modeOf(mode), call)(req, 'copyfile', a, b, () => { if (mode & 4) throw new Errno('ENOTSUP'); sys.copyFile(a, b, mode & 1); }),
    chmod: (p, mode, req) => call(req, 'chmod', p, undefined, () => sys.chmod(p, mode)), fchmod: (fd, mode, req) => call(req, 'fchmod', undefined, undefined, () => sys.chmod(fd, mode)),
    chown: (p, u, g, req) => call(req, 'chown', p, undefined, () => sys.chown(p, u, g, true)), lchown: (p, u, g, req) => call(req, 'lchown', p, undefined, () => sys.chown(p, u, g, false)), fchown: (fd, u, g, req) => call(req, 'fchown', undefined, undefined, () => sys.chown(fd, u, g)),
    utimes: (p, a, m, req) => call(req, 'utime', p, undefined, () => sys.utimes(p, times(a), times(m))), lutimes: (p, a, m, req) => call(req, 'lutime', p, undefined, () => sys.utimes(p, times(a), times(m), false)), futimes: (fd, a, m, req) => call(req, 'futime', undefined, undefined, () => sys.utimes(fd, times(a), times(m))),
    rmSync(p, retries, recursive) {
      let s; try { s = sys.stat(p, false); } catch (e) { if (special.has(e.code)) return; throw plain(e, 'rm', p); }
      if ((s.mode & S_IFMT) === S_IFDIR && !recursive) throw L.error(Error, 'ERR_FS_EISDIR', `Path is a directory: ${text(toBytes(p))}`);
      try { sys.removeAll(p); } catch (e) { if (!(e instanceof Errno) || e.code === 'ENOENT') { if (e.code === 'ENOENT') return; throw e; } const words = { ENOTEMPTY: 'Directory not empty:', EPERM: 'Operation not permitted:', EACCES: 'Permission denied:' }[e.code] ?? 'Unknown error:', x = new Error(`${e.code}, ${words} '${text(toBytes(p))}'`); throw Object.assign(x, { errno: -uv[e.code], code: e.code, syscall: 'rm', path: text(toBytes(p)) }); }
    },
    cpSyncCheckPaths, cpSyncOverrideFile, cpSyncCopyDir,
    getFormatOfExtensionlessFile(p) { try { const fd = sys.open(p, 0); try { const b = new Uint8Array(4); sys.read(fd, b, 0, 4, 0); return b[0] === 0 && b[1] === 0x61 && b[2] === 0x73 && b[3] === 0x6d ? 1 : 0; } finally { sys.close(fd); } } catch { return 0; } },
    legacyMainResolve(dir, main, base) {
      const d = text(toBytes(dir)).replace(/\/$/, ''), isFile = (p) => sys.what(p) === 0;
      if (main) { const l = ['', '.js', '.json', '.node', '/index.js', '/index.json', '/index.node']; for (let i = 0; i < 7; i++) if (isFile(`${main[0] === '/' ? '' : d + '/'}${main}${l[i]}`)) return i; }
      const l = ['index.js', 'index.json', 'index.node']; for (let i = 0; i < 3; i++) if (isFile(`${d}/${l[i]}`)) return 7 + i;
      throw L.error(Error, 'ERR_MODULE_NOT_FOUND', `Cannot find package '${d}/package.json' imported from ${base}`);
    },
  });
  // A single write: as much as fits. Node's library goes on by itself where it wants all. Files and synchronous writes take everything.
  function writeSome(fd, b, pos) { const all = writeAll(fd, b, pos); return all; }

  // ---- fs.cp, as in C++
  const S = (p) => text(toBytes(p)), stat = (p, follow) => { try { return sys.stat(p, follow); } catch (e) { if (special.has(e.code)) return null; throw plain(e, 'cp', p); } };
  const isDir = (s) => !!s && (s.mode & S_IFMT) === S_IFDIR, isLink = (s) => !!s && (s.mode & S_IFMT) === S_IFLNK, same = (a, b) => a && b && a.ino === b.ino && a.dev === b.dev, up = (p) => p.replace(/\/+$/, '').replace(/\/[^/]*$/, '') || (p[0] === '/' ? '/' : '.');
  const bad = (code, m) => L.error(Error, code, m);
  function cpSyncCheckPaths(src, dest, dereference, recursive) {
    src = S(src); dest = S(dest); let a; try { a = sys.stat(src, dereference); } catch (e) { throw plain(e, dereference ? 'stat' : 'lstat', src); }
    const b = stat(dest, dereference), dir = isDir(a);
    if (b) {
      if (same(stat(src, true), stat(dest, true))) throw bad('ERR_FS_CP_EINVAL', `src and dest cannot be the same ${dest}`);
      if (dir && !isDir(b)) throw bad('ERR_FS_CP_DIR_TO_NON_DIR', `Cannot overwrite non-directory ${dest} with directory ${src}`);
      if (!dir && isDir(b)) throw bad('ERR_FS_CP_NON_DIR_TO_DIR', `Cannot overwrite directory ${dest} with non-directory ${src}`);
    }
    const s = src.endsWith('/') ? src : src + '/';
    if (dir && dest.startsWith(s)) throw bad('ERR_FS_CP_EINVAL', `Cannot copy ${s} to a subdirectory of self ${dest}`);
    for (let p = up(dest); p !== up(src) && p !== '/' && p !== '.'; p = up(p)) { const x = stat(p, true); if (!x) break; if (same(stat(src, true), x)) throw bad('ERR_FS_CP_EINVAL', `Cannot copy ${s} to a subdirectory of self ${dest}`); }
    if (dir && !recursive) throw bad('ERR_FS_EISDIR', `Recursive option not enabled, cannot copy a directory: ${s}`);
    const t = a.mode & S_IFMT; if (t === S_IFSOCK) throw bad('ERR_FS_CP_SOCKET', `Cannot copy a socket file: ${dest}`); if (t === S_IFIFO) throw bad('ERR_FS_CP_FIFO_PIPE', `Cannot copy a FIFO pipe: ${dest}`); if (t === S_IFCHR) throw bad('ERR_FS_CP_UNKNOWN', `Cannot copy an unknown file type: ${dest}`);
    if (!stat(up(dest), true)) sys.mkdirs(up(dest));
  }
  const keepTimes = (a, b) => { const s = sys.stat(a); sys.utimes(b, s.atime, s.mtime); };
  function cpSyncOverrideFile(src, dest, mode, preserve) { src = S(src); dest = S(dest); try { sys.unlink(dest); if (mode === 0) sys.copyFile(src, dest, false); else sys.copyFile(src, dest, mode & 1); if (preserve) keepTimes(src, dest); } catch (e) { throw plain(e, 'cp', dest); } }
  function cpSyncCopyDir(src, dest, force, dereference, errorOnExist, verbatim, preserve) {
    src = S(src); dest = S(dest); const existed = !!stat(dest, true); let at = dest;
    const inside = (a, b) => b === a || b.startsWith(a.endsWith('/') ? a : a + '/');
    const copy = (from, to) => { for (const [n, t] of sys.readdir(from, true)) {
      const name = toText(n), a = `${from}/${name}`, b = `${to}/${name}`; at = to;
      if ((t & S_IFMT) === S_IFLNK && !(dereference && false)) {
        const link = toText(sys.readlink(a));
        if (verbatim) { sys.symlink(link, b); continue; }
        const old = stat(b, false);
        if (isLink(old)) {
          const cur = toText(sys.readlink(b));
          if (!dereference && isDir(stat(link, true)) && inside(link, cur)) throw bad('ERR_FS_CP_EINVAL', `Cannot copy ${link} to a subdirectory of self ${cur}`);
          if (isDir(stat(b, true)) && inside(cur, link)) throw bad('ERR_FS_CP_SYMLINK_TO_SUBDIRECTORY', `cannot overwrite ${cur} with ${link}`);
          sys.unlink(b);
        } else if (old && (old.mode & S_IFMT) === S_IFREG && (!dereference || (!force && errorOnExist))) { at = b; throw new Errno('EEXIST'); }
        const full = link[0] === '/' ? link : `${from}/${link}`; let real = full; try { real = sys.realpath(full); } catch { real = L.loaders.require('path').resolve(full); }
        sys.symlink(real, b);
      } else if ((t & S_IFMT) === S_IFDIR) { const there = isDir(stat(b, true)); at = b; if (!there) sys.mkdir(b, 0o777); copy(a, b); if (!there) sys.chmod(b, sys.stat(a).mode & 0o7777); }
      else if ((t & S_IFMT) === S_IFREG) {
        if (stat(b, true)) { if (!force) { if (errorOnExist) throw bad('ERR_FS_CP_EEXIST', `[ERR_FS_CP_EEXIST]: Target already exists: cp returned EEXIST (${b} already exists)`); continue; } }
        sys.copyFile(a, b, false); if (preserve) keepTimes(a, b);
      }
    } };
    try { sys.mkdirs(dest); copy(src, dest); if (!existed) sys.chmod(dest, sys.stat(src).mode & 0o7777); } catch (e) { throw plain(e, 'cp', at); }
  }

  // ---- opendir
  class DirHandle extends AsyncWrap {
    constructor(list) { super('DIRHANDLE'); this.list = list; this.at = 0; }
    read(encoding, size, req) { return call(req, 'scandir', undefined, undefined, () => { if (this.at >= this.list.length) return null; const r = []; for (const [n, t] of this.list.slice(this.at, this.at += size)) r.push(text(n, encoding), type(t)); return r; }); }
    close(req) { return call(req, 'closedir', undefined, undefined, () => { this.gone(); }); }
  }
  bindings.fs_dir = () => ({ opendir: (p, encoding, req) => call(req, 'opendir', p, undefined, () => new DirHandle(sys.readdir(p, true))), opendirSync: (p) => call(undefined, 'opendir', p, undefined, () => new DirHandle(sys.readdir(p, true))) });

  // ---- fs.watch
  const watching = new Map(); let number = 0;
  L.onMail.watch = (x) => { const w = watching.get(x.id); if (w) L.push(() => { if (!w.isClosed) w.call('onchange', 0, x.event, text(toBytes(x.name === '' ? w.base : x.name), w.encoding)); }); };
  class FSEvent extends HandleWrap {
    constructor() { super('FSEVENTWRAP'); L.hide(this, 'id', 0); }
    get initialized() { return this.id > 0; }
    start(path, persistent, recursive, encoding) { try { const id = ++number, p = toText(toBytes(path)), dir = sys.watch(path, recursive, id); L.hide(this, 'id', id); L.hide(this, 'encoding', encoding); L.hide(this, 'base', p.replace(/\/+$/, '').replace(/.*\//, '')); watching.set(id, this); this.begin(); if (!persistent) this.unref(); return 0; } catch (e) { if (!(e instanceof Errno)) throw e; return uv[e.code]; } }
    onStop() { if (this.id) { watching.delete(this.id); sys.unwatch(this.id); } }
  }
  bindings.fs_event_wrap = () => ({ FSEvent });
}
