// Breaks the stand-in in one place after the other, and says which tests notice.   node break.cjs [NAME…]
const { spawn } = require('child_process');
const all = { splitchars: 1, codes: 1, killone: 1, nosize: 1, lateoutput: 1, ghost: 1, slowkill: 1, noctrlc: 1, nowatch: 1, 'node-ticks': 1, 'node-immediate': 1, 'node-storage': 1, 'node-lines': 1, 'node-columns': 1, 'node-exit': 1, 'node-append': 1, 'node-rename': 1, 'node-errno': 1, 'node-stdin': 1, 'node-watch': 1, 'node-sync': 1, 'node-require-esm': 1,
  nocorp: 2, cookies: 2, nocookies: 2, host: 2, pieces: 2, upload: 2, portstays: 2, 'node-ports': 2, jarstays: 2, dumbpage: 1,
  nocommand: 1, noend: 1, root: 1, apart: 1, nofolders: 1, nofocus: 1, 'node-nohup': 1, 'node-hmac': 1, 'node-vm': 1, tell426: 2, kinds: 2, addlater: 2, insecure: 2, noframe: 2, 'node-flush': 3, noscripts: 3, hang: 1, noruntime: 1 };
const list = process.argv.length > 2 ? process.argv.slice(2) : Object.keys(all);
const one = n => new Promise(ok => { let o = ''; const s = Date.now(); const p = spawn('node', [__dirname + '/../tests/run.cjs', __dirname], { env: { ...process.env, BREAK: n, VERSION: String(all[n]) } }); p.stdout.on('data', d => o += d); p.on('exit', () => { const f = o.split('\n').filter(l => l.startsWith('FAIL') && !l.startsWith('FAIL speed-')); console.log(`${n} (${Math.round((Date.now() - s) / 1000)} s): ${f.length} notice\n${f.slice(0, 12).map(l => '   ' + l.slice(5, 230)).join('\n')}`); ok(); }); });
(async () => { await Promise.all([0, 1].map(async () => { while (list.length) await one(list.shift()); })); })();
