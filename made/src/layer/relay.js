// Through a relay. Whoever uses this can bring a module that reaches hosts that refuse web pages. An encrypted connection to one of them
// doesn't become a request of the browser: its bytes go to the streams that the module gives, and back, and nothing here reads them.
//
// The module gets a worker of its own, which the worker of the program starts with the first connection. In the program's own one Node's
// library has put its own `WebSocket`, `fetch` and timers in the place of the browser's, and a module that wants to get out needs those.
import { AGAIN } from '../files.js';

const AHEAD = 1 << 18, SILENCE = 3000;                       // bytes that may be on their way in each direction, and how long nothing may move after the program has hung up

// Runs in the worker of the module, and is sent there as text. So it can use nothing from outside of it
function besideTheModule() {
  self.onmessage = ({ data: { module, ahead }, ports: [port, asks] }) => {
    self.onmessage = null; const lines = new Map(), nop = () => {};
    // A question for the page that has called `start`. The answer comes back on a port that is only for it
    const ask = (question) => new Promise((ok, no) => {
      const { port1, port2 } = new MessageChannel();
      port1.onmessage = ({ data }) => { port1.close(); if (!data.error) return ok(data.value); const { message, code } = data.error; no(Object.assign(new Error(message), code !== undefined && { code })); };
      asks.postMessage({ question }, [port2]);
    });
    const bytesOf = (v) => { if (ArrayBuffer.isView(v)) return new Uint8Array(v.buffer, v.byteOffset, v.byteLength).slice(); if (v instanceof ArrayBuffer) return new Uint8Array(v).slice(); throw new TypeError('the readable of the relay gave something that isn\'t a Uint8Array'); };
    // An error of the browser has a number as its code that means nothing in Node
    const told = (e) => { const code = e instanceof DOMException ? undefined : e?.code; return { message: String(e?.message ?? e), code: (typeof code === 'string' && code) || typeof code === 'number' ? code : undefined }; };
    const load = async () => {
      if (!module) throw new Error('relay names hosts, but no module that reaches them');
      let m; try { m = await import(module); } catch (e) { if (/dynamically imported module/.test(e?.message)) e = new Error(`${e.message} (its server has to allow other origins, with Access-Control-Allow-Origin)`); throw e; }
      if (typeof m.connect !== 'function') throw new Error(`the module of the relay, ${module}, doesn't export connect`); return m;
    };
    class Line {
      constructor(id) { this.id = id; this.work = Promise.resolve(); this.unread = 0; lines.set(id, this); }
      say(x, list) { port.postMessage({ id: this.id, ...x }, list ?? []); }
      async open(host, certificates) {
        try {
          const m = await load(); if (this.gone) return void lines.delete(this.id);
          const s = await m.connect(host, { certificates, ask }); this.r = s.readable.getReader(); this.w = s.writable.getWriter(); this.r.closed.catch(nop);
        } catch (e) { return this.fail(e); }
        this.w.closed.catch(nop); if (this.gone) return this.close(); this.w.closed.catch((e) => this.fail(e)); this.say({ open: true }); this.read();
      }
      async read() {
        try {
          for (;;) {
            const { value, done } = await this.r.read(); if (this.gone || this.dead) return; if (done) return this.say({ end: true });
            const b = bytesOf(value), n = b.length; if (!n) continue; this.unread += n; this.say({ bytes: b }, [b.buffer]);
            while (this.unread >= ahead && !this.gone && !this.dead) await new Promise((ok) => { this.room = ok; });
          }
        } catch (e) { this.fail(e); }
      }
      got(n) { this.unread -= n; this.room?.(); }
      // One after the other, and the next piece only when the stream has taken this one
      write(b) { const n = b.length; this.work = this.work.then(async () => { if (this.dead) return; await this.w.write(b); this.say({ took: n }); }).catch((e) => this.fail(e)); }
      end() { if (this.ending) return this.work; this.ending = true; return this.work = this.work.then(() => this.dead || this.w.close()).catch((e) => this.fail(e)); }
      // The program has hung up. What it has written before still goes out
      close() { this.gone = true; this.room?.(); if (!this.w) return; const last = this.work; this.end(); last.then(() => { this.r.cancel().catch(nop); }); this.work.then(() => this.over()); }
      abort(e = new Error('the program has hung up')) { this.gone = true; if (this.w) this.dead = true; this.room?.(); this.w?.abort(e).catch(nop); this.r?.cancel(e).catch(nop); this.over(); }
      over() { if (lines.delete(this.id)) this.say({ closed: true }); }
      fail(e) { if (this.dead) return; if (!this.gone) this.say({ error: told(e) }); this.abort(e); }
    }
    port.onmessage = ({ data: x }) => {
      if (x.host !== undefined) return void new Line(x.id).open(x.host, x.certificates); const l = lines.get(x.id); if (!l) return;
      if (x.bytes) l.write(x.bytes); else if (x.got) l.got(x.got); else if (x.end) l.end(); else if (x.close) l.close(); else if (x.abort) l.abort();
    };
  };
}

