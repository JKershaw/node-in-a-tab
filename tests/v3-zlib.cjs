'use strict';
const { test, js } = require('./lib.cjs');
const v = 3;

test('zlib', { v }, async t => {
  await t.json(js`const z = require('zlib'), text = 'to be or not to be '.repeat(5000), r = {}; r.known = z.gunzipSync(Buffer.from('H4sIAAAAAAACA8tIzcnJVyjPL8pJAQCFEUoNCwAAAA==', 'base64')).toString();
r.round = ['gzip', 'deflate', 'deflateRaw'].map((n, i) => z[['gunzip', 'inflate', 'inflateRaw'][i] + 'Sync'](z[n + 'Sync'](text)).toString() === text); r.small = z.gzipSync(text).length < 2000;
try { z.gunzipSync(Buffer.from('not zipped')) } catch (e) { r.err = [e.code, e.message] }
const d = z.createDeflateRaw(), parts = []; d.on('data', x => parts.push(x)); d.write('first'); d.flush(z.constants.Z_SYNC_FLUSH, () => { const b = Buffer.concat(parts); r.tail = b.subarray(-4).toString('hex'); r.sofar = z.inflateRawSync(b, { finishFlush: z.constants.Z_SYNC_FLUSH }).toString(); d.end('second'); d.on('end', () => { r.all = z.inflateRawSync(Buffer.concat(parts)).toString(); console.log(JSON.stringify(r)) }) })`,
    { known: 'hello world', round: [true, true, true], small: true, err: ['Z_DATA_ERROR', 'incorrect header check'], tail: '0000ffff', sofar: 'first', all: 'firstsecond' }, 'zlib');
});
test('zlib-flushes', { v }, async t => {
  await t.json(js`const z = require('zlib'), K = z.constants, r = {}; const text = i => ('piece ' + i + ' ').repeat(300); const wait = (d, k) => new Promise(f => d.flush(k, f)); (async () => { for (const k of ['Z_PARTIAL_FLUSH', 'Z_SYNC_FLUSH', 'Z_FULL_FLUSH']) { const d = z.createDeflateRaw(), got = []; d.on('data', x => got.push(x)); let ok = true, sum = ''; for (let i = 0; i < 4; i++) { sum += text(i); d.write(text(i)); await wait(d, K[k]); ok &&= z.inflateRawSync(Buffer.concat(got), { finishFlush: K.Z_SYNC_FLUSH }).toString() === sum } r[k] = ok; const at = Buffer.concat(got).length; if (k === 'Z_FULL_FLUSH') { d.end('alone'); await new Promise(f => d.on('end', f)); r.fresh = z.inflateRawSync(Buffer.concat(got).subarray(at)).toString() } }
const g = z.createGunzip(), whole = z.gzipSync(text(9)); let o = ''; g.on('data', d => o += d); for (const b of whole) g.write(Buffer.from([b])); g.end(); await new Promise(f => g.on('end', f)); r.bytes = o === text(9); r.two = z.gunzipSync(Buffer.concat([z.gzipSync('a'), z.gzipSync('b')])).toString(); r.cut = await new Promise(f => z.gunzip(whole.subarray(0, 20), e => f(e?.code))); r.crc = z.crc32('hello'); console.log(JSON.stringify(r)) })()`,
    { Z_PARTIAL_FLUSH: true, Z_SYNC_FLUSH: true, Z_FULL_FLUSH: true, fresh: 'alone', bytes: true, two: 'ab', cut: 'Z_BUF_ERROR', crc: 907060870 }, 'what has come out of zlib after each kind of flush');
});
test('zlib-in-a-stream', { v }, async t => { await t.prints(`const s = require('stream/promises'), z = require('zlib'), fs = require('fs'); (async () => { fs.writeFileSync('big', Buffer.alloc(3e6, 'abc\\n')); await s.pipeline(fs.createReadStream('big'), z.createGzip(), fs.createWriteStream('big.gz')); await s.pipeline(fs.createReadStream('big.gz'), z.createGunzip(), fs.createWriteStream('copy')); console.log(fs.statSync('big.gz').size < 30000, fs.readFileSync('big').equals(fs.readFileSync('copy'))) })()`, 'true true\n', 'a file through gzip and back'); });
