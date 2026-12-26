// Only loaded with BREAK=node-...: a Node that is wrong in one place.
'use strict';
const fs = require('fs'), M = require('module'), { AsyncLocalStorage: A } = require('async_hooks');
({
  'node-ticks': () => { process.nextTick = (f, ...a) => queueMicrotask(() => f(...a)); },
  'node-immediate': () => { global.setImmediate = (f, ...a) => setTimeout(f, 0, ...a); },
  'node-storage': () => { let now; A.prototype.run = (v, f, ...a) => { const o = now; now = v; try { return f(...a); } finally { now = o; } }; A.prototype.getStore = () => now; },
  'node-lines': () => { M.wrapper[0] = M.wrapper[0] + '\n'; },
  'node-columns': () => { M.wrapper[0] = '(function (exports, require, module, __filename, __dirname) { let __a; '; },
  'node-exit': () => { const e = process.exit; process.exit = c => { setImmediate(() => e(c)); }; },
  'node-append': () => { const w = fs.writeSync; fs.writeSync = (h, s, ...r) => { if (typeof s !== 'string' || s.length < 10) return w(h, s, ...r); w(h, s.slice(0, 7)); return 7 + w(h, s.slice(7)); }; },
  'node-rename': () => { fs.renameSync = (a, b) => { fs.writeFileSync(b, fs.readFileSync(a)); fs.unlinkSync(a); }; },
  'node-errno': () => { const r = fs.readFileSync; fs.readFileSync = (...a) => { try { return r(...a); } catch (e) { if (e.code === 'ENOENT') e.message = e.message.replace('ENOENT: ', ''); throw e; } }; },
  'node-stdin': () => { const o = process.stdin.emit; process.stdin.emit = function (n, ...a) { return n === 'end' ? false : o.call(this, n, ...a); }; process.stdin.unref?.(); },
  'node-watch': () => { const w = fs.watch; fs.watch = (p, o, f) => { const h = w(p, typeof o === 'function' ? {} : { ...o, recursive: false }, f ?? o); return h; }; },
  'node-sync': () => { const c = require('child_process'), s = c.spawnSync; c.spawnSync = (...a) => { const r = s(...a); if (r.signal) { r.status = 143; r.signal = null; } return r; }; },
  'node-require-esm': () => { const e = M._extensions['.mjs']; M._extensions['.mjs'] = () => { throw Object.assign(new Error('no'), { code: 'ERR_REQUIRE_ESM' }); }; },
  'node-nohup': () => { const o = process.on; process.on = function (n, f) { return n === 'SIGHUP' ? this : o.call(this, n, f); }; o.call(process, 'SIGHUP', () => {}); },
  'node-hmac': () => { const c = require('crypto'); c.createHmac = (a, k) => c.createHash(a).update(k); },
  'node-vm': () => { const v = require('vm'); v.Script.prototype.runInContext = v.Script.prototype.runInNewContext = function () { return this.runInThisContext(); }; },
  'node-flush': () => { const z = require('zlib'), f = z.createDeflateRaw().constructor.prototype; const o = Object.getPrototypeOf(f).flush ? Object.getPrototypeOf(f) : f; o.flush = function (k, cb) { setImmediate(cb ?? k); }; },
  'node-ports': () => { const n = require('net').Server.prototype, l = n.listen; n.listen = function (p, ...a) { return l.call(this, typeof p === 'number' ? { port: p, reusePort: true } : p, ...a); }; },
}[process.env.BREAK] ?? (() => {}))();
delete require.cache[__filename]; // so that programs don't find it there
