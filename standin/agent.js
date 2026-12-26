// Runs inside the world of one runtime (its own /tmp, /home and process numbers), as user 1000, with the real Node.
'use strict';
const fs = require('fs'), path = require('path'), { spawn } = require('child_process');
const NAME = process.argv[2], HOME = '/home/' + NAME, SYS = '/mnt';
const BREAK = process.env.BREAK || '';
const say = m => fs.writeSync(1, JSON.stringify(m) + '\n');
const send = m => { let b = Buffer.from(JSON.stringify(m) + '\n'); while (b.length) { try { b = b.subarray(fs.writeSync(1, b)); } catch (e) { if (e.code !== 'EAGAIN') throw e; } } };
const runs = new Map();
const fail = (code, what) => Object.assign(new Error(`${code}: ${what}`), { code });

function find(cmd, PATH, cwd) {
  const c = cmd.includes('/') ? [path.resolve(cwd, cmd)] : PATH.split(':').map(d => path.join(d, cmd));
  let denied;
  for (const f of c) { let s; try { s = fs.statSync(f); } catch { continue; }
    if (s.isDirectory()) { denied = true; continue; }
    if (s.mode & 0o111) return f; denied = true; }
  throw fail(denied ? 'EACCES' : 'ENOENT', `spawn ${cmd} ${denied ? 'EACCES' : 'ENOENT'}`);
}
function run({ id, command, args = [], folder = HOME, env = {}, size }) {
  if (command === 'shell') command = 'sh';
  const e = { HOME, PATH: SYS + '/bin:/usr/bin:/bin', USER: NAME, TERM: 'xterm-256color', LANG: 'en_US.UTF-8', ...(fs.existsSync(SYS + '/ca.crt') && { NODE_EXTRA_CA_CERTS: SYS + '/ca.crt' }), ...env, STANDIN_RUN: String(id) };
  if (BREAK.startsWith('node-')) { e.NODE_OPTIONS = '--require=' + SYS + '/preload.js'; e.BREAK = BREAK; };
  if (BREAK === 'noscripts') e.npm_config_ignore_scripts = 'true';
  if (!fs.statSync(folder).isDirectory()) throw fail('ENOTDIR', folder);
  let argv;
  try { argv = [find(command, e.PATH, folder), command, ...args]; } catch (x) { if (x.code !== 'ENOENT' || BREAK === 'nocommand') throw x; // a program that says so
    argv = ['/bin/sh', 'sh', '-c', 'echo "$1: command not found" >&2; exit 127', 'sh', command]; }
  if (command === 'sh' && !args.length && size) { argv = ['/bin/bash', 'sh', '--norc', '--noprofile']; e.PS1 = '\\w$ '; delete e.HISTFILE; }
  const h = spawn('python3', ['-I', SYS + '/helper.py', JSON.stringify({ argv, env: e, cwd: folder, size: size && [size.cols, size.rows], nosize: BREAK === 'nosize', sep: BREAK === 'apart' })], { stdio: ['pipe', 'pipe', 'inherit'] });
  const r = { h, id }; runs.set(id, r); h.stdin.on('error', () => {});
  const dec = new (require('string_decoder').StringDecoder)('utf8');
  return new Promise((ok, no) => {
    let buf = '';
    h.stdout.setEncoding('latin1').on('data', d => {
      buf += d; const ls = buf.split('\n'); buf = ls.pop();
      for (const l of ls) { const m = JSON.parse(l);
        if (m.pid) { r.pid = m.pid; ok({}); }
        if (m.o) { const b = Buffer.from(m.o, 'base64'), t = BREAK === 'splitchars' ? b.toString() : dec.write(b); if (t) BREAK === 'lateoutput' ? setTimeout(send, 60, { ev: 'out', id, text: t }) : send({ ev: 'out', id, text: t }); }
        if (m.o && BREAK === 'lateoutput') continue;
        if ('e' in m) { const t = dec.end(); if (t) send({ ev: 'out', id, text: t }); r.ended = true;
          send({ ev: 'end', id, code: BREAK === 'codes' && m.e > 128 ? 1 : m.e }); }
      }
    });
  });
}
const pids = () => fs.readdirSync('/proc').filter(x => /^\d+$/.test(x)).map(Number);
const runOf = pid => { // by the mark in the environment, or by the parents
  for (let n = 0; pid > 1 && n < 50; n++) {
    try { const m = /(?:^|\0)STANDIN_RUN=(\d+)/.exec(fs.readFileSync(`/proc/${pid}/environ`, 'latin1')); if (m) return +m[1]; } catch {}
    for (const r of runs.values()) if (r.pid === pid) return r.id;
    try { pid = +fs.readFileSync(`/proc/${pid}/stat`, 'latin1').replace(/^.*\) /s, '').split(' ')[1]; } catch { return; }
  }
};
function killAll(id, sig) {
  const r = runs.get(id); if (!r) return;
  if (BREAK === 'killone') { try { process.kill(r.pid, sig); } catch {} return; }
  for (let round = 0; round < (sig === 'SIGKILL' ? 3 : 1); round++)
    for (const p of pids()) if (runOf(p) === id) { try { process.kill(p, sig); } catch {} }
}
// Ports: whoever of ours listens
const open = new Map(); let seen = '';
setInterval(() => {
  const now = new Map();
  for (const f of ['tcp', 'tcp6']) { let t; try { t = fs.readFileSync('/proc/net/' + f, 'latin1'); } catch { continue; }
    for (const l of t.split('\n').slice(1)) { const c = l.trim().split(/\s+/); if (c[3] === '0A') now.set(c[9], parseInt(c[1].split(':')[1], 16)); } }
  const key = [...now.keys()].join(); if (key === seen) return; seen = key;
  for (const [ino, o] of open) if (!now.has(ino)) { open.delete(ino); if (BREAK === 'portstays' || !o.told) continue; send({ ev: 'port', port: o.port, open: false, id: o.id }); }
  for (const p of pids()) { let fds; try { fds = fs.readdirSync(`/proc/${p}/fd`); } catch { continue; }
    for (const fd of fds) { let l; try { l = fs.readlinkSync(`/proc/${p}/fd/${fd}`); } catch { continue; }
      const m = /^socket:\[(\d+)\]/.exec(l); if (!m || !now.has(m[1]) || open.has(m[1])) continue;
      const id = runOf(p); if (id === undefined) continue;
      open.set(m[1], { port: now.get(m[1]), id }); tell(m[1], open.get(m[1])); } }
}, 25);
// A server that answers its first request with 426 is not for pages, and nobody is told of it
function tell(ino, o) {
  const say = () => { if (o.told || o.quiet) return; o.told = true; send({ ev: 'port', port: o.port, open: true, id: o.id }); if (!open.has(ino)) send({ ev: 'port', port: o.port, open: false, id: o.id }); };
  if (BREAK === 'tell426') return say();
  const q = require('http').get({ host: 'localhost', port: o.port, agent: false, timeout: 500 }, a => { if (a.statusCode === 426) o.quiet = true; q.destroy(); say(); });
  q.on('timeout', () => { q.destroy(); say(); }).on('error', say);
}
let links = 0;
setInterval(() => { let t; try { t = fs.readFileSync(SYS + '/links', 'utf8'); } catch { return; }
  for (const l of t.slice(links).split('\n').filter(Boolean)) send({ ev: 'link', address: l }); links = t.length; }, 50);
