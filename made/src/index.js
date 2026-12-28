// What a page calls. Everything firm that calls.md says is here, and passed on to the kernel.
import { SIG } from './signals.js';
import { MAX_BYTES } from './memory.js';
import { measure, limit, withoutShared } from './figures.js';

const NEEDS = 'It needs Chrome or Edge, and a page that is served with the headers Cross-Origin-Opener-Policy: same-origin and Cross-Origin-Embedder-Policy: credentialless.';
const SMALL = '/node-in-a-tab.html';                       // the small page, at the address of each port
const SILENT = 5;                                            // seconds without an answer, and the process of the programs counts as ended
const PATIENCE = 20;                                         // milliseconds that figures() waits for the kernel
const HISTORY = 4 << 20;                                   // characters that are kept for somebody who calls onOutput later

// What the page's own functions throw is the page's business, and must not keep others from hearing
const call = (fn, x) => { try { fn(x); } catch (e) { reportError(e); } };

// Where the page of a port is: on this computer below localhost, elsewhere below the domain that was given
function domain(name, pages) {
  const label = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(name) && name.length < 50 ? name : `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'x'}-${[...name].reduce((h, c) => Math.imul(h ^ c.codePointAt(0), 16777619) >>> 0, 0x811c9dc5).toString(36)}`;
  if (pages) { const [, scheme, host] = /^(?:(https?:)\/\/)?(?:\*\.)?([^/]+)/.exec(String(pages)) ?? []; if (!host) throw new Error('pages has to be a domain, such as example.net'); return (port) => `${scheme ?? globalThis.location.protocol}//${port}--${label}.${host}`; }
  const { hostname, protocol, port: number } = globalThis.location ?? {};
  return /^(localhost|.*\.localhost|127\.0\.0\.1|\[::1\])$/.test(hostname ?? '') ? (port) => `${protocol}//${port}--${label}.localhost${number ? `:${number}` : ''}` : null;
}

const DIED = 'Every program has ended, because one of them used up the memory that the browser gives. Start it again to go on. What was not saved is lost.';
// Where the kernel lives, and with it all programs. A program that uses up its memory makes the browser end the whole process. So they
// get a hidden frame at an address of its own, which the browser gives a process of its own, and the page that uses all this goes on.
// Without a domain for the pages, or where the browser doesn't let that frame share memory, they live in the page's own process.
async function makeHouse(where, fetched) {
  const own = () => {
    const w = new Worker(new URL('./kernel.js', import.meta.url), { name: 'kernel' }), house = { kernel: w, begin: (x) => w.postMessage(x), end: () => w.terminate(), onEnd: () => {}, limit: limit(), measure, shared: true };
    w.onerror = (e) => { e.preventDefault?.(); house.onEnd(e.message || 'kernel.js could not be loaded.'); }; return house;
  };
  if (!where || typeof document === 'undefined') return own();
  const code = fetched('kernel.js'), f = document.createElement('iframe'); code.catch(() => {});
  // Not `hidden`: a browser gives less of the computer to a process of which nothing can be seen. So it is one pixel that lets everything through
  f.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;border:0;opacity:0;pointer-events:none'; f.tabIndex = -1; f.setAttribute('aria-hidden', 'true'); f.title = 'Node'; f.allow = 'cross-origin-isolated'; f.src = `${where(0)}${SMALL}?kernel`;
  const there = await new Promise((ok) => { const hear = ({ source, data }) => { if (source !== f.contentWindow || data?.nodeInATab !== 'kernel') return; globalThis.removeEventListener('message', hear); ok(data.can && data); }; globalThis.addEventListener('message', hear); setTimeout(ok, 5000, false); (document.body ?? document.documentElement).append(f); });
  if (!there) { f.remove(); return own(); }
  const { port1, port2 } = new MessageChannel(), house = { kernel: port1, begin: (x) => f.contentWindow.postMessage({ nodeInATab: 'kernel', code: source, start: x }, where(0), [port2]), end: () => { clearInterval(asking); globalThis.removeEventListener('message', answered); port1.close(); f.remove(); }, onEnd: () => {}, limit: there.limit, measure: () => new Promise((ok, no) => { const c = new MessageChannel(); c.port1.onmessage = ({ data }) => { c.port1.close(); data.parts ? ok(data.parts) : no(new Error(data.why)); }; f.contentWindow.postMessage({ nodeInATab: 'memory' }, where(0), [c.port2]); }) }, source = await code.catch((e) => { f.remove(); throw e; });
  // Nobody tells a page that the process of a frame has ended, so it asks every second. The frame has nothing else to do and answers at
  // once. Turns are counted and not the time, because a computer that was asleep, or a page that was, hasn't asked anybody meanwhile
  let silent = 0; const answered = ({ source, data }) => { if (source === f.contentWindow && data?.nodeInATab === 'there') silent = 0; }, asking = setInterval(() => { if (++silent > SILENT) house.onEnd('its process has ended.'); else f.contentWindow?.postMessage({ nodeInATab: 'there' }, where(0)); }, 1000);
  globalThis.addEventListener('message', answered);
  return house;
}

