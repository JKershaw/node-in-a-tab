// zlib: src/node_zlib.cc, step by step, over pako, which is zlib itself carried over to JavaScript
import { deflate, deflateInit2, deflateReset, deflateSetDictionary } from 'pako/lib/zlib/deflate.js';
import { inflate, inflateInit2, inflateReset, inflateSetDictionary } from 'pako/lib/zlib/inflate.js';
import ZStream from 'pako/lib/zlib/zstream.js';
import { brotliClasses } from './brotli.js';

const NONE = 0, DEFLATE = 1, INFLATE = 2, GZIP = 3, GUNZIP = 4, DEFLATERAW = 5, INFLATERAW = 6, UNZIP = 7;
const Z_FINISH = 4, Z_BLOCK = 5, Z_OK = 0, Z_STREAM_END = 1, Z_NEED_DICT = 2, Z_STREAM_ERROR = -2, Z_DATA_ERROR = -3, Z_BUF_ERROR = -5;
const NAMES = { 0: 'Z_OK', 1: 'Z_STREAM_END', 2: 'Z_NEED_DICT', '-1': 'Z_ERRNO', '-2': 'Z_STREAM_ERROR', '-3': 'Z_DATA_ERROR', '-4': 'Z_MEM_ERROR', '-5': 'Z_BUF_ERROR', '-6': 'Z_VERSION_ERROR' };
// configuration_table of deflate.c: [which function, max_lazy, good_length, nice_length, max_chain]. pako doesn't hand it out, and has no deflateParams
const LEVELS = [[0, 0, 0, 0, 0], [1, 4, 4, 8, 4], [1, 5, 4, 16, 8], [1, 6, 4, 32, 32], [2, 4, 4, 16, 16], [2, 16, 8, 32, 32], [2, 16, 8, 128, 128], [2, 32, 8, 128, 256], [2, 128, 32, 258, 1024], [2, 258, 32, 258, 4096]];
function deflateParams(strm, level, strategy) {
  const s = strm.state; if (level === -1) level = 6;
  if ((strategy !== s.strategy || LEVELS[s.level][0] !== LEVELS[level][0]) && s.last_flush !== -2) { const e = deflate(strm, Z_BLOCK); if (e === Z_STREAM_ERROR) return e; if (strm.avail_in || (s.strstart - s.block_start) + s.lookahead) return Z_BUF_ERROR; }
  if (s.level !== level) { if (s.level === 0 && s.matches) { s.head.fill(0); s.matches = 0; } s.level = level; [, s.max_lazy_match, s.good_match, s.nice_match, s.max_chain_length] = LEVELS[level]; }
  s.strategy = strategy; return Z_OK;
}
const TABLE = new Int32Array(256).map((_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? (n >>> 1) ^ 0xedb88320 : n >>> 1; return n; });
const crc32 = (b, c) => { c = ~c; for (let i = 0; i < b.length; i++) c = (c >>> 8) ^ TABLE[(c ^ b[i]) & 255]; return ~c >>> 0; };

