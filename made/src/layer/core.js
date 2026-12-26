// What all the bindings stand on: errors, symbols, the loop, and the objects that Node calls handles and requests.
import { Errno } from '../memory.js';

export function makeCore({ sys, data, host }) {
  const L = { sys, m: sys.m, data, host, bindings: { __proto__: null }, loaders: {}, perContext: {}, callbacks: {}, process: null };
  // Kept before Node's library replaces the globals with its own
  const { MessageChannel, setTimeout, clearTimeout, performance, queueMicrotask } = globalThis, { SharedArrayBuffer, WebAssembly, URL } = globalThis;
  L.browser = { MessageChannel, MessagePort, BroadcastChannel, DOMException, setTimeout: (f, ms) => setTimeout(f, ms), clearTimeout: (t) => clearTimeout(t), performance, queueMicrotask, URL, TextEncoder, TextDecoder, structuredClone, atob, btoa, crypto, WebAssembly, Promise, Proxy, eval: globalThis.eval, Intl, listen: self.addEventListener.bind(self), URLPattern: globalThis.URLPattern, cores: navigator.hardwareConcurrency };
  const nop = L.nop = () => {};
  L.u8 = (v, off = 0, len) => v instanceof ArrayBuffer || v instanceof SharedArrayBuffer ? new Uint8Array(v, off, len) : new Uint8Array(v.buffer, v.byteOffset + off, len ?? v.byteLength - off);

  // ---- Names and errors
  const privateSymbols = L.privateSymbols = {}, symbols = L.symbols = {}, perIsolateSymbols = L.perIsolateSymbols = {};
  for (const k in data.privateSymbols) privateSymbols[k] = Symbol(data.privateSymbols[k]);
  for (const [k, d] of data.symbols) perIsolateSymbols[k] = symbols[d] = Symbol(d);    // the per-context scripts use the name in C++, all others the description
  const uv = L.uv = {}; for (const k in data.uvErrors) uv[k] = data.uvErrors[k][0];
  const text = (p) => typeof p === 'string' ? p : L.browser.decode(p);
  L.browser.decode = ((d) => (b) => d.decode(b))(new TextDecoder());
  L.uvException = (code, syscall, path, dest, message) => {   // api/exceptions.cc, UVException
    let s = `${code}: ${message ?? data.uvErrors[code]?.[1] ?? 'unknown error'}, ${syscall}`;
    if (path !== undefined) s += ` '${text(path)}'`; if (dest !== undefined) s += ` -> '${text(dest)}'`;
    const e = new Error(s); e.errno = uv[code]; e.code = code; e.syscall = syscall;
    if (path !== undefined) e.path = text(path); if (dest !== undefined) e.dest = text(dest);
    return e;
  };
  L.error = (Type, code, message) => { const e = new Type(message); Object.defineProperty(e, 'code', { __proto__: null, value: code, writable: true, enumerable: true, configurable: true }); return e; };
  L.unavailable = (what) => L.error(TypeError, 'ERR_FEATURE_UNAVAILABLE_ON_PLATFORM', `The feature ${what} is unavailable on the current platform, which is being used to run Node.js`);
  L.no = (what) => ({ [what]: function() { throw L.unavailable(what); } })[what];
  // A class that can be there and be extended, and says what is missing when somebody makes one
  L.noClass = (name, what = name, methods = []) => { const C = { [name]: class { constructor() { throw L.unavailable(what); } } }[name]; for (const k of methods) C.prototype[k] = function() {}; return C; };
  // The same, whatever a program has put into the prototypes, and with nothing in it if it was given away
  const own = (C, k) => Object.getOwnPropertyDescriptor(C.prototype, k).get, T = Object.getPrototypeOf(Uint8Array), get = (list) => (v) => list.map((f) => f.call(v)), ofArray = get(['buffer', 'byteOffset', 'byteLength'].map((k) => own(T, k))), ofView = get(['buffer', 'byteOffset', 'byteLength'].map((k) => own(DataView, k))), detached = own(ArrayBuffer, 'detached'), kindOf = own(T, Symbol.toStringTag), isView = ArrayBuffer.isView, Bytes = Uint8Array, Shared = SharedArrayBuffer;
  L.pure = (v) => { if (!isView(v)) return v instanceof Shared ? new Bytes(v) : detached.call(v) ? new Bytes(0) : new Bytes(v); const [b, at, n] = kindOf.call(v) === undefined ? (() => { try { return ofView(v); } catch { return [new ArrayBuffer(0), 0, 0]; } })() : ofArray(v); return !(b instanceof Shared) && detached.call(b) ? new Bytes(0) : new Bytes(b, at, n); };
  L.hide = (o, k, value) => Object.defineProperty(o, k, { __proto__: null, value, writable: true, enumerable: false, configurable: true });

  // ---- The loop. One task of the browser for each callback that Node would make.
  // A browser runs promises only when no JavaScript is on the stack, and has no call for it. Node's library calls
  // runMicrotasks() in the middle of processTicksAndRejections, processTimers and processImmediate. All three can be
  // left there by an exception and go on where they were at the next call, because Node itself needs that after an
  // uncaught exception. So runMicrotasks() throws DRAIN, we go back to the browser, it runs the promises, and the
  // next task goes on. (NOTES.md, "The order")
  const DRAIN = { __proto__: null, drain: true };
  const tickInfo = L.tickInfo = new Uint8Array(2), immediateInfo = L.immediateInfo = new Uint32Array(3), timeoutInfo = L.timeoutInfo = new Int32Array(1);
  const lib = L.lib = { ticks: null, immediates: null, timers: null };
  const t0 = performance.now(); let loopTime = 0;
  const update = () => { loopTime = Math.floor(performance.now() - t0); };
  L.now = () => loopTime; L.updateNow = () => { update(); return loopTime; };
  const { port1, port2 } = new MessageChannel();
  let posted = false, ended = false, inLoop = false, drained = false;
  const post = L.wake = () => { if (!posted && !ended && L.started) { posted = true; port2.postMessage(0); } };
  port1.onmessage = () => { posted = false; turn(); };
  L.end = () => { ended = true; };

  L.refs = 0;                                                // handles and requests that keep the program alive
  L.ref = () => { L.refs++; }; L.unref = () => { L.refs--; post(); };
  const queue = [], closing = []; let batch = [], pollers = new Set(), dirty = false, heard = -1, armed = false, wakeTimer, wakeAt = Infinity;
  L.push = (fn) => { queue.push(fn); post(); };              // something has happened: run fn as a callback
  L.closing = (fn) => { closing.push(fn); post(); };
  L.poll = (p) => { pollers.add(p); dirty = true; post(); };  // p() is asked after each ring of the bell, and gives a callback or nothing
  L.unpoll = (p) => { pollers.delete(p); };
  L.poke = () => { dirty = true; post(); };

  // Runs something of Node's library or of the program. false: it was left to let the promises run.
  // An exception isn't caught here, because only then the browser says where it was thrown: it goes on to `error` below.
  let draining = false, failed = false;
  const guard = L.guard = (fn, ...a) => {
    const was = inLoop; inLoop = true; let done = false, r;
    try { r = fn.apply(L.process, a); done = true; } finally { inLoop = was; if (!done && draining) { draining = false; return { done: false }; } }
    return { done: true, r };
  };
  L.browser.listen('error', (e) => { e.preventDefault(); if (ended) return; inLoop = false; drained = false; L.thrownAt = { file: e.filename, line: e.lineno, column: e.colno }; L.fatal(e.error, false); L.thrownAt = undefined; failed = !ended; settle = 0; post(); });
  L.runMicrotasks = () => { if (drained) drained = false; else if (inLoop) { draining = true; throw DRAIN; } };
  function ticks(nothingRan) {                                // InternalCallbackScope::Close
    drained = nothingRan;
    const { done } = guard(lib.ticks); drained = false;
    if (!done) tickInfo[0] = 0;                               // the line that says so was skipped, and the queue is empty here
  }
  // After a callback: the next task finds the promises done, and the one after it has heard of each rejection.
  let settle = 2, phase = 0, again = null, beforeExit = 0;
  const ran = () => { if (tickInfo[0]) ticks(false); settle = 0; post(); };
  L.started = false;                                         // a worker that is only warmed up does nothing yet
  L.ran = ran;
  function turn() {
    if (ended) return;
    if (failed) { failed = false; if (again) { const f = again; again = null; f(); return ran(); } }      // Node goes on with the other timers or immediates first
    if (tickInfo[0]) return ran();
    if (settle < 1) { settle++; return post(); }
    if (tickInfo[1]) { ticks(true); return ran(); }
    if (again) { const f = again; again = null; f(); return ran(); }
    for (;;) {
      if (phase === 0) { if (!alive() && !queue.length && !dirty && !pollers.size) return finish(); phase = 1; update(); if (timerDue <= loopTime) { beforeExit = 0; runTimers(); return ran(); } }
      if (phase === 1) { phase = 2; hear(); batch = queue.splice(0); }
      if (phase === 2) { if (batch.length) { beforeExit = 0; update(); guard(batch.shift()); return ran(); } phase = 3; }
      if (phase === 3) { phase = 4; if (immediateInfo[0]) { beforeExit = 0; runImmediates(); return ran(); } }
      if (phase === 4) { if (closing.length) { beforeExit = 0; guard(closing.shift()); return ran(); } phase = 0; }
      if (queue.length || dirty || immediateInfo[0] || sys.m.seen() !== heard) { if (queue.length + immediateInfo[0] > 50) return post(); continue; }
      break;
    }
    if (!alive()) return finish();                           // what is left keeps nobody waiting
    update();
    if (timerDue !== wakeAt) { clearTimeout(wakeTimer); wakeAt = timerDue; if (timerDue !== Infinity) wakeTimer = setTimeout(() => { wakeAt = Infinity; post(); }, Math.max(0, timerDue - (performance.now() - t0))); }
    if (!armed) { const r = sys.m.later(heard); if (!r.async) return post(); armed = true; r.value.then(() => { armed = false; post(); }); }
  }
  const alive = () => timeoutInfo[0] > 0 || immediateInfo[1] > 0 || L.refs > 0 || closing.length > 0;
  let timerDue = Infinity;
  L.schedule = (ms) => { timerDue = L.updateNow() + Math.max(1, ms); if (!inLoop || phase === 0) post(); };
  function runTimers() {
    again = runTimers;                                        // after an exception, too
    const { done, r } = guard(lib.timers, loopTime);
    if (!done) { tickInfo[0] = 0; return; }
    again = null; timerDue = r ? Math.abs(r) : Infinity;
  }
  function runImmediates() { again = runImmediates; const { done } = guard(lib.immediates); if (!done) tickInfo[0] = 0; else again = null; }

  // ---- What comes from the kernel, and the pipes that have become ready
  const mail = []; L.onMail = { __proto__: null };
  function hear() {
    heard = sys.m.seen();
    for (let x; (x = sys.m.take()) !== undefined;) mail.push(x);
    const first = mail.splice(0);                             // what has come out of a pipe is told before what came later as a message
    if (dirty || pollers.size) { dirty = false; for (const p of [...pollers]) { const f = pollers.has(p) && p(); if (f) { queue.push(f); dirty = true; } } }
    for (const x of first) L.onMail[x.t]?.(x);
  }
  L.fetch = (kind) => { for (let x; (x = sys.m.take()) !== undefined;) mail.push(x); for (let i = 0; i < mail.length;) if (mail[i].t === kind) L.onMail[kind](mail.splice(i, 1)[0]); else i++; };      // these first, and the others when it is their turn
  let number = 0; const asked = new Map();
  L.ask = (q, then) => { const id = ++number; if (then) asked.set(id, then); sys.m.post(0, { ...q, id: then && id, pid: sys.m.pid }); };
  L.onMail.answer = (x) => { const f = asked.get(x.id); asked.delete(x.id); f?.(x); };
  // Asks and sleeps until the answer is there. What else arrives meanwhile waits for its turn.
  L.askNow = (q) => { let r; L.ask(q, (x) => { r = x; }); L.sleepUntil(() => { for (let x; !r && (x = sys.m.take()) !== undefined;) if (x.t === 'answer') L.onMail.answer(x); else mail.push(x); return r; }); return r; };
  L.sleepUntil = (ready, until = Infinity) => { for (;;) { const seen = sys.m.seen(), r = ready(); if (r) return r; const left = until - performance.now(); if (left <= 0) return undefined; sys.m.sleep(seen, left === Infinity ? undefined : left); } };
  L.mail = mail; L.takeMail = () => { for (let x; (x = sys.m.take()) !== undefined;) mail.push(x); return mail; };

  // ---- The end
  function finish() {                                         // api/embed_helpers.cc, SpinEventLoopInternal
    if (!beforeExit++) { L.guard(() => L.process.emit('beforeExit', L.process.exitCode || 0)); return ran(); }
    let code;
    try { code = L.lib.emitExit(); } catch (e) { L.fatal(e, false); const info = L.process[privateSymbols.exit_info_private_symbol]; code = info[2] ? info[1] : 1; }     // also if somebody has handled it: there is nothing to go on with
    L.exit(code);
  }
  const unfinished = L.unfinished = new Set();                // streams for stdout and stderr with something left to write
  L.exit = (code, signal) => {
    ended = true;
    for (const s of [...unfinished]) try { s.flush(); } catch { /* the reader is gone */ }
    if (!signal && !host.thread) try { sys.ttyRaw(0, 0); } catch { /* no terminal */ }
    sys.m.post(0, { q: 'exit', pid: sys.m.pid, code: host.thread ? code | 0 : code & 255, signal });
    for (;;) sys.m.sleep(sys.m.seen());                       // the kernel ends this worker. It must not come back
  };
  L.print = (fd, s) => { const b = new L.browser.TextEncoder().encode(s); try { writeAll(fd, b); } catch { /* as in C */ } };
  const writeAll = L.writeAll = (fd, b, from = 0, to = b.length) => { while (from < to) { let k; L.sleepUntil(() => (k = sys.write(fd, b, from, to - from)) !== -11); from += k; } };
  L.fatal = (err, fromPromise) => {                           // node_errors.cc, TriggerUncaughtException
    const { process } = L; let handled = false;
    if (typeof process?._fatalException === 'function') try { handled = process._fatalException(err, !!fromPromise); } catch (e) { L.thrownAt = undefined; L.print(2, L.describe(e)); return L.exit(7); }
    else { L.print(2, L.describe(err)); return L.exit(6); }
    if (handled !== false) return;
    L.print(2, L.describe(err, fromPromise));
    const info = process[privateSymbols.exit_info_private_symbol];
    L.exit(info[2] ? info[1] : 1);
  };

  // ---- AsyncWrap (async_wrap.cc) and HandleWrap (handle_wrap.cc)
  const f = data.values.async_wrap.constants, fields = L.asyncFields = new Uint32Array(9), ids = L.asyncIds = new Float64Array(4), stackIds = L.asyncIdStack = new Float64Array(32); const deep = [];
  fields[f.kCheck] = 1; ids[f.kAsyncIdCounter] = 1; ids[f.kDefaultTriggerAsyncId] = -1;
  L.settled = new WeakMap();
  L.resources = []; L.frame = undefined; let hooks = {}; L.setHooks = (h) => { hooks = h; };
  L.pushIds = (a, t) => { const n = fields[f.kStackLength]; if (n * 2 >= 32) deep[n] = [ids[0], ids[1]]; else { stackIds[n * 2] = ids[0]; stackIds[n * 2 + 1] = ids[1]; } fields[f.kStackLength]++; ids[0] = a; ids[1] = t; };
  L.popIds = () => { if (!fields[f.kStackLength]) return false; const n = --fields[f.kStackLength]; if (n * 2 >= 32) [ids[0], ids[1]] = deep[n]; else { ids[0] = stackIds[n * 2]; ids[1] = stackIds[n * 2 + 1]; } if (L.resources.length > n) L.resources.length = n; return n > 0; };
  L.clearIds = () => { ids[0] = ids[1] = 0; fields[f.kStackLength] = 0; L.resources.length = 0; };
  let destroyed = [];
  L.queueDestroy = (id) => { if (!fields[f.kDestroy]) return; if (!destroyed.length) L.browser.setTimeout(() => L.push(() => { const d = destroyed; destroyed = []; for (const x of d) hooks.destroy(x); }), 0); destroyed.push(id); };
  const active = L.active = new Set(); L.taken = new Set();       // and the streams that are open, whether they do something or not
  class AsyncWrap {
    #id = 0; #trigger = 0; #type; #frame;
    constructor(type) { this.#type = type; if (type) AsyncWrap.reset(this, this); }
    static reset(w, resource) {
      if (w.#id) L.queueDestroy(w.#id);
      w.#id = ++ids[f.kAsyncIdCounter]; const t = ids[f.kDefaultTriggerAsyncId]; w.#trigger = t >= 0 ? t : ids[0]; w.#frame = L.frame;
      if (fields[f.kInit]) hooks.init(w.#id, w.#type, w.#trigger, resource);
    }
    static provide(w, type, resource) { w.#type = type; AsyncWrap.reset(w, resource); }
    asyncReset(resource = this) { AsyncWrap.reset(this, resource); }
    getAsyncId() { return this.#id; }
    getProviderType() { return data.values.async_wrap.Providers[this.#type]; }
    // MakeCallback: runs what the library has put there, in the surroundings that this object was made in
    call(key, ...args) {
      const fn = this[key]; if (typeof fn !== 'function') return;
      const frame = L.frame; L.frame = this.#frame; const n = fields[f.kStackLength];
      L.pushIds(this.#id, this.#trigger); L.resources[n] = this;
      if (fields[f.kBefore]) hooks.before(this.#id);
      const r = fn.apply(this, args);                           // if it throws, the library clears the ids itself
      if (fields[f.kAfter]) hooks.after(this.#id);
      L.popIds(); L.frame = frame; return r;
    }
    static gone(w) { if (w.#id) L.queueDestroy(w.#id); } gone() { AsyncWrap.gone(this); }
    get typeName() { return this.#type; }
  }
  for (const k of ['call', 'gone', 'typeName']) Object.defineProperty(AsyncWrap.prototype, k, { enumerable: false });
  // The library gives MessagePort another prototype, so what we need ourselves is also there without one.
  class HandleWrap extends AsyncWrap {
    #ref = true; #state = 0; #counted = false; #on = false;    // state: 0 open, 1 closing, 2 closed. Counted only while it is active
    static begin(h) { h.#on = true; active.add(h); HandleWrap.count(h); }
    static rest(h) { h.#on = false; active.delete(h); HandleWrap.count(h); }
    static count(h) { const c = h.#ref && h.#on && h.#state === 0; if (c !== h.#counted) { h.#counted = c; c ? L.ref() : L.unref(); } }
    static closed(h) { return h.#state > 0; }
    begin() { HandleWrap.begin(this); } rest() { HandleWrap.rest(this); } get isClosed() { return this.#state > 0; }
    hasRef() { return this.#ref && this.#state === 0; }
    ref() { if (this.#state === 0) { this.#ref = true; HandleWrap.count(this); } } unref() { if (this.#state === 0) { this.#ref = false; HandleWrap.count(this); } }
    close(cb) {
      if (this.#state) return; this.#state = 1; this.onStop?.(); HandleWrap.rest(this); if (typeof cb === 'function') this[symbols.handle_onclose] = cb;
      L.ref(); L.closing(() => { this.#state = 2; L.unref(); try { if (this[symbols.handle_onclose]) call.call(this, symbols.handle_onclose); } finally { AsyncWrap.gone(this); } });
    }
    onStop() {}
  }
  const { call } = AsyncWrap.prototype;
  for (const k of ['begin', 'rest', 'isClosed', 'onStop']) Object.defineProperty(HandleWrap.prototype, k, { enumerable: false });
  // Requests keep the program alive until they are answered
  class ReqWrap extends AsyncWrap {
    start() { L.ref(); active.add(this); } done(key, ...args) { L.unref(); active.delete(this); const r = this.call(key, ...args); this.gone(); return r; }
  }
  for (const k of ['start', 'done']) Object.defineProperty(ReqWrap.prototype, k, { enumerable: false });
  Object.assign(L, { call, AsyncWrap, HandleWrap, ReqWrap, Errno });
  // For what the browser does by itself, such as compiling WebAssembly
  L.while = (promise) => { L.ref(); const done = () => L.unref(); L.browser.then.call(promise, done, done); return promise; };
  L.browser.then = Promise.prototype.then;
  return L;
}
