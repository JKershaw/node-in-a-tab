// What `git` asks github.com for, answered out of api.github.com and raw.githubusercontent.com, because github.com refuses
// web pages and those two don't (packs/reading-from-github.md). Everything is put together again as git has it, and counts only
// if its SHA-1 is the one that GitHub names. So nothing here can pass off something else as a commit, a folder or a file.
// Somebody without a token has 60 questions in an hour. So a clone gets the branch that GitHub shows, or the one that was named, with
// its newest commit, which takes three. The others come when somebody asks for them, and only as many are offered as the questions that
// are left can bring. `--depth` gets more commits. git marks what is cut off as shallow.
import { sha1 } from '@noble/hashes/legacy';
import { deflate } from 'pako/lib/deflate.js';

const API = 'https://api.github.com/repos/', RAW = 'https://raw.githubusercontent.com/', MOST_REFS = 5, MOST_COMMITS = 50, AT_ONCE = 32, MOST_WITH_TOKEN = 100, KEEP = 5;      // questions that stay for what comes after a large fetch
const enc = new TextEncoder(), hex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join(''), unhex = (s) => Uint8Array.from(s.match(/../g), (x) => parseInt(x, 16));
const join = (l) => { const r = new Uint8Array(l.reduce((n, b) => n + b.length, 0)); let at = 0; for (const b of l) { r.set(b, at); at += b.length; } return r; };
const idOf = (type, body) => hex(sha1(join([enc.encode(`${type} ${body.length}\0`), body])));
const line = (s) => { const b = typeof s === 'string' ? enc.encode(s) : s; return join([enc.encode((b.length + 4).toString(16).padStart(4, '0')), b]); }, FLUSH = enc.encode('0000');
const said = (status, text, headers = []) => ({ status, headers: [['content-type', 'text/plain; charset=utf-8'], ...headers], body: enc.encode(text) });
class No extends Error {}

