// How Linux finds and starts a program: PATH, the marks, `#!`, and `env`, which only passes on.
import { Errno, fail } from './memory.js';
import { toText, S_IFMT, S_IFREG } from './files.js';
import { WASM, esbuildVersion } from './machine.js';

export const MARK = '\x7fnode-in-a-tab ';                // what stands in /usr/bin/node and the others that are built in
// Commands that come out of an archive, each with the package it is in and its file there
export const PACKED = { __proto__: null, npm: ['npm', 'bin/npm-cli.js'], npx: ['npm', 'bin/npx-cli.js'], pnpm: ['pnpm', 'bin/pnpm.cjs'], pnpx: ['pnpm', 'bin/pnpx.cjs'], yarn: ['yarn', 'bin/yarn.js'], yarnpkg: ['yarn', 'bin/yarn.js'], python3: ['python', 'bin/python3.js'], python: ['python', 'bin/python3.js'] };
export function split(s) {                                 // env -S
  const out = []; let w = null, q = '';
  for (const c of s) { if (q) { if (c === q) q = ''; else w += c; } else if (c === '"' || c === "'") { q = c; w ??= ''; } else if (/\s/.test(c)) { if (w !== null) out.push(w); w = null; } else w = (w ?? '') + c; }
  if (w !== null) out.push(w); return out;
}
// Gives { kind, exe, args, env }. `from` turns a path of the new program into a full one.
// Whoever asks for /bin/sh or /bin/bash gets the shell that SHELL names, if it brings one of that name. `own`: only ours will do
export function resolve(sys, file, args, env, from, depth = 0, own = false) {
  if (depth > 5) fail('ELOOP');
  if (!file) fail('ENOENT');
  const shell = !own && /^(?:\/usr)?\/bin\/(sh|bash)$/.exec(file)?.[1], better = shell && /^\/(?!(?:usr\/)?bin\/).*\/(?:ba)?sh$/.test(env.SHELL ?? '') && env.SHELL.replace(/[^/]*$/, shell);
  if (better && sys.exists(better)) file = better;
  let path, denied = false;
  const runnable = (p) => { const s = sys.stat(p); if ((s.mode & S_IFMT) !== S_IFREG || !(s.mode & 0o100)) fail('EACCES'); return p; };
  if (file.includes('/')) path = runnable(from(file));
  else for (const d of (env.PATH ?? '/usr/bin:/bin').split(':')) { try { path = runnable(from((d || '.') + '/' + file)); break; } catch (e) { if (!(e instanceof Errno)) throw e; if (e.code === 'EACCES') denied = true; } }
  if (!path) fail(denied ? 'EACCES' : 'ENOENT');
  const fd = sys.open(path, 0), b = new Uint8Array(4096); let n; try { n = sys.read(fd, b, 0, 4096, 0); } finally { sys.close(fd); }
  const head = toText(b.subarray(0, n)).split('\n')[0];
  if (head.startsWith(MARK)) {
    const kind = head.slice(MARK.length);
    if (kind === 'env') {
      let a = args.slice(1), e = env, changed = false; const own = () => { if (!changed) { e = { ...env }; changed = true; } };
      if (a[0]?.startsWith('-S')) a = [...split(a[0].slice(2) || a[1] || ''), ...a.slice(a[0] === '-S' ? 2 : 1)];
      for (;;) { if (a[0] === '-i' || a[0] === '-') { e = {}; changed = true; a = a.slice(1); } else if (a[0] === '-u') { own(); delete e[a[1]]; a = a.slice(2); } else if (/^[^=-][^=]*=/.test(a[0] ?? '')) { own(); const i = a[0].indexOf('='); e[a[0].slice(0, i)] = a[0].slice(i + 1); a = a.slice(1); } else break; }
      if (a.length) { try { return resolve(sys, a[0], a, e, from, depth + 1); } catch (x) { if (!(x instanceof Errno)) throw x; return { kind: 'tools', exe: path, args: ['env', '--missing', a[0], x.code], env: e }; } }
      return { kind: 'tools', exe: path, args: ['env'], env: e };
    }
    // npm, pnpm and yarn come when somebody runs them for the first time. Then this is a link to their own files, and begins with #! as any other
    if (PACKED[kind]) return { kind: 'node', exe: '/usr/bin/node', args: ['node', path, ...args.slice(1)], env, pack: PACKED[kind][0] };
    return { kind: kind === 'node' ? 'node' : 'tools', exe: sys.realpath(path), args: kind === 'node' || kind === 'sh' ? args : [kind, ...args.slice(1)], env };
  }
  const shown = file.includes('/') ? file : path;
  if (head.startsWith('#!')) {
    const [, by, rest] = /^#!\s*(\S*)\s*(.*?)\s*$/.exec(head);
    return resolve(sys, by, [by, ...(rest ? [rest] : []), shown, ...args.slice(1)], env, from, depth + 1);
  }
  if (b[0] === 0x7f || b.subarray(0, n).includes(0)) {                   // machine code
    const version = esbuildVersion(sys, from(path)); if (!version) fail('ENOEXEC');
    return { kind: 'node', exe: '/usr/bin/node', args: ['node', WASM, version, ...args.slice(1)], env, pack: 'npm' };
  }
  return resolve(sys, '/bin/sh', ['sh', shown, ...args.slice(1)], env, from, depth + 1);
}
