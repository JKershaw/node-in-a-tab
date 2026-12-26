'use strict';
const { test, js } = require('./lib.cjs');
const v = 1;

test('spawn-sync', { v }, async t => {
  await t.json(js`const { spawnSync } = require('child_process'); const a = spawnSync('node', ['child.js', 'x y'], { input: 'given', env: { ...process.env, E: 'env' }, cwd: 'sub', encoding: 'utf8' });
const raw = spawnSync('node', ['-e', 'process.stdout.write(Buffer.from([0, 255, 10]))']); console.log(JSON.stringify({ out: a.stdout, err: a.stderr, status: a.status, signal: a.signal, output: a.output.length, pid: a.pid > 0 && a.pid !== process.pid, raw: [...raw.stdout] }))`,
    { out: 'x y|given|env|sub\n', err: 'to stderr\n', status: 5, signal: null, output: 3, pid: true, raw: [0, 255, 10] }, 'spawnSync',
    { files: { 'sub/child.js': `let s = ''; process.stdin.on('data', d => s += d).on('end', () => { console.log([process.argv[2], s, process.env.E, require('path').basename(process.cwd())].join('|')); console.error('to stderr'); process.exitCode = 5 })` } });
});
test('spawn-sync-large', { v }, async t => {
  await t.json(js`const { spawnSync } = require('child_process'); const big = Buffer.alloc(2e6, 'xyz'); const r = spawnSync('node', ['-e', 'process.stdin.pipe(process.stdout)'], { input: big, maxBuffer: 1e7 }); const m = spawnSync('node', ['-e', 'process.stdout.write("a".repeat(3e5))'], { maxBuffer: 1000 }); console.log(JSON.stringify({ same: r.stdout.equals(big), status: r.status, code: m.error?.code}))`,
    { same: true, status: 0, code: 'ENOBUFS' }, 'spawnSync with two megabytes, and with too much for maxBuffer');
});
test('spawn-sync-fails', { v }, async t => {
  await t.json(js`const { spawnSync, execFileSync, execSync } = require('child_process'); const r = {}; const a = spawnSync('not-there'); r.none = [a.error.code, a.error.syscall, a.error.path, a.status, a.pid];
const s = Date.now(), b = spawnSync('node', ['-e', 'setInterval(() => {}, 1e3)'], { timeout: 400 }); r.time = [b.error.code, b.signal, b.status, Date.now() - s < 3000]; const c = spawnSync('node', ['-e', 'process.kill(process.pid, "SIGTERM"); setTimeout(() => {}, 5e3)']); r.sig = [c.status, c.signal];
try { execFileSync('node', ['-e', 'console.log("o"); console.error("bad"); process.exit(3)'], { stdio: 'pipe' }) } catch (e) { r.file = [e.status, String(e.stdout), String(e.stderr), e.message] }
try { execFileSync('not-there') } catch (e) { r.nofile = [e.code, e.message] } r.ok = execFileSync('node', ['-p', '1+1']).toString(); r.sh = execSync('echo "$X" && exit 0', { env: { ...process.env, X: 'a  b' } }).toString(); console.log(JSON.stringify(r))`,
    { none: ['ENOENT', 'spawnSync not-there', 'not-there', null, 0], time: ['ETIMEDOUT', 'SIGTERM', null, true], sig: [null, 'SIGTERM'], file: [3, 'o\n', 'bad\n', 'Command failed: node -e console.log("o"); console.error("bad"); process.exit(3)\nbad\n'], nofile: ['ENOENT', 'spawnSync not-there ENOENT'], ok: '2\n', sh: 'a  b\n' }, 'when spawnSync and execFileSync fail');
});
test('spawn-both-directions', { v }, async t => {
  await t.json(js`const { spawn } = require('child_process'); const c = spawn('node', ['-e', 'let n = 0; process.stdin.setEncoding("utf8").on("data", d => { console.log("got " + d.trim()); console.error("e" + ++n) }).on("end", () => { console.log("end"); process.exit(6) })']); const log = [], err = []; let n = 0;
c.stderr.on('data', d => err.push(...String(d).trim().split('\n'))); c.stdout.setEncoding('utf8').on('data', d => { for (const l of d.trim().split('\n')) { log.push(l); if (l.startsWith('got')) ++n < 3 ? c.stdin.write('line ' + n) : c.stdin.end() } }); c.stdin.write('line 0');
c.on('spawn', () => log.push('spawn')).on('exit', (...a) => log.push(['exit', ...a])).on('close', (...a) => { const i = log.findIndex(x => x[0] === 'exit'), x = log.splice(i, 1); console.log(JSON.stringify({ log, err, x, close: a, pid: c.pid > 0, code: c.exitCode })) })`,
    { log: ['spawn', 'got line 0', 'got line 1', 'got line 2', 'end'], err: ['e1', 'e2', 'e3'], x: [['exit', 6, null]], close: [6, null], pid: true, code: 6 }, 'spawn with pipes in both directions');
});
test('spawn-slow-reader', { v }, async t => {
  await t.json(js`const { spawn } = require('child_process'), fs = require('fs'), h = () => require('crypto').createHash('md5'); const c = spawn('node', ['writer.js'], { stdio: ['ignore', 'pipe', 'inherit'] });
setTimeout(async () => { const early = +fs.readFileSync('count', 'utf8'); const a = h(); let n = 0; for await (const d of c.stdout) { a.update(d); n += d.length; await new Promise(f => setTimeout(f, 10)) } const w = h(); for (let i = 0; i < 1024; i++) w.update(Buffer.alloc(1024, String.fromCharCode(65 + i % 26))); console.log(JSON.stringify({ waited: early > 0 && early < 1024, n, same: a.digest('hex') === w.digest('hex'), after: +fs.readFileSync('count', 'utf8') })) }, 700)`,
    { waited: true, n: 1048576, same: true, after: 1024 }, 'a megabyte that is read slowly: the writer has to wait, and nothing may be lost', { files: { 'writer.js': `const fs = require('fs'); let i = 0; (function go() { const b = Buffer.alloc(1024, String.fromCharCode(65 + i % 26)); process.stdout.write(b, () => { fs.writeFileSync('count', String(++i)); if (i < 1024) go() }) })()` } });
});
test('write-says-when-it-is-full', { v }, async t => {
  await t.json(js`const { spawn } = require('child_process'); const c = spawn('node', ['-e', 'setTimeout(() => { let n = 0; process.stdin.on("data", d => n += d.length).on("end", () => console.log(n)) }, 300)']); const r = []; const b = Buffer.alloc(1e6); r.push(c.stdin.write(b)); const s = Date.now(); c.stdin.once('drain', () => { r.push(Date.now() - s > 150); c.stdin.end(b) }); c.stdout.on('data', d => r.push(+d)); c.on('close', () => console.log(JSON.stringify({ r })))`, { r: [false, true, 2000000] }, 'write() to a child that does not read yet');
});
test('stdin-ends', { v }, async t => {
  await t.prints(js`const { spawnSync } = require('child_process'); const p = o => process.stdout.write(spawnSync('node', o.a, { encoding: 'utf8', ...o }).stdout); p({ a: ['-e', 'console.log(require("fs").readFileSync(0, "utf8").length)'], input: 'four' }); p({ a: ['-e', 'process.stdin.on("end", () => console.log("empty end")).resume()'], input: '' }); p({ a: ['-e', 'process.stdin.on("data", console.log).on("end", () => console.log("ignored end"))'], stdio: ['ignore', 'pipe', 'pipe'] });
p({ a: ['-e', '(async () => { for await (const l of require("readline").createInterface({ input: process.stdin })) console.log("<" + l + ">") })()'], input: 'a\nb\r\n\nlast' }); p({ a: ['-'], input: 'console.log("program from stdin")' }); console.log(require('child_process').execSync('echo dev | node -p \'require("fs").readFileSync("/dev/stdin", "utf8")\'').toString())`,
    '4\nempty end\nignored end\n<a>\n<b>\n<>\n<last>\nprogram from stdin\ndev\n\n\n', 'the end of stdin');
});
test('reader-goes-away', { v }, async t => {
  await t.json(js`const { spawn } = require('child_process'); const c = spawn('node', ['-e', 'process.stdout.on("error", e => { console.error(e.code, e.syscall); process.exit(9) }); setInterval(() => process.stdout.write("x".repeat(1000)), 1)']); let e = ''; c.stderr.on('data', d => e += d); c.stdout.once('data', () => c.stdout.destroy()); c.on('close', (code, s) => console.log(JSON.stringify({ e, code, s })))`, { e: 'EPIPE write\n', code: 9, s: null }, 'writing to a pipe that nobody reads any more');
});
test('stdio-kinds', { v }, async t => {
  await t.prints(js`const { spawnSync } = require('child_process'), fs = require('fs'); const f = fs.openSync('log', 'w'); fs.writeSync(f, 'first\n'); spawnSync('node', ['-e', 'console.log("out"); console.error("err")'], { stdio: ['ignore', f, f] }); fs.writeSync(f, 'last\n'); fs.closeSync(f); console.log(fs.readFileSync('log', 'utf8')); fs.writeFileSync('in', 'from a file'); spawnSync('node', ['-e', 'process.stdin.pipe(process.stdout)'], { stdio: [fs.openSync('in'), 'inherit', 'inherit'] }); console.log(); console.log(spawnSync('node', ['-e', 'console.log(1)'], { stdio: 'ignore' }).stdout);
const r = spawnSync('node', ['-e', 'require("fs").writeSync(3, "three")'], { stdio: ['ignore', 'pipe', 'pipe', 'pipe'] }); console.log(String(r.output[3]))`,
    'first\nout\nerr\nlast\n\nfrom a file\nnull\nthree\n', 'streams of a child that are a file, those of the parent, nothing, or a fourth pipe');
});
test('spawn-that-fails', { v }, async t => {
  await t.json(js`const { spawn, exec, execFile } = require('child_process'), fs = require('fs'); fs.writeFileSync('plain', '#!/usr/bin/env node\nconsole.log(1)'); const err = (...a) => new Promise(f => { const c = spawn(...a); c.on('error', e => f([e.code, e.errno, e.syscall, e.path, c.pid === undefined])) });
(async () => { const r = { none: await err('nope', ['a']), folder: await err('node', [], { cwd: 'nowhere' }), denied: await err('./plain') }; r.exec = await new Promise(f => exec('echo o; node -e "console.error(1)"; exit 4', (e, o, x) => f([e.code, e.killed, e.signal, e.cmd, o, x]))); r.file = await new Promise(f => execFile('node', ['-p', '3'], (e, o) => f([e, o]))); r.killed = await new Promise(f => { const c = execFile('node', ['-e', 'setInterval(() => {}, 1e3)'], { timeout: 300 }, e => f([e.killed, e.signal, e.code])) }); console.log(JSON.stringify(r)) })()`,
    { none: ['ENOENT', -2, 'spawn nope', 'nope', true], folder: ['ENOENT', -2, 'spawn node', 'node', true], denied: ['EACCES', -13, 'spawn ./plain', './plain', true], exec: [4, false, null, 'echo o; node -e "console.error(1)"; exit 4', 'o\n', '1\n'], file: [null, '3\n'], killed: [true, 'SIGTERM', null] }, 'what spawn, exec and execFile say');
});
test('scripts-with-a-first-line', { v }, async t => {
  await t.prints(js`const fs = require('fs'), { spawnSync } = require('child_process'); fs.mkdirSync('bin'); fs.writeFileSync('bin/tool', '#!/usr/bin/env node\nconsole.log("tool", process.argv.slice(2), require("path").basename(__filename)); process.exit(8)'); fs.writeFileSync('bin/s', '#!/usr/bin/env sh\necho from sh\n'); for (const f of ['tool', 's']) fs.chmodSync('bin/' + f, 0o755);
const env = { ...process.env, PATH: process.cwd() + '/bin:' + process.env.PATH }; const a = spawnSync('tool', ['1'], { env }); console.log(String(a.stdout), a.status); console.log(String(spawnSync('./bin/tool', ['2']).stdout)); fs.symlinkSync('bin/tool', 'link'); console.log(String(spawnSync('./link').stdout)); console.log(String(spawnSync('./bin/s').stdout))`,
    "tool [ '1' ] tool\n 8\ntool [ '2' ] tool\n\ntool [] tool\n\nfrom sh\n\n", 'a file that begins with #!/usr/bin/env node');
});
test('sh-arguments', { v }, async t => {
  await t.files({ 's': 'echo "1:$1"; node -p "process.argv.length - 1" "$@"; node -e "console.log(process.argv.slice(1).join())" "$@"; exit 6\n', 'run.js': `const fs = require('fs'), { spawnSync } = require('child_process'); fs.writeFileSync('x', '#!/bin/sh\\necho "x $1"\\n', { mode: 0o755 }); console.log(String(spawnSync('./x', ['a  b']).stdout)); console.log(['/bin/sh', '/usr/bin/env'].map(f => fs.statSync(f).isFile()).join(), String(spawnSync('/bin/sh', ['-c', 'echo "$1"', 'me', 'one']).stdout), String(spawnSync('/usr/bin/env', ['node', '-p', '7']).stdout))` });
  t.is(await t.run('sh', ['s', 'a b', 'c']), { code: 6, out: '1:a b\n2\na b,c\n' }, 'a script of sh with $1 and $@'); t.is(await t.run('node', ['run.js']), { code: 0, out: 'x a  b\n\ntrue,true one\n 7\n\n' }, '/bin/sh and /usr/bin/env as files');
});
test('three-deep', { v }, async t => {
  await t.files({ 'main.js': js`const { spawn, spawnSync } = require('child_process'); const n = +process.argv[2]; if (n === 0) { process.stdin.on('data', d => { process.stdout.write('[' + d + ']'); process.exitCode = 3 }) } else if (n % 2) { const r = spawnSync('node', [__filename, n - 1], { stdio: 'inherit' }); process.stdout.write(' ' + n + ':' + r.status); process.exitCode = r.status + 1 } else { const c = spawn('node', [__filename, n - 1]); c.stdout.pipe(process.stdout); if (n === 4) c.stdin.end('deep'); else process.stdin.pipe(c.stdin); c.on('close', s => { process.stdout.write(' ' + n + ':' + s); process.exitCode = s + 1 }) }` });
  t.is(await t.run('node', ['main.js', '4']), { code: 7, out: '[deep] 1:3 2:4 3:5 4:6' }, 'a program that starts one that starts one that starts one that starts one');
});
test('eight-at-once', { v }, async t => {
  await t.json(js`const { spawn } = require('child_process'); Promise.all(Array.from({ length: 8 }, (_, i) => new Promise(f => { let o = ''; const c = spawn('node', ['-e', 'console.log(' + i + ' * 2); process.exit(' + i + ')']); c.stdout.on('data', d => o += d); c.on('close', code => f([+o, code])) }))).then(r => console.log(JSON.stringify({ r })))`, { r: Array.from({ length: 8 }, (_, i) => [i * 2, i]) }, 'eight children at the same time');
});

