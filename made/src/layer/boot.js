// Starts Node's library in the order of src/node_realm.cc and src/api/environment.cc, then the main script of src/node.cc
import { makeCore } from './core.js';
import { fsBindings } from './fs.js';
import { streamBindings } from './streams.js';
import { valueBindings } from './values.js';
import { codeBindings } from './code.js';
import { serdesBinding } from './serdes.js';
import { systemBindings } from './system.js';
import { zlibBinding } from './zlib.js';
import { wasiBinding } from './wasi.js';
import { makeZone } from './zone.js';

// The part that is the same for every program, done ahead of time
export function prepare({ sys, data, lib, scriptUrl, thread }) {
  const host = { lib, scriptUrl, env: {}, argv: [], execArgv: [], pid: 0, ppid: 0, execPath: '/usr/bin/node', thread, post: self.postMessage.bind(self) };
  if (thread) { Object.assign(host, { pid: thread.process, ppid: thread.ppid, execPath: thread.exe, argv: [thread.exe], execArgv: thread.execArgv ?? [] }); Object.assign(host.env, thread.env); }
  const L = makeCore({ sys, data, host });
  L.setZone = makeZone(L); valueBindings(L); codeBindings(L); systemBindings(L); serdesBinding(L); zlibBinding(L); fsBindings(L); streamBindings(L); L.bindings.wasi = () => wasiBinding(L);

  // What a binding doesn't have: a class or a number is simply missing, a function says its name when it is called
  const ready = new Map();
  const getInternalBinding = (name) => {
    let b = ready.get(name); if (b) return b;
    const make = L.bindings[name]; if (!make) throw L.error(Error, 'ERR_INVALID_MODULE', `No such binding: ${name}`);
    b = make(); for (const k of data.names[name] ?? []) if (!(k in b)) b[k] = L.no(`${name}.${k}`);
    ready.set(name, b); return b;
  };
  L.carryFrames();                                           // before the library keeps its own copies of what is built in
  const primordials = {}, run = (id, ...a) => L.compileLibrary(id)(...a);
  // A browser doesn't tell whether a promise is settled, and web streams have to know it of their own.
  // So the library, and only it, gets the three ways of making one with a note of how it ended.
  const P = L.browser.Promise, plain = (v) => v === null || (typeof v !== 'object' && typeof v !== 'function') || typeof v.then !== 'function', note = (p, state, v) => { if (!L.settled.has(p)) L.settled.set(p, [state, v]); return p; }, kept = {};
  const noting = {
    resolve(v) { const p = kept.resolve.call(this, v); return p !== v && plain(v) ? note(p, 1, v) : p; }, reject(v) { return note(kept.reject.call(this, v), 2, v); },
    withResolvers() { const r = kept.withResolvers.call(this), { promise, resolve, reject } = r; let over = false; return { promise, resolve(v) { if (!over) { over = true; if (plain(v)) note(promise, 1, v); } resolve(v); }, reject(v) { if (!over) { over = true; note(promise, 2, v); } reject(v); } }; },
  };
  for (const k in noting) { kept[k] = P[k]; L.hide(P, k, noting[k]); }
  for (const f of ['primordials', 'domexception', 'messageport']) run('internal/per_context/' + f, L.perContext, primordials, L.privateSymbols, L.perIsolateSymbols);
  for (const k in kept) L.hide(P, k, kept[k]);
  const proto = Object.create(Object.prototype, { constructor: { value: { process: function() {} }.process, writable: true, configurable: true, enumerable: false } }), process = L.process = Object.create(proto); proto.constructor.prototype = proto;   // node_process_object.cc
  const fixed = (k, value) => Object.defineProperty(process, k, { __proto__: null, value, writable: false, enumerable: true, configurable: true });
  fixed('version', data.version); fixed('versions', Object.freeze({ ...data.versions })); fixed('arch', 'x64'); fixed('platform', 'linux'); fixed('release', { ...data.release });
  L.hide(process, L.privateSymbols.exit_info_private_symbol, new Int32Array(3));
  Object.defineProperty(process, '_rawDebug', { value: undefined, writable: true, configurable: true, enumerable: true });
  run('internal/bootstrap/realm', process, getInternalBinding, getInternalBinding, primordials);
  const { internalBinding, require } = L.loaders, main = (id) => run(id, process, require, internalBinding, primordials);
  // process.env: everything becomes a string (node_env_var.cc)
  const symbolError = () => new TypeError('Cannot convert a Symbol value to a string');
  process.env = new L.browser.Proxy(host.env, { get: (t, k) => typeof k === 'string' ? (Object.hasOwn(t, k) ? t[k] : Object.prototype[k]) : undefined, has: (t, k) => typeof k === 'string' && Object.hasOwn(t, k), set(t, k, v) { if (typeof k === 'symbol' || typeof v === 'symbol') throw symbolError(); if (k === 'TZ') L.setZone(v); if (typeof v !== 'string' && typeof v !== 'number' && typeof v !== 'boolean' && L.pending) L.pending(); if (k !== '') t[k] = String(v); return true; },
    defineProperty(t, k, d) { if ('value' in d) { if (!d.configurable || !d.writable || !d.enumerable) throw L.error(TypeError, 'ERR_INVALID_OBJECT_DEFINE_PROPERTY', "'process.env' only accepts a configurable, writable, and enumerable data descriptor"); t[k] = String(d.value); return true; } throw L.error(TypeError, 'ERR_INVALID_OBJECT_DEFINE_PROPERTY', d.get || d.set ? "'process.env' does not accept an accessor(getter/setter) descriptor" : "'process.env' only accepts a configurable, writable, and enumerable data descriptor"); } });
  main('internal/bootstrap/node'); main('internal/bootstrap/web/exposed-wildcard'); main('internal/bootstrap/web/exposed-window-or-worker'); main(`internal/bootstrap/switches/${thread ? 'is_not_main_thread' : 'is_main_thread'}`); main(`internal/bootstrap/switches/${thread ? 'does_not_own_process_state' : 'does_own_process_state'}`);
  // Usual things that nearly every program needs
  for (const id of ['fs', 'util', 'url', 'internal/modules/run_main', 'internal/modules/cjs/loader', 'internal/process/pre_execution', 'internal/console/global']) require(id);
  return { L, host, main, process };
}

