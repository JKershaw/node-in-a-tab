// The shell, and the other small programs that are there from the start. They need nothing of Node's library:
// they talk to the kernel directly, and wait asleep, as a shell in C does.
import { makeCore } from './layer/core.js';
import { Errno } from './memory.js';
import { AGAIN, S_IFMT, S_IFDIR, S_IFLNK, toBytes, toText } from './files.js';
import { SIG } from './signals.js';

const RAW = 2;
export function tools(sys, spec, data, warm) {               // `warm` is what a worker has that was made ahead of time for Node
  const env = { ...spec.env }, L = warm ?? makeCore({ sys, data, host: { env } }), [name, ...args] = spec.args; sys.umask = spec.umask;
  L.onMail.signal = () => {}; sys.m.post(0, { q: 'alive', pid: spec.pid });
  const out = (s, fd = 1) => L.print(fd, s);
  if (name === 'env') { if (args[0] === '--missing') { out(`env: '${args[1]}': ${args[2] === 'EACCES' ? 'Permission denied' : 'No such file or directory'}\n`, 2); L.exit(args[2] === 'EACCES' ? 126 : 127); } out(Object.entries(env).map(([k, v]) => `${k}=${v}\n`).join('')); L.exit(0); }
  if (name === 'open') { if (!args.length) { out('usage: open ADDRESS\n', 2); L.exit(1); } L.askNow({ q: 'link', address: args.at(-1) }); L.exit(0); }
  if (name === 'ps') return ps(sys, L, args, out, env);
  shell(sys, L, args, env, data);
}

