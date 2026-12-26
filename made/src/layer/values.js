// buffer, string_decoder, encoding_binding, icu, url, url_pattern, crypto: plain JavaScript and what the browser has
import { md5, ripemd160, sha1 } from '@noble/hashes/legacy';
import { cryptoBindings } from './crypto.js';
import { sha224, sha256, sha384, sha512 } from '@noble/hashes/sha2';
import { hmac } from '@noble/hashes/hmac';
import { toBytes } from '../files.js';

export function valueBindings(L) {
  const { bindings, data, uv, AsyncWrap, ReqWrap, u8 } = L, { TextEncoder, TextDecoder, URL, atob, btoa } = L.browser;
  const enc = new TextEncoder(), dec = new TextDecoder('utf-8', { ignoreBOM: true }), dec16 = new TextDecoder('utf-16le', { ignoreBOM: true });
  const MAX_STRING = data.values.buffer.kStringMaxLength;
  let BufferProto;
  L.toBuffer = (b) => { if (b.byteLength && (b.byteOffset || b.byteLength !== b.buffer.byteLength)) b = b.slice(); return Object.setPrototypeOf(new Uint8Array(b.buffer, b.byteOffset, b.byteLength), BufferProto); };
  const own = (b) => b.buffer instanceof SharedArrayBuffer || b.buffer.resizable ? b.slice() : b;       // the browser's own decoders refuse shared memory

  // ---- Bytes to text
  const chars = (a) => { if (a.length <= 4096) return String.fromCharCode.apply(null, a); let r = ''; for (let i = 0; i < a.length; i += 4096) r += String.fromCharCode.apply(null, a.subarray(i, i + 4096)); return r; };
  const slices = {
    utf8(b) { if (b.length < 24) { let s = ''; for (let i = 0; i < b.length; i++) { if (b[i] > 127) return dec.decode(own(b)); s += String.fromCharCode(b[i]); } return s; } return dec.decode(own(b)); },
    latin1: (b) => b.length < 8192 ? chars(b) : dec16.decode(new Uint16Array(b)),
    ascii: (b) => slices.latin1(b.map((x) => x & 127)),
    ucs2: (b) => { const n = b.length >> 1, a = new Uint16Array(n); new Uint8Array(a.buffer).set(b.subarray(0, n * 2)); return chars(a); },
    hex: (b) => own(b).toHex(), base64: (b) => own(b).toBase64(), base64url: (b) => own(b).toBase64({ alphabet: 'base64url', omitPadding: true }),
  };
  L.decodeUtf8 = slices.utf8;
  // ---- Text to bytes
  const latin1 = (s) => { const b = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i); return b; };
  const ucs2 = (s) => { const a = new Uint16Array(s.length); for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i); return new Uint8Array(a.buffer); };
  const B64 = new Int8Array(65536).fill(-1); [...'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'].forEach((c, i) => { B64[c.charCodeAt(0)] = i; }); B64[45] = 62; B64[95] = 63;
  const base64 = (s) => {                                     // takes both alphabets, leaves out what doesn't belong there, ends at '='
    try { return Uint8Array.fromBase64(s); } catch { /* not a clean one */ }
    const out = new Uint8Array(Math.ceil(s.length * 3 / 4)); let n = 0, bits = 0, have = 0;
    for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); if (c === 61) break; const v = B64[c]; if (v < 0) continue; bits = (bits << 6 | v) & 0xffffff; have += 6; if (have >= 8) { have -= 8; out[n++] = bits >> have & 255; } }
    return out.subarray(0, n);
  };
  const HEX = new Int8Array(65536).fill(-1); for (let i = 0; i < 22; i++) HEX['0123456789abcdefABCDEF'.charCodeAt(i)] = i < 16 ? i : i - 6;
  const hex = (s) => { const out = new Uint8Array(s.length >> 1); for (let i = 0; i < out.length; i++) { const a = HEX[s.charCodeAt(i * 2)], b = HEX[s.charCodeAt(i * 2 + 1)]; if (a < 0 || b < 0) return out.subarray(0, i); out[i] = a << 4 | b; } return out; };
  const by = { utf8: toBytes, 'utf-8': toBytes, latin1, binary: latin1, ascii: latin1, ucs2, 'ucs-2': ucs2, utf16le: ucs2, 'utf-16le': ucs2, base64, base64url: base64, hex, buffer: toBytes };
  const numbers = data.values.string_decoder.encodings;       // the order of `enum encoding`
  L.encode = (s, e) => (by[typeof e === 'number' ? numbers[e] : e] ?? by[String(e).toLowerCase()] ?? toBytes)(s);

  const slice = (d) => (b, start, end) => {
    const all = u8(b), n = all.length, s = start === undefined ? 0 : Math.trunc(+start) || 0; let e = end === undefined ? n : Math.trunc(+end) || 0;
    if (s < 0 || e < 0) throw L.error(RangeError, 'ERR_OUT_OF_RANGE', 'Index out of range'); if (e > n) e = n; if (e <= s) return '';
    const max = d === slices.hex ? MAX_STRING / 2 : d === slices.ucs2 ? MAX_STRING * 2 : MAX_STRING;
    if (e - s > max) throw L.error(Error, 'ERR_STRING_TOO_LONG', `Cannot create a string longer than 0x${MAX_STRING.toString(16)} characters`);
    return d(all.subarray(s, e));
  };
  const write = (f, unit = 1) => (t, s, off = 0, len) => { const to = u8(t); if (off > to.length) throw L.error(RangeError, 'ERR_BUFFER_OUT_OF_BOUNDS', '"offset" is outside of buffer bounds'); let n = Math.min(len ?? Infinity, to.length - off); n -= n % unit; const b = f(s); n = Math.min(n, b.length); to.set(n < b.length ? b.subarray(0, n) : b, off); return n; };
  const utf8Write = (t, s, off = 0, len) => {
    const to = u8(t); if (off > to.length) throw L.error(RangeError, 'ERR_BUFFER_OUT_OF_BOUNDS', '"offset" is outside of buffer bounds');
    const n = Math.min(len ?? Infinity, to.length - off);
    if (s.length < 48 && s.length <= n) { let i = 0; for (; i < s.length; i++) { const c = s.charCodeAt(i); if (c > 127) break; to[off + i] = c; } if (i === s.length) return i; }
    if (to.buffer instanceof SharedArrayBuffer || to.buffer.resizable) { const x = new Uint8Array(n), w = enc.encodeInto(s, x).written; to.set(x.subarray(0, w), off); return w; }
    return enc.encodeInto(s, to.subarray(off, off + n)).written;
  };
  const cmp = (a, b) => { const n = Math.min(a.length, b.length); for (let i = 0; i < n; i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1; return a.length < b.length ? -1 : a.length > b.length ? 1 : 0; };
  function search(h, n, off, forward, end, step = 1) {        // IndexOfOffset and SearchString of node_buffer.cc
    const size = step === 2 ? h.length & ~1 : h.length; let stop = Math.min(Math.max(end ?? size, 0), size); if (step === 2) stop &= ~1;
    let at;
    if (off < 0) at = off + size >= 0 ? size + off : forward || !n.length ? 0 : -1; else at = off + n.length <= size ? off : !n.length ? size : forward ? -1 : size - 1;
    if (!n.length) return Math.min(at, stop);
    if (!size || at < 0) return -1;
    if (!forward && at >= stop) { if (!stop) return -1; at = stop - 1; } else if (forward && at >= stop) return -1;
    if (step === 2 && forward) { at += at % 2; if (at >= stop) return -1; }
    if ((forward && n.length + at > stop) || n.length > stop) return -1;
    const last = stop - n.length, same = (i) => { for (let j = 1; j < n.length; j++) if (h[i + j] !== n[j]) return false; return true; };
    if (forward) { for (let i = at; i <= last; i++) { i = h.indexOf(n[0], i); if (i < 0 || i > last) return -1; if (i % step === 0 && same(i)) return i; } return -1; }
    for (let i = Math.min(at, last); i >= 0; i--) { i = h.lastIndexOf(n[0], i); if (i < 0) return -1; if (i % step === 0 && same(i)) return i; } return -1;
  }
  const swap = (n) => (b) => { const x = u8(b); for (let i = 0; i + n <= x.length; i += n) for (let j = 0; j < n / 2; j++) { const t = x[i + j]; x[i + j] = x[i + n - 1 - j]; x[i + n - 1 - j] = t; } return b; };
  bindings.buffer = () => ({
    ...data.values.buffer, setBufferPrototype(p) { BufferProto = p; }, getZeroFillToggle: L.nop, setDetachKey: L.nop,
    atob(s) { try { return atob(s); } catch { return /[^A-Za-z0-9+/=\t\n\f\r ]/.test(s) || /=[^=\s]/.test(s) || /=\s*=\s*=/.test(s) ? -2 : -1; } }, btoa(s) { try { return btoa(s); } catch { return -1; } },
    byteLengthUtf8: (s) => { let n = s.length; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); if (c > 127) { n += c > 2047 ? 2 : 1; if (c >= 0xd800 && c < 0xdc00 && i + 1 < s.length) { const d = s.charCodeAt(i + 1); if (d >= 0xdc00 && d < 0xe000) i++; } } } return n; },
    stringLengthUtf8: (b) => dec.decode(own(u8(b))).length,
    compare: (a, b) => cmp(u8(a), u8(b)), compareOffset: (a, b, ts, ss, te, se) => { a = u8(a); b = u8(b); if (ss > a.length) throw L.error(RangeError, 'ERR_OUT_OF_RANGE', 'The value of "sourceStart" is out of range.'); if (ts > b.length) throw L.error(RangeError, 'ERR_OUT_OF_RANGE', 'The value of "targetStart" is out of range.'); return cmp(a.subarray(ss, se), b.subarray(ts, te)); },
    copy(src, dst, ts, ss, n) { u8(dst).set(u8(src).subarray(ss, ss + n), ts); return n; }, copyArrayBuffer(d, doff, s, soff, n) { new Uint8Array(d, doff, n).set(new Uint8Array(s, soff, n)); }, createUnsafeArrayBuffer: (n) => new ArrayBuffer(n),
    fill(t, v, s, e, encoding) {
      const b = u8(t); s = +s; e = +e; if (s < 0 || e < 0) throw L.error(RangeError, 'ERR_OUT_OF_RANGE', 'Index out of range'); if (s > e || e > b.length) return -2;
      let x; if (typeof v === 'string') x = L.encode(v, encoding ?? 'utf8'); else if (ArrayBuffer.isView(v)) x = u8(v); else { b.fill(v & 255, s, e); return undefined; }
      const n = e - s; if (x.length >= n) { b.set(x.subarray(0, n), s); return undefined; } if (!x.length) return n === 0 ? undefined : -1;
      b.set(x, s); let have = x.length; while (have < n) { const k = Math.min(have, n - have); b.copyWithin(s + have, s, s + k); have += k; } return undefined;
    },
    indexOfString: (h, s, off, e, forward, end) => search(u8(h), L.encode(s, e), off, forward, end, numbers[e] === 'utf16le' ? 2 : 1),
    indexOfBuffer: (h, n, off, e, forward, end) => search(u8(h), u8(n), off, forward, end, numbers[e] === 'utf16le' ? 2 : 1),
    indexOfNumber: (h, n, off, forward, end) => search(u8(h), [n & 255], off, forward, end),
    swap16: swap(2), swap32: swap(4), swap64: swap(8),
    isUtf8: (b) => { b = L.live(b); try { new TextDecoder('utf-8', { fatal: true }).decode(own(b)); return true; } catch { return false; } }, isAscii: (b) => { b = L.live(b); for (let i = 0; i < b.length; i++) if (b[i] > 127) return false; return true; },
    asciiSlice: slice(slices.ascii), latin1Slice: slice(slices.latin1), hexSlice: slice(slices.hex), ucs2Slice: slice(slices.ucs2), utf8Slice: slice(slices.utf8), base64Slice: slice(slices.base64), base64urlSlice: slice(slices.base64url),
    base64Write: write(base64), base64urlWrite: write(base64), hexWrite: write(hex), ucs2Write: write(ucs2, 2), asciiWriteStatic: write(latin1), latin1WriteStatic: write(latin1), utf8WriteStatic: utf8Write,
  });
