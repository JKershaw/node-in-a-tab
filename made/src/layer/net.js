// tcp_wrap, the named half of pipe_wrap, cares_wrap and http_parser: connections between programs, and what is said over them

export function netBindings(L) {
  const { sys, Errno, uv, ReqWrap, AsyncWrap, LibuvStreamWrap, bindings, data } = L, V = data.values, { AF_INET: V4, AF_INET6: V6 } = V.cares_wrap;
  const number = (e) => { if (!(e instanceof Errno)) throw e; return uv[e.code] ?? uv.EIO; }, hide = (C, ...names) => { for (const k of names) Object.defineProperty(C.prototype, k, { enumerable: false }); };
  // A handle that another program has sent. The message that belongs to it comes through the pipe after it
  // The other side hands it over before it writes the message that belongs to it, and only one at a time. So whoever reads
  // the message finds it, if it looks into its mailbox once more. The library keeps it until that message is whole
  const handed = []; L.handedBy = (from) => { L.fetch('handed'); const i = handed.findIndex((h) => h.from === from); return i < 0 ? undefined : handed.splice(i, 1)[0].make(); };
  L.onMail.handed = (x) => { handed.push({ from: x.from, make: () => x.kind === 'server' ? TCP.from(x) : x.kind === 'tcp' ? TCP.from(x) : Object.assign(new Pipe(V.pipe_wrap.constants.SOCKET), {}).with_(x.fd) }); };
  L.hand = (to, h) => { const r = L.askNow({ q: 'hand', to, ...(h.what_?.() ?? L.no('sending this kind of handle to another program')()) }); if (r.error) throw new Errno(r.error); };
  const servers = new Map();                                 // what the kernel calls each of ours that listens
  L.onMail.connection = (x) => { L.push(() => { const s = servers.get(x.id); if (!s || s.isClosed) return void sys.close(x.fd); s.arrive(x); }); };
  const here = (a) => /^(127\.|0\.0\.0\.0$|::1?$|::ffff:127\.)/i.test(a);

  // What TCP and Pipe have in common: binding, listening and connecting are questions to the kernel
  const Listening = (Base) => { class Listener extends Base {
    #id = 0; #error = 0;
    name_(where) { const r = L.askNow({ q: 'bind', ...where }); if (r.error) { this.#error = uv[r.error]; return undefined; } this.#id = r.number; return r; }      // libuv tells of a port that is taken only when one listens
    listen() { if (this.#error) return this.#error; if (!this.#id) { const e = this.unnamed?.(); if (e) return e; } const r = L.askNow({ q: 'listen', port: this.#id }); if (r.error) return uv[r.error]; servers.set(this.#id, this); this.begin(); return 0; }
    get failed_() { return this.#error; } get id_() { return this.#id; } set id_(n) { this.#id = n; }
    // Makes the connection, and gives its other end to the kernel for whoever listens there
    reach(req, where, then) {
      if (this.#error) return this.#error;
      req.handle = this; req.start(); const done = (err) => L.push(() => { if (this.isClosed) err = uv.ECANCELED; req.done('oncomplete', err, this, req, true, true); });
      const [a, b] = sys.pipe(true, Base.tcp); this.take(a);
      L.ask({ q: 'connect', fd: b, ...where }, (r) => { sys.close(b); if (r.error) return done(uv[r.error]); then?.(r); done(0); }); return 0;
    }
    onStop() { super.onStop(); if (this.#id) { servers.delete(this.#id); L.ask({ q: 'unbind', port: this.#id }); this.#id = 0; } }
  } hide(Listener, 'name_', 'reach', 'onStop', 'failed_', 'id_'); return Listener; };

  class Socket_ extends LibuvStreamWrap { static tcp = true; }
  const { SERVER } = V.tcp_wrap.constants, familyOf = (a) => a.includes(':') ? 'IPv6' : 'IPv4';
  class TCP extends Listening(Socket_) {
    #own = null; #peer = null;
    constructor(type) { super(type === SERVER ? 'TCPSERVERWRAP' : 'TCPWRAP'); }
    open(fd) { try { sys.fstat(fd); this.take(fd); return 0; } catch (e) { return number(e); } }
    #bind(address, port, only, shared) { if (this.#own) return uv.EINVAL; this.#own = { address, port }; const r = this.name_({ address, port, only, shared }); if (r) this.#own.port = r.port; else if (this.failed_ === uv.EADDRNOTAVAIL) return this.failed_; return 0; }
    bind(address, port, flags) { return this.#bind(address, port, false, !!(flags & 2)); } bind6(address, port, flags) { return this.#bind(address, port, !!(flags & 1), !!(flags & 2)); }
    unnamed() { return this.#bind('0.0.0.0', 0, false); }
    connect(req, address, port) {
      this.#peer = { address, port };
      if (!here(address)) return L.outside(this, req, address, port, () => { this.#own = { address: '10.0.0.2', port: 32768 + Math.floor(Math.random() * 28000) }; });
      const to = address === '0.0.0.0' ? '127.0.0.1' : address === '::' ? '::1' : address;
      return this.reach(req, { address: to, port, local: this.#own?.port, source: this.#own && !/^(0\.0\.0\.0|::)$/.test(this.#own.address) ? this.#own.address : undefined }, (r) => { this.#own = { address: this.#own && !/^(0\.0\.0\.0|::)$/.test(this.#own.address) ? this.#own.address : to, port: r.port }; });
    }
    connect6(req, address, port) { return this.connect(req, address, port); }
    arrive(x) { const c = new TCP(0), as = (a) => !a.includes(':') && this.#own.address.includes(':') ? `::ffff:${a}` : a; c.take(x.fd); c.#own = { address: as(x.address), port: x.at }; c.#peer = { address: as(x.from ?? x.address), port: x.port }; this.call('onconnection', 0, c); }
    what_() { return this.id_ ? { kind: 'server', port: this.id_, own: this.#own } : { kind: 'tcp', fd: this.fd, own: this.#own, peer: this.#peer }; }
    static from(x) { const c = new TCP(x.kind === 'server' ? SERVER : 0); c.#own = x.own; c.#peer = x.peer; if (x.kind === 'server') c.id_ = x.port; else c.take(x.fd); return c; }
    getsockname(o) { if (!this.#own) return this.fd < 0 ? uv.EBADF : uv.ENOTCONN; Object.assign(o, { address: this.#own.address, port: this.#own.port, family: familyOf(this.#own.address) }); return 0; }
    getpeername(o) { if (!this.#peer) return uv.ENOTCONN; Object.assign(o, { address: this.#peer.address, port: this.#peer.port, family: familyOf(this.#peer.address) }); return 0; }
    reset(cb) { if (this.fd >= 0) try { sys.reset(this.fd); } catch { /* it has gone already */ } this.close(cb); return 0; }
    setNoDelay() { return 0; } setKeepAlive() { return 0; } setSimultaneousAccepts() { return 0; } #tos = 0; setTypeOfService(n) { this.#tos = n; return 0; } getTypeOfService() { return this.#tos; }
  }
  hide(TCP, 'arrive', 'unnamed', 'what_');
  bindings.tcp_wrap = () => ({ constants: { ...V.tcp_wrap.constants }, TCP, TCPConnectWrap: class TCPConnectWrap extends ReqWrap { constructor() { super('TCPCONNECTWRAP'); } } });

  // A pipe with a name: a path in the file system, or one that begins with a nought and is only a name
  const K = V.pipe_wrap.constants; const byName = (p) => p[0] === '\0';
  class Pipe extends Listening(LibuvStreamWrap) {
    #path = '';
    constructor(type) { super(type === K.SERVER ? 'PIPESERVERWRAP' : 'PIPEWRAP'); if (type === K.IPC) this.withHandles_(); }
    open(fd) { try { sys.fstat(fd); this.take(fd); return 0; } catch (e) { return number(e); } }
    bind(path) { let key; if (byName(path)) key = path; else { if (path.length > 107) return uv.EINVAL; try { key = sys.makeSocket(path); } catch (e) { return number(e) === uv.ENOENT ? uv.EACCES : number(e); } this.#path = path; } this.name_({ key }); return this.failed_; }
    connect(req, path) {
      let key = path; if (path.length > 107) return uv.EINVAL; if (!byName(path)) try { const s = sys.stat(path); if ((s.mode & 0o170000) !== 0o140000) throw new Errno('ECONNREFUSED'); sys.access(path, 2); key = s.ino; } catch (e) { const err = number(e); req.handle = this; req.start(); L.push(() => req.done('oncomplete', err, this, req, false, false)); return 0; }
      return this.reach(req, { key });
    }
    arrive(x) { const c = new Pipe(K.SOCKET); c.take(x.fd); this.call('onconnection', 0, c); }
    fchmod(mode) { if (this.#path) try { sys.chmod(this.#path, 0o600 | (mode & K.UV_READABLE ? 0o444 : 0) | (mode & K.UV_WRITABLE ? 0o222 : 0)); } catch (e) { return number(e); } return 0; }
    with_(fd) { this.take(fd); return this; } what_() { return { kind: 'pipe', fd: this.fd }; }
    onStop() { super.onStop(); if (this.#path) { try { sys.unlink(this.#path); } catch { /* somebody was quicker */ } this.#path = ''; } }
  }
  hide(Pipe, 'arrive', 'onStop', 'with_', 'what_'); L.Pipe = Pipe;
  bindings.pipe_wrap = () => ({ constants: { ...K }, Pipe, PipeConnectWrap: class PipeConnectWrap extends ReqWrap { constructor() { super('PIPECONNECTWRAP'); } } });


  // ---- Names. Each one outside gets an address that stands for it, and nobody is asked. (198.18.0.0/15 belongs to nobody.)
  const byAddress = new Map(), addresses = new Map();
  function standIn(name) {
    name = name.toLowerCase().replace(/\.$/, ''); let a = addresses.get(name); if (a) return a;
    let h = 0x811c9dc5; for (let i = 0; i < name.length; i++) h = Math.imul(h ^ name.charCodeAt(i), 16777619); h >>>= 0;
    do { h = (h + 1) >>> 0; a = `198.${18 + (h >>> 16 & 1)}.${h >>> 8 & 255}.${h & 255}`; } while (byAddress.has(a) || /\.(0|255)$/.test(a)); byAddress.set(a, name); addresses.set(name, a); return a;
  }
  const asSix = (a) => { const p = a.split('.').map(Number); return `fd00::${(p[0] << 8 | p[1]).toString(16)}:${(p[2] << 8 | p[3]).toString(16)}`; };
  L.nameOf = (a) => { const m = /^fd00::([0-9a-f]+):([0-9a-f]+)$/i.exec(a); if (m) { const x = parseInt(m[1], 16), y = parseInt(m[2], 16); a = `${x >> 8}.${x & 255}.${y >> 8}.${y & 255}`; } return byAddress.get(a) ?? (a.includes(':') ? `[${a}]` : a); };
  const later = (req, ...a) => { req.start(); L.push(() => req.done('oncomplete', ...a)); return 0; };
  class GetAddrInfoReqWrap extends ReqWrap { constructor() { super('GETADDRINFOREQWRAP'); } } class GetNameInfoReqWrap extends ReqWrap { constructor() { super('GETNAMEINFOREQWRAP'); } } class QueryReqWrap extends ReqWrap { constructor() { super('QUERYWRAP'); } }
  const QUERIES = { Any: 'resolveAny', A: 'resolve4', Aaaa: 'resolve6', Caa: 'resolveCaa', Cname: 'resolveCname', Mx: 'resolveMx', Naptr: 'resolveNaptr', Ns: 'resolveNs', Ptr: 'resolvePtr', Srv: 'resolveSrv', Soa: 'resolveSoa', Tlsa: 'resolveTlsa', Txt: 'resolveTxt' };
  class ChannelWrap { #s = [['127.0.0.1', 53]]; setServers(s) { this.#s = s.map((x) => [x[1], x[2]]); return 0; } getServers() { return this.#s; } setLocalAddress(a, b) { for (const x of [a, b]) if (x !== undefined && !L.ip(x)) throw L.error(Error, 'ERR_INVALID_ARG_VALUE', 'Invalid IP address.'); if (a !== undefined && b !== undefined && L.ip(a) === L.ip(b)) throw L.error(Error, 'ERR_INVALID_ARG_VALUE', `Cannot specify two IPv${L.ip(a)} addresses.`); } cancel() {} getHostByAddr() { throw L.unavailable('dns.reverse'); } }
  for (const k in QUERIES) ChannelWrap.prototype['query' + k] = { ['query' + k]() { throw L.unavailable(`dns.${QUERIES[k]}`); } }['query' + k];
  const SERVICES = { 21: 'ftp', 22: 'ssh', 25: 'smtp', 53: 'domain', 80: 'http', 110: 'pop3', 143: 'imap', 443: 'https' };
  bindings.cares_wrap = () => ({ ...V.cares_wrap, GetAddrInfoReqWrap, GetNameInfoReqWrap, QueryReqWrap, ChannelWrap,
    getaddrinfo(req, name, family, hints, order) {
      if (/^(localhost|.*\.localhost)\.?$/i.test(name)) { const l = family === V6 || family === 6 ? ['::1'] : family === V4 || family === 4 ? ['127.0.0.1'] : order === V.cares_wrap.DNS_ORDER_IPV6_FIRST ? ['::1', '127.0.0.1'] : ['127.0.0.1', '::1']; return later(req, null, l); }
      if (!/^[^\s/:@?#\0]+$/.test(name) || name.length > 253 || name.split('.').some((x, i, l) => (!x && i < l.length - 1) || x.length > 63)) return later(req, uv.EAI_NONAME, undefined);
      const a = standIn(name); return later(req, null, [family === V6 || family === 6 ? asSix(a) : a]);
    },
    getnameinfo(req, address, port) { const n = here(address) ? 'localhost' : L.nameOf(address).replace(/^\[|\]$/g, ''); if (L.ip(n)) return later(req, uv.EAI_NONAME); return later(req, null, n, SERVICES[port] ?? String(port)); },
    canonicalizeIP: (s) => { const k = L.ip(s); if (!k) return undefined; if (k === 4) return s; try { return six(new L.browser.URL(`http://[${s.replace(/%.*/, '')}]`).hostname.slice(1, -1)); } catch { return undefined; } },
    strerror: (n) => STRERROR[n] ?? String(n), convertIpv6StringToBuffer(s) { const b = sixBytes(s); return b && L.toBuffer(b); } });
  const STRERROR = { ENODATA: 'DNS server returned answer with no data', ENOTFOUND: 'Domain name not found' };
  // A browser writes ::ffff:7f00:1 where Linux writes ::ffff:127.0.0.1
  const six = (s) => { const m = /^::ffff:([0-9a-f]+):([0-9a-f]+)$/.exec(s); if (!m) return s; const x = parseInt(m[1], 16), y = parseInt(m[2], 16); return `::ffff:${x >> 8}.${x & 255}.${y >> 8}.${y & 255}`; };
  const sixBytes = (s) => { let h; try { h = new L.browser.URL(`http://[${s.replace(/%.*/, '')}]`).hostname.slice(1, -1); } catch { return undefined; } const [a, b] = h.split('::'), l = a ? a.split(':') : [], r = b ? b.split(':') : [], w = h.includes('::') ? [...l, ...Array(8 - l.length - r.length).fill('0'), ...r] : l, o = new Uint8Array(16); w.forEach((x, i) => { const n = parseInt(x, 16); o[i * 2] = n >> 8; o[i * 2 + 1] = n & 255; }); return o; };
  L.ip = (s) => /^(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?:\.|$)){4}$/.test(s) && !s.endsWith('.') ? 4 : s.includes(':') && sixBytes(s) ? 6 : 0; L.sixBytes = sixBytes;

  // ---- http_parser: src/node_http_parser.cc over llhttp, which undici brings as WebAssembly
  const HPE_USER = 24, HPE_PAUSED = 21, HPE_PAUSED_UPGRADE = 22, MAX_PAIRS = 32;
  const LENIENT = ['headers', 'chunked_length', 'keep_alive', 'transfer_encoding', 'version', 'data_after_close', 'optional_lf_after_cr', 'optional_crlf_after_chunk', 'optional_cr_before_lf', 'spaces_after_chunk_size', 'header_value_relaxed'];
  let W, mem, room = 0, roomSize = 0, busy = false; const byPointer = new Map();
  const str = (at, n) => { const b = memory(); let s = ''; for (let i = at, e = at + n; i < e; i += 8192) s += String.fromCharCode.apply(null, b.subarray(i, Math.min(e, i + 8192))); return s; };
  const memory = () => mem.buffer === W.memory.buffer ? mem : (mem = new Uint8Array(W.memory.buffer));
  function start() {
    const on = (f) => (p, ...a) => { const x = byPointer.get(p); return !x || x.freed ? 0 : f(x, ...a); }, { Module, Instance } = L.browser.WebAssembly;
    W = new Instance(new Module(L.binary('http-parser.wasm')), { env: {
      wasm_on_message_begin: on((x) => x.begin()), wasm_on_url: on((x, a, n) => x.track(n) || (x.url += str(a, n), 0)), wasm_on_status: on((x, a, n) => x.track(n) || (x.status += str(a, n), 0)),
      wasm_on_header_field: on((x, a, n) => x.field(str(a, n))), wasm_on_header_value: on((x, a, n) => x.value(str(a, n))), wasm_on_headers_complete: on((x) => x.headersComplete()),
      wasm_on_body: on((x, a, n) => x.body(a, n)), wasm_on_message_complete: on((x) => x.complete()),
    } }).exports; W._initialize?.(); mem = new Uint8Array(W.memory.buffer);
  }
  const cstring = (p) => { if (!p) return ''; const b = memory(); let e = p; while (b[e]) e++; return str(p, e - p); };
  const reasons = new Map(), reason = (p, s) => { let a = reasons.get(s); if (!a) { a = W.malloc(s.length + 1); const b = memory(); for (let i = 0; i < s.length; i++) b[a + i] = s.charCodeAt(i); b[a + s.length] = 0; reasons.set(s, a); } W.llhttp_set_error_reason(p, a); return HPE_USER; };
  const inner = new WeakMap(), HP = { REQUEST: 1, RESPONSE: 2, kOnMessageBegin: 0, kOnHeaders: 1, kOnHeadersComplete: 2, kOnBody: 3, kOnMessageComplete: 4, kOnExecute: 5, kOnTimeout: 6, HPE_PAUSED };
  // What stands behind an HTTPParser of the library
  class State {
    constructor(me) { this.me = me; this.p = 0; this.freed = false; this.last = 0; this.list = null; }
    init(type, max, lenient, list) {
      if (!W) start(); if (this.p) { byPointer.delete(this.p); W.llhttp_free(this.p); }
      this.p = W.llhttp_alloc(type); byPointer.set(this.p, this); this.type = type; this.max = max; LENIENT.forEach((n, i) => { if (lenient & (1 << i)) W['llhttp_set_lenient_' + n]?.(this.p, 1); });
      this.fields = []; this.read = 0; this.url = this.status = ''; this.flushed = false; this.done = false; this.pairs = 0; this.limit = -1; this.freed = false; this.list = list; if (list) { this.last = L.browser.performance.now(); list.add(this); }
    }
    begin() { this.fields = []; this.done = false; this.last = L.browser.performance.now(); this.url = this.status = ''; this.limit = -1; this.list?.add(this); const f = this.me[HP.kOnMessageBegin]; if (typeof f === 'function') f.call(this.me); return 0; }
    track(n) { this.read += n; return this.read >= this.max ? reason(this.p, 'HPE_HEADER_OVERFLOW:Header overflow') : 0; }
    field(s) {
      const e = this.track(s.length); if (e) return e; const f = this.fields;
      if (f.length % 2 === 0) { if (this.type === HP.REQUEST) { this.pairs += 2; if (this.limit < 0) { const v = this.me.maxHeaderPairs; this.limit = typeof v === 'number' && v > 0 ? v : 0; } if (this.limit > 0 && this.pairs > this.limit) return reason(this.p, 'HPE_HEADER_OVERFLOW:Header overflow'); } if (f.length === (MAX_PAIRS - 1) * 2) this.flush(); this.fields.push(s); } else f[f.length - 1] += s;
      return 0;
    }
    value(s) { const e = this.track(s.length); if (e) return e; const f = this.fields; if (f.length % 2) f.push(s); else f[f.length - 1] += s; return 0; }
    headers() { const f = this.fields; if (f.length % 2) f.push(''); for (let i = 1; i < f.length; i += 2) f[i] = f[i].replace(/[ \t]+$/, ''); this.fields = []; return f; }
    flush() { const f = this.me[HP.kOnHeaders]; if (typeof f !== 'function') return; const h = this.headers(), { url } = this; this.url = ''; this.flushed = true; f.call(this.me, h, url); }
    headersComplete() {
      this.done = true; this.read = 0; const f = this.me[HP.kOnHeadersComplete]; if (typeof f !== 'function') return 0; const { p } = this, request = this.type === HP.REQUEST; let headers, url;
      if (this.flushed) this.flush(); else { headers = this.headers(); if (request) ({ url } = this); } this.fields = []; this.pairs = 0; this.limit = -1;
      const r = f.call(this.me, W.llhttp_get_http_major(p), W.llhttp_get_http_minor(p), headers, request ? W.llhttp_get_method(p) : undefined, url, request ? undefined : W.llhttp_get_status_code(p), request ? undefined : this.status, !!W.llhttp_get_upgrade(p), !!W.llhttp_should_keep_alive(p));
      return r | 0;
    }
    body(at, n) { const f = this.me[HP.kOnBody]; if (n && typeof f === 'function') AsyncWrap.prototype.call.call(this.me, HP.kOnBody, L.toBuffer(memory().slice(at, at + n))); if (this.steps && n) { this.stepped = true; return HPE_PAUSED; } return 0; }
    complete() { this.last = 0; if (this.fields.length) this.flush(); this.pairs = 0; const f = this.me[HP.kOnMessageComplete]; if (typeof f === 'function') f.call(this.me); this.flushed = false; return 0; }
    execute(b) {
      const { p } = this; let err, own = 0, at = 0;
      if (b) {                                                // one place for all, unless a callback parses something else meanwhile
        if (busy || b.length > (1 << 20)) at = own = W.malloc(b.length || 1); else { if (roomSize < b.length) { if (room) W.free(room); roomSize = Math.max(65536, b.length); room = W.malloc(roomSize); } at = room; }
        memory().set(b, at); const was = busy; if (!own) busy = true; const outer = this.now; this.now = b; let ok = false;
        try { err = W.llhttp_execute(p, at, b.length); ok = true; } finally { busy = was; this.now = outer; if (own && !ok) W.free(own); }
      } else err = W.llhttp_finish(p);
      let n = b ? b.length : 0; if (err) { n = b ? W.llhttp_get_error_pos(p) - at : 0; if (this.stepped) { this.stepped = false; this.halted = true; err = 0; W.llhttp_resume(p); } else if (err === HPE_PAUSED_UPGRADE) { err = 0; W.llhttp_resume_after_upgrade(p); } } if (own) W.free(own);
      if (err && !W.llhttp_get_upgrade(p)) { let code = cstring(W.llhttp_errno_name(err)), why = cstring(W.llhttp_get_error_reason(p)); if (err === HPE_USER && why.includes(':')) { const i = why.indexOf(':'); code = why.slice(0, i); why = why.slice(i + 1); } return Object.assign(new Error('Parse Error'), { bytesParsed: n, code, reason: why }); }
      return b ? n : undefined;
    }
  }
  const of = (x) => { const s = inner.get(x); if (!s) throw new TypeError('Illegal invocation'); return s; };
  class HTTPParser extends AsyncWrap {
    constructor() { super(); inner.set(this, new State(this)); }
    initialize(type, resource, max, lenient = 0, list) { const s = of(this); AsyncWrap.provide(this, type === HP.REQUEST ? 'HTTPINCOMINGMESSAGE' : 'HTTPCLIENTREQUEST', resource); s.init(type, max || L.option('--max-http-header-size'), lenient, list ? list.all_ : null); }
    execute(b) { return of(this).execute(L.u8(b)); } finish() { return of(this).execute(null); }
    pause() { W.llhttp_pause(of(this).p); } resume() { W.llhttp_resume(of(this).p); }
    close() { const s = of(this); this.unconsume(); if (s.p) { byPointer.delete(s.p); if (s.now) { const { p } = s; L.push(() => W.llhttp_free(p)); } else W.llhttp_free(s.p); s.p = 0; } } free() { AsyncWrap.gone(this); }
    remove() { const s = of(this); s.freed = true; s.list?.delete(s); }
    // What the parser reads by itself. Node runs what waits (nextTick and promises) after each piece of a body, and here only the
    // browser can do that. So the parser stops there, and goes on with the rest as the next callback, also if that is only the end. Until then nothing more is read
    consume(h) {
      const s = of(this); s.stream = h; const run = (b, from) => {
        h.hold_(false); if (s.freed || !s.p) return; s.steps = true; s.halted = false; let r; try { r = s.execute(b.subarray(from)); } finally { s.steps = false; } if (r === undefined) return;
        if (typeof r === 'number') { r += from; if (s.halted) { h.hold_(true); return void L.push(() => run(b, r)); } } else r.bytesParsed += from;
        const outer = s.now; s.now = b; try { AsyncWrap.prototype.call.call(this, HP.kOnExecute, r); } finally { s.now = outer; }
      };
      h.listener_((n, b) => { if (n < 0) return false; run(b, 0); return true; });
    }
    unconsume() { const s = of(this); s.stream?.listener_(null); s.stream = null; }
    getCurrentBuffer() { return L.toBuffer(of(this).now?.slice() ?? new Uint8Array(0)); }
  }
  Object.assign(HTTPParser, HP, { kLenientNone: 0, kLenientAll: 0x7ff }); ['Headers', 'ChunkedLength', 'KeepAlive', 'TransferEncoding', 'Version', 'DataAfterClose', 'OptionalLFAfterCR', 'OptionalCRLFAfterChunk', 'OptionalCRBeforeLF', 'SpacesAfterChunkSize', 'HeaderValueRelaxed'].forEach((n, i) => { HTTPParser['kLenient' + n] = 1 << i; });
  const objects = (l) => l.map((s) => s.me), sorted = (l) => [...l].sort((a, b) => a.last - b.last);
  class ConnectionsList {
    #all = new Set(); get all_() { return this.#all; } all() { return objects(sorted(this.#all)); } idle() { return objects([...this.#all].filter((s) => s.last === 0)); } active() { return objects(sorted(this.#all).filter((s) => s.last !== 0)); }
    expired(head, whole) { if (!head && !whole) return []; if (whole > 0 && head > whole) [head, whole] = [whole, head]; const now = L.browser.performance.now(), a = head > 0 && now > head ? now - head : 0, b = whole > 0 && now > whole ? now - whole : 0; return objects(sorted(this.#all).filter((s) => s.last !== 0 && ((!s.done && a > 0 && s.last < a) || (b > 0 && s.last < b)))); }
  }
  hide(ConnectionsList, 'all_');
  bindings.http_parser = () => ({ ...V.http_parser, HTTPParser, ConnectionsList });
}
