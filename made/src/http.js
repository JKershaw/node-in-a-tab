// HTTP/1.1 as it comes over a wire: takes bytes in pieces of any size, and says what is in them.
// The kernel reads answers with it, and the layer reads what programs ask the outside for.
const MAX_HEAD = 1 << 20;
const toLatin = (b) => { let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode.apply(null, b.subarray(i, i + 8192)); return s; };
const joined = (a, b) => { if (!a.length) return b; const r = new Uint8Array(a.length + b.length); r.set(a); r.set(b, a.length); return r; };
const EMPTY = new Uint8Array(0), START = { true: /^([!#$%&'*+.^_`|~\w-]+) (\S+) HTTP\/1\.([01])$/, false: /^HTTP\/1\.([01]) (\d{3})(?: (.*))?$/ };
export const latin = (s) => { const b = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i); return b; };
export const header = (list, name) => list.find(([k]) => k.toLowerCase() === name)?.[1];

// on: { head({ method, address } or { status, text }, with headers, minor and more: whether a body follows), body(bytes), end() }
// `asked` says of an answer to which method it belongs, because HEAD has no body. What isn't HTTP throws.
export function makeReader(on, { requests = false, asked = 'GET' } = {}) {
  let have = EMPTY, state = 'head', left = 0;
  const no = () => { state = 'broken'; throw new Error('This is not HTTP'); };
  const line = () => { const i = have.indexOf(10); if (i < 0) { if (have.length > MAX_HEAD) no(); return undefined; } const s = toLatin(have.subarray(0, i > 0 && have[i - 1] === 13 ? i - 1 : i)); have = have.subarray(i + 1); return s; };
  let head = null;
  function over() { state = 'head'; head = null; on.end(); }
  function begin() {
    const h = head.headers, coding = header(h, 'transfer-encoding'), size = header(h, 'content-length');
    if (!requests && head.status < 200 && head.status !== 101) { head = null; return; }          // 100 Continue and 103 Early Hints: the answer is still to come
    const none = requests ? !coding && !(size > 0) : asked === 'HEAD' || head.status === 204 || head.status === 304;
    if (none) state = 'none'; else if (/\bchunked\s*$/i.test(coding ?? '')) state = 'size'; else if (size !== undefined && !coding) { left = Number(size); if (!(left >= 0)) no(); state = left ? 'length' : 'none'; } else state = 'close';
    on.head({ ...head, more: state !== 'none', length: state === 'length' ? left : undefined });
    if (state === 'none') over();
  }
  const reader = {
    feed(b) {
      have = joined(have, b);
      while (have.length) {
        if (state === 'head') {
          if (!head && requests && !/[A-Za-z\r\n]/.test(String.fromCharCode(have[0]))) no();
          const s = line(); if (s === undefined) return;
          if (!head) { if (s === '') continue; const x = START[requests].exec(s); if (!x) no(); head = requests ? { method: x[1], address: x[2], minor: +x[3], headers: [] } : { status: +x[2], text: x[3] ?? '', minor: +x[1], headers: [] }; } else if (s === '') begin(); else if (/^[ \t]/.test(s) && head.headers.length) head.headers.at(-1)[1] += ' ' + s.trim(); else { const i = s.indexOf(':'); if (i < 1) no(); head.headers.push([s.slice(0, i).trim(), s.slice(i + 1).trim()]); }
        } else if (state === 'size') { const s = line(); if (s === undefined) return; const n = /^\s*([0-9a-f]+)\s*(;.*)?$/i.exec(s); if (!n) no(); left = parseInt(n[1], 16); state = left ? 'chunk' : 'trailer'; }
        else if (state === 'trailer') { const s = line(); if (s === undefined) return; if (s === '') over(); }
        else if (state === 'after') { const s = line(); if (s === undefined) return; state = 'size'; }
        else if (state === 'close') { const x = have; have = EMPTY; on.body(x); }
        else if (state === 'length' || state === 'chunk') { const x = have.subarray(0, left); have = have.subarray(x.length); left -= x.length; on.body(x); if (!left) { if (state === 'chunk') state = 'after'; else over(); } }
        else return;
      }
    },
    // The other side has hung up. Gives whether that was the right moment
    finish() { if (state === 'close') { over(); return true; } return state === 'head' && !head; },
    get started() { return head !== null || state !== 'head'; },
    get rest() { return have.length; },                       // bytes that have been fed and belong to what comes next
  };
  return reader;
}
export const writeHead = (first, headers) => latin(`${first}\r\n${headers.map(([k, v]) => `${k}: ${v}\r\n`).join('')}\r\n`);
