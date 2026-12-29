// The kernel: a worker that knows which programs there are. It never waits for one of them.
import { createMemory, Errno, fail, SLOTS, SLOT0, SLOT_SIZE, S_CWD } from './memory.js';
import { makeSystem, AGAIN, toText, toBytes, S_IFMT, S_IFDIR } from './files.js';
import { SIG, IGNORED } from './signals.js';
import { resolve, MARK, PACKED } from './exec.js';
import { WASM, SCRIPT, NPM } from './machine.js';
import { makePorts } from './ports.js';
import { makePages } from './pages.js';
import { makeSaving } from './save.js';

let part, get, sys, m, sab, given, home, base, programUrl, spare = null, runNumber = 0, watchNumber = 0, ports, pages, saving, stayed = 0, hearing = false;
const programs = new Map(), bySlot = [], packs = new Map(), runs = new Map(), wants = new Map(), asking = new Map();
// The page that uses all this. Where the kernel lives in a frame of its own, it speaks with the page over a port that comes with the start
let line_ = self; const tell = (x, move) => line_.postMessage(x, move);
const files_ = new Map();                                    // what the page is to fetch for us, because only it is where our own files are

const hear = self.onmessage = async ({ data: q, ports: [port] = [] }) => {
  if (q.file) { const f = files_.get(q.file); files_.delete(q.file); if (q.bytes) f.ok(q.bytes); else f.no(new Error(q.why)); return; }
  if (q.start) { if (port) { line_ = port; port.onmessage = hear; } try { await begin(q.start); tell({ started: true }); listen(); } catch (e) { tell({ failed: e instanceof Errno ? e.code : String(e?.message ?? e) }); } return; }
  try {
    let value = calls[q.call](...q.args); if (value instanceof Promise) value = await value;
    if (q.id) tell({ id: q.id, value });
  } catch (e) { if (!q.id) return; tell({ id: q.id, code: e.code ?? 'EIO', text: (e instanceof Errno || !e.message) && given.data.uvErrors[e.code]?.[1] || String(e.message ?? e), where: e.where ?? q.args[0] }); }
  pump();
};

async function begin({ name, key, origins, relay }) {
  tell({ stage: 'Loading Node\'s library.' });
  get = (f) => new Promise((ok, no) => { files_.set(f, { ok: (b) => ok(new Response(b)), no }); tell({ file: f }); });
  const [data, program] = await Promise.all([get('data.json').then((r) => r.json()), get('program.js').then((r) => r.blob())]);
  // Room for every part of the library, which costs nothing until it is filled. The first word says that it is.
  const lib = data.parts.map((p) => new SharedArrayBuffer(Math.ceil(p.size / 4) * 4 + 4)), coming = [];
  part = (i) => coming[i] ??= get(data.parts[i].name).then((r) => r.arrayBuffer()).then((b) => { new Uint8Array(lib[i], 4).set(new Uint8Array(b)); Atomics.store(new Int32Array(lib[i], 0, 1), 0, 1); }).catch((e) => { coming[i] = undefined; throw e; });
  await part(0);
  tell({ stage: 'Making the files.' });
  sab = createMemory(); sys = makeSystem(sab, 0, 1, () => {}); m = sys.m; sys.format();
  saving = makeSaving(sys); data.relay = relay; given = { sab, lib, data }; home = '/home/' + name;
  sys.mkdirs(home, 0o755);
  ports = makePorts({ sys, m, report: { wanted: () => hearing, port: (port, open, run) => tell({ port: { port, open, run: run.id } }) } });
  pages = makePages({ ports, script: data.pageScript, key, addressOf: (port) => origins?.[0].replace('PORT', port) ?? `http://localhost:${port}`, report: { error: (e) => tell({ pageError: e }) } });
  // The browser ends a service worker that has heard nothing for a while, also in the middle of a long answer
  setInterval(() => { if (pages.streaming || stayed) { stayed = pages.streaming; tell({ stay: true }); } }, 15000);
  const put = (p, s) => { sys.writeFile(p, toBytes(s)); sys.chmod(p, 0o755); };
  for (const x of ['node', 'env', 'open', 'ps', ...Object.keys(PACKED)]) put('/usr/bin/' + x, MARK + x + '\n');
  sys.link('/usr/bin/open', '/usr/bin/xdg-open'); sys.mkdir('/usr/local/bin', 0o755); for (const x of ['node', ...Object.keys(PACKED)]) sys.symlink('../../bin/' + x, '/usr/local/bin/' + x); put('/bin/sh', MARK + 'sh\n');      // node is in /usr/local/bin as well, where many look for it
  for (const x of ['echo', 'pwd', 'ls', 'cat', 'mkdir', 'rm', 'cp', 'mv']) put('/bin/' + x, `#!/bin/sh\n${x} "$@"\n`);     // what sh has built in, for programs that start it by name
  sys.mkdirs(parentOf(WASM), 0o755); sys.writeFile(WASM, toBytes(SCRIPT));
  sys.writeFile('/etc/passwd', toBytes(`${name}:x:1000:1000::${home}:/bin/sh\n`));
  sys.writeFile('/etc/group', toBytes(`${name}:x:1000:\n`));
  base = { HOME: home, PATH: '/usr/local/bin:/usr/bin:/bin', USER: name, TERM: 'xterm-256color', LANG: 'en_US.UTF-8' };
  programUrl = URL.createObjectURL(program);
  tell({ stage: 'Starting Node.' });
  await warm();
}

