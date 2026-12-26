'use strict';
const { test, js } = require('./lib.cjs');
const v = 1, size = { cols: 80, rows: 24 };
const lf = s => s.replace(/\r+\n/g, '\n');

test('terminal-size', { v }, async t => {
  const p = await t.prog(js`const s = () => [process.stdout.columns, process.stdout.rows].join('x'); console.log(process.stdin.isTTY, process.stdout.isTTY, process.stderr.isTTY, s(), process.stdout.getWindowSize().join()); process.stdout.on('resize', () => { console.log('now', s()); if (process.stdout.columns === 40) process.exit() }); process.on('SIGWINCH', () => console.log('winch')); setInterval(() => {}, 1e3)`, { size: { cols: 101, rows: 33 } });
  await p.until('true true true 101x33 101,33'); await p.resize(120, 50); await p.until('now 120x50'); await p.resize(40, 10); t.has((await p.end()).out, 'now 40x10', 'after a second resize');
});
test('no-terminal', { v }, async t => { await t.prints(`console.log(process.stdout.isTTY, process.stdin.isTTY, process.stdout.columns, require('tty').isatty(1))`, 'undefined undefined undefined false\n', 'a program that was started without a size'); });
test('terminal-of-a-child', { v }, async t => {
  const p = await t.prog(js`const r = require('child_process').spawnSync('node', ['-p', 'process.stdout.isTTY + " " + process.stdout.columns'], { stdio: 'inherit' }); console.log(r.status, require('child_process').execFileSync('node', ['-p', 'process.stdout.isTTY']).toString().trim())`, { size }); t.is(lf((await p.end()).out), 'true 80\n0 undefined\n', 'a child with the terminal of its parent, and one without');
});
test('terminal-keeps-lines', { v }, async t => {
  const p = await t.prog(`console.log('ready'); process.stdin.on('data', d => console.log(JSON.stringify(String(d)))).on('end', () => { console.log('end'); process.exit(2) })`, { size });
  await p.until('ready'); await p.write('hel'); await t.sleep(200); t.ok(!(await p.out()).includes('"hel'), 'the program got letters before Enter'); await p.write('lp\x7fo\r'); await p.until('"hello\\n"'); t.has(await p.out(), 'hel', 'what is typed is shown'); await p.write('\x04'); await p.until('end'); t.is((await p.end()).code, 2, 'the exit code after Ctrl+D');
});
test('terminal-raw-keys', { v }, async t => {
  const p = await t.prog(js`const i = process.stdin; i.setRawMode(true); console.log('raw', i.isRaw); i.on('data', d => { console.log('<' + d.toString('hex') + '>'); if (d[0] === 113) { i.setRawMode(false); console.log('raw', i.isRaw); process.exit(3) } })`, { size });
  await p.until('raw true'); for (const [k, h] of [['a', '61'], ['\r', '0d'], ['\x03', '03'], ['\x04', '04'], ['\x1b[A', '1b5b41'], ['\x7f', '7f'], ['é', 'c3a9'], ['\x1a', '1a']]) { await p.write(k); await p.until(`<${h}>`, 3000); }
  await p.write('q'); const r = await p.end(); t.is(r.code, 3, 'the exit code'); t.has(r.out, 'raw false', 'after raw mode'); t.ok(!lf(r.out).includes('a<61>'), 'a key is shown by the terminal although the program has raw keys');
});
test('terminal-keypress', { v }, async t => {
  const p = await t.prog(js`const r = require('readline'); r.emitKeypressEvents(process.stdin); process.stdin.setRawMode(true); process.stdin.on('keypress', (s, k) => { console.log('key', k.name, k.ctrl, k.shift); if (k.name === 'q') process.exit() }); console.log('ready')`, { size });
  await p.until('ready'); for (const [k, n] of [['\x1b[B', 'down false false'], ['\x03', 'c true false'], ['A', 'a false true'], ['\t', 'tab false false'], ['\r', 'return false false']]) { await p.write(k); await p.until('key ' + n, 3000); } await p.write('q'); t.is((await p.end()).code, 0, 'the exit code');
});
test('readline-prompt', { v }, async t => {
  const p = await t.prog(js`const r = require('readline').createInterface({ input: process.stdin, output: process.stdout }); r.question('Your name? ', n => { console.log('[' + n + ']'); r.setPrompt('> '); r.prompt(); r.on('line', l => { console.log('line ' + JSON.stringify(l)); r.prompt() }).on('close', () => { console.log('closed'); process.exit(4) }) })`, { size });
  await p.until('Your name? '); await p.write('Adam\x1b[D\x1b[D\x7f\r'); await p.until('[Aam]'); await p.until('> '); await p.write('one\r'); await p.until('line "one"'); await p.write('\x1b[A\r'); await p.until('line "one"'); await p.write('\x1b[A!\r'); await p.until('line "one!"'); await p.write('\x04'); await p.until('closed'); t.is((await p.end()).code, 4, 'the exit code after Ctrl+D');
});
test('readline-ctrl-c', { v }, async t => {
  const p = await t.prog(js`const r = require('readline/promises').createInterface({ input: process.stdin, output: process.stdout }); r.on('SIGINT', () => { console.log('caught'); r.close(); process.exit(6) }); r.question('? ')`, { size }); await p.until('? '); await p.write('ab\x03'); await p.until('caught'); t.is((await p.end()).code, 6, 'the exit code');
});
test('ctrl-c-without-handler', { v }, async t => { for (const c of [`console.log('up'); setInterval(() => {}, 1e3)`, `console.log('up'); for (;;);`]) { const p = await t.prog(c, { size }); await p.until('up'); await p.write('\x03'); t.is((await p.end(4000)).code, 130, `the exit code after Ctrl+C of ${c}`); } });
test('ctrl-c-with-handler', { v }, async t => {
  const p = await t.prog(`let n = 0; process.on('SIGINT', s => { console.log('got', s, ++n); if (n === 2) process.exit(12) }); console.log('up'); setInterval(() => {}, 1e3)`, { size }); await p.until('up'); await p.write('\x03'); await p.until('got SIGINT 1'); t.ok(!await p.over(), 'the program ended although it handles SIGINT'); await p.write('\x03'); await p.until('got SIGINT 2'); t.is((await p.end()).code, 12, 'the exit code given by the handler');
});
test('ctrl-c-reaches-all-in-front', { v }, async t => {
  const p = await t.prog(js`const c = require('child_process').spawn('node', ['-e', 'process.on("SIGINT", () => { console.log("child got it"); process.exit(7) }); console.log("up"); setInterval(() => {}, 1e3)'], { stdio: 'inherit' }); process.on('SIGINT', () => console.log('parent got it')); c.on('exit', x => { console.log('child ' + x); process.exit(8) })`, { size });
  await p.until('up'); await p.write('\x03'); const r = await p.end(); t.has(r.out, 'child got it', 'the child in front'); t.has(r.out, 'parent got it', 'the parent in front'); t.has(r.out, 'child 7', 'the exit code of the child'); t.is(r.code, 8, 'the exit code of the parent');
});
test('ctrl-z-does-nothing', { v }, async t => { const p = await t.prog(`console.log('up'); process.stdin.on('data', d => { console.log('still here'); process.exit() })`, { size }); await p.until('up'); await p.write('\x1a'); await t.sleep(100); await p.write('x\r'); await p.until('still here', 3000); t.is((await p.end()).code, 0, 'the exit code'); });
// The l is the end of \x1b[?2004l, with which a shell may switch off pasting before a program starts
test('sh-in-a-terminal', { v, time: 20000 }, async t => {
  await t.files({ 'inner/x.js': `process.on('SIGINT', () => { console.log('handler ran'); process.exit(3) }); console.log('started'); setInterval(() => {}, 1e3)` });
  const p = await t.start('shell', [], { size }); await p.until(t.dir.split('/').pop()); await p.write('cd inner\r'); await p.until(/cd inner\s[^]*inner/); await t.sleep(100); await p.write('node -p 6*7\r'); await p.until(/[\r\nl]42\r?\n/); await t.sleep(100); await p.write('\x1b[A\r'); await p.until(/[\r\nl]42\r?\n/);
  await t.sleep(100); await p.write('node x.js\r'); await p.until(/[\r\nl]started/); await p.write('\x03'); await p.until('handler ran'); await t.sleep(200); await p.write('echo code $?\r'); await p.until('code 3'); await t.sleep(100); await p.write('node -e "setInterval(() => {}, 1000); console.log(1+1)"\r'); await p.until(/[\r\nl]2\r?\n/); await p.write('\x03'); await t.sleep(300); await p.write('echo code $?\r'); await p.until('code 130'); t.ok(!await p.over(), 'Ctrl+C ended the shell'); await p.write('exit 5\r'); t.is((await p.end()).code, 5, 'the exit code of `exit 5` in the shell');
});
// A shell may have some commands of its own. Ctrl+C ends them like any other.
test('sh-ctrl-c-while-it-reads', { v, time: 20000 }, async t => {
  await t.files({ 'inner/f': 'x' }); const p = await t.start('shell', [], { size }); await p.until(t.dir.split('/').pop());
  await p.write('cat; echo never\r'); await t.sleep(300); await p.write('one\r'); await p.until(/one[^]*one/); await p.write('\x03'); await p.write('echo code $?\r'); await p.until('code 130', 5000); t.ok(!/[\r\nl]never/.test(await p.out()), 'what stood behind cat ran');
  await t.sleep(100); await p.write('cat inner/f -\r'); await p.until(/[\r\nl]x/); await p.write('\x03'); await p.write('exit 5\r'); t.is((await p.end()).code, 5, 'the shell goes on, and its `exit 5`');
});
test('dev-tty', { v }, async t => { const p = await t.prog(js`const r = require('child_process').spawnSync('node', ['-e', 'require("fs").writeFileSync("/dev/tty", "straight to it\\n"); console.log("captured")']); console.log('was', String(r.stdout), String(r.stderr))`, { size }); t.is(lf((await p.end()).out), 'straight to it\nwas captured\n \n', '/dev/tty'); });

