'use strict';
const { test, js, plain, own } = require('./lib.cjs');
const v = 1;

test('hello', { v }, async t => { await t.prints(`console.log('hello', 1, { a: [1, 2] })`, 'hello 1 { a: [ 1, 2 ] }\n', 'console.log'); });
test('arguments-and-folder', { v }, async t => {
  await t.json(`console.log(JSON.stringify({ argv: process.argv.slice(1), cwd: process.cwd(), dir: __dirname, file: __filename, main: require.main === module }))`,
    { argv: [t.dir + '/main.js', 'a b', '', '--x=é'], cwd: t.dir, dir: t.dir, file: t.dir + '/main.js', main: true }, 'what a program is told', { args: ['a b', '', '--x=é'] });
});
test('environment', { v }, async t => {
  const r = await t.json(`const e = process.env; console.log(JSON.stringify({ MINE: e.MINE, HOME: e.HOME, USER: e.USER, path: !!e.PATH, term: !!e.TERM, lang: !!e.LANG, none: e.NOT_THERE === undefined, home: require('os').homedir() }))`,
    { MINE: 'yes = "1"', path: true, term: true, lang: true, none: true }, 'the environment', { env: { MINE: 'yes = "1"' } });
  t.has(r.HOME ?? '', /^\/home\/[^/]+$/, 'HOME'); t.is(r.home, r.HOME, 'os.homedir()'); t.ok(r.USER, 'USER is not set');
});
test('home-is-the-default-folder', { v }, async t => {
  const id = await t.call('start', { command: 'node', args: ['-p', 'process.cwd() + " " + process.env.HOME'] }), r = await t.call('end', id, 6000);
  const [a, b] = r.out.trim().split(' '); t.has(a, /^\/home\/[^/]+$/, 'the folder of a program without `folder`'); t.is(a, b, 'the folder against HOME');
});
test('is-node-24-on-linux', { v }, async t => {
  const r = await t.json(`console.log(JSON.stringify({ major: process.versions.node.split('.')[0], v: process.version, platform: process.platform, uid: process.getuid(), title: typeof process.pid, eol: require('os').EOL, type: require('os').type(), release: process.release.name }))`,
    { major: '24', platform: 'linux', uid: 1000, title: 'number', eol: '\n', type: 'Linux', release: 'node' }, 'what the program sees'); t.has(r.v, /^v24\./, 'process.version');
});
test('eval-and-print', { v }, async t => {
  t.is(await t.run('node', ['-p', '[1,2].map(x => x * 2)']), { code: 0, out: '[ 2, 4 ]\n' }, 'node -p');
  t.is(await t.run('node', ['-e', 'console.log(require("path").basename("/a/b.js"), process.argv.slice(1))', 'x']), { code: 0, out: "b.js [ 'x' ]\n" }, 'node -e');
  t.has((await t.run('node', ['--version'])).out, /^v24\.\d+\.\d+\n$/, 'node --version');
});
test('every-module-loads', { v }, async t => {
  await t.prints(js`const m = require('module').builtinModules.filter(x => !x.startsWith('_')); process.removeAllListeners('warning'); process.on('warning', () => {});
const bad = []; for (const n of m) try { require(n); } catch (e) { bad.push(n + ' ' + e.message); }
for (const n of ['node:sqlite', 'node:test', 'node:sea', 'node:test/reporters']) try { require(n); } catch (e) { bad.push(n + ' ' + e.message); }
console.log(m.length > 50, bad.join())`, 'true \n', 'loading each of Node\'s own modules, which may only fail when used');
});

// Exit codes
const codes = {
  'exit-code-given': [`process.exit(7)`, 7], 'exit-code-set': [`process.exitCode = 3; setTimeout(() => {}, 10)`, 3], 'exit-code-over-255': ['process.exit(256 + 5)', 5],
  'exit-code-from-exit-handler': [`process.on('exit', c => { process.exitCode = c + 40 }); process.exitCode = 2`, 42],
  'exit-code-of-throw': [`throw new Error('x')`, 1], 'exit-code-of-rejection': [`Promise.reject(new Error('x')); setTimeout(() => {}, 500)`, 1], 'exit-code-of-syntax-error': ['let a = ;', 1],
  'exit-code-of-throw-in-handler': [`process.on('uncaughtException', () => { throw new Error('y') }); throw new Error('x')`, 7],
  'exit-code-of-abandoned-await': ['await new Promise(() => {})', 13, 'main.mjs'],
};
for (const [n, [code, want, as]] of Object.entries(codes)) test(n, { v }, async t => { const r = await t.node(code, { as }); t.is(r.code, want, `the exit code of ${code}`); });
test('exit-code-of-missing-file', { v }, async t => { const r = await t.run('node', ['nothing.js']); t.is(r.code, 1, 'the exit code of node nothing.js'); t.has(r.out, `Error: Cannot find module '${t.dir}/nothing.js'`, 'the message'); });

