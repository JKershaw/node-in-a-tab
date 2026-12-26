// node:wasi, version preview1, on the shared files: what src/node_wasi.cc and uvwasi do. The library's own lib/wasi.js is above this.
// Every function takes numbers and places in the memory of the WebAssembly module, and gives an errno of WASI. The memory may be shared
// between threads and may grow at any time, so a view of it is made anew each time, and what the browser reads from it is copied first.
import { AGAIN, S_IFMT, S_IFDIR, S_IFLNK, S_IFREG, S_IFCHR, S_IFIFO, S_IFSOCK, O_CREAT, O_EXCL, O_TRUNC, O_APPEND, O_NONBLOCK, toBytes, toText } from '../files.js';

const E = { E2BIG: 1, EACCES: 2, EADDRINUSE: 3, EAGAIN: 6, EBADF: 8, EBUSY: 10, ECHILD: 12, ECONNRESET: 15, EEXIST: 20, EFAULT: 21, EFBIG: 22, EINTR: 27, EINVAL: 28, EIO: 29, EISDIR: 31, ELOOP: 32, EMFILE: 33, EMLINK: 34, ENAMETOOLONG: 37, ENFILE: 41, ENODEV: 43, ENOENT: 44, ENOMEM: 48, ENOSPC: 51, ENOSYS: 52, ENOTCONN: 53, ENOTDIR: 54, ENOTEMPTY: 55, ENOTSOCK: 57, ENOTSUP: 58, ENOTTY: 59, ENXIO: 60, EOVERFLOW: 61, EPERM: 63, EPIPE: 64, ERANGE: 68, EROFS: 69, ESPIPE: 70, EXDEV: 75, ENOTCAPABLE: 76 };
// What may be done with a descriptor, bit by bit
const R = Object.fromEntries('DATASYNC READ SEEK SET_FLAGS SYNC TELL WRITE ADVISE ALLOCATE MKDIR CREATE_FILE LINK_SOURCE LINK_TARGET OPEN READDIR READLINK RENAME_SOURCE RENAME_TARGET PATH_STAT PATH_SET_SIZE PATH_SET_TIMES STAT SET_SIZE SET_TIMES SYMLINK RMDIR UNLINK POLL SHUTDOWN ACCEPT'.split(' ').map((n, i) => [n, 1n << BigInt(i)]));
const all = (names) => names.split(' ').reduce((x, n) => x | R[n], 0n);
const FILE = { base: all('DATASYNC READ SEEK SET_FLAGS SYNC TELL WRITE ADVISE ALLOCATE STAT SET_SIZE SET_TIMES POLL'), more: 0n };
const FOLDER = { base: all('SET_FLAGS SYNC ADVISE MKDIR CREATE_FILE LINK_SOURCE LINK_TARGET OPEN READDIR READLINK RENAME_SOURCE RENAME_TARGET PATH_STAT PATH_SET_SIZE PATH_SET_TIMES STAT SET_TIMES SYMLINK RMDIR UNLINK POLL'), more: 0xfffffffn };
const STREAM = { base: all('READ SET_FLAGS WRITE STAT POLL'), more: 0n }, DEVICE = { base: 0x3fffffffn, more: 0x3fffffffn };
const type = (mode) => ({ [S_IFCHR]: 2, [S_IFDIR]: 3, [S_IFREG]: 4, [S_IFSOCK]: 6, [S_IFIFO]: 6, [S_IFLNK]: 7 })[mode & S_IFMT] ?? 0;
// The signals of WASI by their numbers, as Linux calls them
const SIGNALS = [null, 'SIGHUP', 'SIGINT', 'SIGQUIT', 'SIGILL', 'SIGTRAP', 'SIGABRT', 'SIGBUS', 'SIGFPE', 'SIGKILL', 'SIGUSR1', 'SIGSEGV', 'SIGUSR2', 'SIGPIPE', 'SIGALRM', 'SIGTERM', 'SIGCHLD', 'SIGCONT', 'SIGSTOP', 'SIGTSTP', 'SIGTTIN', 'SIGTTOU', 'SIGURG', 'SIGXCPU', 'SIGXFSZ', 'SIGVTALRM', 'SIGPROF', 'SIGWINCH', 'SIGPOLL', 'SIGPWR', 'SIGSYS'];
// The arguments of each function: i a number, l a BigInt
const CALLS = { args_get: 'ii', args_sizes_get: 'ii', clock_res_get: 'ii', clock_time_get: 'ili', environ_get: 'ii', environ_sizes_get: 'ii', fd_advise: 'illi', fd_allocate: 'ill', fd_close: 'i', fd_datasync: 'i', fd_fdstat_get: 'ii', fd_fdstat_set_flags: 'ii', fd_fdstat_set_rights: 'ill', fd_filestat_get: 'ii', fd_filestat_set_size: 'il', fd_filestat_set_times: 'illi', fd_pread: 'iiili', fd_prestat_get: 'ii', fd_prestat_dir_name: 'iii', fd_pwrite: 'iiili', fd_read: 'iiii', fd_readdir: 'iiili', fd_renumber: 'ii', fd_seek: 'ilii', fd_sync: 'i', fd_tell: 'ii', fd_write: 'iiii', path_create_directory: 'iii', path_filestat_get: 'iiiii', path_filestat_set_times: 'iiiilli', path_link: 'iiiiiii', path_open: 'iiiiillii', path_readlink: 'iiiiii', path_remove_directory: 'iii', path_rename: 'iiiiii', path_symlink: 'iiiii', path_unlink_file: 'iii', poll_oneoff: 'iiii', proc_exit: 'i', proc_raise: 'i', random_get: 'ii', sched_yield: '', sock_accept: 'iii', sock_recv: 'iiiiii', sock_send: 'iiiii', sock_shutdown: 'ii' };