export async function start({ name = 'user', onStage = () => {}, relay, pages } = {}) {
  if (typeof name !== 'string' || !/^[^/\0\s:]+$/.test(name) || name === '.' || name === '..') throw new Error('The name can\'t be used for a home folder. It may have no space, colon or slash in it.');
  if (!globalThis.crossOriginIsolated || typeof SharedArrayBuffer !== 'function') throw new Error(`Node can't start, because this page may not share memory between its workers. ${NEEDS}`);
  if (typeof Atomics.waitAsync !== 'function' || !('grow' in SharedArrayBuffer.prototype)) throw new Error(`Node can't start, because this browser lacks something. ${NEEDS}`);
  const where = domain(name, pages);
  if (!where) onStage('Pages of programs can\'t be shown here, because no domain was given for them. Everything else works.');
  onStage('Starting the kernel.');
  const folder = new URL('./', import.meta.url), fetched = async (f) => { const r = await fetch(new URL(f, folder)); if (!r.ok) throw new Error(`${f} could not be loaded: the server answered ${r.status}.`); return r.arrayBuffer(); };
  const house = await makeHouse(where, fetched); let kernel = house.kernel, dead = false;
  const answers = new Map(), programs = new Map(), watchers = new Map(), links = new Set(), onPorts = new Set(), onErrors = new Set(), onUnanswered = new Set(), frames = new Map(), open = new Set(), processes = new Map(), connected = new Map(), key = crypto.randomUUID();
  let number = 0, stopped = false, started, told = Promise.resolve();
  const ready = new Promise((ok, no) => {
    const timer = setTimeout(() => no(new Error('Node did not start within 30 seconds. Loading it again may help, or a quicker connection.')), 29000);
    started = (e) => { clearTimeout(timer); e ? no(e) : ok(); };
  });
  house.onEnd = (why) => { started(new Error(`Node can't start: ${why}`)); console.error('Node in a tab:', why); };
  // What the module of a relay asks the page: relay.answer runs here, and what it gives or throws goes back on the question's own port
  const answerRelay = async (question, port) => {
    let back; try { if (typeof relay?.answer !== 'function') throw new Error('start was given no relay.answer'); back = { value: await relay.answer(question) }; } catch (e) { back = { error: { message: String(e?.message ?? e), code: typeof e?.code === 'string' || (typeof e?.code === 'number' && !(e instanceof DOMException)) ? e.code : undefined } }; }
    try { port.postMessage(back); } catch (e) { port.postMessage({ error: { message: `what relay.answer gave can't be sent: ${e.message}` } }); }
    port.close();
  };
  // A host that isn't on the list refuses web pages. Only `true` puts it there
  const askRefused = async (host, run) => {
    let yes = false; try { yes = await relay.refused({ host, program: programs.get(run)?.program ?? null }) === true; } catch (e) { reportError(e); }
    tell('refused', host, yes);
  };
  kernel.onmessage = ({ data: x, ports: [port] = [] }) => {
    if (x.relayAsks) return void answerRelay(x.question, port);
    if (x.refused !== undefined) return void askRefused(x.refused, x.of);
    if (x.noAnswer) { for (const fn of [...onUnanswered]) call(fn, { host: x.noAnswer.host, program: programs.get(x.of)?.program ?? null, why: x.noAnswer.why }); return; }
    if (x.id) { const a = answers.get(x.id); answers.delete(x.id); if (x.code) a.no(Object.assign(new Error(`${x.code}: ${x.text}${typeof x.where === 'string' ? `, '${x.where}'` : ''}`), { code: x.code }, typeof x.where === 'string' ? { path: x.where } : {})); else a.ok(x.value); }
    else if (x.run) programs.get(x.run)?.hear(x);
    else if (x.watch) { const fn = watchers.get(x.watch); if (fn) call(fn); }
    else if (x.link !== undefined) for (const fn of [...links]) call(fn, x.link);
    else if (x.port) { if (x.port.open) { open.add(x.port.port); showFrom(x.port.port); } else { open.delete(x.port.port); setTimeout(forget, 30000, x.port.port); } const p = { port: x.port.port, open: x.port.open, address: where?.(x.port.port), program: programs.get(x.port.run)?.program }; told = told.then(() => p.open && connected.get(p.port)).then(() => { if (!stopped) for (const fn of [...onPorts]) call(fn, p); }); }
    else if (x.pageError) for (const fn of [...onErrors]) call(fn, x.pageError);
    else if (x.stay) { for (const f of frames.values()) f.contentWindow?.postMessage({ nodeInATab: 'stay' }, '*'); }
    else if (x.file) fetched(x.file).then((bytes) => kernel.postMessage({ file: x.file, bytes }, [bytes]), (e) => kernel.postMessage({ file: x.file, why: e.message }));
    else if (x.born) processes.set(x.born.pid, x.born); else if (x.died) processes.delete(x.died);
    else if (x.stage) onStage(x.stage); else if (x.started) started(); else if (x.failed) started(new Error(`Node can't start: ${x.failed}`));
  };
  house.begin({ start: { name, key, relay: relay ? { hosts: [...(relay.hosts ?? [])].map((h) => String(h).toLowerCase().replace(/\.$/, '')), module: relay.module && String(relay.module), asks: typeof relay.refused === 'function' } : undefined, origins: where && [where('PORT')] } });
  const gone = () => Object.assign(new Error(dead ? DIED : 'Node in a tab was stopped'), { code: 'ESRCH' });
  const ask = (call, ...args) => new Promise((ok, no) => { if (stopped) return no(gone()); const id = ++number; answers.set(id, { ok, no }); kernel.postMessage({ id, call, args }); });
  const tell = (call, ...args) => { if (!stopped) kernel.postMessage({ call, args }); };
  try { await ready; } catch (e) { house.end(); throw e; }
  // The browser ends the process that all programs live in when one of them has used up its memory. Then nothing answers any more
  house.onEnd = () => { if (stopped) return; dead = true; console.error('Node in a tab:', DIED); over_(); };

  // ---- Pages. For each open port a hidden frame at its address keeps the line between the service worker there and the kernel
  function showFrom(port) {
    if (!where || frames.has(port) || typeof document === 'undefined') return;
    const f = document.createElement('iframe'); f.hidden = true; f.style.display = 'none'; f.setAttribute('aria-hidden', 'true'); f.title = `Port ${port}`; f.src = `${where(port)}${SMALL}?${key}`; frames.set(port, f); (document.body ?? document.documentElement).append(f);
    // A page that is shown at once has to find this frame there. Until it is, the service worker would take the page for one of another tab that
    // has the same address. So a busy computer is waited for. Once the frame has loaded, or can't be, it's a second more at most
    let ok; const there = new Promise((r) => { ok = r; }); there.done = ok; connected.set(port, there); f.addEventListener('load', () => setTimeout(ok, 1000), { once: true }); setTimeout(ok, 10000);
  }
  // Each frame costs the browser a process. A page that is still shown then gets a new one when it asks
  const forget = (port) => { if (!open.has(port)) { frames.get(port)?.remove(); frames.delete(port); } };
  const heard = ({ data: x, source, origin }) => {
    if (typeof x?.nodeInATab !== 'string' || !where) return;
    for (const [port, f] of frames) if (f.contentWindow === source && where(port) === origin) {
      if (x.nodeInATab === 'line') { const c = new MessageChannel(); kernel.postMessage({ call: 'line', args: [port, c.port1] }, [c.port1]); source.postMessage({ nodeInATab: 'line' }, origin, [c.port2]); connected.get(port)?.done(); }
      if (x.nodeInATab === 'failed') connected.get(port)?.done(), console.error(`Node in a tab: the page of port ${port} can't be shown. ${x.why}`);
      return;
    }
    const port = +/\/\/(\d+)/.exec(origin)?.[1]; if (x.nodeInATab === 'whose' && port && where(port) === origin) { showFrom(port); source.postMessage({ nodeInATab: 'whose', key }, origin); }
  };
  globalThis.addEventListener('message', heard);

  function makeProgram(id) {
    const listeners = new Set(), decoder = new TextDecoder('utf-8', { ignoreBOM: true }); let text = [], length = 0, over;
    const say = (s) => {
      if (!s) return; text.push(s); length += s.length;
      if (listeners.size) while (length > HISTORY && text.length > 1) length -= text.shift().length;     // nothing is lost before somebody has listened
      for (const f of [...listeners]) if (f.ready) call(f.fn, s);
    };
    const ended = new Promise((ok) => { over = ok; }); let none; const empty = new Promise((ok) => { none = ok; });
    let alive; const born = new Promise((ok) => { alive = ok; });
    const program = {
      onOutput(fn) { const f = { fn, ready: false }; listeners.add(f); const so = text.join(''); queueMicrotask(() => { if (!listeners.has(f)) return; f.ready = true; const now = text.join(''); if (now || so) call(fn, now); }); return () => { listeners.delete(f); }; },
      async write(t) { tell('type', id, String(t)); }, async end() { tell('end', id); },
      async resize({ cols, rows }) { tell('resize', id, { cols, rows }); },
      async ask() { if (!stopped) await ask('signal', id, SIG.SIGTERM); }, async force() { if (!stopped) await ask('signal', id, SIG.SIGKILL); },
      ended, empty, serves: false,                            // `empty` is done when nothing is left of all that it has started, and `serves` says at its end whether something left behind listens
    };
    return { program, born, hear(x) { if (x.alive) alive(); if (x.bytes) { say(decoder.decode(x.bytes, { stream: true })); tell('got', id, x.bytes.length); } if (x.ended !== undefined) { say(decoder.decode()); alive(); program.serves = !!x.serves; over({ code: x.ended }); } if (x.empty || x.ended === 137) none(); } };
  }
  const bytes = (d) => { if (ArrayBuffer.isView(d)) return new Uint8Array(d.buffer, d.byteOffset, d.byteLength).slice(); if (d instanceof ArrayBuffer || d instanceof SharedArrayBuffer) return new Uint8Array(d).slice(); throw Object.assign(new TypeError('files.write takes bytes or text'), { code: 'ERR_INVALID_ARG_TYPE' }); };
  let saved = new Map();                                    // for each list of pieces that the kernel keeps: number → Blob
  const listOf = (l = []) => typeof l !== 'string' && l?.[Symbol.iterator] ? [...l] : l;
  const notSaved = (why) => Object.assign(new TypeError(`restore takes { pieces, apart, without }, as save gave it: ${why}`), { code: 'ERR_INVALID_ARG_TYPE' });
  // Pieces laid end to end, and where each of them begins
  const whole = (pieces, what) => {
    const isOne = (p) => p instanceof Blob || ArrayBuffer.isView(p) || p instanceof ArrayBuffer, l = isOne(pieces) ? [pieces] : listOf(pieces ?? null); if (!Array.isArray(l) || !l.every(isOne)) throw notSaved(`${what} has to have a list of Blobs`);
    const all = l.map((p) => p instanceof Blob ? p : new Blob([p])), at = new Map(); let n = 0; for (const p of all) { at.set(n, p); n += p.size; } return { one: new Blob(all), at };
  };
  // The browser takes 10 to 20 seconds to say how much memory is in use, and 60 where a program sleeps, such as a shell, or ends meanwhile. So
  // nobody waits for it: a question has it measured anew for the next one. The first time is now, and a second one follows by itself, because
  // the first leaves out workers that could have answered. What all workers share is in the kernel's hand, and isn't in `own`
  let own = null, block = null, measuring = false;
  const size = async () => { block = await ask('shared'); return block; };
  const remeasure = async () => {
    if (measuring) return; measuring = true; const first = own === null;
    try {
      const before = await size(), parts = await house.measure(), after = await size();
      own = withoutShared(parts, { before: before.bytes, after: after.bytes, number: after.workers, ours: house.shared && [new URL('./kernel.js', import.meta.url).href, after.address] });
      if (first) setTimeout(remeasure, 1000);
    } catch { /* this browser doesn't tell, or all has ended: the last number stays */ } finally { measuring = false; }
  };
  remeasure();
  onStage('Ready.');
  return {
    async run({ command, args = [], folder, env, size } = {}) {
      if (typeof command !== 'string' || !command) throw Object.assign(new Error('run needs a command'), { code: 'ERR_INVALID_ARG_TYPE' });
      const id = ++number, p = makeProgram(id); if (stopped) throw gone(); programs.set(id, p);
      p.program.pid = await ask('run', { id, command, args: [...args], folder, env: env && { ...env }, size: size && { cols: size.cols ?? 80, rows: size.rows ?? 24 } });
      await p.born; return p.program;
    },
    onPort(fn) { const f = (x) => fn(x); onPorts.add(f); tell('hearPorts'); return () => { onPorts.delete(f); }; },
    onNoAnswer(fn) { const f = (x) => fn(x); onUnanswered.add(f); return () => { onUnanswered.delete(f); }; },
    onPageError(fn) { const f = (x) => fn(x); onErrors.add(f); return () => { onErrors.delete(f); }; },
    onLink(fn) { const f = (a) => fn(a); links.add(f); return () => { links.delete(f); }; },
    files: {
      read: (path) => ask('read', path),
      write: async (path, data) => ask('write', path, typeof data === 'string' ? data : bytes(data)),
      list: (path) => ask('list', path), makeFolder: (path) => ask('makeFolder', path),
      rename: (from, to) => ask('rename', from, to), remove: (path) => ask('remove', path),
      watch(path, fn) { const id = ++number; watchers.set(id, fn); tell('watch', id, path); return () => { watchers.delete(id); tell('unwatch', id); }; },
    },
    // `apart` and `without` are lists of paths below the home folder. Whether they are good, the kernel says
    async save({ apart, without } = {}) {
      const got = await ask('save', listOf(apart), listOf(without)), fresh = new Map(got.fresh.map(({ number, blob }) => [number, blob])), was = saved; saved = new Map();
      const blobs = ({ key, pieces }) => { const old = was.get(key), now = pieces ? new Map(pieces.map((n) => [n, fresh.get(n) ?? old.get(n)])) : old; saved.set(key, now); return [...now.values()]; };
      return { pieces: blobs(got), apart: got.apart.map((x) => ({ folder: x.folder, pieces: blobs(x) })) };
    },
    async restore({ pieces, apart, without } = {}) {
      const others = listOf(apart); if (!Array.isArray(others)) throw notSaved('apart has to be a list of { folder, pieces }');
      const all = [whole(pieces, 'pieces'), ...others.map((a) => whole(a?.pieces, 'apart, in each { folder, pieces },'))];
      const found = await ask('restore', all[0].one, others.map((a, i) => ({ folder: a.folder, blob: all[i + 1].one })), listOf(without)); if (!all[0].one.size) return; saved = new Map();      // where nothing came back, all is as it was
      [found, ...found.apart].forEach(({ key, pieces }, i) => { const { one, at } = all[i]; saved.set(key, new Map(pieces.map(({ number, from, to }) => { const p = at.get(from); return [number, p?.size === to - from ? p : one.slice(from, to)]; }))); });
    },
    addToPages: (script) => ask('addToPages', String(script)),
    async figures() {
      // The kernel says of each program when it begins and ends. So it isn't needed here, and may be in the middle of something long, such as a large save
      if (stopped) throw gone(); await Promise.race([size(), new Promise((ok) => { setTimeout(ok, PATIENCE); })]); if (stopped) throw gone(); remeasure();
      return { memory: own === null || !block ? null : own + block.bytes, most: house.limit === null ? null : house.limit + MAX_BYTES, programs: [...processes.values()].map((p) => ({ ...p })) };
    },
    async stop() { over_(); },
  };
  function over_() {
      if (stopped) return; stopped = true; house.end(); globalThis.removeEventListener('message', heard); for (const f of frames.values()) f.remove(); frames.clear();
      for (const p of programs.values()) p.hear({ ended: 137 }); for (const a of answers.values()) a.no(gone()); answers.clear();
  }
}