test('colours-in-a-terminal', { v }, async t => { const c = `console.log(1, { a: 'x' })`; const p = await t.prog(c, { size }); await p.end(); t.is(lf(await p.raw()), "\x1b[33m1\x1b[39m { a: \x1b[32m'x'\x1b[39m }\n", 'console.log in a terminal'); const q = await t.prog(c); await q.end(); t.is(await q.raw(), "1 { a: 'x' }\n", 'console.log without a terminal'); });

// The calls
test('output-is-kept-for-later', { v }, async t => {
  await t.files({ 'a.js': `console.log('first'); setTimeout(() => console.log('second'), 600)` });
  const r = await t.eval(async folder => { const p = await runtime.run({ command: 'node', args: ['a.js'], folder }); await new Promise(f => setTimeout(f, 300)); let a = '', b = ''; let off; const done = () => { if (off && a.includes('first')) off(); }; off = p.onOutput(x => { a += x; done(); }); done(); p.onOutput(x => { b += x; }); if (typeof off !== 'function') return { off: typeof off }; await p.ended; await new Promise(f => setTimeout(f, 50)); return { a, b }; }, t.dir);
  t.is(r, { a: 'first\n', b: 'first\nsecond\n' }, 'onOutput called late, once ended after the first piece and once not');
});
test('output-in-whole-characters', { v }, async t => {
  await t.prints(js`const b = Buffer.from('é水🍌'); let i = 0; const f = setInterval(() => { process.stdout.write(b.subarray(i, i + 1)); if (++i === b.length) clearInterval(f) }, 15)`, 'é水🍌', 'characters that are written byte by byte');
});
test('run-of-what-is-not-there', { v }, async t => {
  for (const o of [{}, { size }]) { const r = await t.run('not-a-command', ['x'], o); t.is(r.code, 127, 'the exit code of a command that does not exist'); t.has(r.out, 'not-a-command', 'what is printed for a command that does not exist'); }
  t.is((await t.run('./nothing/here')).code, 127, 'the exit code of a path that does not exist');
  t.is(await t.eval(folder => runtime.run({ command: 'node', args: ['-e', '0'], folder }).then(() => 'worked', e => (e instanceof Error) + ' ' + e.code), t.dir + '/none'), 'true ENOENT', 'run in a folder that is not there');
  // The pages don't say whether this is a promise that fails or a program that ends as in sh
  await t.files({ noexec: '#!/usr/bin/env node\n' }); const n = await t.eval(folder => runtime.run({ command: './noexec', folder }).then(p => p.ended.then(e => e.code), e => e.code), t.dir); t.ok(n === 'EACCES' || n === 126, `a file without the mark for running gave ${n}, should be EACCES or 126`);
});
test('end-of-the-input', { v }, async t => {
  const code = `let s = ''; process.stdin.on('data', d => s += d).on('end', () => { console.log('end ' + s.length + s.slice(-3)); process.exitCode = 3 }); console.log('up')`; const p = await t.prog(code); await p.until('up'); await p.write('abc'); await p.write('x'.repeat(2e5) + 'é.'); await t.sleep(100); t.ok(!await p.over(), 'the program ended before end()'); await p.endInput(); t.is(await p.end(4000), { code: 3, out: 'up\nend 200005xé.\n' }, 'end() after 200 KB of input');
  const q = await t.prog(code, { size }); await q.until('up'); await q.endInput().catch(() => {}); await t.sleep(300); t.ok(!await q.over(), 'end() ended the input of a program with a terminal'); await q.write('k\r\x04'); await q.until('end 2k');
});
test('output-in-order', { v }, async t => {
  await t.prints(js`for (let i = 0; i < 40; i++) i % 2 ? console.error('e' + i) : console.log('o' + i); require('child_process').spawnSync('node', ['-e', 'console.error("child e"); console.log("child o")'], { stdio: 'inherit' }); console.error('last')`, Array.from({ length: 40 }, (_, i) => (i % 2 ? 'e' : 'o') + i + '\n').join('') + 'child e\nchild o\nlast\n', 'normal output and errors, in the order in which they came');
});
test('terminal-that-is-over', { v }, async t => {
  const beat = `const fs = require('fs'); fs.writeFileSync(process.argv[2], ''); setInterval(() => fs.appendFileSync(process.argv[2], 'x'), 20);`; await t.files({ 'a.js': beat + `process.on('SIGHUP', s => { fs.writeFileSync('told', s); process.exit() })`, 'b.js': beat });
  const p = await t.prog(js`const { spawn } = require('child_process'), fs = require('fs'); spawn('node', ['a.js', 'a'], { stdio: 'inherit' }); spawn('node', ['b.js', 'b'], { stdio: 'inherit' }); const size = f => { try { return fs.statSync(f).size } catch { return 0 } }; setInterval(() => { if (size('a') > 3 && size('b') > 3) process.exit(4) }, 20)`, { size }); t.is((await p.end()).code, 4, 'the exit code of the first program'); await t.sleep(400);
  t.ok((await t.names()).includes('told'), 'a program with a handler got no SIGHUP when the first program of its terminal ended'); t.is(await t.read('told'), 'SIGHUP', 'the signal'); const n = (await t.read('b')).length; await t.sleep(300); t.is((await t.read('b')).length, n, 'what a program without a handler wrote after the first program of its terminal had ended');
});
test('files-of-the-page', { v }, async t => {
  await t.files({ 'a/one.txt': 'eins', 'a/two.bin': [0, 255, 128], 'a/b/three': '' });
  t.is(await t.eval(async d => { const f = runtime.files, r = {}; const code = p => p.then(() => 'worked', e => (e instanceof Error) + ' ' + e.code); const l = await f.list(d + '/a'); r.list = l.map(x => x.name + (x.folder ? '/' : '')).sort(); const b = await f.read(d + '/a/two.bin'); r.bytes = [...new Uint8Array(b.buffer ?? b, b.byteOffset ?? 0, b.byteLength)]; await f.rename(d + '/a/one.txt', d + '/a/b/three'); r.after = new TextDecoder().decode(await f.read(d + '/a/b/three')); await f.remove(d + '/a/two.bin'); r.left = (await f.list(d + '/a')).map(x => x.name); await f.write(d + '/a/b/three', new Uint8Array([51])); r.over = [...await f.read(d + '/a/b/three')];
    r.read = await code(f.read(d + '/none')); r.dir = await code(f.read(d + '/a')); await f.write(d + '/n/e/w', 'tëxt'); await f.makeFolder(d + '/n/e'); await f.makeFolder(d + '/n/m/k'); r.made = [new TextDecoder().decode(await f.read(d + '/n/e/w')), (await f.list(d + '/n')).map(x => x.name).sort().join()]; await f.remove(d + '/n'); r.removed = await code(f.list(d + '/n')); r.onto = await code(f.write(d + '/a', 'x')); r.gone = await code(f.remove(d + '/none')); r.ls = await code(f.list(d + '/none')); r.ls2 = await code(f.list(d + '/a/b/three')); r.mv = await code(f.rename(d + '/none', d + '/x')); return r; }, t.dir),
    { list: ['b/', 'one.txt', 'two.bin'], bytes: [0, 255, 128], after: 'eins', left: ['b'], over: [51], read: 'true ENOENT', dir: 'true EISDIR', made: ['tëxt', 'e,m'], removed: 'true ENOENT', onto: 'true EISDIR', gone: 'true ENOENT', ls: 'true ENOENT', ls2: 'true ENOTDIR', mv: 'true ENOENT' }, 'runtime.files');
});
test('files-of-the-page-and-programs', { v }, async t => {
  await t.files({ 'in.txt': 'from the page é' }); await t.prints(`const fs = require('fs'); console.log(fs.readFileSync('in.txt', 'utf8')); fs.mkdirSync('made/deep', { recursive: true }); fs.writeFileSync('made/deep/out', 'from the program')`, 'from the page é\n', 'a file that the page wrote'); t.is(await t.read('made/deep/out'), 'from the program', 'a file that a program wrote');
});
test('watch-of-the-page', { v }, async t => {
  await t.folder('low/er'); await t.eval(d => { globalThis.seen = 0; globalThis.off = runtime.files.watch(d, () => { seen++; }); }, t.dir); t.is(await t.eval(() => typeof off), 'function', 'what files.watch gives back'); await t.sleep(200); await t.node(`require('fs').writeFileSync('low/er/x', '1')`); await t.page.waitForFunction(() => seen > 0, null, { timeout: 3000, polling: 30 }).catch(() => t.fail('files.watch said nothing within 3 s of a program writing a file two folders below'));
  await t.eval(() => { off(); }); await t.sleep(200); const n = await t.eval(() => seen); await t.node(`require('fs').writeFileSync('y', '1')`, { as: 'main.js' }); await t.sleep(300); t.is(await t.eval(() => seen), n, 'how often files.watch called after it was ended');
});
test('links-opened', { v }, async t => {
  await t.eval(() => { globalThis.links = []; globalThis.off = runtime.onLink(a => links.push(a)); }); await t.node(`const { spawnSync } = require('child_process'); spawnSync('xdg-open', ['http://a.example/?x=1&y=2']); spawnSync('open', ['http://b.example/'])`); await t.sleep(300); t.is(await t.eval(() => { off(); return links; }), ['http://a.example/?x=1&y=2', 'http://b.example/'], 'what onLink was told'); await t.run('xdg-open', ['http://c.example/']); await t.sleep(300); t.is(await t.eval(() => links.length), 2, 'how often onLink was told after it was ended');
});
test('headers-of-the-page', { v }, async t => { const h = await t.eval(async () => { const r = await fetch(location.href); return [r.headers.get('cross-origin-opener-policy'), r.headers.get('cross-origin-embedder-policy'), crossOriginIsolated]; }); t.is(h, ['same-origin', 'credentialless', true], 'the headers of the page for trying'); });
test('stop-and-start-again', { v, fresh: true, time: 25000 }, async t => {
  const p = await t.prog(`console.log('up'); setInterval(() => {}, 1e3)`), b = await t.prog(`console.log('up'); for (;;);`, { as: 'b.js' }); await p.until('up'); await b.until('up'); await t.eval(() => runtime.stop()); t.is((await p.end(3000)).code, 137, 'the code of a program after stop()'); t.is((await b.end(3000)).code, 137, 'the code of a busy program after stop()');
  const r = await t.eval(async () => { let m; try { m = await import(new URL('./dist/node-in-a-tab.js', location.href).href); } catch (e) { return './dist/node-in-a-tab.js could not be imported from the page: ' + e.message; } const steps = []; const x = await m.start({ name: 'second', onStage: s => steps.push(s) }); const q = await x.run({ command: 'node', args: ['-p', 'process.env.HOME'] }); let o = ''; q.onOutput(s => { o += s; }); const e = await q.ended; await x.stop(); return { o, code: e.code, steps: steps.length > 0 && steps.every(s => typeof s === 'string') }; });
  t.is(r, { o: '/home/second\n', code: 0, steps: true }, 'start after stop, on the same page');
});
test('start-that-cannot', { v, fresh: true, time: 36000 }, async t => {
  // Without a connection it may still start, if it has all it needs. If not, it has to say so in time.
  await t.eval(() => import(new URL('./dist/node-in-a-tab.js', location.href).href).then(m => { globalThis.startIt = m.start; }, e => { throw new Error('./dist/node-in-a-tab.js could not be imported: ' + e.message); })); await t.eval(() => runtime.stop()); await t.page.context().setOffline(true);
  const r = await t.eval(() => Promise.race([startIt({ name: 'late' }).then(() => 'started', e => e instanceof Error && /\w+ \w+/.test(e.message) ? 'said why' : 'failed without a reason: ' + e), new Promise(f => setTimeout(f, 31000, 'neither started nor failed within 30 s'))])); t.ok(r === 'started' || r === 'said why', 'start without a connection ' + r);
});
