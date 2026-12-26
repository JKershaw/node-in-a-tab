// The worker of one program. First it may only be warmed up, and is told later which program it is.
import { makeSystem } from './files.js';
import { prepare, run } from './layer/boot.js';
import { tools } from './sh.js';

const scriptUrl = self.location.href; let warm;
const sleepForEver = () => { const w = new Int32Array(new SharedArrayBuffer(4)); for (;;) Atomics.wait(w, 0, 0); };
self.onmessage = ({ data: m }) => {
  if (m.warm) { const sys = makeSystem(m.sab, 0, 1, sleepForEver); warm = { sys, node: prepare({ sys, data: m.data, lib: m.lib, scriptUrl }) }; self.postMessage('ready'); return; }
  self.onmessage = null;
  const spec = m.run, sys = warm?.sys ?? makeSystem(m.sab, spec.slot, spec.pid, sleepForEver); sys.become(spec.slot, spec.pid);
  if (spec.thread) { run(prepare({ sys, data: m.data, lib: m.lib, scriptUrl, thread: spec }), spec, m.data); return; }
  if (spec.kind === 'node') run(warm?.node ?? prepare({ sys, data: m.data, lib: m.lib, scriptUrl }), spec, m.data); else tools(sys, spec, m.data, warm?.node.L);
};