test('exit-in-the-middle', { v }, async t => {
  await t.files({ 'main.js': `const fs = require('fs'); process.on('exit', c => { console.log('exit', c); setTimeout(() => console.log('never'), 0); Promise.resolve().then(() => console.log('never')) });
setTimeout(() => console.log('never'), 0); process.nextTick(() => console.log('never'));
function f() { try { console.log('before'); process.exit(4); console.log('never') } finally { console.log('never'); fs.writeFileSync('never', '') } } f(); console.log('never')` });
  t.is(await t.run('node', ['main.js']), { code: 4, out: 'before\nexit 4\n' }, 'process.exit in a function'); t.is(await t.names(), ['main.js'], 'the files afterwards');
});
test('exit-loses-no-output', { v }, async t => { const r = await t.node(`process.stdout.write('a'.repeat(6e4) + 'END'); process.exit(2)`); t.is([r.out.length, r.out.slice(-3), r.code], [60003, 'END', 2], '60 KB written just before process.exit');
  const q = await t.node(`process.stdout.write('a'.repeat(3e6) + 'END'); process.exitCode = 2`); t.is([q.out.length, q.out.slice(-3), q.code], [3000003, 'END', 2], 'three megabytes written just before the end'); });
test('exit-in-a-promise', { v }, async t => { t.is(await t.node(`(async () => { await null; console.log('a'); setImmediate(() => console.log('never')); process.exit(9); })(); setInterval(() => {}, 1000)`), { code: 9, out: 'a\n' }, 'process.exit after an await'); });
test('ends-when-nothing-is-left', { v }, async t => {
  await t.prints(`let n = 0; process.on('beforeExit', c => { console.log('beforeExit', c); if (n++ < 2) setTimeout(() => console.log('more', n), 5) }); process.on('exit', c => console.log('exit', c));
setInterval(() => {}, 1e6).unref(); setTimeout(() => {}, 1e6).unref(); new Promise(() => {}); const i = setInterval(() => { clearInterval(i); console.log('tick') }, 5)`,
    'tick\nbeforeExit 0\nmore 1\nbeforeExit 0\nmore 2\nbeforeExit 0\nexit 0\n', 'beforeExit and exit');
});
test('waits-for-what-is-left', { v }, async t => {
  await t.prints(`const fs = require('fs'), { exec } = require('child_process'); fs.promises.readFile(__filename).then(() => fs.readFile(__filename, () => import('./late.mjs').then(() => exec('echo child', (e, out) => { console.log(out.trim()); fs.promises.readdir('.').then(() => console.log('list')) }))))`,
    'late\nchild\nlist\n', 'a program with only files, modules or children still to come', { files: { 'late.mjs': `import fs from 'fs/promises'; await fs.stat('.'); console.log('late')` } });
});

