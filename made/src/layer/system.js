// process_methods, os, timers, task_queue, async_wrap, options, util, messaging and all the small ones
import { toBytes, toText } from '../files.js';
import { SIG } from '../signals.js';
import { WASM, STANDS } from '../machine.js';

export function systemBindings(L) {
  const { sys, bindings, data, host, uvException, Errno, uv, symbols, privateSymbols, nop, no, noClass, AsyncWrap, HandleWrap, ReqWrap } = L, V = data.values, { performance, Promise } = L.browser;
  const plain = (e, call, ...a) => e instanceof Errno ? uvException(e.code, call, ...a) : e;
  const started = performance.now(), origin = performance.timeOrigin;

  // A .node file of a tool that has a version for the browser: that one is loaded in its place (src/machine.js)
  const standIn = (m, file) => {
    const [, dir, name] = /^(.*\/node_modules\/((?:@[^/]+\/)?[^/]+))\/[^/]+\.node$/.exec(file) ?? []; if (!STANDS[name]) return false;
    const [tool, other, entry] = STANDS[name], { version } = JSON.parse(toText(sys.readFile(`${dir}/package.json`)));
    m.exports = { ...m.require(`${m.require(WASM)(other, version, tool)}/${entry}`) }; return true;
  };

  // ---- Command line options: src/node_options.cc, over the list that the real one gives
  const info = new Map(data.options.options), aliases = new Map(data.options.aliases), T = data.optionTypes, values = { __proto__: null, ...data.optionValues };
  L.option = (name) => values[name];
  L.setOptions = (given) => { L.given = given; for (const k in given) { values[k] = given[k]; if (typeof given[k] === 'boolean') values['--no' + k.slice(1)] = !given[k]; } };
  L.fromVariables = (given, env) => { if (env.NODE_NO_WARNINGS === '1') given['--warnings'] ??= false; if (env.NODE_PENDING_DEPRECATION === '1') given['--pending-deprecation'] ??= true; if (env.NODE_PRESERVE_SYMLINKS === '1') given['--preserve-symlinks'] ??= true; return given; };
  // Reads the options in front of the program's name. Gives { given, rest, used } or { error }.
  L.parseOptions = (argv, fromEnv) => {
    const given = {}, used = []; let i = 0; const set = (k, v) => { given[k] = v; for (const [a, b, yes] of data.options.implies) if (a === k && v === true) { if (!(b in given)) given[b] = yes; } };
    const list = [...argv], typed = new Map();      // as it was typed, for what goes wrong
    for (; i < list.length; i++) {
      let arg = list[i]; if (arg === '--') { i++; break; } if (arg === '-') break; if (arg[0] !== '-') { if (fromEnv) return { error: `${arg} is not allowed in NODE_OPTIONS` }; break; }
      const whole = arg; let value, eq = arg.indexOf('='), name = arg;
      if (arg.startsWith('--') && eq > 0) { value = arg.slice(eq + 1); name = arg.slice(0, eq); }
      name = name.startsWith('--') ? '--' + name.slice(2).replace(/_/g, '-') : name;
      const alias = aliases.get(value !== undefined ? name + '=' : name) ?? (name === '--print' || name === '-p' ? list[i + 1] !== undefined && list[i + 1][0] !== '-' ? ['--print', '--eval'] : ['--print'] : aliases.get(name));
      if (alias && !(alias.length === 1 && alias[0] === name) && !(name === '--print' && alias.length === 1) && name !== '--prof-process') {
        const said = typed.get(arg) || arg; for (const a of alias) typed.set(a, null); typed.set(alias.at(-1), said); if (name === '--print') { typed.set('--print ', null); list.splice(i, 1, '--print ', '--eval'); i--; continue; }
        list.splice(i, 1, ...(value !== undefined ? [...alias.slice(0, -1).map((a) => `${a}=${value}`), aliases.has(name + '=') ? alias.at(-1) : `${alias.at(-1)}=${value}`] : alias)); i--; continue;
      }
      if (name.startsWith('--no-') && !info.has('--' + name.slice(5)) && aliases.get('--' + name.slice(5))?.length === 1) name = '--no-' + aliases.get('--' + name.slice(5))[0].slice(2);
      name = name.trim(); if (typed.get(whole) !== null) used.push((typed.get(whole) ?? whole).trim()); let negated = false, o = info.get(name);
      if (!o && name.startsWith('--no-')) { o = info.get('--' + name.slice(5)); if (o) { negated = true; name = '--' + name.slice(5); } }
      if (fromEnv && o && o.envVarSettings === 1) return { error: `${whole} is not allowed in NODE_OPTIONS` };
      if (!o) { if (V8_FLAGS.test(name)) { if (/^--(no-)?(expose-gc|allow-natives-syntax)$/.test(name)) given[name] = true; continue; } return { error: `bad option: ${whole}` }; }
      if (o.type === T.kBoolean || o.type === T.kNoOp || o.type === T.kV8Option) { if (o.type === T.kV8Option) { if (name === '--stack-trace-limit') set(name, +(value ?? list[++i])); else if (name === '--expose-gc') given[name] = true; continue; } if (value !== undefined && o.type === T.kBoolean) return { error: `${whole.slice(0, whole.indexOf('='))} does not take an argument` }; if (o.type === T.kBoolean) set(name, !negated); continue; }
      if (negated) return { error: `${whole} is an invalid negation because it is not a boolean option` };
      if (value === undefined) { value = list[i + 1]; if (value === undefined || (value[0] === '-' && value.length > 1 && !/^\\-/.test(value))) return { error: `${typed.get(whole) ?? whole} requires an argument` }; i++; used.push(value); if (value.startsWith('\\-')) value = value.slice(1); } else if (value === '' && o.type !== T.kString) return { error: `${whole} requires an argument` };
      if (o.type === T.kStringList) set(name, [...(given[name] ?? []), value]); else if (o.type === T.kInteger || o.type === T.kUInteger) { const n = parseInt(value, 10); if (o.type === T.kUInteger && /^-/.test(value)) return { error: `${name} must be >= 0` }; set(name, Number.isNaN(n) ? 0 : n); } else if (o.type === T.kHostPort) set(name, { host: '127.0.0.1', port: +value || 9229 }); else set(name, value);
      if (name === '--eval') given['[has_eval_string]'] = true;
    }
    const nested = list.length - i; return { given, rest: nested ? list.slice(i) : [], used };
  };
  const V8_FLAGS = /^--(no-)?(harmony|stack|max-|min-|expose|trace-(gc|opt|deopt)|jitless|turbo|sparkplug|maglev|allow-natives|interrupt|gc-|single-threaded|optimize|lite|initial-|semi-space|js-|log|predictable|random|abort-on|huge-|perf|enable-|disallow|use-|cpu|wasm|experimental-wasm|verify|always|liftoff|opt|concurrent|stress|flush|minor|scavenger|incremental|compilation|heap|deopt|throws|inline|es-|unbox|efficiency)/;
  bindings.options = () => ({ getCLIOptionsValues: () => values, getCLIOptionsInfo: () => ({ options: new Map(info), aliases: new Map(aliases) }), getOptionsAsFlags: () => host.execArgv ?? [],
    getEmbedderOptions: () => ({ shouldNotRegisterESMLoader: false, noGlobalSearchPaths: false, noBrowserGlobals: false, hasEmbedderPreload: false }), getEnvOptionsInputType: () => new Map([...info].filter(([, o]) => o.envVarSettings === 0).map(([k, o]) => [k, o.type])), getNamespaceOptionsInputType: () => new Map(),
    parseNodeOptionsEnvVar: (s) => splitEnv(s).words, envSettings: data.envSettings, types: data.optionTypes, noGlobalSearchPaths: false, shouldNotRegisterESMLoader: false });
  const splitEnv = L.splitEnv = (s) => { const words = []; let w = '', inQ = false, has = false; for (let i = 0; i < s.length; i++) { const c = s[i]; if (c === '\\' && inQ) { if (i + 1 === s.length) return { error: 'invalid value for NODE_OPTIONS (invalid escape)' }; w += s[++i]; } else if (c === ' ' && !inQ) { if (has) words.push(w); w = ''; has = false; } else if (c === '"') { inQ = !inQ; has = true; } else { w += c; has = true; } } if (inQ) return { error: 'invalid value for NODE_OPTIONS (unterminated string)' }; if (has) words.push(w); return { words }; };

  // ---- process
  const hr = new Uint32Array(3), big = new BigUint64Array(hr.buffer.slice(0), 0, 1); void big;
  const ns = () => BigInt(Math.round((origin % 1e9 + performance.now()) * 1e6));
  const names = { HANDLE: 1 }; void names;
  const all = () => new Set([...L.active, ...L.taken]);
  const kinds = () => { const r = []; for (const x of all()) { if (x instanceof HandleWrap && !x.hasRef()) continue; r.push(({ PIPEWRAP: 'PipeWrap', TTYWRAP: 'TTYWrap', PROCESSWRAP: 'ProcessWrap', FSEVENTWRAP: 'FSEventWrap', FSREQCALLBACK: 'FSReqCallback', STATWATCHER: 'StatWatcher', SIGNALWRAP: 'SignalWrap', TCPWRAP: 'TCPSocketWrap' })[x.typeName] ?? x.typeName); } return r; };
  bindings.process_methods = () => ({ hrtimeBuffer: hr,
    hrtime() { const t = ns(), s = t / 1000000000n; hr[0] = Number(s >> 32n); hr[1] = Number(s & 0xffffffffn); hr[2] = Number(t % 1000000000n); }, hrtimeBigInt() { new BigUint64Array(hr.buffer, 0, 1)[0] = ns(); },
    cwd() { try { return sys.cwd(); } catch (e) { throw uvException(e.code, 'uv_cwd', undefined, undefined, 'process.cwd failed with error no such file or directory, the current working directory was likely removed without changing the working directory'); } }, chdir(p) { let from = ''; try { from = sys.cwd(); } catch { /* it was removed */ } try { sys.chdir(p); } catch (e) { if (!(e instanceof Errno)) throw e; const x = uvException(e.code, 'chdir', from, p); throw x; } },
    umask(m) { const old = sys.umask; if (m !== undefined) sys.umask = m & 0o777; return old; }, uptime: () => (performance.now() - started) / 1000 + 0.02,
    memoryUsage(a) { const m = globalThis.performance?.memory ?? performance.memory; const used = m?.usedJSHeapSize ?? 8e6, all = m?.totalJSHeapSize ?? 12e6; a[0] = all + 3e7; a[1] = all; a[2] = used; a[3] = 1e6; a[4] = 1e4; }, rss: () => (performance.memory?.totalJSHeapSize ?? 12e6) + 3e7, constrainedMemory: () => 0, availableMemory: () => 2 ** 32 - 1,
    cpuUsage(a) { const t = (performance.now() - started) * 1000; a[0] = Math.round(t * 0.9); a[1] = Math.round(t * 0.1); }, threadCpuUsage(a) { const t = (performance.now() - started) * 1000; a[0] = Math.round(t * 0.9); a[1] = Math.round(t * 0.1); }, resourceUsage(a) { a.fill(0); const t = (performance.now() - started) * 1000; a[0] = Math.round(t * 0.9); a[1] = Math.round(t * 0.1); a[2] = 40000; },
    reallyExit(c) { L.exit(c); }, _kill: (pid, sig) => L.kill(pid, sig), abort() { L.exit(0, SIG.SIGABRT); }, causeSegfault() { L.exit(0, SIG.SIGSEGV); },
    dlopen: (m, file) => { if (!standIn(m, file)) throw L.unavailable(`process.dlopen (${file})`); }, execve: no('process.execve'),
    loadEnvFile(p = '.env') { let s; try { s = L.decodeUtf8(sys.readFile(p)); } catch (e) { throw plain(e, 'open', p); } const v = parseEnv(s); for (const k in v) if (!(k in L.process.env)) L.process.env[k] = v[k]; },
    _rawDebug: (s) => L.print(2, s + '\n'), _debugProcess: no('process._debugProcess'), _debugEnd: nop, _getActiveRequests: () => [...L.active].filter((x) => !(x instanceof HandleWrap)), _getActiveHandles: () => [...all()].filter((x) => x instanceof HandleWrap && x.hasRef()).map((x) => x[symbols.owner_symbol] ?? x), getActiveResourcesInfo: () => [...kinds(), ...Array(Math.max(0, L.timeoutInfo[0])).fill('Timeout'), ...Array(Math.max(0, L.immediateInfo[1])).fill('Immediate')],
    setEmitWarningSync: nop, resetStdioForTesting: nop, patchProcessObject });
  function patchProcessObject(p) {
    const def = (k, value) => Object.defineProperty(p, k, { __proto__: null, value, writable: false, enumerable: true, configurable: true });
    let title = L.title ?? 'node'; Object.defineProperty(p, 'title', { __proto__: null, get: () => title, set(v) { title = String(v); }, enumerable: true, configurable: true });
    p.argv = [...host.argv]; p.execArgv = [...host.execArgv]; if (!Object.hasOwn(p, 'versions') || !Object.isFrozen(p.versions)) def('versions', Object.freeze({ ...data.versions }));
    def('pid', host.pid); Object.defineProperty(p, 'ppid', { __proto__: null, get: () => host.ppid, enumerable: true, configurable: true }); p.execPath = host.execPath; let port = 9229; Object.defineProperty(p, 'debugPort', { __proto__: null, get: () => port, set(v) { v = +v; if (!Number.isFinite(v)) v = 0; if (v !== 0 && (v < 1024 || v > 65535)) throw L.error(RangeError, 'ERR_OUT_OF_RANGE', 'process.debugPort must be 0 or in range 1024 to 65535'); port = Math.trunc(v); }, enumerable: true, configurable: true });
  }
  bindings.credentials = () => ({ safeGetenv: (k) => host.env[k], getTempDir: () => (host.env.TMPDIR || host.env.TMP || host.env.TEMP || '/tmp').replace(/(.)\/$/, '$1'), implementsPosixCredentials: true, getuid: () => 1000, geteuid: () => 1000, getgid: () => 1000, getegid: () => 1000, getgroups: () => [1000],
    ...Object.fromEntries(['setuid', 'seteuid', 'setgid', 'setegid'].map((k) => [k, (id) => { if (typeof id === 'string') { if (id !== host.env.USER) return 1; id = 1000; } if (id !== 1000) throw uvException('EPERM', k); return 0; }])), initgroups: (u, g) => { if (typeof g === 'string' && g !== host.env.USER) return 2; throw uvException('EPERM', 'initgroups'); }, setgroups: (l) => { const i = l.findIndex((g) => typeof g === 'string' && g !== host.env.USER); if (i >= 0) return i + 1; throw uvException('EPERM', 'setgroups'); } });
  L.parseEnv = parseEnv;
  function parseEnv(s) {                                       // Dotenv::ParseContent, step by step
    const r = {}, trim = (x) => x.replace(/^[ \t\n]+|[ \t\n]+$/g, ''), rest = (i) => i < 0 ? '' : c.slice(i + 1); let c = trim(s.replace(/\r/g, ''));
    while (c) {
      if (c[0] === '\n' || c[0] === '#') { c = rest(c.indexOf('\n')); continue; }
      const at = c.search(/[=\n]/); if (at < 0) break; if (c[at] === '\n') { c = trim(c.slice(at + 1)); continue; }
      let key = trim(c.slice(0, at)); c = c.slice(at + 1); if (!c || c[0] === '\n') { r[key] = ''; continue; }
      c = trim(c); if (!key) continue; if (key.startsWith('export ')) key = trim(key.slice(7)); if (!c) { r[key] = ''; break; }
      const q = /["'`]/.test(c[0]) ? c[0] : '', end = q ? c.indexOf(q, 1) : -1;
      if (end >= 0) { const v = c.slice(1, end); r[key] = q === '"' ? v.replace(/\\n/g, '\n') : v; c = rest(c.indexOf('\n', end + 1)); continue; }
      const nl = c.indexOf('\n'), line = nl < 0 ? c : c.slice(0, nl); r[key] = q ? line : trim(line.replace(/#.*$/, '')); c = trim(rest(nl));
    }
    return r;
  }

  // ---- os. What the browser tells, and what is true for this Linux of ours
  const ctxErr = (fn, call) => (ctx) => { try { return fn(); } catch (e) { ctx.syscall = call; ctx.code = e.code; ctx.message = e.message; return undefined; } }; void ctxErr;
  bindings.os = () => ({ ...V.os, getHostname: () => 'localhost', getHomeDirectory: () => host.env.HOME || '/', getOSInformation: () => ['Linux', '#1 SMP', '6.8.0', 'x86_64'], getAvailableParallelism: () => L.browser.cores, getLoadAvg: (a) => { a[0] = a[1] = a[2] = 0; },
    getUptime: () => (Date.now() - origin) / 1000 + 1, getTotalMem: () => 8 * 2 ** 30, getFreeMem: () => 4 * 2 ** 30, getCPUs: () => { const r = []; for (let i = 0; i < L.browser.cores; i++) r.push('virtual', 0, 0, 0, 0, 0, 0); return r; }, getInterfaceAddresses: () => ['lo', '127.0.0.1', '255.0.0.0', 'IPv4', '00:00:00:00:00:00', true, -1, 'lo', '::1', 'ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff', 'IPv6', '00:00:00:00:00:00', true, 0],
    getUserInfo: (o) => { const f = (s) => o?.encoding === 'buffer' ? L.toBuffer(toBytes(s)) : s; return { uid: 1000, gid: 1000, username: f(host.env.USER ?? 'user'), homedir: f('/home/' + (host.env.USER ?? 'user')), shell: f('/bin/sh') }; },
    getPriority: (pid, ctx) => known(pid, ctx, 'uv_os_getpriority') ? undefined : priority, setPriority: (pid, p, ctx) => { if (known(pid, ctx, 'uv_os_setpriority')) return ctx.errno; priority = p; return 0; } });
  const known = (pid, ctx, syscall) => { if (pid === 0 || pid === host.pid || L.kill(pid, 0) === 0) return false; Object.assign(ctx, { errno: uv.ESRCH, code: 'ESRCH', message: data.uvErrors.ESRCH[1], syscall }); return true; };
  let priority = 0;

  // ---- The loop's own
  bindings.timers = () => ({ immediateInfo: L.immediateInfo, timeoutInfo: L.timeoutInfo, getLibuvNow: L.updateNow, toggleTimerRef: L.wake, toggleImmediateRef: L.wake, setupTimers(i, t) { L.lib.immediates = i; L.lib.timers = t; }, scheduleTimer: (ms) => { L.schedule(ms); } });
  bindings.task_queue = () => ({ tickInfo: L.tickInfo, promiseRejectEvents: V.task_queue.promiseRejectEvents ?? data.promiseRejectEvents, enqueueMicrotask: L.browser.queueMicrotask, runMicrotasks: L.runMicrotasks, setTickCallback(f) { L.lib.ticks = f; },
    setPromiseRejectCallback(cb) { L.browser.listen('unhandledrejection', (e) => { e.preventDefault(); L.guard(cb, 0, e.promise, e.reason); L.wake(); }); L.browser.listen('rejectionhandled', (e) => { L.guard(cb, 1, e.promise, undefined); L.wake(); }); } });
  bindings.async_wrap = () => ({ ...V.async_wrap, async_hook_fields: L.asyncFields, async_id_fields: L.asyncIds, async_ids_stack: L.asyncIdStack, execution_async_resources: L.resources, setupHooks: L.setHooks, setCallbackTrampoline: nop, setPromiseHooks: nop, getPromiseHooks: () => [undefined, undefined, undefined, undefined],
    registerDestroyHook(o, id, state) { registry.register(o, { id, state }); }, queueDestroyAsyncId: L.queueDestroy, executionAsyncResource: (i) => L.resources[i], pushAsyncContext: L.pushIds, popAsyncContext: L.popIds, clearAsyncIdStack: L.clearIds });
  const registry = new FinalizationRegistry(({ id, state }) => { if (!state?.destroyed) L.queueDestroy(id); });
  bindings.async_context_frame = () => ({ getContinuationPreservedEmbedderData: () => L.frame, setContinuationPreservedEmbedderData: (f) => { L.frame = f; } });

  // ---- util
  const SKIP = 16; const isIndex = (k) => typeof k === 'string' && /^(0|[1-9]\d*)$/.test(k) && +k < 4294967295;
  bindings.util = () => ({ ...V.util, privateSymbols, shouldAbortOnUncaughtToggle: new Uint32Array(1), ...Object.fromEntries(data.names.util.filter((k) => L.types[k]).map((k) => [k, L.types[k]])),
    isInsideNodeModules: (limit = 10, otherwise = false) => { for (const c of L.callSites(limit)) { const f = c.getFileName() ?? ''; if (!f || f.startsWith('node:')) continue; return /[\\/]node_modules[\\/]/.test(f); } return otherwise; },
    defineLazyProperties(target, id, keys, enumerable = true) {
      for (const key of keys) {
        let value, has = false;
        const { get, set } = Object.getOwnPropertyDescriptor({ get [key]() { if (!has) { value = L.loaders.require(id)[key]; has = true; } return value; }, set [key](v) { Object.defineProperty(target, key, { __proto__: null, value: v, writable: true, enumerable, configurable: true }); } }, key);
        Object.defineProperty(target, key, { __proto__: null, enumerable, configurable: true, get, set });
      }
    },
    getPromiseDetails: (p) => L.types.isPromise(p) ? L.settled.get(p) ?? [0, undefined] : undefined,     // a browser doesn't tell: every promise that isn't the library's own looks pending
    markPromiseAsHandled: (p) => { L.browser.then.call(p, nop, nop); },
    getProxyDetails: (p, full = true) => { const d = L.proxies.get(p); return d === undefined ? undefined : full ? [...d] : d[0]; },
    previewEntries(o, isIterator) {
      const e = []; let kv = false;                            // there is no way into a WeakMap, and an iterator can only be read by using it up
      if (L.types.isMap(o)) { for (const [k, v] of Map.prototype.entries.call(o)) e.push(k, v); kv = true; } else if (L.types.isSet(o)) e.push(...Set.prototype.values.call(o));
      return isIterator ? [e, kv] : e;
    },
    // Naming each element of a large typed array takes seconds, and hardly anybody hangs a name on one
    getOwnNonIndexProperties: (o, filter) => (L.types.isTypedArray(o) && o.length > 65536 ? Object.getOwnPropertySymbols(o) : Reflect.ownKeys(o)).filter((k) => !isIndex(k) && !(filter & 8 && typeof k === 'string') && !(filter & 16 && typeof k === 'symbol') && (!(filter & 2) || Object.getOwnPropertyDescriptor(o, k)?.enumerable)), getConstructorName: (o) => { for (let p = o; p; p = Object.getPrototypeOf(p)) { const d = Object.getOwnPropertyDescriptor(p, 'constructor'); if (typeof d?.value === 'function' && d.value.name) return d.value.name; } return 'Object'; },
    getExternalValue: () => 0n, getCallerLocation: () => { const c = L.callSites(3)[1]; return c ? [c.getLineNumber(), c.getColumnNumber(), c.getFileName()] : undefined; },
    getCallSites: (n) => L.callSites(n + 1).slice(1).map((c) => ({ functionName: c.getFunctionName() ?? '', scriptId: '0', scriptName: c.getFileName() ?? '', lineNumber: c.getLineNumber(), columnNumber: c.getColumnNumber(), column: c.getColumnNumber() })),
    sleep: (ms) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); }, parseEnv, arrayBufferViewHasBuffer: () => true, guessHandleType: L.handleType,
    constructSharedArrayBuffer: (n) => new SharedArrayBuffer(n), getSharedArrayBufferGrowable() { return this.growable; }, isConstructor: (f) => { try { Reflect.construct(Object, [], f); return true; } catch { return false; } }, getSystemErrorName: (n) => bindings.uv().errname(n), toUSVString: (s) => s.toWellFormed(), WeakReference: class WeakReference { #r; #strong; #n = 0; constructor(o) { this.#r = new WeakRef(o); } get() { return this.#r.deref(); } incRef() { if (++this.#n === 1) this.#strong = this.#r.deref(); void this.#strong; } decRef() { if (--this.#n === 0) this.#strong = undefined; } } });
  void SKIP;
  const errmap = new Map(Object.entries(data.uvErrors).map(([k, [n, t]]) => [n, [k, t]]));
  bindings.uv = () => ({ ...V.uv, errname: (n) => errmap.get(n)?.[0] ?? `Unknown system error ${n}`, getErrorMap: () => errmap, getErrorMessage: (n) => errmap.get(n)?.[1] ?? `Unknown system error ${n}` });
  bindings.symbols = () => symbols;
  // Read-only, as in Node. Making them so one by one would take 13 ms. The library adds something to those of crypto
  bindings.constants = () => { const f = (o) => { Object.setPrototypeOf(o, null); for (const k in o) if (o[k] && typeof o[k] === 'object') { f(o[k]); if (k !== 'crypto') Object.freeze(o[k]); } return o; }; return f(structuredCloneNow(V.constants)); };
  const structuredCloneNow = L.browser.structuredClone;

  // ---- Messages: the browser's own ports, with what the library hangs on them
  const NO = symbols.no_message_symbol, CLONE = symbols.messaging_clone_symbol, MOVE = symbols.messaging_transfer_symbol, BACK = symbols.messaging_deserialize_symbol, onInit = symbols.oninit; let revive;
  const MARK = '\0node-in-a-tab object';
  const cloneError = (v) => { const D = L.perContext.DOMException ?? L.browser.DOMException; return new D(v, 'DataCloneError'); };
  // Node's own objects, such as Blob, say themselves how they are copied. Everything else the browser copies.
  function pack(v, list, seen = new Map()) {
    if (typeof v === 'symbol') throw cloneError(`${String(v)} could not be cloned.`); if (typeof v === 'function') throw cloneError(`${v} could not be cloned.`);
    if (v === null || typeof v !== 'object') return v; if (seen.has(v)) return seen.get(v);
    const mode = v[privateSymbols.transfer_mode_private_symbol], moved = list?.includes(v), key = !(mode >= 0 && !(mode & 2)) && L.cloneKey(v); if (key) { const o = { [MARK]: 'key', d: pack(key, list, seen) }; seen.set(v, o); return o; }      // keys and certificates (crypto.js)
    if (typeof mode === 'number' && !(v instanceof MessagePortNode)) {
      const f = (mode & 1 && moved ? v[MOVE] : undefined) ?? (mode & 2 ? v[CLONE] : undefined); if (typeof f !== 'function') throw cloneError(mode & 1 && !moved ? 'Object that needs transfer was found in message but not listed in transferList' : `${v.constructor?.name ?? 'Object'} object could not be cloned.`);
      const { data: d, deserializeInfo } = f.call(v); const o = { [MARK]: deserializeInfo }; seen.set(v, o); o.d = pack(d, list, seen); return o;
    }
    if (v instanceof MessagePortNode) { native = true; if (!moved) throw cloneError('Object that needs transfer was found in message but not listed in transferList'); const { p, box, side, mail } = state(v), o = { [MARK]: 'port', d: p, box, side, mail }; seen.set(v, o); return o; }
    if (v instanceof FileHandle()) { if (!moved) throw cloneError('Object that needs transfer was found in message but not listed in transferList'); const o = { [MARK]: 'file', d: v.fd }; seen.set(v, o); leaving.push(v); return o; }
    if (v instanceof BlobHandle && far) { const o = { [MARK]: 'blob', d: v.parts }; seen.set(v, o); return o; }
    if (far && L.shared.some((C) => v instanceof C)) throw cloneError(`${v.constructor.name} can't be sent to another thread here.`);
    if (v instanceof BlobHandle || L.shared.some((C) => v instanceof C)) { const o = { [MARK]: 'kept', d: ++keptNumber }; kept.set(o.d, v); return o; }
    if (v instanceof AsyncWrap) throw cloneError(`#<${v.constructor.name}> could not be cloned.`);
    const p = Object.getPrototypeOf(v);
    if (Array.isArray(v)) { const a = seen.set(v, []).get(v); a.length = v.length; for (const k of Object.keys(v)) a[k] = pack(v[k], list, seen); return a; }
    if (p === Object.prototype || p === null || ((tagOf(v) === 'Object' || Object.keys(v).length > 0) && !L.types.isPromise(v) && !L.types.isProxy(v) && !L.types.isWeakMap(v) && !L.types.isWeakSet(v) && !isBuiltin(v))) { const o = {}; seen.set(v, o); for (const k of Object.keys(v)) o[k] = pack(v[k], list, seen); return o; }
    if (L.types.isMap(v)) { const o = new Map(); seen.set(v, o); for (const [k, x] of [...v]) o.set(pack(k, list, seen), pack(x, list, seen)); return o; } if (L.types.isSet(v)) { const o = new Set(); seen.set(v, o); for (const x of [...v]) o.add(pack(x, list, seen)); return o; }
    if (!isBuiltin(v) || v instanceof WebAssembly.Module || L.types.isSharedArrayBuffer(v) || (ArrayBuffer.isView(v) && L.types.isSharedArrayBuffer(v.buffer))) native = true;
    return v;
  }
  const FileHandle = () => bindings.fs().FileHandle; let leaving = [];
  let native = false, far = false;                           // only the browser can hand on what is in it, and: it goes to another thread
  const kept = new Map(); let keptNumber = 0;                    // our own objects stay here, and only their number is copied
  const tagOf = (v) => Object.prototype.toString.call(v).slice(8, -1), isBuiltin = (v) => L.types.isDate(v) || L.types.isRegExp(v) || L.types.isNativeError(v) || ArrayBuffer.isView(v) || L.types.isAnyArrayBuffer(v) || L.types.isBoxedPrimitive(v) || L.types.isMap(v) || L.types.isSet(v) || v instanceof WebAssembly.Module;
  const ours = (v, seen, inside) => { const what = v[MARK]; if (what === 'port') { const p = new MessagePortNode(v.d, v.box, v.side, v.mail); inside.push(p); return p; } if (what === 'blob') return new BlobHandle(v.d); if (what === 'file') return new (FileHandle())(v.d); if (what === 'kept') return kept.get(v.d); if (what === 'key') return L.keyAgain(unpack(v.d, seen, inside)); const [file, name] = what.split(':'), C = L.loaders.require(file)[name], o = revive ? revive(what) : new C(); o[BACK](unpack(v.d, seen, inside)); return o; };
  function unpack(v, seen = new Map(), inside = []) {      // `seen`: what each object has become, because one that is in there twice is one
    if (v === null || typeof v !== 'object' || ArrayBuffer.isView(v)) return v; if (seen.has(v)) return seen.get(v); seen.set(v, v);
    if (Object.hasOwn(v, MARK)) { const o = ours(v, seen, inside); seen.set(v, o); return o; }
    if (v instanceof Map) { const e = [...v]; v.clear(); for (const [k, x] of e) v.set(unpack(k, seen, inside), unpack(x, seen, inside)); } else if (v instanceof Set) { const e = [...v]; v.clear(); for (const x of e) v.add(unpack(x, seen, inside)); } else for (const k of Object.keys(v)) { const x = unpack(v[k], seen, inside); if (x !== v[k]) v[k] = x; }
    return v;
  }
  // What a stream or a port needs to go along with it, for each thing that is given away
  const nested = (t) => { const r = [...(t ?? [])]; for (let i = 0; i < r.length; i++) { const f = r[i]?.[symbols.messaging_transfer_list_symbol]; if (typeof f === 'function' && r[i][privateSymbols.transfer_mode_private_symbol] & 1) for (const x of f.call(r[i])) if (!r.includes(x)) r.push(x); } return r; };
  // Everything is looked at first, so that nothing has gone if something can't go
  const lists = (t) => { t ??= []; t.forEach(may); return t.flatMap(goes); };
  const goes = (x) => x instanceof MessagePortNode ? [away(x)] : x instanceof FileHandle() || typeof x?.[privateSymbols.transfer_mode_private_symbol] === 'number' ? [] : [x];
  const may = (x, i, t) => {
    if (t.indexOf(x) !== i) throw cloneError(`Transfer list contains duplicate ${x instanceof MessagePortNode ? 'MessagePort' : L.types.isArrayBuffer(x) ? 'ArrayBuffer' : 'host object'}`);
    if (x?.[privateSymbols.untransferable_object_private_symbol]) throw cloneError(x instanceof MessagePortNode ? 'Found invalid object in transferList' : 'An ArrayBuffer is detached and could not be cloned.');
    if (x instanceof MessagePortNode) { if (HandleWrap.closed(x)) throw cloneError('MessagePort in transfer list is already detached'); return; } if (x instanceof FileHandle()) return;
    if (ArrayBuffer.isView(x) || !(L.types.isArrayBuffer(x) || x instanceof L.browser.MessagePort || typeof x === 'object')) throw L.error(TypeError, 'ERR_INVALID_TRANSFER_OBJECT', 'Found invalid object in transferList');
    const mode = x?.[privateSymbols.transfer_mode_private_symbol]; if (typeof mode === 'number' && !(mode & 1)) throw cloneError('Found invalid object in transferList');
  };
  // A port has a letterbox in shared memory (files.js), because a thread also wants to take a message while it can't hear the
  // browser. What only the browser can hand on, such as shared memory or another port, goes through its own port. Then a
  // letter of kind 1 says when it is its turn.
  const ports = new WeakMap(), call = AsyncWrap.prototype.call;
  function MessagePortNode(p, box, side, mail = []) {
    if (!new.target) throw L.error(TypeError, 'ERR_CONSTRUCT_CALL_INVALID', 'Constructor cannot be called');
    if (!(p instanceof L.browser.MessagePort) && !(p instanceof L.browser.BroadcastChannel)) throw L.error(TypeError, 'ERR_CONSTRUCT_CALL_INVALID', 'Constructor cannot be called');
    const port = Reflect.construct(HandleWrap, ['MESSAGEPORT'], MessagePortNode), s = { p, box, side, mail: [...mail], open: false, moved: false }; ports.set(port, s);
    if (box) sys.box.own(box, side); s.poll = () => ready(s) ? () => give(port) : undefined; if (box) L.poll(s.poll);      // also before it is started: that the other end is shut is told in any case
    L.hide(port, 'onStop', () => { L.unpoll(s.poll); if (s.giving && !s.moved) for (let n = 0; n < 1000 && ready(s); n++) { const x = next(s); if (x === SHUT) break; L.push(() => tell(port, x)); } s.open = false; if (s.moved) return; if (box) sys.box.shut(box, side); L.browser.setTimeout(() => p.close(), 0); });
    p.onmessage = ({ data: x }) => { s.mail.push(x); if (s.open) L.poke(); };
    if (typeof port[onInit] === 'function') port[onInit](); return port;
  }
  Object.setPrototypeOf(MessagePortNode.prototype, HandleWrap.prototype); Object.setPrototypeOf(MessagePortNode, HandleWrap); Object.defineProperty(MessagePortNode, 'name', { value: 'MessagePort' });
  const state = (p) => { const s = ports.get(p); if (!s) throw new TypeError('Illegal invocation'); return s; }, SHUT = Symbol('shut');
  const ready = (s, asked) => { if (!s.box) return s.mail.length > 0; const k = sys.box.look(s.box, s.side); return k === -2 || ((s.open || asked) && (k === 0 || (k === 1 && s.mail.length > 0))); };
  const next = (s) => { if (!s.box) return s.mail.shift(); const k = sys.box.look(s.box, s.side); if (k === -2) return SHUT; const b = sys.box.take(s.box, s.side); if (k === 1) return s.mail.shift(); const d = new (bindings.serdes().Deserializer)(b); d.readHeader(); return d.readValue(); };
  const give = (port) => { const s = state(port); if (HandleWrap.closed(port) || !ready(s) || (!s.box && !s.open)) return; const x = next(s); if (x === SHUT) return void HandleWrap.prototype.close.call(port); s.giving = true; try { tell(port, x); } finally { s.giving = false; } };
  const tell = (port, x) => { const inside = []; let v; try { v = unpack(x, new Map(), inside); } catch (e) { L.hide(port, EMIT, L.perContext.emitMessage); return void call.call(port, EMIT, e, [], 'messageerror'); } L.hide(port, EMIT, L.perContext.emitMessage); call.call(port, EMIT, v, inside, 'message'); };
  const EMIT = Symbol('emit');
  const away = (port) => { const s = state(port); s.p.onmessage = null; s.moved = true; HandleWrap.prototype.close.call(port); return s.p; };
  const start = (port) => { const s = state(port); if (s.open || HandleWrap.closed(port)) return; s.open = true; HandleWrap.begin(port); L.poll(s.poll); };
  function send(s, v, list) {
    const to = s.box ? sys.box.reader(s.box, 1 - s.side) : -1; far = to !== sys.m.me; native = false; leaving = []; const d = pack(v, list), m = lists(list), byPort = !s.box || native || m.some((x) => !L.types.isArrayBuffer(x) || x.byteLength > 1 << 20);
    if (!byPort) {
      const w = new (bindings.serdes().Serializer)(); let b; try { w.writeHeader(); w.writeValue(d); b = w.releaseBuffer(); } catch { /* the browser says what is wrong */ }
      if (b && b.length < 16 << 20) { for (const x of m) structuredCloneNow(x, { transfer: [x] }); if (sys.box.post(s.box, s.side, 0, b) === false) for (const x of list ?? []) if (ports.has(x)) sys.box.shut(state(x).box, state(x).side); return; }
    }
    for (const h of leaving.splice(0)) h.releaseFD?.();
    if (s.box && list?.some((x) => ports.get(x)?.box === s.box)) { for (const x of m) if (L.types.isArrayBuffer(x)) structuredCloneNow(x, { transfer: [x] }); sys.box.shut(s.box, 1 - s.side); L.process.emitWarning('The target port was posted to itself, and the communication channel was lost'); return; }
    for (const x of list ?? []) if (ports.get(x)?.box) sys.box.own(state(x).box, state(x).side, to);
    if (s.box) s.p.postMessage(d, m); else s.p.postMessage(d); if (s.box) sys.box.post(s.box, s.side, 1, new Uint8Array(0));
  }
  function channel_() { const c = new L.browser.MessageChannel(), box = sys.newBoxes(); return [[c.port1, box, 0], [c.port2, box, 1]]; }
  Object.assign(MessagePortNode.prototype, {
    postMessage(v, t) {
      if (arguments.length === 0) throw L.error(TypeError, 'ERR_MISSING_ARGS', 'The "message" argument must be specified'); if (t !== undefined && t !== null && typeof t !== 'object') throw L.error(TypeError, 'ERR_INVALID_ARG_TYPE', 'Optional transferList argument must be an iterable');
      let list; if (t) { const l = typeof t[Symbol.iterator] === 'function' ? t : t.transfer; if (l !== undefined && typeof l?.[Symbol.iterator] !== 'function') throw L.error(TypeError, 'ERR_INVALID_ARG_TYPE', t.transfer === undefined ? 'Optional transferList argument must be an iterable' : 'Optional options.transfer argument must be an iterable'); let all_; try { all_ = l && [...l]; } catch { throw L.error(TypeError, 'ERR_INVALID_ARG_TYPE', typeof t[Symbol.iterator] === 'function' ? 'Optional transferList argument must be an iterable' : 'Optional options.transfer argument must be an iterable'); } list = all_ && nested(all_); }
      if (list?.includes(this)) throw cloneError('Transfer list contains source port'); if (HandleWrap.closed(this)) { pack(v, list); lists(list); return; } try { send(state(this), v, list); return true; } catch (e) { throw e instanceof L.browser.DOMException && !(L.perContext.DOMException && e instanceof L.perContext.DOMException) ? cloneError(e.message.replace(/^.*?: /, '')) : e; }
    },
    start() { start(this); }, close(cb) { HandleWrap.prototype.close.call(this, cb); }, ref() { HandleWrap.prototype.ref.call(this); if (!HandleWrap.closed(this)) HandleWrap.begin(this); }, unref() { HandleWrap.prototype.unref.call(this); }, hasRef() { return HandleWrap.prototype.hasRef.call(this); },
  });
  bindings.messaging = () => ({ MessageChannel: class MessageChannel { constructor() { const [a, b] = channel_(); this.port1 = new MessagePortNode(...a); this.port2 = new MessagePortNode(...b); } }, MessagePort: MessagePortNode, get DOMException() { return L.perContext.DOMException; },
    broadcastChannel: (name) => new MessagePortNode(new L.browser.BroadcastChannel(`${host.scriptUrl} ${host.pid} ${name}`)), structuredClone(v, o) { const list = nested(o?.transfer); far = false; const d = pack(v, list), m = lists(list); try { return unpack(structuredCloneNow(d, { transfer: m })); } catch (e) { throw e instanceof L.browser.DOMException ? cloneError(e.message.replace(/^.*?: /, '')) : e; } },
    stopMessagePort: (p) => { const s = ports.get(p); if (s) { s.open = false; if (!s.box) L.unpoll(s.poll); HandleWrap.rest(p); } }, drainMessagePort: (p) => { while (ports.get(p)?.open && !HandleWrap.closed(p) && ready(ports.get(p))) { const { done } = L.guard(give, p); if (!done) break; } },
    receiveMessageOnPort: (p) => { if (!(p instanceof MessagePortNode)) throw L.error(TypeError, 'ERR_INVALID_ARG_TYPE', 'The "port" argument must be a MessagePort instance'); const s = state(p); if (HandleWrap.closed(p) || !ready(s, true)) return NO; const x = next(s); return x === SHUT ? NO : unpack(x); }, checkMessagePort: (p) => p instanceof MessagePortNode, moveMessagePortToContext: (p) => { if (p instanceof MessagePortNode && HandleWrap.closed(p)) throw L.error(Error, 'ERR_CLOSED_MESSAGE_PORT', 'Cannot send data on closed MessagePort'); return p; }, setDeserializerCreateObjectFunction(f) { revive = f; },
    exposeLazyDOMExceptionProperty(t) { Object.defineProperty(t, 'DOMException', { __proto__: null, configurable: true, enumerable: false, get: () => L.perContext.DOMException, set(v) { L.hide(t, 'DOMException', v); } }); } });

  // ---- Threads. The kernel starts them, because whoever asks may go to sleep right after
  const threads = new Map(), limits = Float64Array.from(host.thread?.limits ?? [0, 0, 0, 0]);
  L.onMail.threadExit = (x) => { const w = threads.get(x.number); threads.delete(x.number); L.push(() => { if (!w || w.isClosed) return; try { w.call('onexit', x.code, x.error, x.why); } finally { w.rest(); w.close(); } }); };
  class Worker extends HandleWrap {
    #start; #limits;
    constructor(url, env, execArgv, given, track, internal, name) {
      super('WORKER'); if (env === undefined) throw L.unavailable('worker_threads.SHARE_ENV'); let options = L.given ?? {};
      if (execArgv) { const o = L.parseOptions(execArgv), bad = o.error ? [o.error.replace(/^bad option: /, '')] : [...o.rest, ...o.used.filter((k) => /^--(title|v8-options|version|help|icu-data-dir|max-http-header-size|openssl|tls-cipher|enable-fips|force-fips|report-on|report-signal|redirect-warnings|trace-event|zero-fill|v8-pool-size|abort-on|stack-trace-limit$)/.test(k) && !/^--stack-trace-limit/.test(k))]; if (bad.length) { this.invalidExecArgv = bad; return; } options = o.given; }
      if (env?.NODE_OPTIONS) { const w = L.splitEnv(env.NODE_OPTIONS), o = w.error ? w : L.parseOptions(w.words, true); if (o.error) { this.invalidNodeOptions = [o.error]; return; } options = { ...o.given, ...(execArgv ? options : {}) }; }
      if (env) options = L.fromVariables({ ...options }, env);
      this.threadId = sys.newThread(); this.threadName = name; this.#limits = Float64Array.from(given); const [a, [port, box, side]] = channel_(); L.hide(this, 'messagePort', new MessagePortNode(...a)); sys.box.own(box, side, 0);
      this.#start = [{ thread: { number: this.threadId, port, spec: { env: env ? { ...env } : { ...host.env }, options, execArgv: execArgv ? L.parseOptions(execArgv).used : host.execArgv, name, internal, limits: [...given], box: [box, side] } } }, [port]];
    }
    startThread() { threads.set(this.threadId, this); this.begin(); host.post(...this.#start); this.#start = undefined; }
    stopThread() { host.post({ stop: this.threadId }); }
    hasRef() { return this.isClosed ? undefined : super.hasRef(); } getResourceLimits() { return this.#limits; } loopIdleTime() { return 0; } loopStartTime() { return -1; }
    takeHeapSnapshot() { throw L.unavailable('worker.getHeapSnapshot'); } getHeapStatistics() { throw L.unavailable('worker.getHeapStatistics'); } cpuUsage() { throw L.unavailable('worker.cpuUsage'); }
    startCpuProfile() { throw L.unavailable('worker.startCpuProfile'); } startHeapProfile() { throw L.unavailable('worker.startHeapProfile'); }
  }
  let toParent; const { thread } = host;
  bindings.worker = () => ({ ...V.worker, isMainThread: !thread, isInternalThread: !!thread?.internal, ownsProcessState: !thread, threadId: thread?.thread ?? 0, threadName: thread?.name ?? '', resourceLimits: limits, getEnvMessagePort: () => thread && (toParent ??= new MessagePortNode(thread.port, ...thread.box)), Worker });

  // ---- Blobs
  const store = new Map();
  class BlobHandle {
    constructor(parts, file) { this.parts = parts; this.file = file; this.size = parts.reduce((n, p) => n + p.length, 0); }
    getReader() { let i = 0, over = false; const { parts, file } = this; return { setWakeup() {}, pull(cb) { L.ref(); L.push(() => { L.unref(); if (file && !file()) return cb(-1, undefined, undefined); if (over || i >= parts.length) { over = true; return cb(0, undefined, undefined); } const p = parts[i++]; cb(1, p.slice().buffer, undefined); }); } }; }
    slice(a, b) { const all = join(this.parts); return new BlobHandle([all.subarray(a, b)], this.file); }
  }
  const join = (parts) => { const r = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { r.set(p, at); at += p.length; } return r; };
  bindings.blob = () => ({ createBlob: (sources, size) => new BlobHandle(sources.flatMap((s) => s instanceof BlobHandle ? s.parts : [L.u8(s).slice()])), storeDataObject: (id, handle, size, type) => { store.set(id, [handle, size, type]); }, getDataObject: (id) => store.get(id), revokeObjectURL: (u) => { store.delete(u.split(':').pop()); }, concat: (l) => join(l.map((x) => L.u8(x))).buffer,
    createBlobFromFilePath: (p) => { let s; try { s = sys.stat(p); } catch (e) { throw plain(e, 'stat', p); } const same = () => { try { const x = sys.stat(p); return x.size === s.size && x.mtime === s.mtime && x.ino === s.ino; } catch { return false; } };      // a file that has changed since can't be read any more
      return [new BlobHandle([sys.readFile(p)], same), s.size]; } });

  // ---- Measuring
  const c = V.performance.constants, milestones = new Float64Array(8), observers = new Uint32Array(6), perf = () => (performance.now() - started) * 1e6;
  bindings.performance = () => { milestones[c.NODE_PERFORMANCE_MILESTONE_TIME_ORIGIN_TIMESTAMP] = (origin + started) * 1000; milestones[c.NODE_PERFORMANCE_MILESTONE_TIME_ORIGIN] = 0; for (const [k, v] of [['ENVIRONMENT', 1], ['NODE_START', 0.5], ['V8_START', 0.7], ['LOOP_START', -1], ['LOOP_EXIT', -1], ['BOOTSTRAP_COMPLETE', -1]]) milestones[c['NODE_PERFORMANCE_MILESTONE_' + k]] = v < 0 ? v : v * 1e6;
    return { ...V.performance, observerCounts: observers, milestones, uvMetricsBuffer: new Float64Array(3), uvMetricsBigIntBuffer: new BigUint64Array(3), now: () => performance.now() - started, markBootstrapComplete() { milestones[c.NODE_PERFORMANCE_MILESTONE_BOOTSTRAP_COMPLETE] = perf(); milestones[c.NODE_PERFORMANCE_MILESTONE_LOOP_START] = perf(); }, setupObservers: nop, updateGarbageCollectionTracking: nop, loopIdleTime: () => 0, notify: nop, uvMetricsInfo: () => [0, 0, 0], createELDHistogram: no('perf_hooks.monitorEventLoopDelay'), Histogram: noClass('Histogram', 'perf_hooks.createHistogram'), SlidingWindowHistogram: noClass('SlidingWindowHistogram', 'perf_hooks.createHistogram') }; };
  // What a browser tells about its memory, and for the rest what is usual for a program of this size
  const heap = () => { const m = performance.memory; return { limit: m?.jsHeapSizeLimit ?? 4 * 2 ** 30, all: m?.totalJSHeapSize ?? 12e6, used: m?.usedJSHeapSize ?? 8e6 }; };
  const stats = new Float64Array(14), spaces = new Float64Array(4), codeStats = new Float64Array([3e5, 3e4, 4e5, 0]);
  bindings.v8 = () => ({ ...V.v8, heapStatisticsBuffer: stats, heapCodeStatisticsBuffer: codeStats, heapSpaceStatisticsBuffer: spaces, cachedDataVersionTag: () => 1153447, kHeapSpaces: Object.values(data.heapSpaces ?? {}), updateHeapStatisticsBuffer() { const { limit, all, used } = heap(), i = V.v8; stats[i.kTotalHeapSizeIndex] = all; stats[i.kTotalHeapSizeExecutableIndex] = 3e5; stats[i.kTotalPhysicalSizeIndex] = all; stats[i.kTotalAvailableSize] = limit - used; stats[i.kUsedHeapSizeIndex] = used; stats[i.kHeapSizeLimitIndex] = limit; stats[i.kMallocedMemoryIndex] = 3e5; stats[i.kPeakMallocedMemoryIndex] = 5e5; stats[i.kNumberOfNativeContextsIndex] = 1; stats[i.kTotalGlobalHandlesSizeIndex] = 8192; stats[i.kUsedGlobalHandlesSizeIndex] = 2048; stats[i.kExternalMemoryIndex] = 2e6; },
    updateHeapCodeStatisticsBuffer: nop, updateHeapSpaceStatisticsBuffer(n) { const { all, used } = heap(); spaces.fill(0); if (n === 1) { spaces[0] = all; spaces[1] = used; spaces[2] = all - used; spaces[3] = all; } }, setFlagsFromString: nop, setHeapSnapshotNearHeapLimit: nop, isStringOneByteRepresentation: (s) => /^[\0-\xff]*$/.test(s), getHashSeed: () => 0, getCppHeapStatistics: no('v8.getCppHeapStatistics'), startCpuProfile: no('v8.startCpuProfile'), stopCpuProfile: no('v8.stopCpuProfile'), GCProfiler: noClass('GCProfiler', 'v8.GCProfiler') });

  // ---- What is only looked at while the library loads
  const cls = (names_, what, methods) => Object.fromEntries(names_.map((n) => [n, noClass(n, what, methods)]));
  bindings.config = () => ({ ...V.config, fipsMode: false, getDefaultLocale: () => host.env.LC_ALL || 'en-US' });
  bindings.trace_events = () => ({ setTraceCategoryStateUpdateHandler: nop, trace: nop, isTraceCategoryEnabled: () => false, getCategoryEnabledBuffer: () => new Uint8Array(1), getEnabledCategories: nop, hasAgent: () => true, CategorySet: noClass('CategorySet', 'trace_events') });
  bindings.mksnapshot = () => ({ isBuildingSnapshotBuffer: new Uint8Array(1), setSerializeCallback: nop, setDeserializeCallback: nop, setDeserializeMainFunction: nop, runEmbedderPreload: nop, compileSerializeMain: nop, anonymousMainPath: '__node_anonymous_main' });
  bindings.internal_only_v8 = () => ({ queryObjects: no('v8.queryObjects') });
  bindings.permission = () => ({ has: () => true, drop: nop }); bindings.wasm_web_api = () => ({ setImplementation: nop });
  const channels = new Uint32Array(1024); let channel = 0; bindings.diagnostics_channel = () => ({ subscribers: channels, notifyChannelActive: nop, notifyChannelInactive: nop, linkNativeChannel: () => undefined }); void channel;
  bindings.report = () => { const o = {}; for (const k of ['Compact', 'ExcludeNetwork', 'ExcludeEnv', 'Directory', 'Filename', 'Signal', 'ReportOnFatalError', 'ReportOnSignal', 'ReportOnUncaughtException']) { let v = k === 'Directory' || k === 'Filename' ? '' : k === 'Signal' ? 'SIGUSR2' : false; const g = k.startsWith('Report') ? 'should' + k : 'get' + k; o[g] = () => v; o['set' + k] = (x) => { v = x; }; } return { ...o, writeReport: no('process.report.writeReport'), getReport() {      // what programs look for in it: which Node, which Linux, which C library
    const time = new Date(); return JSON.stringify({ header: { reportVersion: 5, event: 'JavaScript API', trigger: 'GetReport', filename: null, dumpEventTime: time.toISOString().slice(0, 19) + 'Z', dumpEventTimeStamp: String(+time), processId: host.pid, threadId: 0, cwd: sys.cwd(), commandLine: [host.execPath, ...host.execArgv, ...host.argv.slice(1)], nodejsVersion: data.version, glibcVersionRuntime: '2.39', glibcVersionCompiler: '2.28', wordSize: 64, arch: 'x64', platform: 'linux', componentVersions: data.versions, release: data.release, osName: 'Linux', osRelease: '6.8.0', osVersion: '#1 SMP', osMachine: 'x86_64', cpus: [], networkInterfaces: [], host: 'localhost' }, javascriptStack: {}, javascriptHeap: {}, nativeStack: [], resourceUsage: {}, uvthreadResourceUsage: {}, libuv: [], workers: [], environmentVariables: { ...host.env }, userLimits: {}, sharedObjects: [] });
  } }; };
  bindings.heap_utils = () => ({ buildEmbedderGraph: no('v8.getHeapSnapshot'), triggerHeapSnapshot: no('v8.writeHeapSnapshot'), createHeapSnapshotStream: no('v8.getHeapSnapshot') });
  bindings.locks = () => ({ ...V.locks, request: no('navigator.locks'), query: no('navigator.locks') });
  bindings.http2 = () => ({ ...V.http2, ...cls(data.names.http2.filter((k) => /^[A-Z]/.test(k)), 'http2'), ...Object.fromEntries(['paddingBuffer', 'packed', 'sessionState', 'streamState', 'settingsBuffer', 'optionsBuffer', 'sessionStats', 'streamStats'].map((k) => [k, new Float64Array(32)])), setCallbackFunctions: nop, refreshDefaultSettings: nop, nameForErrorCode: V.http2.nameForErrorCode ?? {} });
  bindings.stream_pipe = () => cls(['StreamPipe'], 'http2');
  bindings.js_stream = () => cls(['JSStream'], 'JSStream'); bindings.js_udp_wrap = () => cls(['JSUDPWrap'], 'dgram');
  bindings.sqlite = () => ({ ...V.sqlite, ...cls(['DatabaseSync', 'StatementSync', 'Session'], 'node:sqlite'), backup: no('node:sqlite') });
  bindings.inspector = () => ({ ...cls(['Connection', 'MainThreadConnection'], 'node:inspector'), isEnabled: () => false, console: {}, consoleCall(own, node, ...a) { return node.apply(this, a); }, setConsoleExtensionInstaller: nop, registerAsyncHook: nop, url: () => undefined, open: no('node:inspector'), waitForDebugger: () => false, callAndPauseOnStart: nop, emitProtocolEvent: nop, setupNetworkTracking: nop, putNetworkResource: nop });
  bindings.watchdog = () => cls(['TraceSigintWatchdog'], '--trace-sigint'); bindings.webstorage = () => ({ ...cls(['Storage'], 'localStorage'), kConstructorKey: symbols.constructor_key_symbol }); bindings.sea = () => ({ isSea: () => false, isExperimentalSeaWarningNeeded: () => false, getAsset: no('node:sea'), getAssetKeys: () => [] });
  bindings.profiler = () => ({ setCoverageDirectory: nop, setSourceMapCacheGetter: nop, takeCoverage: nop, stopCoverage: nop, startCoverage: nop, endCoverage: nop });
  // net.SocketAddress and net.BlockList. An address is compared as its 16 bytes, one of IPv4 as ::ffff:a.b.c.d
  const { AF_INET6 } = V.block_list, bytes16 = (a, f) => f === AF_INET6 ? L.sixBytes(a) : new Uint8Array([...Array(10).fill(0), 255, 255, ...a.split('.').map(Number)]), compare = (a, b) => { for (let i = 0; i < 16; i++) if (a[i] !== b[i]) return a[i] - b[i]; return 0; };
  class SocketAddress { constructor(address, port, family, flow) { if (L.ip(address) !== (family === AF_INET6 ? 6 : 4)) throw L.error(Error, 'ERR_INVALID_ADDRESS', 'Invalid address'); Object.assign(this, { a: address, p: port, f: family, w: flow }); L.hide(this, 'b', bytes16(address, family)); } detail(o) { return Object.assign(o, { address: this.a, port: this.p, family: this.f, flowlabel: this.w }); } flowlabel() { return this.w; } legacyDetail() { return this.detail({}); } }
  const show = (s) => `${s.f === AF_INET6 ? 'IPv6' : 'IPv4'} ${s.a}`;
  class BlockList extends HandleWrap {
    #rules = [];
    constructor() { super(); }
    #add(text, test) { this.#rules.unshift([text, test]); }
    addAddress(s) { if (!this.#rules.some(([t]) => t === `Address: ${show(s)}`)) this.#add(`Address: ${show(s)}`, (b) => !compare(b, s.b)); } addAddresses(l) { for (const s of l) this.addAddress(s); }
    addRange(s, e) { if (compare(s.b, e.b) > 0) return false; this.#add(`Range: ${show(s)}-${e.a}`, (b) => compare(b, s.b) >= 0 && compare(b, e.b) <= 0); return true; }
    addSubnet(s, n) { const bits = s.f === AF_INET6 ? n : n + 96; this.#add(`Subnet: ${show(s)}/${n}`, (b) => { for (let i = 0; i < bits; i++) if ((b[i >> 3] ^ s.b[i >> 3]) & (128 >> (i & 7))) return false; return true; }); }
    checkString(a, f) { return L.ip(a) === (f === AF_INET6 ? 6 : 4) && this.#rules.some(([, t]) => t(bytes16(a, f))); }
    #drop(text) { const i = this.#rules.findIndex(([t]) => t === text); if (i >= 0) this.#rules.splice(i, 1); return i >= 0; }
    removeAddress(s) { return this.#drop(`Address: ${show(s)}`); } removeRange(s, e) { return this.#drop(`Range: ${show(s)}-${e.a}`); } removeSubnet(s, n) { return this.#drop(`Subnet: ${show(s)}/${n}`); }
    clear() { this.#rules = []; } getSize() { return this.#rules.length; }
    check(s) { return this.#rules.some(([, t]) => t(s.b)); } getRules() { return this.#rules.map(([t]) => t); }
  }
  L.shared = [BlockList, SocketAddress]; bindings.block_list = () => ({ ...V.block_list, SocketAddress, BlockList });
}
