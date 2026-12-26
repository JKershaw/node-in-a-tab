// process.env.TZ. A browser has only the time zone of the computer. So a program that is given another one gets a Date whose
// local half is worked out here, with what Intl knows of zones. Everything in UTC stays as it is.
export function makeZone(L) {
  const Real = globalThis.Date, P = Real.prototype, RealFormat = Intl.DateTimeFormat, RealProxy = L.browser.Proxy, kept = {}, own = Object.getOwnPropertyDescriptors(P), here = new RealFormat().resolvedOptions().timeZone; let zone = null, parts, known = new Map(), made = false;
  const utc = Real.UTC, value = P.getTime, pad = (n, k = 2) => String(Math.abs(n)).padStart(k, '0');
  // Milliseconds to add to UTC. Zones change at a quarter of an hour at most
  function offset(t) { const k = Math.floor(t / 9e5); let o = known.get(k); if (o === undefined) { const x = {}; for (const p of parts.formatToParts(k * 9e5)) x[p.type] = p.value; const y = /B/.test(x.era) ? 1 - x.year : +x.year, d = new Real(0); kept.setUTCFullYear.call(d, y, x.month - 1, +x.day); kept.setUTCHours.call(d, +x.hour, +x.minute, +x.second, 0); o = value.call(d) - k * 9e5; if (known.size > 5000) known.clear(); known.set(k, o); } return o; }
  // From what a clock on the wall shows. In the hour that is there twice it is the first one, and one that is left out moves on
  const fromLocal = (t) => { if (Number.isNaN(t)) return t; const a = t - offset(t - 864e5), b = t - offset(t + 864e5); return a + offset(a) === t ? a : b + offset(b) === t ? b : a; };
  const local = (d) => { const t = value.call(d); return Number.isNaN(t) ? new Real(NaN) : new Real(t + offset(t)); };
  const read = (s) => { const t = Real.parse(s); if (Number.isNaN(t) || /^\s*[+-]?\d{4,6}(-\d\d(-\d\d)?)?\s*$/.test(s) || /(Z|[+-]\d\d:?\d\d|\b(GMT|UTC?|[ECMP][SD]T))\s*(\([^)]*\))?\s*$/i.test(s)) return t; const d = new Real(t); return fromLocal(utc(...['FullYear', 'Month', 'Date', 'Hours', 'Minutes', 'Seconds', 'Milliseconds'].map((k) => kept[`get${k}`].call(d)))); };
  function install() {
    made = true; for (const k in own) if (typeof own[k].value === 'function') kept[k] = own[k].value;
    const hide = (k, f) => L.hide(P, k, { [k](...a) { return zone ? f(this, a) : kept[k].apply(this, a); } }[k]);
    for (const k of ['FullYear', 'Month', 'Date', 'Day', 'Hours', 'Minutes', 'Seconds', 'Milliseconds']) hide(`get${k}`, (d) => kept[`getUTC${k}`].call(local(d)));
    for (const k of ['FullYear', 'Month', 'Date', 'Hours', 'Minutes', 'Seconds', 'Milliseconds']) hide(`set${k}`, (d, a) => { let l = local(d); if (k === 'FullYear' && Number.isNaN(value.call(l))) l = new Real(0); return kept.setTime.call(d, fromLocal(kept[`setUTC${k}`].apply(l, a))); });
    hide('getYear', (d) => kept.getUTCFullYear.call(local(d)) - 1900); hide('getTimezoneOffset', (d) => { const t = value.call(d); return Number.isNaN(t) ? NaN : -offset(t) / 6e4 || 0; });
    const day = (l) => kept.toUTCString.call(l).replace(/^(\w+), (\d+) (\w+) (-?\d+).*$/, '$1 $3 $2 $4'), clock = (d, l) => { const o = offset(value.call(d)) / 6e4, name = new RealFormat('en-US', { timeZone: zone, timeZoneName: 'long' }).formatToParts(value.call(d)).find((p) => p.type === 'timeZoneName')?.value; return `${kept.toISOString.call(l).slice(-13, -5)} GMT${o < 0 ? '-' : '+'}${pad(Math.trunc(o / 60))}${pad(o % 60)} (${name})`; };
    for (const [k, f] of [['toString', (d, l) => `${day(l)} ${clock(d, l)}`], ['toDateString', (d, l) => day(l)], ['toTimeString', clock]]) hide(k, (d) => { const l = local(d); return Number.isNaN(value.call(l)) ? 'Invalid Date' : f(d, l); });
    for (const k of ['toLocaleString', 'toLocaleDateString', 'toLocaleTimeString']) hide(k, (d, [where, o]) => kept[k].call(d, where, { ...o, timeZone: o?.timeZone ?? zone }));
    const D = new RealProxy(Real, {
      construct: (_, a, as) => { let t; if (!zone || !a.length) return Reflect.construct(Real, a, as === D ? Real : as); if (a.length > 1) { t = fromLocal(utc(...a)); } else { let v = a[0]; if (typeof v === 'object' && v !== null) { if (L.types.isDate(v)) v = value.call(v); else v = v[Symbol.toPrimitive]?.('default') ?? v.valueOf(); if (typeof v === 'object') v = String(v); } t = typeof v === 'string' ? read(v) : v; } return Reflect.construct(Real, [t], as === D ? Real : as); },
      apply: () => new D().toString(), get: (t, k) => k === 'parse' && zone ? parse : Reflect.get(t, k),
    }), parse = { parse: (s) => read(String(s)) }.parse; globalThis.Date = D; L.hide(P, 'constructor', D);
    const F = new RealProxy(RealFormat, { construct: (_, [where, o], as) => Reflect.construct(RealFormat, [where, zone && !o?.timeZone ? { ...o, timeZone: zone } : o], as === F ? RealFormat : as), apply: (_, t, [where, o]) => new F(where, o) }); L.hide(Intl, 'DateTimeFormat', F); L.hide(RealFormat.prototype, 'constructor', F);
  }
  // As in the C library: a colon in front counts for nothing, and a name that nobody knows is UTC
  return (name) => {
    let z = name === undefined ? null : String(name).replace(/^:/, '') || 'UTC'; if (z) try { z = new RealFormat('en-US', { timeZone: z }).resolvedOptions().timeZone; } catch { z = 'UTC'; }
    if (z === here || (!z && !made)) z = null; if (z && !made) install(); zone = z; known = new Map(); if (z) parts = new RealFormat('en-US', { timeZone: z, hourCycle: 'h23', era: 'short', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
  };
}
