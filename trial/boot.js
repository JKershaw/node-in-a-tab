// Starts Node's library in the order of src/node_realm.cc and src/api/environment.cc, then the main script.
self.bootNode = function bootNode(host, data) {
  const lib = host.library = self.__library;
  const layer = self.makeLayer(host, data);
  const primordials = {};
  for (const f of ['primordials', 'domexception', 'messageport'])
    lib['internal/per_context/' + f](layer.perContext, primordials, layer.privateSymbols, layer.perIsolateSymbols);
  // process: an object whose prototype is called `process` (node_process_object.cc)
  const proto = Object.create(Object.prototype, { constructor: { value: function process() {}, writable: true, configurable: true } });
  const process = Object.create(proto);
  process.version = data.version; process.arch = 'x64'; process.platform = 'linux'; process.versions = {};
  process.release = { name: 'node', lts: 'Krypton' };
  process[layer.privateSymbols.exit_info_private_symbol] = new Int32Array(3);
  for (const k of ['exit_info_private_symbol']) Object.defineProperty(process, layer.privateSymbols[k], { enumerable: false });
  Object.defineProperty(process, '_rawDebug', { value: undefined, writable: true, configurable: true, enumerable: true });
  layer.setProcess(process);
  lib['internal/bootstrap/realm'](process, layer.getInternalBinding, layer.getInternalBinding, primordials);
  const { internalBinding, require } = layer.loaders;
  const run = (id) => lib[id](process, require, internalBinding, primordials);
  run('internal/bootstrap/node');
  run('internal/bootstrap/web/exposed-wildcard');
  run('internal/bootstrap/web/exposed-window-or-worker');
  run('internal/bootstrap/switches/is_main_thread');
  run('internal/bootstrap/switches/does_own_process_state');
  // process.env: everything becomes a string (node_env_var.cc)
  process.env = new Proxy(host.env, { set(t, k, v) { t[k] = String(v); return true; }, defineProperty(t, k, d) { d.value = String(d.value); return Reflect.defineProperty(t, k, { ...d, writable: true, enumerable: true, configurable: true }); } });
  layer.stackHook();
  layer.carryFrames();
  // Packages ask `typeof importScripts` or `typeof self` to find out where they are. Node has neither.
  const known = new Set([...data.globals, 'WebAssembly', 'SharedArrayBuffer', 'Atomics', 'Iterator', 'Float16Array', 'SuppressedError', 'DisposableStack', 'AsyncDisposableStack', 'URLPattern']);
  for (let o = globalThis; o && o !== Object.prototype; o = Object.getPrototypeOf(o)) {
    for (const k of Object.getOwnPropertyNames(o)) if (k !== 'constructor' && !known.has(k) && Object.getOwnPropertyDescriptor(o, k).configurable) delete o[k];
  }
  host.booted?.();
  layer.guard(run, 'internal/main/run_main_module');
  layer.ticks();
  layer.post();
  return { layer, process };
};
