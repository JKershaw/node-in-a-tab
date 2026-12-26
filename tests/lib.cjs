'use strict';
// What a test gets as `t`, and what is put into the page for it.
const net = require('net');
const tests = [];
// test(name, { v: version, time: ms, alone, fresh }, fn). `alone`: nothing else runs meanwhile. `fresh`: a runtime of its own.
function test(name, o, fn) {
  if (tests.some(x => x.name === name)) throw new Error('two tests are called ' + name);
  tests.push({ name, time: 10000, ...o, fn });
}
class Wrong extends Error {}
const show = x => typeof x === 'string' ? JSON.stringify(x) : JSON.stringify(x) ?? String(x);
const cut = (s, n = 160) => s.length > n ? s.slice(0, n) + '…' : s;
function same(a, b) {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b || Array.isArray(a) !== Array.isArray(b)) return false;
  const k = Object.keys(a), l = Object.keys(b);
  return k.length === l.length && k.every(x => Object.hasOwn(b, x) && same(a[x], b[x]));
}
function differ(got, want) {
  if (typeof got === 'string' && typeof want === 'string' && (got.length > 120 || want.length > 120)) {
    let i = 0; while (got[i] === want[i] && i < got.length) i++;
    const from = Math.max(0, i - 25);
    return `differs at character ${i}: got ${show(cut(got.slice(from), 130))}, Node gives ${show(cut(want.slice(from), 130))}`;
  }
  return `got ${cut(show(got))}, should be ${cut(show(want))}`;
}