// Packages ask `typeof importScripts` or `typeof self` to find out where they are. Node has neither.
function clean(L, data) {
  const known = new Set([...data.globals, 'Proxy', 'Infinity', 'NaN', 'undefined']);
  for (let o = globalThis; o && o !== Object.prototype; o = Object.getPrototypeOf(o)) for (const k of Object.getOwnPropertyNames(o)) if (k !== 'constructor' && (!known.has(k) || (o !== globalThis && Object.hasOwn(globalThis, k))) && !(Object.getOwnPropertyDescriptor(o, k).configurable && delete o[k])) Object.defineProperty(globalThis, k, { __proto__: null, value: undefined, writable: true, enumerable: false, configurable: true });
  try { Object.setPrototypeOf(globalThis, Object.create(Object.prototype, { constructor: { value: Object, writable: true, configurable: true } })); } catch { /* a browser may not allow it */ }
  Object.defineProperty(globalThis, Symbol.toStringTag, { __proto__: null, value: 'global', writable: false, enumerable: false, configurable: true });
  // What the browser does by itself keeps the program alive, too
  const W = L.browser.WebAssembly, again = (o, k) => { const f = o[k]; if (typeof f === 'function') L.hide(o, k, { [k](...a) { return L.while(f.apply(this, a)); } }[k]); };
  for (const k of ['compile', 'instantiate']) again(W, k); for (const k of ['compileStreaming', 'instantiateStreaming']) delete W[k];
  if (Atomics.waitAsync) { const f = Atomics.waitAsync; L.hide(Atomics, 'waitAsync', { waitAsync(...a) { const r = f(...a); if (r.async) L.while(r.value); return r; } }.waitAsync); }
}

// A thread gets the options of whoever started it, and its script with the first message
function runThread({ L, main, process }, spec, data) {
  L.sys.umask = spec.umask; L.setOptions(spec.options);
  if (spec.options['--stack-trace-limit'] !== undefined) Error.stackTraceLimit = spec.options['--stack-trace-limit'];
  L.nameFrames(); L.rememberProxies(); L.watchFunction(); clean(L, data); if (L.host.env.TZ) L.setZone(L.host.env.TZ); if (!spec.options['--expose-gc']) delete globalThis.gc; else L.hide(globalThis, 'gc', function gc() {});
  L.extraCerts = L.host.env.NODE_EXTRA_CA_CERTS;
  endWith(L, process); L.guard(() => { L.pushIds(1, 0); L.resources[0] = {}; main('internal/main/worker_thread'); L.popIds(); }); L.ran();
}
// What a program ends with when nothing is left to do
const endWith = (L, process) => { L.lib.emitExit = () => {
  const info = process[L.privateSymbols.exit_info_private_symbol], stuck = L.pendingModules() > 0, plain = stuck ? 13 : 0;
  if (stuck && !info[2]) L.print(2, L.stuckModule?.() ?? 'Warning: Detected unsettled top-level await\n');
  process._exiting = true; process.emit('exit', info[2] ? info[1] : plain); return info[2] ? info[1] : plain;
}; };

