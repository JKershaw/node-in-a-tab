// Asks a real Node 24.24.0 for the numbers and names that its C++ hands to its library:
//   path/to/node-24.24.0 --expose-internals --no-warnings tools/ask-node.cjs path/to/src/node_options.cc > src/from-node.json
// The result is kept in src/, so that building needs no Node 24.
const { internalBinding: b } = require('internal/test/binding');
const plain = (v, depth = 0) => {
  if (v === null || ['number', 'string', 'boolean'].includes(typeof v)) return true;
  if (typeof v !== 'object' || ArrayBuffer.isView(v) || depth > 4) return false;
  return Object.keys(v).length > 0 && Object.values(v).every((x) => plain(x, depth + 1));
};
const values = {};
for (const n of ['async_wrap', 'block_list', 'buffer', 'cares_wrap', 'config', 'constants', 'contextify', 'credentials', 'crypto', 'encoding_binding', 'errors', 'fs', 'http2', 'http_parser', 'locks', 'messaging', 'mksnapshot', 'module_wrap', 'modules', 'os', 'performance', 'pipe_wrap', 'process_wrap', 'sqlite', 'stream_wrap', 'string_decoder', 'task_queue', 'tcp_wrap', 'tls_wrap', 'tty_wrap', 'udp_wrap', 'util', 'uv', 'v8', 'worker', 'zlib']) {
  const o = b(n), r = values[n] = {};
  for (const k of Object.keys(o)) { let v; try { v = o[k]; } catch { continue; } if (plain(v)) r[k] = v !== null && typeof v === 'object' && n !== 'constants' ? Object.fromEntries(Object.getOwnPropertyNames(v).map((x) => [x, v[x]])) : v; }      // some constants don't show themselves
}
values.http_parser.methods = [...b('http_parser').methods]; values.http_parser.allMethods = [...b('http_parser').allMethods]; values.string_decoder.encodings = [...b('string_decoder').encodings];
const c = b('crypto'), options = b('options').getCLIOptionsInfo(), hidden = b('options').getCLIOptionsValues();
const lists = { options: [...options.options], aliases: [...options.aliases] };
Object.assign(hidden, { '--expose-internals': false, '--no-expose-internals': true, '--warnings': true, '--no-warnings': false });     // as they were given to this script
// Which option brings another one with it stands only in the C++: node_options.cc of the same version, as the first argument
lists.implies = [...require('fs').readFileSync(process.argv[2], 'utf8').matchAll(/Implies(Not)?\(\s*"([^"]+)",\s*"([^"]+)"\)/g)].map((m) => [m[2], m[3], !m[1]]);
const names = {}; for (const n of ['fs', 'http2', 'crypto', 'util', 'buffer', 'process_methods', 'contextify', 'module_wrap', 'v8', 'os', 'performance', 'inspector', 'heap_utils', 'cares_wrap', 'worker', 'http_parser', 'tcp_wrap', 'udp_wrap', 'tls_wrap', 'zlib', 'sqlite', 'serdes', 'js_stream', 'js_udp_wrap', 'report', 'webstorage', 'messaging', 'icu', 'watchdog', 'profiler', 'blob', 'block_list', 'trace_events', 'locks', 'wasm_web_api', 'sea']) names[n] = Object.keys(b(n)).filter((k) => { try { return typeof b(n)[k] === 'function'; } catch { return false; } });
console.log(JSON.stringify({
  values, names, uvErrors: Object.fromEntries([...b('uv').getErrorMap()].map(([n, [k, t]]) => [k, [n, t]])),
  options: lists, optionValues: hidden, optionTypes: b('options').types, envSettings: b('options').envSettings,
  builtinCategories: b('builtins').builtinCategories, builtinIds: b('builtins').builtinIds, config: b('builtins').config, promiseRejectEvents: b('task_queue').promiseRejectEvents,
  privateSymbols: Object.fromEntries(Reflect.ownKeys(b('util').privateSymbols).map((k) => [k, b('util').privateSymbols[k].description ?? k])),
  hashes: c.getHashes(), ciphers: c.getCiphers(), sslCiphers: c.getSSLCiphers(), curves: c.getCurves(), macs: c.getMacs(), versions: process.versions, release: process.release, globals: Object.getOwnPropertyNames(globalThis), heapSpaces: b('v8').kHeapSpaces, types: Object.keys(b('types')),
}, (k, v) => typeof v === 'number' && !Number.isFinite(v) ? String(v) : v));