// Order
test('order-main', { v }, async t => {
  await t.prints(`setTimeout(() => console.log('timeout 0'), 0); setTimeout(() => console.log('timeout 30'), 30); setTimeout(() => console.log('timeout 10'), 10);
Promise.resolve().then(() => { console.log('promise 1'); process.nextTick(() => console.log('tick from promise')) }).then(() => console.log('promise 2'));
queueMicrotask(() => console.log('microtask')); process.nextTick(() => { console.log('tick 1'); Promise.resolve().then(() => console.log('promise from tick')); process.nextTick(() => console.log('tick from tick')) }); process.nextTick(() => console.log('tick 2'));
(async () => { console.log('async start'); await null; console.log('after await') })(); console.log('end of main')`,
    ['async start', 'end of main', 'tick 1', 'tick 2', 'tick from tick', 'promise 1', 'microtask', 'after await', 'promise from tick', 'promise 2', 'tick from promise', 'timeout 0', 'timeout 10', 'timeout 30', ''].join('\n'), 'the order of nextTick, promises and timers');
});
test('order-in-callbacks', { v }, async t => {
  await t.prints(`const l = (...a) => console.log(...a); require('fs').readFile(__filename, () => { l('file'); setTimeout(() => l('timeout'), 0); setImmediate(() => { l('immediate 1'); process.nextTick(() => l('tick in immediate')); Promise.resolve().then(() => l('promise in immediate')); }); setImmediate(() => l('immediate 2')); process.nextTick(() => l('tick')); Promise.resolve().then(() => l('promise')) })`,
    ['file', 'tick', 'promise', 'immediate 1', 'tick in immediate', 'promise in immediate', 'immediate 2', 'timeout', ''].join('\n'), 'the order after reading a file: setImmediate comes before setTimeout 0');
});
test('order-between-timers', { v }, async t => {
  await t.prints(`const l = console.log; setTimeout(() => { l('a'); process.nextTick(() => l('a tick')); Promise.resolve().then(() => l('a promise')) }, 5); setTimeout(() => l('b'), 5); setTimeout(() => l('c'), 5); setTimeout(() => l('early'), 1); const s = Date.now(); while (Date.now() - s < 20);`,
    'early\na\na tick\na promise\nb\nc\n', 'nextTick and promises run between two timers of the same time');
});
test('order-in-a-module', { v }, async t => {
  await t.prints(`process.nextTick(() => console.log('tick')); Promise.resolve().then(() => console.log('promise')); setImmediate(() => console.log('immediate')); console.log('main'); await null; console.log('after await')`,
    'main\npromise\nafter await\ntick\nimmediate\n', 'in a file with import, promises come before nextTick', { as: 'main.mjs' });
});
test('order-of-awaits', { v }, async t => {
  await t.prints(`const l = console.log; const th = { then(f) { l('then'); f() } }; async function a() { l(1); await b(); l(2); await th; l(3); try { await Promise.reject(4) } catch (e) { l(e) } finally { l(5) } return 6 } async function b() { l('b'); return Promise.resolve() }
a().then(l); Promise.resolve().then(() => l('p1')).then(() => l('p2')).then(() => l('p3')).then(() => l('p4')).then(() => l('p5')).then(() => l('p6')); (async () => { for await (const x of [1, Promise.resolve(2)]) l('for', x) })()`,
    ['1', 'b', 'p1', 'p2', 'for 1', '2', 'p3', 'then', 'p4', 'for 2', '3', 'p5', '4', '5', 'p6', '6', ''].join('\n'), 'the turns an await takes');
});
test('timers', { v }, async t => {
  await t.json(`(async () => { const { setTimeout: sleep } = require('timers/promises'), s = performance.now(); await sleep(60); const d = performance.now() - s; let n = 0, k = 0; await new Promise(ok => { const i = setInterval(() => { if (++n === 3) { clearInterval(i); ok() } }, 5) }); const x = setTimeout(() => k++, 5); clearTimeout(x); const y = setTimeout(() => k += 10, 20); setTimeout(() => y.refresh(), 10);
await sleep(80); const c = new AbortController; setTimeout(() => c.abort(), 5); const e = await sleep(5000, 0, { signal: c.signal }).catch(e => e.code); console.log(JSON.stringify({ late: d >= 59 && d < 1000, n, k, e, ref: x.hasRef() })) })()`, { late: true, n: 3, k: 10, e: 'ABORT_ERR' }, 'timers');
});

