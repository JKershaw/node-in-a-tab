// Builds dist/ out of src/, page/ and Node's own library: npm run build
// The library is in vendor/, or in the source of Node 24.24.0 that NODE_SOURCE names. Then vendor/ is filled from there.
import * as esbuild from 'esbuild-wasm';                     // not esbuild: that is machine code, and this has to be built inside Harbour OS too
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { rules } from './rules.mjs';

const root = path.resolve(import.meta.dirname, '..'), at = (...p) => path.join(root, ...p), dist = at('dist');
const vendor = at('vendor/node');
if (process.env.NODE_SOURCE) {                               // only what we need: the library, its dependencies in JavaScript, and the licence
  const from = path.resolve(process.env.NODE_SOURCE); fs.rmSync(vendor, { recursive: true, force: true });
  const gyp = fs.readFileSync(path.join(from, 'node.gyp'), 'utf8');
  fs.cpSync(path.join(from, 'lib'), path.join(vendor, 'lib'), { recursive: true });
  for (const f of ['LICENSE', 'src/env_properties.h', 'src/node_version.h', 'deps/amaro/dist/index.js', 'deps/undici/undici.js', ...[...gyp.match(/'deps_files': \[([^]*?)\]/)[1].matchAll(/'(deps\/[^']+\.js)'/g)].map((m) => m[1])]) fs.cpSync(path.join(from, f), path.join(vendor, f));
}
const read = (p) => fs.readFileSync(path.join(vendor, p), 'utf8');
fs.rmSync(dist, { recursive: true, force: true }); fs.mkdirSync(dist, { recursive: true });

// The library, one text after the other. An index says where each begins.
const sources = {}; const walk = (d, id) => { for (const e of fs.readdirSync(path.join(vendor, d), { withFileTypes: true })) { const p = `${d}/${e.name}`; if (e.isDirectory()) walk(p, id); else if (p.endsWith('.js')) sources[id(p)] = p; } };
walk('lib', (p) => p.slice(4, -3)); walk('deps', (p) => 'internal/' + p.slice(0, -3));
// In parts: what every program loads, and the rest, which is fetched when something in it is needed
const start = new Set(JSON.parse(fs.readFileSync(at('src/start.json'), 'utf8')));
const partOf = (id) => start.has(id) ? 0 : id.startsWith('internal/deps/amaro/') ? 2 : id === 'internal/deps/undici/undici' ? 3 : 1, names = ['library-start.bin', 'library-rest.bin', 'library-types.bin', 'library-web.bin'];
const files = [], parts = names.map(() => []), length = names.map(() => 0), used = new Set(); let changed = 0;
for (const id of Object.keys(sources).sort()) {
  let text = read(sources[id]).replace(/^#!.*/, '');
  for (const r of rules) if (r.file === id || (r.only && r.only.test(text) && !/^internal\/(deps|per_context)\//.test(id))) { const next = r.change(text); if (next === text && !r.only) throw new Error(`The rule for ${id} (${r.why}) finds nothing to change. Read tools/rules.mjs again.`); if (next !== text) { text = next; used.add(r); changed++; } }
  const wide = /[^\0-\x7f]/.test(text), b = Buffer.from(text, 'utf8'), n = partOf(id); files.push([id, length[n], b.length, wide ? 1 : 0, n]); parts[n].push(b); length[n] += b.length;
}
names.forEach((n, i) => fs.writeFileSync(path.join(dist, n), Buffer.concat(parts[i])));
for (const id of start) if (!sources[id]) throw new Error(`src/start.json names ${id}, which isn't in the library`);

// Numbers and names: from the real Node (tools/ask-node.cjs), and the symbols from its headers
const data = JSON.parse(fs.readFileSync(at('src/from-node.json'), 'utf8'), (k, v) => v === 'Infinity' ? Infinity : v);
const [, major, minor, patch] = /MAJOR_VERSION (\d+)[^]*?MINOR_VERSION (\d+)[^]*?PATCH_VERSION (\d+)/.exec(read('src/node_version.h')); data.version = `v${major}.${minor}.${patch}`;
if (data.versions.node !== `${major}.${minor}.${patch}`) throw new Error(`src/from-node.json is from Node ${data.versions.node}, and the library from ${data.version}`);
const missing = data.builtinIds.filter((id) => !sources[id] && !id.startsWith('internal/deps/v8/tools/'));      // those are only for --prof-process
if (missing.length) throw new Error(`vendor/node is not whole, ${missing.join(', ')} is missing. Build with NODE_SOURCE=the source of Node ${data.versions.node}.`);
data.symbols = [...read('src/env_properties.h').split('#define PER_ISOLATE_SYMBOL_PROPERTIES(V)')[1].split('\n\n')[0].matchAll(/V\((\w+),[\s\\]*"([^"]+)"\)/g)].map((m) => [m[1], m[2]]);
// The HTTP parser is llhttp, which undici has inside as WebAssembly. The other one there needs SIMD and does the same
const parser = [...read('deps/undici/undici.js').matchAll(/"(AGFzbQ[A-Za-z0-9+/=]+)"/g)].map((m) => Buffer.from(m[1], 'base64')).find((b) => WebAssembly.validate(b) && WebAssembly.Module.exports(new WebAssembly.Module(b)).some((x) => x.name === 'llhttp_execute'));
if (!parser) throw new Error('undici has no llhttp inside any more. Look at how http_parser gets it in tools/build.mjs.');
names.push('http-parser.wasm'); length.push(parser.length); fs.writeFileSync(path.join(dist, 'http-parser.wasm'), parser);
const brotli = fs.readFileSync(at('vendor/brotli/brotli.wasm')); names.push('brotli.wasm'); length.push(brotli.length); fs.writeFileSync(path.join(dist, 'brotli.wasm'), brotli);
const ssl = fs.readFileSync(at('vendor/openssl/openssl.wasm')); names.push('openssl.wasm'); length.push(ssl.length); fs.writeFileSync(path.join(dist, 'openssl.wasm'), ssl);
// What runs at the start of every page of a program, in one line
const pageScript = await esbuild.build({ entryPoints: [at('src/frame/script.js')], bundle: true, write: false, format: 'iife', globalName: 'start', minify: true, target: 'chrome140', charset: 'ascii', supported: { 'template-literal': false } });
data.pageScript = `function(given){${pageScript.outputFiles[0].text.trim().replace(/;$/, '')};start.default(given)}`; if (data.pageScript.includes('\n') || /<\/script|<!--/i.test(data.pageScript)) throw new Error('src/frame/script.js has to fit into one line of HTML');
data.files = files; data.parts = names.map((name, i) => ({ name, size: length[i] }));
fs.writeFileSync(path.join(dist, 'data.json'), JSON.stringify(data, (k, v) => v === Infinity ? '1e999' : v).replace(/"1e999"/g, '1e999'));

await esbuild.build({ entryPoints: { 'node-in-a-tab': at('src/index.js') }, bundle: true, format: 'esm', outdir: dist, target: 'chrome140', legalComments: 'eof', loader: { '.wasm': 'binary' } });
await esbuild.build({ entryPoints: { kernel: at('src/kernel.js'), program: at('src/program.js') }, bundle: true, format: 'iife', outdir: dist, target: 'chrome140', legalComments: 'eof', keepNames: false });
// The small page and the service worker for the addresses of the ports
fs.mkdirSync(path.join(dist, 'pages')); const small = async (f) => (await esbuild.build({ entryPoints: [at('src/frame', f)], bundle: true, write: false, format: 'iife', minify: true, target: 'chrome140' })).outputFiles[0].text;
fs.writeFileSync(path.join(dist, 'pages/node-in-a-tab.sw.js'), await small('worker.js')); const frame = await small('page.js'); fs.writeFileSync(path.join(dist, 'pages/node-in-a-tab.html'), fs.readFileSync(at('src/frame/page.html'), 'utf8').replace('/*script*/', () => frame));
// npm, the one that Node 24.24.0 brings, and pnpm and yarn, as the registry gives them. They are kept in vendor/, and examined each time
const PACKAGES = [
  ['npm', '11.21.3', 'sha512-5Cf+jE+XctbhH/zjOOqXC+ity7eec/Tkk4Ql38tf6w+1htp2wYPHmE4c1R1Es3DY227Ac14+SLrlYJwkBicbTg=='],
  ['pnpm', '10.34.10', 'sha512-0/VP2B0ZRYbSINWus5ieYnqjzQrYomFiuuKkpuCkF41emQVtjTP2MDSwYz2pQsf1n4Q7q6Nxapg3qCbJqqAeSg=='],
  ['yarn', '1.22.22', 'sha512-prL3kGtyG7o9Z9Sv8IPfBNrWTDmXB4Qbes8A9rEzt6wkJV8mUvoirjU0Mp3GGAU06Y0XQyA3/2/RQFVuK7MTfg=='],
];
fs.copyFileSync(at('vendor/python-3.13.1.tgz'), path.join(dist, 'python.tgz'));      // vendor/python has what it was made with
for (const [name, version, integrity] of PACKAGES) {
  const archive = at(`vendor/${name}-${version}.tgz`), sum = () => 'sha512-' + createHash('sha512').update(fs.readFileSync(archive)).digest('base64');
  if (!fs.existsSync(archive) || sum() !== integrity) { fs.mkdirSync(at('vendor'), { recursive: true }); execFileSync('npm', ['pack', `${name}@${version}`, '--pack-destination', at('vendor'), '--silent'], { cwd: at('vendor'), stdio: ['ignore', 'ignore', 'inherit'] }); if (sum() !== integrity) throw new Error(`${name} ${version} from the registry isn't what it should be`); }
  fs.copyFileSync(archive, path.join(dist, `${name}.tgz`));
}
// The page for trying
await esbuild.build({ entryPoints: { try: at('page/try.js'), 'try-style': at('page/try.css') }, bundle: true, format: 'esm', outdir: dist, target: 'chrome140', external: ['./node-in-a-tab.js'], loader: { '.woff2': 'dataurl' } });
fs.copyFileSync(at('page/index.html'), path.join(dist, 'index.html'));
fs.copyFileSync(path.join(vendor, 'LICENSE'), path.join(dist, 'LICENSE-node'));
fs.writeFileSync(path.join(dist, 'LICENSES.txt'), ['@noble/hashes', 'cjs-module-lexer', 'pako', '@xterm/xterm', '@xterm/addon-fit'].map((p) => { const d = at('node_modules', p), f = fs.readdirSync(d).find((x) => /^licen[sc]e/i.test(x)); return `${p}\n\n${fs.readFileSync(path.join(d, f), 'utf8')}`; }).concat(`Brotli\n\n${fs.readFileSync(at('vendor/brotli/LICENSE'), 'utf8')}`, `CPython\n\n${fs.readFileSync(at('vendor/python/LICENSE'), 'utf8')}`, `OpenSSL\n\n${fs.readFileSync(at('vendor/openssl/LICENSE'), 'utf8')}`).join('\n\n----\n\n'));
const size = (f) => (fs.statSync(path.join(dist, f)).size / 1e6).toFixed(2) + ' MB';
console.log(`dist: ${files.length} files of Node's library (${names.slice(0, 4).map((n) => size(n)).join(' + ')}), ${changed} of them changed by the ${used.size} rules; program.js ${size('program.js')}, kernel.js ${size('kernel.js')}`);

// How quick the files are, in every build: the same code as in a tab, here without one. npm run measure does it in a real tab.
const { createMemory } = await import('../src/memory.js'), { makeSystem } = await import('../src/files.js'), sys = makeSystem(createMemory(), 0, 1, () => {}); sys.format();
const name = '/home/me/p/node_modules/x/lib/i.js', b = new Uint8Array(2000).fill(65); sys.mkdirs('/home/me/p/node_modules/x/lib'); sys.writeFile(name, b);
const time = (f) => { for (let i = 0; i < 3000; i++) f(i); const t = performance.now(); for (let i = 3000; i < 13000; i++) f(i); return (performance.now() - t) / 10000; };
const slow = [['reading 2 KB', () => sys.readFile(name), 0.05], ['stat', () => sys.stat(name), 0.01], ['creating a file', (i) => sys.writeFile('/tmp/' + i, b.subarray(0, 100)), 0.1]].map(([what, f, limit]) => { const ms = time(f); console.log(`files: ${what} ${ms.toFixed(4)} ms, wanted less than ${limit}`); return ms > limit; });
if (slow.includes(true)) { console.error('The files are slower than files.md wants.'); process.exitCode = 1; }
