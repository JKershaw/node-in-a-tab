// A WebSocket of a page: the kernel is the browser's half of it (RFC 6455), over an ordinary connection to the program.
// The page has the other end of `channel`, and gets { t: 'open', protocol }, 'text', 'bytes', 'took' and 'closed'.
import { makeReader, header, writeHead } from './http.js';

const enc = new TextEncoder(), GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11', AHEAD = 1 << 20, MOST = 256 << 20;
const base64 = (b) => btoa(String.fromCharCode(...new Uint8Array(b)));
export function makeSocket({ ports, port, address, protocols, cookies, channel }) {
  const key = base64(crypto.getRandomValues(new Uint8Array(16))); let w, open = false, over = false, have = new Uint8Array(0), parts = [], size = 0, kind = 0, asked = null, timer, ahead = 0;
  const say = (x, move) => channel.postMessage(x, move);
  const finish = (code, reason = '', clean = false) => { if (over) return; over = true; clearTimeout(timer); w?.close(!clean); say({ t: 'closed', code, reason, clean, failed: !clean }); setTimeout(() => channel.close(), 1000); };
  function frame(op, b) {
    const n = b.length, long = n > 65535 ? 8 : n > 125 ? 2 : 0, f = new Uint8Array(6 + long + n), v = new DataView(f.buffer), mask = crypto.getRandomValues(new Uint8Array(4));
    f[0] = 128 | op; f[1] = 128 | (long === 8 ? 127 : long ? 126 : n); if (long === 2) v.setUint16(2, n); else if (long) { v.setUint32(2, Math.floor(n / 4294967296)); v.setUint32(6, n >>> 0); }
    f.set(mask, 2 + long); for (let i = 0, o = 6 + long; i < n; i++) f[o + i] = b[i] ^ mask[i & 3]; w.write(f);
  }
  const ending = (code, reason) => { const r = enc.encode(reason ?? '').subarray(0, 123), b = new Uint8Array(code === undefined ? 0 : 2 + r.length); if (code !== undefined) { b[0] = code >> 8; b[1] = code & 255; b.set(r, 2); } return b; };
  const wrong = (code) => { frame(8, ending(code)); finish(code === 1009 ? 1009 : 1006); };
  function whole() {
    const b = new Uint8Array(size); let at = 0; for (const p of parts) { b.set(p, at); at += p.length; } parts = []; size = 0; const k = kind; kind = 0;
    ahead += b.length; if (ahead > AHEAD) w.paused = true;
    if (k === 1) { let text; try { text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(b); } catch { return wrong(1007); } say({ t: 'text', text, n: b.length }); } else say({ t: 'bytes', bytes: b.buffer, n: b.length }, [b.buffer]);
  }
  function heard(b) {
    const all = new Uint8Array(have.length + b.length); all.set(have); all.set(b, have.length); have = all;
    while (!over) {
      if (have.length < 2) return; const op = have[0] & 15, last = have[0] & 128, short = have[1] & 127, long = short === 127 ? 8 : short === 126 ? 2 : 0, v = new DataView(have.buffer, have.byteOffset); if (have.length < 2 + long) return;
      const n = long === 8 ? v.getUint32(2) * 4294967296 + v.getUint32(6) : long ? v.getUint16(2) : short; if (have[0] & 0x70 || have[1] & 128 || (op > 7 && (!last || n > 125))) return wrong(1002); if (size + n > MOST) return wrong(1009);
      if (have.length < 2 + long + n) return; const c = have.slice(2 + long, 2 + long + n); have = have.subarray(2 + long + n);
      if (op === 8) { const code = n >= 2 ? c[0] << 8 | c[1] : 1005; if (!asked) frame(8, c); return finish(code, new TextDecoder().decode(c.subarray(2)), true); }
      if (op === 9) { frame(10, c); continue; } if (op === 10) continue; if (op > 2 || (op === 0) !== (kind !== 0)) return wrong(1002);
      if (op) kind = op; parts.push(c); size += n; if (last) whole();
    }
  }
  const reader = makeReader({
    async head(h) {
      const proof = base64(await crypto.subtle.digest('SHA-1', enc.encode(key + GUID))), chosen = header(h.headers, 'sec-websocket-protocol');
      if (over) return; if (h.status !== 101 || header(h.headers, 'sec-websocket-accept') !== proof || (chosen !== undefined && !protocols.includes(chosen))) return finish(1006);
      open = true; say({ t: 'open', protocol: chosen ?? '' }); const b = early; early = []; for (const x of b) heard(x);
    },
    body(b) { if (open) heard(b); else early.push(b); }, end() {},
  }); let early = [];
  channel.onmessage = ({ data: q }) => {
    if (over) return;
    if (q.t === 'send') { const b = typeof q.data === 'string' ? enc.encode(q.data) : new Uint8Array(q.data); frame(typeof q.data === 'string' ? 1 : 2, b); say({ t: 'took', n: q.n }); }
    else if (q.t === 'got') { ahead -= q.n; if (w.paused && ahead < AHEAD) { w.paused = false; ports.again(); } }
    else if (q.t === 'close') { if (!open) return finish(1006); asked = true; frame(8, ending(q.code, q.reason)); timer = setTimeout(finish, 5000, 1006); }
    else if (q.t === 'gone') { over = true; w?.close(); channel.close(); }
  };
  try { w = ports.open(port, { data(b) { if (over) return; try { reader.feed(b); } catch { finish(1006); } }, over: () => finish(1006) }); } catch { return finish(1006); }
  const origin = `http://localhost:${address.from}`;
  w.write(writeHead(`GET ${address.path} HTTP/1.1`, [['Host', `localhost:${port}`], ['Connection', 'Upgrade'], ['Pragma', 'no-cache'], ['Cache-Control', 'no-cache'], ['User-Agent', navigator.userAgent], ['Upgrade', 'websocket'], ['Origin', origin], ['Sec-WebSocket-Version', '13'], ...(cookies ? [['Cookie', cookies]] : []), ['Sec-WebSocket-Key', key], ...(protocols.length ? [['Sec-WebSocket-Protocol', protocols.join(', ')]] : [])]));
}
