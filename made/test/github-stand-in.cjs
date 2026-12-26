// Stands in for api.github.com in the tests, over bare copies of projects (OWNER_NAME.git in FOLDER). It answers as the
// real one does as far as src/layer/github.js asks, and leaves out what the real one leaves out: the zone of a time.
const path = require('path'), { spawnSync } = require('child_process');
// `limit` is how many questions it still answers, as { left }
exports.standIn = (folder, seen = [], limit) => async (route) => {
  const u = new URL(route.request().url()), [, owner, name, rest = ''] = /^\/repos\/([^/]+)\/([^/]+)(?:\/(.*))?$/.exec(u.pathname) ?? []; seen.push(u.pathname + u.search);
  const git = (...a) => { const r = spawnSync('git', ['-C', path.join(folder, `${owner}_${name}.git`), ...a], { maxBuffer: 1 << 28 }); if (r.status !== 0) throw new Error(String(r.stderr)); return r.stdout; }, text = (...a) => git(...a).toString();
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'Authorization, Accept', 'access-control-expose-headers': 'X-RateLimit-Remaining, X-RateLimit-Reset, Link', ...(limit && { 'x-ratelimit-remaining': String(Math.max(0, limit.left - 1)), 'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 600) }) };
  if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
  if (limit && limit.left-- <= 0) return route.fulfill({ status: 403, headers: { ...cors, 'x-ratelimit-remaining': '0', 'content-type': 'application/json' }, body: '{"message":"API rate limit exceeded"}' });
  const json = (x, status = 200) => route.fulfill({ status, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify(x) }), utc = (s) => new Date(+s * 1000).toISOString().replace('.000', '');
  const parse = (id, type) => {
    const raw = text('cat-file', type, id), at = raw.indexOf('\n\n'), head = [], message = raw.slice(at + 2); for (const l of raw.slice(0, at).split('\n')) if (l[0] === ' ') head.at(-1)[1] += '\n' + l.slice(1); else head.push([l.slice(0, l.indexOf(' ')), l.slice(l.indexOf(' ') + 1)]);
    const get = (k) => head.find(([x]) => x === k)?.[1], who = (s) => { const m = /^(.*) <(.*)> (\d+) ([+-]\d+)$/.exec(s ?? ''); return m && { name: m[1], email: m[2], date: utc(m[3]) }; }, sig = get('gpgsig');
    return { head, get, who, message, verification: sig ? { verified: true, signature: sig, payload: raw.slice(0, at + 2).replace(/\ngpgsig [^]*?\n(?! )/, '\n') + message } : { verified: false, signature: null, payload: null } };
  };
  const commit = (id) => { const c = parse(id, 'commit'); return { sha: id, commit: { author: c.who(c.get('author')), committer: c.who(c.get('committer')), message: c.message.replace(/\n+$/, ''), tree: { sha: c.get('tree') }, verification: c.verification }, parents: c.head.filter(([k]) => k === 'parent').map(([, sha]) => ({ sha })) }; };
  const secret = name.startsWith('secret'), signed = /^Bearer good$/.test(route.request().headers?.().authorization ?? ''); if (secret && !signed) return json({ message: 'Not Found' }, 404);
  try {
    if (!rest) return json({ default_branch: text('symbolic-ref', '--short', 'HEAD').trim(), private: secret });
    let m; if ((m = /^git\/matching-refs\/(heads|tags)\/(.*)$/.exec(rest))) return json(+u.searchParams.get('page') > 1 ? [] : text('for-each-ref', '--format=%(refname) %(objectname) %(objecttype)', `refs/${m[1]}/${decodeURIComponent(m[2])}*`, `refs/${m[1]}/${decodeURIComponent(m[2])}*/**`).trim().split('\n').filter(Boolean).map((l) => { const [ref, sha, type] = l.split(' '); return { ref, object: { sha, type } }; }));
    if (rest === 'commits') return json(text('rev-list', `--max-count=${u.searchParams.get('per_page')}`, u.searchParams.get('sha')).trim().split('\n').map(commit));
    if ((m = /^git\/trees\/(\w+)$/.exec(rest))) return json({ sha: m[1], truncated: false, tree: text('ls-tree', '-r', '-t', '-z', m[1]).split('\0').filter(Boolean).map((l) => { const [, mode, type, sha, p] = /^(\d+) (\w+) (\w+)\t([^]*)$/.exec(l); return { path: p, mode, type, sha }; }) });
    if ((m = /^git\/tags\/(\w+)$/.exec(rest))) { const t = parse(m[1], 'tag'), body = t.message, i = body.indexOf('-----BEGIN PGP SIGNATURE-----'), raw = text('cat-file', 'tag', m[1]); return json({ sha: m[1], tag: t.get('tag'), message: body.replace(/\n$/, ''), tagger: t.who(t.get('tagger')), object: { sha: t.get('object'), type: t.get('type') }, verification: i < 0 ? { signature: null, payload: null } : { signature: body.slice(i), payload: raw.slice(0, raw.indexOf('-----BEGIN PGP')) } }); }
    if ((m = /^git\/blobs\/(\w+)$/.exec(rest))) return route.fulfill({ status: 200, headers: cors, body: git('cat-file', 'blob', m[1]) });
  } catch { return json({ message: 'Not Found' }, 404); }
  return json({ message: 'Not Found' }, 404);
};
