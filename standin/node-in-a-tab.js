// The same calls as Node in a tab, but every one is handed to a server that uses the real Node.
const b64 = u => { let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(s); };
const un64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
export async function start({ name = 'user', onStage } = {}) {
  onStage?.('Starting the stand-in');
  const s = Math.random().toString(36).slice(2), es = new EventSource(`/standin/events?s=${s}&name=${name}`);
  const waits = new Map(), progs = new Map(), watches = new Map(), ports = new Set(), links = new Set(), errors = new Set();
  let n = 0, chain = Promise.resolve();
  const post = m => chain = chain.then(() => fetch(`/standin/call?s=${s}`, { method: 'POST', body: JSON.stringify(m) })).catch(() => {});
  const call = (op, m) => new Promise((ok, no) => { waits.set(++n, { ok, no }); post({ ...m, op, n }); });
  const sub = (set, fn) => { set.add(fn); return () => { set.delete(fn); }; };
  es.onmessage = e => { const m = JSON.parse(e.data);
    if (m.re) { const w = waits.get(m.re); waits.delete(m.re); return m.error ? w.no(Object.assign(new Error(m.error.message), { code: m.error.code })) : w.ok(m.v); }
    const p = progs.get(m.id);
    if (m.ev === 'out') { p.text.push(m.text); p.fns.forEach(f => f(m.text)); }
    if (m.ev === 'end') p.done({ code: m.code });
    if (m.ev === 'port') ports.forEach(f => f({ port: m.port, open: m.open, address: `http://${m.port}--${name}.localhost:${location.port}`, program: p.api }));
    if (m.ev === 'link') links.forEach(f => f(m.address));
    if (m.ev === 'watch') watches.get(m.w)?.(m.event, m.name);
    if (m.ev === 'pageerror') errors.forEach(f => f(m.error));
  };
  await new Promise((ok, no) => {
    const stop = why => { es.close(); no(new Error(why)); }, clock = setTimeout(stop, 20000, 'The server of the stand-in does not answer.');
    es.onopen = () => { clearTimeout(clock); es.onerror = null; ok(); }; es.onerror = () => { clearTimeout(clock); stop('The server of the stand-in cannot be reached.'); };
  });
  let ids = 0, stopped = false;
  return {
    async run(o) {
      const id = ++ids, p = { text: [], fns: new Set() }; progs.set(id, p);
      const ended = new Promise(ok => p.done = ok);
      p.api = { ended, onOutput(fn) { p.text.forEach(t => fn(t)); return sub(p.fns, fn); },
        write: text => call('write', { id, text }), end: () => call('endInput', { id }), resize: size => call('resize', { id, size }), ask: () => call('ask', { id }), force: () => call('force', { id }) };
      await call('run', { ...o, id }); return p.api;
    },
    onPort: fn => sub(ports, fn), onLink: fn => sub(links, fn), onPageError: fn => sub(errors, fn),
    addToPages: async script => { await fetch(`/standin/add?s=${s}`, { method: 'POST', body: script }); },
    files: {
      read: async path => un64(await call('read', { path })),
      write: (path, data) => call('writeFile', { path, data: b64(typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data.buffer ?? data, data.byteOffset ?? 0, data.byteLength)) }),
      list: path => call('list', { path }), makeFolder: path => call('makeFolder', { path }),
      rename: (from, to) => call('rename', { from, to }), remove: path => call('remove', { path }),
      watch: (path, fn) => { const w = ++ids; watches.set(w, fn); call('watch', { path, w }).catch(() => {}); return () => { watches.delete(w); call('unwatch', { w }); }; },
    },
    async stop() { if (stopped) return; stopped = true; es.close(); await fetch(`/standin/stop?s=${s}`, { method: 'POST' }); for (const p of progs.values()) p.done({ code: 137 }); },
  };
}