export function makeRelay(L) {
  // Kept before Node's library replaces them
  const { sys, uv, symbols, Errno } = L, { Worker, Blob, URL, MessageChannel, setTimeout, clearTimeout, console } = globalThis, { hosts = [], module, asks = false } = L.data.relay ?? {};
  const plain = (host) => host.toLowerCase().replace(/\.$/, ''), listed = (host) => hosts.includes(plain(host)) || (asks && !!sys.recall('relay:' + plain(host)));
  const lines = new Map(); let port, number = 0, extra;
  // The text of the file that NODE_EXTRA_CA_CERTS named when the program started. It is read once, as Node does
  const certificates = () => { if (extra === undefined) { extra = null; if (L.extraCerts) try { extra = L.decodeUtf8(sys.readFile(L.extraCerts)); } catch { /* there is none */ } } return extra; };
  const post = (x, list) => {
    if (!port) {
      const w = new Worker(URL.createObjectURL(new Blob([`(${besideTheModule})()`], { type: 'text/javascript' })), { name: 'relay' }), c = new MessageChannel(), asks = new MessageChannel(); port = c.port1; w.postMessage({ module, ahead: AHEAD }, [c.port2, asks.port2]);
      L.host.post({ asks: asks.port1 }, [asks.port1]);      // the kernel passes questions on: it never sleeps
      w.onerror = (e) => { e.preventDefault(); console.error('Node in a tab, in the module of the relay:', e.message); };      // what goes wrong in it beside the connections isn't the program's fault
      port.onmessage = ({ data }) => lines.get(data.id)?.hear(data);
    }
    port.postMessage(x, list ?? []);
  };

  // One connection. `fd` is our end of it, `handle` the program's, `wrap` what the library sees, and `opened` is called when the module has made it.
  // A connection that was the browser's until now brings `before`, what the program has yet to get, and `first`, what it has said already
  class Line {
    constructor({ fd, handle, wrap, host, opened, before, first }) {
      Object.assign(this, { fd, handle, wrap, opened, first, switched: !!first, id: ++number, out: (before ?? []).map((b) => [b, 0]), unsaid: 0, open: false, deaf: false, ended: false, shut: false, over: false, failed: undefined });
      lines.set(this.id, this); post({ id: this.id, host, certificates: certificates() }); this.look = () => { if (!this.over) this.push(); if (!this.over) this.read(); }; L.poll(this.look);
    }
    say(x, list) { post({ id: this.id, ...x }, list); }
    hear(x) {
      if (x.closed) return this.release(); if (x.took) { this.unsaid -= x.took; this.moved = true; } if (this.over) return;
      if (x.open) { this.open = true; for (const b of this.first ?? []) { const c = b.slice(); this.unsaid += c.length; this.say({ bytes: c }, [c.buffer]); } this.first = undefined; this.opened?.(); } else if (x.bytes) this.out.push([x.bytes, x.bytes.length]); else if (x.end) this.ended = true;
      else if (x.error) { this.failed = Object.assign(new Error(x.error.message), { code: x.error.code ?? 'ECONNREFUSED' }); if (uv[this.failed.code]) this.failed.errno = uv[this.failed.code]; this.unsaid = 0; }
      L.poke();
    }
    // What has come from outside goes to the program. The other side sends more only when it hears that this has been taken
    push() {
      while (this.out.length) { const o = this.out[0]; let k; try { k = sys.write(this.fd, o[0]); } catch (e) { if (!(e instanceof Errno)) throw e; this.out = []; break; } if (k === AGAIN) return; if (k < o[0].length) o[0] = o[0].subarray(k); else { this.out.shift(); if (!this.failed) this.say({ got: o[1] }); } }
      if (this.ended && !this.shut) { this.shut = true; sys.shutdown(this.fd); }
    }
    // Whether the program has closed its end, and not only said that it writes no more
    get left() { return this.shut ? this.deaf : !sys.hasReader(this.fd); }
    read() {
      if (!this.open && !this.failed) { if (this.left) this.leave('close'); return; }
      let wrote = false;
      while (!this.deaf && this.unsaid < AHEAD) {
        let k; try { k = sys.read(this.fd, L.scratch, 0, 65536); } catch (e) { if (!(e instanceof Errno)) throw e; return this.leave('abort'); }
        if (k === AGAIN) break; if (k === 0) { this.deaf = true; if (!this.failed) this.say({ end: true }); break; }
        wrote = true; if (this.failed) continue; const b = L.scratch.slice(0, k); this.unsaid += k; this.say({ bytes: b }, [b.buffer]);
      }
      if (this.left) { if (this.deaf || this.failed) return this.leave('close'); return this.hold(); }
      // As with a real connection, the program first gets what had come before it failed. One that isn't reading hears of it when it writes
      // One that was switched over, and never got through, has said its request already and waits for the answer
      if (this.failed && ((this.switched && !this.open) || (wrote ? !this.handle.waiting() : !this.out.length && !this.handle.hasPendingRead()))) this.fail();
    }
    fail() { const s = this.wrap[symbols.owner_symbol], e = this.failed; this.stop(); L.push(() => { if (s && !s.destroyed && typeof s.destroy === 'function') s.destroy(e); sys.close(this.fd); }); lines.delete(this.id); }
    stop() { this.over = true; this.out = []; L.unpoll(this.look); }
    leave(how) {
      this.stop(); sys.close(this.fd); if (!this.failed) this.say({ [how]: true }); if (this.failed || !this.open || how === 'abort') { lines.delete(this.id); return this.release(); }
      this.hold();
    }
    // A program may end right after it has hung up. As with a real connection, what it has written goes out all the same: it is kept alive until then
    hold() {
      if (this.held) return; this.held = true; L.ref();
      const wait = () => { this.timer = setTimeout(() => { if (this.moved) { this.moved = false; return wait(); } if (!this.over) { this.stop(); sys.close(this.fd); } this.say({ abort: true }); this.release(); }, SILENCE); }; wait();
    }
    release() { clearTimeout(this.timer); if (this.held) { this.held = false; lines.delete(this.id); L.unref(); } }
  }
  // Asks the page that has called `start` whether a host that refuses web pages may go through the relay from now on
  const refused = (host) => new Promise((ok) => { if (!asks) return ok(false); L.ask({ q: 'refused', host: plain(host) }, (x) => ok(!!x.yes)); });
  return { has: listed, asks, refused, take: (x) => new Line(x) };
}
