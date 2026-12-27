// The web. What a program writes into a connection to the outside are the bytes of an HTTP request. They are read here, the browser
// makes the request, and its answer is written back as if it had come over a wire. The other end of the program's connection is ours.
// For https the encryption is the browser's: tls_wrap only says that it is there.
import { AGAIN } from '../files.js';
import { makeReader, header, writeHead } from '../http.js';
import { makeGithub, wishOf } from './github.js';
import { makeRelay } from './relay.js';

// What a web page may not send (the Fetch standard), and what the browser sends itself
const NOT_OURS = /^(accept-charset|accept-encoding|access-control-.*|connection|content-length|cookie2?|date|dnt|expect|host|keep-alive|origin|permissions-policy|referer|set-cookie|te|trailer|transfer-encoding|upgrade|via|user-agent|proxy-.*|sec-.*)$/i;
// What it may send without asking the other side first
const PLAIN = { accept: /^[^\0-\x08\x0a-\x1f"():<>?@[\\\]{}\x7f]{0,128}$/, 'accept-language': /^[\w *,.;=-]{0,128}$/, 'content-language': /^[\w *,.;=-]{0,128}$/, 'content-type': /^(application\/x-www-form-urlencoded|multipart\/form-data|text\/plain)\s*(;|$)/i };
const isPlain = ([k, v]) => PLAIN[k.toLowerCase()]?.test(v);
const REGISTRY = 'registry.npmjs.org', AHEAD = 1 << 18, SILENCE = 3000;

export function outsideBindings(L) {
  const { sys, uv, bindings, data, symbols, AsyncWrap, Errno } = L, V = data.values, { setTimeout, fetch, AbortController, Uint8Array } = globalThis;
  const wires = new WeakMap(), secured = new WeakSet(), refuses = new Set([REGISTRY]);       // hosts that are known to refuse what the browser has to ask for first
  const allows = new Set([REGISTRY]);                                                        // hosts that have let this program read an answer
  const noAnswer = (host, why) => L.ask({ q: 'noAnswer', host, why });
  const why = (code, w, words) => { const e = new Error(code === 'ENOTFOUND' ? `getaddrinfo ENOTFOUND ${w.host}` : `connect ${code} ${w.host}:${w.port}: ${words}`); e.errno = code === 'ENOTFOUND' ? uv.EAI_NONAME : uv[code]; e.code = code; e.syscall = code === 'ENOTFOUND' ? 'getaddrinfo' : 'connect'; if (code === 'ENOTFOUND') { e.errno = -3008; e.hostname = w.host; } else { e.address = w.host; e.port = w.port; } return e; };

  let github, githubRefuses = false; const relay = makeRelay(L);

  class Wire {
    constructor(fd, handle, address, port) {
      Object.assign(this, { fd, handle, address, port, host: L.nameOf(address), out: [], size: 0, asked: [], busy: false, heard: false, closing: false, over: false });
      this.raw = []; this.rawSize = 0;                         // what the program has written for requests that may still go through the relay
      let now; this.reader = makeReader({ head: (h) => { now = { ...h, body: [] }; if (/100-continue/i.test(header(h.headers, 'expect') ?? '')) this.say(writeHead('HTTP/1.1 100 Continue', [])); }, body: (b) => now.body.push(b.slice()), end: () => { now.raw = this.cut(this.rawSize - this.reader.rest); this.asked.push(now); this.next(); } }, { requests: true });
      this.look = () => { this.push(); this.read(); }; L.poll(this.look);
      setTimeout(() => { if (!this.heard && !this.over && !this.relayed) this.fail(why('ECONNREFUSED', this, 'nothing was said on this connection. Only HTTP gets out of a web page, and there the program speaks first')); }, SILENCE);
    }
    get secure() { return secured.has(this.handle); }
    // What goes through the relay is not for us to read. From the handshake on, all of it is the relay's business
    get relayable() { return this.port === 443 && this.secure; }
    get relayed() { return this.relayable && (this.through ??= relay.has(this.host)); }
    cut(n) { const out = []; while (n > 0 && this.raw.length) { const b = this.raw[0]; if (b.length <= n) { out.push(this.raw.shift()); n -= b.length; this.rawSize -= b.length; } else { out.push(b.subarray(0, n)); this.raw[0] = b.subarray(n); this.rawSize -= n; n = 0; } } return out; }
    // The host has come onto the list while this connection was the browser's. From this request on it is the relay's, and the program notices nothing
    change(q) {
      if (this.over) return; this.over = true; L.unpoll(this.look); this.room?.();
      // It has been told to go on already, and must not be told twice
      const without = (r) => { if (!/100-continue/i.test(header(r.headers, 'expect') ?? '')) return r.raw; const all = new Uint8Array(r.raw.reduce((n, b) => n + b.length, 0)); let at = 0; for (const b of r.raw) { all.set(b, at); at += b.length; } let s = ''; for (let i = 0; i < Math.min(all.length, 1 << 20); i++) s += String.fromCharCode(all[i]); const x = /\r?\nexpect:[^\r\n]*/i.exec(s.slice(0, s.search(/\r?\n\r?\n/))); return x ? [all.subarray(0, x.index), all.subarray(x.index + x[0].length)] : [all]; };
      const first = [q, ...this.asked.splice(0)].flatMap(without).concat(this.raw.splice(0));
      relay.take({ fd: this.fd, handle: this.handle, wrap: this.wrap, host: this.host, before: this.out.splice(0), first });
    }
    give_(wrap, opened) { this.over = true; L.unpoll(this.look); relay.take({ fd: this.fd, handle: this.handle, wrap, host: this.host, opened }); }
    read() {
      if (this.relayed) { if (!sys.hasReader(this.fd)) this.end(); return; }
      for (let i = 0; i < 16 && !this.over && !this.deaf; i++) {
        const b = L.scratch; let k; try { k = sys.read(this.fd, b, 0, b.length); } catch (e) { if (!(e instanceof Errno)) throw e; k = 0; }
        if (k === AGAIN) return; if (k === 0) { this.deaf = true; if (!sys.hasReader(this.fd)) return this.end(); if (!this.busy && !this.asked.length) this.end(); return; }
        this.heard = true; const piece = b.slice(0, k); if (relay.asks && this.relayable) { this.raw.push(piece); this.rawSize += k; } try { this.reader.feed(piece); } catch (e) { if (!/not HTTP/.test(e.message)) throw e; return this.fail(why('ECONNREFUSED', this, 'only HTTP gets out of a web page, and this is something else')); }
      }
      L.poke();
    }
    push() {
      while (this.out.length && !this.over) { const b = this.out[0]; let k; try { k = sys.write(this.fd, b); } catch (e) { if (!(e instanceof Errno)) throw e; return this.end(); } if (k === AGAIN) return; this.size -= k; if (k < b.length) this.out[0] = b.subarray(k); else this.out.shift(); }
      if (this.size < AHEAD) { this.room?.(); this.room = undefined; } if (this.closing && !this.out.length) this.end();
    }
    say(b) { if (this.over || !b.length) return; this.out.push(b); this.size += b.length; this.push(); }
    end() { if (this.over) return; this.over = true; this.stop?.abort(); this.room?.(); L.unpoll(this.look); sys.close(this.fd); }
    // The program's own socket gets the error, as if its connection had failed
    fail(e) { if (this.over) return; const h = this.wrap ?? this.handle; L.push(() => { const s = h[symbols.owner_symbol]; if (s && !s.destroyed && typeof s.destroy === 'function') s.destroy(e); this.end(); }); L.unpoll(this.look); }

    next() { if (this.busy || !this.asked.length || this.over) return; this.busy = true; this.answer(this.asked.shift()).then(() => { this.busy = false; if (this.asked.length) this.next(); else if (this.deaf) { this.closing = true; this.push(); } }, (e) => this.fail(e?.code ? e : why('ECONNREFUSED', this, String(e?.message ?? e)))); }
    async answer(q) {
      if (relay.asks && this.relayable && relay.has(this.host)) return this.change(q);
      const { method, address } = q, body = q.body.length ? new Uint8Array(q.body.reduce((n, b) => n + b.length, 0)) : undefined; let at = 0; for (const b of q.body) { body.set(b, at); at += b.length; }
      if (address[0] !== '/' || /^(CONNECT|TRACE|TRACK)$/.test(method)) throw why('ECONNREFUSED', this, 'a web page can\'t use a proxy, or this method');
      if (/\bwebsocket\b/i.test(header(q.headers, 'upgrade') ?? '')) throw why('ECONNREFUSED', this, 'a WebSocket to the outside isn\'t there');
      if (body && /^(GET|HEAD)$/.test(method)) throw why('ECONNREFUSED', this, `a web page can't send a body with ${method}`);
      const scheme = this.secure ? 'https:' : 'http:', url = `${scheme}//${this.host}${this.port === (this.secure ? 443 : 80) ? '' : ':' + this.port}${address}`;
      if (!this.secure && L.host.scriptUrl.startsWith('blob:https:')) throw why('ECONNREFUSED', this, 'a page that came over https may only ask over https');
      this.stop = new AbortController(); const all = q.headers.filter(([k]) => !NOT_OURS.test(k)), few = all.filter(([k, v]) => isPlain([k, v]) || (body && k.toLowerCase() === 'content-type'));
      const ask = (headers, more = {}) => fetch(url, { method, headers, body, redirect: 'follow', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', signal: this.stop.signal, ...more });
      let r; const known = refuses.has(this.host), isGithub = this.secure && this.host === 'github.com';
      // Whether the host is there, asked in a way that no host refuses
      const there = () => fetch(url, { mode: 'no-cors', credentials: 'omit', cache: 'no-store', signal: this.stop.signal }).then(() => true, () => false);
      // The page is asked once for each request at most, and not about the registry, which is known to allow web pages
      const safe = /^(GET|HEAD)$/.test(method), mayAsk = relay.asks && this.relayable && this.host !== REGISTRY; let asked = false, sent = false;
      const allowed = async () => { if (!mayAsk || asked) return false; asked = true; return relay.refused(this.host); };
      // What changes something is never sent twice. Where the browser asks first, a HEAD with the same headers finds out beforehand whether
      // the host refuses, and then it goes through the relay and no other way
      const headers_ = known ? few : all;
      if (mayAsk && !safe && !allows.has(this.host) && !(isGithub && githubRefuses) && (method !== 'POST' || !headers_.every(isPlain))) {
        if (!await ask(headers_, { method: 'HEAD', body: undefined }).then(() => true, () => false) && !this.over && await there() && !this.over && await allowed()) return this.change(q);
        if (this.over) return;
      }
      try { if (isGithub && githubRefuses) throw new Error(); sent = true; r = await ask(headers_); } catch (e) {
        if (this.over) return;
        if (isGithub && mayAsk && !asked && (githubRefuses || await there()) && !this.over && await allowed() && (safe || !sent)) return this.change(q);
        if (this.over) return;
        // What git wants from there can be had in another way
        if (isGithub) { const g = await (github ??= makeGithub({ fetch, wish: () => { try { return wishOf(L.process.argv, (f) => { try { return L.decodeUtf8(sys.readFile(f)); } catch { return undefined; } }, sys.cwd()); } catch { return undefined; } }, say: wishOf(L.process.argv, () => undefined, '') && ((text) => L.print(2, `remote: ${text}\n`)) }))({ method, address, authorization: header(q.headers, 'authorization'), body }).catch((x) => { noAnswer(this.host, 'refuses'); throw why('ECONNREFUSED', this, x.message); }); if (this.over) return; if (g) { githubRefuses = true; return this.give(q, g); } }
        if (!known && few.length < all.length && /^(GET|HEAD)$/.test(method)) try { r = await ask(few); refuses.add(this.host); } catch { /* it wasn't that */ }
        if (!r && this.host === REGISTRY && await fetch(`https://${REGISTRY}/npm/latest`, { cache: 'no-store', credentials: 'omit' }).then((x) => x.ok, () => false)) return this.missing(q);
        if (!r) {
          const found = await there(); if (this.over) return;
          // Where the browser may have sent it already, this one gets the error, and the next one goes through the relay
          if (found && await allowed() && (safe || !sent)) return this.change(q); if (this.over) return;
          noAnswer(this.host, found ? 'refuses' : 'gone'); throw found ? why('ECONNREFUSED', this, 'this host is there, but it refuses requests from web pages, and this program runs in one') : why('ENOTFOUND', this);
        }
      }
      allows.add(this.host);
      if (this.over) return void r.body?.cancel().catch(() => {});
      const last = q.minor === 0 ? !/keep-alive/i.test(header(q.headers, 'connection') ?? '') : /\bclose\b/i.test(header(q.headers, 'connection') ?? ''), none = method === 'HEAD' || r.status === 204 || r.status === 304, pieces = !none && q.minor === 1;
      const headers = [...r.headers].filter(([k]) => !/^(content-encoding|content-length|transfer-encoding|connection|keep-alive)$/i.test(k)); if (pieces) headers.push(['transfer-encoding', 'chunked']); headers.push(['connection', last || (!none && !pieces) ? 'close' : 'keep-alive']);
      const words = r.statusText || L.loaders.require('_http_server').STATUS_CODES[r.status] || ''; this.say(writeHead(`HTTP/1.1 ${r.status} ${words}`, headers));
      if (!none && r.body) for (const from = r.body.getReader(); ;) { const { value, done } = await from.read(); if (done) break; if (this.over) return void from.cancel().catch(() => {}); if (pieces) this.say(writeHead(value.length.toString(16), []).subarray(0, -2)); this.say(value); if (pieces) this.say(CRLF); if (this.size >= AHEAD) await new Promise((ok) => { this.room = ok; }); }
      if (pieces) this.say(END); this.finish(last || (!none && !pieces));
    }
    give(q, { status, headers, body }) { this.say(writeHead(`HTTP/1.1 ${status} ${L.loaders.require('_http_server').STATUS_CODES[status]}`, [...headers, ['content-length', String(body.length)], ['connection', 'keep-alive']])); if (q.method !== 'HEAD') this.say(body); }
    finish(last) { if (last) { this.closing = true; this.push(); } L.poke(); }
    // The registry gives a web page no readable answer for a package that isn't there
    missing(q) { const b = new TextEncoder().encode('{"error":"Not found"}'); this.say(writeHead('HTTP/1.1 404 Not Found', [['content-type', 'application/json'], ['content-length', String(b.length)], ['connection', 'keep-alive']])); if (q.method !== 'HEAD') this.say(b); }
  }
  const CRLF = new Uint8Array([13, 10]), END = new Uint8Array([48, 13, 10, 13, 10]); const { TextEncoder } = globalThis;
  L.outside = (handle, req, address, port, then) => {
    const [a, b] = sys.pipe(true, true); handle.take(a); wires.set(handle, new Wire(b, handle, address, port)); req.handle = handle; req.start();
    L.push(() => { const gone = handle.isClosed; if (!gone) then(); req.done('oncomplete', gone ? uv.ECANCELED : 0, handle, req, true, true); }); return 0;
  };

  // ---- tls_wrap
  const nothing = ['setVerifyMode', 'enableTrace', 'enableKeylogCallback', 'enableSessionCallbacks', 'setSession', 'requestOCSP', 'enableCertCb', 'enableALPNCb', 'writesIssuedByPrevListenerDone', 'loadSession', 'clientHelloDone', 'certCbDone', 'setOCSPResponse', 'setKeyCert', 'renegotiate', 'getSession', 'getTLSTicket', 'getFinished', 'getPeerFinished', 'getPeerX509Certificate', 'getX509Certificate', 'getSharedSigalgs'];
  const parents = new WeakMap();
  class TLSWrap extends AsyncWrap {
    #h; #name = false; #alpn = false;
    constructor(h) { super('TLSWRAP'); this.#h = h; secured.add(h); h.speakFor_(this); }
    get isStreamBase() { return true; } get fd() { return this.#h.fd; } get bytesRead() { return this.#h.bytesRead; } get bytesWritten() { return this.#h.bytesWritten; } get writeQueueSize() { return this.#h.writeQueueSize; } get isClosed() { return this.#h.isClosed; } listener_(f) { this.#h.listener_(f); } hold_(on) { this.#h.hold_(on); }
    readStart() { return this.#h.readStart(); } readStop() { return this.#h.readStop(); } useUserBuffer(b) { return this.#h.useUserBuffer(b); } shutdown(q) { return this.#h.shutdown(q); }
    receive(b) { this.#h.receive_(b); }
    start() { const w = wires.get(this.#h), begin = () => L.push(() => { if (this.isClosed) return; if (!w) return void this.call('onerror', L.unavailable('tls between programs in this tab')); w.wrap = this; this.call('onhandshakestart', L.now()); this.call('onhandshakedone'); }); if (w?.relayed) w.give_(this, begin); else begin(); }
    setServername(n) { this.#name = n; } getServername() { return this.#name; } setMaxSendFragment() { return 1; } destroySSL() {} verifyError() { return null; } hasPeerCertificate() { return true; } isSessionReused() { return false; } getVerifyResult() { return 0; }
    setALPNProtocols(b) { b = L.u8(b); for (let i = 0; i < b.length; i += b[i] + 1) if (String.fromCharCode(...b.subarray(i + 1, i + 1 + b[i])) === 'http/1.1') this.#alpn = 'http/1.1'; } getALPNNegotiatedProtocol() { return this.#alpn; }
    getProtocol() { return 'TLSv1.3'; } getCipher() { return { name: 'TLS_AES_128_GCM_SHA256', standardName: 'TLS_AES_128_GCM_SHA256', version: 'TLSv1.3' }; } getEphemeralKeyInfo() { return { type: 'ECDH', name: 'X25519', size: 253 }; } getCertificate() { return {}; }
    // The browser has examined the real one, and shows it to nobody. This says only whose it was. The module of a relay is told the host
    // and not the servername, so it can have examined only that one
    getPeerCertificate() { const w = wires.get(this.#h), n = (!w?.relayed && this.#name) || w?.host || 'localhost'; return { subject: `CN=${n}`, issuer: `CN=examined by the ${w?.relayed ? 'relay' : 'browser'}`, subjectaltname: L.ip(n) ? `IP Address:${n}` : `DNS:${n}`, infoAccess: '', ca: false, raw: L.toBuffer(new Uint8Array(0)) }; }
    exportKeyingMaterial() { throw L.unavailable('tls: exportKeyingMaterial'); }
  }
  for (const k of ['writeBuffer', 'writev', 'writeUtf8String', 'writeAsciiString', 'writeLatin1String', 'writeUcs2String']) L.hide(TLSWrap.prototype, k, { [k](...a) { return parents.get(this)[k](...a); } }[k]);
  for (const k of nothing) L.hide(TLSWrap.prototype, k, { [k]() {} }[k]);
  bindings.tls_wrap = () => ({ ...V.tls_wrap, TLSWrap, wrap(handle, context, server) { if (server) throw L.unavailable('a server for tls or https'); if (!(handle instanceof L.LibuvStreamWrap)) throw L.unavailable('tls over a stream that is no connection'); const w = new TLSWrap(handle); parents.set(w, handle); return w; } });
  const own = (what) => function() { throw L.unavailable(`tls with ${what} of the program's own`); };
  L.SecureContext = class SecureContext { getMinProto() { return 0x0303; } getMaxProto() { return 0x0304; } };
  for (const k of ['init', 'setOptions', 'addCACert', 'addRootCerts', 'useOwnCA', 'setAllowPartialTrustChain', 'setCipherSuites', 'setCiphers', 'setMinProto', 'setMaxProto', 'setSigalgs', 'setECDHCurve', 'setDHParam', 'addCRL', 'setSessionIdContext', 'setTicketKeys', 'getTicketKeys', 'setSessionTimeout', 'enableTicketKeyCallback', 'setCertificateCompression', 'close']) L.hide(L.SecureContext.prototype, k, { [k]() {} }[k]);
  for (const k of ['setKey', 'setCert', 'loadPKCS12', 'setEngineKey', 'setClientCertEngine']) L.hide(L.SecureContext.prototype, k, own('a certificate'));
}
