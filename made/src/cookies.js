// The cookies of one port, by the rules of RFC 6265bis, as if the page had come over https
const DAY = 864e5;
const toDate = (s) => { const t = Date.parse(s.replace(/-/g, ' ')); return Number.isNaN(t) ? undefined : t; };
export function makeCookies(now = Date.now) {
  const all = new Map(); let made = 0;
  const folder = (path) => { const p = path.split(/[?#]/)[0]; return p[0] !== '/' || p.lastIndexOf('/') === 0 ? '/' : p.slice(0, p.lastIndexOf('/')); };
  const fits = (at, path) => at === path || (path.startsWith(at) && (at.endsWith('/') || path[at.length] === '/'));
  const clear = () => { for (const [k, c] of all) if (c.until <= now()) all.delete(k); };
  return {
    // The list for a page, which may know that there is a hidden cookie, but not what is in it. And such a list instead of what was there
    list() { clear(); return [...all].map(([k, c]) => [k, c.hidden ? { ...c, value: '' } : c]); }, load(l) { all.clear(); for (const [k, c] of l) { all.set(k, c); made = Math.max(made, c.made); } },
    // One Set-Cookie, or what a script gives to document.cookie
    set(line, address, script = false) {
      const [first, ...rest] = line.split(';'), i = first.indexOf('='), name = i < 0 ? '' : first.slice(0, i).trim(), value = first.slice(i + 1).trim(), o = {};
      if ((!name && !value) || /[\0-\x08\x0a-\x1f\x7f]/.test(first) || name.length + value.length > 4096) return;
      for (const x of rest) { const j = x.indexOf('='), k = (j < 0 ? x : x.slice(0, j)).trim().toLowerCase(), v = j < 0 ? '' : x.slice(j + 1).trim(); if (v.length <= 1024) o[k] = v; }
      if (o.domain && !/^\.?localhost$/i.test(o.domain)) return;
      if (/^__Secure-/i.test(name) && !('secure' in o)) return; if (/^__Host-/i.test(name) && (!('secure' in o) || o.domain || o.path !== '/')) return;
      if ('samesite' in o && /^none$/i.test(o.samesite) && !('secure' in o)) return; if ('partitioned' in o && !('secure' in o)) return;
      if (script && 'httponly' in o) return;
      let until = Infinity; if ('max-age' in o && /^-?\d+$/.test(o['max-age'])) until = +o['max-age'] <= 0 ? 0 : now() + Math.min(+o['max-age'] * 1000, 400 * DAY); else if (o.expires) { const t = toDate(o.expires); if (t !== undefined) until = Math.min(t, now() + 400 * DAY); }
      const path = o.path?.[0] === '/' ? o.path : folder(address), key = `${name}\0${path}`, old = all.get(key);
      if (script && old?.hidden) return;
      if (until <= now()) all.delete(key); else { all.delete(key); all.set(key, { name, value, path, until, hidden: 'httponly' in o, made: old?.made ?? ++made }); }
    },
    // What goes along with a request, or what document.cookie shows
    get(address, script = false) {
      clear(); const path = address.split(/[?#]/)[0] || '/';
      return [...all.values()].filter((c) => fits(c.path, path) && !(script && c.hidden)).sort((a, b) => b.path.length - a.path.length || a.made - b.made).map((c) => c.name ? `${c.name}=${c.value}` : c.value).join('; ');
    },
  };
}
