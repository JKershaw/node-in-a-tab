// The page's half of a WebSocket: what the browser would give, for an address of a program that runs in the tab.
// `reach(target, protocols, port)` hands one end of a channel to the kernel, which speaks with the program (../sockets.js).
export function takeOver({ own, reach }) {
  const Real = window.WebSocket, NAMES = ['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED'], { MessageChannel, Blob } = window;
  // Which port is meant. The page knows itself under its own address, and many programs write localhost
  const target = (address) => {
    let u; try { u = new URL(address, location.href); } catch { return null; } if (/^https?:$/.test(u.protocol)) u.protocol = u.protocol.replace('http', 'ws'); if (!/^wss?:$/.test(u.protocol) || u.hash) return null;
    const mine = u.hostname === location.hostname; if (!mine && !/^(localhost|127\.0\.0\.1|\[::1\])$/.test(u.hostname)) return null;
    const port = +u.port || (u.protocol === 'wss:' ? 443 : 80), here = +location.port || (location.protocol === 'https:' ? 443 : 80); return { url: u.href, port: mine && port === here ? own : port, path: u.pathname + u.search };
  };
  class Socket extends EventTarget {
    #state = 0; #to; #protocol = ''; #waiting = 0; #queue = Promise.resolve(); #type = 'blob'; #on = {}; #url;
    constructor(where, protocols) {
      super(); this.#url = where.url; const { port1, port2 } = new MessageChannel(); this.#to = port1; port1.onmessage = ({ data: x }) => this.#hear(x); reach(where, protocols, port2);
      addEventListener('pagehide', () => { if (this.#state !== 3) port1.postMessage({ t: 'gone' }); });
    }
    #hear(x) {
      if (x.t === 'open') { if (this.#state === 0) { this.#state = 1; this.#protocol = x.protocol; this.dispatchEvent(new Event('open')); } }
      else if (x.t === 'took') this.#waiting -= x.n;
      else if (x.t === 'closed') { if (this.#state === 3) return; this.#state = 3; if (x.failed) this.dispatchEvent(new Event('error')); this.dispatchEvent(new CloseEvent('close', { code: x.code, reason: x.reason, wasClean: x.clean })); }
      else { this.#to.postMessage({ t: 'got', n: x.n }); if (this.#state === 1) this.dispatchEvent(new MessageEvent('message', { data: x.t === 'text' ? x.text : this.#type === 'blob' ? new Blob([x.bytes]) : x.bytes, origin: new URL(this.#url).origin })); }
    }
    get url() { return this.#url; } get readyState() { return this.#state; } get protocol() { return this.#protocol; } get extensions() { return ''; } get bufferedAmount() { return this.#waiting; }
    get binaryType() { return this.#type; } set binaryType(v) { if (v === 'blob' || v === 'arraybuffer') this.#type = v; }
    send(data) {
      if (arguments.length === 0) throw new TypeError('Failed to execute \'send\' on \'WebSocket\': 1 argument required, but only 0 present.');
      if (this.#state === 0) throw new DOMException('Failed to execute \'send\' on \'WebSocket\': Still in CONNECTING state.', 'InvalidStateError');
      let d = data, n; if (d instanceof Blob) n = d.size; else if (d instanceof ArrayBuffer) { d = d.slice(0); n = d.byteLength; } else if (ArrayBuffer.isView(d)) { d = new Uint8Array(d.buffer, d.byteOffset, d.byteLength).slice().buffer; n = d.byteLength; } else { d = String(d).toWellFormed(); n = d.length; }
      this.#waiting += n; if (this.#state !== 1) return; this.#queue = this.#queue.then(async () => { if (d instanceof Blob) d = await d.arrayBuffer(); this.#to.postMessage({ t: 'send', data: d, n }, typeof d === 'string' ? [] : [d]); });
    }
    close(code, reason) {
      if (code !== undefined && code !== 1000 && !(code >= 3000 && code <= 4999)) throw new DOMException(`Failed to execute 'close' on 'WebSocket': The close code must be either 1000, or between 3000 and 4999. ${code} is neither.`, 'InvalidAccessError');
      if (reason !== undefined && new TextEncoder().encode(reason).length > 123) throw new DOMException('Failed to execute \'close\' on \'WebSocket\': The close reason must not be greater than 123 UTF-8 bytes.', 'SyntaxError');
      if (this.#state > 1) return; this.#state = 2; this.#queue = this.#queue.then(() => this.#to.postMessage({ t: 'close', code: code ?? (reason === undefined ? undefined : 1000), reason: reason === undefined ? undefined : String(reason) }));
    }
    static [Symbol.hasInstance](x) { return x instanceof Real || Function.prototype[Symbol.hasInstance].call(Socket, x); }
    static handler(name) { Object.defineProperty(Socket.prototype, `on${name}`, { configurable: true, enumerable: true, get() { return this.#on[name] ?? null; }, set(f) { if (this.#on[name]) this.removeEventListener(name, this.#on[name]); this.#on[name] = typeof f === 'function' ? f : null; if (this.#on[name]) this.addEventListener(name, f); } }); }
  }
  for (const n of ['open', 'message', 'error', 'close']) Socket.handler(n); delete Socket.handler;
  NAMES.forEach((n, i) => { for (const o of [Socket, Socket.prototype]) Object.defineProperty(o, n, { value: i, enumerable: true }); }); Object.defineProperty(Socket, 'name', { value: 'WebSocket' }); Object.defineProperty(Socket.prototype, Symbol.toStringTag, { value: 'WebSocket', configurable: true });
  window.WebSocket = new Proxy(Socket, { construct(_, args, as) { const where = args.length && target(args[0]); if (!where) return Reflect.construct(Real, args, as === window.WebSocket ? Real : as); const l = args[1] === undefined ? [] : [].concat(args[1]).map(String); if (new Set(l).size !== l.length || l.some((p) => !/^[!#$%&'*+.^_`|~\w-]+$/.test(p))) return new Real(...args); return Reflect.construct(Socket, [where, l], as === window.WebSocket ? Socket : as); } });
}
