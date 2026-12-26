// Which program listens where, and who is connected to whom. Part of the kernel.
// A connection is a pipe that goes both ways. Whoever connects makes it, and the kernel hands its other end to the one who listens.
import { fail, Errno } from './memory.js';
import { AGAIN } from './files.js';
import { makeReader, latin } from './http.js';

const FIRST_FREE = 32768, LAST_FREE = 60999, PATIENCE = 2000;
// What an address stands for: the same in both families, or only in one
const four = (l) => l.address.includes(':') ? (l.address === '::' && !l.only ? '0.0.0.0' : /^::ffff:/i.test(l.address) ? l.address.slice(7) : null) : l.address;
const six = (l) => l.address.includes(':') && !/^::ffff:/i.test(l.address) ? l.address : null;
const meets = (a, b, any) => a !== null && b !== null && (a === b || a === any || b === any);

export function makePorts({ sys, m, report }) {
  const scratch = new Uint8Array(65536);
  const bound = new Map(); let number = 0, next = FIRST_FREE + Math.floor(Math.random() * 20000);
  const taken = (port, l) => { for (const x of bound.values()) if (x.port === port && !(x.shared && l.shared) && (meets(four(x), four(l), '0.0.0.0') || meets(six(x), six(l), '::'))) return true; return false; };
  const free = (l) => { for (let i = 0; i <= LAST_FREE - FIRST_FREE; i++) { const p = next++; if (next > LAST_FREE) next = FIRST_FREE; if (!taken(p, l)) return p; } return fail('EADDRINUSE'); };
  // Who listens there. A path is known by the number of its file
  const find = ({ address, port, key }) => { const l = [...bound.values()].filter((x) => x.listening && (key !== undefined ? x.key === key : x.port === port && (meets(four(x), four({ address }), '0.0.0.0') || meets(six(x), six({ address, only: true }), '::')))); return l.length > 1 ? l[next++ % l.length] : l[0]; };
  // Hands the end `fd` of the program in `from` to whoever listens. Gives the port at this end
  function connect(from, fd, to) {
    const l = find(to); if (!l) fail('ECONNREFUSED');
    const port = to.key === undefined ? to.local || free({ address: '127.0.0.1' }) : undefined, there = sys.give(from, fd, l.program.slot, -1);
    m.post(l.program.slot, { t: 'connection', id: l.id, fd: there, address: to.address, from: to.source, at: to.port, port }); return port;
  }
  // The kernel's own connections: for the question whether somebody answers, and for pages
  const wires = new Set();
  function open(port, { data, over }) {
    const l = [...bound.values()].find((x) => x.listening && x.port === port); if (!l) fail('ECONNREFUSED');
    const [a, b] = sys.pipe(true, true);
    try { const at = four(l); connect(0, b, { address: at ?? (l.address === '::' ? '::1' : l.address), port }); } catch (e) { sys.close(a); throw e; } finally { sys.close(b); }
    const w = { fd: a, out: [], paused: false, ended: false, closed: false,
      write(b) { if (!w.closed) { w.out.push(b); push(w); } }, get waiting() { return w.out.reduce((n, x) => n + x.length, 0); },
      close(hard) { if (w.closed) return; w.closed = true; wires.delete(w); if (hard) try { sys.reset(a); } catch { /* gone */ } sys.close(a); }, data, over, wrote() {} };
    wires.add(w); m.ring(0); return w;                       // the kernel looks at it, and waits for it from then on
  }
  function push(w) {
    while (w.out.length) { let k; const b = w.out[0]; try { k = sys.write(w.fd, b); } catch (e) { if (!(e instanceof Errno)) throw e; w.out.length = 0; return; } if (k === AGAIN) return; w.wrote(k); if (k < b.length) w.out[0] = b.subarray(k); else w.out.shift(); }
  }
  function pull(w) {
    for (let i = 0; i < 16 && !w.closed && !w.paused; i++) {
      const b = scratch; let k;
      try { k = sys.read(w.fd, b, 0, b.length); } catch (e) { if (!(e instanceof Errno)) throw e; k = 0; }
      if (k === AGAIN) return false; if (k <= 0) { w.ended = true; const { over } = w; w.close(); over(); return false; }
      w.data(b.slice(0, k));
    }
    return !w.closed && !w.paused;
  }

  // ---- Telling the page. A port is there once, however many addresses it has
  const shown = new Map();                                 // port: { program, state: 'asking' | 'open' | 'quiet' }
  function ask(port, l) {
    const s = { program: l.program, run: l.program.run, state: 'asking' }; shown.set(port, s);
    if (!report.wanted()) { s.state = 'new'; return; }
    let done = false, w; const tell = (quiet) => { if (done) return; done = true; clearTimeout(timer); w?.close(); if (shown.get(port) !== s) return; s.state = quiet ? 'quiet' : 'open'; if (!quiet) report.port(port, true, s.run); };
    const timer = setTimeout(tell, PATIENCE), r = makeReader({ head: (h) => tell(h.status === 426), body() {}, end() {} });
    try {
      w = open(port, { data(b) { try { r.feed(b); } catch { tell(false); } }, over: () => tell(false) });
      w.write(latin(`GET / HTTP/1.1\r\nHost: localhost:${port}\r\nConnection: keep-alive\r\nUpgrade-Insecure-Requests: 1\r\nUser-Agent: ${navigator.userAgent}\r\nAccept: text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8\r\nSec-Fetch-Site: none\r\nSec-Fetch-Mode: navigate\r\nSec-Fetch-Dest: document\r\nAccept-Language: ${navigator.language}\r\n\r\n`));
    } catch (e) { if (!(e instanceof Errno)) throw e; tell(false); }
  }
  function gone(l) {
    if (!bound.delete(l.id) || !l.listening || l.port === undefined) return;
    const rest = [...bound.values()].find((x) => x.listening && x.port === l.port); if (rest) return;
    const s = shown.get(l.port); shown.delete(l.port); if (s?.state === 'open') report.port(l.port, false, s.run);
  }
  return {
    open, connect, again: () => m.ring(0), isOpen: (port) => shown.has(port),
    bind(p, { address, port, only, key, shared }) {
      const l = { id: ++number, program: p, address: address ?? '', port, only, key, shared, listening: false };
      if (key !== undefined) { if (find({ key })) fail('EADDRINUSE'); } else {
        if (!/^(127\.\d+\.\d+\.\d+|0\.0\.0\.0|::1?|::ffff:127\.\d+\.\d+\.\d+)$/i.test(address)) fail('EADDRNOTAVAIL');
        if (port) { if (taken(port, l)) fail('EADDRINUSE'); } else l.port = free(l);
      }
      bound.set(l.id, l); return { number: l.id, port: l.port };
    },
    listen(p, id) { const l = bound.get(id); if (!l || l.program !== p) fail('EINVAL'); if (l.listening) return; l.listening = true; if (l.port !== undefined && !shown.has(l.port)) setTimeout(() => { if (bound.has(id) && !shown.has(l.port)) ask(l.port, l); }, 0); },
    // Another program listens there as well. They take turns
    share(id, p, to) { const l = bound.get(id); if (!l || l.program !== p) fail('EINVAL'); l.shared = true; bound.set(++number, { ...l, id: number, program: to, listening: false }); return number; },
    serves: (p) => [...bound.values()].some((l) => l.listening && l.port !== undefined && l.program === p),
    unbind(p, id) { const l = bound.get(id); if (l?.program === p) gone(l); },
    ended(p) { for (const l of [...bound.values()]) if (l.program === p) gone(l); },
    // Somebody wants to hear of ports only now: those that are open already are told too
    listening() { for (const [port, s] of [...shown]) if (s.state === 'new') { const l = [...bound.values()].find((x) => x.listening && x.port === port); if (l) ask(port, l); } },
    pump() { let more = false; for (const w of [...wires]) { push(w); if (pull(w)) more = true; } return more; },
  };
}