export function wasiBinding(L) {
  const { sys, Errno } = L, host = L.host, { TextEncoder, crypto, performance } = globalThis, random = crypto.getRandomValues.bind(crypto), encoder = new TextEncoder();
  const wrong = (code) => { throw new Errno(code); };
  const born = performance.now();
  const now = (clock) => BigInt(Math.round(((clock === 0 ? performance.timeOrigin + performance.now() : clock === 1 ? performance.now() : performance.now() - born)) * 1000)) * 1000n;

  class WASI {
    constructor(args, env, preopens, stdio) {
      const fail = (code) => { const e = new Error(`UVWASI_${code}, uvwasi_init`); throw Object.assign(e, { errno: E[code] ?? 29, code: `UVWASI_${code}`, syscall: 'uvwasi_init' }); };
      const fds = new Map(); let memory;
      stdio.forEach((fd, i) => {
        const kind = sys.kind(fd); if (kind === 'INVALID') fail('EBADF');
        const mode = sys.fstat(fd).mode, rights = kind === 'FILE' ? FILE : (mode & S_IFMT) === S_IFCHR && kind !== 'TTY' ? DEVICE : STREAM;
        fds.set(i, { fd, base: rights.base, more: rights.more, flags: 0 });
      });
      for (let i = 0; i < preopens.length; i += 2) {
        let fd; try { fd = sys.open(preopens[i + 1], 0); if ((sys.fstat(fd).mode & S_IFMT) !== S_IFDIR) { sys.close(fd); wrong('ENOTDIR'); } } catch (e) { if (!(e instanceof Errno)) throw e; fail(e.code); }
        fds.set(3 + i / 2, { fd, base: FOLDER.base, more: FOLDER.more, flags: 0, own: true, name: preopens[i] });
      }
      const strings = (l) => l.map((s) => encoder.encode(`${s}\0`)), given = strings(args), vars = strings(env);

      // ---- The memory
      const size = () => memory.buffer.byteLength;
      const bytes = (p, n) => { p >>>= 0; n >>>= 0; if (p + n > size()) wrong('EOVERFLOW'); return new Uint8Array(memory.buffer, p, n); };
      const view = (p, n) => { const b = bytes(p, n); return new DataView(b.buffer, b.byteOffset, n); };
      const u32 = (p, v) => view(p, 4).setUint32(0, v, true), u64 = (p, v) => view(p, 8).setBigUint64(0, BigInt.asUintN(64, BigInt(v)), true);
      const text = (p, n) => toText(bytes(p, n).slice());
      const pieces = (list, n) => { const v = view(list, (n >>> 0) * 8), r = []; for (let i = 0; i < n >>> 0; i++) r.push(bytes(v.getUint32(i * 8, true), v.getUint32(i * 8 + 4, true))); return r; };

      // ---- Descriptors and paths
      const get = (n, rights = 0n) => { const o = fds.get(n >>> 0) ?? wrong('EBADF'); if ((o.base & rights) !== rights) wrong('ENOTCAPABLE'); return o; };
      const folder = (n, rights) => { const o = get(n, rights); if ((sys.fstat(o.fd).mode & S_IFMT) !== S_IFDIR) wrong('ENOTDIR'); return o; };
      // The full path of `path` below a folder, which nothing may leave: not `..`, not a full path, and not a link. `follow`: a link at the end too
      function below(n, rights, p, len, follow) {
        const o = folder(n, rights), top = sys.fdPath(o.fd), path = text(p, len); if (!path) wrong('EINVAL'); if (path[0] === '/') wrong('ENOTCAPABLE');
        const join = (l) => (top === '/' ? '' : top) + '/' + l.join('/'), done = [], rest = path.split('/'); let links = 0;
        while (rest.length) {
          const x = rest.shift(); if (x === '' || x === '.') continue;
          if (x === '..') { if (!done.length) wrong('ENOTCAPABLE'); done.pop(); continue; }
          done.push(x); if (!rest.length && !follow) break;
          let mode; try { mode = sys.stat(join(done), false).mode; } catch (e) { if (e.code === 'ENOENT' && !rest.length) break; throw e; }
          if ((mode & S_IFMT) === S_IFLNK) { if (++links > 32) wrong('ELOOP'); const to = toText(sys.readlink(join(done))); if (to[0] === '/') wrong('ENOTCAPABLE'); done.pop(); rest.unshift(...to.split('/')); }
          else if (rest.length && (mode & S_IFMT) !== S_IFDIR) wrong('ENOTDIR');
        }
        const full = done.length ? join(done) : top;
        return path.endsWith('/') && done.length ? full + '/' : full;
      }

      // ---- Reading and writing
      const sleep = (fd, try_) => { let r; if ((r = try_()) !== AGAIN) return r; if (sys.atOnce(fd)) wrong('EAGAIN'); L.sleepUntil(() => (r = try_()) !== AGAIN); return r; };
      function read(o, list, n, at) {
        let sum = 0;
        for (const b of pieces(list, n)) {
          if (!b.length) continue; const take = () => sys.read(o.fd, b, 0, b.length, at < 0 ? -1 : at + sum);
          const k = sum ? take() : sleep(o.fd, take); if (k === AGAIN) break; sum += k; if (k < b.length) break;
        }
        return sum;
      }
      function write(o, list, n, at) {
        let sum = 0;
        for (const b of pieces(list, n)) for (let done = 0; done < b.length;) {
          const k = sys.write(o.fd, b, done, b.length - done, at < 0 ? -1 : at + sum);
          if (k === AGAIN) { if (sys.atOnce(o.fd)) { if (sum) return sum; wrong('EAGAIN'); } L.sleepUntil(() => sys.ready(o.fd, true)); continue; }
          done += k; sum += k;
        }
        return sum;
      }
      const offset = (x) => { const n = Number(BigInt.asUintN(64, x)); if (n > Number.MAX_SAFE_INTEGER) wrong('EINVAL'); return n; };
      const inFile = (o) => { if (sys.kind(o.fd) !== 'FILE') wrong('ESPIPE'); return o; };

      // ---- What is known about a thing
      function filestat(p, s) {
        const v = view(p, 64); bytes(p, 64).fill(0); v.setBigUint64(0, BigInt(s.dev), true); v.setBigUint64(8, BigInt(s.ino), true); v.setUint8(16, type(s.mode)); v.setBigUint64(24, BigInt(s.nlink), true); v.setBigUint64(32, BigInt(s.size), true);
        [s.atime, s.mtime, s.ctime].forEach((t, i) => v.setBigUint64(40 + i * 8, BigInt(Math.round(t * 1000)) * 1000n, true));
      }
      // The times to set: given, or now, or left as they are
      function times(x, atime, mtime, flags, follow) {
        if ((flags & 3) === 3 || (flags & 12) === 12) wrong('EINVAL');
        const pick = (given_, set, nowFlag) => flags & nowFlag ? Date.now() : flags & set ? Number(BigInt.asUintN(64, given_)) / 1e6 : undefined;
        sys.utimes(x, pick(atime, 1, 2), pick(mtime, 4, 8), follow);
      }

      const calls = {
        args_sizes_get: (a, b) => { u32(a, given.length); u32(b, given.reduce((n, x) => n + x.length, 0)); },
        environ_sizes_get: (a, b) => { u32(a, vars.length); u32(b, vars.reduce((n, x) => n + x.length, 0)); },
        args_get: (list, p) => { for (const b of given) { u32(list, p); bytes(p, b.length).set(b); list += 4; p += b.length; } },
        environ_get: (list, p) => { for (const b of vars) { u32(list, p); bytes(p, b.length).set(b); list += 4; p += b.length; } },
        clock_res_get: (id, p) => { if (id >>> 0 > 3) wrong('EINVAL'); u64(p, 5000n); },      // the browser counts in 5 µs
        clock_time_get: (id, _, p) => { if (id >>> 0 > 3) wrong('EINVAL'); u64(p, now(id)); },
        random_get: (p, n) => { const to = bytes(p, n); for (let i = 0; i < to.length; i += 65536) to.set(random(new Uint8Array(Math.min(65536, to.length - i))), i); },
        sched_yield: () => {},
        proc_exit: (code) => { L.exit(code >>> 0); },
        proc_raise: (sig) => { if (sig >>> 0 >= SIGNALS.length) wrong('EINVAL'); if (sig) L.process.kill(host.pid, SIGNALS[sig]); },

        fd_close: (n) => { const o = get(n); if (o.own) sys.close(o.fd); fds.delete(n >>> 0); },
        fd_renumber: (from, to) => { const a = get(from), b = get(to); if (a === b) return; if (b.own) sys.close(b.fd); fds.set(to >>> 0, a); fds.delete(from >>> 0); },
        fd_advise: (n) => { get(n, R.ADVISE); },
        fd_allocate: (n, from, len) => { const o = inFile(get(n, R.ALLOCATE)), end = offset(from) + offset(len); if (end > sys.fstat(o.fd).size) sys.truncate(o.fd, end); },
        fd_sync: (n) => { get(n, R.SYNC); }, fd_datasync: (n) => { get(n, R.DATASYNC); },
        fd_fdstat_get: (n, p) => { const o = get(n), v = view(p, 24); bytes(p, 24).fill(0); v.setUint8(0, type(sys.fstat(o.fd).mode)); v.setUint16(2, o.flags, true); v.setBigUint64(8, o.base, true); v.setBigUint64(16, o.more, true); },
        fd_fdstat_set_flags: (n, flags) => { const o = get(n, R.SET_FLAGS); sys.setFlags(o.fd, (flags & 1 ? O_APPEND : 0) | (flags & 4 ? O_NONBLOCK : 0)); o.flags = flags & 31; },
        fd_fdstat_set_rights: (n, base, more) => { const o = get(n); base = BigInt.asUintN(64, base); more = BigInt.asUintN(64, more); if ((o.base | base) > o.base || (o.more | more) > o.more) wrong('ENOTCAPABLE'); o.base = base; o.more = more; },
        fd_filestat_get: (n, p) => { filestat(p, sys.fstat(get(n, R.STAT).fd)); },
        fd_filestat_set_size: (n, len) => { sys.truncate(get(n, R.SET_SIZE).fd, offset(len)); },
        fd_filestat_set_times: (n, atime, mtime, flags) => { times(get(n, R.SET_TIMES).fd, atime, mtime, flags, true); },
        fd_prestat_get: (n, p) => { const o = get(n); if (o.name === undefined) wrong('EINVAL'); const v = view(p, 8); v.setUint32(0, 0, true); v.setUint32(4, encoder.encode(o.name).length, true); },
        fd_prestat_dir_name: (n, p, len) => { const o = get(n); if (o.name === undefined) wrong('EBADF'); const name = encoder.encode(o.name); if (name.length > len >>> 0) wrong('ENAMETOOLONG'); bytes(p, name.length).set(name); },
        fd_read: (n, list, count, out) => { u32(out, 0); u32(out, read(get(n, R.READ), list, count, -1)); },
        fd_pread: (n, list, count, from, out) => { u32(out, read(inFile(get(n, R.READ | R.SEEK)), list, count, offset(from))); },
        fd_write: (n, list, count, out) => { u32(out, 0); u32(out, write(get(n, R.WRITE), list, count, -1)); },
        fd_pwrite: (n, list, count, from, out) => { u32(out, write(inFile(get(n, R.WRITE | R.SEEK)), list, count, offset(from))); },
        fd_seek: (n, by, whence, out) => {
          const o = inFile(get(n, R.SEEK)); if (whence >>> 0 > 2) wrong('EINVAL');
          const to = Number(by) + (whence === 0 ? 0 : whence === 1 ? sys.tell(o.fd) : sys.fstat(o.fd).size); if (to < 0 || to > Number.MAX_SAFE_INTEGER) wrong('EINVAL'); sys.seek(o.fd, to); u64(out, to);
        },
        fd_tell: (n, out) => { u64(out, sys.tell(inFile(get(n, R.TELL)).fd)); },
        fd_readdir: (n, p, len, cookie, out) => {
          const o = folder(n, R.READDIR), top = sys.fdPath(o.fd), from = offset(cookie);
          if (!from || !o.list) o.list = sys.readdir(top, true);      // as it was when the reading began
          const to = bytes(p, len); let at = 0;
          for (let i = from; i < o.list.length && at < to.length; i++) {
            const [name, mode] = o.list[i], e = new Uint8Array(24 + name.length), d = new DataView(e.buffer); let ino = 0;
            try { ino = sys.stat(sys.join(top, name), false).ino; } catch (x) { if (!(x instanceof Errno)) throw x; }      // gone meanwhile
            d.setBigUint64(0, BigInt(i + 1), true); d.setBigUint64(8, BigInt(ino), true); d.setUint32(16, name.length, true); d.setUint8(20, type(mode)); e.set(name, 24);
            const some = e.subarray(0, to.length - at); to.set(some, at); at += some.length;
          }
          u32(out, at);
        },

        path_open: (n, _, p, len, how, base, more, flags, out) => {
          base = BigInt.asUintN(64, base); more = BigInt.asUintN(64, more);
          const dir = folder(n, R.OPEN | (how & 1 ? R.CREATE_FILE : 0n) | (how & 8 ? R.PATH_SET_SIZE : 0n)); if (((base | more) & dir.more) !== (base | more)) wrong('ENOTCAPABLE');
          // As uvwasi: a link at the end is followed whatever the flag says, but never out of the folder
          const path = below(n, 0n, p, len, (how & 5) !== 5);
          const reads = !!(base & (R.READ | R.READDIR)), writes = !!(base & (R.DATASYNC | R.WRITE | R.ALLOCATE | R.SET_SIZE));
          let kind; try { kind = sys.stat(path, false).mode & S_IFMT; } catch (e) { if (e.code !== 'ENOENT') throw e; }
          if (how & 2 && kind !== undefined && kind !== S_IFDIR) wrong('ENOTDIR');
          const fd = sys.open(path, (writes ? reads ? 2 : 1 : 0) | (how & 1 ? O_CREAT : 0) | (how & 4 ? O_EXCL : 0) | (how & 8 ? O_TRUNC : 0) | (flags & 1 ? O_APPEND : 0) | (flags & 4 ? O_NONBLOCK : 0), 0o666);
          let number = 3; while (fds.has(number)) number++;
          const may = (sys.fstat(fd).mode & S_IFMT) === S_IFDIR ? FOLDER : FILE;
          try { u32(out, number); } catch (e) { sys.close(fd); throw e; }
          fds.set(number, { fd, base: base & may.base, more: may === FOLDER ? more : 0n, flags: flags & 31, own: true });
        },
        path_create_directory: (n, p, len) => { sys.mkdir(below(n, R.MKDIR, p, len, false), 0o777); },
        path_remove_directory: (n, p, len) => { sys.rmdir(below(n, R.RMDIR, p, len, false)); },
        path_unlink_file: (n, p, len) => { sys.unlink(below(n, R.UNLINK, p, len, false)); },
        path_filestat_get: (n, follow, p, len, out) => { filestat(out, sys.stat(below(n, R.PATH_STAT, p, len, !!(follow & 1)), false)); },
        path_filestat_set_times: (n, follow, p, len, atime, mtime, flags) => { times(below(n, R.PATH_SET_TIMES, p, len, !!(follow & 1)), atime, mtime, flags, false); },
        path_rename: (n, p, len, m, q, k) => { sys.rename(below(n, R.RENAME_SOURCE, p, len, false), below(m, R.RENAME_TARGET, q, k, false)); },
        path_link: (n, follow, p, len, m, q, k) => { sys.link(below(n, R.LINK_SOURCE, p, len, !!(follow & 1)), below(m, R.LINK_TARGET, q, k, false)); },
        path_symlink: (p, len, n, q, k) => { const target = text(p, len); if (target[0] === '/') wrong('EPERM'); sys.symlink(target, below(n, R.SYMLINK, q, k, false)); },
        path_readlink: (n, p, len, to, room, out) => { const b = sys.readlink(below(n, R.READLINK, p, len, false)).subarray(0, room >>> 0); bytes(to, b.length).set(b); u32(out, b.length); },

        // Waits until a clock is due, or a descriptor can be read from or written to
        poll_oneoff: (list, events, n, out) => {
          n >>>= 0; if (!n) wrong('EINVAL'); const started = performance.now(), v = view(list, n * 48); view(events, n * 32);
          const subs = Array.from({ length: n }, (_, i) => {
            const at = i * 48, user = v.getBigUint64(at, true), kind = v.getUint8(at + 8);
            if (kind === 0) { const clock = v.getUint32(at + 16, true), t = v.getBigUint64(at + 24, true), absolute = v.getUint16(at + 40, true) & 1; if (clock > 3) return { user, kind, error: E.EINVAL }; return { user, kind, due: started + Number(absolute ? t - now(clock) : t) / 1e6 }; }
            if (kind > 2) wrong('EINVAL'); const o = fds.get(v.getUint32(at + 16, true)); return o ? { user, kind, fd: o.fd } : { user, kind, error: E.EBADF };
          });
          const ready = () => { const t = performance.now(), r = subs.filter((s) => s.error !== undefined || (s.kind === 0 ? s.due <= t : sys.ready(s.fd, s.kind === 2))); return r.length ? r : undefined; };
          const due = Math.min(...subs.map((s) => s.due ?? Infinity)); let done; while (!(done = L.sleepUntil(ready, due)));
          done.forEach((s, i) => { const p = events + i * 32, e = view(p, 32); bytes(p, 32).fill(0); e.setBigUint64(0, s.user, true); e.setUint16(8, s.error ?? 0, true); e.setUint8(10, s.kind); if (s.kind === 1 && s.error === undefined) e.setBigUint64(16, BigInt(sys.kind(s.fd) === 'FILE' ? Math.max(0, sys.fstat(s.fd).size - sys.tell(s.fd)) : sys.pending(s.fd) || 1), true); });
          u32(out, done.length);
        },
        // No socket can be handed in
        sock_accept: (n) => { get(n, R.ACCEPT); wrong('ENOTSOCK'); }, sock_recv: (n) => { get(n); wrong('ENOTSOCK'); }, sock_send: (n) => { get(n); wrong('ENOTSOCK'); }, sock_shutdown: (n) => { get(n, R.SHUTDOWN); wrong('ENOTSOCK'); },
      };

      for (const [name, kinds] of Object.entries(CALLS)) {
        const call = calls[name], f = (...a) => {
          if (a.length !== kinds.length || a.some((x, i) => kinds[i] === 'l' ? typeof x !== 'bigint' : typeof x !== 'number' || !Number.isInteger(x))) return E.EINVAL;
          if (!memory) throw L.error(Error, 'ERR_WASI_NOT_STARTED', 'wasi.start() has not been called');
          try { call(...a); return 0; } catch (e) { if (e instanceof Errno) return E[e.code] ?? E.EIO; throw e; }
        };
        this[name] = Object.defineProperties(f, { name: { value: name, configurable: true }, length: { value: kinds.length, configurable: true } });
      }
      this._setMemory = (m) => { if (!(m instanceof L.browser.WebAssembly.Memory)) throw L.error(TypeError, 'ERR_INVALID_ARG_TYPE', '"instance.exports.memory" property must be a WebAssembly.Memory object'); memory = m; };
    }
  }
  return { WASI };
}