// What somebody wants of a project stands only in the line that they typed: git asks a server for the list of its branches in the same
// way each time. Gives { main }, { names }, { all, tags, prune }, or undefined if it isn't `git` that asks
export function wishOf(argv, read, cwd) {
  if (!/(^|\/)git$/.test(argv[1] ?? '')) return undefined; let a = argv.slice(2), dir = cwd, i = 0;
  for (; i < a.length && a[i][0] === '-'; i++) if (a[i] === '-C') { const to = a[++i] ?? ''; dir = to[0] === '/' ? to : `${dir}/${to}`; } else if (/^(-c|--git-dir|--work-tree)$/.test(a[i])) i++;
  const what = a[i]; a = a.slice(i + 1); const has = (...l) => l.some((x) => a.includes(x)), plain = [], prune = has('-p', '--prune'); let branch;
  for (let k = 0; k < a.length; k++) { const m = /^(?:--branch=|-b(?=.))(.*)$/.exec(a[k]); if (m) branch = m[1]; else if (/^(-b|--branch)$/.test(a[k])) branch = a[++k]; else if (/^(--depth|-o|--origin|--filter|-j|--jobs)$/.test(a[k])) k++; else if (a[k][0] !== '-') plain.push(a[k]); }
  const names = plain.slice(1).map((x) => x.replace(/^\+/, '').split(':')[0]).filter(Boolean), quiet = has('-q', '--quiet');
  if (what === 'clone') return has('--no-single-branch') ? { all: true, quiet } : branch ? { names: [branch], quiet } : { main: true, quiet };
  if ((what === 'fetch' || what === 'pull') && !prune) {
    while (dir && !read(`${dir}/.git/HEAD`)) dir = dir.replace(/\/[^/]*$/, '');
    const own = /^ref: refs\/heads\/(.+)/.exec(read(`${dir}/.git/HEAD`) ?? '')?.[1], shown = /^ref: refs\/remotes\/[^/]+\/(.+)/.exec(read(`${dir}/.git/refs/remotes/${plain[0] ?? 'origin'}/HEAD`) ?? '')?.[1];
    if (names.length) return { names, shown, quiet };
    if (what === 'pull' && own) { const part = (read(`${dir}/.git/config`) ?? '').split(/^\[/m).find((x) => x.startsWith(`branch "${own}"]`)); return { names: [/^\s*merge\s*=\s*refs\/heads\/(.+?)\s*$/m.exec(part ?? '')?.[1] ?? own], shown, quiet }; }      // the branch that this one follows
  }
  return { all: true, tags: has('-t', '--tags'), prune: prune || what === 'remote', quiet };
}

const seconds = (date) => Math.floor(Date.parse(date) / 1000);
const ZONES = [0, ...Array.from({ length: 105 }, (_, i) => (i - 48) * 15).filter(Boolean)].map((m) => `${m < 0 ? '-' : '+'}${String(Math.floor(Math.abs(m) / 60)).padStart(2, '0')}${String(Math.abs(m) % 60).padStart(2, '0')}`);
// GitHub tells the time but not the zone. The one that gives the right number is the right one
export function commitBody(id, { tree, parents, author, committer, message, verification }) {
  const fits = (text) => { const b = enc.encode(text); return idOf('commit', b) === id ? b : undefined; };
  if (verification?.payload && verification.signature) {
    const at = verification.payload.indexOf('\n\n'), head = verification.payload.slice(0, at), rest = verification.payload.slice(at);
    for (const end of ['', '\n']) for (const tail of ['', '\n']) for (const field of ['gpgsig', 'gpgsig-sha256']) { const b = fits(`${head}\n${field} ${(verification.signature.replace(/\n$/, '') + end).replace(/\n/g, '\n ')}${rest}${tail}`); if (b) return b; }
  }
  const top = `tree ${tree.sha}\n${parents.map((p) => `parent ${p.sha}\n`).join('')}`, by = (what, p, zone) => `${what} ${p.name} <${p.email}> ${seconds(p.date)} ${zone}\n`;
  const messages = [`${message}\n`, message, `${message}\n\n`];
  for (const m of messages) for (const z of ZONES) { const b = fits(`${top}${by('author', author, z)}${by('committer', committer, z)}\n${m}`); if (b) return b; }
  for (const m of messages) for (const z of ZONES) for (const y of ZONES) { const b = fits(`${top}${by('author', author, z)}${by('committer', committer, y)}\n${m}`); if (b) return b; }
  return undefined;
}
export function tagBody(id, { object, tag, tagger, message, verification }) {
  const fits = (text) => { const b = enc.encode(text); return idOf('tag', b) === id ? b : undefined; };
  if (verification?.payload && verification.signature) for (const between of ['', '\n']) for (const end of ['', '\n']) { const b = fits(verification.payload + between + verification.signature.replace(/\n$/, '') + end); if (b) return b; }
  for (const m of [message, `${message}\n`]) for (const z of ZONES) { const b = fits(`object ${object.sha}\ntype ${object.type}\ntag ${tag}\n${tagger ? `tagger ${tagger.name} <${tagger.email}> ${seconds(tagger.date)} ${z}\n` : ''}\n${m}`); if (b) return b; }
  return undefined;
}
// All folders of a tree out of the list of everything below it
export function treeBodies(id, list) {
  const folders = new Map([['', { id, inside: [] }]]), made = new Map();
  for (const e of list) if (e.type === 'tree') folders.set(e.path, { id: e.sha, inside: [] });
  for (const e of list) { const i = e.path.lastIndexOf('/'); folders.get(i < 0 ? '' : e.path.slice(0, i))?.inside.push([enc.encode(e.path.slice(i + 1)), e]); }
  const order = ([a, x], [b, y]) => { const n = Math.min(a.length, b.length); for (let i = 0; i < n; i++) if (a[i] !== b[i]) return a[i] - b[i]; const end = (s, e) => s.length > n ? s[n] : e.type === 'tree' ? 47 : 0; return end(a, x) - end(b, y); };
  for (const { id: own, inside } of folders.values()) { const body = join(inside.sort(order).flatMap(([name, e]) => [enc.encode(`${e.mode.replace(/^0/, '')} `), name, new Uint8Array(1), unhex(e.sha)])); if (idOf('tree', body) !== own) throw new No('a folder of it came incomplete'); made.set(own, body); }
  return made;
}
export function pack(objects) {
  const TYPES = { commit: 1, tree: 2, blob: 3, tag: 4 }, parts = [enc.encode('PACK'), new Uint8Array(8)], v = new DataView(parts[1].buffer); v.setUint32(0, 2); v.setUint32(4, objects.length);
  for (const [type, body] of objects) { const head = []; let n = body.length, c = TYPES[type] << 4 | n & 15; n = Math.floor(n / 16); while (n) { head.push(c | 128); c = n & 127; n = Math.floor(n / 128); } head.push(c); parts.push(Uint8Array.from(head), deflate(body)); }
  const all = join(parts); return join([all, sha1(all)]);
}

export function makeGithub({ fetch, wish = () => undefined, say }) {
  let left = Infinity;                                       // questions in this hour, as far as GitHub has said it
  const lately = new Map();                                  // `git` asks for the list of branches twice in a row
  const known = new Map();                                   // what was told of a project: its refs, and which commits are behind tags
  async function ask(url, { token, accept = 'application/vnd.github+json' } = {}) {
    let r; try { r = await fetch(url, { headers: { Accept: accept, ...(token && { Authorization: `Bearer ${token}` }) }, credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer' }); } catch { throw new No(`${new URL(url).host} can't be reached`); }
    const more = r.headers.get('x-ratelimit-remaining'); if (more !== null && url.startsWith(API)) left = +more;
    if ((r.status === 403 || r.status === 429) && r.headers.get('x-ratelimit-remaining') === '0') { const at = new Date(+r.headers.get('x-ratelimit-reset') * 1000); throw new No(`GitHub answers a web page without a token only 60 times in an hour, and that is used up until ${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}. With GITHUB_TOKEN set it answers 5,000 times`); }
    return r;
  }
  const json = async (url, o) => { const r = await ask(url, o); if (r.status === 401) throw Object.assign(new No('the token isn\'t good'), { status: 401 }); if (!r.ok) throw new No(`GitHub answered ${r.status} to ${new URL(url).pathname}`); return r.json(); };
  const each = async (list, f) => { let i = 0; await Promise.all(Array.from({ length: AT_ONCE }, async () => { while (i < list.length) await f(list[i++]); })); };
  const tokenOf = (authorization) => { const [, kind, v] = /^(basic|bearer|token) (.+)$/i.exec(authorization ?? '') ?? []; return !kind ? undefined : /^basic$/i.test(kind) ? atob(v).replace(/^[^:]*:/, '') || undefined : v; };
  const refuse = (token) => token ? said(404, 'Repository not found.') : said(401, 'Repository not found.', [['www-authenticate', 'Basic realm="GitHub"']]);

  // Which commits are where, and which of them git is told of
  async function refs(project, token) {
    const wanted = wish() ?? { all: true, tags: true, most: MOST_REFS }, url = `${API}${project}`, types = new Map(), told = new Map(); let about = { private: false }, list = [], main, out = 0, first;
    const get = async (rest) => { const r = await ask(url + rest, { token }); if (r.status === 404 || r.status === 401 || r.status === 451) throw Object.assign(new No('not there'), { answer: refuse(token && r.status === 404 ? token : undefined) }); if (r.status === 409) return []; if (!r.ok) throw new No(`GitHub answered ${r.status}`); return r.json(); };
    const some = async (kind) => { const l = []; for (let page = 1; page < 6; page++) { const x = await get(`/git/matching-refs/${kind}?per_page=100&page=${page}`); l.push(...x); if (x.length < 100) break; } return l; };
    try {
      if (wanted.names) {                                      // `-b NAME`: a branch, or else a tag. Whether it is private matters only with a token
        if (token) about = await get(''); for (const name of wanted.names) { const short = name.replace(/^refs\/(heads|tags)\//, ''); let found; for (const kind of ['heads', 'tags']) { if (name.startsWith('refs/') && !name.startsWith(`refs/${kind}/`)) continue; found = (await some(`${kind}/${encodeURIComponent(short).replaceAll('%2F', '/')}`)).find((x) => x.ref === `refs/${kind}/${short}`); if (found) break; } if (found) list.push(found); }
      } else {
        about = await get(''); main = `refs/heads/${about.default_branch}`;
        if (wanted.main) { const l = await get(`/commits?sha=${encodeURIComponent(about.default_branch)}&per_page=100`); for (const c of l) told.set(c.sha, { ...c.commit, parents: c.parents }); if (l.length) list = [{ ref: main, object: { sha: l[0].sha, type: 'commit' } }]; } else {
          const heads = await some('heads/'), tags = wanted.tags ? (await some('tags/')).reverse() : []; first = heads.find((x) => x.ref === main);
          const all = [...(first ? [first] : []), ...heads.filter((x) => x !== first), ...tags], ids = new Set(), most = Math.min(wanted.most && !token ? wanted.most : MOST_WITH_TOKEN, left === Infinity ? MOST_REFS : Math.max(1, Math.floor((left - KEEP) / 2)));
          for (const x of all) { if (!ids.has(x.object.sha) && ids.size >= most) { out++; continue; } ids.add(x.object.sha); list.push(x); }
          if (out && wanted.prune) throw new No(`it has ${ids.size + out} branches, and for so many there aren't enough questions left. Try without --prune`);
        }
      }
    } catch (e) { if (e.answer) return e.answer; throw e; }
    first ??= list.find((x) => x.ref === main); for (const x of list) types.set(x.object.sha, x.object.type);
    known.set(project, { private: about.private, types, left: out, told, note: wanted.quiet ? '' : wanted.main && list.length ? `This is ${about.default_branch} with its newest commit. "git fetch origin NAME" gets another branch, and "git fetch" all of them.` : out ? `${out} ${out === 1 ? 'branch was' : 'branches were'} left out, because GitHub answers only ${left} more questions in this hour. "git fetch origin NAME" gets a single one.` : '' });
    const can = `side-band-64k shallow no-progress include-tag ofs-delta agent=node-in-a-tab${first || wanted.shown ? ` symref=HEAD:${first ? main : `refs/heads/${wanted.shown}`}` : ''}`, lines = [line('# service=git-upload-pack\n'), FLUSH];
    const rows = [...(first ?? list[0] ? [[(first ?? list[0]).object.sha, 'HEAD']] : []),      // git wants to see one, and without a symref it isn't taken for the main branch
      ...list.map((x) => [x.object.sha, x.ref]).sort((a, b) => a[1] < b[1] ? -1 : 1)];
    if (rows.length) rows.forEach(([id, name], i) => lines.push(line(`${id} ${name}${i ? '' : `\0${can}`}\n`))); else lines.push(line(`${'0'.repeat(40)} capabilities^{}\0${can}\n`));
    return { status: 200, headers: [['content-type', 'application/x-git-upload-pack-advertisement'], ['cache-control', 'no-cache']], body: join([...lines, FLUSH]) };
  }

  async function upload(project, token, body) {
    const wants = new Set(), haves = new Set(), old = new Set(); let depth = 1, deepen = false, at = 0; const text = new TextDecoder();
    while (at + 4 <= body.length) { const n = parseInt(text.decode(body.subarray(at, at + 4)), 16); if (!(n >= 0)) break; if (n < 4) { at += 4; continue; } const [what, x] = text.decode(body.subarray(at + 4, at + n)).trim().split(' '); at += n; if (what === 'want') wants.add(x); else if (what === 'have') haves.add(x); else if (what === 'shallow') old.add(x); else if (what === 'deepen') { depth = Math.min(+x || 1, MOST_COMMITS); deepen = true; } else if (what.startsWith('deepen')) throw new No('only --depth can be done here, and not a date'); }
    const about = known.get(project) ?? { private: false, types: new Map(), left: 0 }, objects = new Map(), shallow = new Set(), had = new Set(), url = `${API}${project}`, add = (id, type, b) => { if (!objects.has(id)) objects.set(id, [type, b]); };
    const files = new Map(), trees = new Map(), told = new Map(about.told);
    const tree = async (id, commit, keep) => {
      if (trees.has(id)) return; trees.set(id, true); const t = await json(`${url}/git/trees/${id}?recursive=1`, { token }); if (t.truncated) throw new No('this project has more files than GitHub lists in one answer');
      const made = id === '4b825dc642cb6eb9a060e54bf8d69288fbee4904' ? new Map([[id, new Uint8Array(0)]]) : treeBodies(id, t.tree); if (!keep) { for (const [k] of made) had.add(k); for (const e of t.tree) had.add(e.sha); return; }
      for (const [k, b] of made) if (!had.has(k)) add(k, 'tree', b); for (const e of t.tree) if (e.type === 'blob' && !had.has(e.sha) && !files.has(e.sha)) files.set(e.sha, { path: e.path, commit });
    };
    // Up to a hundred commits come with one question, and only their trees cost one each
    const near = async (id) => { for (const c of await json(`${url}/commits?sha=${id}&per_page=100`, { token })) told.set(c.sha, { ...c.commit, parents: c.parents }); if (!told.has(id)) throw new No('this commit isn\'t there'); };
    const base = new Set();
    if (!deepen) for (const want of wants) if (haves.has(want)) wants.delete(want);      // git asks for what it has as well
    for (const want of wants) {
      let id = want; while (about.types.get(id) === 'tag') { const t = await json(`${url}/git/tags/${id}`, { token }), b = tagBody(id, t); if (!b) throw new No(`the tag ${t.tag} can't be put together from what GitHub tells a web page`); add(id, 'tag', b); id = t.object.sha; about.types.set(id, t.object.type); if (t.object.type !== 'commit' && t.object.type !== 'tag') throw new No(`the tag ${t.tag} doesn't lead to a commit`); }
      if (objects.has(id)) continue; if (!told.has(id)) await near(id);
      // From the newest back to one that git has already, or as many as it asked for
      let line_ = [[id, 1]], reach = depth; const seen = new Set(), chain = [];
      if (!deepen && haves.size) { const todo = [id], back = new Set(); let meets = false; while (todo.length) { const c = todo.pop(); if (back.has(c)) continue; if (haves.has(c)) { meets = true; base.add(c); continue; } back.add(c); for (const p of told.get(c)?.parents ?? []) todo.push(p.sha); if (!told.has(c)) back.delete(c); } reach = meets && back.size <= MOST_COMMITS ? MOST_COMMITS : 1; }
      while (line_.length) { const next = []; for (const [c, k] of line_) { if (seen.has(c) || (haves.has(c) && !deepen)) continue; seen.add(c); if (!told.has(c)) await near(c); chain.push([c, k]); const { parents } = told.get(c); if (k < reach) for (const p of parents) next.push([p.sha, k + 1]); else if (parents.some((p) => !haves.has(p.sha) || deepen)) shallow.add(c); } line_ = next; }
      for (const [c] of chain) { const x = told.get(c), b = commitBody(c, x); if (!b) throw new No(`the commit ${c.slice(0, 7)} can't be put together from what GitHub tells a web page`); add(c, 'commit', b); }
    }
    for (const c of [...base].slice(0, 2)) await tree(told.get(c)?.tree.sha ?? (await near(c), told.get(c).tree.sha), c, false);
    for (const [c, [type]] of [...objects]) if (type === 'commit') await tree(told.get(c).tree.sha, c, true);
    for (const c of [...shallow]) if ([...told.get(c).parents].every((p) => objects.has(p.sha))) shallow.delete(c);
    await each([...files], async ([id, { path, commit }]) => {
      const raw = about.private ? null : await ask(`${RAW}${project}/${commit}/${path.split('/').map(encodeURIComponent).join('/')}`, { accept: '*/*' }); let b = raw?.ok ? new Uint8Array(await raw.arrayBuffer()) : undefined;
      if (!b || idOf('blob', b) !== id) { const r = await ask(`${url}/git/blobs/${id}`, { token, accept: 'application/vnd.github.raw+json' }); b = r.ok ? new Uint8Array(await r.arrayBuffer()) : undefined; }
      if (!b || idOf('blob', b) !== id) throw new No(`${path} came damaged`); add(id, 'blob', b);
    });
    const words = [`${shallow.size ? 'GitHub refuses web pages, so this comes through its API, with the newest commits only.' : ''}`, about.note].filter(Boolean).join(' '); if (about.note) { say?.(about.note); about.note = ''; }
    const p = pack([...objects.values()]), out = [...[...shallow].map((c) => line(`shallow ${c}`)), ...(deepen ? [FLUSH] : []), line('NAK\n')];
    if (words) out.push(line(join([Uint8Array.of(2), enc.encode(`${words}\n`)]))); for (let i = 0; i < p.length; i += 65515) out.push(line(join([Uint8Array.of(1), p.subarray(i, i + 65515)])));
    return { status: 200, headers: [['content-type', 'application/x-git-upload-pack-result'], ['cache-control', 'no-cache']], body: join([...out, FLUSH]) };
  }

  // Gives an answer, or undefined for what it isn't about. Fails with a reason in plain words
  return async function answer({ method, address, authorization, body }) {
    const [, project, what, service] = /^\/([\w.-]+\/[\w.-]+?)(?:\.git)?\/(info\/refs|git-upload-pack)(?:\?service=(git-[\w-]+))?$/.exec(address) ?? []; if (!project) return undefined;
    const token = tokenOf(authorization); try { if (what === 'info/refs') { if (method !== 'GET' || service !== 'git-upload-pack') return undefined; const key = `${project} ${token}`, was = lately.get(key); if (was && Date.now() - was.at < 10000) return was.answer; const answer = await refs(project, token); if (answer.status === 200) lately.set(key, { at: Date.now(), answer }); return answer; } return method === 'POST' ? await upload(project, token, body ?? new Uint8Array(0)) : undefined; } catch (e) { if (e.status === 401) return refuse(); throw e instanceof No ? new Error(`github.com refuses web pages, and its API didn't help: ${e.message}`) : e; }
  };
}