// npm, pnpm and yarn are large. So their files come when one is run for the first time, from the archive that the registry gives
function unpack(name) {
  if (!packs.has(name)) packs.set(name, (async () => {
    const b = new Uint8Array(await new Response((await get(`${name}.tgz`)).body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()), root = `/usr/lib/node_modules/${name}/`, made = new Set();
    const word = (at, n) => { let e = at; while (e < at + n && b[e]) e++; return toText(b.subarray(at, e)); }; let long, n = 0, changed = 0;
    const change = (file, content) => { const [from, to] = NPM[file], s = toText(content); if (!s.includes(from)) throw new Error(`${file} of npm is not as src/machine.js knows it`); changed++; return toBytes(s.replace(from, () => to)); };
    for (let at = 0; at + 512 <= b.length && b[at];) {
      const size = parseInt(word(at + 124, 12), 8) || 0, type = String.fromCharCode(b[at + 156] || 48), before = word(at + 345, 155), entry = long ?? (before ? before + '/' : '') + word(at, 100), content = b.subarray(at + 512, at + 512 + size); long = undefined;
      if (type === 'x') long = /\d+ path=(.*)\n/.exec(toText(content))?.[1]; else if (type === '0') { const file = entry.replace(/^[^/]*\//, ''), p = root + file, d = parentOf(p); if (!made.has(d)) { sys.mkdirs(d, 0o755); made.add(d); } sys.writeFile(p, name === 'npm' && NPM[file] ? change(file, content) : content, { mode: parseInt(word(at + 100, 8), 8) & 0o777 | 0o644 }); }
      at += 512 + Math.ceil(size / 512) * 512; if (++n % 100 === 0) await new Promise((ok) => { setTimeout(ok); });     // others want to be answered meanwhile
    }
    if (name === 'npm' && changed !== Object.keys(NPM).length) throw new Error('npm lacks a file that src/machine.js changes');
    for (const [x, [from, file]] of Object.entries(PACKED)) if (from === name) { sys.chmod(root + file, 0o755); if (toText(sys.readFile('/usr/bin/' + x)).startsWith(MARK)) { sys.unlink('/usr/bin/' + x); sys.symlink(`../lib/node_modules/${name}/${file}`, '/usr/bin/' + x); } }
  })().catch((e) => { packs.delete(name); throw e; }));
  return packs.get(name);
}

// ---- The bell. Everything that happens in shared memory ends here.
const { port1, port2 } = new MessageChannel(); let hop; port1.onmessage = () => hop();
async function listen() { for (;;) { const seen = m.seen(), more = pump(); const r = more ? { async: false } : m.later(seen); if (r.async) await r.value; else await new Promise((f) => { hop = f; port2.postMessage(0); }); } }
function pump() {
  // One program must never stop the kernel, whatever it does
  const safely = (f) => { try { f(); } catch (e) { console.error('Node in a tab, kernel:', e instanceof Errno ? e.code : e); } };
  let n = 0, q;                                              // and nobody's questions keep it from the others
  while (n++ < 500 && (q = m.take()) !== undefined) safely(() => { if (q.t === 'watch') changed(q.id); else answer(q); });
  let more = false; safely(() => { more = ports.pump(); });
  for (const r of runs.values()) safely(() => { if (!r.closed) { drain(r); feed(r); } });
  return n > 500 || more;
}

// ---- Programs
// So many programs and threads at once. Each takes 17 MB or more, and one that starts itself again and again must not take the tab down
const MOST = Math.min(SLOTS - 1, 100), freeSlot = () => { if (programs.size >= MOST) return 0; let slot = 1; while (bySlot[slot]) slot++; return slot; };
function warm() {                                           // A worker that has the library loaded already, for whoever comes next
  const worker = new Worker(programUrl), s = { worker, ready: false };
  spare = s;
  return new Promise((ok, no) => { worker.onmessage = () => { s.ready = true; ok(); }; worker.onerror = (e) => { e.preventDefault?.(); if (spare === s) spare = null; no(new Error(`Node's library did not start: ${e.message}`)); }; worker.postMessage({ warm: true, ...given }); });
}
const fullPath = (cwd) => (p) => p[0] === '/' ? p : `${cwd}/${p}`;
function launch({ file, args, env, cwd, parent, run, tty, group, umask = 0o22, fds, own }) {
  if (JSON.stringify([args, env]).length > (2 << 20)) fail('E2BIG');
  const what = resolve(sysFor(parent), file, args, env, fullPath(cwd ?? ownFolder(parent)), 0, own);
  const slot = freeSlot(), began = cwd ?? ownFolder(parent); if (!slot) fail('EAGAIN');
  const pid = sys.newPid();
  sys.openSlot(slot, pid, parent?.slot ?? 0, cwd, umask, tty);
  const p = { pid, slot, parent: parent?.main?.pid ?? parent?.pid ?? 1, heir: parent?.main && parent.pid, run, tty, group: group ?? parent?.group ?? pid, ended: false, args: what.args, env: what.env, since: Date.now() };
  try { fds(slot); } catch (e) { sys.closeSlot(slot); sys.freeSlot(slot); throw e; }
  let w = spare && (spare.ready || what.kind === 'node') ? spare : null;
  if (w) spare = null; else w = { worker: new Worker(programUrl) };
  p.worker = w.worker; programs.set(pid, p); bySlot[slot] = p;
  tell({ born: { pid, parent: p.parent === 1 ? null : p.parent, command: p.args.join(' '), folder: began, since: p.since } });
  listenTo(p);
  p.worker.onerror = (e) => { e.preventDefault?.(); if (p.ended) return; try { sys.give(slot, 2, 0, 900); sys.write(900, toBytes(`${e.message}\n`)); sys.close(900); } catch { /* it had none */ } end(p, 1, 0); };
  const go = () => p.worker.postMessage({ run: { slot, pid, ppid: p.parent, kind: what.kind, exe: what.exe, args: what.args, env: what.env, umask }, ...given });
  if (what.pack) unpack(what.pack).then(() => { if (!p.ended) go(); }, (e) => { if (p.ended) return; try { sys.give(slot, 2, 0, 900); sys.write(900, toBytes(`${what.pack} can't be loaded: ${e.message ?? e.code}\n`)); sys.close(900); } catch { /* it has none */ } tell({ run: p.run.id, alive: true }); end(p, 1, 0); }); else go();
  if (!spare) warm().catch(() => {});
  return p;
}
const sysFor = (parent) => { const s = Object.create(sys); s.stat = (p) => { const x = sys.stat(p); if (parent && (x.mode & S_IFMT) === S_IFDIR) fail('EACCES'); return x; }; return s; };

// A thread is a program with a slot of its own and the files of the one that it belongs to. Nobody else can see it
function thread(by, { number, spec, port }) {
  const main = by.main ?? by, slot = freeSlot();
  if (!slot) return m.post(by.slot, { t: 'threadExit', number, code: 1, error: 'ERR_WORKER_INIT_FAILED', why: 'EAGAIN' });
  const pid = sys.newPid(); sys.openThread(slot, pid, main.slot);
  const p = { pid, slot, main, by, number, parent: main.parent, run: main.run, tty: main.tty, group: main.group, ended: false, worker: new Worker(programUrl) };
  programs.set(pid, p); bySlot[slot] = p; listenTo(p);
  p.worker.onerror = (e) => { e.preventDefault?.(); if (!p.ended) { console.error('Node in a tab, a thread:', e.message); end(p, 1, 0); } };
  p.worker.postMessage({ run: { slot, pid, process: main.pid, ppid: main.parent, kind: 'node', exe: '/usr/bin/node', args: ['node'], umask: 0o22, thread: number, port, ...spec }, ...given }, port ? [port] : []);
}
const listenTo = (p) => { p.worker.onmessage = ({ data: x }) => { if (p.ended) return; if (x.thread) thread(p, x.thread); else if (x.asks) { p.asks = x.asks; p.asks.onmessage = ({ data, ports: [reply] }) => tell({ relayAsks: true, question: data.question }, [reply]); } else if (x.stop) for (const t of programs.values()) if (t.by === p && t.number === x.stop) end(t, 1, 0); }; };

function end(p, code, signal) {
  if (p.ended) return; p.ended = true;
  for (const t of [...programs.values()]) if (t.by === p) end(t, 1, 0);
  m.markEnded(p.slot);                                      // from here on it changes nothing
  p.worker.terminate(); ports.ended(p); p.asks?.close();
  sys.closeSlot(p.slot); sys.freeSlot(p.slot); bySlot[p.slot] = undefined; programs.delete(p.pid); if (!p.main) tell({ died: p.pid });
  if (p.main) { if (!p.by.ended) try { m.post(p.by.slot, { t: 'threadExit', number: p.number, code }); } catch { /* no room for it at all */ } return; }
  const parent = programs.get(p.heir ?? p.parent);
  if (parent) try { m.post(parent.slot, { t: 'exit', pid: p.pid, code, signal }); } catch { /* no room for it at all */ }
  const r = p.run;
  if (r.main === p) {
    drain(r, true); r.over = true; r.code = signal ? 128 + signal : code; r.serves = treeOf(r).some((x) => ports.serves(x)); if (!r.asked) told(r);
    if (r.tty && !r.asked) for (const x of visible()) if (x.tty === r.tty) deliver(x, SIG.SIGHUP);
  }
  let left = false; for (const x of programs.values()) if (x.run === r) left = true;
  if (!left && r.over) { told(r); tell({ run: r.id, empty: true }); }
  if (!left && r.over && !r.closed) { r.closed = true; drain(r, true); if (r.tty) sys.tty.unref(r.tty); else { sys.close(r.out); if (r.in !== undefined) sys.close(r.in); } runs.delete(r.id); }
}
// After ask() a program has ended when all it started have, too
const told = (r) => { if (!r.told) { r.told = true; tell({ run: r.id, ended: r.code, serves: !!r.serves }); } };
function deliver(p, sig) {
  if (p.ended || !sig) return;
  if (sig !== SIG.SIGKILL && sys.handles(p.slot, sig)) m.post(p.slot, { t: 'signal', sig }); else if (sig === SIG.SIGKILL || !IGNORED.has(sig)) end(p, null, sig);
}
const visible = () => [...programs.values()].filter((p) => !p.main);
const treeOf = (r) => visible().filter((p) => p.run === r);

// ---- What programs ask
function answer(q) {
  const p = programs.get(q.pid); if (!p || p.ended) return;
  const back = (x) => { if (q.id) m.post(p.slot, { t: 'answer', id: q.id, ...x }); };
  try {
    switch (q.q) {
      case 'spawn': {
        const s = q.spec, group = s.group === 'new' ? undefined : s.group ?? p.group;
        const c = launch({ file: s.file, args: s.args, env: s.env, cwd: s.cwd ? cwdOf(p.main ?? p, s.cwd) : undefined, parent: { ...p, group }, run: p.run, tty: s.away ? 0 : p.tty, umask: s.umask, own: s.own, fds: (slot) => { for (const [to, from] of s.fds) sys.give(p.slot, from, slot, to); } });
        if (s.front && p.tty) sys.tty.front(p.tty, c.group);
        return back({ pid: c.pid });
      }
      case 'kill': {
        const targets = q.to > 0 ? visible().filter((x) => x.pid === q.to) : visible().filter((x) => q.to === 0 ? x.group === p.group : q.to === -1 || x.group === -q.to);
        if (!targets.length) fail('ESRCH');
        const others = targets.filter((x) => x !== p), kill = (x) => {
          // ask() gives everything the same 5 seconds. A shell that insists earlier, as bash does, waits for that as well
          const left = q.sig === SIG.SIGKILL && x.asked && p.run === x.run ? x.asked + 5000 - Date.now() : 0; if (left > 0) setTimeout(deliver, left, x, q.sig); else if (!(q.sig === SIG.SIGTERM && x.asked)) deliver(x, q.sig);
        }; for (const x of others) kill(x);      // it was asked by ask() already, and the second time ends many programs at once
        if (!p.ended) { back({}); if (others.length < targets.length) deliver(p, q.sig); } return;
      }
      case 'exit': return end(p, q.code, q.signal ?? 0);
      case 'raw': { const r = p.run; if (r.tty && r.line.length) { r.typed.push(toBytes(r.line.join(''))); r.line = []; feed(r); } return; }      // the beginning of a line that was typed ahead
      case 'alive': if (p.run.main === p) tell({ run: p.run.id, alive: true }); return;
      case 'library': part(q.part).then(() => back({}), (e) => back({ error: 'EIO', text: String(e.message ?? e) })).catch(() => { /* the asker has ended */ }); return;
      case 'bind': return back(ports.bind(p, q));
      case 'listen': ports.listen(p, q.port); return back({});
      case 'unbind': return ports.unbind(p, q.port);
      case 'connect': return back({ port: ports.connect(p.slot, q.fd, q) });
      case 'hand': { const to = programs.get(q.to); if (!to || to.ended) fail('EPIPE'); const { kind, own, peer } = q; m.post(to.slot, { t: 'handed', from: p.pid, kind, own, peer, ...(kind === 'server' ? { port: ports.share(q.port, p, to) } : { fd: sys.give(p.slot, q.fd, to.slot, -1) }) }); return back({}); }
      case 'programs': return back({ list: visible().map((x) => ({ ...q.env && { env: x.env }, pid: x.pid, ppid: x.parent, group: x.group, tty: x.tty ? sys.tty.get(x.tty).number : 0, args: x.args, since: x.since })) });
      case 'link': tell({ link: q.address }); return back({});
      // A host refuses web pages, and may the relay have it? The page is asked once, however many wait
      case 'refused': {
        if (sys.recall('relay:' + q.host)) return back({ yes: true });
        const reply = (yes) => { if (!p.ended) back({ yes }); }, waiting = asking.get(q.host); if (waiting) waiting.push(reply); else { asking.set(q.host, [reply]); tell({ refused: q.host, of: p.run.id }); } return;
      }
      // Told of once a second at most for each host and program
      case 'noAnswer': { const last = (p.run.unanswered ??= new Map()); if (Date.now() - (last.get(q.host) ?? -1000) < 1000) return; last.set(q.host, Date.now()); tell({ noAnswer: { host: q.host, why: q.why }, of: p.run.id }); return; }
    }
  } catch (e) { if (!(e instanceof Errno)) throw e; back({ error: e.code }); }
}
const ownFolder = (p) => { try { return sys.pathOf(m.I[SLOT0 + p.slot * SLOT_SIZE + S_CWD]); } catch { return '/nowhere'; } };       // it may have been removed
function cwdOf(p, path) {                                   // seen from the program's own folder
  const own = ownFolder(p), full = path[0] === '/' ? path : own + '/' + path; if (sys.what(full) !== 1) fail(sys.exists(full) ? 'ENOTDIR' : 'ENOENT'); return sys.realpath(full);
}

// ---- What is printed and typed
// The page says what it has dealt with. Until then no more than 1 MB is on its way, or an endless program would drown it.
const AHEAD = 1 << 20, scratch = new Uint8Array(65536);
function drain(r, last) {                                   // `last`: a program has ended, and what it left is told now. That is at most one pipe full
  let left = last ? 65536 : Infinity;
  while (left > 0 && (last || r.ahead < AHEAD)) {
    let b;
    if (r.tty) b = sys.tty.take(r.tty); else { const k = sys.read(r.out, scratch, 0, 65536); b = k > 0 ? scratch.slice(0, k) : null; }
    if (!b) return;
    left -= b.length; r.ahead += b.length; tell({ run: r.id, bytes: b }, [b.buffer]);
  }
}
function feed(r) {
  while (r.typed.length) {
    const b = r.typed[0]; let k;
    if (r.over && !r.tty) { r.typed.length = 0; break; }
    if (b === null) { if (r.in !== undefined) { sys.close(r.in); r.in = undefined; } r.typed.length = 0; return; }
    try { k = r.tty ? sys.tty.type(r.tty, b) : sys.write(r.in, b); } catch { r.typed.length = 0; return; }
    if (k <= 0) { r.waiting = true; return; }
    if (k < b.length) r.typed[0] = b.subarray(k); else r.typed.shift();
  }
}
// Lines are kept until Enter, unless a program has asked for raw keys
function type(r, text) {
  if (!text) return;
  if (!r.tty) { r.typed.push(toBytes(text)); return; }
  const { raw, front } = sys.tty.get(r.tty);
  if (raw) { if (r.line.length) { r.typed.push(toBytes(r.line.join(''))); r.line = []; } r.typed.push(toBytes(text)); return; }      // with what was typed ahead
  const echo = (s) => { drain(r); sys.tty.echo(r.tty, toBytes(s)); };
  for (const c of text) {
    const n = c.codePointAt(0);
    if (n === 3 || n === 28) { r.line = []; echo(n === 3 ? '^C' : '^\\'); r.typed.length = 0; sys.tty.flush(r.tty); for (const p of treeOf(r)) if (p.tty === r.tty && p.group === front) deliver(p, n === 3 ? SIG.SIGINT : SIG.SIGQUIT); }
    else if (n === 4) { if (r.line.length) { r.typed.push(toBytes(r.line.join(''))); r.line = []; } else sys.tty.eof(r.tty); }
    else if (n === 26) { /* Ctrl+Z does nothing */ }
    else if (n === 127 || n === 8) { const x = r.line.pop(); if (x !== undefined) echo('\b \b'.repeat(wide(x))); }
    else if (n === 21) { for (const x of r.line.reverse()) echo('\b \b'.repeat(wide(x))); r.line = []; }
    else if (n === 13 || n === 10) { echo('\n'); r.typed.push(toBytes(r.line.join('') + '\n')); r.line = []; }
    else { r.line.push(c); echo(n < 32 && n !== 9 ? '^' + String.fromCharCode(n + 64) : c); }
  }
}
const wide = (c) => c.codePointAt(0) < 32 ? 2 : /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]|[\u{1f300}-\u{1faff}]/u.test(c) ? 2 : /\p{M}/u.test(c) ? 0 : 1;

// ---- Watching for the page: always the whole folder. One that isn't there is waited for.
function look(w) {
  if (w.at) sys.unwatch(w.at); w.at = ++watchNumber; let p = w.path; w.found = true;
  for (;;) { try { sys.watch(p, true, w.at); break; } catch { w.found = false; p = p.replace(/\/[^/]*$/, '') || '/'; } }
}
function changed(id) {
  for (const w of wants.values()) if (w.at === id) {
    const was = w.found; if (!was || !sys.exists(w.path)) look(w);
    if ((was || w.found) && !w.told) { w.told = true; setTimeout(() => { w.told = false; tell({ watch: w.id }); }, 10); }
  }
}

// ---- What the page asks
const parentOf = (p) => p.replace(/\/+$/, '').replace(/\/[^/]*$/, '') || '/';
const full = (p) => { if (typeof p !== 'string' || p[0] !== '/') fail('EINVAL'); return p; };
const calls = {
  run({ id, command, args = [], folder = home, env = {}, size }) {
    if (sys.what(folder) !== 1) throw Object.assign(new Error(), { code: sys.exists(folder) ? 'ENOTDIR' : 'ENOENT', where: folder });
    const named = command; if (command === 'shell') command = '/bin/sh';       // this one, whatever PATH says
    const r = { id, typed: [], line: [], tty: 0, over: false, ahead: 0 }; runs.set(id, r);
    const e = { ...base }; for (const k in env) if (env[k] !== undefined) e[k] = String(env[k]);
    args = args.map(String);
    let give;
    if (size) { r.tty = sys.newTty(size.cols, size.rows, ++runNumber); give = (slot) => sys.tty.openFor(r.tty, slot, [0, 1, 2]); }
    else { const [a, b] = sys.pipe(), [c, d] = sys.pipe(); r.in = b; r.out = c; give = (slot) => { sys.give(0, a, slot, 0); sys.give(0, d, slot, 1); sys.give(0, d, slot, 2); }; r.given = [a, d]; }
    let code, why;
    try {
      r.main = launch({ file: command, args: [named === 'shell' ? 'sh' : command, ...args], env: e, cwd: folder, run: r, tty: r.tty, fds: give, own: named === 'shell' }); if (r.tty) sys.tty.front(r.tty, r.main.pid);
    } catch (x) {
      if (!(x instanceof Errno)) throw x;
      if (x.code === 'ENOENT') { code = 127; why = command.includes('/') ? `sh: ${command}: No such file or directory` : `sh: ${command}: command not found`; } else { code = 126; why = `sh: ${command}: ${given.data.uvErrors[x.code]?.[1] ?? x.code}`; }
    }
    if (r.given) for (const fd of r.given) sys.close(fd);
    if (code !== undefined) { tell({ run: id, alive: true }); tell({ run: id, bytes: toBytes(why + (size ? '\r\n' : '\n')) }); tell({ run: id, ended: code }); runs.delete(id); if (r.tty) sys.tty.unref(r.tty); else { sys.close(r.in); sys.close(r.out); } }
    return r.main?.pid ?? sys.newPid();                      // one that couldn't be started counts as a program too, and has a number that nobody else gets
  },
  type(id, text) { const r = runs.get(id); if (r) { type(r, text); feed(r); } },
  got(id, n) { const r = runs.get(id); if (r) r.ahead -= n; },
  end(id) { const r = runs.get(id); if (r && !r.tty) { r.typed.push(null); feed(r); } },
  resize(id, { cols, rows }) { const r = runs.get(id); if (!r?.tty) return; sys.tty.size(r.tty, cols, rows); for (const p of treeOf(r)) if (p.tty === r.tty) deliver(p, SIG.SIGWINCH); },
  signal(id, sig) { const r = runs.get(id); if (!r) return; if (sig === SIG.SIGTERM) { r.asked = true; for (const p of treeOf(r)) p.asked = Date.now(); } for (const p of treeOf(r)) deliver(p, sig); if (sig === SIG.SIGKILL) for (const p of treeOf(r)) end(p, null, sig); },
  read(path) { const b = sys.readFile(full(path)); if (typeof b === 'number') fail('EINVAL'); return b; },
  write(path, data) { sys.mkdirs(parentOf(full(path)), 0o755); sys.writeFile(path, typeof data === 'string' ? toBytes(data) : data); },
  list(path) { return sys.readdir(full(path)).map(([n]) => ({ name: toText(n), folder: sys.what(sys.join(path, n)) === 1 })); },
  makeFolder(path) { sys.mkdirs(full(path), 0o755); },
  rename(from, to) { sys.rename(full(from), full(to)); },
  remove(path) { sys.removeAll(full(path)); },
  // Of a list that is the same as last time only the key goes to the page, so that a save costs no more when there is much that hasn't changed
  save: async (apart, without) => { const r = await saving.save(home, apart, without), brief = ({ same, pieces, ...x }) => same ? x : { ...x, pieces }; return { ...brief(r), apart: r.apart.map(brief) }; },
  restore: (blob, apart, without) => saving.restore(home, blob, apart, without),
  watch(id, path) { const w = { id, path: full(path) }; wants.set(id, w); look(w); },
  refused(host, yes) { if (yes) sys.keep('relay:' + host, new Uint8Array([1]), true); const waiting = asking.get(host) ?? []; asking.delete(host); for (const reply of waiting) reply(yes); },
  hearPorts() { hearing = true; ports.listening(); },
  line(port, channel) { pages.line(port, channel); },
  addToPages(script) { pages.add(script); },
  // What every worker has in common, in bytes, how many workers there are, with this one, and the address of the programs' workers
  shared() { return { bytes: sab.byteLength + given.lib.reduce((n, b) => n + b.byteLength, 0), workers: programs.size + (spare ? 1 : 0) + 1, address: programUrl }; },
  unwatch(id) { const w = wants.get(id); if (w) { wants.delete(id); sys.unwatch(w.at); } },
};
