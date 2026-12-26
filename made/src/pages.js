// What a page asks of a program: from the service worker of its address to the program, and back. Part of the kernel.
import { makeReader, header, writeHead, latin } from './http.js';
import { makeCookies } from './cookies.js';
import { makeSocket } from './sockets.js';
import { Errno } from './memory.js';

const AHEAD = 1 << 20, enc = new TextEncoder();
const ADDED = [['Cross-Origin-Embedder-Policy', 'credentialless'], ['Cross-Origin-Opener-Policy', 'same-origin'], ['Cross-Origin-Resource-Policy', 'cross-origin']];
export const OURS = '/~node-in-a-tab/';                      // addresses below this one are ours, and never the program's

// Where our script goes: behind what may stand in front of it. -1: more has to come first
export function placeFor(s, last) {
  let i = s.charCodeAt(0) === 0xef && s.startsWith('\xef\xbb\xbf') ? 3 : 0;
  for (const what of [/^(?:\s+|<!--[^]*?-->|<\?[^>]*>)*<!doctype[^>]*>/i, /^(?:\s+|<!--[^]*?-->)*<html(?:\s(?:"[^"]*"|'[^']*'|[^>"'])*)?>/i, /^(?:\s+|<!--[^]*?-->)*<head(?:\s(?:"[^"]*"|'[^']*'|[^>"'])*)?>/i]) {
    const rest = s.slice(i), m = what.exec(rest); if (m) { i += m[0].length; continue; }
    if (!last && /^(?:\s+|<!--[^]*?-->)*(?:<(?:!(?:-(?:-[^]*)?|d[^>]*)?|h[^>]*|\?[^>]*)?)?$/i.test(rest)) return -1;
  }
  return i;
}
// In rules, the program's own address, as it knows it, becomes the one that the page has here
const RULE_HOST = /(^|[\s;,])(?:https?:\/\/)?(?:localhost|127\.0\.0\.1|\[::1\]):(\d+)(?=[/\s;,]|$)/gi;
const ownRules = (policy, port, origin) => policy.replace(RULE_HOST, (all, before, p) => +p === port ? before + origin : all);
// The rules of a page about what may run in it, with what our script needs added
export function loosen(policy, nonce, origin) {
  let used = false;
  const one = (p) => {
    const d = new Map(); for (const x of p.split(';')) { const [k, ...v] = x.trim().split(/\s+/); if (k && !d.has(k.toLowerCase())) d.set(k.toLowerCase(), v); }
    d.delete('frame-ancestors');
    const from = ['script-src-elem', 'script-src', 'default-src'].find((k) => d.has(k)), l = d.get(from);
    if (l && !(l.some((x) => /^'unsafe-inline'$/i.test(x)) && !l.some((x) => /^'(nonce-|sha\d+-|strict-dynamic')/i.test(x)))) { d.set(from === 'default-src' ? 'script-src' : from, [...l.filter((x) => !/^'none'$/i.test(x)), `'nonce-${nonce}'`]); used = true; }
    const to = ['connect-src', 'default-src'].find((k) => d.has(k)); if (to && !d.get(to).some((x) => x === '*' || /^'self'$/i.test(x))) d.set('connect-src', [...d.get(to).filter((x) => !/^'none'$/i.test(x)), origin + OURS]);
    return [...d].map(([k, v]) => [k, ...v].join(' ')).join('; ');
  };
  return { policy: policy.split(',').map(one).filter(Boolean).join(', '), used };
}

export function makePages({ ports, script, key, report, addressOf }) {
  const jars = new Map(), jar = (port) => { let j = jars.get(port); if (!j) jars.set(port, j = makeCookies()); return j; };
  const added = []; let streaming = new Set();
  // One line, so that no line of the page moves
  const inside = (s) => JSON.stringify(s).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  const tag = (nonce, cookies, port) => `<script${nonce ? ` nonce="${nonce}"` : ''}>(${script})(${inside({ ours: OURS, added, nonce, key, cookies, port })});</script>`;

  // A line to the service worker of one port
  function line(port, channel) {
    const asks = new Map(), say = (x, move) => channel.postMessage(x, move), own = addressOf(port);
    const near = (v) => { try { const u = new URL(v, own); return u.origin === own ? `http://localhost:${port}${u.pathname}${u.search}` : v; } catch { return v; } };
    function ask(q) {
      const { id, method, address } = q, a = { id, sent: 0, w: null }; asks.set(id, a);
      const fail = (why) => { if (!asks.delete(id)) return; streaming.delete(a); a.w?.close(true); say({ t: 'fail', id, why, begun: a.begun }); };
      const piece = (b) => { if (!b.length) return; const x = b.slice(); a.sent += x.length; if (a.sent >= AHEAD) a.w.paused = true; say({ t: 'piece', id, b: x }, [x.buffer]); };
      let held = null;                                       // the beginning of an HTML page, until it is clear where the script goes
      const giveHeld = (last) => { const s = String.fromCharCode(...held.subarray(0, 8192)), i = placeFor(s, last || held.length >= 8192); if (i < 0) return; const t = enc.encode(a.tag), b = held; held = null; piece(b.subarray(0, i)); piece(t); piece(b.subarray(i)); };
      const reader = makeReader({
        head(h) {
          let headers = []; const html = /^\s*(text\/html|application\/xhtml\+xml)\b/i.test(header(h.headers, 'content-type') ?? '') && !/^\s*attachment/i.test(header(h.headers, 'content-disposition') ?? '') && !/utf-?16/i.test(header(h.headers, 'content-type') ?? ''), coded = header(h.headers, 'content-encoding');
          const put = html && h.more && !coded && /^(document|iframe|frame)$/.test(q.to ?? ''), nonce = crypto.randomUUID().replace(/-/g, ''); let used = false, baked = false;
          for (const [k, v] of h.headers) {
            const n = k.toLowerCase();
            if (n === 'set-cookie') { jar(port).set(v, address); baked = true; continue; }
            if (n === 'x-frame-options' || ADDED.some(([x]) => x.toLowerCase() === n) || n === 'connection' || n === 'transfer-encoding' || n === 'keep-alive') continue;
            if (n === 'content-security-policy') { const rules = ownRules(v, port, own); if (put) { const l = loosen(rules, nonce, own); used ||= l.used; if (l.policy) headers.push([k, l.policy]); } else { const p = rules.split(',').map((x) => x.split(';').filter((y) => !/^\s*frame-ancestors\b/i.test(y)).join(';')).join(','); if (p.trim()) headers.push([k, p]); } continue; }
            if (n === 'location') { let to = v; try { const u = new URL(v, `http://localhost:${port}${address}`); if (/^(localhost|127\.0\.0\.1|\[::1\])$/.test(u.hostname) && +(u.port || 80) === port) to = own + u.pathname + u.search + u.hash; else to = u.href; } catch { /* as it was */ } headers.push([k, to]); continue; }
            headers.push([k, v]);
          }
          if (put) { a.tag = tag(used ? nonce : '', jar(port).list(), port); held = new Uint8Array(0); const n = enc.encode(a.tag).length; headers = headers.map(([k, v]) => k.toLowerCase() === 'content-length' ? [k, String(+v + n)] : [k, v]); }
          headers.push(...ADDED); a.begun = true; say({ t: 'head', id, status: h.status, text: h.text, headers, more: h.more, coded, cookies: baked ? jar(port).list() : undefined });
          if (h.more) { streaming.add(a); }
        },
        body(b) { if (held) { const n = new Uint8Array(held.length + b.length); n.set(held); n.set(b, held.length); held = n; giveHeld(false); } else piece(b); },
        end() { if (held) giveHeld(true); if (!asks.delete(id)) return; streaming.delete(a); say({ t: 'end', id }); a.w.close(); },
      }, { asked: method });
      try {
        a.w = ports.open(port, { data(b) { try { reader.feed(b); } catch (e) { if (!/not HTTP/.test(e.message)) throw e; fail('What listens there doesn\'t speak HTTP.'); } }, over() { if (asks.has(id) && !reader.finish()) fail('The program hung up before it had answered.'); else if (asks.has(id)) fail('The program hung up without an answer.'); } });
      } catch (e) { if (!(e instanceof Errno)) throw e; return fail(`No program listens on port ${port} at the moment.`); }
      a.w.wrote = (n) => { if (a.chunked || q.more) say({ t: 'took', id, n }); };
      const headers = [['Host', `localhost:${port}`], ['Connection', 'keep-alive']];
      for (const [k, v] of q.headers) { const n = k.toLowerCase(); if (['host', 'connection', 'content-length', 'transfer-encoding', 'cookie', 'referer', 'origin', 'accept-encoding'].includes(n)) continue; headers.push([k.replace(/(^|-)[a-z]/g, (x) => x.toUpperCase()), v]); }
      if (q.referrer) headers.push(['Referer', near(q.referrer)]);
      if (!/^(GET|HEAD)$/.test(method) || q.cors) headers.push(['Origin', `http://localhost:${port}`]);
      const cookies = q.cookies === false ? '' : jar(port).get(address); if (cookies) headers.push(['Cookie', cookies]);
      a.chunked = !!q.more; if (a.chunked) headers.push(['Transfer-Encoding', 'chunked']); else if (q.body?.length || /^(POST|PUT|PATCH)$/.test(method)) headers.push(['Content-Length', String(q.body?.length ?? 0)]);
      a.w.write(writeHead(`${method} ${address} HTTP/1.1`, headers)); if (q.body?.length) body(a, q.body);
    }
    function body(a, b) { if (a.chunked) a.w.write(latin(b.length.toString(16) + '\r\n')); a.w.write(b); if (a.chunked) a.w.write(latin('\r\n')); }
    channel.onmessage = ({ data: q }) => {
      const a = asks.get(q.id);
      if (q.t === 'ask') ask(q); else if (q.t === 'body') { if (a) body(a, q.b); } else if (q.t === 'last') a?.w.write(latin('0\r\n\r\n'));
      else if (q.t === 'got') { if (a) { a.sent -= q.n; if (a.sent < AHEAD && a.w.paused) { a.w.paused = false; ports.again(); } } }
      else if (q.t === 'stop') { if (a) { asks.delete(q.id); streaming.delete(a); a.w?.close(true); } }
      else if (q.t === 'cookie') { jar(port).set(q.set, q.address, true); say({ t: 'cookies', id: q.id, list: jar(port).list() }); }
      else if (q.t === 'socket') makeSocket({ ports, port: q.port, address: { path: q.path, from: q.from }, protocols: q.protocols, cookies: jar(q.port).get(q.path), channel: q.end });
      else if (q.t === 'error') report.error({ port, kind: q.kind, message: q.message, where: q.where });
    };
  }
  return { line, add(s) { added.push(String(s)); }, get streaming() { return streaming.size > 0; } };
}
