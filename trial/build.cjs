// Packs Node's library, unchanged, and the data the layer needs. node build.cjs [node-source]
const fs = require('fs'), path = require('path'), cp = require('child_process');
const N = path.resolve(process.argv[2] || path.join(__dirname, '../node'));
const read = (p) => fs.readFileSync(path.join(N, p), 'utf8');
const src = {};
(function walk(d) { for (const e of fs.readdirSync(path.join(N, d), { withFileTypes: true })) {
  const p = d + '/' + e.name;
  if (e.isDirectory()) walk(p); else if (p.endsWith('.js')) src[p.slice(4, -3)] = p;
} })('lib');
// node.gyp, deps_files: these get ids below internal/deps/
for (const m of read('node.gyp').match(/'deps_files': \[([^]*?)\]/)[1].matchAll(/'(deps\/[^']+\.js)'/g))
  src['internal/' + m[1].slice(0, -3)] = m[1];
// Parameters: src/node_builtins.cc, LookupAndCompile
const params = (id) => id.startsWith('internal/per_context/') ? 'exports, primordials, privateSymbols, perIsolateSymbols' :
  id === 'internal/bootstrap/realm' ? 'process, getLinkedBinding, getInternalBinding, primordials' :
  /^internal\/(main|bootstrap)\//.test(id) ? 'process, require, internalBinding, primordials' :
  'exports, require, module, process, internalBinding, primordials';
// Two files: what every program loads (start.json, from process.moduleLoadList), and the rest, fetched at the first need.
const start = new Set(JSON.parse(fs.readFileSync(path.join(__dirname, 'start.json'))));
const lines = [], sizes = [];                 // [file, line at which it begins, id], for stack traces
fs.mkdirSync(path.join(__dirname, 'dist'), { recursive: true });
for (const [name, wanted] of [['core', (id) => start.has(id)], ['rest', (id) => !start.has(id)]]) {
  let out = 'Object.assign(globalThis.__library ??= {}, {\n', line = 2;
  for (const id of Object.keys(src).sort().filter(wanted)) {
    const text = `${JSON.stringify(id)}: function(${params(id)}) {${read(src[id]).replace(/^#!.*/, '')}\n},\n`;
    lines.push([name, line, id]); line += text.split('\n').length - 1; out += text;
  }
  fs.writeFileSync(path.join(__dirname, 'dist', name + '.js'), out + '});\n'); sizes.push(`${name} ${(out.length / 1e6).toFixed(1)} MB`);
}

// Command line options and their defaults, from src/node_options.cc and .h
const cc = read('src/node_options.cc'), h = read('src/node_options.h'), options = {};
for (const m of cc.matchAll(/AddOption\(\s*"((?:--?|\[)[^"]*)"([^;]*?)\);/g)) {
  const f = /&(\w+)::(\w+)/.exec(m[2]);
  let v;
  if (f) {
    const cls = h.slice(h.search(new RegExp('class ' + f[1] + '\\b[^;]*\\{')));
    const d = new RegExp('\\b(bool|std::string|std::vector<std::string>|u?int64_t|HostPort)\\s+' + f[2] + '\\b\\s*(?:=\\s*([^;]+)|\\{([^;]*)\\})?;').exec(cls);
    const t = d?.[1], i = (d?.[2] ?? d?.[3])?.trim();
    v = t === 'bool' ? i === 'true' : t === 'std::string' ? (/^"/.test(i) ? JSON.parse(i) : '') :
      t === 'std::vector<std::string>' ? [] : /int64/.test(t) ? (/^[\d *]+$/.test(i || '') ? i.split('*').reduce((a, b) => a * b, 1) : 0) : t === 'HostPort' ? { host: '127.0.0.1', port: 9229 } : undefined;
  }
  options[m[1]] = v;
  if (typeof v === 'boolean') options['--no' + m[1].slice(1)] = !v;
}
// Numbers that are the same on every Linux: asked of the Node that builds, which is an older one here.
// The builder should take them from src and deps/uv/include instead: see notes.md.
const dump = cp.execFileSync(process.execPath, ['--expose-internals', '--no-warnings', '-e', `
const { internalBinding: b } = require('internal/test/binding');
const uv = b('uv'), a = b('async_wrap'), o = b('options');
console.log(JSON.stringify({ constants: b('constants'), uv: Object.fromEntries(Object.entries(uv).filter(([, v]) => typeof v === 'number')),
 errmap: [...uv.getErrorMap()], providers: a.Providers, config: b('builtins').config, optionTypes: o.types, envSettings: o.envSettings,
 exitCodes: b('errors').exitCodes, globals: Object.getOwnPropertyNames(globalThis), perf: b('performance').constants, util: b('util').constants }))`]);
const data = JSON.parse(dump);
const [, major, minor, patch] = /MAJOR_VERSION (\d+)[^]*?MINOR_VERSION (\d+)[^]*?PATCH_VERSION (\d+)/.exec(read('src/node_version.h'));
data.version = `v${major}.${minor}.${patch}`;
data.options = options; data.lines = lines;
const sym = (macro) => [...read('src/env_properties.h').split(`#define ${macro}(V)`)[1].split('\n\n')[0].matchAll(/V\((\w+),[\s\\]*"([^"]+)"\)/g)].map((m) => [m[1], m[2]]);
data.privateSymbols = sym('PER_ISOLATE_PRIVATE_SYMBOL_PROPERTIES');
data.symbols = sym('PER_ISOLATE_SYMBOL_PROPERTIES');
fs.writeFileSync(path.join(__dirname, 'dist/data.js'), 'self.__data = ' + JSON.stringify(data) + ';\n');
console.log(Object.keys(src).length, 'files,', sizes.join(', ') + ';', Object.keys(options).length, 'options');