// AsyncLocalStorage
test('async-local-storage', { v }, async t => {
  await t.json(`const { AsyncLocalStorage } = require('async_hooks'), fs = require('fs'), a = new AsyncLocalStorage, r = {}; const wait = ms => new Promise(f => setTimeout(f, ms));
async function deep() { await null; await wait(2); return a.getStore() }
async function* gen() { for (let i = 0; i < 2; i++) { await wait(1); yield a.getStore() } }
const one = n => a.run(n, async () => { const o = [a.getStore()]; await wait(n); o.push(a.getStore()); o.push(await deep()); for await (const x of gen()) o.push(x); await a.run('in' + n, async () => { await null; o.push(a.getStore()) }); o.push(a.getStore());
try { await Promise.reject(1) } catch { o.push(a.getStore()) } o.push(await new Promise(f => fs.stat('.', () => f(a.getStore())))); o.push(await new Promise(f => process.nextTick(() => setImmediate(() => f(a.getStore()))))); o.push(await Promise.all([1, 2].map(async () => { await wait(1); return a.getStore() }))); o.push(await fs.promises.stat('.').then(() => a.getStore())); return o });
Promise.all([one(6), one(3)]).then(([x, y]) => console.log(JSON.stringify({ x, y, out: String(a.getStore()) })))`,
    { x: [6, 6, 6, 6, 6, 'in6', 6, 6, 6, 6, [6, 6], 6], y: [3, 3, 3, 3, 3, 'in3', 3, 3, 3, 3, [3, 3], 3], out: 'undefined' }, 'AsyncLocalStorage over await');
});
test('async-local-storage-in-a-module', { v }, async t => {
  await t.prints(js`import { AsyncLocalStorage } from 'node:async_hooks'; import { setTimeout as sleep } from 'node:timers/promises'; const a = new AsyncLocalStorage(); a.enterWith('top'); await sleep(2); console.log(a.getStore()); const f = async x => { await sleep(1); return x + ' ' + a.getStore() }; console.log(await a.run('in', () => f(1)), await a.exit(() => f(2)), a.getStore()); const b = a.run('bound', () => AsyncLocalStorage.snapshot()); await null; console.log(b(() => a.getStore()))`,
    'top\n1 in 2 undefined top\nbound\n', 'AsyncLocalStorage over a top-level await', { as: 'main.mjs' });
});

