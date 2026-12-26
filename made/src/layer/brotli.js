// Brotli: BrotliEncoderContext and BrotliDecoderContext of src/node_zlib.cc, over Brotli itself as WebAssembly (vendor/brotli)
const DECODE = 8, FINISH = 2, ERROR = 0, MORE = 2, Z_BUF_ERROR = -5, PIECE = 65536, MOST = 64 << 20;

export function brotliClasses(L) {
  const { AsyncWrap, u8 } = L; let W, bytes = null, cells = null, box = 0;
  // Memory grows, and then the views of it have to be made again
  const view = () => { const b = W.memory.buffer; if (bytes?.buffer !== b) { bytes = new Uint8Array(b); cells = new Uint32Array(b); } return bytes; };
  function start() { if (W) return; const { Module, Instance } = L.browser.WebAssembly; W = new Instance(new Module(L.binary('brotli.wasm')), { env: { log2: Math.log2 } }).exports; box = W.malloc(PIECE * 2 + 16); }
  const copy = (b) => { const p = W.malloc(b.length); view().set(b, p); return p; };
  const freed = new FinalizationRegistry((drop) => { drop(); });

  class Brotli extends AsyncWrap {
    #decode; #state = 0; #prepared = 0; #dict = 0; #given = null; #params = []; #result; #then; #busy = false; #closing = false; #closed = false; #error = null; #last = 1; #key = {};
    constructor(mode) { super('ZLIB'); this.#decode = mode === DECODE; }
    init(params, result, then, dictionary) {
      if (dictionary !== undefined && !ArrayBuffer.isView(dictionary)) throw L.error(TypeError, 'ERR_INVALID_ARG_TYPE', 'dictionary must be an ArrayBufferView if provided');
      start(); this.#result = result; this.#then = then; this.#given = dictionary ? u8(dictionary).slice() : null; const failed = (e) => { this.call('onerror', ...e); throw L.error(Error, 'ERR_ZLIB_INITIALIZATION_FAILED', 'Initialization failed'); };
      const e = this.#begin(); if (e) failed(e);
      params.forEach((v, k) => { if (v === 0xffffffff) return; if (!this.#set(k, v)) failed(['Setting parameter failed', -1, 'ERR_BROTLI_PARAM_SET_FAILED']); this.#params.push([k, v]); });
    }
    #set(k, v) { return this.#decode ? W.BrotliDecoderSetParameter(this.#state, k, v) : W.BrotliEncoderSetParameter(this.#state, k, v); }
    #begin() {
      this.#free(); this.#error = null; this.#last = 1; this.#state = this.#decode ? W.BrotliDecoderCreateInstance(0, 0, 0) : W.BrotliEncoderCreateInstance(0, 0, 0);
      if (!this.#state) return ['Could not initialize Brotli instance', -1, 'ERR_ZLIB_INITIALIZATION_FAILED'];
      if (this.#given?.length) {
        this.#dict = copy(this.#given); let ok;
        if (this.#decode) ok = W.BrotliDecoderAttachDictionary(this.#state, 0, this.#given.length, this.#dict);
        else { this.#prepared = W.BrotliEncoderPrepareDictionary(0, this.#given.length, this.#dict, 11, 0, 0, 0); if (!this.#prepared) return ['Failed to prepare brotli dictionary', -1, 'ERR_ZLIB_DICTIONARY_LOAD_FAILED']; ok = W.BrotliEncoderAttachPreparedDictionary(this.#state, this.#prepared); }
        if (!ok) return ['Failed to attach brotli dictionary', -1, 'ERR_ZLIB_DICTIONARY_LOAD_FAILED'];
      }
      const { state, prepared, dict } = { state: this.#state, prepared: this.#prepared, dict: this.#dict }, decode = this.#decode; freed.register(this, () => drop(decode, state, prepared, dict), this.#key); return undefined;
    }
    #free() { if (!this.#state) return; freed.unregister(this.#key); drop(this.#decode, this.#state, this.#prepared, this.#dict); this.#state = this.#prepared = this.#dict = 0; }
    #w;
    #give(flush, input, inOff, inLen, out, outOff, outLen) {
      if (this.#busy || this.#closed) throw new Error('write after close'); if (input && inOff + inLen > input.length) throw L.error(RangeError, 'ERR_OUT_OF_RANGE', 'input buffer is out of bounds'); if (outOff + outLen > out.length) throw L.error(RangeError, 'ERR_OUT_OF_RANGE', 'output buffer is out of bounds');
      this.#busy = true; this.#w = { flush, input: input ? u8(input).subarray(inOff, inOff + inLen) : new Uint8Array(0), out: u8(out).subarray(outOff, outOff + outLen), given: 0, taken: 0 };
    }
    // The input goes in as one, because where it is cut changes the result. Only what is very large goes in pieces, and only the last of them carries the flush
    #work() {
      const size = Math.min(this.#w.input.length, MOST), a = size > PIECE ? W.malloc(size) : box; try { this.#run(a, Math.max(size, PIECE)); } finally { if (a !== box) W.free(a); }
    }
    #run(a, size) {
      const w = this.#w, b = box + PIECE, c = box + 2 * PIECE;
      for (;;) {
        const n = Math.min(size, w.input.length - w.given), room = Math.min(PIECE, w.out.length - w.taken), all = n === w.input.length - w.given;
        view().set(w.input.subarray(w.given, w.given + n), a); const k = c >> 2; cells[k] = n; cells[k + 1] = a; cells[k + 2] = room; cells[k + 3] = b;
        this.#last = this.#decode ? W.BrotliDecoderDecompressStream(this.#state, c, c + 4, c + 8, c + 12, 0) : W.BrotliEncoderCompressStream(this.#state, all ? w.flush : 0, c, c + 4, c + 8, c + 12, 0);
        view(); const got = room - cells[k + 2]; w.out.set(bytes.subarray(b, b + got), w.taken); w.taken += got; const used = n - cells[k]; w.given += used;
        if (this.#decode && this.#last === ERROR) { const code = W.BrotliDecoderGetErrorCode(this.#state); let p = W.BrotliDecoderErrorString(code), s = ''; while (bytes[p]) s += String.fromCharCode(bytes[p++]); this.#error = ['Decompression failed', code | 0, `ERR_${s}`]; return; }
        if (!this.#last) { this.#error = ['Compression failed', -1, 'ERR_BROTLI_COMPRESSION_FAILED']; return; }
        const full = w.taken === w.out.length, more = w.given < w.input.length;
        if (full || (this.#decode ? this.#last === 1 || (this.#last === MORE && !more) : !more && got < room) || (!used && !got)) return;
      }
    }
    #problem() { return this.#error ?? (this.#decode && this.#w.flush === FINISH && this.#last === MORE ? ['unexpected end of file', Z_BUF_ERROR, 'Z_BUF_ERROR'] : undefined); }
    #fail(e) { this.call('onerror', ...e); this.#busy = false; if (this.#closing) this.close(); }
    #tell() { this.#result[0] = this.#w.out.length - this.#w.taken; this.#result[1] = this.#w.input.length - this.#w.given; }
    writeSync(...a) { this.#give(...a); this.#work(); const e = this.#problem(); if (e) return this.#fail(e); this.#tell(); this.#busy = false; }
    write(...a) { this.#give(...a); L.ref(); L.push(() => { L.unref(); this.#work(); const e = this.#problem(); if (e) return this.#fail(e); this.#tell(); this.#busy = false; L.hide(this, THEN, this.#then); this.call(THEN); if (this.#closing) this.close(); }); }
    params() { /* as in Node, nothing yet */ }
    reset() { if (this.#busy) throw new Error('Cannot reset zlib stream while a write is in progress'); const e = this.#begin(); if (e) return this.#fail(e); for (const [k, v] of this.#params) this.#set(k, v); }
    close() { if (this.#busy) { this.#closing = true; return; } if (this.#closed) return; this.#closing = false; this.#closed = true; this.#free(); this.gone(); }
  }
  const drop = (decode, state, prepared, dict) => { if (decode) W.BrotliDecoderDestroyInstance(state); else { W.BrotliEncoderDestroyInstance(state); if (prepared) W.BrotliEncoderDestroyPreparedDictionary(prepared); } if (dict) W.free(dict); };
  const THEN = Symbol('then');
  return { BrotliEncoder: class BrotliEncoder extends Brotli {}, BrotliDecoder: class BrotliDecoder extends Brotli {} };
}
