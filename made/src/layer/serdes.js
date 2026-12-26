// v8.serialize and v8.deserialize: the format of V8's value-serializer.cc, version 15
export function serdesBinding(L) {
  const { bindings, u8 } = L, T = () => L.types, { TextDecoder } = L.browser, cloneError = (m) => new L.perContext.DOMException(m, 'DataCloneError');
  const VIEWS = { Int8Array: 'b', Uint8Array: 'B', Uint8ClampedArray: 'C', Int16Array: 'w', Uint16Array: 'W', Int32Array: 'd', Uint32Array: 'D', Float16Array: 'h', Float32Array: 'f', Float64Array: 'F', DataView: '?', BigInt64Array: 'q', BigUint64Array: 'Q' };
  const ERRORS = { EvalError: 'E', RangeError: 'R', ReferenceError: 'F', SyntaxError: 'S', TypeError: 'T', URIError: 'U' }, FLAGS = 'gimyusdv', bits = [1, 2, 4, 8, 16, 32, 128, 256];
  const code = (c) => c.charCodeAt(0), isIndex = (k) => /^(0|[1-9]\d*)$/.test(k) && +k < 4294967295;

  class Serializer {
    #b = new Uint8Array(256); #n = 0; #seen = new Map(); #hostViews = false; #moved = new Map();
    #room(k) { if (this.#n + k > this.#b.length) { const b = new Uint8Array(Math.max(this.#b.length * 2, this.#n + k)); b.set(this.#b.subarray(0, this.#n)); this.#b = b; } }
    #byte(x) { this.#room(1); this.#b[this.#n++] = x; } #tag(c) { this.#byte(code(c)); }
    #varint(v) { while (v >= 128) { this.#byte((v % 128) | 128); v = Math.floor(v / 128); } this.#byte(v); }
    #bytes(b) { this.#room(b.length); this.#b.set(b, this.#n); this.#n += b.length; }
    #double(v) { this.#bytes(new Uint8Array(new Float64Array([v]).buffer)); }
    #string(s) {
      let one = true; for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) > 255) { one = false; break; }
      if (one) { this.#tag('"'); this.#varint(s.length); this.#bytes(L.encode(s, 'latin1')); return; }
      const size = s.length * 2; let k = 1; for (let x = size; x >= 128; x = Math.floor(x / 128)) k++; if ((this.#n + 1 + k) & 1) this.#byte(0); this.#tag('c'); this.#varint(size); this.#bytes(L.encode(s, 'utf16le'));
    }
    #big(v) { const neg = v < 0n; if (neg) v = -v; const d = []; while (v) { d.push(Number(v & 255n)); v >>= 8n; } while (d.length % 8) d.push(0); this.#varint(d.length * 2 + (neg ? 1 : 0)); this.#bytes(Uint8Array.from(d)); }
    #value(v) {
      switch (typeof v) {
        case 'undefined': return this.#tag('_'); case 'boolean': return this.#tag(v ? 'T' : 'F'); case 'string': return this.#string(v); case 'bigint': this.#tag('Z'); return this.#big(v);
        case 'number': if (Number.isInteger(v) && v >= -1073741824 && v <= 1073741823 && !Object.is(v, -0)) { this.#tag('I'); return this.#varint((v < 0 ? -v * 2 - 1 : v * 2)); } this.#tag('N'); return this.#double(v);
        case 'symbol': case 'function': throw this.#fail(`${String(v)} could not be cloned.`);
      }
      if (v === null) return this.#tag('0'); const t = T(); if (t.isProxy(v)) throw this.#fail('#<Object> could not be cloned.');
      const view = ArrayBuffer.isView(v); if (view && !this.#hostViews && !this.#seen.has(v)) this.#value(v.buffer);      // the memory comes before the view of it
      if (this.#seen.has(v)) { this.#tag('^'); return this.#varint(this.#seen.get(v)); }
      this.#seen.set(v, this.#seen.size); this.#object(v, t, view);
    }
    #object(v, t, view) {
      if (view) { if (this.#hostViews) return this.#host(v); this.#tag('V'); this.#tag(VIEWS[Object.prototype.toString.call(v).slice(8, -1)]); this.#varint(v.byteOffset); this.#varint(v.byteLength); return this.#varint(0); }
      if (Array.isArray(v)) return this.#array(v);
      if (t.isDate(v)) { this.#tag('D'); return this.#double(Date.prototype.getTime.call(v)); }
      if (t.isBoxedPrimitive(v)) { const p = v.valueOf(); switch (typeof p) { case 'boolean': return this.#tag(p ? 'y' : 'x'); case 'number': this.#tag('n'); return this.#double(p); case 'bigint': this.#tag('z'); return this.#big(p); case 'string': this.#tag('s'); return this.#string(p); default: throw this.#fail('Object could not be cloned.'); } }
      if (t.isRegExp(v)) { this.#tag('R'); this.#string(v.source); return this.#varint([...FLAGS].reduce((n, f, i) => n | (v.flags.includes(f) ? bits[i] : 0), 0)); }
      if (t.isMap(v)) { const e = [...Map.prototype.entries.call(v)]; this.#tag(';'); for (const [k, x] of e) { this.#value(k); this.#value(x); } this.#tag(':'); return this.#varint(e.length * 2); }
      if (t.isSet(v)) { const e = [...Set.prototype.values.call(v)]; this.#tag("'"); for (const x of e) this.#value(x); this.#tag(','); return this.#varint(e.length); }
      if (t.isArrayBuffer(v)) { if (this.#moved.has(v)) { this.#tag('t'); return this.#varint(this.#moved.get(v)); } this.#tag('B'); this.#varint(v.byteLength); return this.#bytes(new Uint8Array(v)); }
      if (t.isSharedArrayBuffer(v)) { if (typeof this._getSharedArrayBufferId !== 'function') throw this.#fail('#<SharedArrayBuffer> could not be cloned.'); const id = this._getSharedArrayBufferId(v); this.#tag('u'); return this.#varint(id >>> 0); }
      if (t.isNativeError(v)) return this.#error(v);
      if (v instanceof L.AsyncWrap) return this.#host(v); if (t.isPromise(v) || t.isWeakMap(v) || t.isWeakSet(v) || t.isGeneratorObject(v)) throw this.#fail(`#<${v.constructor?.name ?? 'Object'}> could not be cloned.`);
      this.#tag('o'); const n = this.#properties(v, Object.keys(v)); this.#tag('{'); this.#varint(n);
    }
    #properties(v, keys) { let n = 0; for (const k of keys) { if (!Object.hasOwn(v, k)) continue; const x = v[k]; if (isIndex(k)) this.#value(+k); else this.#string(k); this.#value(x); n++; } return n; }
    #array(v) {
      const keys = Object.keys(v), size = v.length; let dense = true; for (let i = 0; i < size; i++) if (!(i in v)) { dense = false; break; }
      if (dense) { this.#tag('A'); this.#varint(size); for (let i = 0; i < size; i++) { if (i in v) this.#value(v[i]); else this.#tag('-'); } const n = this.#properties(v, keys.slice(size)); this.#tag('$'); this.#varint(n); this.#varint(size); } else { this.#tag('a'); this.#varint(size); const n = this.#properties(v, keys); this.#tag('@'); this.#varint(n); this.#varint(size); }
    }
    #error(v) { this.#tag('r'); const own = (k) => Object.getOwnPropertyDescriptor(v, k), t = ERRORS[v.name]; if (t) this.#tag(t); const m = own('message'); if (m && 'value' in m) { this.#tag('m'); this.#string(String(m.value)); } const c = own('cause'); if (c && 'value' in c) { this.#tag('c'); this.#value(c.value); } if (typeof v.stack === 'string') { this.#tag('s'); this.#string(v.stack); } this.#tag('.'); }
    #host(v) { if (typeof this._writeHostObject !== 'function') throw this.#fail(`#<${v.constructor?.name ?? 'Object'}> could not be cloned.`); this.#tag('\\'); this._writeHostObject(v); }
    #fail(m) { return typeof this._getDataCloneError === 'function' ? new this._getDataCloneError(m) : cloneError(m); }
    writeHeader() { this.#byte(255); this.#byte(15); } writeValue(v) { this.#value(v); return true; }
    releaseBuffer() { const b = L.toBuffer(this.#b.slice(0, this.#n)); this.#n = 0; this.#seen.clear(); return b; }
    transferArrayBuffer(id, b) { this.#moved.set(b, id >>> 0); } writeUint32(v) { this.#varint(v >>> 0); } writeUint64(hi, lo) { this.#varint2(BigInt(hi >>> 0) << 32n | BigInt(lo >>> 0)); }
    #varint2(v) { while (v >= 128n) { this.#byte(Number(v & 127n) | 128); v >>= 7n; } this.#byte(Number(v)); }
    writeDouble(v) { this.#double(+v); } writeRawBytes(b) { if (!ArrayBuffer.isView(b) && !T().isAnyArrayBuffer(b)) throw L.error(TypeError, 'ERR_INVALID_ARG_TYPE', 'source must be a TypedArray or a DataView'); this.#bytes(u8(b)); } _setTreatArrayBufferViewsAsHostObjects(x) { this.#hostViews = !!x; }
  }

  const bad = () => new Error('Unable to deserialize cloned data.');
  class Deserializer {
    #b; #at = 0; #end; #version = 0; #seen = []; #moved = new Map();
    constructor(b) { if (!ArrayBuffer.isView(b)) throw L.error(TypeError, 'ERR_INVALID_ARG_TYPE', 'buffer must be a TypedArray or a DataView'); this.buffer = b; this.#b = u8(b); this.#end = this.#b.length; }
    #byte() { if (this.#at >= this.#end) throw bad(); return this.#b[this.#at++]; }
    #varint() { let v = 0, m = 1; for (;;) { const x = this.#byte(); v += (x & 127) * m; if (x < 128) return v; m *= 128; } }
    #take(n) { if (this.#at + n > this.#end) throw bad(); const b = this.#b.slice(this.#at, this.#at + n); this.#at += n; return b; }
    #double() { return new Float64Array(this.#take(8).buffer)[0]; }
    #tag() { let c; do c = this.#byte(); while (c === 0); return String.fromCharCode(c); } #peek() { let i = this.#at; while (i < this.#end && this.#b[i] === 0) i++; return i < this.#end ? String.fromCharCode(this.#b[i]) : ''; }
    #add(o) { this.#seen.push(o); return o; }
    #text(t) { const n = this.#varint(), b = this.#take(n); return t === '"' ? L.toBuffer(b).latin1Slice() : t === 'c' ? L.toBuffer(b).ucs2Slice() : new TextDecoder().decode(b); }
    #string() { const t = this.#tag(); if (!'"cS'.includes(t)) throw bad(); return this.#text(t); }
    #big() { const f = this.#varint(), b = this.#take(f >> 1); let v = 0n; for (let i = b.length - 1; i >= 0; i--) v = v << 8n | BigInt(b[i]); return f & 1 ? -v : v; }
    #object() { const v = this.#one(); if (this.#peek() === 'V' && T().isAnyArrayBuffer(v)) { this.#tag(); return this.#view(v); } return v; }
    #view(buffer) { const k = this.#tag(), off = this.#varint(), len = this.#varint(); if (this.#version >= 14) this.#varint(); const C = globalThis[Object.keys(VIEWS).find((n) => VIEWS[n] === k)]; if (!C || off + len > buffer.byteLength) throw bad(); return this.#add(new C(buffer, off, len / (C.BYTES_PER_ELEMENT ?? 1))); }
    #fill(o, stop) { let n = 0; while (this.#peek() !== stop) { const k = this.#object(); if (typeof k !== 'string' && typeof k !== 'number') throw bad(); Object.defineProperty(o, k, { __proto__: null, value: this.#object(), writable: true, enumerable: true, configurable: true }); n++; } this.#tag(); return n; }
    #one() {
      const t = this.#tag();
      switch (t) {
        case '_': return undefined; case '0': return null; case 'T': return true; case 'F': return false; case 'I': { const v = this.#varint(); return v % 2 ? -(v + 1) / 2 : v / 2; } case 'U': return this.#varint(); case 'N': return this.#double(); case 'Z': return this.#big(); case '"': case 'c': case 'S': return this.#text(t);
        case '^': { const i = this.#varint(); if (i >= this.#seen.length) throw bad(); const o = this.#seen[i]; return o; }
        case 'o': { const o = this.#add({}), n = this.#fill(o, '{'); if (this.#varint() !== n) throw bad(); return o; }
        case 'a': { const n = this.#varint(), o = this.#add([]); o.length = n; const k = this.#fill(o, '@'); if (this.#varint() !== k || this.#varint() !== n) throw bad(); return o; }
        case 'A': { const n = this.#varint(); if (n > this.#end - this.#at) throw bad(); const o = this.#add(new Array(n)); for (let i = 0; i < n; i++) { if (this.#peek() === '-') { this.#tag(); continue; } o[i] = this.#object(); } const k = this.#fill(o, '$'); if (this.#varint() !== k || this.#varint() !== n) throw bad(); return o; }
        case 'D': return this.#add(new Date(this.#double())); case 'y': return this.#add(Object(true)); case 'x': return this.#add(Object(false)); case 'n': return this.#add(Object(this.#double())); case 'z': return this.#add(Object(this.#big())); case 's': return this.#add(Object(this.#string()));
        case 'R': { const s = this.#string(), f = this.#varint(); return this.#add(new RegExp(s, [...FLAGS].filter((_, i) => f & bits[i]).join(''))); }
        case ';': { const m = this.#add(new Map()); let n = 0; while (this.#peek() !== ':') { const k = this.#object(); m.set(k, this.#object()); n += 2; } this.#tag(); if (this.#varint() !== n) throw bad(); return m; }
        case "'": { const m = this.#add(new Set()); let n = 0; while (this.#peek() !== ',') { m.add(this.#object()); n++; } this.#tag(); if (this.#varint() !== n) throw bad(); return m; }
        case 'B': return this.#add(this.#take(this.#varint()).buffer); case 't': { const b = this.#moved.get(this.#varint()); if (!b) throw bad(); return this.#add(b); } case 'u': { const id = this.#varint(), b = this._getSharedArrayBuffer ? this._getSharedArrayBuffer(id) : this.#moved.get(id); if (!b) throw bad(); return this.#add(b); }
        case 'r': { let C = Error, message, stack, cause, has = false; const at = this.#seen.length; this.#seen.push(undefined); for (;;) { const k = this.#tag(); if (k === '.') break; if (k === 'm') message = this.#string(); else if (k === 's') stack = this.#string(); else if (k === 'c') { cause = this.#object(); has = true; } else C = globalThis[Object.keys(ERRORS).find((n) => ERRORS[n] === k)] ?? Error; } const e = has ? new C(message, { cause }) : new C(message); if (stack !== undefined) L.hide(e, 'stack', stack); return this.#seen[at] = e; }
        case '\\': { if (typeof this._readHostObject !== 'function') throw bad(); const at = this.#seen.length; this.#seen.push(undefined); const o = this._readHostObject(); if (o === null || typeof o !== 'object') throw new TypeError('readHostObject must return an object'); return this.#seen[at] = o; }
        default: throw bad();
      }
    }
    readHeader() { if (this.#b[this.#at] === 255) { this.#at++; this.#version = this.#varint(); if (this.#version > 15) throw new Error('Unable to deserialize cloned data due to invalid or unsupported version.'); } return true; }
    readValue() { return this.#object(); } getWireFormatVersion() { return this.#version; } transferArrayBuffer(id, b) { this.#moved.set(id >>> 0, b); }
    readUint32() { if (this.#at >= this.#end) throw new Error('ReadUint32() failed'); return this.#varint() >>> 0; } readUint64() { let v = 0n, s = 0n; for (;;) { if (this.#at >= this.#end) throw new Error('ReadUint64() failed'); const x = this.#byte(); v |= BigInt(x & 127) << s; if (x < 128) break; s += 7n; } return [Number(v >> 32n & 0xffffffffn), Number(v & 0xffffffffn)]; } readDouble() { if (this.#at + 8 > this.#end) throw new Error('ReadDouble() failed'); return this.#double(); }
    _readRawBytes(n) { if (this.#at + n > this.#end) throw new Error('ReadRawBytes() failed'); const at = this.#at; this.#at += n; return at; }
  }
  bindings.serdes = () => ({ Serializer, Deserializer });

  // Messages between programs with `serialization: 'advanced'`: node_ipc_serdes.cc. Views are written by themselves, not with all their memory
  const KINDS = ['Int8Array', 'Uint8Array', 'Uint8ClampedArray', 'Int16Array', 'Uint16Array', 'Int32Array', 'Uint32Array', 'Float32Array', 'Float64Array', 'DataView', 'Buffer', 'BigInt64Array', 'BigUint64Array', 'Float16Array'];
  class Writer extends Serializer {
    constructor(Buffer) { super(); this.Buffer = Buffer; this._setTreatArrayBufferViewsAsHostObjects(true); }
    _getDataCloneError = Error;
    _writeHostObject(o) { if (!ArrayBuffer.isView(o)) { this.writeUint32(1); return this.writeValue({ ...o }); } this.writeUint32(0); this.writeUint32(o.constructor === this.Buffer ? 10 : KINDS.indexOf(Object.prototype.toString.call(o).slice(8, -1))); this.writeUint32(o.byteLength); this.writeRawBytes(o); }
  }
  class Reader extends Deserializer {
    _readHostObject() {
      const tag = this.readUint32(); if (tag === 1) return this.readValue(); if (tag !== 0) throw L.error(Error, 'ERR_INVALID_STATE', 'Invalid host object tag');
      const kind = this.readUint32(), n = this.readUint32(), at = this._readRawBytes(n), b = u8(this.buffer).slice(at, at + n); if (kind === 10) return L.toBuffer(b); const C = globalThis[KINDS[kind]]; if (!C) throw L.error(Error, 'ERR_INVALID_STATE', 'Invalid host object type index'); return new C(b.buffer, 0, n / (C.BYTES_PER_ELEMENT ?? 1));
    }
  }
  bindings.ipc_serdes = () => ({
    serialize(v, Buffer) { const w = new Writer(Buffer); w.writeRawBytes(new Uint8Array(4)); w.writeHeader(); w.writeValue(v); const b = w.releaseBuffer(); new DataView(b.buffer, b.byteOffset).setUint32(0, b.length - 4); return b; },
    deserialize(b) { const r = new Reader(b); r.readHeader(); return r.readValue(); },
  });
}