// Errors, word for word
const errors = {
  'error-thrown': ['function deep(x) {\n  if (x) throw new TypeError(\'no \' + x);\n}\n\nclass A { go() { deep(\'way\') } }\nnew A().go();\n', D => `${D}/main.js:2
  if (x) throw new TypeError('no ' + x);
         ^

TypeError: no way
    at deep (${D}/main.js:2:16)
    at A.go (${D}/main.js:5:18)
    at Object.<anonymous> (${D}/main.js:6:9)

Node.js v24
`],
  'error-on-the-first-line': [`null.x`, D => `${D}/main.js:1
null.x
     ^

TypeError: Cannot read properties of null (reading 'x')
    at Object.<anonymous> (${D}/main.js:1:6)

Node.js v24
`],
  'error-in-a-timer': [`// one\nsetTimeout(function later() {\n    missing();\n}, 1);`, D => `${D}/main.js:3
    missing();
    ^

ReferenceError: missing is not defined
    at Timeout.later [as _onTimeout] (${D}/main.js:3:5)

Node.js v24
`],
  'error-after-an-await': [`const wait = () => new Promise(f => setTimeout(f, 1));\nasync function inner() {\n  await wait(); await null; throw new RangeError('late');\n}\nasync function outer() {\n  const x = 1; await inner();\n}\nouter();`, D => `${D}/main.js:3
  await wait(); await null; throw new RangeError('late');
                                  ^

RangeError: late
    at inner (${D}/main.js:3:35)
    at async outer (${D}/main.js:6:16)

Node.js v24
`],
  'error-with-cause-and-more': [`const e = new Error('top', { cause: new Error('below') });\ne.code = 'E_MINE'; e.list = [1];\nthrow e;`, D => `${D}/main.js:3
throw e;
^

Error: top
    at Object.<anonymous> (${D}/main.js:1:11)
  code: 'E_MINE',
  list: [ 1 ],
  [cause]: Error: below
      at Object.<anonymous> (${D}/main.js:1:37)
}

Node.js v24
`],
  'error-that-is-no-error': [`throw 'just text'`, D => `
${D}/main.js:1
throw 'just text'
^
just text
(Use \`node --trace-uncaught ...\` to show where the exception was thrown)

Node.js v24
`],
  'error-rejected-without-error': [`Promise.reject({ a: 1 })`, D => `node:internal/process/promises
      new UnhandledPromiseRejection(reason);
      ^

UnhandledPromiseRejection: This error originated either by throwing inside of an async function without a catch block, or by rejecting a promise which was not handled with .catch(). The promise rejected with the reason "#<Object>".
  code: 'ERR_UNHANDLED_REJECTION'
}

Node.js v24
`],
  'error-of-syntax': [`const a = 1;\n  let b = a +* 2;\n`, D => `${D}/main.js:2
  let b = a +* 2;
             ^

SyntaxError: Unexpected token '*'

Node.js v24
`],
  'error-in-a-module': [`import fs from 'node:fs';\n\nexport const x = fs.nothing();\n`, D => `file://${D}/main.mjs:3
export const x = fs.nothing();
                    ^

TypeError: fs.nothing is not a function
    at file://${D}/main.mjs:3:21

Node.js v24
`, 'main.mjs'],
  'error-from-files': [`require('fs').readFileSync('none.txt')`, D => `node:fs
  return binding.open(
                 ^

Error: ENOENT: no such file or directory, open 'none.txt'
    at Object.<anonymous> (${D}/main.js:1:15)
  errno: -2,
  code: 'ENOENT',
  syscall: 'open',
  path: 'none.txt'
}

Node.js v24
`],
};
for (const [n, [code, want, as]] of Object.entries(errors)) test(n, { v }, async t => { const r = await t.node(code, { as }); t.is(own(r.out), want(t.dir), 'what the program prints when it fails'); t.is(r.code, 1, 'the exit code'); });
test('error-with-the-frames-of-node', { v }, async t => {
  const r = await t.node(`\nfunction f() { throw new Error('all of it') }\nf()`);
  // A newer V8 calls one of Node's own functions by another name.
  t.is(plain(r.out).replace('Module._extensions..js', 'Object..js'), `${t.dir}/main.js:2
function f() { throw new Error('all of it') }
               ^

Error: all of it
    at f (${t.dir}/main.js:2:22)
    at Object.<anonymous> (${t.dir}/main.js:3:1)
    at Module._compile (node:internal/modules/cjs/loader)
    at Object..js (node:internal/modules/cjs/loader)
    at Module.load (node:internal/modules/cjs/loader)
    at Module._load (node:internal/modules/cjs/loader)
    at wrapModuleLoad (node:internal/modules/cjs/loader)
    at Module.executeUserEntryPoint [as runMain] (node:internal/modules/run_main)
    at node:internal/main/run_main_module

Node.js v24
`, 'the whole output with the frames inside Node (without their line numbers)');
});
test('error-of-missing-module', { v }, async t => {
  const r = await t.node(`require('./a')`, { files: { 'a.js': `\n  require('not-there')` } });
  t.is(own(r.out), `node:internal/modules/cjs/loader
  throw err;
  ^

Error: Cannot find module 'not-there'
Require stack:
- ${t.dir}/a.js
- ${t.dir}/main.js
    at Object.<anonymous> (${t.dir}/a.js:2:3)
  code: 'MODULE_NOT_FOUND',
  requireStack: [
    '${t.dir}/a.js',
    '${t.dir}/main.js'
  ]
}

Node.js v24
`, 'what is printed for a module that is not there');
});
test('error-of-missing-import', { v }, async t => {
  await t.files({ 'main.mjs': `import './none.mjs'`, 'two.mjs': `import x from 'not-there'`, 'three.mjs': `import { nix } from './four.mjs'`, 'four.mjs': 'export let a', 'five.js': `import fs from 'fs'; console.log(typeof fs.statSync, typeof require)` });
  t.has(own((await t.run('node', ['main.mjs'])).out), `Error [ERR_MODULE_NOT_FOUND]: Cannot find module '${t.dir}/none.mjs' imported from ${t.dir}/main.mjs\n`, 'import of a file that is not there');
  t.has(own((await t.run('node', ['two.mjs'])).out), `Error [ERR_MODULE_NOT_FOUND]: Cannot find package 'not-there' imported from ${t.dir}/two.mjs\n`, 'import of a package that is not there');
  t.has(own((await t.run('node', ['three.mjs'])).out), `file://${t.dir}/three.mjs:1\nimport { nix } from './four.mjs'\n         ^^^\nSyntaxError: The requested module './four.mjs' does not provide an export named 'nix'\n`, 'import of a name that is not there');
  t.is(await t.run('node', ['five.js']), { code: 0, out: 'function undefined\n' }, 'a .js file with import and no package.json');
});
test('uncaught-exception-handler', { v }, async t => {
  await t.prints(`process.on('uncaughtException', (e, from) => console.log(e.message, from)); process.on('unhandledRejection', e => console.log('rejected', e.message)); setTimeout(() => console.log('goes on'), 20); Promise.reject(new Error('p')); setTimeout(() => { throw new Error('t') }, 1); throw new Error('m')`,
    'm uncaughtException\nrejected p\nt uncaughtException\ngoes on\n', 'a program that catches everything');
});
test('warnings', { v }, async t => { const r = await t.node(`process.emitWarning('careful', 'MyWarning', 'M1')`); t.is(plain(r.out), "(node:PID) [M1] MyWarning: careful\n(Use `node --trace-warnings ...` to show where the warning was created)\n", 'process.emitWarning'); });
test('stack-in-a-program', { v }, async t => {
  await t.json(`const f = async () => { await null; return new Error('x').stack.split('\\n')[1].trim() };
f().then(s => { let c; Error.prepareStackTrace = (e, s) => s[0]; const x = new Error().stack; Error.prepareStackTrace = undefined; console.log(JSON.stringify({ s, file: x.getFileName(), line: x.getLineNumber() })) })`,
    { s: `at f (${t.dir}/main.js:1:44)`, file: t.dir + '/main.js', line: 2 }, 'lines in error.stack');
});

