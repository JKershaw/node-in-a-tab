'use strict';
// Tools whose programs are in machine code, and `node:wasi`, by which their versions for the browser run. The packages are the real ones.
const { test, js } = require('./lib.cjs');
const v = 6, time = 90000, ms = 60000;
const quiet = ['--no-audit', '--no-fund'];
const VITE = '8.4.6', ESBUILD = '0.28.2', ROLLUP = '5.2.1', LIGHTNING = '1.33.0';
const base = o => ({ 'package.json': JSON.stringify({ name: 'mine', version: '1.0.0', ...o }) });
async function works(t, cmd, args, o) { const r = await t.run(cmd, args, { ms, ...o }); if (r.code !== 0) t.fail(`${cmd} ${args.join(' ')} ended with ${r.code} and printed ${JSON.stringify(r.out.slice(0, 500))}`); return r.out; }

// A module of our own that calls the system: each function is imported, and exported again under its name.
const wasi = js`process.removeAllListeners('warning'); // Node says that it is experimental, and so do we

const { WASI } = require('wasi'), fs = require('fs');
const calls = { args_sizes_get: 2, args_get: 2, environ_sizes_get: 2, environ_get: 2, clock_time_get: 3, random_get: 2, fd_prestat_get: 2, fd_prestat_dir_name: 3, fd_write: 4, fd_read: 4, fd_close: 1, fd_seek: 4, fd_readdir: 5, fd_filestat_get: 2, path_open: 9, path_filestat_get: 5, path_unlink_file: 3, path_create_directory: 3, path_rename: 6, sched_yield: 0, proc_exit: 1 };
const BIG = { clock_time_get: [1], fd_seek: [1], fd_readdir: [3], path_open: [5, 6] }; // which arguments have 64 bits
function build() {
  const n = (x) => { const o = []; do { let b = x & 127; x >>>= 7; if (x) b |= 128; o.push(b); } while (x); return o; }, s = (t) => [...n(t.length), ...Buffer.from(t)], sec = (id, items) => { const body = [...n(items.length), ...items.flat()]; return [id, ...n(body.length), ...body]; };
  const names = Object.keys(calls), type = (k) => [0x60, ...n(calls[k]), ...Array.from({ length: calls[k] }, (_, i) => BIG[k]?.includes(i) ? 0x7e : 0x7f), ...(k === 'proc_exit' ? [0] : [1, 0x7f])];
  return new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, ...sec(1, names.map(type)), ...sec(2, names.map((k, i) => [...s('wasi_snapshot_preview1'), ...s(k), 0, ...n(i)])), ...sec(5, [[0, 2]]), ...sec(7, [[...s('memory'), 2, 0], ...names.map((k, i) => [...s(k), 0, ...n(i)])])]);
}
function begin(options) {
  const w = new WASI({ version: 'preview1', ...options }), i = new WebAssembly.Instance(new WebAssembly.Module(build()), w.getImportObject()), x = i.exports; w.initialize({ exports: { memory: x.memory } });
  const m = () => Buffer.from(x.memory.buffer), text = (at, t) => m().write(t, at);
  return { x, m, text, iov(at, ptr, len) { m().writeUInt32LE(ptr, at); m().writeUInt32LE(len, at + 4); } };
}
`;
test('wasi-arguments-and-output', { v }, async t => {
  await t.json(wasi + js`const { x, m, text, iov } = begin({ args: ['a', 'bé'], env: { ONE: '1', TWO: 'zwei' } }); const o = {};
    o.args = [x.args_sizes_get(0, 4), m().readUInt32LE(0), m().readUInt32LE(4), x.args_get(16, 100), m().toString('utf8', 100, 100 + 5)];
    o.env = [x.environ_sizes_get(0, 4), m().readUInt32LE(0), x.environ_get(16, 200), m().toString('utf8', 200, 200 + m().readUInt32LE(4))];
    o.clock = [x.clock_time_get(0, 1n, 0), Math.abs(Number(m().readBigUInt64LE(0) / 1000000n) - Date.now()) < 1000, x.clock_time_get(1, 1n, 0)]; m().fill(0, 300, 340); o.random = [x.random_get(300, 32), m().subarray(300, 332).some(Boolean), m()[332]];
    fs.writeSync(1, ''); iov(0, 100, 0); o.none = x.fd_write(1, 0, 1, 8); o.badfd = [x.fd_write(77, 0, 1, 8), x.fd_close(77)]; o.yield = x.sched_yield(); console.log(JSON.stringify(o));`,
  { args: [0, 2, 6, 0, 'a\0b\u00e9'], env: [0, 2, 0, 'ONE=1\0TWO=zwei\0'], clock: [0, true, 0], random: [0, true, 0], none: 0, badfd: [8, 8], yield: 0 }, 'a module that asks for what it was started with');
  await t.prints(wasi + js`const { x, text, iov } = begin({}); text(100, 'on the '); text(120, 'screen\n'); iov(0, 100, 7); iov(8, 120, 7); x.fd_write(1, 0, 2, 16);`, 'on the screen\n', 'fd_write to the output');
});
test('wasi-files', { v }, async t => {
  await t.files({ 'in/a.txt': 'some words', 'in/deep/b.txt': 'b', 'secret.txt': 'not yours' });
  await t.json(wasi + js`fs.symlinkSync('../secret.txt', 'in/out'); const { x, m, text, iov } = begin({ preopens: { '/here': 'in' } }); const o = {}; const R = 0x8e001ffn, L = 0x204000n; // what one may do with a file, and with a list of a folder
    o.folder = [x.fd_prestat_get(3, 0), m().readUInt32LE(4), x.fd_prestat_dir_name(3, 50, 5), m().toString('utf8', 50, 55), x.fd_prestat_get(4, 0)];
    const open = (p, flags = 0, how = R, fl = 0) => { text(400, p); const e = x.path_open(3, 1, 400, Buffer.byteLength(p), flags, how, how, fl, 8); return e ? { e } : m().readUInt32LE(8); };
    const read = (fd) => { iov(0, 1000, 500); const e = x.fd_read(fd, 0, 1, 12); return e ? { e } : m().toString('utf8', 1000, 1000 + m().readUInt32LE(12)); };
    const a = open('a.txt'); o.read = [read(a), read(a), x.fd_seek(a, 5n, 0, 16), read(a), x.fd_close(a), read(a)];
    const n = open('new.txt', 1 | 4); text(600, 'written'); iov(0, 600, 7); o.write = [x.fd_write(n, 0, 1, 12), m().readUInt32LE(12), x.fd_close(n), fs.readFileSync('in/new.txt', 'utf8')];
    o.never = [open('missing'), open('../secret.txt'), open('/etc/passwd'), open('out'), open('a.txt', 1 | 4)];
    text(400, 'a.txt'); o.stat = [x.path_filestat_get(3, 1, 400, 5, 64), m()[64 + 16], Number(m().readBigUInt64LE(64 + 32))]; text(400, 'made'); o.mkdir = [x.path_create_directory(3, 400, 4), x.path_create_directory(3, 400, 4), fs.statSync('in/made').isDirectory()];
    text(400, 'new.txt'); text(450, 'made/moved'); o.rename = [x.path_rename(3, 400, 7, 3, 450, 10), fs.existsSync('in/made/moved')]; text(400, 'made/moved'); o.unlink = [x.path_unlink_file(3, 400, 10), fs.readdirSync('in/made')];
    const d = open('.', 2, L), seen = []; let next = 0n; for (let k = 0; k < 20; k++) { x.fd_readdir(d, 2000, 60, next, 12); const used = m().readUInt32LE(12); if (used < 24) break; const len = m().readUInt32LE(2016); next = m().readBigUInt64LE(2000); if (used < 24 + len) break; seen.push(m().toString('utf8', 2024, 2024 + len) + ':' + m()[2020]); } o.list = seen.filter(s => !s.startsWith('.')).sort(); console.log(JSON.stringify(o));`,
  { folder: [0, 5, 0, '/here', 8], read: ['some words', '', 0, 'words', 0, { e: 8 }], write: [0, 7, 0, 'written'], never: [{ e: 44 }, { e: 76 }, { e: 76 }, { e: 76 }, { e: 20 }], stat: [0, 4, 10], mkdir: [0, 20, true], rename: [0, true], unlink: [0, []], list: ['a.txt:4', 'deep:3', 'made:3', 'out:7'] }, 'a module that works with files in the one folder it was given');
});
test('wasi-start-and-exit', { v }, async t => {
  // (module (import proc_exit) (memory 1) (func (export "_start") i32.const 7 call 0))
  const start = js`process.removeAllListeners('warning'); const { WASI } = require('wasi'); const b = new Uint8Array([0,97,115,109,1,0,0,0, 1,8,2,96,1,127,0,96,0,0, 2,36,1,22,...Buffer.from('wasi_snapshot_preview1'),9,...Buffer.from('proc_exit'),0,0, 3,2,1,1, 5,3,1,0,1, 7,19,2,6,...Buffer.from('_start'),0,1,6,...Buffer.from('memory'),2,0, 10,8,1,6,0,65,7,16,0,11]);
    const go = (o) => { const w = new WASI({ version: 'preview1', ...o }); return w.start(new WebAssembly.Instance(new WebAssembly.Module(b), w.getImportObject())); };`;
  await t.prints(start + js`console.log(go({}), go({ returnOnExit: true }));`, '7 7\n', 'what start gives when the module ends itself');
  const r = await t.node(start + js`go({ returnOnExit: false }); console.log('never');`); t.is(r.code, 7, 'the exit code with returnOnExit: false'); t.ok(!r.out.includes('never'), 'the program went on after proc_exit');
});

