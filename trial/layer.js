// The objects behind internalBinding(NAME), as far as console.log, util.inspect, require and timers need them.
// host = { argv, execArgv, env, cwd, write(fd, bytes), exit(code), files: Map(path -> Uint8Array | null for a folder), handleType }
self.makeLayer = function makeLayer(host, data) {
  'use strict';
  // Kept before Node's library replaces the globals with its own.
  const { URL, TextEncoder, TextDecoder, performance, queueMicrotask, setTimeout, clearTimeout, MessageChannel, MessagePort,
    BroadcastChannel, structuredClone, atob, btoa } = globalThis;
  const listen = self.addEventListener.bind(self), makeModules = self.makeModules, cores = navigator.hardwareConcurrency;
  const enc = new TextEncoder(), dec = new TextDecoder('utf-8', { ignoreBOM: true }), evalGlobal = globalThis.eval;
  const missing = new Set();
  const privateSymbols = {}, symbols = {}, perIsolateSymbols = {};
  for (const [k, d] of data.privateSymbols) privateSymbols[k] = Symbol(d);
  // `symbols` is keyed by the description (node_symbols.cc), the per-context scripts by the property name.
  for (const [k, d] of data.symbols) perIsolateSymbols[k] = symbols[d] = Symbol(d);

  const uvByName = {}; for (const k in data.uv) uvByName[k.slice(3)] = data.uv[k];
  const errmap = new Map(data.errmap);
  function uvException(code, syscall, path, dest) {
    const n = uvByName[code];
    const e = new Error(`${code}: ${errmap.get(n)[1]}, ${syscall}${path === undefined ? '' : ` '${path}'`}${dest === undefined ? '' : ` -> '${dest}'`}`);
    e.errno = n; e.code = code; e.syscall = syscall;
    if (path !== undefined) e.path = path;
    if (dest !== undefined) e.dest = dest;
    return e;
  }
  function unavailable(what) {
    const e = new TypeError(`The feature ${what} is unavailable on the current platform, which is being used to run Node.js`);
    e.code = 'ERR_FEATURE_UNAVAILABLE_ON_PLATFORM';
    return e;
  }
  const no = (name) => { const f = function() { throw unavailable(name); }; return f; };
  const nop = () => {};

  // ---- The loop: one browser task for each thing Node would do between two runs of the microtasks.
  // A browser empties the microtask queue only when no JavaScript is on the stack, and offers no call for it.
  // Node's library calls runMicrotasks() in the middle of processTicksAndRejections, processTimers and processImmediate.
  // All three can be left by an exception at exactly those places and go on where they were at the next call,
  // because Node does that itself after an uncaught exception. So runMicrotasks() throws DRAIN, we return to the
  // browser, it runs the microtasks, and the next task goes on.
  const DRAIN = { __proto__: null, drain: true };
  const tickInfo = new Uint8Array(2), immediateInfo = new Uint32Array(3), timeoutInfo = new Int32Array(1);
  let tickCallback, processImmediate, processTimers, inLoop = false;
  let timerDue = Infinity, timerAgain = false, immediateAgain = false, wakeTimer, ended = false;
  const t0 = performance.now(), now = () => Math.floor(performance.now() - t0);
  const { port1, port2 } = new MessageChannel();
  let posted = false;
  const post = () => { if (!posted && !ended) { posted = true; port2.postMessage(0); } };
  const events = [];          // what arrives from outside: functions, each run as one callback
  let keepAlive = 0;          // handles and requests with a ref
  let settle = null;          // resolved when the program is over
  port1.onmessage = () => { posted = false; turn(); };

  function guard(fn, ...a) {  // true: finished, false: stopped to let the microtasks run
    try { inLoop = true; const r = fn(...a); return { done: true, r }; } catch (e) {
      if (e !== DRAIN) { fatal(e); return { done: true }; }
      return { done: false };
    } finally { inLoop = false; }
  }
  let drained = false;
  function ticks(nothingRan = false) {          // Node: InternalCallbackScope::Close
    if (!tickInfo[0] && !tickInfo[1]) return;
    drained = nothingRan && !tickInfo[0];   // only a rejection to report, in a fresh task: the microtasks are done
    guard(tickCallback); drained = false;
    tickInfo[0] = 0;          // DRAIN skipped the line that says so; the queue is empty here
  }
  let phase = 0;
  function turn() {
    if (ended) return;
    // First whatever the last callback and its microtasks left behind.
    if (tickInfo[0] || tickInfo[1]) { ticks(true); post(); return; }
    if (timerAgain) { runTimers(); post(); return; }
    if (immediateAgain) { runImmediates(); post(); return; }
    if (phase === 0) { phase = 1; if (timerDue <= now()) { runTimers(); post(); return; } }
    if (phase === 1) {
      if (events.length) { beforeExitTurn = 0; guard(events.shift()); ticks(); post(); return; }
      phase = 2;
    }
    if (phase === 2) { phase = 0; if (immediateInfo[0]) { runImmediates(); post(); return; } }
    if (events.length) { post(); return; }
    clearTimeout(wakeTimer);
    if (timerDue !== Infinity) wakeTimer = setTimeout(post, Math.max(0, timerDue - now()));
    if (!timeoutInfo[0] && !immediateInfo[1] && !keepAlive) finish();
  }
  function runTimers() {
    timerAgain = false; beforeExitTurn = 0;
    const { done, r } = guard(processTimers, now());
    if (!done) { timerAgain = true; tickInfo[0] = 0; return; }
    timerDue = Infinity;
    if (r) { timerDue = Math.abs(r); }
    ticks();
  }
  function runImmediates() {
    immediateAgain = false; beforeExitTurn = 0;
    const { done } = guard(processImmediate);
    if (!done) { immediateAgain = true; tickInfo[0] = 0; return; }
    ticks();
  }
  let beforeExitTurn = 0;   // set back to 0 whenever a timer, an immediate or an event runs
  let barrier = 0; const BARRIER = {};
  function finish() {
    // SpinEventLoopInternal: beforeExit may start something new, and then the loop goes on.
    if (beforeExitTurn++ === 0) { barrier = 0; guard(() => process.emit('beforeExit', process.exitCode || 0)); ticks(); post(); return; }
    // A browser reports an unhandled rejection in a task of its own, some time later. One of our own, made now,
    // is reported after all the earlier ones: when it comes, there is none left.
    if (barrier < 2) { if (barrier === 0) { barrier = 1; Promise.reject(BARRIER); } return; }
    ended = true;
    process._exiting = true;
    if (made?.pending && process.exitCode === undefined) process.exitCode = 13;   // src/api/hooks.cc
    try { process.emit('exit', process.exitCode || 0); } catch (e) { ended = false; fatal(e); return; }
    host.exit(process.exitCode || 0);
  }
  function fatal(err, fromPromise = false) {   // errors::TriggerUncaughtException
    let handled = false;
    try { handled = process._fatalException(err, fromPromise); } catch (e) { err = e; }
    if (handled !== false) return;
    if (process[privateSymbols.exit_info_private_symbol][2] === 0) process.exitCode = 1;   // kHasExitCode, exit code 1
    let text;
    try { text = enhance(err); } catch { text = String(err?.stack ?? err); }
    host.write(2, enc.encode(text));
    ended = true;
    host.exit(process.exitCode ?? 1);
  }
  let beforeInspector, afterInspector;
  function enhance(err) {
    const where = err instanceof Error && lastPosition(err);
    if (beforeInspector) beforeInspector(err);
    let stack = err?.stack;
    if (afterInspector && err && typeof err === 'object') { try { stack = afterInspector(err) || stack; } catch { /* as in C++ */ } }
    if (err === null || (typeof err !== 'object' && typeof err !== 'function')) return `Uncaught:\n${String(err)}\n\nNode.js ${data.version}\n`;
    return `${where || ''}${stack}\n\nNode.js ${data.version}\n`;
  }
  function lastPosition(err) {                 // The line of the program with ^ below it
    const m = /\n    at (?:.*\()?(\/[^\n:]+):(\d+):(\d+)/.exec(err.stack);
    const f = m && host.files.get(m[1]);
    if (!f) return '';
    const line = dec.decode(f).split('\n')[m[2] - 1] ?? '';
    return `${m[1]}:${m[2]}\n${line}\n${' '.repeat(m[3] - 1)}^\n\n`;
  }

  // ---- Files: a Map, because the real ones are not part of this trial
  const files = host.files, fds = new Map([[0, { dev: 0 }], [1, { dev: 1 }], [2, { dev: 2 }]]);
  const norm = (p) => { p = typeof p === 'string' ? p : dec.decode(p); const o = []; for (const s of (p[0] === '/' ? p : host.cwd + '/' + p).split('/')) if (s === '..') o.pop(); else if (s && s !== '.') o.push(s); return '/' + o.join('/'); };
  const statValues = new Float64Array(36), bigintStatValues = new BigInt64Array(36);
  function fillStat(p, big, special) {
    const f = files.get(p), dir = f === null, a = big ? bigintStatValues : statValues, size = f ? f.length : 0, w = big ? BigInt : Number;
    const v = [1, special ? 0o20620 : dir ? 0o40755 : 0o100644, 1, 1000, 1000, 0, 4096, 1, size, Math.ceil(size / 512)];
    for (let i = 0; i < 18; i++) a[i] = w(v[i] ?? 0);
    return a;
  }
  // Sync call: throws or returns. With an FSReqCallback: later through oncomplete. With kUsePromises: a promise.
  const call = (req, fn) => {
    if (req === undefined) return fn();
    let r, e = null;
    if (req === symbols.fs_use_promises_symbol) { try { r = fn(); } catch (x) { return Promise.reject(x); } return Promise.resolve(ArrayBuffer.isView(r) ? r.slice() : r); }
    try { r = fn(); if (ArrayBuffer.isView(r)) r = r.slice(); } catch (x) { e = x; }
    keepAlive++;
    events.push(() => { keepAlive--; r === undefined || e ? req.oncomplete(e) : req.oncomplete(null, r); });
    post();
  };
  const need = (p, sys) => { const n = norm(p); if (!files.has(n)) throw uvException('ENOENT', sys, p); return n; };
  const text = (b, encoding) => encoding === 'buffer' ? BufferFrom(enc.encode(b)) : b;
  let BufferProto;
  const BufferFrom = (u8) => { if (BufferProto) Object.setPrototypeOf(u8, BufferProto); return u8; };
  function openSync(p, flags) {
    const n = norm(p);
    if (!files.has(n)) { if (!(flags & 0o100)) throw uvException('ENOENT', 'open', p); files.set(n, new Uint8Array(0)); } else if (flags & 0o1000) files.set(n, new Uint8Array(0));
    let fd = 3; while (fds.has(fd)) fd++;
    fds.set(fd, { path: n, pos: 0 });
    return fd;
  }
  const fdOf = (fd, sys) => { const f = fds.get(fd); if (!f) throw uvException('EBADF', sys); return f; };
  function writeFd(fd, bytes, pos) {
    const f = fdOf(fd, 'write');
    if (f.dev !== undefined) { host.write(fd, bytes.slice()); return bytes.length; }
    const old = files.get(f.path), at = pos ?? f.pos, nu = new Uint8Array(Math.max(old.length, at + bytes.length));
    nu.set(old); nu.set(bytes, at); files.set(f.path, nu); if (pos == null) f.pos = at + bytes.length;
    return bytes.length;
  }
  const u8 = (v, off = 0, len) => new Uint8Array(v.buffer, v.byteOffset + off, len ?? v.byteLength - off);

  const bindings = {
    builtins: () => ({
      builtinIds: data.lines.map((x) => x[2]), natives: {},
      builtinCategories: { cannotBeRequired: [], canBeRequired: data.lines.map((x) => x[2]) },
      config: data.config, configs: data.config,
      compileFunction: library,
      setInternalLoaders(ib, req) { loaders.internalBinding = ib; loaders.require = req; },
      hasCachedBuiltins: () => true, importBuiltinSourceTextModule: no('importBuiltinSourceTextModule'),
    }),
    module_wrap: () => ({
      ModuleWrap: modules().ModuleWrap,
      kUninstantiated: 0, kInstantiating: 1, kInstantiated: 2, kEvaluating: 3, kEvaluated: 4, kErrored: 5, kSourcePhase: 1, kEvaluationPhase: 2,
      setImportModuleDynamicallyCallback(f) { callbacks.dynamic = f; }, setInitializeImportMetaObjectCallback(f) { callbacks.meta = f; },
      createRequiredModuleFacade: (w) => modules().facade(w), throwIfPromiseRejected: nop,
    }),
    // Node's own is C++ (src/node_cjs_lexer.cc). For the real thing: the package cjs-module-lexer. This finds the common forms.
    cjs_lexer: () => ({ parse(code) { const n = new Set(), re = []; for (const m of code.matchAll(/\bexports\.([\w$]+)\s*=|\bexports\[['"]([^'"]+)['"]\]\s*=|defineProperty\(\s*(?:module\.)?exports\s*,\s*['"]([^'"]+)['"]/g)) n.add(m[1] || m[2] || m[3]); const o = /module\.exports\s*=\s*\{([^}]*)\}/.exec(code); if (o) for (const p of o[1].split(',')) { const k = /^\s*([\w$]+)\s*(?:$|:|\()/.exec(p); if (k) n.add(k[1]); } const r = /module\.exports\s*=\s*require\(['"]([^'"]+)['"]\)/.exec(code); if (r) re.push(r[1]); return [n, re]; } }),
    errors: () => ({
      setPrepareStackTraceCallback(cb) { prepare = cb; },
      setGetSourceMapErrorSource: nop, setSourceMapsEnabled: nop, setMaybeCacheGeneratedSourceMap: nop,
      setEnhanceStackForFatalException(a, b) { beforeInspector = a; afterInspector = b; },
      noSideEffectsToString: (v) => { try { return String(v); } catch { return Object.prototype.toString.call(v); } },
      triggerUncaughtException: (e, p) => fatal(e, p), getErrorSourcePositions: no('getErrorSourcePositions'), exitCodes: data.exitCodes,
    }),
    util: () => ({
      privateSymbols, constants: { ...data.util, kPending: 0, kFulfilled: 1, kRejected: 2 },
      shouldAbortOnUncaughtToggle: new Uint32Array(1), isInsideNodeModules: () => false,
      defineLazyProperties(target, id, keys, enumerable = true) {
        for (const key of keys) {
          let value, has = false;
          const get = { [key]() { if (!has) { value = loaders.require(id)[key]; has = true; } return value; } }[key];
          Object.defineProperty(target, key, { __proto__: null, enumerable, configurable: true, get,
            set: { [key](v) { Object.defineProperty(target, key, { __proto__: null, value: v, writable: true, enumerable: true, configurable: true }); } }[key] });
        }
      },
      // Cannot be known in a browser before a microtask has run: every promise looks pending. See notes.md.
      getPromiseDetails: (p) => [0, undefined], markPromiseAsHandled: (p) => { p.catch(nop); },
      getProxyDetails: (p, full = true) => { const d = proxies.get(p); return d === undefined ? undefined : full ? d : d[0]; },
      previewEntries(o, isIterator) {
        // There is no way to look into a WeakMap, and an iterator of a Map can only be read by using it up.
        const e = []; let kv = false;
        if (o instanceof Map) { for (const [k, v] of o) e.push(k, v); kv = true; } else if (o instanceof Set) e.push(...o);
        return isIterator ? [e, kv] : e;
      },
      getOwnNonIndexProperties: (o, filter) => Reflect.ownKeys(o).filter((k) => !(typeof k === 'string' && /^(0|[1-9]\d*)$/.test(k) && +k < 4294967295) && (filter !== 2 || Object.prototype.propertyIsEnumerable.call(o, k))),
      getConstructorName: (o) => { for (let p = o; p; p = Object.getPrototypeOf(p)) { const d = Object.getOwnPropertyDescriptor(p, 'constructor'); if (typeof d?.value === 'function' && d.value.name) return d.value.name; } return 'Object'; },
      getExternalValue: no('getExternalValue'), getCallerLocation: () => undefined, getCallSites: () => [],
      sleep: (ms) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); }, parseEnv: no('parseEnv'),
      arrayBufferViewHasBuffer: () => true, guessHandleType: (fd) => host.handleType?.(fd) ?? 3,   // FILE
      constructSharedArrayBuffer: (n) => new SharedArrayBuffer(n), getSharedArrayBufferGrowable: (b) => b.growable, isConstructor: (f) => { try { Reflect.construct(Object, [], f); return true; } catch { return false; } },
      ...typeChecks,
    }),
    types: () => typeChecks,
    config: () => ({ isDebugBuild: false, openSSLIsBoringSSL: false, hasOpenSSL: false, fipsMode: false, hasIntl: false, hasSmallICU: false, hasTracing: false,
      hasNodeOptions: true, hasInspector: false, noBrowserGlobals: false, bits: 64, getDefaultLocale: () => 'en-US' }),
    async_wrap: () => {
      const f = 'kInit kBefore kAfter kDestroy kPromiseResolve kTotals kCheck kStackLength kUsesExecutionAsyncResource'.split(' ');
      const u = 'kExecutionAsyncId kTriggerAsyncId kAsyncIdCounter kDefaultTriggerAsyncId'.split(' ');
      const constants = {}; f.forEach((k, i) => constants[k] = i); u.forEach((k, i) => constants[k] = i);
      const fields = new Uint32Array(f.length), ids = new Float64Array(4); let stack = []; const res = [];
      fields[6] = 1; ids[2] = 1; ids[3] = -1;
      return { constants, Providers: data.providers, async_hook_fields: fields, async_id_fields: ids, async_ids_stack: new Float64Array(32), execution_async_resources: res,
        setupHooks: nop, setCallbackTrampoline: nop, setPromiseHooks: nop, getPromiseHooks: () => [], registerDestroyHook: nop, queueDestroyAsyncId: nop, executionAsyncResource: (i) => res[i],
        pushAsyncContext(a, t) { stack.push(ids[0], ids[1]); fields[7]++; ids[0] = a; ids[1] = t; },
        popAsyncContext() { if (!fields[7]) return false; ids[1] = stack.pop() ?? 0; ids[0] = stack.pop() ?? 0; return --fields[7] > 0; },
        clearAsyncIdStack() { stack = []; fields[7] = 0; ids[0] = ids[1] = 0; res.length = 0; } };
    },
    async_context_frame: () => ({ getContinuationPreservedEmbedderData: () => frame, setContinuationPreservedEmbedderData: (f) => { frame = f; } }),
    trace_events: () => ({ setTraceCategoryStateUpdateHandler: nop, trace: nop, isTraceCategoryEnabled: () => false, getCategoryEnabledBuffer: () => new Uint8Array(1), getEnabledCategories: nop, available: false, hasAgent: false, CategorySet: class {} }),
    timers: () => ({ immediateInfo, timeoutInfo, getLibuvNow: now, toggleTimerRef: post, toggleImmediateRef: post,
      setupTimers(i, t) { processImmediate = i; processTimers = t; }, scheduleTimer(ms) { timerDue = now() + Math.max(1, ms); post(); } }),
    task_queue: () => ({ tickInfo, enqueueMicrotask: queueMicrotask, setTickCallback(f) { tickCallback = f; }, runMicrotasks() { if (drained) drained = false; else if (inLoop) throw DRAIN; },
      promiseRejectEvents: { kPromiseRejectWithNoHandler: 0, kPromiseHandlerAddedAfterReject: 1, kPromiseResolveAfterResolved: 2, kPromiseRejectAfterResolved: 3 },
      setPromiseRejectCallback(cb) {
        listen('unhandledrejection', (e) => { e.preventDefault(); if (e.reason === BARRIER) barrier = 2; else { barrier = 0; cb(0, e.promise, e.reason); } post(); });
        listen('rejectionhandled', (e) => { cb(1, e.promise); post(); });
      } }),
    process_methods: () => {
      const hr = new Uint32Array(3), big = new BigUint64Array(hr.buffer, 0, 1);
      const ns = () => BigInt(Math.round((performance.timeOrigin + performance.now()) * 1e6));
      return { hrtimeBuffer: hr.buffer, hrtime() { const t = ns(), s = t / 1000000000n; hr[0] = Number(s >> 32n); hr[1] = Number(s & 0xffffffffn); hr[2] = Number(t % 1000000000n); }, hrtimeBigInt() { big[0] = ns(); },
        cwd: () => host.cwd, chdir(p) { host.cwd = need(p, 'chdir'); }, umask: () => 0o22, uptime: () => (performance.now() - t0) / 1000,
        memoryUsage(a) { a.set([0, 0, 0, 0, 0]); }, rss: () => 0, constrainedMemory: () => 0, availableMemory: () => 2 ** 31, cpuUsage: nop, threadCpuUsage: nop, resourceUsage: nop,
        reallyExit(c) { ended = true; host.exit(c); }, _kill: no('_kill'), dlopen: no('dlopen'), abort() { ended = true; host.exit(134); }, causeSegfault: no('causeSegfault'), execve: no('execve'), loadEnvFile: no('loadEnvFile'),
        _rawDebug: (s) => host.write(2, enc.encode(s + '\n')), _debugProcess: nop, _debugEnd: nop, _getActiveRequests: () => [], _getActiveHandles: () => [], getActiveResourcesInfo: () => [],
        setEmitWarningSync: nop, patchProcessObject };
    },
    credentials: () => ({ safeGetenv: (k) => host.env[k], getTempDir: () => host.env.TMPDIR || '/tmp', implementsPosixCredentials: true, getuid: () => 1000, geteuid: () => 1000, getgid: () => 1000, getegid: () => 1000, getgroups: () => [1000] }),
    symbols: () => symbols,
    messaging: () => ({ MessageChannel, MessagePort, broadcastChannel: (n) => new BroadcastChannel(n), structuredClone, stopMessagePort: nop, drainMessagePort: nop, receiveMessageOnPort: no('receiveMessageOnPort'), checkMessagePort: nop,
      moveMessagePortToContext: no('moveMessagePortToContext'), setDeserializerCreateObjectFunction: nop,
      exposeLazyDOMExceptionProperty(t) { Object.defineProperty(t, 'DOMException', { __proto__: null, value: perContext.DOMException ?? globalThis.DOMException, writable: true, enumerable: false, configurable: true }); } }),
    worker: () => ({ isMainThread: true, isInternalThread: false, ownsProcessState: true, threadId: 0, threadName: '', resourceLimits: new Float64Array(4), getEnvMessagePort: nop, Worker: class Worker { constructor() { throw unavailable('Worker'); } },
      kMaxYoungGenerationSizeMb: 0, kMaxOldGenerationSizeMb: 1, kCodeRangeSizeMb: 2, kStackSizeMb: 3, kTotalResourceLimitCount: 4 }),
    buffer: () => {
      const slice = (d) => (b, s = 0, e = b.length) => d(u8(b).subarray(s, e));
      const latin1 = (b) => { let r = ''; for (let i = 0; i < b.length; i += 8192) r += String.fromCharCode.apply(null, b.subarray(i, i + 8192)); return r; };
      const b64 = (b) => btoa(latin1(b)), url = (s) => s.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
      const put = (t, bytes, off = 0, len = t.length - off) => { const n = Math.min(bytes.length, len, t.length - off); t.set(bytes.subarray(0, n), off); return n; };
      const bytesOf = { latin1: (s) => Uint8Array.from(s, (c) => c.charCodeAt(0)), hex(s) { const o = []; for (let i = 0; i + 1 < s.length; i += 2) { const v = parseInt(s.substr(i, 2), 16); if (!/^[0-9a-f]{2}$/i.test(s.substr(i, 2))) break; o.push(v); } return Uint8Array.from(o); },
        ucs2: (s) => new Uint8Array(Uint16Array.from(s, (c) => c.charCodeAt(0)).buffer), utf8: (s) => enc.encode(s),
        b64: (s) => { s = s.replace(/[^A-Za-z0-9+/_-].*$/s, '').replace(/-/g, '+').replace(/_/g, '/'); if (s.length % 4 === 1) s = s.slice(0, -1); return bytesOf.latin1(atob(s)); } };
      const write = (f) => (t, s, off, len) => put(t, f(s), off, len);
      const utf8Put = (t, s, off = 0, len = t.length - off) => enc.encodeInto(s, u8(t).subarray(off, off + len)).written;
      const cmp = (a, b) => { const n = Math.min(a.length, b.length); for (let i = 0; i < n; i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1; return Math.sign(a.length - b.length); };
      const find = (h, n, off, dir) => { let i = off < 0 ? Math.max(off + h.length, dir ? 0 : -1) : off; if (dir) { for (; i + n.length <= h.length; i++) { let j = 0; while (j < n.length && h[i + j] === n[j]) j++; if (j === n.length) return i; } } else for (i = Math.min(i, h.length - n.length); i >= 0; i--) { let j = 0; while (j < n.length && h[i + j] === n[j]) j++; if (j === n.length) return i; } return -1; };
      const swap = (n) => (b) => { for (let i = 0; i + n <= b.length; i += n) b.subarray(i, i + n).reverse(); return b; };
      return { setBufferPrototype(p) { BufferProto = p; }, atob: no('atob'), btoa: no('btoa'), byteLengthUtf8: (s) => enc.encode(s).length, stringLengthUtf8: (b) => dec.decode(b).length, compare: cmp,
        compareOffset: (a, b, ts, ss, tl, sl) => cmp(a.subarray(ss, ss + sl), b.subarray(ts, ts + tl)), copy(src, dst, ts, ss, n) { u8(dst).set(u8(src).subarray(ss, ss + n), ts); return n; },
        copyArrayBuffer(d, doff, s, soff, n) { new Uint8Array(d, doff, n).set(new Uint8Array(s, soff, n)); }, createUnsafeArrayBuffer: (n) => new ArrayBuffer(n),
        fill(b, v, s, e, encoding) { if (s < 0 || e > b.length) return -2; if (typeof v === 'number') { u8(b).fill(v, s, e); return; } const x = typeof v === 'string' ? (bytesOf[{ hex: 'hex', base64: 'b64', latin1: 'latin1', binary: 'latin1', ucs2: 'ucs2' }[encoding]] ?? bytesOf.utf8)(v) : v; if (!x.length) return -1; for (let i = s; i < e; i++) b[i] = x[(i - s) % x.length]; },
        indexOfBuffer: (h, n, o, e, d) => find(h, n, o, d), indexOfNumber: (h, n, o, d) => find(h, [n & 255], o, d), indexOfString: (h, n, o, e, d) => find(h, bytesOf.utf8(n), o, d),
        swap16: swap(2), swap32: swap(4), swap64: swap(8), isUtf8: (b) => { try { new TextDecoder('utf-8', { fatal: true }).decode(b); return true; } catch { return false; } }, isAscii: (b) => u8(b).every((x) => x < 128),
        kMaxLength: 2 ** 53 - 1, kStringMaxLength: 536870888, setDetachKey: nop,
        asciiSlice: slice((b) => latin1(b.map((x) => x & 127))), latin1Slice: slice(latin1), hexSlice: slice((b) => { let r = ''; for (const x of b) r += (x < 16 ? '0' : '') + x.toString(16); return r; }),
        ucs2Slice: slice((b) => { let r = ''; for (let i = 0; i + 1 < b.length; i += 2) r += String.fromCharCode(b[i] | b[i + 1] << 8); return r; }), utf8Slice: slice((b) => dec.decode(b)), base64Slice: slice(b64), base64urlSlice: slice((b) => url(b64(b))),
        base64Write: write(bytesOf.b64), base64urlWrite: write(bytesOf.b64), hexWrite: write(bytesOf.hex), ucs2Write: write(bytesOf.ucs2), asciiWriteStatic: write(bytesOf.latin1), latin1WriteStatic: write(bytesOf.latin1), utf8WriteStatic: utf8Put, getZeroFillToggle: nop };
    },
    string_decoder: () => ({ encodings: ['ascii', 'utf8', 'base64', 'utf16le', 'latin1', 'hex', 'buffer', 'base64url'], kIncompleteCharactersStart: 0, kIncompleteCharactersEnd: 4, kMissingBytes: 4, kBufferedBytes: 5, kEncodingField: 6, kNumFields: 7, kSize: 7, decode: no('string_decoder.decode'), flush: no('string_decoder.flush') }),
    encoding_binding: () => { const r = new Uint32Array(2); return { encodeIntoResults: r, encodeInto(s, d) { const x = enc.encodeInto(s, d); r[0] = x.read; r[1] = x.written; }, encodeUtf8String: (s) => enc.encode(s), decodeUTF8: (b, ignoreBOM, fatal) => new TextDecoder('utf-8', { ignoreBOM, fatal }).decode(b), toASCII: (s) => { try { return new URL('http://' + s).hostname; } catch { return ''; } }, toUnicode: (s) => s, decodeLatin1: no('decodeLatin1') }; },
    url: () => {
      const c = new Uint32Array(9), NONE = 4294967295, types = { 'http:': 0, 'https:': 2, 'ws:': 3, 'ftp:': 4, 'wss:': 5, 'file:': 6 };
      const fill = (u) => { // offsets as in ada::url_aggregator
        const h = u.href, p = u.protocol.length; c[0] = p;
        const auth = h.startsWith('//', p); let at = p + (auth ? 2 : 0);
        c[1] = at + u.username.length; if (!auth) c[1] = p;
        c[2] = u.password ? c[1] + 1 + u.password.length : c[1];
        c[3] = c[2] + (u.username || u.password ? 1 : 0) + u.hostname.length;
        c[4] = u.port === '' ? NONE : +u.port; c[5] = c[3] + (u.port === '' ? 0 : 1 + u.port.length);
        if (!auth && h.startsWith('/.//', p)) c[5] += 2;
        const hash = h.indexOf('#'), q = h.indexOf('?'); c[7] = hash < 0 ? NONE : hash; c[6] = q < 0 || (hash >= 0 && q > hash) ? NONE : q;
        c[8] = types[u.protocol] ?? 1; return h; };
      const invalid = (input, base) => { const e = new TypeError('Invalid URL'); e.code = 'ERR_INVALID_URL'; e.input = input; if (base !== undefined) e.base = base; return e; };
      const parse = (s, b, raise) => { let u; try { u = b === undefined ? new URL(s) : new URL(s, b); } catch { if (raise) throw invalid(s, b); return; } return fill(u); };
      const keys = ['protocol', 'host', 'hostname', 'port', 'username', 'password', 'pathname', 'search', 'hash', 'href'];
      return { urlComponents: c, parse, canParse: (s, b) => URL.canParse(s, b), update(h, a, v) { const u = new URL(h); try { u[keys[a]] = v; } catch { return false; } return fill(u); },
        pathToFileURL(p, windows, base) { return parse('file://' + p.replace(/[%\\\n\r\t?#]/g, (x) => '%' + x.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')), undefined, true); },
        domainToASCII: (d) => { try { return new URL('ws://' + d).hostname; } catch { return ''; } }, domainToUnicode: (d) => d, format: (h) => h, getOrigin: (h) => new URL(h).origin };
    },
    contextify: () => ({
      ContextifyScript: class ContextifyScript { constructor(code, filename) { this.code = code; this.filename = filename; } runInContext() { return evalGlobal(this.code + `\n//# sourceURL=${this.filename}`); } },
      makeContext: no('vm.createContext'), compileFunction: no('vm.compileFunction'), startSigintWatchdog: nop, stopSigintWatchdog: () => false, watchdogHasPendingSigint: () => false, measureMemory: no('measureMemory'), constants: { measureMemory: { mode: {}, execution: {} } },
      containsModuleSyntax: (code) => needsModule(code),
      // On the first line, so that line numbers are the program's own; `new Function` would add two lines.
      compileFunctionForCJSLoader(code, filename, isSea, detect) {
        const id = symbols.vm_dynamic_import_default_internal;
        let fn, canParseAsESM = false, text = code.replace(/^#!/, '//'), u = '$';
        // import() in a function made by eval would go to the browser's own loader
        if (/\bimport\s*\(|\bawait\b/.test(code)) { try { const r = modules().rewrite(code, { module: false }); text = r.code; u = r.uid; } catch { /* the compiler below says it better */ } }
        const head = `(${u}import, ${u}frame) => (function (exports, require, module, __filename, __dirname) {`; ahead.set(filename, head.length);
        try { fn = evalGlobal(`${head}${text}\n})\n//# sourceURL=${filename}`)(modules().dyn(id, filename), frames); } catch (e) {
          if (!needsModule(code)) throw e; canParseAsESM = true; if (!detect) throw e; }
        return { __proto__: null, cachedDataRejected: false, sourceMapURL: /\/\/# sourceMappingURL=(\S+)\s*$/.exec(code)?.[1], sourceURL: filename, function: fn, canParseAsESM };
      },
    }),
    modules: () => {
      const pkg = (p) => { const f = files.get(p); if (!f) return; let j; try { j = JSON.parse(dec.decode(f)); } catch (e) { const x = new Error(`Invalid package config ${p}.`); x.code = 'ERR_INVALID_PACKAGE_CONFIG'; throw x; }
        const s = (v) => v === undefined ? undefined : typeof v === 'string' ? v : JSON.stringify(v);
        return [typeof j.name === 'string' ? j.name : undefined, typeof j.main === 'string' ? j.main : undefined, j.type === 'module' || j.type === 'commonjs' ? j.type : 'none', s(j.imports), s(j.exports), p]; };
      const up = (p) => { for (let d = p; d.lastIndexOf('/') >= 0 && d;) { d = d.slice(0, d.lastIndexOf('/')); const r = !d.endsWith('/node_modules') && pkg(d + '/package.json'); if (r) return r; } };
      const path = (u) => u.startsWith('file:') ? decodeURIComponent(new URL(u).pathname) : u;
      return { readPackageJSON: (p) => pkg(norm(p)), getNearestParentPackageJSON: (p) => up(p), getNearestParentPackageJSONType: (p) => up(p)?.[2] ?? 'none', getPackageScopeConfig: (u) => up(path(u)) ?? '/package.json', getPackageType: (u) => { const t = up(path(u))?.[2]; return t === 'none' ? undefined : t; },
        setLazyPathHelpers(meta, url) { const f = path(url); meta.dirname = f.slice(0, f.lastIndexOf('/')) || '/'; meta.filename = f; }, enableCompileCache: () => [3], getCompileCacheDir: nop, flushCompileCache: nop, getCompileCacheEntry: nop, saveCompileCacheEntry: nop, compileCacheStatus: ['FAILED', 'ENABLED', 'ALREADY_ENABLED', 'DISABLED'], cachedCodeTypes: { kStrippedTypeScript: 0, kTransformedTypeScript: 1, kTransformedTypeScriptWithSourceMaps: 2 }, moduleFormats: { kCommonJS: 0, kModule: 1 } };
    },
    fs: () => ({
      statValues, bigintStatValues, statFsValues: new Float64Array(7), bigintStatFsValues: new BigInt64Array(7), kFsStatsFieldsNumber: 18, kUsePromises: symbols.fs_use_promises_symbol,
      FSReqCallback: class FSReqCallback { constructor(big) { this.big = big; } }, FileHandle: class FileHandle {}, StatWatcher: class StatWatcher {},
      access: (p, m, req) => call(req, () => { need(p, 'access'); }), existsSync: (p) => files.has(norm(p)), internalModuleStat: (p) => { const f = files.get(norm(p)); return f === undefined ? -2 : f === null ? 1 : 0; },
      stat: (p, big, req, throwIfNo) => call(req, () => { const n = norm(p); if (!files.has(n)) { if (throwIfNo === false) return; throw uvException('ENOENT', 'stat', p); } return fillStat(n, big); }),
      lstat: (p, big, req, throwIfNo) => call(req, () => { const n = norm(p); if (!files.has(n)) { if (throwIfNo === false) return; throw uvException('ENOENT', 'lstat', p); } return fillStat(n, big); }),
      fstat: (fd, big, req) => call(req, () => { const f = fdOf(fd, 'fstat'); return fillStat(f.path, big, f.dev !== undefined); }),
      open: (p, flags, mode, req) => call(req, () => openSync(p, flags)), close: (fd, req) => call(req, () => { fdOf(fd, 'close'); fds.delete(fd); }),
      read: (fd, buf, off, len, pos, req) => call(req, () => { const f = fdOf(fd, 'read'); if (f.dev !== undefined) return 0; const d = files.get(f.path); if (d === null) throw uvException('EISDIR', 'read'); const at = pos >= 0 ? Number(pos) : f.pos, part = d.subarray(at, at + len); u8(buf, off).set(part); if (!(pos >= 0)) f.pos = at + part.length; return part.length; }),
      readFileUtf8: (p) => { const d = files.get(typeof p === 'number' ? fdOf(p, 'read').path : norm(p)); if (d === undefined) throw uvException('ENOENT', 'open', p); if (d === null) throw uvException('EISDIR', 'read'); return dec.decode(d); },
      writeString: (fd, s, pos, encoding, req) => call(req, () => writeFd(fd, enc.encode(s), pos)), writeBuffer: (fd, b, off, len, pos, req) => call(req, () => writeFd(fd, u8(b, off, len), pos)),
      writeFileUtf8: (p, s, flags, mode) => { if (typeof p === 'number') return void writeFd(p, enc.encode(s)); const fd = openSync(p, flags); writeFd(fd, enc.encode(s)); fds.delete(fd); },
      readdir: (p, encoding, types, req) => call(req, () => { const n = need(p, 'scandir'); if (files.get(n) !== null) throw uvException('ENOTDIR', 'scandir', p); const pre = n === '/' ? '/' : n + '/'; const names = [...files.keys()].filter((k) => k.startsWith(pre) && k !== '/' && !k.slice(pre.length).includes('/')).map((k) => k.slice(pre.length)).sort(); return types ? [names, names.map((x) => files.get(pre + x) === null ? 2 : 1)] : names; }),
      legacyMainResolve(pkg, main) { const d = norm(pkg); const l = main ? [main, main + '.js', main + '.json', main + '.node', main + '/index.js', main + '/index.json', main + '/index.node'] : []; for (let i = 0; i < 7; i++) if (l[i] && files.get(norm(d + '/' + l[i]))) return i; ['index.js', 'index.json', 'index.node'].forEach((x, i) => { l[i] = files.get(d + '/' + x) ? i + 7 : -1; }); const r = l.slice(0, 3).find((x) => x >= 0); if (r === undefined) { const e = new Error(`Cannot find package '${pkg}'`); e.code = 'ERR_MODULE_NOT_FOUND'; throw e; } return r; },
      mkdir: (p, mode, rec, req) => call(req, () => { const n = norm(p); if (files.has(n) && !rec) throw uvException('EEXIST', 'mkdir', p); files.set(n, null); }), unlink: (p, req) => call(req, () => { files.delete(need(p, 'unlink')); }), realpath: (p, e, req) => call(req, () => need(p, 'realpath')), getFormatOfExtensionlessFile: () => 0,
    }),
    uv: () => ({ ...data.uv, errname: (n) => errmap.get(n)?.[0] ?? `Unknown system error ${n}`, getErrorMap: () => errmap, getErrorMessage: (n) => errmap.get(n)?.[1] }),
    constants: () => { const f = (o) => { Object.setPrototypeOf(o, null); for (const k in o) if (o[k] && typeof o[k] === 'object') f(o[k]); return o; }; return f(data.constants); },
    mksnapshot: () => ({ isBuildingSnapshotBuffer: new Uint8Array(1), setSerializeCallback: nop, setDeserializeCallback: nop, setDeserializeMainFunction: nop, runEmbedderPreload: nop, compileSerializeMain: nop, anonymousMainPath: '__node_anonymous_main' }),
    performance: () => { const t = data.perf, milestones = new Float64Array(8); milestones[0] = performance.timeOrigin * 1000; return { observerCounts: new Uint32Array(8), milestones, constants: { ...t, NODE_PERFORMANCE_MILESTONE_TIME_ORIGIN_TIMESTAMP: 0, NODE_PERFORMANCE_MILESTONE_TIME_ORIGIN: 1, NODE_PERFORMANCE_MILESTONE_ENVIRONMENT: 2, NODE_PERFORMANCE_MILESTONE_NODE_START: 3, NODE_PERFORMANCE_MILESTONE_V8_START: 4, NODE_PERFORMANCE_MILESTONE_LOOP_START: 5, NODE_PERFORMANCE_MILESTONE_LOOP_EXIT: 6, NODE_PERFORMANCE_MILESTONE_BOOTSTRAP_COMPLETE: 7 },
      now: () => performance.now(), markBootstrapComplete: nop, setupObservers: nop, updateGarbageCollectionTracking: nop, loopIdleTime: () => 0, createELDHistogram: no('createELDHistogram'), notify: nop, uvMetricsInfo: () => [0, 0, 0], Histogram: class {}, SlidingWindowHistogram: class {} }; },
    permission: () => ({ has: () => true, drop: nop }), wasm_web_api: () => ({ setImplementation: nop }), diagnostics_channel: () => ({ subscribers: new Uint32Array(64), notifyChannelActive: nop, notifyChannelInactive: nop, linkNativeChannel: nop }),
    report: () => ({ shouldReportOnUncaughtException: () => false }), heap_utils: () => ({}), v8: () => ({}), url_pattern: () => ({ URLPattern: globalThis.URLPattern }), locks: () => ({}),
    options: () => ({ getCLIOptionsValues: () => ({ __proto__: null, ...data.options, ...host.options }), getCLIOptionsInfo: () => ({ options: new Map(), aliases: new Map() }), getOptionsAsFlags: () => [], getEmbedderOptions: () => ({ shouldNotRegisterESMLoader: false, noGlobalSearchPaths: false, noBrowserGlobals: false, hasEmbedderPreload: false }), getEnvOptionsInputType: () => new Map(), envSettings: data.envSettings, types: data.optionTypes }),
    cares_wrap: () => ({ GetAddrInfoReqWrap: class {}, GetNameInfoReqWrap: class {}, QueryReqWrap: class {}, ChannelWrap: class { setServers() {} getServers() { return []; } }, getaddrinfo: no('getaddrinfo'), getnameinfo: no('getnameinfo'), canonicalizeIP: (s) => s, strerror: (n) => String(n), AI_ADDRCONFIG: 32, AI_ALL: 16, AI_V4MAPPED: 8, AF_INET: 2, AF_INET6: 10, AF_UNSPEC: 0, DNS_ORDER_VERBATIM: 0, DNS_ORDER_IPV4_FIRST: 1, DNS_ORDER_IPV6_FIRST: 2 }),
    os: () => ({ getHostname: () => 'localhost', getHomeDirectory: () => host.env.HOME, isBigEndian: false, getOSInformation: () => ['Linux', '#1 SMP', '6.0.0', 'x86_64'], getAvailableParallelism: () => cores }),
  };

  const is = (C) => (v) => { try { return v != null && typeof v === 'object' && brand[C](v); } catch { return false; } };
  const get = (P, k) => Object.getOwnPropertyDescriptor(P, k).get;
  const TA = Object.getPrototypeOf(Uint8Array.prototype), taTag = get(TA, Symbol.toStringTag);
  const gets = { Map: get(Map.prototype, 'size'), Set: get(Set.prototype, 'size'), AB: get(ArrayBuffer.prototype, 'byteLength'), SAB: get(SharedArrayBuffer.prototype, 'byteLength'), DV: get(DataView.prototype, 'buffer') };
  // Brands that throw on anything else. Nothing here can be fooled by Symbol.toStringTag, except where notes.md says so.
  const brand = { Map: (v) => (gets.Map.call(v), true), Set: (v) => (gets.Set.call(v), true), AB: (v) => (gets.AB.call(v), true), SAB: (v) => (gets.SAB.call(v), true), DV: (v) => (gets.DV.call(v), true), Date: (v) => (Date.prototype.getTime.call(v), true),
    RegExp: (v) => { RegExp.prototype.exec; if (v === RegExp.prototype) return false; get(RegExp.prototype, 'global').call(v); return true; }, WeakMap: (v) => (WeakMap.prototype.has.call(v, {}), true), WeakSet: (v) => (WeakSet.prototype.has.call(v, {}), true), Promise: (v) => tagged(v, 'Promise') && v instanceof Promise,
    Number: (v) => (Number.prototype.valueOf.call(v), true), String: (v) => (String.prototype.valueOf.call(v), true), Boolean: (v) => (Boolean.prototype.valueOf.call(v), true), BigInt: (v) => (BigInt.prototype.valueOf.call(v), true), Symbol: (v) => (Symbol.prototype.valueOf.call(v), true) };
  const tagged = (v, t) => Object.prototype.toString.call(v) === `[object ${t}]`;
  const fnKind = (re) => (f) => typeof f === 'function' && re.test(Object.prototype.toString.call(f));
  const any = (...f) => (v) => f.some((x) => x(v));
  const typeChecks = { isExternal: () => false, isDate: is('Date'), isArgumentsObject: (v) => v != null && typeof v === 'object' && !(Symbol.toStringTag in v) && tagged(v, 'Arguments'), isBigIntObject: is('BigInt'), isBooleanObject: is('Boolean'), isNumberObject: is('Number'), isStringObject: is('String'), isSymbolObject: is('Symbol'),
    isNativeError: Error.isError ?? ((v) => v instanceof Error), isRegExp: is('RegExp'), isAsyncFunction: fnKind(/Async(Generator)?Function/), isGeneratorFunction: fnKind(/GeneratorFunction/), isGeneratorObject: (v) => tagged(v ?? 0, 'Generator'), isPromise: is('Promise'), isMap: is('Map'), isSet: is('Set'),
    isMapIterator: (v) => v != null && tagged(v, 'Map Iterator'), isSetIterator: (v) => v != null && tagged(v, 'Set Iterator'), isWeakMap: is('WeakMap'), isWeakSet: is('WeakSet'), isArrayBuffer: is('AB'), isDataView: is('DV'), isSharedArrayBuffer: is('SAB'), isProxy: (v) => proxies.has(v), isModuleNamespaceObject: (v) => made?.namespaces.has(v) ?? false,
    isArrayBufferView: ArrayBuffer.isView, isTypedArray: (v) => taTag.call(v) !== undefined, isUint8Array: (v) => taTag.call(v) === 'Uint8Array', isEventTarget: () => false };
  typeChecks.isAnyArrayBuffer = any(typeChecks.isArrayBuffer, typeChecks.isSharedArrayBuffer);
  typeChecks.isBoxedPrimitive = any(typeChecks.isNumberObject, typeChecks.isStringObject, typeChecks.isBooleanObject, typeChecks.isBigIntObject, typeChecks.isSymbolObject);

  // util.inspect must recognise a Proxy, and JavaScript can't. So we remember those that are made.
  const proxies = new WeakMap(), RealProxy = globalThis.Proxy;
  globalThis.Proxy = new RealProxy(RealProxy, {
    construct(T, [t, h]) { const p = new T(t, h); proxies.set(p, [t, h]); return p; },
    get(T, k, r) { return k === 'revocable' ? (t, h) => { const x = T.revocable(t, h); proxies.set(x.proxy, [t, h]); return x; } : Reflect.get(T, k); },
  });

  // V8 calls Error.prepareStackTrace in every embedder. Node's own callback looks there first for one of the user's.
  let prepare;
  // Taken away during the call, or it would find itself. A program that sets its own simply replaces it.
  const RealError = Error;
  function hook(error, trace) { RealError.prepareStackTrace = undefined; try { return names(prepare(globalThis, error, trace)); } finally { RealError.prepareStackTrace = hook; } }
  // The names Node prints: node:internal/... for the library, no lines of the layer, <anonymous> for what an eval calls eval.
  const ahead = new Map();                    // how far our own text pushes the first line of a file to the right
  function names(stack) {
    if (typeof stack !== 'string') return stack;
    return stack.split('\n').filter((l) => !/^    at .*\b(layer|boot|worker)\.js:\d+:\d+\)?$/.test(l)).map((l) => {
      if (!l.startsWith('    at ')) return l;
      l = l.replace(/(\/[^:()]+):1:(\d+)(?=\)?$)/, (m, f, c) => `${f}:1:${c - (ahead.get(f) || 0)}`);
      return l.replace(/(\w+)\.eval \[as ([^\]]+)\]/, '$1.$2').replace(/ at (\w+\.)?eval \(/, (m, o) => o ? ` at ${o}<anonymous> (` : ' at <anonymous> (')
        .replace(/[^ (]*\/(core|rest)\.js:(\d+):/, (m, file, n) => { let i = data.lines.length - 1; while (i > 0 && !(data.lines[i][0] === file && data.lines[i][1] <= n)) i--; return `node:${data.lines[i][2]}:${n - data.lines[i][1] + 1}:`; });
    }).join('\n');
  }
  const stackHook = () => { RealError.prepareStackTrace = hook; };

  let frame;                                  // what V8 calls continuation-preserved data
  const frames = { now: () => frame, set: (f) => { frame = f; }, back: (f, v) => { frame = f; return v; } };
  function carryFrames() {                    // the same for then(), for the program only: the library keeps the original
    const then = Promise.prototype.then, bind = (f, at) => typeof f !== 'function' ? f : function(v) { const old = frame; frame = at; try { return f(v); } finally { frame = old; } };
    Object.defineProperty(Promise.prototype, 'then', { __proto__: null, writable: true, configurable: true, enumerable: false, value: { then(a, b) { return frame === undefined ? then.call(this, a, b) : then.call(this, bind(a, frame), bind(b, frame)); } }.then });
  }
  // The rest of the library comes with the first thing that is not among the files every program starts with.
  function library(id) {
    if (!host.library[id] && host.more) host.more();
    if (!host.library[id]) throw new Error('No such built-in module: ' + id);
    return host.library[id];
  }
  const callbacks = {};
  let made;
  function modules() {
    if (made) return made;
    let acorn;                                // 230 KB that a program without import, import() and await never needs
    return made = makeModules({ get acorn() { if (!acorn) { const m = { exports: {} }; library('internal/deps/acorn/acorn/dist/acorn').call(m.exports, m.exports, undefined, m); acorn = m.exports; } return acorn; }, evalGlobal, privateSymbols, callbacks, RealProxy, frames, ahead });
  }
  const needsModule = (code) => { try { const r = modules().rewrite(code, { module: true }); return r.requests.length > 0 || r.local.length > 0 || r.tla || /\bimport\.meta\b|\bexport\b/.test(code); } catch { return false; } };
  const loaders = {}, perContext = {};
  let process;
  function patchProcessObject(p) {
    p.title = 'node'; p.argv = [...host.argv]; p.execArgv = [...(host.execArgv || [])]; p.versions = Object.freeze({ node: data.version.slice(1), v8: '13.6', uv: '1.51.0', modules: '137' });
    p.pid = host.pid || 2; p.ppid = host.ppid || 1; p.execPath = host.execPath; p.debugPort = 9229;
  }
  return {
    privateSymbols, perIsolateSymbols, perContext, loaders, missing, stackHook, carryFrames, post, get prepare() { return prepare; },
    guard, ticks, fatal, uvException,
    setProcess(p) { process = p; },
    getInternalBinding(name) {
      const make = bindings[name];
      const target = make ? make() : {};
      return new RealProxy(target, { get(t, k, r) {
        if (typeof k === 'symbol' || k in t) return Reflect.get(t, k);
        missing.add(`${name}.${k}`);
        return make && !/^[A-Z]|^[a-z]/.test(k) ? undefined : t[k] = no(`${name}.${k}`);
      } });
    },
  };
};