// The library
test('hashes-and-random', { v }, async t => {
  await t.json(`const c = require('crypto'); const h = (a, e = 'hex') => c.createHash(a).update('héllo ').update(Buffer.from('world')).digest(e); const r = c.randomBytes(1e5); console.log(JSON.stringify({ sha1: h('sha1'), md5: h('md5'), sha256: h('sha256', 'base64'), sha384: h('sha384'), sha512: h('sha512').slice(0, 20), hmac: ['md5', 'sha1', 'sha256', 'sha384', 'sha512'].map(a => c.createHmac(a, 'key').update('The quick brown fox jumps over ').update('the lazy dog').digest('hex').slice(0, 16)), long: c.createHmac('sha256', Buffer.alloc(200, 1)).update('x').digest('base64'), bytes: r.length, spread: new Set(r).size, uuid: /^[0-9a-f]{8}-[0-9a-f]{4}-4/.test(c.randomUUID()), int: c.randomInt(5) < 5 }))`,
    Object.assign({ bytes: 100000, spread: 256, uuid: true, int: true }, (c => { const h = (a, e = 'hex') => c.createHash(a).update('héllo world').digest(e); return { sha1: h('sha1'), md5: h('md5'), sha256: h('sha256', 'base64'), sha384: h('sha384'), sha512: h('sha512').slice(0, 20), hmac: ['80070713463e7749', 'de7c9b85b8b78aa6', 'f7bc83f430538424', 'd7f4727e2c0b39ae', 'b42af09057bac1e2'], long: c.createHmac('sha256', Buffer.alloc(200, 1)).update('x').digest('base64') }; })(require('crypto'))), 'crypto');
});
test('buffers-and-text', { v }, async t => {
  await t.json(js`const b = Buffer.from('zß水🍌'); const d = new (require('string_decoder').StringDecoder)('utf8'); const w = Buffer.alloc(12); w.writeUInt32BE(0xdeadbeef, 0); w.writeDoubleLE(1.5, 4);
console.log(JSON.stringify({ hex: b.toString('hex'), b64: b.toString('base64url'), len: Buffer.byteLength('水'), parts: [...b].map(x => d.write(Buffer.from([x]))).join('|'), w: w.toString('hex'), i: b.indexOf('水'), cmp: Buffer.compare(Buffer.from('a'), Buffer.from('b')), l1: Buffer.from('é', 'latin1').toString('hex'), u16: Buffer.from('ab', 'utf16le').toString('hex'), bad: Buffer.from([0xff, 65]).toString(), td: new TextDecoder('utf-16le').decode(new Uint8Array([65, 0])), url: new URL('../x?q=ü#h', 'http://EXAMPLE.com:80/a/b/').href, f: require('url').fileURLToPath('file:///a%20b'), sc: structuredClone(new Map([[1, { a: 2 }]])).get(1).a }))`,
    { hex: '7ac39fe6b0b4f09f8d8c', b64: 'esOf5rC08J-NjA', len: 3, parts: 'z||ß|||水||||🍌', w: 'deadbeef000000000000f83f', i: 3, cmp: -1, l1: 'e9', u16: '61006200', bad: '\ufffdA', td: 'A', url: 'http://example.com/a/x?q=%C3%BC#h', f: '/a b', sc: 2 }, 'Buffer, text and addresses');
});
test('streams', { v }, async t => {
  await t.prints(`const { pipeline, Transform, Readable } = require('stream'), fs = require('fs');
(async () => { fs.writeFileSync('big', Buffer.alloc(3e6, 'abc\\n')); let n = 0; await require('stream/promises').pipeline(fs.createReadStream('big'), new Transform({ transform(c, e, f) { n += c.length; f(null, c) } }), fs.createWriteStream('copy')); console.log(n, fs.readFileSync('big').equals(fs.readFileSync('copy')));
let s = ''; for await (const c of fs.createReadStream('big', { start: 1, end: 5, encoding: 'utf8' })) s += c; console.log(JSON.stringify(s)); console.log(await Readable.from([1, 2, 3]).map(x => x * 2).toArray());
pipeline(fs.createReadStream('none'), fs.createWriteStream('x'), e => console.log(e.code)); let l = 0; for await (const x of require('readline').createInterface({ input: fs.createReadStream('big') })) l++; console.log(l) })()`,
    '3000000 true\n"bc\\nab"\n[ 2, 4, 6 ]\nENOENT\n750000\n', 'streams with files');
});
test('inspect', { v }, async t => {
  await t.prints(`class P { #x = 1; y = new Map([['k', new Set([1n])]]); get z() { return 1 } } const c = { p: new P }; c.self = c; console.log(c); console.log('%s is %d and %j %o', 'a', '42', { b: 1 }, [1]); console.log([undefined, null, -0, 'it\\'s', Symbol('s'), function f() {}, class Q {}, new Date(0), /x/g, [ , 1], Buffer.from('hi')]); console.table([{ a: 1, b: 'x' }]); console.group('g'); console.log('in\\nside'); console.groupEnd(); console.log('out')`,
    `<ref *1> { p: P { y: Map(1) { 'k' => [Set] } }, self: [Circular *1] }
a is 42 and {"b":1} [ 1, [length]: 1 ]
[
  undefined,
  null,
  -0,
  "it's",
  Symbol(s),
  [Function: f],
  [class Q],
  1970-01-01T00:00:00.000Z,
  /x/g,
  [ <1 empty item>, 1 ],
  <Buffer 68 69>
]
┌─────────┬───┬─────┐
│ (index) │ a │ b   │
├─────────┼───┼─────┤
│ 0       │ 1 │ 'x' │
└─────────┴───┴─────┘
g
  in
  side
out
`, 'console.log of many things');
});