export function zlibBinding(L) {
  const { bindings, data, AsyncWrap, noClass, u8 } = L, V = data.values.zlib;
  class Zlib extends AsyncWrap {
    #mode; #strm = new ZStream(); #ready = false; #err = 0; #flush = 0; #id = 0; #dict = null; #o = null; #result = null; #then = null; #busy = false; #closing = false; #closed = false; #complete = true; #emitted = false; #strict = false;
    constructor(mode) { super('ZLIB'); this.#mode = mode; }
    init(windowBits, level, memLevel, strategy, result, then, dictionary, strict) {
      const m = this.#mode; if (m === GZIP || m === GUNZIP) windowBits += 16; if (m === UNZIP) windowBits += 32; if (m === DEFLATERAW || m === INFLATERAW) windowBits *= -1;
      this.#o = { windowBits, level, memLevel, strategy }; this.#result = result; this.#then = then; this.#dict = dictionary ? u8(dictionary).slice() : null; this.#strict = !!strict;
    }
    #start() {
      if (this.#ready) return false; const { windowBits, level, memLevel, strategy } = this.#o, s = this.#strm;
      this.#err = [DEFLATE, GZIP, DEFLATERAW].includes(this.#mode) ? deflateInit2(s, level, 8, windowBits, memLevel, strategy) : inflateInit2(s, windowBits);
      if (this.#err !== Z_OK) { this.#dict = null; this.#mode = NONE; return true; } this.#setDictionary(); this.#ready = true; return true;
    }
    #setDictionary() {
      if (!this.#dict?.length) return undefined; this.#err = Z_OK;
      if (this.#mode === DEFLATE || this.#mode === DEFLATERAW) this.#err = deflateSetDictionary(this.#strm, this.#dict); else if (this.#mode === INFLATERAW) this.#err = inflateSetDictionary(this.#strm, this.#dict);
      return this.#err !== Z_OK ? this.#say('Failed to set dictionary') : undefined;
    }
    #say(message) { return [this.#strm.msg || message, this.#err, NAMES[this.#err] ?? 'Z_ERRNO']; }
    #work() {
      if (this.#start() && this.#err !== Z_OK) return; const s = this.#strm;
      switch (this.#mode) {
        case DEFLATE: case GZIP: case DEFLATERAW: { const before = s.avail_out; this.#err = deflate(s, this.#flush); if (before > s.avail_out) this.#emitted = true; if (this.#err === Z_STREAM_END) { this.#complete = true; this.#emitted = false; } else if (this.#err === Z_OK || this.#err === Z_BUF_ERROR) this.#complete = false; return; }
        case UNZIP: {
          let at = s.avail_in > 0 ? s.next_in : -1;
          if (this.#id === 0 && at >= 0) { if (s.input[at] === 0x1f) { this.#id = 1; at++; if (s.avail_in === 1) at = -1; } else { this.#mode = INFLATE; at = -1; } }
          if (this.#id === 1 && at >= 0) { if (s.input[at] === 0x8b) { this.#id = 2; this.#mode = GUNZIP; } else this.#mode = INFLATE; }
        }
      }
      this.#err = inflate(s, this.#flush);
      if (this.#mode !== INFLATERAW && this.#err === Z_NEED_DICT && this.#dict?.length) { this.#err = inflateSetDictionary(s, this.#dict); if (this.#err === Z_OK) this.#err = inflate(s, this.#flush); else if (this.#err === Z_DATA_ERROR) this.#err = Z_NEED_DICT; }
      while (s.avail_in > 0 && this.#mode === GUNZIP && this.#err === Z_STREAM_END && !this.#strict && s.input[s.next_in] !== 0) { this.#reset(); this.#err = inflate(s, this.#flush); }      // another member of the same archive, or rubbish behind it
    }
    #problem() {
      switch (this.#err) {
        case Z_OK: case Z_BUF_ERROR: return this.#strm.avail_out !== 0 && this.#flush === Z_FINISH ? this.#say('unexpected end of file') : undefined;
        case Z_STREAM_END: return undefined; case Z_NEED_DICT: return this.#say(this.#dict?.length ? 'Bad dictionary' : 'Missing dictionary'); default: return this.#say('Zlib error');
      }
    }
    #fail(e) { this.call('onerror', ...e); this.#busy = false; if (this.#closing) this.close(); }
    #give(flush, input, inOff, inLen, out, outOff, outLen) {
      const s = this.#strm; if (this.#busy || this.#closed) throw new Error('write after close'); if (input && inOff + inLen > input.length) throw L.error(RangeError, 'ERR_OUT_OF_RANGE', 'input buffer is out of bounds'); if (outOff + outLen > out.length) throw L.error(RangeError, 'ERR_OUT_OF_RANGE', 'output buffer is out of bounds');
      this.#busy = true; s.input = input ? u8(input) : new Uint8Array(0); s.next_in = input ? inOff : 0; s.avail_in = input ? inLen : 0; s.output = u8(out); s.next_out = outOff; s.avail_out = outLen; this.#flush = flush;
    }
    #tell() { this.#result[0] = this.#strm.avail_out; this.#result[1] = this.#strm.avail_in; }
    writeSync(...a) { this.#give(...a); this.#work(); const e = this.#problem(); if (e) return this.#fail(e); this.#tell(); this.#busy = false; }
    write(...a) { this.#give(...a); L.ref(); L.push(() => { L.unref(); this.#work(); const e = this.#problem(); if (e) return this.#fail(e); this.#tell(); this.#busy = false; L.hide(this, THEN, this.#then); this.call(THEN); if (this.#closing) this.close(); }); }
    params(level, strategy) { let e; if (this.#start() && this.#err !== Z_OK) e = this.#say('Failed to init stream before set parameters'); else { this.#err = Z_OK; if (this.#mode === DEFLATE || this.#mode === DEFLATERAW) this.#err = deflateParams(this.#strm, level, strategy); if (this.#err !== Z_OK && this.#err !== Z_BUF_ERROR) e = this.#say('Failed to set parameters'); } if (e) this.#fail(e); }
    #reset() {
      if (this.#mode === GZIP && !this.#complete && this.#emitted) return ['Cannot reset a gzip stream with an incomplete member; end the stream or start a new gzip compressor', Z_STREAM_ERROR, 'ERR_ZLIB_INCOMPLETE_FRAME'];
      if (this.#start() && this.#err !== Z_OK) return this.#say('Failed to init stream before reset'); this.#err = [DEFLATE, DEFLATERAW, GZIP].includes(this.#mode) ? deflateReset(this.#strm) : [INFLATE, INFLATERAW, GUNZIP].includes(this.#mode) ? inflateReset(this.#strm) : Z_OK;
      if (this.#err !== Z_OK) return this.#say('Failed to reset stream'); this.#complete = true; this.#emitted = false; return this.#setDictionary();
    }
    reset() { if (this.#busy) throw new Error('Cannot reset zlib stream while a write is in progress'); const e = this.#reset(); if (e) this.#fail(e); }
    close() { if (this.#busy) { this.#closing = true; return; } if (this.#closed) return; this.#closing = false; this.#closed = true; this.#strm = new ZStream(); this.gone(); }

  }
  const THEN = Symbol('then');
  const none = Object.fromEntries(['ZstdCompress', 'ZstdDecompress'].map((n) => [n, noClass(n, 'zlib with Zstandard')]));
  bindings.zlib = () => ({ ...V, Zlib, ...brotliClasses(L), ...none, crc32: (d, v) => crc32(typeof d === 'string' ? L.encode(d, 'utf8') : u8(d), v) });
}