export function run({ L, host, main, process }, spec, data) {
  const { sys } = L; L.started = true; if (spec.thread) return runThread({ L, main, process }, spec, data);
  Object.assign(host, { pid: spec.pid, ppid: spec.ppid, execPath: spec.exe }); Object.assign(host.env, spec.env); sys.umask = spec.umask;
  const say = (s, code) => { L.print(2, s); L.exit(code); }, [argv0, ...rest] = spec.args;
  // --env-file: the first one that names a variable wins, and what is there already wins over all of them
  let fromEnv = { given: {} }; const early = L.parseOptions(rest).given ?? {};
  for (const [option, must] of [['--env-file', true], ['--env-file-if-exists', false]]) for (const f of early[option] ?? []) { let s; try { s = L.decodeUtf8(sys.readFile(f)); } catch { if (must) say(`${argv0}: ${f}: not found\n`, 9); L.print(2, `${f} not found. Continuing without it.\n`); continue; } const v = L.parseEnv(s); for (const k in v) if (!(k in host.env)) host.env[k] = v[k]; }
  L.extraCerts = host.env.NODE_EXTRA_CA_CERTS;              // as it is now: a program that changes it changes nothing for itself
  if (host.env.NODE_OPTIONS) { const w = L.splitEnv(host.env.NODE_OPTIONS); if (w.error) say(`${argv0}: ${w.error}\n`, 9); fromEnv = L.parseOptions(w.words, true); if (fromEnv.error) say(`${argv0}: ${fromEnv.error}\n`, 9); }
  const o = L.parseOptions(rest); if (o.error) say(`${argv0}: ${o.error}\n`, 9);
  const given = { ...fromEnv.given, ...o.given }; for (const k in fromEnv.given) if (Array.isArray(given[k]) && o.given[k]) given[k] = [...fromEnv.given[k], ...o.given[k]];
  L.fromVariables(given, host.env); if (host.env.NODE_REDIRECT_WARNINGS) given['--redirect-warnings'] ??= host.env.NODE_REDIRECT_WARNINGS;
  if (given['--security-revert']) say(`${argv0}: Error: Attempt to revert an unknown CVE [${given['--security-revert'][0]}]\n`, 12);
  if (given['--unhandled-rejections'] && !['warn-with-error-codes', 'throw', 'strict', 'warn', 'none'].includes(given['--unhandled-rejections'])) say(`${argv0}: invalid value for --unhandled-rejections\n`, 9);
  L.setOptions(given); if (given['--title']) L.title = given['--title'];
  if (given['--pending-deprecation']) L.pending = () => { L.pending = undefined; process.emitWarning('Assigning any value other than a string, number, or boolean to a process.env property is deprecated. Please make sure to convert the value to a string before setting process.env with it.', 'DeprecationWarning', 'DEP0104'); };
  if (given['--version']) { L.print(1, data.version + '\n'); L.exit(0); } if (given['--v8-options']) L.exit(0);
  const code = given['[has_eval_string]'] || given['--eval'] !== undefined, check = given['--check'], script = o.rest[0];
  if (check && code) say(`${argv0}: either --check or --eval can be used, not both\n`, 9);
  host.argv = [argv0, ...o.rest]; host.execArgv = o.used;
  if (given['--stack-trace-limit'] !== undefined) Error.stackTraceLimit = given['--stack-trace-limit'];
  L.nameFrames(); L.rememberProxies(); L.watchFunction(); clean(L, data); if (host.env.TZ) L.setZone(host.env.TZ);
  if (!given['--expose-gc']) delete globalThis.gc; else L.hide(globalThis, 'gc', function gc() {});
  endWith(L, process);
  let id;
  if (given['--help']) id = 'print_help'; else if (code && !given['--interactive']) id = 'eval_string'; else if (check) id = 'check_syntax'; else if (given['--test']) id = 'test_runner'; else if (given['--watch']) id = 'watch_mode';
  else if (script !== undefined && script !== '-') id = 'run_main_module'; else if (given['--interactive'] || sys.kind(0) === 'TTY') id = 'repl'; else id = 'eval_stdin';
  sys.m.post(0, { q: 'alive', pid: spec.pid });
  L.guard(() => { L.pushIds(1, 0); L.resources[0] = {}; if (script === 'inspect' && id === 'run_main_module') throw L.unavailable('node inspect'); main('internal/main/' + id); L.popIds(); });
  L.ran();
}