// What comes later, or never: works as in Node, or fails by name. Never anything else.
const later = {
  'later-zlib': [`try { const z = require('zlib'); if (String(z.gunzipSync(z.gzipSync('abc'))) === 'abc') console.log('works') } catch (e) { no(e) }`],
  'later-http': [`try { const s = require('http').createServer().on('error', no).listen(0, () => { console.log('works'); s.close() }) } catch (e) { no(e) }`],
  'later-brotli': [`try { const z = require('zlib'); if (String(z.brotliDecompressSync(z.brotliCompressSync('abc'))) === 'abc') console.log('works') } catch (e) { no(e) }`],
  'later-worker-threads': [`const { Worker } = require('worker_threads'); try { const w = new Worker('require("worker_threads").parentPort.postMessage(1)', { eval: true }); w.on('error', no).on('message', () => console.log('works')) } catch (e) { no(e) }`],
  'later-fork': [`if (process.argv[2]) { process.send('m'); return } try { const c = require('child_process').fork(__filename, ['x']); c.on('error', no).on('message', () => console.log('works')) } catch (e) { no(e) }`],
  'later-ciphers': [`try { const c = require('crypto').createCipheriv('aes-256-gcm', Buffer.alloc(32), Buffer.alloc(12)); c.update('x'); c.final(); console.log('works') } catch (e) { no(e) }`],
};
for (const [n, [code]] of Object.entries(later)) test(n, { v }, async t => {
  const r = await t.node(`const no = e => console.log(e.code === 'ERR_FEATURE_UNAVAILABLE_ON_PLATFORM' ? 'fails by name' : 'wrong error ' + e.code + ' ' + e.message)\n${code}`);
  t.ok(/^(works|fails by name)\n$/.test(r.out) && r.code === 0, `it neither works nor fails with ERR_FEATURE_UNAVAILABLE_ON_PLATFORM: code ${r.code}, ${JSON.stringify(r.out.slice(0, 250))}`);
});
test('native-files-fail', { v }, async t => { const r = await t.node(`try { require('./x.node'); console.log('loaded') } catch (e) { console.log(e.code) }`, { files: { 'x.node': 'not machine code' } }); t.has(r.out, /^(ERR_DLOPEN_FAILED|ERR_FEATURE_UNAVAILABLE_ON_PLATFORM)\n$/, 'require of a .node file'); });
