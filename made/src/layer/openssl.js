// OpenSSL, the version that Node 24.24.0 has, as WebAssembly (vendor/openssl), and how JavaScript speaks with it: its functions are
// called as they are, addresses are numbers, and what has to lie in its memory for a call is put there by `during` and taken away after.
// It is large, so it comes only when a program wants something that the few hashes in values.js don't do.
const enc = new TextEncoder(), dec = new TextDecoder();

export function openssl(L) {
  let X, bytes = null, cells = null; const { WebAssembly } = L.browser, S = {};
  const view = S.view = () => { const b = X.memory.buffer; if (bytes?.buffer !== b) { bytes = new Uint8Array(b); cells = new Uint32Array(b); } return bytes; };
  const word = S.word = (p) => { view(); return cells[p >> 2]; }, setWord = S.setWord = (p, v) => { view(); cells[p >> 2] = v; };
  // What the C library asks of the system: random numbers and the time. There are no files, no arguments and no variables
  const wasi = {
    random_get(p, n) { const b = view(); for (let i = 0; i < n; i += 65536) b.set(L.browser.crypto.getRandomValues(new Uint8Array(Math.min(65536, n - i))), p + i); return 0; },
    clock_time_get(id, precision, p) { new DataView(X.memory.buffer).setBigUint64(p, BigInt(Math.round((id === 0 ? Date.now() : L.browser.performance.now()) * 1e6)), true); return 0; },
    environ_sizes_get(a, b) { setWord(a, 0); setWord(b, 0); return 0; }, environ_get: () => 0, args_sizes_get(a, b) { setWord(a, 0); setWord(b, 0); return 0; }, args_get: () => 0,
    proc_exit(code) { throw new Error(`OpenSSL ended with ${code}`); }, fd_prestat_get: () => 8,
  };
  const start = () => {
    const m = new WebAssembly.Module(L.binary('openssl.wasm')), given = {}; for (const { module, name } of WebAssembly.Module.imports(m)) (given[module] ??= {})[name] = wasi[name] ?? (() => 52);      // ENOSYS
    X = new WebAssembly.Instance(m, given).exports; X._initialize?.(); X.OPENSSL_init_crypto(0n, 0);
    // Node writes the private keys of these two as their seed, if it is there
    during((a) => { const p = X.OSSL_PROVIDER_load(0, a.text('default')); for (const n of ['ml-kem', 'ml-dsa']) X.OSSL_PROVIDER_add_conf_parameter(p, a.text(`${n}.output_formats`), a.text('seed-only, priv-only')); });
    return X;
  };
  Object.defineProperty(S, 'X', { get: () => X ?? start() });
  const part = S.part = (b, from, to = b.length) => new Uint8Array(b.buffer, b.byteOffset + from, to - from);        // not subarray() or slice(), which a program can change
  const copyOf = S.copyOf = (p, n) => new Uint8Array(new Uint8Array(X.memory.buffer, p, n)), textAt = S.textAt = (p) => { if (!p) return undefined; const b = view(); let e = p; while (b[e]) e++; return dec.decode(b.slice(p, e)); };

  // A place for what one call needs. Everything in it is given back at the end
  const during = S.during = (f) => {
    void S.X; const held = [], room = (n) => { const p = X.malloc(Math.max(n, 1)); held.push(p); return p; };
    const a = { room, bytes(b) { const p = room(b.length); view().set(b, p); return p; }, text(s) { const b = enc.encode(s), p = room(b.length + 1); const v = view(); v.set(b, p); v[p + b.length] = 0; return p; }, cell(v = 0) { const p = room(8); setWord(p, v); setWord(p + 4, 0); return p; }, later(g) { held.push(g); return a; } };
    try { return f(a); } finally { for (const x of held.reverse()) if (typeof x === 'number') X.free(x); else x(); }
  };
  const gone = new FinalizationRegistry(([free, p]) => X[free](p));
  /** Something of OpenSSL that lives as long as the object: its address is `p` */
  S.own = (p, free, o = {}) => { o.p = p; gone.register(o, [free, p]); return o; };

  // What was written into a BIO
  S.written = (f) => { const { X } = S, bio = X.BIO_new(X.BIO_s_mem()); try { if (f(bio) === false) return undefined; return during((a) => { const at = a.cell(), n = X.BIO_ctrl(bio, 3, 0, at); return copyOf(word(at), n); }); } finally { X.BIO_free_all(bio); } };
  S.reading = (b, f) => during((a) => { const bio = S.X.BIO_new_mem_buf(a.bytes(b), b.length); try { return f(bio, a); } finally { X.BIO_free_all(bio); } });

  // ---- Errors: src/crypto/crypto_util.cc
  const LIBS = { 2: 'SYS', 3: 'BN', 4: 'RSA', 5: 'DH', 6: 'EVP', 7: 'BUF', 8: 'OBJ', 9: 'PEM', 10: 'DSA', 11: 'X509', 13: 'ASN1', 14: 'CONF', 15: 'CRYPTO', 16: 'EC', 20: 'SSL', 32: 'BIO', 33: 'PKCS7', 34: 'X509V3', 35: 'PKCS12', 36: 'RAND', 37: 'DSO', 38: 'ENGINE', 39: 'OCSP', 40: 'UI', 41: 'COMP', 42: 'ECDSA', 43: 'ECDH', 44: 'OSSL_STORE', 45: 'FIPS', 46: 'CMS', 47: 'TS', 48: 'HMAC', 50: 'CT', 51: 'ASYNC', 52: 'KDF', 53: 'SM2' };
  const say = S.say = (e) => during((a) => { const p = a.room(256); X.ERR_error_string_n(e, p, 256); return textAt(p); }), left = () => { const l = []; for (let e; (e = X.ERR_get_error());) l.push(say(e)); return l.reverse(); };
  S.reasonOf = (e) => [e >>> 23 & 255, e & 0x7fffff];
  /** ThrowCryptoError: an error of OpenSSL with what stands in its list, or `message` if there is none */
  S.error = (e, message) => {
    void S.X; const err = new Error(e || message === undefined ? say(e) : message), stack = left(); if (stack.length) err.opensslErrorStack = stack;
    if (e) { const lib = textAt(X.ERR_lib_error_string(e)), reason = textAt(X.ERR_reason_error_string(e)); if (lib) err.library = lib; if (reason) { err.reason = reason; const n = LIBS[e >>> 23 & 255]; err.code = `ERR_${n === 'SSL' ? 'SSL_' : `OSSL_${n ? `${n}_` : ''}`}${reason.replace(/ /g, '_').toUpperCase()}`; } }
    return err;
  };
  /** CryptoErrorStore: how a job says that it failed */
  S.failure = (text) => { void S.X; const l = left(); if (!l.length) return new Error(text); const err = new Error(l.pop()); if (l.length) err.opensslErrorStack = l; return err; };
  /** Each call of the library begins and ends with an empty list of errors */
  S.clean = (f) => { S.X.ERR_clear_error(); try { return f(S.X); } finally { X.ERR_clear_error(); } };

  // ---- Numbers without a limit
  S.number = (b, a) => { const p = S.X.BN_bin2bn(a.bytes(b), b.length, 0); a.later(() => X.BN_free(p)); return p; };
  S.numberFor = (b) => during((a) => S.X.BN_bin2bn(a.bytes(b), b.length, 0));       // for whoever takes it over
  S.sizeOf = (n) => (S.X.BN_num_bits(n) + 7) >> 3;
  S.bytesOf = (n, size = S.sizeOf(n)) => during((a) => { const p = a.room(size); X.BN_bn2binpad(n, p, size); return copyOf(p, size); });

  // ---- Parameters by name: { digest: 'sha256', key: bytes, iter: 3 }
  S.params = (o, a) => {
    const { X } = S, b = X.OSSL_PARAM_BLD_new(); a.later(() => X.OSSL_PARAM_BLD_free(b));
    for (const [k, v] of Object.entries(o)) { if (v === undefined) continue; const name = a.text(k); if (typeof v === 'string') X.OSSL_PARAM_BLD_push_utf8_string(b, name, a.text(v), 0); else if (typeof v === 'number') X.OSSL_PARAM_BLD_push_uint32(b, name, v); else if (v.size !== undefined) X.OSSL_PARAM_BLD_push_size_t(b, name, v.size); else if (v.utf8) X.OSSL_PARAM_BLD_push_utf8_string(b, name, a.bytes(v.utf8), v.utf8.length); else X.OSSL_PARAM_BLD_push_octet_string(b, name, a.bytes(v), v.length); }
    const p = X.OSSL_PARAM_BLD_to_param(b); a.later(() => X.OSSL_PARAM_free(p)); return p;
  };
  // ---- Hashes and ciphers by name: the old list first, which knows all the other names, and then what the provider has
  const digests = new Map(), ciphers = new Map(), known = (map, name, by, fetch) => { if (!map.has(name)) map.set(name, S.clean((X) => during((a) => { const n = a.text(name); return X[by](n) || X[fetch](0, n, 0); }))); return map.get(name); };
  S.digest = (name) => /\0/.test(name) ? 0 : known(digests, /^dss1$/i.test(name) ? 'sha1' : String(name), 'EVP_get_digestbyname', 'EVP_MD_fetch'); S.cipher = (name) => /\0|^null$/i.test(name) ? 0 : known(ciphers, String(name), 'EVP_get_cipherbyname', 'EVP_CIPHER_fetch');
  // Asks for ciphers and hashes that were examined for FIPS only. There are none here, and as with a Node that has none nothing works then
  S.fips = (on) => { S.X.EVP_default_properties_enable_fips(0, on ? 1 : 0); digests.clear(); ciphers.clear(); };
  return S;
}
