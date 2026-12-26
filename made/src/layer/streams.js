// stream_wrap, tty_wrap, process_wrap, spawn_sync, signal_wrap: over the kernel and its pipes
import { AGAIN } from '../files.js';
import { SIG, nameOf } from '../signals.js';
import { netBindings } from './net.js';
import { outsideBindings } from './outside.js';

export function streamBindings(L) {
  const { sys, Errno, uv, HandleWrap, ReqWrap, bindings, data, host } = L;
  const state = new Int32Array(5), kRead = 0, kOffset = 1, kWritten = 2, kAsync = 3;   // streamBaseState, src/stream_base.h
  const number = (e) => { if (!(e instanceof Errno)) throw e; return uv[e.code] ?? uv.EIO; };

  const scratch = L.scratch = new Uint8Array(65536);         // everything is read into this, and only what has come is copied
  class WriteWrap extends ReqWrap { constructor() { super('WRITEWRAP'); this.writeStatus = null; } }
  class ShutdownWrap extends ReqWrap { constructor() { super('SHUTDOWNWRAP'); } }
  class LibuvStreamWrap extends HandleWrap {
    #fd = -1; #reading = false; #queue = []; #user = null; #read = 0; #written = 0; #shutdown = null; #blocking = false; #listener = null; #as = null; #held = false; #poll = () => this.#look();
    constructor(type) { super(type); }
    get fd() { return this.#fd; } get bytesRead() { return this.#read; } get bytesWritten() { return this.#written; } get isStreamBase() { return true; }
    get writeQueueSize() { return this.#queue.reduce((n, x) => n + x.b.length - x.at, 0); }
    take(fd) { this.#fd = fd; L.taken.add(this); }
    hold_(on) { this.#held = on; if (!on) L.poke(); }
    speakFor_(w) { this.#as = w; }                             // what is read and written belongs to the TLSWrap around this
    receive_(b) { b = L.u8(b).slice(); L.push(() => this.#give(b.length, b)); }      // something that was read before that
    listener_(f) { this.#listener = f; }                       // the HTTP parser reads instead of the library. It gives false for what it leaves to it
    #watch() { if (this.#reading || this.#queue.length) { L.poll(this.#poll); this.begin(); } else { L.unpoll(this.#poll); this.rest(); } }
    #look() {                                                  // asked by the loop; gives what is to be called
      if (this.#queue.length) {
        const w = this.#queue[0]; let err = 0;
        try { this.#push(w); } catch (e) { err = number(e); }
        if (err || w.at === w.b.length) { this.#queue.shift(); if (!this.#queue.length) L.unfinished.delete(this); this.#watch(); return () => { w.req.done('oncomplete', err, this.#as ?? this, undefined); if (!this.#queue.length) this.#finishShutdown(); }; }
      }
      if (!this.#reading || this.#held) return;
      let b = this.#user ?? scratch, k;
      try { k = sys.read(this.#fd, b, 0, Math.min(b.length, 32768)); }      // as much as a socket of Linux gives at a time. With 64 KB each write() of whoever passes it on would say that it is full
       catch (e) { k = number(e); }
      if (k === AGAIN) return;
      if (k === 0) { k = uv.EOF; this.#reading = false; this.#watch(); }
      if (k > 0) { this.#read += k; if (b === scratch) b = scratch.slice(0, k); }
      return () => this.#give(k, b);
    }
    #give(k, b) {
      if (this.isClosed || this.#listener?.(k, k > 0 ? b.subarray(0, k) : undefined)) return;
      state[kRead] = k; state[kOffset] = 0; if (this.#ipc && k > 0) this.pendingHandle = L.handedBy(this.peer_) ?? this.pendingHandle;
      const r = L.call.call(this.#as ?? this, 'onread', k > 0 && b !== this.#user ? b.buffer : undefined);
      if (this.#user && r instanceof Uint8Array) this.#user = r;
    }
    #push(w) { while (w.at < w.b.length) { const k = sys.write(this.#fd, w.b, w.at, w.b.length - w.at); if (k === AGAIN) return; w.at += k; } }
    #write(req, b) {
      this.#written += b.length; state[kWritten] = b.length; state[kAsync] = 0; state[4] = 0;
      const w = { req, b, at: 0 };
      if (!this.#queue.length) { try { if (this.#blocking) { L.writeAll(this.#fd, b); w.at = b.length; } else this.#push(w); } catch (e) { return number(e); } if (w.at === b.length) { return 0; } }
      w.b = b.slice(w.at); w.at = 0;                          // the program may use its buffer again
      // Without a request, a write that isn't done at once gives one back, and the library fills it in
      const made = !req; if (made) req = w.req = new WriteWrap();
      state[kAsync] = 1; req.handle = this.#as ?? this; req.start(); this.#queue.push(w); if (this.#fd === 1 || this.#fd === 2) L.unfinished.add(this); this.#watch(); return made ? req : 0;
    }
    hasPendingRead() { try { return !this.isClosed && this.#fd >= 0 && sys.pending(this.#fd) > 0; } catch { return false; } }
    waiting() { try { return this.#reading && this.#fd >= 0 && sys.pending(this.#fd) > 0; } catch { return false; } }
    flush() { for (const w of this.#queue) L.writeAll(this.#fd, w.b, w.at); this.#queue = []; }
    readStart() { if (this.#fd < 0) return uv.EBADF; this.#reading = true; this.#watch(); return 0; }
    readStop() { this.#reading = false; if (!this.isClosed) this.#watch(); return 0; }
    useUserBuffer(b) { this.#user = L.u8(b); }
    writeBuffer(req, b, handle) { if (this.#ipc && handle) try { L.hand(this.peer_, handle); } catch (e) { return number(e); } return this.#write(req, L.u8(b)); }
    writev(req, chunks, allBuffers) {
      const parts = []; if (allBuffers) for (const c of chunks) parts.push(L.u8(c)); else for (let i = 0; i < chunks.length; i += 2) parts.push(typeof chunks[i] === 'string' ? L.encode(chunks[i], chunks[i + 1]) : L.u8(chunks[i]));
      const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { all.set(p, at); at += p.length; } return this.#write(req, all);
    }
    // Between a program and one that it has started handles go along with messages. `peer_` is the number of the other one
    #ipc = false; withHandles_() { this.#ipc = true; this.peer_ = host.ppid; }
    writeUtf8String(req, s, handle) { if (this.#ipc && handle) try { L.hand(this.peer_, handle); } catch (e) { return number(e); } return this.#write(req, L.encode(s, 'utf8')); } writeAsciiString(req, s) { return this.#write(req, L.encode(s, 'latin1')); }
    writeLatin1String(req, s) { return this.#write(req, L.encode(s, 'latin1')); } writeUcs2String(req, s) { return this.#write(req, L.encode(s, 'utf16le')); }
    shutdown(req) { req.handle = this.#as ?? this; req.start(); this.#shutdown = req; if (!this.#queue.length) this.#finishShutdown(); return 0; }
    #finishShutdown() { const req = this.#shutdown; if (!req) return; this.#shutdown = null; let err = 0; try { if (this.#fd >= 0) sys.shutdown(this.#fd); } catch (e) { err = number(e); } L.push(() => req.done('oncomplete', err, this.#as ?? this, undefined)); }
    setBlocking(on) { this.#blocking = !!on; return 0; }
    onStop() {
      L.unpoll(this.#poll); L.taken.delete(this); this.#reading = false; L.unfinished.delete(this);
      for (const w of this.#queue.splice(0)) L.push(() => w.req.done('oncomplete', uv.ECANCELED, this, undefined));
      if (this.#shutdown) { const r = this.#shutdown; this.#shutdown = null; L.push(() => r.done('oncomplete', uv.ECANCELED, this, undefined)); }
      if (this.#fd >= 0) { try { sys.close(this.#fd); } catch { /* closed already */ } this.#fd = -1; }
    }
  }
  for (const k of ['take', 'flush', 'waiting', 'listener_', 'speakFor_', 'receive_', 'hold_', 'withHandles_']) Object.defineProperty(LibuvStreamWrap.prototype, k, { enumerable: false });
  L.LibuvStreamWrap = LibuvStreamWrap;
  bindings.stream_wrap = () => ({ ...data.values.stream_wrap, streamBaseState: state, WriteWrap, ShutdownWrap, LibuvStreamWrap });

  netBindings(L); outsideBindings(L);
  const later = (what) => function() { throw L.unavailable(what); };
  class UDP extends HandleWrap { constructor() { super('UDPWRAP'); } get fd() { return -9; } }
  for (const k of ['bind', 'bind6', 'send', 'send6', 'connect', 'connect6', 'open']) UDP.prototype[k] = later('dgram');
  for (const k of ['recvStart', 'recvStop', 'disconnect', 'getpeername', 'getsockname', 'addMembership', 'dropMembership', 'addSourceSpecificMembership', 'dropSourceSpecificMembership', 'setMulticastInterface', 'setMulticastTTL', 'setMulticastLoopback', 'setBroadcast', 'setTTL', 'bufferSize', 'getSendQueueSize', 'getSendQueueCount']) UDP.prototype[k] = () => 0;
  bindings.udp_wrap = () => ({ constants: { ...data.values.udp_wrap.constants }, UDP, SendWrap: class SendWrap extends ReqWrap { constructor() { super('UDPSENDWRAP'); } } });

  class TTY extends LibuvStreamWrap {
    constructor(fd, ctx) { super('TTYWRAP'); try { sys.ttySize(fd); this.take(sys.dup(fd, fd)); } catch (e) { ctx.errno = number(e); ctx.code = 'EINVAL'; ctx.message = data.uvErrors[ctx.code][1]; ctx.syscall = 'uv_tty_init'; ctx.errno = uv[ctx.code]; } }
    getWindowSize(a) { try { [a[0], a[1]] = sys.ttySize(this.fd); return 0; } catch (e) { return number(e); } }
    setRawMode(on) { try { if (!sys.ttyRaw(this.fd, on ? 2 : 0) && on) sys.m.post(0, { q: 'raw', pid: sys.m.pid }); return 0; } catch (e) { return number(e); } }
  }
  bindings.tty_wrap = () => ({ ...data.values.tty_wrap, TTY, isTTY: (fd) => sys.kind(fd) === 'TTY' });
  L.handleType = (fd) => ['TCP', 'TTY', 'UDP', 'FILE', 'PIPE', 'UNKNOWN', 'INVALID'].indexOf(sys.kind(fd));

  // ---- Signals
  const wanted = new Map(), mask = [0, 0];
  const tellKernel = () => { mask[0] = mask[1] = 0; for (const s of wanted.keys()) mask[s >> 5] |= 1 << (s & 31); sys.handlers(mask); };
  class Signal extends HandleWrap {
    #sig = 0; constructor() { super('SIGNALWRAP'); }
    start(sig) { if (sig === SIG.SIGKILL || sig === SIG.SIGSTOP) return uv.EINVAL; this.onStop(); this.#sig = sig; if (!wanted.has(sig)) wanted.set(sig, new Set()); wanted.get(sig).add(this); tellKernel(); this.begin(); return 0; }
    stop() { this.onStop(); this.rest(); return 0; }
    onStop() { const s = wanted.get(this.#sig); if (s) { s.delete(this); if (!s.size) wanted.delete(this.#sig); this.#sig = 0; tellKernel(); } }
  }
  L.onMail.signal = ({ sig }) => { for (const w of wanted.get(sig) ?? []) L.push(() => { if (!w.isClosed) w.call('onsignal', sig); }); };
  bindings.signal_wrap = () => ({ Signal });
  L.kill = (to, sig) => { if (sig < 0 || sig > 64) return uv.EINVAL; const r = L.askNow({ q: 'kill', to, sig }); return r.error ? uv[r.error] : 0; };

  // ---- Other programs
  const children = new Map();
  L.onMail.exit = (x) => { const c = children.get(x.pid); if (c) { children.delete(x.pid); c.over(x); } };
  const pairs = (l) => { const e = { __proto__: null }; for (let p of l) { p = `${p}`; const i = p.indexOf('=', 1); if (i > 0 && !(p.slice(0, i) in e)) e[p.slice(0, i)] = p.slice(i + 1); } return e; };
  // Starts it, with its descriptors given as [[number there, number here]]
  function spawn({ file, args, cwd, envPairs, detached, uid, gid }, fds) {
    if ((uid !== undefined && uid !== null && uid !== 1000) || (gid !== undefined && gid !== null && gid !== 1000)) return { error: 'EPERM' };
    const env = envPairs ? pairs(envPairs) : { ...host.env };
    return L.askNow({ q: 'spawn', spec: { file: `${file}`, args: (args ?? [file]).map((a) => `${a}`), env, cwd: cwd ?? undefined, fds, group: detached ? 'new' : undefined, away: !!detached, umask: sys.umask } });
  }
  const none = () => { const fd = sys.open('/dev/null', 2); return fd; };
  class Process extends HandleWrap {
    constructor() { super('PROCESSWRAP'); }
    spawn(file, args, cwd, envPairs, stdio = [], flags = 0, uid, gid) {
      const fds = [], close = [], mine = [];
      let r;
      try {
        stdio.forEach((s, i) => {
          if (s.type === 'ignore') { if (i > 2) return; const fd = none(); close.push(fd); fds.push([i, fd]); }
          else if (s.type === 'pipe' || s.type === 'overlapped') { const [a, b] = sys.pipe(true); close.push(b); fds.push([i, b]); mine.push([s.handle, a]); }
          else { const fd = s.type === 'wrap' ? s.handle.fd : s.type === 'inherit' ? i : s.fd; sys.fstat(fd); fds.push([i, fd]); }
        });
        r = spawn({ file, args, cwd, envPairs, detached: flags & data.values.process_wrap.constants.kProcessFlagDetached, uid, gid }, fds);
      } catch (e) { r = { error: e instanceof Errno ? e.code : (() => { throw e; })() }; }
      for (const fd of close) sys.close(fd);
      for (const [handle, fd] of mine) handle.take(fd); L.hide(this, 'pipes', mine.map((x) => x[0]));         // also if it didn't start: then they are at their end at once
      if (r.error) return uv[r.error];
      this.pid = r.pid; for (const [handle] of mine) if ('peer_' in handle) handle.peer_ = r.pid; children.set(r.pid, this); this.begin(); return 0;
    }
    // Its last output comes first, as long as somebody is reading it
    over({ code, signal }) { if (this.pipes?.some((h) => h.waiting())) { L.push(() => this.over({ code, signal })); return; } L.push(() => { this.rest(); this.pid = undefined; if (!this.isClosed) this.call('onexit', code ?? 0, signal ? nameOf(signal) : ''); }); }
    // One that has ended is still there for its parent until that has heard of it, as on Linux
    kill(sig) { if (this.pid === undefined) return uv.ESRCH; const r = L.kill(this.pid, sig); return r === uv.ESRCH ? 0 : r; }
  }
  Object.defineProperty(Process.prototype, 'over', { enumerable: false });
  bindings.process_wrap = () => ({ constants: { ...data.values.process_wrap.constants }, Process, getEnvPairs: () => Object.entries(host.env).map(([k, v]) => `${k}=${v}`) });

  bindings.spawn_sync = () => ({ spawn(o) {                    // src/spawn_sync.cc
    const fds = [], close = [], out = [], ins = []; let r, error = 0;
    try {
      o.stdio.forEach((s, i) => {
        if (s.type === 'ignore') { if (i > 2) return; const fd = none(); close.push(fd); fds.push([i, fd]); }
        else if (s.type === 'pipe') { const [a, b] = sys.pipe(true); close.push(b); fds.push([i, b]); const p = { i, fd: a, parts: [], size: 0, input: s.input && L.u8(s.input), at: 0, open: true, writes: s.readable }; if (s.readable) ins.push(p); if (s.writable) out.push(p); if (!s.writable) p.silent = true; if (!s.readable) sys.shutdown(a); }
        else { const fd = s.type === 'inherit' ? i : s.type === 'wrap' ? s.handle.fd : s.fd; sys.fstat(fd); fds.push([i, fd]); }
      });
      r = spawn(o, fds);
    } catch (e) { r = { error: e instanceof Errno ? e.code : (() => { throw e; })() }; }
    for (const fd of close) sys.close(fd);
    const all = [...new Set([...ins, ...out])], result = { pid: r.pid ?? 0, status: null, signal: null, output: null };
    if (r.error) { for (const p of all) sys.close(p.fd); result.error = uv[r.error]; return result; }
    let exit; const kill = () => { L.ask({ q: 'kill', to: r.pid, sig: o.killSignal || SIG.SIGTERM }, () => {}); };
    const until = o.timeout > 0 ? performance_.now() + o.timeout : Infinity; let killed = false;
    const work = () => {
      let busy = true;
      while (busy) {
        busy = false;
        for (const p of ins) if (p.writes) { try { while (p.input && p.at < p.input.length) { const k = sys.write(p.fd, p.input, p.at, p.input.length - p.at); if (k === AGAIN) break; p.at += k; busy = true; } } catch { p.at = p.input?.length ?? 0; } if (!p.input || p.at >= p.input.length) { p.writes = false; sys.shutdown(p.fd); } }
        for (const p of out) if (p.open) { const k = sys.read(p.fd, scratch, 0, 65536); if (k === 0) { p.open = false; } else if (k > 0) { busy = true; if (!p.full) { p.parts.push(scratch.slice(0, k)); p.size += k; if (o.maxBuffer >= 0 && Number.isFinite(o.maxBuffer) && p.size > o.maxBuffer) { p.full = true; error ||= uv.ENOBUFS; if (!killed) { killed = true; kill(); } } } } }
      }
      const mail = L.takeMail(); for (let i = 0; i < mail.length; i++) if (mail[i].t === 'exit' && mail[i].pid === r.pid) exit = mail.splice(i--, 1)[0]; else if (mail[i].t === 'answer') L.onMail.answer(mail.splice(i--, 1)[0]);
      return exit && (killed || out.every((p) => !p.open));
    };
    if (!L.sleepUntil(work, until)) { error ||= uv.ETIMEDOUT; killed = true; kill(); L.sleepUntil(work, Infinity); }
    for (const p of all) sys.close(p.fd);
    result.status = exit.signal ? null : exit.code; result.signal = exit.signal ? nameOf(exit.signal) : null; if (error) result.error = error;
    result.output = o.stdio.map((s, i) => { const p = out.find((x) => x.i === i); if (!p) return null; const n = p.size, b = new Uint8Array(n); let at = 0; for (const x of p.parts) { if (at >= n) break; const y = x.subarray(0, n - at); b.set(y, at); at += y.length; } return L.toBuffer(b); });
    return result;
  } });
  const performance_ = L.browser.performance;
}