L.live = (b) => (b.buffer ?? b).detached ? new Uint8Array(0) : u8(b);

  // ---- string_decoder.cc, step by step
  const MISSING = 4, BUFFERED = 5, FIELD = 6, name = (st) => numbers[st[FIELD]], str = { ascii: slices.ascii, utf8: slices.utf8, 'utf-8': slices.utf8, base64: slices.base64, utf16le: slices.ucs2, latin1: slices.latin1, hex: slices.hex, base64url: slices.base64url };
  const decodeStep = (st, chunk) => {
      if (typeof chunk === 'string') return chunk;
      if (!ArrayBuffer.isView(chunk)) throw L.error(TypeError, 'ERR_INVALID_ARG_TYPE', 'The "buf" argument must be an instance of Buffer, TypedArray, or DataView.');
      let d = u8(chunk), pre = ''; const e = name(st), text = str[e];
      if (d.length > MAX_STRING) throw L.error(Error, 'ERR_STRING_TOO_LONG', `Cannot create a string longer than 0x${MAX_STRING.toString(16)} characters`);
      if (e !== 'utf8' && e !== 'utf16le' && e !== 'base64' && e !== 'base64url') return text(d);
      if (st[MISSING] > 0) {
        if (e === 'utf8') for (let i = 0; i < d.length && i < st[MISSING]; i++) if ((d[i] & 0xc0) !== 0x80) { st[MISSING] = 0; for (let j = 0; j < i; j++) st[st[BUFFERED] + j] = d[j]; st[BUFFERED] += i; d = d.subarray(i); break; }
        const k = Math.min(d.length, st[MISSING]); for (let j = 0; j < k; j++) st[st[BUFFERED] + j] = d[j]; d = d.subarray(k); st[MISSING] -= k; st[BUFFERED] += k;
        if (st[MISSING] === 0) { pre = text(st.slice(0, st[BUFFERED])); st[BUFFERED] = 0;
          if (e === 'utf16le' && pre.length && (pre.charCodeAt(pre.length - 1) & 0xfc00) === 0xd800) { const c = pre.charCodeAt(pre.length - 1); st[0] = c & 255; st[1] = c >> 8; st[BUFFERED] = 2; st[MISSING] = 2; pre = pre.slice(0, -1); if (d.length) { return pre + decodeStep(st, d); } } }
      }
      const n = d.length; if (!n) return pre;
      if (e === 'utf8' && d[n - 1] & 0x80) {
        for (let i = n - 1; ; i--) {
          st[BUFFERED]++;
          if ((d[i] & 0xc0) === 0x80) { if (st[BUFFERED] >= 4 || i === 0) { st[BUFFERED] = 0; break; } } else {
            if ((d[i] & 0xe0) === 0xc0) st[MISSING] = 2; else if ((d[i] & 0xf0) === 0xe0) st[MISSING] = 3; else if ((d[i] & 0xf8) === 0xf0) st[MISSING] = 4; else { st[BUFFERED] = 0; break; }
            if (st[BUFFERED] >= st[MISSING]) { st[MISSING] = 0; st[BUFFERED] = 0; } st[MISSING] -= st[BUFFERED]; break;
          }
        }
      } else if (e === 'utf16le') { if (n % 2) { st[BUFFERED] = 1; st[MISSING] = 1; } else if ((d[n - 1] & 0xfc) === 0xd8) { st[BUFFERED] = 2; st[MISSING] = 2; } } else if (e !== 'utf8') { st[BUFFERED] = n % 3; if (st[BUFFERED]) st[MISSING] = 3 - st[BUFFERED]; }
      const k = n - st[BUFFERED]; for (let j = 0; j < st[BUFFERED]; j++) st[j] = d[k + j];
      return pre + (k ? text(d.subarray(0, k)) : '');
  };
  bindings.string_decoder = () => ({ ...data.values.string_decoder, decode: decodeStep,
    flush(st) { if (name(st) === 'utf16le' && st[BUFFERED] % 2) { st[MISSING]--; st[BUFFERED]--; } if (!st[BUFFERED]) return ''; const r = str[name(st)](st.slice(0, st[BUFFERED])); st[MISSING] = st[BUFFERED] = 0; return r; },
  });

  // ---- Text encodings: the browser has all that ICU has
  const results = new Uint32Array(2), ascii = /^[\0-\x7f]*$/;
  const toASCII = (s) => { if (ascii.test(s) && !/xn--/i.test(s)) return s.toLowerCase(); try { return new URL('ws://' + s).hostname; } catch { return ''; } };
  const toUnicode = (s) => /xn--/i.test(s) ? L.loaders.require('punycode').toUnicode(s) : s;
  bindings.encoding_binding = () => ({ ...data.values.encoding_binding, encodeIntoResults: results,
    encodeInto(s, d) { const shared = d.buffer instanceof SharedArrayBuffer, t = shared ? new Uint8Array(d.length) : d, x = enc.encodeInto(s, t); if (shared) d.set(t.subarray(0, x.written)); results[0] = x.read; results[1] = x.written; },
    encodeUtf8String: (s) => enc.encode(s),
    decodeUTF8(b, ignoreBOM, fatal) { try { return new TextDecoder('utf-8', { ignoreBOM, fatal }).decode(own(u8(b))); } catch { throw L.error(TypeError, 'ERR_ENCODING_INVALID_ENCODED_DATA', 'The encoded data was not valid for encoding utf-8'); } },
    toASCII, toUnicode, decodeLatin1: (b) => slices.latin1(u8(b)) });
  const wide = /[\u1100-\u115f\u231a\u231b\u2329\u232a\u23e9-\u23ec\u23f0\u23f3\u25fd\u25fe\u2614\u2615\u2648-\u2653\u267f\u2693\u26a1\u26aa\u26ab\u26bd\u26be\u26c4\u26c5\u26ce\u26d4\u26ea\u26f2\u26f3\u26f5\u26fa\u26fd\u2705\u270a\u270b\u2728\u274c\u274e\u2753-\u2755\u2757\u2795-\u2797\u27b0\u27bf\u2b1b\u2b1c\u2b50\u2b55\u2e80-\u303e\u3041-\u33ff\u3400-\u4dbf\u4e00-\ua4cf\ua960-\ua97f\uac00-\ud7a3\uf900-\ufaff\ufe10-\ufe19\ufe30-\ufe6f\uff01-\uff60\uffe0-\uffe6]/, zero = /[\p{Mn}\p{Me}\p{Cf}]/u;
  bindings.icu = () => ({
    getStringWidth(s, ambiguous, expand) { let n = 0; for (const c of s) { const p = c.codePointAt(0); if (p < 32 || (p >= 127 && p < 160)) continue; if (p < 127) n++; else if (p !== 0xad && zero.test(c)) continue; else if (p > 0xffff ? (p >= 0x1f000 && /\p{Emoji_Presentation}/u.test(c)) || (p >= 0x20000 && p < 0x3fffe) || (p >= 0x16fe0 && p < 0x1b300) || (p >= 0x1f200 && p < 0x1f270) : wide.test(c)) n += 2; else n++; } return n; },
    icuErrName: (n) => n === -1 ? 'U_ILLEGAL_ARGUMENT_ERROR' : 'U_ZERO_ERROR',
    transcode(src, from, to) {
      const ok = ['utf8', 'ucs2', 'utf16le', 'latin1', 'binary', 'ascii']; if (!ok.includes(from) || !ok.includes(to)) return -1;
      const s = from === 'utf8' ? slices.utf8(u8(src)) : from === 'ucs2' || from === 'utf16le' ? slices.ucs2(u8(src)) : from === 'ascii' ? slices.ascii(u8(src)) : slices.latin1(u8(src));
      if (to === 'utf8') return L.toBuffer(enc.encode(s)); if (to === 'ucs2' || to === 'utf16le') return L.toBuffer(ucs2(s));
      const max = to === 'ascii' ? 127 : 255, o = []; for (const c of s) o.push(c.codePointAt(0) > max ? 63 : c.codePointAt(0)); return L.toBuffer(Uint8Array.from(o));
    },
    hasConverter: (n) => { try { new TextDecoder(n); return true; } catch { return false; } },
    getConverter: (n, flags) => ({ n, d: new TextDecoder(n, { fatal: !!(flags & 2), ignoreBOM: !!(flags & 4) }) }),
    decode(c, input, flags, from) { try { return c.d.decode(own(u8(input)), { stream: !(flags & 1) }); } catch { throw L.error(TypeError, 'ERR_ENCODING_INVALID_ENCODED_DATA', `The encoded data was not valid for encoding ${from}`); } },
  });

  // ---- URL: the browser's own parser, and the places of the parts as ada counts them
  const c = new Uint32Array(9), NONE = 4294967295, types = { 'http:': 0, 'https:': 2, 'ws:': 3, 'ftp:': 4, 'wss:': 5, 'file:': 6 };
  const fill = (u) => {
    const h = u.href, p = u.protocol.length, auth = h.startsWith('//', p); c[0] = p;
    c[1] = auth ? p + 2 + u.username.length : p; c[2] = u.password ? c[1] + 1 + u.password.length : c[1];
    c[3] = c[2] + (u.username || u.password ? 1 : 0) + u.hostname.length; c[4] = u.port === '' ? NONE : +u.port;
    c[5] = c[3] + (u.port === '' ? 0 : 1 + u.port.length); if (!auth && h.startsWith('/.//', p)) c[5] += 2;
    const hash = h.indexOf('#'), q = h.indexOf('?'); c[7] = hash < 0 ? NONE : hash; c[6] = q < 0 || (hash >= 0 && q > hash) ? NONE : q; c[8] = types[u.protocol] ?? 1; return h;
  };
  const invalid = (input, base) => { const e = L.error(TypeError, 'ERR_INVALID_URL', 'Invalid URL'); e.input = input; if (base !== undefined) e.base = base; return e; };
  const parse = (s, b, raise) => { let u; try { u = b === undefined ? new URL(s) : new URL(s, b); } catch { if (raise) throw invalid(s, b); return undefined; } return fill(u); };
  const parts = ['protocol', 'host', 'hostname', 'port', 'username', 'password', 'pathname', 'search', 'hash', 'href'];
  bindings.url = () => ({ urlComponents: c, parse, canParse: (s, b) => b === undefined ? URL.canParse(s) : URL.canParse(s, b), getOrigin: (h) => new URL(h).origin,
    update(h, a, v) { const u = new URL(h); try { u[parts[a]] = v; } catch { return false; } return fill(u); },
    pathToFileURL(p, windows, host) { const e = p.replace(windows ? /[%\n\r\t?#]/g : /[%\\\n\r\t?#]/g, (x) => '%' + x.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')); const u = new URL('file://' + (windows ? '/' + e.replace(/\\/g, '/').replace(/^\/+/, '') : e)); if (windows && host !== undefined) { u.hostname = host; if (!u.hostname) throw invalid(p, host); } return fill(u); },
    domainToASCII: (d) => { try { return new URL('ws://' + d).hostname; } catch { return ''; } }, domainToUnicode: (d) => { try { return toUnicode(new URL('ws://' + d).hostname); } catch { return ''; } },
    format(h, hash, unicode, search_, auth) { const u = new URL(h); if (!hash) u.hash = ''; if (!search_) u.search = ''; if (!auth) { u.username = ''; u.password = ''; } return unicode && u.hostname ? u.href.replace(u.hostname, () => toUnicode(u.hostname)) : u.href; } });
  bindings.url_pattern = () => ({ URLPattern: L.browser.URLPattern });

  // ---- crypto: random numbers and the usual hashes. All the rest is in crypto.js, over OpenSSL, which comes when it is needed
  const algorithms = { md5, sha1, sha224, sha256, sha384, sha512, ripemd160 }, find = (n) => js.off ? undefined : algorithms[String(n).toLowerCase().replace(/^rsa-/, '').replace(/^sha-(\d)/, 'sha$1').replace(/^sha2-(\d)/, 'sha$1').replace(/^(ripemd|rmd160)$/, 'ripemd160').replace(/^dss1$/, 'sha1')];
  const give = (b, encoding) => { if (!encoding || encoding === 'buffer') return L.toBuffer(b); const e = L.loaders.require('internal/util').normalizeEncoding(encoding); return e ? L.toBuffer(b).toString(e) : L.toBuffer(b); };
  const input = (d, encoding) => typeof d === 'string' ? L.encode(d, encoding === undefined || encoding === 'buffer' ? 'utf8' : encoding) : u8(d);
  const random = (b) => { for (let i = 0; i < b.length; i += 65536) { const x = L.browser.crypto.getRandomValues(new Uint8Array(Math.min(65536, b.length - i))); b.set(x, i); } };
  // What can be done without OpenSSL, or undefined
  const js = { hash: (n, d, size) => { const f = find(n); return f && (size === undefined || size === f.outputLen) ? f(d) : undefined; }, hmac: (n, k, d) => { const f = find(n); return f && hmac(f, k, d); } };
  const more = cryptoBindings(L, { input, give, random, js });
  class Hash {
    constructor(a, xof, ...rest) { if (a instanceof more.Hash) return new more.Hash(a, xof); const f = a instanceof Hash ? a.h.outputLen !== undefined && a : find(a); if (!f || rest.length > 2 || (xof !== undefined && xof !== (f.outputLen ?? f.h.outputLen))) return new more.Hash(a, xof, ...rest); this.h = f instanceof Hash ? f.h.clone() : f.create(); }
    update(d, encoding) { this.h.update(input(d, encoding)); return true; }
    digest(encoding) { if (!this.out) this.out = this.h.digest(); return give(this.out.slice(), encoding); }
  }
  Object.setPrototypeOf(more.Hash.prototype, Hash.prototype);
  class Hmac {
    init(a, key) { const f = find(a); if (f) this.h = hmac.create(f, more.secretOf(key)); else { this.h = new more.Hmac(); this.h.init(a, key); this.far = true; } }
    update(d, encoding) { if (this.far) return this.h.update(d, encoding); this.h.update(input(d, encoding)); return true; }
    digest(encoding) { if (this.far) return this.h.digest(encoding); const b = this.done ? new Uint8Array(0) : this.h.digest(); this.done = true; return give(b, encoding); }
  }
  class RandomBytesJob extends ReqWrap { constructor(mode, buf, off, size) { super('RANDOMBYTESREQUEST'); this.go = () => random(new Uint8Array(L.pure(buf).buffer, L.pure(buf).byteOffset + off, size)); this.mode = mode; } run() { this.go(); if (this.mode === data.values.crypto.kCryptoJobSync) return [undefined, undefined]; this.start(); L.push(() => this.done('ondone', undefined, undefined)); return undefined; } }
  const missing = (n) => /^[A-Z]/.test(n) ? L.noClass(n, `crypto: ${n.replace(/Job$/, '')}`) : L.no(`crypto: ${n}`);
  bindings.crypto = () => {
    const o = { ...data.values.crypto }; for (const n of data.names.crypto) o[n] = missing(n);
    return Object.assign(o, more.all, { SecureContext: L.SecureContext, Hash, Hmac, RandomBytesJob, randomFillSync: (b, off, size) => { const x = L.pure(b); random(new Uint8Array(x.buffer, x.byteOffset + off, size)); }, timingSafeEqual: (a, b) => { const x = u8(a), y = u8(b); if (x.length !== y.length) throw L.error(RangeError, 'ERR_CRYPTO_TIMING_SAFE_EQUAL_LENGTH', 'Input buffers must have the same byte length'); let d = 0; for (let i = 0; i < x.length; i++) d |= x[i] ^ y[i]; return d === 0; },
      oneShotDigest: (a, id, cache, d, e, enc, size, name, custom) => { d = input(d); return give(js.hash(a, d, size) ?? more.hashOnce(a, d, size, name, custom), e); }, secureBuffer: (n) => new Uint8Array(n), secureHeapUsed: () => undefined,
      getHashes: () => [...data.hashes], getCachedAliases: () => ({ __proto__: null }), getCachedMacAliases: () => ({ __proto__: null }), getSSLCiphers: () => [...data.sslCiphers],
      testFipsCrypto: () => false, setEngine: () => true, getOpenSSLSecLevelCrypto: () => 2,
      setupFipsIndicatorChannel: L.nop, startLoadingCertificatesOffThread: L.nop, getBundledRootCertificates: () => [], getSystemCACertificates: () => [], getExtraCACertificates: () => [], getUserRootCertificates: () => [], resetRootCertStore: L.nop });
  };
}
