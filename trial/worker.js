// One program in one worker. The page sends { files, argv, cwd, env }, and gets { fd, bytes } and { exit }.
const began = performance.now();
importScripts('dist/data.js', 'dist/core.js', 'layer.js', 'esm.js', 'boot.js');
const loaded = performance.now(), importMore = self.importScripts.bind(self), library = self.__library;
onmessage = ({ data: m }) => {
  onmessage = null;
  const send = self.postMessage.bind(self);
  const start = performance.now();
  const files = new Map(Object.entries(m.files).map(([k, v]) => [k, typeof v === 'string' ? new TextEncoder().encode(v) : v]));
  const host = { files, more: () => { globalThis.__library = library; importMore('dist/rest.js'); delete globalThis.__library; }, argv: m.argv, execPath: '/usr/bin/node', env: m.env || { HOME: '/home/demo', PATH: '/usr/bin' }, cwd: m.cwd,
    write: (fd, bytes) => send({ fd, bytes }),
    // process.exit() must not come back, and a worker can't end itself on the spot. So it sleeps until the page ends it.
    exit: (code) => { send({ exit: code, ms: { scripts: loaded - began, boot: booted - start, run: performance.now() - (booted || start) } }); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0); } };
  let booted = 0; host.booted = () => { booted = performance.now(); };
  try { const r = self.bootNode(host, self.__data); send({ missing: [...r.layer.missing] }); } catch (e) { send({ failed: String(e?.stack || e) }); }
};