test('busy-programs-stop-nobody', { v }, async t => { const l = []; for (let i = 0; i < 3; i++) l.push(await t.prog(`console.log('busy'); for (;;);`, { as: 'busy.js' })); for (const p of l) await p.until('busy'); await t.prints(`console.log(String(require('child_process').execFileSync('node', ['-p', '6*7'])))`, '42\n\n', 'a program and its child, while three others are busy without end'); t.ok((await t.names()).length === 2, 'files.list while three programs are busy'); });

// Signals
const wait = `setInterval(() => {}, 1000); console.log('ready ' + process.pid);`;
test('signal-codes', { v }, async t => {
  for (const [s, code] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129], ['SIGKILL', 137]]) t.is((await t.node(`process.kill(process.pid, '${s}'); setInterval(() => {}, 1000)`)).code, code, `the exit code after ${s} without a handler`);
});
test('ask-and-force', { v }, async t => {
  const a = await t.prog(wait); await a.until('ready'); await a.ask(); t.is((await a.end(3000)).code, 143, 'the exit code after ask()');
  const b = await t.prog(`process.on('SIGTERM', () => { console.log('cleaning'); setTimeout(() => { console.log('clean'); process.exit(5) }, 50) }); ${wait}`); await b.until('ready'); await b.ask(); await b.until('cleaning\nclean\n'); t.is((await b.end(3000)).code, 5, 'the exit code after ask() with a handler');
  const c = await t.prog(`process.on('SIGTERM', () => console.log('no')); ${wait}`); await c.until('ready'); await c.ask(); await c.until('no'); t.ok(!await c.over(), 'the program ended although it handles SIGTERM'); await c.force(); t.is((await c.end(3000)).code, 137, 'the exit code after force()');
});
test('signals-to-a-child', { v }, async t => {
  await t.json(js`const { spawn } = require('child_process'); const go = (code, f) => new Promise(ok => { let o = ''; const c = spawn('node', ['-e', code + ';setInterval(() => {}, 1e3); console.log("up")']); c.stdout.on('data', d => { o += d; if (d.includes('up')) f(c) }); c.on('exit', (...a) => ok([...a, c.signalCode, o.replace('up\n', ''), c.killed])) });
(async () => { const r = {}; r.plain = await go('', c => c.kill()); r.int = await go('', c => c.kill('SIGINT')); r.kill = await go('process.on("SIGTERM", () => {})', c => c.kill(9)); r.handler = await go('process.on("SIGINT", (s, n) => { console.log(s, n); process.exit(4) })', c => process.kill(c.pid, 'SIGINT')); r.hup = await go('process.once("SIGHUP", s => { console.log(s); process.kill(process.pid, s) })', c => c.kill('SIGHUP'));
const c = spawn('node', ['-e', '']); await new Promise(f => c.on('exit', f)); r.dead = c.kill(); try { process.kill(c.pid, 0); r.gone = 'alive' } catch (e) { r.gone = e.code } r.self = process.kill(process.pid, 0); console.log(JSON.stringify(r)) })()`,
    { plain: [null, 'SIGTERM', 'SIGTERM', '', true], int: [null, 'SIGINT', 'SIGINT', '', true], kill: [null, 'SIGKILL', 'SIGKILL', '', true], handler: [4, null, null, 'SIGINT 2\n', false], hup: [null, 'SIGHUP', 'SIGHUP', 'SIGHUP\n', true], dead: false, gone: 'ESRCH', self: true }, 'signals from a parent');
});
test('busy-program-is-ended', { v, time: 15000 }, async t => {
  for (const [how, code] of [['ask', 143], ['force', 137]]) { const p = await t.prog(`require('fs').writeFileSync('x', ''); console.log('busy'); for (;;);`); await p.until('busy'); const s = Date.now(); await p[how](); const r = await p.end(5000); t.is(r.code, code, `the exit code of an endless loop after ${how}()`); t.ok(Date.now() - s < 1000, `an endless loop was over only ${Date.now() - s} ms after ${how}(); it should count as ended at once`); }
  await t.json(js`const { spawn } = require('child_process'); const c = spawn('node', ['-e', 'console.log(1); for (;;);']); c.stdout.once('data', () => { const s = Date.now(); c.kill('SIGINT'); c.on('exit', (a, b) => console.log(JSON.stringify({ a, b, soon: Date.now() - s < 1000 }))) })`, { a: null, b: 'SIGINT', soon: true }, 'an endless loop ended by its parent');
});
test('busy-program-with-a-handler', { v }, async t => {
  const p = await t.prog(js`const fs = require('fs'); process.on('SIGTERM', () => { console.log('handled'); process.exit(3) }); console.log('busy'); const s = Date.now(); while (Date.now() - s < 1200) fs.existsSync('x'); console.log('done'); setInterval(() => {}, 1e3)`);
  await p.until('busy'); await p.ask(); t.is(await p.end(5000), { code: 3, out: 'busy\ndone\nhandled\n' }, 'SIGTERM to a program that is busy and has a handler');
});
test('killed-program-changes-nothing', { v, time: 15000 }, async t => {
  const p = await t.prog(js`const fs = require('fs'); console.log('go'); for (let i = 0; ; i++) { fs.appendFileSync('log', String(i).padStart(9, '0') + '\n'); fs.writeFileSync('new', JSON.stringify({ i, pad: 'x'.repeat(5000), end: 1 })); fs.renameSync('new', 'whole.json') }`);
  await p.until('go'); await t.sleep(400); await p.force(); await p.end(2000); const a = await t.read('log'), w = await t.read('whole.json');
  let j; try { j = JSON.parse(w); } catch { t.fail(`the file put in place with rename is torn after the kill: ${w.length} characters`); } t.is(j.end, 1, 'the file put in place with rename');
  const l = a.split('\n'); t.is(l.pop(), '', 'the last line of a file of a killed program'); t.ok(l.length > 3, `only ${l.length} lines were written in 0.4 s`); const bad = l.findIndex((x, i) => x !== String(i).padStart(9, '0')); t.is(bad, -1, 'the first line that is wrong in the file of a killed program');
  await t.prints(`const fs = require('fs'); for (let i = 0; i < 100; i++) { fs.writeFileSync('o' + i, 'x'); fs.renameSync('o' + i, 'p' + i); fs.unlinkSync('p' + i) } fs.appendFileSync('other', 'fine'); console.log('fine')`, 'fine\n', 'another program that writes after one was killed while writing', { as: 'other.js' });
  await t.sleep(2300); t.is((await t.read('log')).length, a.length, 'the length of the file 2.3 s after the program that wrote it was killed');
});
test('end-reaches-all-below', { v, time: 15000 }, async t => {
  const tree = js`const fs = require('fs'), { spawn } = require('child_process'); const n = +process.argv[2] || 0; if (n < 2) spawn('node', [__filename, n + 1], { stdio: 'inherit' }); fs.writeFileSync('beat' + n, ''); setInterval(() => fs.appendFileSync('beat' + n, 'x'), 20); if (n === 2) console.log('all up')`;
  for (const how of ['ask', 'force']) { const p = await t.prog(tree); await p.until('all up'); await p[how](); await p.end(3000); await t.sleep(300); const at = async () => (await Promise.all([0, 1, 2].map(n => t.read('beat' + n)))).map(x => x.length); const a = await at(); await t.sleep(300); t.is(await at(), a, `what a program and those it started went on writing after ${how}()`); }
});
test('kill-reaches-only-the-one', { v }, async t => {
  await t.json(js`const { spawn } = require('child_process'), fs = require('fs'); if (process.argv[2] === 'low') { setInterval(() => fs.writeFileSync('alive', String(Date.now())), 20); setTimeout(() => process.exit(), 6000); fs.writeFileSync('pid', String(process.pid)) } else if (process.argv[2] === 'mid') { spawn('node', [__filename, 'low'], { stdio: 'ignore' }); setInterval(() => {}, 1e3) } else { const c = spawn('node', [__filename, 'mid'], { stdio: 'ignore' }); const i = setInterval(() => { if (!fs.existsSync('alive')) return; clearInterval(i); c.kill('SIGKILL'); c.on('exit', (a, b) => { const s = Date.now(); setTimeout(() => { const lives = fs.statSync('alive').mtimeMs > s; process.kill(+fs.readFileSync('pid', 'utf8'), 'SIGKILL'); console.log(JSON.stringify({ b, lives })) }, 400) }) }, 20) }`, { b: 'SIGKILL', lives: true }, 'what a killed program had started');
});
test('output-comes-before-the-end', { v }, async t => {
  for (let i = 0; i < 5; i++) { const r = await t.node(`for (let i = 0; i < 2000; i++) console.log('line', i)`); t.is([r.out.split('\n').length, r.out.slice(-10)], [2001, 'line 1999\n'], 'what had arrived when `ended` was kept'); }
});