// Which programs there are: those of this terminal, or with -e, -A, ax or aux all of them, and with -f or -ef more about each. -p and
// --ppid choose by number, and -o says what to print: whoever ends a program with all below it asks in this way
function ps(sys, L, args, out, env) {
  const no = (a) => { out(`ps: ${a} isn't understood here. There are -e, -f, -p, --ppid, -o and --no-headers\n`, 2); L.exit(1); }, behind = args.some((a, i) => /^[Aafuxw]*e[eAafuxw]*o?$/.test(a) && !/^(-p|--pid|--ppid|-?\w*o|--format)$/.test(args[i - 1] ?? '')), { list } = L.askNow({ q: 'programs', env: behind }), here = list.find((p) => p.pid === sys.m.pid)?.tty, clock = (t) => new Date(t).toTimeString().slice(0, 8), left = (s, n) => String(s).padEnd(n), right = (s, n) => String(s).padStart(n);
  const lasts = (p) => Math.floor((Date.now() - p.since) / 1000), time = (n) => { const two = (x) => String(x).padStart(2, '0'); return `${n >= 86400 ? `${Math.floor(n / 86400)}-` : ''}${n >= 3600 ? `${two(Math.floor(n / 3600) % 24)}:` : ''}${two(Math.floor(n / 60) % 60)}:${two(n % 60)}`; }, user = env.USER ?? 1000, tty = (p) => p.tty ? `pts/${p.tty}` : '?', line = (p) => p.args.join(' ') + (behind ? Object.entries(p.env ?? {}).map(([k, v]) => ` ${k}=${v}`).join('') : ''), name = (p) => p.args[0].replace(/.*\//, '');
  const F = { pid: ['PID', 7, (p) => p.pid], ppid: ['PPID', 7, (p) => p.ppid], pgid: ['PGID', 7, (p) => p.group], uid: ['UID', 5, () => 1000], user: ['USER', -8, () => user], tty: ['TT', -8, tty], stime: ['STIME', -8, (p) => clock(p.since)], lstart: ['STARTED', 24, (p) => { const d = new Date(p.since).toString().split(' '); return `${d[0]} ${d[1]} ${String(+d[2]).padStart(2)} ${d[4]} ${d[3]}`; }], etime: ['ELAPSED', 11, (p) => time(lasts(p))], etimes: ['ELAPSED', 7, lasts], stat: ['STAT', -4, () => 'S'], comm: ['COMMAND', -15, name], args: ['COMMAND', 0, line] };
  Object.assign(F, { pgrp: F.pgid, tt: F.tty, tname: F.tty, start: F.stime, s: F.stat, state: F.stat, ucmd: F.comm, ucomm: F.comm, command: F.args, cmd: ['CMD', 0, line] });
  let all = false, full = false, head = true, by, below, shown; const numbers = (s) => String(s).split(/[ ,]+/).filter(Boolean).map(Number);
  for (let i = 0; i < args.length; i++) {
    const [, long, given] = /^(--?[\w-]+)=(.*)$/.exec(args[i]) ?? [, args[i]], value = () => given ?? args[++i] ?? '';
    if (/^(-p|--pid)$/.test(long)) by = [...(by ?? []), ...numbers(value())]; else if (long === '--ppid') below = [...(below ?? []), ...numbers(value())]; else if (/^--no-?head(ers?|ings?)$/.test(long)) head = false;
    else if (/^(-?[eAafuxw]*o|--format)$/.test(long) || /^-o./.test(args[i])) { all ||= long !== '--format' && /[Aax]|^-.*e/.test(long); const flag = args[i], columns = (/^-o./.test(args[i]) ? args[i].slice(2) : value()).split(/[ ,]+/).filter(Boolean); if (!columns.length) no(`${flag} without columns`); for (const x of columns) { const [k, title] = x.split('='), f = F[k]; if (!f) no(`-o ${k}`); (shown ??= []).push(title === undefined ? f : [title, f[1], f[2]]); } }
    else if (/^-?[eAafxuw]+$/.test(args[i])) { all ||= /[Aax]|^-.*e/.test(args[i]); full ||= /[fu]/.test(args[i]); } else no(args[i]);
  }
  shown ??= full ? [['UID', -8, () => user], F.pid, F.ppid, F.stime, ['TTY', -8, tty], F.cmd] : [F.pid, ['TTY', -8, tty], ['CMD', 0, name]];
  const rows = list.filter((p) => by || below ? by?.includes(p.pid) || below?.includes(p.ppid) : all || p.tty === here), put = (cells) => out(cells.map((c, i) => { const n = shown[i][1]; return n > 0 ? right(c, n) : i === shown.length - 1 ? String(c) : left(c, -n); }).join(' ') + '\n');
  if (head && shown.some(([t]) => t)) put(shown.map(([t]) => t)); for (const p of rows) put(shown.map(([, , f]) => f(p))); L.exit(rows.length ? 0 : 1);
}

// ---- Reading a line of commands: a list of { op, commands: [{ words, to, set }] }
class Bad extends Error { constructor(text, more = false) { super(text); this.more = more; } }     // `more`: the rest may come on the next line
export function parse(text) {
  let i = 0; const list = [];
  const word = () => {                                       // parts: [text, quoted] or { v: variable, q: quoted }
    const parts = []; let s = '', any = false; const push = (q) => { if (s) parts.push([s, q]); s = ''; };
    const variable = (q) => {
      const m = /^\$(?:(\w+|[@*?#$!])|\{(\w+|[@*?#])(?::-([^}]*))?\})/.exec(text.slice(i));
      if (text[i + 1] === '(') throw new Bad('$( ) isn\'t understood by this shell. It works after bash -c');
      if (!m) { s += '$'; i++; return; } push(q); let v = m[1] ?? m[2]; if (/^\d/.test(v) && m[1]) { v = v[0]; i += 2; } else i += m[0].length; parts.push({ v, q, or: m[3] });
    };
    for (; i < text.length; i++) {
      const c = text[i];
      if (c === '\\') { if (text[i + 1] === '\n') { i++; continue; } push(false); if (i + 1 < text.length) { s = text[++i]; push(true); } any = true; } else if (c === "'") { push(false); const e = text.indexOf("'", i + 1); if (e < 0) throw new Bad('Unterminated quoted string', true); parts.push([text.slice(i + 1, e), true]); i = e; any = true; } else if (c === '"') {
        push(false); any = true; let n = parts.length; for (i++; text[i] !== '"'; ) { if (i >= text.length) throw new Bad('Unterminated quoted string', true); if (text[i] === '\\' && /["\\$`\n]/.test(text[i + 1] ?? '')) { if (text[i + 1] !== '\n') s += text[i + 1]; i += 2; } else if (text[i] === '$') variable(true); else if (text[i] === '`') throw new Bad('` ` isn\'t understood by this shell. It works after bash -c'); else s += text[i++]; } push(true); if (n === parts.length) parts.push(['', true]);
      } else if (c === '$') { variable(false); i--; } else if (c === '`') throw new Bad('` ` isn\'t understood by this shell. It works after bash -c'); else if (/[\s;&|<>()]/.test(c)) break; else s += c;
    }
    push(false); return parts.length || any ? parts : null;
  };
  let commands = [], cmd, op = ';';
  const fresh = () => { cmd = { words: [], to: [], set: [] }; }; fresh();
  const empty = () => !cmd.words.length && !cmd.to.length && !cmd.set.length;
  const close = (next, at) => { if (empty()) { if (commands.length || next === '|' || next === '&&' || next === '||') throw new Bad(`Syntax error: ${at ? `"${at}" unexpected` : 'end of file unexpected'}`, !at); return; } commands.push(cmd); fresh(); if (next !== '|') { list.push({ op, commands }); commands = []; } };
  while (i < text.length) {
    const c = text[i], two = text.slice(i, i + 2);
    if (c === '\n' || c === ';') { if (c === ';' && empty() && !list.length) throw new Bad('Syntax error: ";" unexpected'); if (commands.length && c === '\n' && empty()) { i++; continue; } if (c === '\n' && empty() && op !== ';') { i++; continue; } close(';', c === ';' ? ';' : 'newline'); op = ';'; i++; } else if (/\s/.test(c) || two === '\\\n') i += two === '\\\n' ? 2 : 1; else if (c === '#') { while (i < text.length && text[i] !== '\n') i++; } else if (two === '&&' || two === '||') { close(two, two); op = two; i += 2; } else if (c === '|') { close('|', '|'); i++; } else if (c === '&') { close('&', '&'); let from = list.length - 1; while (from > 0 && list[from].op !== ';') from--; list.push({ op: ';', away: list.splice(from) }); op = ';'; i++; } else if (c === '(' || c === ')') throw new Bad(`Syntax error: "${c}" unexpected`); else {
      const r = /^(\d?)(>>|>&|>|<)/.exec(text.slice(i));
      if (r) { i += r[0].length; const fd = r[1] ? +r[1] : r[2] === '<' ? 0 : 1; while (text[i] === ' ' || text[i] === '\t') i++; if (r[2] === '>&') { const m = /^\d/.exec(text.slice(i)); if (!m) throw new Bad('Syntax error: Bad fd number'); i++; cmd.to.push({ fd, dup: +m[0] }); } else { if (text[i] === '&') throw new Bad('Syntax error: Bad fd number'); const w = word(); if (!w) throw new Bad(`Syntax error: ${i >= text.length ? 'end of file' : text[i] === '\n' ? 'newline' : `"${text[i]}"`} unexpected`); cmd.to.push({ fd, how: r[2], word: w }); } continue; }
      const w = word(); const first = w[0]; let m;
      if (!cmd.words.length && Array.isArray(first) && !first[1] && (m = /^([A-Za-z_]\w*)=/.exec(first[0]))) { const rest = [[first[0].slice(m[0].length), false], ...w.slice(1)].filter((x) => !Array.isArray(x) || x[0] !== '' || x[1]); cmd.set.push([m[1], rest]); } else cmd.words.push(w);
    }
  }
  if (empty() && (commands.length || (op !== ';'))) throw new Bad('Syntax error: end of file unexpected', true); close(';');
  return list;
}

function shell(sys, L, args, env, data) {
  const vars = new Map(Object.entries(env).map(([k, v]) => [k, { value: v, out: true }]));
  let status = 0, last = '', zero = 'sh', params = [], interactive = false, typed = false, interrupted = false, input;
  const say = (fds, s) => { try { L.writeAll(fds[2], toBytes(s)); } catch { /* nobody listens */ } };
  const words = { ENOENT: 'No such file or directory', EEXIST: 'File exists', ENOTDIR: 'Not a directory', EISDIR: 'Is a directory', EACCES: 'Permission denied', ENOTEMPTY: 'Directory not empty' }, why = (e) => { if (!(e instanceof Errno)) throw e; return words[e.code] ?? data.uvErrors[e.code]?.[1] ?? e.code; };
  const get = (v) => v === '?' ? String(status) : v === '#' ? String(params.length) : v === '$' ? String(sys.m.pid) : v === '!' ? last : v === '0' ? zero : /^\d+$/.test(v) ? params[v - 1] : vars.get(v)?.value;
  const setVar = (k, value) => { const v = vars.get(k); if (v) v.value = value; else vars.set(k, { value, out: false }); };

  // ---- Words: variables, splitting, and names of files
  function expand(parts, split = true) {
    const fields = []; let cur = null; const add = (s, q) => { cur ??= []; cur.push([s, q]); }, next = () => { if (cur) fields.push(cur); cur = null; };
    parts.forEach((p, n) => {
      if (Array.isArray(p)) { let [s, q] = p; if (n === 0 && !q && /^~(\/|$)/.test(s)) s = (get('HOME') ?? '~') + s.slice(1); add(s, q); return; }
      if (p.v === '@' || p.v === '*') { if (p.v === '*' && p.q) { add(params.join(' '), true); return; } if (!split) { add(params.join(' '), true); return; } params.forEach((x, i) => { if (i) next(); if (p.q || x) add(x, p.q); }); return; }
      let v = get(p.v); if (v === undefined || v === '') v = p.or ?? v ?? '';
      if (p.q || !split) { add(v, true); return; }
      const bits = v.split(/[ \t\n]+/); bits.forEach((b, i) => { if (i) next(); if (b) add(b, false); });
    });
    next(); if (!split) return [(fields[0] ?? []).map((x) => x[0]).join('')];
    return fields.flatMap((f) => f.some(([s, q]) => !q && /[*?]/.test(s)) ? glob(f) : [f.map((x) => x[0]).join('')]);
  }
  function glob(field) {
    const plain = field.map((x) => x[0]).join(''), marks = field.map(([s, q]) => q ? s.replace(/[*?\\]/g, '\\$&') : s).join(''), abs = plain[0] === '/'; let found = [abs ? '/' : ''];
    const segs = marks.split('/').filter(Boolean);
    segs.forEach((seg, i) => {
      const last = i === segs.length - 1;
      if (!/(^|[^\\])[*?]/.test(seg)) { const s = seg.replace(/\\(.)/g, '$1'); found = found.map((d) => d + s + (last ? '' : '/')).filter((p) => sys.exists(p)); return; }
      const re = new RegExp('^' + seg.replace(/\\(.)|([*])|([?])|([^\w])/g, (m, esc, star, one, x) => esc ? `\\u{${esc.codePointAt(0).toString(16)}}` : star ? '.*' : one ? '.' : `\\u{${x.codePointAt(0).toString(16)}}`) + '$', 'su');
      found = found.flatMap((d) => { try { return sys.readdir(d || '.').map(([n]) => toText(n)).filter((n) => (n[0] !== '.' || seg[0] === '.') && re.test(n)).map((n) => d + n + (last ? '' : '/')).filter((p) => last || sys.what(p) === 1); } catch { return []; } });
    });
    return found.length && segs.length ? found : [plain];
  }

  // ---- Running
  const finished = new Map();
  const hear = () => { const mail = L.takeMail(); while (mail.length) { const x = mail.shift(); if (x.t === 'exit') finished.set(x.pid, x); else if (x.t === 'signal' && x.sig === SIG.SIGINT) interrupted = true; else if (x.t === 'answer') L.onMail.answer(x); } return interrupted; };
  function waitFor(pid) {
    sys.handlers([1 << SIG.SIGINT, interactive ? 1 << (SIG.SIGWINCH - 0) : 0].map((x, i) => i ? 0 : x));
    L.sleepUntil(() => { hear(); return finished.has(pid); });
    if (!interactive) sys.handlers([0, 0]);
    const x = finished.get(pid); finished.delete(pid); return x;
  }
  const exported = (extra) => { const e = {}; for (const [k, v] of vars) if (v.out) e[k] = v.value; return Object.assign(e, extra); };
  const start = (file, argv, e, fds, group, away) => L.askNow({ q: 'spawn', spec: { own: file === '/bin/sh' && /^--(part|list)$/.test(argv[1]), file, args: argv, env: e, fds: fds.map((f, i) => [i, f]), umask: sys.umask, group: interactive ? group ?? 'new' : undefined, front: interactive && !group && !away } });
  function redirect(to, fds) {                                // gives new descriptors, and those to close afterwards
    fds = [...fds]; const opened = [];
    for (const r of to) {
      if (r.dup !== undefined) { fds[r.fd] = fds[r.dup]; continue; }
      const [path] = expand(r.word, false); let fd; try { fd = sys.open(path, r.how === '<' ? 0 : 0o101 | (r.how === '>>' ? 0o2000 : 0o1000), 0o666); } catch (e) { for (const f of opened) sys.close(f); say(fds, `sh: ${r.how === '<' ? 'cannot open' : 'cannot create'} ${path}: ${why(e)}\n`); return null; }
      while (fd < 10) { const n = place(fd); sys.close(fd); fd = n; } opened.push(fd); fds[r.fd] = fd;
    }
    return { fds, opened };
  }
  const place = (fd) => { let n = 10; const used = new Set(sys.fds()); while (used.has(n)) n++; return sys.dup(fd, n); };
  const result = (x) => { if (x.signal) { if (interactive) { if (x.signal === SIG.SIGINT) L.print(1, '\n'); else L.print(1, `${{ 9: 'Killed', 15: 'Terminated', 6: 'Aborted', 11: 'Segmentation fault' }[x.signal] ?? `Signal ${x.signal}`}\n`); } else if (x.signal === SIG.SIGINT) L.exit(0, SIG.SIGINT); return 128 + x.signal; } return x.code; };
  function command(cmd, fds) {
    const argv = cmd.words.flatMap((w) => expand(w)), set = cmd.set.map(([k, w]) => [k, expand(w, false)[0]]);
    const r = redirect(cmd.to, fds); if (!r) return 1;
    try {
      if (!argv.length) { for (const [k, v] of set) setVar(k, v); return 0; }
      const own = builtins[argv[0]];
      if (own) { const old = set.map(([k]) => [k, vars.get(k)]); for (const [k, v] of set) vars.set(k, { value: v, out: true }); try { return own(argv.slice(1), r.fds) ?? 0; } catch (e) { if (e instanceof Errno && e.code === 'EPIPE') return 1; throw e; } finally { for (const [k, v] of old) if (v) vars.set(k, v); else vars.delete(k); } }
      const x = start(argv[0], argv, exported(Object.fromEntries(set)), r.fds); if (x.error) return elsewhere(argv, x.error, set, r.fds) ?? missing(argv[0], x.error, r.fds);
      return result(waitFor(x.pid));
    } finally { for (const f of r.opened) sys.close(f); }
  }
  // What isn't there as a file may be built into the better shell that somebody brought, such as `jq`. Only for a person who types
  function elsewhere(argv, code, set, fds) { if (!(interactive || typed) || code !== 'ENOENT' || argv[0].includes('/') || !/\/bash$/.test(get('SHELL') ?? '')) return undefined; const x = start(get('SHELL'), ['bash', '-c', '"$@"', 'bash', ...argv], exported(Object.fromEntries(set)), fds); return x.error ? undefined : result(waitFor(x.pid)); }
  const missing = (n, code, fds) => { say(fds, `${interactive ? '' : 'sh: '}${n}: ${code === 'ENOENT' ? n.includes('/') ? 'No such file or directory' : 'not found' : code === 'EACCES' ? 'Permission denied' : data.uvErrors[code]?.[1] ?? code}\n`); return code === 'ENOENT' ? 127 : 126; };
  function pipeline(commands, fds) {
    if (commands.length === 1) return command(commands[0], fds);
    let from = fds[0], group; const pids = []; let last = 0;
    commands.forEach((cmd, i) => {
      const end = i === commands.length - 1, [r, w] = end ? [-1, fds[1]] : sys.pipe();
      // Each part is a program of its own. What is built in runs in another shell
      const x = start('/bin/sh', ['sh', '--part', JSON.stringify([cmd, [...vars], params, zero, status, interactive || typed])], exported(), [from, w, fds[2]], group);
      if (from !== fds[0]) sys.close(from); if (!end) sys.close(w); from = r; if (x.error) last = missing('sh', x.error, fds); else { group ??= x.pid; pids.push(x.pid); }
    });
    for (const p of pids) last = finishPart(waitFor(p)); return last;
  }
  const finishPart = (x) => x.signal ? result(x) : x.code;
  function runText(text, fds) {
    let list; try { list = parse(text); } catch (e) { if (!(e instanceof Bad)) throw e; say(fds, `sh: ${e.message}\n`); status = 2; return; }
    runList(list, fds);
  }
  function runList(list, fds) {
    for (const { op, commands, away } of list) { if ((op === '&&' && status !== 0) || (op === '||' && status === 0)) continue; interrupted = false; if (away) { background(away, fds); continue; } status = pipeline(commands, fds); if (interactive && interrupted) return; }
  }

  // In the background: a shell of its own, unless it is only one program
  const jobs = new Map(); let jobNumber = 0;
  function background(list, fds) {
    const none = place(sys.open('/dev/null', 0)), [{ commands }] = list, one = list.length === 1 && commands.length === 1 && !commands[0].to.length && !commands[0].set.length && commands[0].words.flatMap((w) => expand(w)), alone = one?.length && !builtins[one[0]];
    const x = alone ? start(one[0], one, exported(), [none, fds[1], fds[2]], undefined, true) : start('/bin/sh', ['sh', '--list', JSON.stringify([list, [...vars], params, zero, status])], exported(), [none, fds[1], fds[2]], undefined, true);
    sys.close(none); if (x.error) { status = missing(alone ? one[0] : 'sh', x.error, fds); return; }
    status = 0; last = String(x.pid); jobs.set(x.pid, ++jobNumber); if (interactive) L.print(1, `[${jobNumber}] ${x.pid}\n`);
  }
  // Tells of those that have ended, before the next line
  function tellJobs() { const mail = L.takeMail(); for (let i = 0; i < mail.length; i++) if (mail[i].t === 'exit') { const [x] = mail.splice(i--, 1); finished.set(x.pid, x); } for (const [pid, n] of jobs) { const x = finished.get(pid); if (!x) continue; finished.delete(pid); jobs.delete(pid); L.print(1, `[${n}] ${x.signal ? 'stopped' : x.code ? `ended with ${x.code}` : 'done'}\n`); } if (!jobs.size) jobNumber = 0; }

  // ---- What is built in
  const write = (fds, s) => L.writeAll(fds[1], toBytes(s));
  const options = (a, known, name, fds) => { const o = {}, rest = []; let on = true; for (const x of a) { if (on && x === '--') { on = false; continue; } if (on && x.length > 1 && x[0] === '-') { for (const c of x.slice(1)) { if (!known.includes(c)) { say(fds, `${name}: invalid option -- '${c}'\n`); return null; } o[c] = true; } } else rest.push(x); } return { o, rest }; };
  const each = (list, f, name, fds) => { let code = 0; for (const p of list) try { f(p); } catch (e) { say(fds, `${name}: ${p}: ${why(e)}\n`); code = 1; } return code; };
  const base = (p) => p.replace(/(.)\/+$/, '$1').replace(/^.*\//, '') || '/', isDir = (p) => sys.what(p) === 1;
  const copyAll = (a, b) => { const s = sys.stat(a, false), t = s.mode & S_IFMT; if (t === S_IFLNK) { sys.symlink(sys.readlink(a), b); return; } if (t !== S_IFDIR) { sys.copyFile(a, b, false); return; } if (!isDir(b)) sys.mkdir(b, 0o777); for (const [n] of sys.readdir(a)) copyAll(`${a}/${toText(n)}`, `${b}/${toText(n)}`); };
  const stripped = (p) => p.replace(/(.)\/+$/, '$1');
  const builtins = {
    cd([to], fds) { const p = to === '-' ? get('OLDPWD') : to ?? get('HOME'); if (!p) { say(fds, `sh: cd: ${to === '-' ? 'OLDPWD' : 'HOME'} not set\n`); return 1; } const old = sys.cwd(); try { sys.chdir(p); } catch (e) { say(fds, `sh: cd: ${p}: ${why(e)}\n`); return 1; } setVar('OLDPWD', old); setVar('PWD', sys.cwd()); if (to === '-') write(fds, sys.cwd() + '\n'); return 0; },
    wait(a) { let code = 0; for (const p of a.length ? a.map(Number) : [...jobs.keys()]) if (jobs.delete(p)) { const x = waitFor(p); code = x.signal ? 128 + x.signal : x.code; } else code = 127; return a.length ? code : 0; },
    jobs(a, fds) { tellJobs(); write(fds, [...jobs].map(([pid, n]) => `[${n}] ${pid}\n`).join('')); },
    kill(a, fds) { let sig = SIG.SIGTERM; const m = /^-(?:s$)?(?:SIG)?(\w+)?$/.exec(a[0] ?? ''); if (m) { const v = m[1] ?? a[1]?.replace(/^SIG/, ''); sig = /^\d+$/.test(v ?? '') ? +v : SIG['SIG' + v]; a = a.slice(m[1] ? 1 : 2); if (sig === undefined) { say(fds, `kill: ${v}: no such signal\n`); return 1; } } if (!a.length) { say(fds, 'usage: kill [-SIGNAL] PROCESS...\n'); return 2; }
      let code = 0; for (const x of a) { const pid = x[0] === '%' ? [...jobs].find(([, n]) => String(n) === x.slice(1))?.[0] : /^-?\d+$/.test(x) ? +x : undefined, e = pid === undefined ? 'EINVAL' : L.askNow({ q: 'kill', to: pid, sig }).error; if (e) { say(fds, `kill: ${x}: ${e === 'ESRCH' ? 'no such process' : 'not a process'}\n`); code = 1; } } return code; },
    pwd(a, fds) { write(fds, sys.cwd() + '\n'); }, true: () => 0, false: () => 1, ':': () => 0,
    echo(a, fds) { let nl = '\n', esc = false; while (/^-[neE]+$/.test(a[0] ?? '')) { if (a[0].includes('n')) nl = ''; if (a[0].includes('e')) esc = true; a = a.slice(1); } let s = a.join(' '); if (esc) s = s.replace(/\\(n|t|r|\\|e|0[0-7]{0,3})/g, (m, c) => ({ n: '\n', t: '\t', r: '\r', '\\': '\\', e: '\x1b' })[c] ?? String.fromCharCode(parseInt(c, 8))); write(fds, s + nl); },
    export(a, fds) { if (!a.length || a[0] === '-p') { write(fds, [...vars].filter(([, v]) => v.out).map(([k, v]) => `export ${k}='${v.value.replace(/'/g, "'\\''")}'\n`).join('')); return 0; } for (const x of a) { const m = /^([A-Za-z_]\w*)(?:=([^]*))?$/.exec(x); if (!m) { say(fds, `sh: export: ${x}: bad variable name\n`); return 1; } if (m[2] !== undefined) setVar(m[1], m[2]); const v = vars.get(m[1]); if (v) v.out = true; } return 0; },
    exit([n]) { L.exit(n === undefined ? status : parseInt(n, 10) || 0); },
    cat(a, fds) { const pour = (fd) => { const b = new Uint8Array(65536); for (;;) { let k; L.sleepUntil(() => (interactive && hear()) || (k = sys.read(fd, b, 0, 65536)) !== AGAIN); if (!(k > 0)) break; L.writeAll(fds[1], b, 0, k); } }; if (!a.length) a = ['-']; let code = 0; for (const p of a) { let fd; try { fd = p === '-' ? fds[0] : sys.open(p, 0); } catch (e) { say(fds, `cat: ${p}: ${why(e)}\n`); code = 1; continue; } try { pour(fd); } catch (e) { if (e.code === 'EPIPE') throw e; say(fds, `cat: ${p}: ${why(e)}\n`); code = 1; } finally { if (p !== '-') sys.close(fd); } if (interactive && interrupted) { L.print(1, '\n'); return 130; } } return code; },
    ls(a, fds) {
      const p = options(a, 'aAl1', 'ls', fds); if (!p) return 2; const { o, rest } = p, tty = sys.kind(fds[1]) === 'TTY';
      const show = (names, dir) => { if (o.l) return names.map((n) => { const s = sys.stat(dir + n, false), t = s.mode & S_IFMT, d = new Date(s.mtime).toISOString().slice(0, 16).replace('T', ' '); return `${t === S_IFDIR ? 'd' : t === S_IFLNK ? 'l' : '-'}${[6, 3, 0].map((x) => 'rwx'.split('').map((c, i) => (s.mode >> x) & (4 >> i) ? c : '-').join('')).join('')} ${String(s.nlink).padStart(2)} ${get('USER') ?? 1000} ${String(s.size).padStart(8)} ${d} ${n}${t === S_IFLNK ? ' -> ' + toText(sys.readlink(dir + n)) : ''}\n`; }).join('');
        if (!tty || o[1] || !names.length) return names.map((n) => n + '\n').join(''); const w = Math.max(...names.map((n) => n.length)) + 2, per = Math.max(1, Math.floor(sys.ttySize(fds[1])[0] / w)), rows = Math.ceil(names.length / per); let r = ''; for (let i = 0; i < rows; i++) { let l = ''; for (let j = i; j < names.length; j += rows) l += names[j].padEnd(w); r += l.trimEnd() + '\n'; } return r; };
      const all = rest.length ? rest : ['.'], files = [], dirs = []; let code = 0; for (const x of all) try { sys.stat(x); (isDir(x) ? dirs : files).push(x); } catch (e) { say(fds, `ls: cannot access '${x}': ${why(e)}\n`); code = 2; }
      if (files.length) write(fds, show(files, '')); dirs.forEach((d, i) => { try { let n = sys.readdir(d).map(([x]) => toText(x)); if (o.a) n = ['.', '..', ...n]; else if (!o.A) n = n.filter((x) => x[0] !== '.'); write(fds, (all.length > 1 ? `${i || files.length ? '\n' : ''}${d}:\n` : '') + show(n, d.replace(/\/*$/, '/'))); } catch (e) { say(fds, `ls: cannot open directory '${d}': ${why(e)}\n`); code = 2; } }); return code;
    },
    mkdir(a, fds) { const p = options(a, 'p', 'mkdir', fds); if (!p) return 1; if (!p.rest.length) { say(fds, 'mkdir: missing operand\n'); return 1; } return each(p.rest, (x) => { if (p.o.p) sys.mkdirs(x); else sys.mkdir(x); }, 'mkdir: cannot create directory', fds); },
    rm(a, fds) { const p = options(a, 'rRf', 'rm', fds); if (!p) return 1; if (!p.rest.length && !p.o.f) { say(fds, 'rm: missing operand\n'); return 1; } return each(p.rest, (x) => { let s; try { s = sys.stat(x, false); } catch (e) { if (p.o.f && (e.code === 'ENOENT' || e.code === 'ENOTDIR')) return; throw e; } if ((s.mode & S_IFMT) === S_IFDIR && !p.o.r && !p.o.R) throw new Errno('EISDIR'); sys.removeAll(x); }, 'rm: cannot remove', fds); },
    cp(a, fds) { const p = options(a, 'rRf', 'cp', fds); if (!p) return 1; return into(p.rest, 'cp', fds, (x, y) => { if (isDir(x) && !p.o.r && !p.o.R) { say(fds, `cp: -r not specified; omitting directory '${x}'\n`); return 1; } if (isDir(x) && (sys.exists(y) ? sys.realpath(y) + '/' : `${sys.realpath(y.replace(/[^/]*\/*$/, '') || '.')}/`).startsWith(sys.realpath(x) + '/')) { say(fds, `cp: cannot copy a directory, '${x}', into itself, '${y}'\n`); return 1; } copyAll(isDir(x) ? stripped(x) : sys.realpath(x), y); return 0; }); },
    mv(a, fds) { const p = options(a, 'f', 'mv', fds); if (!p) return 1; return into(p.rest, 'mv', fds, (x, y) => { sys.rename(stripped(x), y); return 0; }); },
  };
  builtins['true'] = () => 0;
  function into(rest, name, fds, f) {
    if (rest.length < 2) { say(fds, `${name}: missing ${rest.length ? 'destination file operand after ' + `'${rest[0]}'` : 'file operand'}\n`); return 1; }
    const to = rest.at(-1), from = rest.slice(0, -1); if (from.length > 1 && !isDir(to)) { say(fds, `${name}: target '${to}' is not a directory\n`); return 1; }
    let code = 0; for (const x of from) try { sys.stat(x, false); try { code = f(x, isDir(to) ? `${stripped(to)}/${base(x)}` : to) || code; } catch (e) { say(fds, `${name}: cannot ${name === 'cp' ? 'copy' : 'move'} '${x}' to '${to}': ${why(e)}\n`); code = 1; } } catch (e) { say(fds, `${name}: cannot stat '${x}': ${why(e)}\n`); code = 1; } return code;
  }

  // ---- A line typed by a person
  const history = []; let ahead = [];                         // keys that have arrived and not been used yet
  const decoder = new L.browser.TextDecoder('utf-8', { ignoreBOM: true });
  function key() {
    while (!ahead.length) {
      const b = new Uint8Array(4096); let k; L.sleepUntil(() => { const mail = L.takeMail(); while (mail.length) { const x = mail.shift(); if (x.t === 'signal' && x.sig === SIG.SIGWINCH) return k = -1; } return (k = sys.read(0, b, 0, 4096)) !== AGAIN; });
      if (k === -1) return 'size'; if (k === 0) return 'eof'; const s = decoder.decode(b.slice(0, k), { stream: true });
      ahead = s.match(/\x1b\[[\d;]*[A-Za-z~]|\x1bO[A-Z]|\x1b|[^]/gu) ?? [];
    }
    return ahead.shift();
  }
  const width = (s) => { let n = 0; for (const c of s) n += /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]|[\u{1f300}-\u{1faff}]/u.test(c) ? 2 : /\p{M}/u.test(c) ? 0 : 1; return n; };
  const PASTE = '\x1b[200~', PASTED = '\x1b[201~';
  // Gives the line, null at the end of the input, and undefined after Ctrl+C
  function readLine(prompt, plain) {
    let pasting = false, line = [], at = 0, place_ = history.length, kept = [], row = 0; sys.ttyRaw(0, RAW);
    const draw = () => { const [cols] = sys.ttySize(0), all = width(plain + line.join('')), here = width(plain + line.slice(0, at).join('')); let s = (row ? `\x1b[${row}A` : '') + '\x1b[1G\x1b[0J' + prompt + line.join('') + (all && all % cols === 0 ? '\n' : ''); const end = Math.floor(all / cols); row = Math.floor(here / cols); if (end > row) s += `\x1b[${end - row}A`; if (here < all || all % cols === 0) s += '\r' + (here % cols ? `\x1b[${here % cols}C` : ''); L.print(1, s); };
    const show = (l) => { line = [...l]; at = line.length; draw(); }, finish = (s = '') => { at = line.length; draw(); L.print(1, `${s}\n\x1b[?2004l`); sys.ttyRaw(0, 0); };
    draw();
    for (;;) {
      let k = key(); if (k === PASTE || k === PASTED) { pasting = k === PASTE; continue; } if (pasting && (k === '\r' || k === '\n')) { ahead.unshift(PASTE); k = '\r'; }      // each line that is pasted is one that was typed
      if (k === '\r' || k === '\n') { finish(); return line.join(''); }
      if (k === 'eof' || (k === '\x04' && !line.length)) { finish(); return null; }
      if (k === 'size') draw(); else if (k === '\x03') { finish('^C'); status = 130; return undefined; } else if (k === '\x7f' || k === '\b') { if (at) { line.splice(--at, 1); draw(); } } else if (k === '\x1b[3~' || k === '\x04') { if (at < line.length) { line.splice(at, 1); draw(); } } else if (k === '\x1b[D' || k === '\x1bOD' || k === '\x02') { if (at) { at--; draw(); } } else if (k === '\x1b[C' || k === '\x1bOC' || k === '\x06') { if (at < line.length) { at++; draw(); } } else if (k === '\x1b[H' || k === '\x1bOH' || k === '\x1b[1~' || k === '\x01') { at = 0; draw(); } else if (k === '\x1b[F' || k === '\x1bOF' || k === '\x1b[4~' || k === '\x05') { at = line.length; draw(); } else if (k === '\x15') { line.splice(0, at); at = 0; draw(); } else if (k === '\x0b') { line.splice(at); draw(); } else if (k === '\x17') { let s = at; while (s && line[s - 1] === ' ') s--; while (s && line[s - 1] !== ' ') s--; line.splice(s, at - s); at = s; draw(); } else if (k === '\x0c') { row = 0; L.print(1, '\x1b[H\x1b[2J'); draw(); } else if (k === '\x1b[A' || k === '\x1bOA' || k === '\x10') { if (place_) { if (place_ === history.length) kept = line; show(history[--place_]); } } else if (k === '\x1b[B' || k === '\x1bOB' || k === '\x0e') { if (place_ < history.length) show(++place_ === history.length ? kept : history[place_]); } else if (k >= ' ' && k[0] !== '\x1b') { line.splice(at++, 0, k); if (at === line.length && width(plain + line.join('')) % sys.ttySize(0)[0] !== 0) L.print(1, k); else draw(); }
    }
  }

  // ---- Which of the three ways it was started
  try { setVar('PWD', sys.cwd()); } catch { /* the folder is gone */ }
  const fds = [0, 1, 2];
  if (args[0] === '--part') {
    const [cmd, v, p, z, st, by] = JSON.parse(args[1]); typed = by; vars.clear(); for (const [k, x] of v) vars.set(k, x); params = p; zero = z; status = st;
    L.exit(command(cmd, fds));
  }
  if (args[0] === '--list') { const [list, v, p, z, st] = JSON.parse(args[1]); vars.clear(); for (const [k, x] of v) vars.set(k, x); params = p; zero = z; status = st; runList(list, fds); L.exit(status); }
  let a = args; while (/^-[eiul]+$/.test(a[0] ?? '')) a = a.slice(1);
  if (a[0] === '-c' || /^-[a-z]+c$/.test(a[0] ?? '')) { if (a[1] === undefined) { say(fds, 'sh: -c requires an argument\n'); L.exit(2); } if (a[1] === '--') a = [a[0], ...a.slice(2)]; zero = a[2] ?? 'sh'; params = a.slice(3); runText(a[1], fds); L.exit(status); }
  if (a.length) { let b; try { b = sys.readFile(a[0]); } catch (e) { say(fds, `sh: ${a[0]}: ${why(e)}\n`); L.exit(e.code === 'EACCES' ? 126 : 127); } zero = a[0]; params = a.slice(1); runText(toText(b).replace(/^#!.*/, ''), fds); L.exit(status); }
  if (sys.kind(0) !== 'TTY') { const parts = []; const b = new Uint8Array(65536); for (;;) { let k; L.sleepUntil(() => (k = sys.read(0, b, 0, 65536)) !== AGAIN); if (k <= 0) break; parts.push(toText(b.slice(0, k))); } runText(parts.join(''), fds); L.exit(status); }
  interactive = true; void input;
  for (;;) {
    sys.handlers([(1 << SIG.SIGINT) | (1 << SIG.SIGWINCH), 0]);
    let dir = '?'; try { dir = sys.cwd(); } catch { /* it was removed */ } const home = get('HOME'); if (home && (dir === home || dir.startsWith(home + '/'))) dir = '~' + dir.slice(home.length);
    // The folder on a line of its own, and then the arrow, red after a failure. The colour is written with 0; in front, so that Harbour OS
    // doesn't take it for the shell of WebContainers, and passes on at once what is typed (NOTES.md, "The shell")
    tellJobs(); L.print(1, `\x1b[?2004h\x1b[J\x1b[0;34m${dir}\x1b[39m\n`);
    let line = readLine(`\x1b[3${status ? 1 : 2}m❯\x1b[39m `, '> '); if (line === null) L.exit(status);
    // An open quote, or a line that ends with | or &&, goes on
    for (;;) { let open = false; if (line !== undefined) try { open = /(^|[^\\])(\\\\)*\\$/.test(line); if (!open) parse(line); } catch (e) { if (!(e instanceof Bad)) throw e; open = e.more; } if (!open) break; const more = readLine('\x1b[?2004h\x1b[0m| ', '| '); line = more === null || more === undefined ? undefined : `${line}\n${more}`; }
    if (line === undefined) continue; if (line.trim() && line !== history.at(-1)) history.push(line);
    runText(line, fds); sys.ttyFront(0, sys.m.pid);
  }
}