const watches = new Map();
const calls = {
  run, write: ({ id, text }) => { if (BREAK === 'noctrlc') text = text.replaceAll('\x03', ''); runs.get(id).h.stdin.write(JSON.stringify({ i: Buffer.from(text).toString('base64') }) + '\n'); },
  endInput: ({ id }) => { if (BREAK !== 'noend') runs.get(id).h.stdin.write('{"end":1}\n'); },
  resize: ({ id, size }) => { runs.get(id).h.stdin.write(JSON.stringify({ size: [size.cols, size.rows] }) + '\n'); },
  ask: ({ id }) => killAll(id, 'SIGTERM'),
  force: ({ id }) => { if (BREAK === 'ghost') { if (!runs.get(id).ended) send({ ev: 'end', id, code: 137 }); setTimeout(killAll, 1500, id, 'SIGKILL'); } else if (BREAK === 'slowkill') setTimeout(killAll, 1500, id, 'SIGKILL'); else killAll(id, 'SIGKILL'); },
  read: ({ path }) => fs.readFileSync(path).toString('base64'),
  writeFile: ({ path, data }) => { if (BREAK !== 'nofolders') fs.mkdirSync(require('path').dirname(path), { recursive: true }); fs.writeFileSync(path, Buffer.from(data, 'base64')); },
  list: ({ path }) => fs.readdirSync(path, { withFileTypes: true }).map(d => ({ name: d.name, folder: d.isDirectory() })),
  makeFolder: ({ path }) => void fs.mkdirSync(path, { recursive: true }),
  rename: ({ from, to }) => fs.renameSync(from, to),
  remove: ({ path }) => fs.rmSync(path, { recursive: true }),
  watch: ({ path, w }) => { watches.set(w, fs.watch(BREAK === 'nowatch' ? '/mnt' : path, { recursive: fs.statSync(path).isDirectory() }, (event, name) => send({ ev: 'watch', w, event, name }))); },
  unwatch: ({ w }) => { watches.get(w)?.close(); watches.delete(w); },
};
let ib = '';
process.stdin.setEncoding('utf8').on('data', d => { ib += d; const ls = ib.split('\n'); ib = ls.pop();
  for (const l of ls) { const m = JSON.parse(l);
    (async () => BREAK === 'hang' ? new Promise(() => {}) : calls[m.op](m))().then(v => send({ re: m.n, v }), e => send({ re: m.n, error: { message: e.message, code: e.code } })); } })
  .on('end', () => process.exit());