test('esbuild', { v, time }, async t => {
  await t.files({ ...base({ type: 'module' }), 'a.ts': "import { n } from './b';\nconst x: number = n;\nconsole.log(x);\n", 'b.ts': 'export const n: number = 42;\n' });
  await works(t, 'npm', ['install', 'esbuild@' + ESBUILD, ...quiet]); t.is(await works(t, 'npx', ['esbuild', '--version']), ESBUILD + '\n', 'npx esbuild --version');
  await works(t, 'npx', ['esbuild', 'a.ts', '--bundle', '--minify', '--outfile=out.js', '--log-level=error']); t.is(await works(t, 'node', ['out.js']), '42\n', 'what esbuild has bundled');
  t.is(JSON.parse(await works(t, 'node', ['--input-type=module', '-e', js`import * as e from 'esbuild'; const s = e.transformSync('let a: number = 1;', { loader: 'ts' }).code, a = (await e.transform('<b/>', { loader: 'jsx' })).code, r = await e.build({ entryPoints: ['a.ts'], bundle: true, write: false, plugins: [{ name: 'p', setup(b) { b.onLoad({ filter: /b\.ts$/ }, () => ({ contents: 'export const n = 43', loader: 'ts' })); } }] }); console.log(JSON.stringify([e.version, s, a, r.outputFiles[0].text.includes('43')])); await e.stop();`])), [ESBUILD, 'let a = 1;\n', '/* @__PURE__ */ React.createElement("b", null);\n', true], 'the calls of esbuild');
  const bad = await t.run('npx', ['esbuild', 'missing.ts'], { ms }); t.is(bad.code, 1, 'the exit code when a file is missing'); t.has(bad.out, /Could not resolve "missing\.ts"/, 'what it says then');
});
test('npm-leaves-out-machine-code-and-keeps-its-cache-out-of-the-home', { v, time }, async t => {
  // @next/swc-linux-x64-gnu alone is 143 MB, and nothing for wasm32 stands beside it. The place of esbuild's is needed
  await t.files(base({ dependencies: { next: '15.5.4', react: '19.1.1', 'react-dom': '19.1.1', esbuild: '0.25.9' } }));
  await works(t, 'npm', ['install', '--no-audit', '--no-fund', '--loglevel=error']);
  const seen = JSON.parse(await works(t, 'node', ['-p', js`const f = require('fs'), h = require('os').homedir(); JSON.stringify([f.existsSync('node_modules/next/package.json'), f.existsSync('node_modules/@next/swc-linux-x64-gnu'), f.existsSync('node_modules/@esbuild/linux-x64/package.json'), f.existsSync(h + '/.npm/_cacache'), f.existsSync('/tmp/.npm/_cacache')])`]));
  t.is(seen, [true, false, true, false, true], 'next, its machine code, the place of esbuild, a cache in the home folder, one in /tmp');
  await works(t, 'npm', ['install', 'is-odd', '--cache', 'mine', '--no-audit', '--no-fund', '--loglevel=error']);
  t.is(await works(t, 'node', ['-p', `require('fs').existsSync('mine/_cacache')`]), 'true\n', 'a cache that was named is where it was said');
});
test('tsx', { v, time }, async t => {
  await t.files({ ...base({ type: 'module' }), 'a.ts': "import { n } from './b.ts';\nenum E { One = 1 }\nconsole.log(n satisfies number, E.One);\n", 'b.ts': 'export const n: number = 42;\n' });
  await works(t, 'npm', ['install', 'tsx@4.23.16', ...quiet]); t.is(await works(t, 'npx', ['tsx', 'a.ts']), '42 1\n', 'npx tsx a.ts');
});
test('rollup-and-lightningcss', { v, time }, async t => {
  await t.files({ ...base({ type: 'module' }), 'a.js': "import { n } from './b.js';\nconsole.log(n);\n", 'b.js': 'export const n = 42;\nexport const unused = 1;\n' });
  await works(t, 'npm', ['install', 'rollup@' + ROLLUP, 'lightningcss@' + LIGHTNING, ...quiet]); await works(t, 'npx', ['rollup', 'a.js', '--file', 'out.js', '--silent']); t.is(await t.read('out.js'), 'const n = 42;\n\nconsole.log(n);\n', 'what rollup has bundled');
  t.is(await works(t, 'node', ['-e', js`import('lightningcss').then(({ transform }) => console.log(transform({ filename: 'a.css', code: Buffer.from('a { color: #ff0000; & b { margin: 0px } }'), minify: true, targets: { chrome: 90 << 16 } }).code.toString()))`]), 'a{color:red}a b{margin:0}\n', 'what lightningcss makes');
});