// Runs in the page, before anything else. Uses only what the pages call firm.
function inPage() {
  const progs = [], ports = [], waiters = new Set();
  const wake = () => { for (const w of [...waiters]) w(); };
  const wait = (check, ms, what) => new Promise((ok, no) => {
    const look = () => { let r; try { r = check(); } catch (e) { waiters.delete(look); clearTimeout(clock); return no(e); } if (r) { waiters.delete(look); clearTimeout(clock); ok(r); } };
    const clock = setTimeout(() => { waiters.delete(look); no(new Error('WRONG ' + what())); }, ms);
    waiters.add(look); look();
  });
  const T = globalThis.__t = {
    progs, ports,
    begin() { if (!T.off) T.off = runtime.onPort(e => { ports.push(e); wake(); }); },
    async start(o) {
      const program = await runtime.run(o), r = { program, raw: '', text: '', code: undefined }; progs.push(r);
      r.off = program.onOutput(x => { r.raw += x; r.text = r.raw.includes('\x1b') ? r.raw.replace(/\x1b\[[\d;]*m/g, '') : r.raw; wake(); });
      program.ended.then(e => { r.code = e.code; r.at = performance.now(); wake(); });
      return progs.length - 1;
    },
    until: (i, source, flags, ms, from) => { const r = progs[i], re = new RegExp(source, flags); return wait(() => { const m = re.exec(r.text.slice(from)); if (m) return { end: from + m.index + m[0].length, text: m[0], groups: [...m] };
      if (r.code !== undefined) throw new Error(`WRONG the program ended with ${r.code} before it printed ${re}; it printed ${JSON.stringify(r.text.slice(-300))}`); }, ms, () => `${ms / 1000} s passed and the program did not print ${re}; it printed ${JSON.stringify(r.text.slice(-300))}`); },
    end: (i, ms) => wait(() => progs[i].code !== undefined && { code: progs[i].code, out: progs[i].text }, ms, () => `the program had not ended after ${ms / 1000} s; it printed ${JSON.stringify(progs[i].text.slice(-300))}`),
    port: (port, open, ms, skip) => wait(() => { const e = ports.filter(e => e.port === port && e.open === open)[skip]; return e && { address: e.address, prog: progs.findIndex(r => r.program === e.program) }; }, ms, () => `onPort did not say within ${ms / 1000} s that port ${port} ${open ? 'opened' : 'closed'}`),
    async clean() { for (const r of progs) { try { r.off(); } catch {} try { r.program.force().catch(() => {}); } catch {} }
      await wait(() => progs.every(r => r.code !== undefined), 3000, () => 'a program was not over 3 s after force()'); progs.length = 0; ports.length = 0; },
  };
}

const used = new Set();
const free = port => new Promise(ok => { const s = net.createServer().on('error', () => ok(false)).listen(port, () => s.close(() => ok(true))); });
async function freePort() { for (;;) { const p = 20000 + Math.floor(Math.random() * 10000); if (!used.has(p) && await free(p)) { used.add(p); return p; } } }

class Prog {
  constructor(t, i) { this.t = t; this.i = i; this.from = 0; }
  // Waits until the output, from where the last `until` stopped, fits `re`.
  async until(re, ms = 6000) { if (typeof re === 'string') re = new RegExp(re.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')); const m = await this.t.call('until', this.i, re.source, re.flags, ms, this.from); this.from = m.end; return m.groups; }
  end(ms = 8000) { return this.t.call('end', this.i, ms); }
  // `out` and `end` give the text without colours, `raw` with them
  raw() { return this.t.page.evaluate(i => __t.progs[i].raw, this.i); }
  out() { return this.t.page.evaluate(i => __t.progs[i].text, this.i); }
  over() { return this.t.page.evaluate(i => __t.progs[i].code !== undefined, this.i); }
  #do(m, ...a) { return this.t.page.evaluate(([i, m, a]) => __t.progs[i].program[m](...a), [this.i, m, a]); }
  write(s) { return this.#do('write', s); } endInput() { return this.#do('end'); } resize(cols, rows) { return this.#do('resize', { cols, rows }); }
  ask() { return this.#do('ask'); } force() { return this.#do('force'); }
}
class T {
  constructor(name, page, base) { this.name = name; this.page = page; this.base = base; this.dir = '/tmp/t-' + name + '-' + Math.random().toString(36).slice(2, 6);  }
  fail(m) { throw new Wrong(m); }
  ok(x, m) { if (!x) throw new Wrong(m); }
  is(got, want, what) { if (!same(got, want)) throw new Wrong(`${what}: ${differ(got, want)}`); }
  has(s, re, what) { if (typeof re === 'string' ? !s.includes(re) : !re.test(s)) throw new Wrong(`${what}: ${show(cut(s, 250))} has no ${typeof re === 'string' ? show(re) : re}`); }
  call(m, ...a) { return this.page.evaluate(([m, a]) => __t[m](...a), [m, a]); }
  eval(fn, arg) { return this.page.evaluate(fn, arg); }
  sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
  port() { return freePort(); }
  path(p) { return p.startsWith('/') ? p : this.dir + '/' + p; }
  folder(p) { return this.page.evaluate(p => runtime.files.makeFolder(p), this.path(p)); }
  // Writes files; the folders come with them. `data` is text, or bytes as an array.
  async files(all) { await this.folder(this.dir); for (const [p, data] of Object.entries(all)) { const f = this.path(p);
    await this.page.evaluate(([f, d]) => runtime.files.write(f, typeof d === 'string' ? new TextEncoder().encode(d) : new Uint8Array(d)), [f, typeof data === 'string' ? data : [...data]]); } }
  read(p) { return this.page.evaluate(p => runtime.files.read(p).then(b => new TextDecoder().decode(b)), this.path(p)); }
  async names(p = '.') { return (await this.page.evaluate(p => runtime.files.list(p).then(l => l.map(x => x.name)), p === '.' ? this.dir : this.path(p))).sort(); }
  async start(command, args = [], o = {}) { await this.folder(this.dir); return new Prog(this, await this.call('start', { command, args, folder: this.dir, ...o })); }
  async run(command, args, o = {}) { const { ms, ...r } = o; return (await this.start(command, args, r)).end(ms); }
  // A program: written as main.js (or `as`) and run. `node` waits for its end, `prog` does not.
  async prog(code, o = {}) { const { files = {}, args = [], as = 'main.js', ms, ...r } = o; await this.files({ ...files, [as]: code }); return this.start('node', [as, ...args], r); }
  async node(code, o = {}) { return (await this.prog(code, o)).end(o.ms); }
  // Runs a program that has to end with 0 and to print exactly this.
  async prints(code, want, what, o) { const r = await this.node(code, o); if (r.code !== 0 && r.out !== want) this.fail(`${what}: the program ended with ${r.code} and printed ${show(cut(r.out, 300))}`); this.is(r.out, want, what); this.is(r.code, 0, what + ', the exit code'); }
  // Runs a program that has to end with 0 and to print JSON.
  async json(code, want, what, o) { const r = await this.node(code, o); let v; try { v = JSON.parse(r.out); } catch { this.fail(`${what}: the program ended with ${r.code} and printed ${show(cut(r.out, 300))}`); }
    for (const k of Object.keys(want)) if (!same(v[k], want[k])) this.fail(`${what}, ${k}: ${differ(v[k], want[k])}`); this.is(r.code, 0, what + ', the exit code'); return v; }
  opened(port, ms = 8000, skip = 0) { return this.call('port', port, true, ms, skip); }
  closed(port, ms = 5000, skip = 0) { return this.call('port', port, false, ms, skip); }
  // Shows an address in a frame of the page
  async frame(address) { const h = await this.page.evaluateHandle(a => { const f = document.createElement('iframe'); f.src = a; f.style.width = f.style.height = '400px'; document.body.append(f); return f; }, address); const f = await h.asElement().contentFrame(); f.box = h; return f; }
  async text(frame, sel, want, what, ms = 6000) { try { await frame.waitForFunction(([s, w]) => document.querySelector(s)?.textContent === w, [sel, want], { timeout: ms, polling: 30 }); }
    catch { const got = await Promise.race([frame.evaluate(s => document.querySelector(s)?.textContent ?? 'a page with ' + (document.body?.textContent ?? 'nothing'), sel).catch(e => 'no page'), this.sleep(1000)]); this.fail(`${what}: the frame shows ${show(cut(String(got)))} in ${sel}, should be ${show(want)}`); } }
}
// What Node prints about an error, without what may differ: its own line numbers, and which 24 it is.
const plain = s => s.replace(/\r\n/g, '\n').replace(/(node:[\w/]+):\d+(:\d+)?/g, '$1').replace(/Node\.js v24\.\d+\.\d+/g, 'Node.js v24').replace(/\(node:\d+\)/g, '(node:PID)');
// The same without the frames inside Node
const own = s => plain(s).split('\n').filter(l => !/^\s+at (.*[( ])?node:|^\s+\.\.\. \d+ lines matching/.test(l)).join('\n');
module.exports = { tests, test, T, Wrong, inPage, plain, own, js: String.raw };