// sh
const sh = {
  'sh-and-or': [`node -e 'process.exit(1)' && echo no || echo yes; node -e 0 && echo fine; echo a;echo b`, 'yes\nfine\na\nb\n'],
  'sh-pipes-and-files': [`echo one > f; echo two >> f; cat < f; cat f | node -e 'process.stdin.on("data", d => console.log(String(d).length))' | cat; node -e 'console.error("err")' > e 2>&1; cat e`, 'one\ntwo\n8\nerr\n'],
  'sh-quotes-and-variables': [`A='x  y'; echo "$A" $A '$A' "a\\"b" \${A}z; B=1 node -p process.env.B; node -p 'process.env.A'; export A; node -p process.env.A; echo ""; echo $NOT_SET.`, 'x  y x y $A a"b x yz\n1\nundefined\nx  y\n\n.\n'],
  'sh-commands': [`mkdir d; cd d; pwd | node -p 'require("fs").readFileSync(0, "utf8").trim().split("/").pop()'; echo hi > a; cp a b; mv b c; ls; rm a; ls; cd ..; cat d/c`, 'd\na\nc\nc\nhi\n'],
  'sh-errors-into-a-file': [`node -e 'console.log(1); console.error(2)' 2> e; echo -; cat e; nothing-like-this 2> n; echo $?; node -p 'require("fs").readFileSync("n", "utf8").includes("nothing-like-this")'`, '1\n-\n2\n127\ntrue\n'],
  'sh-stars': [`mkdir d; echo 1 > d/a.js; echo 2 > d/b.js; echo 3 > d/c.txt; echo d/*.js; cat d/*; echo none*; echo '*' "*"`, 'd/a.js d/b.js\n1\n2\n3\nnone*\n* *\n'],
  'sh-whole-folders': [`mkdir -p a/b/c; mkdir -p a/b; echo x > a/b/c/f; cp -r a z; rm -r a; ls; cat z/b/c/f; mv z y; ls y`, 'z\nx\nb\n'],
  'sh-exit-codes': [`node -e 'process.exit(7)'; echo $?; nothing-like-this >/dev/null 2>&1; echo $?; node -e 'process.kill(process.pid, "SIGTERM"); setInterval(() => {}, 1e3)' >/dev/null 2>&1; echo $?; node -e 'process.kill(process.pid, "SIGKILL"); setInterval(() => {}, 1e3)' >/dev/null 2>&1; echo $?; exit 9`, '7\n127\n143\n137\n', 9],
};
for (const [n, [code, out, c = 0]] of Object.entries(sh)) test(n, { v }, async t => { t.is(await t.run('sh', ['-c', code]), { code: c, out }, 'sh -c ' + code); });