const app = {
  ...base({ type: 'module', scripts: { dev: 'vite', build: 'vite build' }, dependencies: { react: '19.3.1', 'react-dom': '19.3.1' }, devDependencies: { vite: VITE, '@vitejs/plugin-react': '6.4.0' } }),
  'vite.config.js': "import react from '@vitejs/plugin-react';\nexport default { plugins: [react()] };\n",
  'index.html': '<!doctype html><html><body><div id="root"></div><script type="module" src="/src/main.jsx"></script></body></html>\n',
  'src/main.jsx': "import { createRoot } from 'react-dom/client';\nimport { App } from './App.jsx';\nimport './main.css';\ncreateRoot(document.getElementById('root')).render(<App />);\n",
  'src/App.jsx': "import { useState } from 'react';\nexport function App() {\n  const [n, more] = useState(0);\n  return <button onClick={() => more(n + 1)}>first {n}</button>;\n}\n",
  'src/main.css': 'button { color: rgb(1, 2, 3); }\n',
};
test('vite-with-react', { v, time: 150000, alone: true }, async t => {
  await t.files(app); await works(t, 'npm', ['install', ...quiet]);
  const all = await t.names('node_modules/@rolldown'); t.ok(all.includes('binding-wasm32-wasi') && !all.some(n => /linux|darwin|win32/.test(n)), `rolldown should have come for wasm32 and nothing else: ${all}`);
  t.has(await works(t, 'npm', ['run', 'build']), /built in/, 'vite build'); const made = await t.names('dist/assets'); t.ok(made.some(n => n.endsWith('.js')) && made.some(n => n.endsWith('.css')), `dist/assets has ${made}`);
  const port = await t.port(), dev = await t.start('npm', ['run', 'dev', '--', '--port', String(port), '--strictPort']); await dev.until(/ready in/, 30000); const f = await t.frame((await t.opened(port)).address);
  await t.text(f, 'button', 'first 0', 'the page from vite', 30000); await f.click('button'); await t.text(f, 'button', 'first 1', 'after a click'); t.is(await f.evaluate(() => getComputedStyle(document.querySelector('button')).color), 'rgb(1, 2, 3)', 'the colour from the style sheet');
  await f.evaluate(() => { window.same = true; }); await t.files({ 'src/App.jsx': app['src/App.jsx'].replace('first', 'second') }); await t.text(f, 'button', 'second 1', 'after a change to App.jsx, with what was counted kept', 10000);
  await t.files({ 'src/main.css': 'button { color: rgb(4, 5, 6); }\n' }); await f.waitForFunction(() => getComputedStyle(document.querySelector('button')).color === 'rgb(4, 5, 6)', null, { timeout: 10000 }).catch(() => t.fail('a change to the style sheet did not show')); t.ok(await f.evaluate(() => window.same), 'the page was loaded again, and should only have changed');
});
