// crypto: what Node's C++ in src/crypto does with OpenSSL, over the same OpenSSL (openssl.js). Hashes that nearly every program uses,
// and random numbers, stay in JavaScript (values.js), so that npm and git don't have to wait for it.
import { turboshake128, turboshake256 } from '@noble/hashes/sha3-addons';
import { openssl } from './openssl.js';

const MESSAGES = {
  INCOMPATIBLE_KEY_OPTIONS: [Error, 'The selected key encoding is incompatible with the key type'], INVALID_AUTH_TAG: [TypeError, 'Invalid authentication tag'], INVALID_COUNTER: [TypeError, 'Invalid counter'], INVALID_CURVE: [TypeError, 'Invalid EC curve name'], INVALID_DIGEST: [TypeError, 'Invalid digest'],
  INVALID_IV: [TypeError, 'Invalid initialization vector'], INVALID_JWK: [TypeError, 'Invalid JWK format'], INVALID_KEYLEN: [RangeError, 'Invalid key length'], INVALID_KEYPAIR: [RangeError, 'Invalid key pair'], INVALID_KEYTYPE: [RangeError, 'Invalid key type'], INVALID_MAC: [TypeError], INVALID_MESSAGELEN: [RangeError, 'Invalid message length'],
  INVALID_SCRYPT_PARAMS: [RangeError, 'Invalid scrypt params'], INVALID_STATE: [Error, 'Invalid state'], INVALID_TAG_LENGTH: [RangeError, 'Invalid taglength'], JWK_UNSUPPORTED_CURVE: [Error], JWK_UNSUPPORTED_KEY_TYPE: [Error, 'Unsupported JWK Key Type.'], OPERATION_FAILED: [Error, 'Operation failed'], UNKNOWN_CIPHER: [Error, 'Unknown cipher'], UNKNOWN_DH_GROUP: [Error, 'Unknown DH group'], UNSUPPORTED_OPERATION: [Error, 'Unsupported crypto operation'],
};
const SECRET = 0, PUBLIC = 1, PRIVATE = 2, PKCS1_PADDING = 1, PSS_PADDING = 6, GROUPS = { modp1: 'BN_get_rfc2409_prime_768', modp2: 'BN_get_rfc2409_prime_1024', modp5: 'BN_get_rfc3526_prime_1536', modp14: 'BN_get_rfc3526_prime_2048', modp15: 'BN_get_rfc3526_prime_3072', modp16: 'BN_get_rfc3526_prime_4096', modp17: 'BN_get_rfc3526_prime_6144', modp18: 'BN_get_rfc3526_prime_8192' };
// Kinds of keys. `name` is that of a JWK, in small letters that of Node. raw: how it can be given as bytes, seed: how many its seed has
const KINDS = [['rsa', 'RSA'], ['rsa-pss', 'RSA-PSS'], ['dsa', 'DSA'], ['dh', 'DH'], ['ec', 'EC'], ...['Ed25519', 'Ed448', 'X25519', 'X448'].map((n) => [n.toLowerCase(), n, { okp: true, raw: true, once: n[0] === 'E', context: n === 'Ed448' }]),
  ...['44', '65', '87'].map((n) => [`ml-dsa-${n}`, `ML-DSA-${n}`, { pqc: true, seed: 32, once: true, context: true }]), ...['512', '768', '1024'].map((n) => [`ml-kem-${n}`, `ML-KEM-${n}`, { pqc: true, seed: 64 }]),
  ...['SHA2', 'SHAKE'].flatMap((h) => ['128', '192', '256'].flatMap((n) => ['s', 'f'].map((k) => [`slh-dsa-${h}-${n}${k}`.toLowerCase(), `SLH-DSA-${h}-${n}${k}`, { pqc: true, raw: true, once: true, context: true }])))].map(([type, name, more]) => ({ type, name, ...more }));

export function cryptoBindings(L, { input, give, random, js }) {
  const S = openssl(L), { AsyncWrap, ReqWrap, u8, data } = L, V = data.values.crypto, { during, own, word, setWord, copyOf, textAt, clean, written, reading } = S;
  const no = (code, text) => { const [Type, usual] = MESSAGES[code]; return L.error(Type, `ERR_CRYPTO_${code}`, text ?? usual); }, invalid = (text) => L.error(TypeError, 'ERR_INVALID_ARG_VALUE', text), range = (text) => L.error(RangeError, 'ERR_OUT_OF_RANGE', text);
  const buffer = (b) => L.toBuffer(b), arrayBuffer = (b) => b.buffer.byteLength === b.length ? b.buffer : new Uint8Array(b).buffer, isBytes = (x) => ArrayBuffer.isView(x) || x instanceof ArrayBuffer || x instanceof SharedArrayBuffer, view = L.pure;
  const same = (a, b) => { let d = a.length ^ b.length; for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i]; return d === 0; }, from64 = (s) => u8(L.encode(s, 'base64')), to64 = (b) => buffer(b).toString('base64url'), text = (b) => L.browser.decode(b);
  const digestOf = (name, what = 'Invalid digest') => { const d = S.digest(name); if (!d) throw no('INVALID_DIGEST', `${what}: ${name}`); return d; };

  // ---- Keys. An asymmetric one is { p, kind }: the address of an EVP_PKEY
  const kindOf = (p) => during((a) => KINDS.find(({ name }) => S.X.EVP_PKEY_is_a(p, a.text(name)))), pkey = (p) => { const k = own(p, 'EVP_PKEY_free'); k.kind = kindOf(p); return k; };
  const isRsa = (k) => k.kind?.type === 'rsa' || k.kind?.type === 'rsa-pss';
  const needPass = () => L.error(TypeError, 'ERR_MISSING_PASSPHRASE', 'Passphrase required for encrypted key');
  const passOf = (pass, a) => { if (!pass) return [S.X.niat_pass(1), 0]; const u = a.cell(a.bytes(pass)); setWord(u + 4, pass.length); return [S.X.niat_pass(1), u]; };
  // Where the contents of an ASN.1 SEQUENCE begin
  const inside = (b) => { if (b.length < 2 || b[0] !== 0x30) return -1; let at = 2; if (b[1] & 0x80) at += b[1] & 0x7f; return at <= b.length ? at : -1; };
  const DER = V.kKeyFormatDER, PEM = V.kKeyFormatPEM, JWK = V.kKeyFormatJWK, RAWS = [V.kKeyFormatRawPublic, V.kKeyFormatRawPrivate, V.kKeyFormatRawSeed];

  function parsePrivate({ format, type, pass }, b) {
    const p = clean((X) => {
      const p = reading(b, (bio, a) => {
        const [cb, u] = passOf(pass, a); if (format === PEM) return X.PEM_read_bio_PrivateKey(bio, 0, cb, u);
        const plain = (id) => X.d2i_PrivateKey(id, 0, a.cell(a.bytes(b)), b.length);
        if (type === V.kKeyEncodingPKCS1) return plain(6); if (type === V.kKeyEncodingSEC1) return plain(408);
        const at = inside(b); if (at >= 0 && b[at] !== 2) return X.d2i_PKCS8PrivateKey_bio(bio, 0, cb, u);
        const info = X.d2i_PKCS8_PRIV_KEY_INFO_bio(bio, 0); if (!info) return 0; try { return X.EVP_PKCS82PKEY(info); } finally { X.PKCS8_PRIV_KEY_INFO_free(info); }
      });
      const e = X.ERR_peek_error(); if (!e && p) return p; if (p) X.EVP_PKEY_free(p);
      const [lib, reason] = S.reasonOf(e); if (lib === 9 && reason === 104 && !pass) throw needPass(); X.ERR_get_error(); throw S.error(e, 'Failed to read private key');
    });
    return new Key(PRIVATE, pkey(p));
  }
  // undefined: it is no public key in PEM
  function parsePublicPem(b) {
    return clean((X) => reading(b, (_, a) => {
      for (const [name, make] of [['PUBLIC KEY', (at, n) => X.d2i_PUBKEY(0, at, n)], ['RSA PUBLIC KEY', (at, n) => X.d2i_PublicKey(6, 0, at, n)], ['CERTIFICATE', (at, n) => { const c = X.d2i_X509(0, at, n); if (!c) return 0; try { return X.X509_get_pubkey(c); } finally { X.X509_free(c); } }]]) {
        const bio = X.BIO_new_mem_buf(a.bytes(b), b.length), der = a.cell(), n = a.cell(); let got; try { got = X.PEM_bytes_read_bio(der, n, 0, a.text(name), bio, 0, 0) === 1; } finally { X.BIO_free_all(bio); } X.ERR_clear_error(); if (!got) continue;
        const at = word(der), p = make(a.cell(at), word(n)); X.CRYPTO_free(at, 0, 0); if (p) return new Key(PUBLIC, pkey(p)); throw S.error(X.ERR_get_error(), 'Failed to read asymmetric key');
      }
      return undefined;
    }));
  }
  function parsePublicDer(type, b) { const p = clean((X) => during((a) => { const at = a.cell(a.bytes(b)), p = type === V.kKeyEncodingPKCS1 ? X.d2i_PublicKey(6, 0, at, b.length) : X.d2i_PUBKEY(0, at, b.length); if (!p) throw S.error(X.ERR_get_error(), 'Failed to read asymmetric key'); return p; })); return new Key(PUBLIC, pkey(p)); }

  // A key as bytes, or as a JWK
  const curveId = (name) => during((a) => { const n = a.text(name); return S.X.EC_curve_nist2nid(n) || S.X.OBJ_sn2nid(n); });
  const fromEc = (make, wrong) => clean((X) => { const ec = make(X); if (!ec) throw wrong(); const p = X.EVP_PKEY_new(); const ok = X.EVP_PKEY_set1_EC_KEY(p, ec); X.EC_KEY_free(ec); if (!ok) { X.EVP_PKEY_free(p); throw wrong(); } return p; });
  const fromSeed = (kind, seed) => clean((X) => during((a) => { const ctx = X.EVP_PKEY_CTX_new_from_name(0, a.text(kind.name), 0); try { const out = a.cell(); return X.EVP_PKEY_keygen_init(ctx) > 0 && X.EVP_PKEY_CTX_set_params(ctx, S.params({ seed }, a)) > 0 && X.EVP_PKEY_keygen(ctx, out) > 0 ? word(out) : 0; } finally { X.EVP_PKEY_CTX_free(ctx); } }));
  const fromBytes = (kind, b, secret) => clean((X) => during((a) => X[secret ? 'EVP_PKEY_new_raw_private_key_ex' : 'EVP_PKEY_new_raw_public_key_ex'](0, a.text(kind.name), 0, a.bytes(b), b.length)));
  function importRaw(b, format, typeName, curve) {
    const kind = KINDS.find((k) => k.type === typeName), type = format === V.kKeyFormatRawPublic ? PUBLIC : PRIVATE, wrong = () => invalid('Invalid key data'); if (!kind) throw invalid(`Invalid asymmetricKeyType: ${typeName.split('\0')[0]}`);
    if (!(kind.type === 'ec' || kind.raw || kind.seed) || !(type === PUBLIC || format === (kind.seed ? V.kKeyFormatRawSeed : V.kKeyFormatRawPrivate))) throw no('INCOMPATIBLE_KEY_OPTIONS');
    if (kind.type !== 'ec') { const p = type === PUBLIC ? fromBytes(kind, b, false) : kind.seed ? b.length === kind.seed && fromSeed(kind, b) : fromBytes(kind, b, true); if (!p) throw wrong(); return new Key(type, pkey(p)); }
    const nid = curveId(curve); if (!nid) throw no('INVALID_CURVE');
    return new Key(type, pkey(fromEc((X) => during((a) => {
      const ec = X.EC_KEY_new_by_curve_name(nid); if (!ec) return 0; const group = X.EC_KEY_get0_group(ec), point = X.EC_POINT_new(group); a.later(() => X.EC_POINT_free(point)); let ok;
      if (type === PUBLIC) ok = X.EC_POINT_oct2point(group, point, a.bytes(b), b.length, 0) && X.EC_KEY_set_public_key(ec, point);
      else { const order = X.BN_new(); a.later(() => X.BN_free(order)); X.EC_GROUP_get_order(group, order, 0); const d = S.number(b, a); ok = b.length === S.sizeOf(order) && X.EC_KEY_set_private_key(ec, d) && X.EC_POINT_mul(group, point, d, 0, 0, 0) && X.EC_KEY_set_public_key(ec, point); }
      if (ok) return ec; X.EC_KEY_free(ec); return 0;
    }), wrong)));
  }
  function importJwk(jwk) {
    const { kty } = jwk; if (typeof kty !== 'string') throw no('INVALID_JWK');
    if (kty === 'RSA') {
      const wrong = () => no('INVALID_JWK', 'Invalid JWK RSA key'), { n, e, d, oth } = jwk; if (typeof n !== 'string' || typeof e !== 'string' || (d !== undefined && typeof d !== 'string') || (d === undefined && oth !== undefined)) throw wrong();
      const l = d === undefined ? [] : [jwk.p, jwk.q, jwk.dp, jwk.dq, jwk.qi]; if (l.some((x) => typeof x !== 'string')) throw wrong(); const num = (s) => S.numberFor(from64(s));
      if (oth !== undefined && (!Array.isArray(oth) || !oth.length || oth.length > 8 || oth.some((x) => x === null || typeof x !== 'object' || [x.r, x.d, x.t].some((s) => typeof s !== 'string')))) throw wrong();
      const p = clean((X) => { const rsa = X.RSA_new(); try {
        if (!X.RSA_set0_key(rsa, num(n), num(e), d === undefined ? 0 : num(d))) throw wrong();
        if (d !== undefined && (!X.RSA_set0_factors(rsa, num(l[0]), num(l[1])) || !X.RSA_set0_crt_params(rsa, num(l[2]), num(l[3]), num(l[4])))) throw wrong();
        if (oth && !during((a) => { const [r, x, t] = ['r', 'd', 't'].map((k) => { const at = a.room(oth.length * 4); oth.forEach((o, i) => setWord(at + i * 4, num(o[k]))); return at; }); return X.RSA_set0_multi_prime_params(rsa, r, x, t, oth.length); })) throw wrong();
        const p = X.EVP_PKEY_new(); if (!X.EVP_PKEY_set1_RSA(p, rsa)) { X.EVP_PKEY_free(p); throw wrong(); } return p; } finally { X.RSA_free(rsa); } });
      return new Key(d === undefined ? PUBLIC : PRIVATE, pkey(p));
    }
    if (kty === 'EC') {
      const wrong = () => no('INVALID_JWK', 'Invalid JWK EC key'), { crv, x, y, d } = jwk; if (typeof crv !== 'string') throw wrong(); const nid = curveId(crv); if (!nid) throw no('INVALID_CURVE');
      if (typeof x !== 'string' || typeof y !== 'string' || (d !== undefined && typeof d !== 'string')) throw wrong();
      return new Key(d === undefined ? PUBLIC : PRIVATE, pkey(fromEc((X) => during((a) => { const ec = X.EC_KEY_new_by_curve_name(nid); if (!ec) return 0; if (X.EC_KEY_set_public_key_affine_coordinates(ec, S.number(from64(x), a), S.number(from64(y), a)) && (d === undefined || (X.EC_KEY_set_private_key(ec, S.number(from64(d), a)) && X.EC_KEY_check_key(ec)))) return ec; X.EC_KEY_free(ec); return 0; }), wrong)));
    }
    if (kty !== 'OKP' && kty !== 'AKP') throw no('INVALID_JWK', `${kty} is not a supported JWK key type`);
    const akp = kty === 'AKP', bad = `Invalid JWK ${kty} key`, name = akp ? jwk.alg : jwk.crv, open = akp ? jwk.pub : jwk.x, secret = akp ? jwk.priv : jwk.d, fits = typeof open === 'string' && (secret === undefined || typeof secret === 'string'), kind = KINDS.find((k) => k.name === name && (akp ? k.pqc : k.okp));
    if (!akp && (typeof name !== 'string' || !fits)) throw no('INVALID_JWK', bad); if (!kind) throw no('INVALID_JWK', akp ? 'Unsupported JWK AKP "alg"' : bad); if (!fits) throw no('INVALID_JWK', bad);
    const p = secret === undefined ? fromBytes(kind, from64(open), false) : kind.seed ? from64(secret).length === kind.seed && fromSeed(kind, from64(secret)) : fromBytes(kind, from64(secret), true); if (!p) throw no('INVALID_JWK', bad);
    const k = pkey(p); if (secret !== undefined && !same(rawOf(k, false) ?? [], from64(open))) throw no('INVALID_JWK', bad); return new Key(secret === undefined ? PUBLIC : PRIVATE, k);
  }

  const rawOf = (k, secret) => clean((X) => during((a) => { const f = X[secret ? 'EVP_PKEY_get_raw_private_key' : 'EVP_PKEY_get_raw_public_key'], n = a.cell(); if (!f(k.p, 0, n)) return undefined; const at = a.room(word(n)); return f(k.p, at, n) ? copyOf(at, word(n)) : undefined; }));
  const seedOf = (k) => { if (!k.kind?.seed) throw no('INCOMPATIBLE_KEY_OPTIONS'); return clean((X) => during((a) => { const at = a.room(64), n = a.cell(); if (!X.EVP_PKEY_get_octet_string_param(k.p, a.text('seed'), at, 64, n)) throw no('OPERATION_FAILED', 'Failed to get raw seed'); return copyOf(at, word(n)); })); };
  const pointBytes = (group, point, form) => during((a) => { const { X } = S, n = X.EC_POINT_point2oct(group, point, form, 0, 0, 0); if (!n) throw no('OPERATION_FAILED', 'Failed to get public key length'); const at = a.room(n); if (!X.EC_POINT_point2oct(group, point, form, at, n, 0)) throw no('OPERATION_FAILED', 'Failed to get public key'); return copyOf(at, n); });
  const ecOf = (k) => { const ec = S.X.EVP_PKEY_get0_EC_KEY(k.p); if (!ec) throw no('INCOMPATIBLE_KEY_OPTIONS'); return ec; }, orderSize = (group) => (S.X.EC_GROUP_order_bits(group) + 7) >> 3;
  const ecPublic = (k, form) => clean((X) => { if (k.kind?.type !== 'ec') throw no('INCOMPATIBLE_KEY_OPTIONS'); const ec = ecOf(k), point = X.EC_KEY_get0_public_key(ec); if (!point) throw no('OPERATION_FAILED', 'Failed to export EC public key'); return pointBytes(X.EC_KEY_get0_group(ec), point, form); });
  const ecPrivate = (k) => clean((X) => { if (k.kind?.type !== 'ec') throw no('INCOMPATIBLE_KEY_OPTIONS'); const ec = ecOf(k), d = X.EC_KEY_get0_private_key(ec); if (!d) throw no('OPERATION_FAILED', 'Failed to export EC private key'); return S.bytesOf(d, orderSize(X.EC_KEY_get0_group(ec))); });
  const cells = (f, n) => during((a) => { const l = Array.from({ length: n }, () => a.cell()); f(...l); return l.map(word); });
  const JWK_CURVES = { 415: 'P-256', 714: 'secp256k1', 715: 'P-384', 716: 'P-521' };
  function exportJwk(key, o, pssToo) {
    const put = (k, v) => { Object.defineProperty(o, k, { __proto__: null, value: v, enumerable: true, configurable: true, writable: true }); }; if (key.type === SECRET) { put('kty', 'oct'); put('k', to64(key.bytes)); return o; }
    const { X } = S, k = key.pkey, type = k.kind?.type, secret = key.type === PRIVATE, num = (n) => to64(S.bytesOf(n));
    if (type === 'rsa' || (pssToo && type === 'rsa-pss')) {
      const rsa = X.EVP_PKEY_get0_RSA(k.p), [n, e, d] = cells((a, b, c) => X.RSA_get0_key(rsa, a, b, c), 3); put('kty', 'RSA'); put('n', num(n)); put('e', num(e)); if (!secret) return o;
      const [p, q] = cells((a, b) => X.RSA_get0_factors(rsa, a, b), 2), [dp, dq, qi] = cells((a, b, c) => X.RSA_get0_crt_params(rsa, a, b, c), 3); if (!d || !p || !q || !dp || !dq || !qi) throw no('OPERATION_FAILED', 'Failed to export RSA private key');
      for (const [name, x] of Object.entries({ d, p, q, dp, dq, qi })) put(name, num(x)); const more = X.RSA_get_multi_prime_extra_count(rsa);
      if (more > 0) during((a) => { const [r, x, t] = [0, 0, 0].map(() => a.room(more * 4)); X.RSA_get0_multi_prime_factors(rsa, r); X.RSA_get0_multi_prime_crt_params(rsa, x, t); put('oth', Array.from({ length: more }, (_, i) => ({ r: num(word(r + i * 4)), d: num(word(x + i * 4)), t: num(word(t + i * 4)) }))); }); return o;
    }
    if (type === 'ec') return clean(() => during((a) => {
      const ec = ecOf(k), group = X.EC_KEY_get0_group(ec), size = (X.EC_GROUP_get_degree(group) + 7) >> 3, [x, y] = [X.BN_new(), X.BN_new()]; a.later(() => { X.BN_free(x); X.BN_free(y); }); if (!X.EC_POINT_get_affine_coordinates(group, X.EC_KEY_get0_public_key(ec), x, y, 0)) throw no('OPERATION_FAILED', 'Failed to export JWK');
      put('kty', 'EC'); put('x', to64(S.bytesOf(x, size))); put('y', to64(S.bytesOf(y, size))); const nid = X.EC_GROUP_get_curve_name(group); if (!JWK_CURVES[nid]) throw no('JWK_UNSUPPORTED_CURVE', `Unsupported JWK EC curve: ${textAt(X.OBJ_nid2sn(nid))}.`); put('crv', JWK_CURVES[nid]);
      if (secret) put('d', to64(S.bytesOf(X.EC_KEY_get0_private_key(ec), size))); return o;
    }));
    if (k.kind?.okp || k.kind?.pqc) {
      const { pqc, name, seed } = k.kind; let d; if (secret) { if (seed) try { d = seedOf(k); } catch { throw no('OPERATION_FAILED', 'key does not have an available seed'); } else d = rawOf(k, true); }
      put('kty', pqc ? 'AKP' : 'OKP'); put(pqc ? 'alg' : 'crv', name); put(pqc ? 'pub' : 'x', to64(rawOf(k, false))); if (d) put(pqc ? 'priv' : 'd', to64(d)); return o;
    }
    throw no('JWK_UNSUPPORTED_KEY_TYPE');
  }
  const shaped = (format, b) => format === PEM ? text(b) : buffer(b);
  const writePublic = (k, { format, type }) => clean((X) => { const pkcs1 = type === V.kKeyEncodingPKCS1; const b = written((bio) => pkcs1 ? X[format === PEM ? 'PEM_write_bio_RSAPublicKey' : 'i2d_RSAPublicKey_bio'](bio, X.EVP_PKEY_get0_RSA(k.p)) === 1 : X[format === PEM ? 'PEM_write_bio_PUBKEY' : 'i2d_PUBKEY_bio'](bio, k.p) === 1); if (!b) throw S.error(X.ERR_get_error(), 'Failed to encode public key'); return shaped(format, b); });
  const writePrivate = (k, { format, type, cipher = 0, pass }) => clean((X) => {
    const pem = format === PEM, b = during((a) => { const at = cipher ? a.bytes(pass ?? new Uint8Array(0)) : 0, n = cipher ? pass?.length ?? 0 : 0; return written((bio) => {
      if (type === V.kKeyEncodingPKCS1) { const rsa = X.EVP_PKEY_get0_RSA(k.p); return (pem ? X.PEM_write_bio_RSAPrivateKey(bio, rsa, cipher, at, n, 0, 0) : X.i2d_RSAPrivateKey_bio(bio, rsa)) === 1; }
      if (type === V.kKeyEncodingSEC1) { const ec = X.EVP_PKEY_get0_EC_KEY(k.p); return (pem ? X.PEM_write_bio_ECPrivateKey(bio, ec, cipher, at, n, 0, 0) : X.i2d_ECPrivateKey_bio(bio, ec)) === 1; }
      return X[pem ? 'PEM_write_bio_PKCS8PrivateKey' : 'i2d_PKCS8PrivateKey_bio'](bio, k.p, cipher, at, n, 0, 0) === 1; }); });
    if (!b) throw S.error(X.ERR_get_error(), 'Failed to encode private key'); return shaped(format, b);
  });

  class Key {                                                  // KeyObjectData: a key and what one may know of it
    constructor(type, what) { this.type = type; if (type === SECRET) this.bytes = what; else this.pkey = what; }
    as(type) { return new Key(type, this.pkey); }
  }
  // How a key is to be read or written, out of the arguments. `writing`: also with which cipher
  function encoding(a, at, writing, secret) {
    const [format, type] = [a[at], a[at + 1]]; at += 2; const c = { format, type }; if (RAWS.includes(format)) { c.type = undefined; c.form = type; } if (format === undefined) c.object = true; if (!secret) return [c, at];
    if (writing) { if (typeof a[at] === 'string') { c.cipher = S.cipher(a[at]); if (!c.cipher) throw no('UNKNOWN_CIPHER'); } at++; } if (isBytes(a[at])) c.pass = view(a[at]).slice(); return [c, at + 1];
  }
  const isGiven = (x) => typeof x === 'string' || isBytes(x), bytesFrom = (x) => typeof x === 'string' ? L.encode(x, 'utf8') : view(x);
  const noStore = () => { throw L.unavailable('crypto: keys out of an OpenSSL STORE'); };
  /** GetPrivateKeyFromJs: five arguments make a key */
  function privateFrom(a, at) {
    const [x, format] = [a[at], a[at + 1]]; if (x instanceof KeyObjectHandle) return x.key; if (!isGiven(x)) return format === JWK ? importJwk(x) : noStore();
    if (format === V.kKeyFormatRawPrivate || format === V.kKeyFormatRawSeed) return importRaw(view(x), format, a[at + 2], a[at + 4] ?? ''); return parsePrivate(encoding(a, at + 1, false, true)[0], bytesFrom(x));
  }
  function anyFrom(a, at, storeToo) {
    const [x, format] = [a[at], a[at + 1]]; if (x instanceof KeyObjectHandle) return x.key; if (!isGiven(x)) { if (format === JWK) return importJwk(x); if (storeToo) return noStore(); throw invalid('URLs for OpenSSL STORE loaders are only accepted for private keys'); }
    if (RAWS.includes(format)) return importRaw(view(x), format, a[at + 2], a[at + 4] ?? ''); const b = bytesFrom(x), [c] = encoding(a, at + 1, false, true); if (c.format === PEM) return parsePublicPem(b) ?? parsePrivate(c, b);
    const s = inside(b), open = c.type === V.kKeyEncodingSPKI || (c.type === V.kKeyEncodingPKCS1 && !(s >= 0 && b[s] === 2 && b[s + 1] === 1 && !(b[s + 2] & 0xfe))); return open ? parsePublicDer(c.type, b) : parsePrivate(c, b);
  }
  const encoded = (key, c) => {
    if (c.object) return handleOf(key); const k = key.pkey, secret = key.type === PRIVATE; if (c.format === JWK) return exportJwk(key, {}, false);
    if (c.format === V.kKeyFormatRawPublic) { if (k.kind?.type === 'ec') return buffer(ecPublic(k, c.form)); if (!k.kind?.raw && !k.kind?.seed) throw no('INCOMPATIBLE_KEY_OPTIONS'); return buffer(rawOf(k, false)); }
    if (c.format === V.kKeyFormatRawPrivate) { if (k.kind?.type === 'ec') return buffer(ecPrivate(k)); if (!k.kind?.raw) throw no('INCOMPATIBLE_KEY_OPTIONS'); return buffer(rawOf(k, true)); }
    if (c.format === V.kKeyFormatRawSeed) return buffer(seedOf(k)); return secret ? writePrivate(k, c) : writePublic(k, c);
  };
  const pkcs8 = (k) => clean((X) => { let copy = 0; if (k.kind?.type === 'ec') { const ec = X.EC_KEY_dup(ecOf(k)); X.EC_KEY_set_enc_flags(ec, 0); copy = X.EVP_PKEY_new(); X.EVP_PKEY_set1_EC_KEY(copy, ec); X.EC_KEY_free(ec); }      // with the public key in it, whatever it came from
    const info = X.EVP_PKEY2PKCS8(copy || k.p); if (copy) X.EVP_PKEY_free(copy); try { const b = info && written((bio) => X.i2d_PKCS8_PRIV_KEY_INFO_bio(bio, info) === 1); if (!b) throw no('OPERATION_FAILED', 'Failed to export EC private key'); return b; } finally { if (info) X.PKCS8_PRIV_KEY_INFO_free(info); } });

  class KeyObjectHandle {
    init(...a) {
      const [type, x, format] = a; let key;
      if (type === SECRET) { if (a.length === 5 && format === JWK) { if (typeof x.k !== 'string') throw no('INVALID_JWK', 'Invalid JWK secret key format'); key = new Key(SECRET, from64(x.k).slice()); } else key = new Key(SECRET, x instanceof KeyObjectHandle ? x.key.bytes : new Uint8Array(view(x))); }
      else if (RAWS.includes(format)) { key = importRaw(view(x), format, a[3], a[5] ?? ''); if (type === PUBLIC) key = key.as(PUBLIC); }
      else if (format === JWK) { key = importJwk(x); if (type === PUBLIC) key = key.as(PUBLIC); else if (key.type === PUBLIC) throw no('INVALID_JWK', 'JWK does not contain private key material'); L.hide(this, 'key', key); return key.type; }
      else key = type === PUBLIC ? anyFrom(a, 1).as(PUBLIC) : privateFrom(a, 1);
      L.hide(this, 'key', key); return undefined;
    }
    get bytes() { return this.key.bytes; }
    getKeyType() { return this.key.type; } getSymmetricKeySize() { return this.key.bytes.length; } getAsymmetricKeyType() { return this.key.pkey.kind?.type; }
    checkEcKeyData() { return clean((X) => { const ctx = X.EVP_PKEY_CTX_new(this.key.pkey.p, 0); try { return X[this.key.type === PRIVATE ? 'EVP_PKEY_check' : 'EVP_PKEY_public_check'](ctx) === 1; } finally { X.EVP_PKEY_CTX_free(ctx); } }); }
    export(...a) { if (this.key.type === SECRET) return buffer(new Uint8Array(this.key.bytes)); const [c] = encoding(a, 0, true, this.key.type === PRIVATE); return this.key.type === PRIVATE ? writePrivate(this.key.pkey, c) : writePublic(this.key.pkey, c); }
    exportJwk(o, pssToo) { return exportJwk(this.key, o, pssToo); }
    rawPublicKey() { const k = this.key.pkey; if (!k.kind?.raw && !k.kind?.seed) throw no('INCOMPATIBLE_KEY_OPTIONS'); return buffer(rawOf(k, false)); } rawPrivateKey() { const k = this.key.pkey; if (!k.kind?.raw) throw no('INCOMPATIBLE_KEY_OPTIONS'); return buffer(rawOf(k, true)); } rawSeed() { return buffer(seedOf(this.key.pkey)); }
    exportECPublicRaw(form) { return buffer(ecPublic(this.key.pkey, form)); } exportECPrivateRaw() { return buffer(ecPrivate(this.key.pkey)); } exportECPrivatePkcs8() { return buffer(pkcs8(this.key.pkey)); }
    keyDetail(o) {
      const { X } = S, k = this.key.pkey, type = k?.kind?.type; if (this.key.type === SECRET) { o.length = this.key.bytes.length * 8; return o; }
      if (isRsa(k)) {
        const rsa = X.EVP_PKEY_get0_RSA(k.p), [n, e] = cells((a, b, c) => X.RSA_get0_key(rsa, a, b, c), 3); o.modulusLength = X.BN_num_bits(n); o.publicExponent = arrayBuffer(S.bytesOf(e));
        if (type === 'rsa-pss') during((a) => { const at = a.room(12); if (!X.niat_pss(rsa, at) || word(at + 8) > 0x7fffffff) return; const name = (p) => p ? textAt(X.OBJ_nid2ln(p)) : 'sha1'; o.hashAlgorithm = name(word(at)); o.mgf1HashAlgorithm = name(word(at + 4)); o.saltLength = word(at + 8); });
        return o;
      }
      if (type === 'dsa') { const [p, q] = cells((a, b, c) => X.DSA_get0_pqg(X.EVP_PKEY_get0_DSA(k.p), a, b, c), 3); o.modulusLength = X.BN_num_bits(p); o.divisorLength = X.BN_num_bits(q); return o; }
      if (type === 'ec') { const nid = X.EC_GROUP_get_curve_name(X.EC_KEY_get0_group(ecOf(k))); if (nid) o.namedCurve = textAt(X.OBJ_nid2sn(nid)); return o; } if (type === 'dh') return o; throw no('INVALID_KEYTYPE');
    }
    equals(o) { if (this.key.type === SECRET) return same(this.key.bytes, o.key.bytes); return clean((X) => { const r = X.EVP_PKEY_eq(this.key.pkey.p, o.key.pkey.p); if (r === -2) throw no('UNSUPPORTED_OPERATION'); return r === 1; }); }
  }
  const handleOf = (key) => { const h = new KeyObjectHandle(); L.hide(h, 'key', key); return h; }, secretOf = (x) => x instanceof KeyObjectHandle ? x.key.bytes : bytesFrom(x);

  // Classes that the library hands out itself, with what the C++ puts below them. A clone of one for another thread goes as plain data
  const keyObjects = new WeakMap(), cryptoKeys = new WeakMap(), certificates = new WeakMap(); let InternalKey, InternalCertificate, keyClasses;
  const createNativeKeyObjectClass = (make) => keyClasses = make(class NativeKeyObject { constructor(handle) { keyObjects.set(this, handle.key); } });
  const createCryptoKeyClass = (make) => { const r = make(class NativeCryptoKey { constructor(handle, algorithm, usages, extractable, second, seed) { cryptoKeys.set(this, [handle.key.type, extractable, algorithm, usages, handle.key, second?.key, seed && new Uint8Array(view(seed))]); } }); InternalKey = r[1]; return r; };
  const wrongThis = (what) => L.error(TypeError, 'ERR_INVALID_THIS', `Value of "this" must be of type ${what}`), cryptoKey = (key, algorithm, usages, extractable) => { if (!InternalKey) L.loaders.require('internal/crypto/keys'); return new InternalKey(handleOf(key), algorithm, usages, extractable); };
  const plainKey = (k) => k && (k.type === SECRET ? { type: SECRET, bytes: k.bytes } : { type: k.type, bytes: k.type === PRIVATE ? pkcs8(k.pkey) : view(writePublic(k.pkey, { format: DER, type: V.kKeyEncodingSPKI })) }), keyAgain = (o) => o && (o.type === SECRET ? new Key(SECRET, o.bytes) : o.type === PRIVATE ? parsePrivate({ format: DER, type: V.kKeyEncodingPKCS8 }, o.bytes) : parsePublicDer(V.kKeyEncodingSPKI, o.bytes));
  L.cloneKey = (x) => { if (keyObjects.has(x)) return { key: plainKey(keyObjects.get(x)) }; if (cryptoKeys.has(x)) { const [, extractable, algorithm, usages, key, second, seed] = cryptoKeys.get(x); return { cryptoKey: plainKey(key), second: plainKey(second), seed, extractable, usages, algorithm: { ...algorithm } }; } if (certificates.has(x)) return { certificate: derOf(certificates.get(x).cert) }; return undefined; };
  L.keyAgain = (o) => {
    if (o.key) { L.loaders.require('internal/crypto/keys'); return new keyClasses[o.key.type + 1](handleOf(keyAgain(o.key))); } if (o.certificate) { L.loaders.require('internal/crypto/x509'); return new InternalCertificate(o.certificate); }
    L.loaders.require('internal/crypto/keys'); return new InternalKey(handleOf(keyAgain(o.cryptoKey)), o.algorithm, o.usages, o.extractable, o.second && handleOf(keyAgain(o.second)), o.seed);
  };

  // ---- Jobs: at once, later with a function, or as a promise for crypto.subtle. There are no threads for them here, so a long one
  // keeps its program busy, and "later" only means that it is done in a turn of its own
  const failed = Symbol('failed'), jobFailed = (text) => { throw Object.assign(S.failure(text), { [failed]: true }); };
  const jobClass = (name, provider, configure, work, { plain = false } = {}) => ({ [name]: class extends ReqWrap {
    #mode; #go;
    constructor(mode, ...a) { super(provider); this.#mode = mode; const later = mode !== V.kCryptoJobSync, p = S.clean(() => configure(later ? a.map((x) => isBytes(x) && !plain ? new Uint8Array(view(x)) : x) : a, mode)); this.#go = () => S.clean(() => work(p, mode)); }
    run() {
      if (this.#mode === V.kCryptoJobSync) { try { return [undefined, this.#go()]; } catch (e) { if (!e[failed]) throw e; delete e[failed]; return [e, undefined]; } }
      const promise = this.#mode === V.kCryptoJobWebCrypto; let ok, bad; const r = promise ? new L.browser.Promise((a, b) => { ok = a; bad = b; }) : undefined; if (r && L.wasPromise) L.wasPromise(r); this.start();
      L.push(() => {
        let value, err; try { value = this.#go(); } catch (e) { err = e; delete err[failed]; }
        if (!promise) return err ? this.done('ondone', err, undefined) : this.done('ondone', undefined, value);
        if (err) { const { DOMException } = L.perContext.exports ?? {}, D = DOMException ?? L.loaders.require('internal/util').lazyDOMExceptionClass(); bad(new D('The operation failed for an operation-specific reason', { name: 'OperationError', cause: err })); } else { value = ArrayBuffer.isView(value) ? value.buffer : value; const plain = typeof value === 'object' && !Object.hasOwn(value, 'then'); if (plain) Object.defineProperty(value, 'then', { __proto__: null, value: undefined, configurable: true, enumerable: false }); ok(value); if (plain) delete value.then; }
        this.done('nothing');
      });
      return r;
    }
  } })[name];

  // ---- Making keys
  const context = (what, f) => { const { X } = S, ctx = typeof what === 'string' ? during((a) => X.EVP_PKEY_CTX_new_from_name(0, a.text(what), 0)) : X.EVP_PKEY_CTX_new(what.p, 0); if (!ctx) return undefined; try { return f(ctx, X); } finally { X.EVP_PKEY_CTX_free(ctx); } };
  const made = (f, ctx) => during((a) => { const out = a.cell(); return S.X[f](ctx, out) > 0 ? word(out) : 0; }), NOT_MADE = 'Key generation job failed';
  const keyPairJob = (name, configure, make) => jobClass(name, 'KEYPAIRGENREQUEST', (a, mode) => {
    const [params, at] = configure(a, mode); if (mode === V.kCryptoJobWebCrypto) return { params, web: a.slice(at) }; const [open, next] = encoding(a, at, true, false), [secret] = encoding(a, next, true, true); return { params, open, secret };
  }, ({ params, open, secret, web }) => {
    const p = make(params, S.X); if (!p) return jobFailed(NOT_MADE); const key = new Key(PRIVATE, pkey(p)); if (!web) try { return [encoded(key.as(PUBLIC), open), encoded(key, secret)]; } catch (e) { throw Object.assign(e, { [failed]: true }); }
    const [algorithm, openUsages, usages, extractable] = web; return { publicKey: cryptoKey(key.as(PUBLIC), algorithm, openUsages, true), privateKey: cryptoKey(key, algorithm, usages, extractable) };
  }, { plain: true });
  const RsaKeyPairGenJob = keyPairJob('RsaKeyPairGenJob', ([variant, bits, exponent, md, mgf1, salt]) => {
    const pss = variant === V.kKeyVariantRSA_PSS, o = { pss, bits, exponent }, named = (d) => { const nid = S.X.EVP_MD_get_type(d); return nid && S.X.OBJ_length(S.X.OBJ_nid2obj(nid)) > 0; }; if (!pss) return [o, 3]; if (md !== undefined) { o.md = digestOf(md); o.size = S.X.EVP_MD_get_size(o.md); } if (mgf1 !== undefined) o.mgf1 = digestOf(mgf1, 'Invalid MGF1 digest'); if (salt < 0) throw range('salt length is out of range'); o.salt = salt; o.nameless = [o.md, o.mgf1].some((d) => d && !named(d)); return [o, 6];
  }, ({ pss, bits, exponent, md, mgf1, salt, size, nameless }) => nameless ? 0 : context(pss ? 'RSA-PSS' : 'RSA', (ctx, X) => {
    if (X.EVP_PKEY_keygen_init(ctx) <= 0 || X.EVP_PKEY_CTX_set_rsa_keygen_bits(ctx, bits) <= 0) return 0; if (exponent !== 65537) { const e = X.BN_new(); X.BN_set_word(e, exponent); const ok = X.EVP_PKEY_CTX_set1_rsa_keygen_pubexp(ctx, e) > 0; X.BN_free(e); if (!ok) return 0; }
    if (pss) { if (md && X.EVP_PKEY_CTX_set_rsa_pss_keygen_md(ctx, md) <= 0) return 0; mgf1 ??= md; if (mgf1 && X.EVP_PKEY_CTX_set_rsa_pss_keygen_mgf1_md(ctx, mgf1) <= 0) return 0; salt ??= size; if (salt !== undefined && X.EVP_PKEY_CTX_set_rsa_pss_keygen_saltlen(ctx, salt) <= 0) return 0; } return made('EVP_PKEY_keygen', ctx);
  }));
  const DsaKeyPairGenJob = keyPairJob('DsaKeyPairGenJob', ([bits, divisor]) => [{ bits, divisor }, 2], ({ bits, divisor }) => context('DSA', (ctx, X) => {
    if (X.EVP_PKEY_paramgen_init(ctx) <= 0 || X.EVP_PKEY_CTX_set_dsa_paramgen_bits(ctx, bits) <= 0 || (divisor !== -1 && X.EVP_PKEY_CTX_set_dsa_paramgen_q_bits(ctx, divisor) <= 0)) return 0; const p = made('EVP_PKEY_paramgen', ctx); if (!p) return 0; try { return context({ p }, (c) => X.EVP_PKEY_keygen_init(c) > 0 && made('EVP_PKEY_keygen', c)); } finally { X.EVP_PKEY_free(p); }
  }));
  const EcKeyPairGenJob = keyPairJob('EcKeyPairGenJob', ([curve, form]) => { const nid = curveId(curve); if (!nid) throw no('INVALID_CURVE'); form ??= V.OPENSSL_EC_NAMED_CURVE; if (form !== V.OPENSSL_EC_NAMED_CURVE && form !== V.OPENSSL_EC_EXPLICIT_CURVE) throw range('Invalid param_encoding specified'); return [{ nid, form }, 2]; }, ({ nid, form }) => context('EC', (ctx, X) => {
    if (X.EVP_PKEY_paramgen_init(ctx) <= 0 || X.EVP_PKEY_CTX_set_ec_paramgen_curve_nid(ctx, nid) <= 0 || X.EVP_PKEY_CTX_set_ec_param_enc(ctx, form) <= 0) return 0; const p = made('EVP_PKEY_paramgen', ctx); if (!p) return 0; try { return context({ p }, (c) => X.EVP_PKEY_keygen_init(c) > 0 && made('EVP_PKEY_keygen', c)); } finally { X.EVP_PKEY_free(p); }
  }));
  const NamedKeyPairGenJob = keyPairJob('NamedKeyPairGenJob', ([name], mode) => { const kind = KINDS.find((k) => (k.okp || k.pqc) && (k.type === name || (mode === V.kCryptoJobWebCrypto && k.type === name.toLowerCase()))); if (!kind) throw invalid(`The argument 'type' must be a supported key type. Received '${name}'`); return [kind, 1]; }, (kind) => context(kind.name, (ctx, X) => X.EVP_PKEY_keygen_init(ctx) > 0 && made('EVP_PKEY_keygen', ctx)));
  const dhGroup = (name) => { const f = Object.hasOwn(GROUPS, String(name).toLowerCase()) && GROUPS[String(name).toLowerCase()]; if (!f) throw no('UNKNOWN_DH_GROUP'); return S.X[f](0); };
  const DhKeyPairGenJob = keyPairJob('DhKeyPairGenJob', ([prime, generator]) => typeof prime === 'string' ? [{ prime: S.bytesOf(dhGroup(prime)), generator: 2 }, 1] : [{ prime: typeof prime === 'number' ? prime : new Uint8Array(view(prime)), generator }, 2], ({ prime, generator }, X) => {
    let p; if (typeof prime === 'number') { if (prime < 0) throw range('Invalid prime size'); p = context('DH', (ctx) => X.EVP_PKEY_paramgen_init(ctx) > 0 && X.EVP_PKEY_CTX_set_dh_paramgen_prime_len(ctx, prime) > 0 && X.EVP_PKEY_CTX_set_dh_paramgen_generator(ctx, generator) > 0 && made('EVP_PKEY_paramgen', ctx)); }
    else { const dh = X.DH_new(), g = X.BN_new(); X.BN_set_word(g, generator); X.DH_set0_pqg(dh, S.numberFor(prime), 0, g); p = X.EVP_PKEY_new(); const ok = X.EVP_PKEY_set1_DH(p, dh); X.DH_free(dh); if (!ok) { X.EVP_PKEY_free(p); return 0; } } if (!p) return 0; try { return context({ p }, (c) => X.EVP_PKEY_keygen_init(c) > 0 && made('EVP_PKEY_keygen', c)); } finally { X.EVP_PKEY_free(p); }
  });
  const SecretKeyGenJob = jobClass('SecretKeyGenJob', 'KEYGENREQUEST', ([bits, ...web], mode) => ({ bits, web: mode === V.kCryptoJobWebCrypto && web }), ({ bits, web }) => { const b = new Uint8Array(web ? (bits + 7) >> 3 : bits >> 3); random(b); if (web && bits % 8) b[b.length - 1] &= 0xff << 8 - bits % 8; const key = new Key(SECRET, b); return web ? cryptoKey(key, ...web) : handleOf(key); }, { plain: true });
  const exportJob = (name, raw) => jobClass(name, 'KEYEXPORTREQUEST', ([format, handle]) => ({ format, key: handle.key }), ({ format, key }) => { const k = key.pkey; if (format === V.kWebCryptoKeyFormatPKCS8 && key.type === PRIVATE) return arrayBuffer(pkcs8(k)); if (format === V.kWebCryptoKeyFormatSPKI && key.type === PUBLIC) return arrayBuffer(view(writePublic(k, { format: DER, type: V.kKeyEncodingSPKI }))); if (raw && format === V.kWebCryptoKeyFormatRaw) return arrayBuffer(k.kind?.type === 'ec' ? ecPublic(k, 4) : rawOf(k, key.type === PRIVATE)); return jobFailed('Cipher job failed'); }, { plain: true });

  // ---- Signing: src/crypto/crypto_sig.cc
  const numberSize = (k) => { const { X } = S; if (k.kind?.type === 'ec') return orderSize(X.EC_KEY_get0_group(ecOf(k))); if (k.kind?.type === 'dsa') return S.sizeOf(cells((a, b, c) => X.DSA_get0_pqg(X.EVP_PKEY_get0_DSA(k.p), a, b, c), 3)[1]); return 0; };
  const toP1363 = (k, b) => { const n = numberSize(k); if (!n) return b; return during((a) => { const { X } = S, s = X.d2i_ECDSA_SIG(0, a.cell(a.bytes(b)), b.length); if (!s) return b; const [r, t] = cells((x, y) => X.ECDSA_SIG_get0(s, x, y), 2), out = new Uint8Array(2 * n); out.set(S.bytesOf(r, n)); out.set(S.bytesOf(t, n), n); X.ECDSA_SIG_free(s); return out; }); };
  const toDer = (k, b) => { const n = numberSize(k); if (!n) return b; if (b.length !== 2 * n) return undefined; return during((a) => { const { X } = S, s = X.ECDSA_SIG_new(); X.ECDSA_SIG_set0(s, S.numberFor(S.part(b, 0, n)), S.numberFor(S.part(b, n))); const out = a.cell(), len = X.i2d_ECDSA_SIG(s, out), r = copyOf(word(out), len); X.CRYPTO_free(word(out), 0, 0); X.ECDSA_SIG_free(s); return r; }); };
  const paddingOf = (k) => k.kind?.type === 'rsa-pss' ? PSS_PADDING : PKCS1_PADDING, applyRsa = (k, ctx, padding, salt) => !isRsa(k) || (S.X.EVP_PKEY_CTX_set_rsa_padding(ctx, padding) > 0 && (padding !== PSS_PADDING || salt === undefined || S.X.EVP_PKEY_CTX_set_rsa_pss_saltlen(ctx, salt) > 0));
  const signFailed = (text) => { const e = S.X.ERR_get_error(); return e ? S.error(e) : no('OPERATION_FAILED', text); };
  const signHash = (k, md, hash, padding, salt) => context(k, (ctx, X) => during((a) => { if (X.EVP_PKEY_sign_init(ctx) <= 0 || !applyRsa(k, ctx, padding, salt) || X.EVP_PKEY_CTX_set_signature_md(ctx, md) <= 0) return undefined; const n = a.cell(X.EVP_PKEY_get_size(k.p)), out = a.room(word(n)); return X.EVP_PKEY_sign(ctx, out, n, a.bytes(hash), hash.length) > 0 ? copyOf(out, word(n)) : undefined; }));
  const verifyHash = (k, md, hash, signature, padding, salt) => context(k, (ctx, X) => during((a) => { const r = X.EVP_PKEY_verify_init(ctx); if (r === -2) throw signFailed('PEM_read_bio_PUBKEY failed'); return r > 0 && applyRsa(k, ctx, padding, salt) && X.EVP_PKEY_CTX_set_signature_md(ctx, md) > 0 && X.EVP_PKEY_verify(ctx, a.bytes(signature), signature.length, a.bytes(hash), hash.length) === 1; }));
  const updateHash = (ctx, b) => during((a) => { for (let i = 0; i < b.length; i += 1 << 20) { const x = S.part(b, i, Math.min(b.length, i + (1 << 20))); if (!S.X.EVP_DigestUpdate(ctx, a.bytes(x), x.length)) return false; } return true; });
  const finalHash = (ctx, n, xof) => during((a) => { const out = a.room(Math.max(n, 64)); return (xof ? S.X.EVP_DigestFinalXOF(ctx, out, n) : S.X.EVP_DigestFinal_ex(ctx, out, 0)) > 0 ? copyOf(out, n) : undefined; });
  class SignBase extends AsyncWrap {
    constructor() { super('SIGNREQUEST'); this.hash_ = null; }
    init(name) { S.clean((X) => { this.md_ = S.digest(name); if (!this.md_) throw no('INVALID_DIGEST'); this.hash_ = own(X.EVP_MD_CTX_new(), 'EVP_MD_CTX_free'); if (!X.EVP_DigestInit_ex(this.hash_.p, this.md_, 0)) { this.hash_ = null; throw signFailed('EVP_SignInit_ex failed'); } }); }
    update(d, encoding) { S.clean(() => { if (!this.hash_) throw no('INVALID_STATE', 'Not initialised'); if (!updateHash(this.hash_.p, input(d, encoding))) throw signFailed('EVP_SignUpdate failed'); }); }
    taken_(key) { if (key.pkey.kind?.once) throw no('UNSUPPORTED_OPERATION'); if (!this.hash_) throw no('INVALID_STATE', 'Not initialised'); const h = this.hash_; this.hash_ = null; return finalHash(h.p, S.X.EVP_MD_get_size(this.md_), (S.X.EVP_MD_get_flags(this.md_) & 2) !== 0); }
  }
  for (const n of ['hash_', 'md_']) Object.defineProperty(SignBase.prototype, n, { writable: true, enumerable: false, value: undefined });
  const coding = (x) => { if (!(x >= 0 && x < 2)) throw range('invalid signature encoding'); return x === V.kSigEncP1363; };
  class Sign extends SignBase { sign(...a) { return S.clean(() => { const key = privateFrom(a, 0), k = key.pkey, flat = coding(a[7]), hash = this.taken_(key), s = hash && signHash(k, this.md_, hash, a[5] ?? paddingOf(k), a[6]); if (!s) throw signFailed('PEM_read_bio_PrivateKey failed'); return buffer(flat ? toP1363(k, s) : s); }); } }
  class Verify extends SignBase { verify(...a) { return S.clean(() => { const key = anyFrom(a, 0), k = key.pkey, flat = coding(a[8]); let s = view(a[5]); if (key.pkey.kind?.once) throw no('UNSUPPORTED_OPERATION'); if (flat) { s = toDer(k, s); if (!s) throw no('OPERATION_FAILED', 'Malformed signature'); } const hash = this.taken_(key); if (!hash) throw signFailed('PEM_read_bio_PUBKEY failed'); return verifyHash(k, this.md_, hash, s, a[6] ?? paddingOf(k), a[7]); }); } }
  // Points of small order in a signature of Ed25519 or Ed448, which others refuse, and OpenSSL doesn't (ncrypto)
  const SMALL = ['0000000000000000000000000000000000000000000000000000000000000000', '0100000000000000000000000000000000000000000000000000000000000000', 'ecffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f', 'c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a', 'c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac03fa', '26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05', '26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc85'];
  const SignJob = jobClass('SignJob', 'SIGNREQUEST', (a, mode) => {
    const signing = a[0] === V.kSignJobModeSign, key = signing ? privateFrom(a, 1) : anyFrom(a, 1), k = key.pkey, md = typeof a[7] === 'string' ? digestOf(a[7]) : 0, p = { signing, k, md, mode, data: view(a[6]), salt: a[8], padding: a[9] ?? paddingOf(k), flat: false };
    if (typeof a[10] === 'number') p.flat = coding(a[10]) && numberSize(k) > 0; if (a[11] !== undefined) { if (view(a[11]).length > 255) throw range('context string must be at most 255 bytes'); if (view(a[11]).length) p.context = view(a[11]); } if (!signing) { p.signature = view(a[12]); if (p.flat) p.signature = toDer(k, p.signature) ?? new Uint8Array(0); } return p;
  }, ({ signing, k, md, data: d, salt, padding, flat, context: extra, signature }, mode) => {
    const { X } = S, fail = (f, t) => { if (mode === V.kCryptoJobSync) throw f(t); return jobFailed('Deriving bits failed'); }; if (extra && !k.kind?.context && k.kind?.name !== 'Ed25519') return fail(() => no('OPERATION_FAILED', 'Context parameter is unsupported'));
    const byHash = () => { if (!md || extra || !(isRsa(k) || numberSize(k))) return undefined; const c = own(X.EVP_MD_CTX_new(), 'EVP_MD_CTX_free'); if (!X.EVP_DigestInit_ex(c.p, md, 0) || !updateHash(c.p, d)) return undefined; const h = finalHash(c.p, X.EVP_MD_get_size(md)); return h && (signing ? signHash(k, md, h, padding, salt) : verifyHash(k, md, h, signature, padding, salt)); };
    return during((a) => {
      const c = X.EVP_MD_CTX_new(); a.later(() => X.EVP_MD_CTX_free(c)); const pctx = a.cell(), name = md ? X.EVP_MD_get0_name(md) : 0;
      if (X[signing ? 'EVP_DigestSignInit_ex' : 'EVP_DigestVerifyInit_ex'](c, pctx, name, 0, 0, k.p, extra ? S.params({ ...(k.kind.name === 'Ed25519' && { instance: 'Ed25519ctx' }), 'context-string': extra }, a) : 0) <= 0) return fail(signFailed, 'EVP_SignInit_ex failed'); if (!applyRsa(k, word(pctx), padding, salt)) return fail(signFailed, 'PEM_read_bio_PrivateKey failed'); const at = a.bytes(d);
      if (!signing) { const r = X.EVP_DigestVerify(c, a.bytes(signature), signature.length, at, d.length); if (r === 1) return !(k.kind?.name === 'Ed25519' && [S.part(signature, 0, 32), rawOf(k, false)].some((x) => SMALL.includes(buffer(x).toString('hex')))); return r < 0 && byHash() === true; }
      const n = a.cell(); let s; if (X.EVP_DigestSign(c, 0, n, at, d.length) > 0) { const out = a.room(word(n)); if (X.EVP_DigestSign(c, out, n, at, d.length) > 0) s = copyOf(out, word(n)); } s ??= byHash(); if (!s) return fail(signFailed, 'PEM_read_bio_PrivateKey failed'); return arrayBuffer(flat ? toP1363(k, s) : s);
    });
  });

  // ---- RSA with bytes: crypto_cipher.cc, PublicKeyCipher
  const twice = (f, ctx, b) => during((a) => { const n = a.cell(), at = a.bytes(b); if (S.X[f](ctx, 0, n, at, b.length) <= 0) return undefined; const out = a.room(word(n)); return S.X[f](ctx, out, n, at, b.length) > 0 ? copyOf(out, word(n)) : undefined; });
  const rsaBytes = (f, k, b, padding, md, mgf1, label) => context(k, (ctx, X) => { if (X[`${f}_init`](ctx) <= 0 || X.EVP_PKEY_CTX_set_rsa_padding(ctx, padding) <= 0 || (md && X.EVP_PKEY_CTX_set_rsa_oaep_md(ctx, md) <= 0) || (mgf1 && X.EVP_PKEY_CTX_set_rsa_mgf1_md(ctx, mgf1) <= 0)) return undefined; if (label?.length) { const p = X.CRYPTO_malloc(label.length, 0, 0); S.view().set(label, p); if (X.EVP_PKEY_CTX_set0_rsa_oaep_label(ctx, p, label.length) <= 0) { X.CRYPTO_free(p, 0, 0); return undefined; } } return twice(f, ctx, b); });
  const publicCipher = (f, secret) => (...a) => S.clean((X) => {
    const k = anyFrom(a, 0, secret).pkey, [b, padding, oaep, label, mgf] = a.slice(5); if (f === 'EVP_PKEY_decrypt' && padding === PKCS1_PADDING) { const ok = context(k, (ctx) => { if (X.EVP_PKEY_decrypt_init(ctx) <= 0) throw S.error(X.ERR_get_error()); return during((m) => X.EVP_PKEY_CTX_ctrl_str(ctx, m.text('rsa_pkcs1_implicit_rejection'), m.text('1')) > 0); }); if (!ok) throw invalid('RSA_PKCS1_PADDING is no longer supported for private decryption'); }
    const md = (n) => { if (typeof n !== 'string') return 0; const d = S.digest(n); if (!d) throw L.error(Error, 'ERR_OSSL_EVP_INVALID_DIGEST', 'Invalid digest used'); return d; }, r = rsaBytes(f, k, view(b), padding, md(oaep), md(mgf), label === undefined ? undefined : view(label)); if (!r) throw S.error(X.ERR_get_error()); return buffer(r);
  });
  const RSACipherJob = jobClass('RSACipherJob', 'CIPHERREQUEST', ([mode, handle, d, variant, hash, label]) => { if (variant !== V.kKeyVariantRSA_OAEP) throw no('INVALID_KEYTYPE'); return { mode, k: handle.key.pkey, d: view(d), md: digestOf(hash), label: isBytes(label) ? view(label) : undefined }; }, ({ mode, k, d, md, label }) => { const r = rsaBytes(mode === V.kWebCryptoCipherEncrypt ? 'EVP_PKEY_encrypt' : 'EVP_PKEY_decrypt', k, d, 4, md, md, label); return r ? arrayBuffer(r) : jobFailed('Cipher job failed'); });

  // ---- Ciphers: crypto_cipher.cc
  const MODES = ['stream', 'ecb', 'cbc', 'cfb', 'ofb', 'ctr', 'gcm', 'ccm'], MORE = { 0x10001: 'xts', 0x10002: 'wrap', 0x10003: 'ocb', 0x10004: 'siv', 0x10005: 'gcm-siv' };
  const about = (c) => { const { X } = S, flags = X.EVP_CIPHER_get_flags(c), m = flags & 0xf0007, name = textAt(X.EVP_CIPHER_get0_name(c)), nid = X.EVP_CIPHER_get_nid(c); return { c, nid, name, chacha: /^chacha20-poly1305$/i.test(name), mode: MORE[m] ?? MODES[m] ?? '', cts: /-CTS$/i.test(name), iv: X.EVP_CIPHER_get_iv_length(c), key: X.EVP_CIPHER_get_key_length(c), block: X.EVP_CIPHER_get_block_size(c) }; };
  const CTRL = { iv: 0x9, getTag: 0x10, setTag: 0x11 }, aead = (i) => i.chacha || ['gcm', 'ccm', 'ocb', 'siv', 'gcm-siv'].includes(i.mode), NO_TAG = 0xffffffff, gcmTag = (n) => n === 4 || n === 8 || (n >= 12 && n <= 16);
  class CipherBase extends AsyncWrap {
    #x = null; #on; #i; #tagSize = NO_TAG; #tag = null; #state = 0; #failed = false; #once = false; #aads = 0; #most = Infinity;      // #state 0: no tag yet, 1: set, 2: worked out
    constructor(on, name, key, iv, tagSize, cts, xts) {
      super('CIPHER'); this.#on = on; S.clean((X) => {
        const c = S.cipher(name); if (!c) throw no('UNKNOWN_CIPHER'); const i = this.#i = about(c), k = secretOf(key), v = iv === null || iv === undefined ? new Uint8Array(0) : view(iv), auth = aead(i); this.#tagSize = tagSize === -1 ? NO_TAG : tagSize;
        if ((!v.length && i.iv !== 0) || (!auth && v.length && v.length !== i.iv) || (i.chacha && v.length > 12) || (i.mode === 'siv' && v.length) || (i.mode === 'gcm-siv' && v.length !== i.iv)) throw no('INVALID_IV');
        const x = own(X.EVP_CIPHER_CTX_new(), 'EVP_CIPHER_CTX_free'); if (i.mode === 'wrap') X.EVP_CIPHER_CTX_set_flags(x.p, 1); const bad = () => S.error(X.ERR_get_error(), 'Failed to initialize cipher'); if (X.EVP_CipherInit_ex(x.p, c, 0, 0, 0, on ? 1 : 0) !== 1) throw bad();
        if (cts !== undefined && (!i.cts || during((a) => X.EVP_CIPHER_CTX_set_params(x.p, S.params({ cts_mode: cts }, a))) !== 1)) throw no('UNSUPPORTED_OPERATION', `${name} does not support the ctsMode option`); if (xts !== undefined && (i.mode !== 'xts' || during((a) => X.EVP_CIPHER_CTX_set_params(x.p, S.params({ xts_standard: xts }, a))) !== 1)) throw no('UNSUPPORTED_OPERATION', `${name} does not support the xtsStandard option`);
        if (auth) this.#prepare(x, name, v.length); if (!X.EVP_CIPHER_CTX_set_key_length(x.p, k.length)) throw no('INVALID_KEYLEN'); if (during((a) => X.EVP_CipherInit_ex(x.p, 0, 0, a.bytes(k), v.length ? a.bytes(v) : 0, on ? 1 : 0)) !== 1) throw bad(); this.#x = x;
      });
    }
    #prepare(x, name, size) {
      const { X } = S, i = this.#i, siv = i.mode === 'siv' || i.mode === 'gcm-siv'; if (!siv && X.EVP_CIPHER_CTX_ctrl(x.p, CTRL.iv, size, 0) <= 0) throw no('INVALID_IV'); if (i.mode === 'ccm') this.#most = size === 12 ? 16777215 : size === 13 ? 65535 : 2147483647; const n = this.#tagSize;
      if (n === NO_TAG) { if (i.mode === 'gcm') return; if (siv || i.chacha) this.#tagSize = 16; else throw no('INVALID_AUTH_TAG', `authTagLength required for ${name}`); return; }
      if (siv ? n !== 16 : i.mode === 'gcm' ? !gcmTag(n) : X.EVP_CIPHER_CTX_ctrl(x.p, CTRL.setTag, n, 0) <= 0) throw no('INVALID_AUTH_TAG', `Invalid authentication tag length: ${n}`);
    }
    getAuthTag() { return !this.#x && this.#on && this.#state === 2 ? buffer(new Uint8Array(this.#tag)) : undefined; }
    setAuthTag(t) {
      if (!this.#x || !aead(this.#i) || this.#on || this.#state) return false; const { mode } = this.#i; if ((mode === 'siv' || mode === 'gcm-siv') && this.#once) return false; t = view(t); const n = t.length; if (mode === 'gcm' ? (this.#tagSize !== NO_TAG && this.#tagSize !== n) || !gcmTag(n) : this.#tagSize !== n) throw no('INVALID_AUTH_TAG', `Invalid authentication tag length: ${n}`);
      if (mode === 'gcm' && this.#tagSize === NO_TAG && n !== 16 && !L.shortTagTold) { L.shortTagTold = true; L.process.emitWarning('Using AES-GCM authentication tags of less than 128 bits without specifying the authTagLength option when initializing decryption is deprecated.', 'DeprecationWarning', 'DEP0182'); }
      this.#tagSize = n; if (S.clean((X) => during((a) => X.EVP_CIPHER_CTX_ctrl(this.#x.p, CTRL.setTag, n, a.bytes(t)))) <= 0) return false; this.#state = 1; return true;
    }
    #fits(n) { if (n > this.#most) throw no('INVALID_MESSAGELEN'); }
    setAAD(b, plain) {
      const i = this.#i, siv = i.mode === 'siv'; if (!this.#x || !aead(i) || ((siv || i.mode === 'gcm-siv') && this.#once) || (siv && this.#aads >= 126)) return false; b = view(b);
      return S.clean((X) => during((a) => { const n = a.cell(); if (i.mode === 'ccm') { if (plain < 0) throw L.error(TypeError, 'ERR_MISSING_ARGS', 'options.plaintextLength required for CCM mode with AAD'); this.#fits(plain); if (X.EVP_CipherUpdate(this.#x.p, 0, n, 0, plain) !== 1) return false; } const ok = X.EVP_CipherUpdate(this.#x.p, 0, n, a.bytes(b), b.length) === 1; if (ok && siv) this.#aads++; return ok; }));
    }
    update(d, encoding) {
      d = input(d, encoding); return S.clean((X) => { const wrong = () => { X.ERR_clear_error(); return S.error(0, 'Trying to add data in unsupported state'); }; if (!this.#x) throw wrong(); const i = this.#i, { mode } = i, siv = mode === 'siv' || mode === 'gcm-siv', ccmBack = mode === 'ccm' && !this.#on, single = i.cts || mode === 'xts' || mode === 'wrap'; if (mode === 'ccm') this.#fits(d.length); if ((ccmBack || siv || single) && this.#once) throw wrong();
        const out = during((a) => { const at = a.bytes(d), n = a.cell(d.length + i.block); if (this.#on && mode === 'wrap' && X.EVP_CipherUpdate(this.#x.p, 0, n, at, d.length) !== 1) return undefined; const to = a.room(word(n) + 32), ok = X.EVP_CipherUpdate(this.#x.p, to, n, at, d.length) === 1; if (ccmBack || siv || (single && ok)) this.#once = true; if (!ok && !this.#on && (mode === 'ccm' || siv)) { this.#failed = true; return new Uint8Array(0); } return ok ? copyOf(to, word(n)) : undefined; }); if (!out) throw wrong(); return buffer(out); });
    }
    setAutoPadding(on = true) { return !!this.#x && S.clean((X) => X.EVP_CIPHER_CTX_set_padding(this.#x.p, on ? 1 : 0)) === 1; }
    final() {
      if (!this.#x) throw no('INVALID_STATE'); return S.clean((X) => {
        const i = this.#i, auth = aead(i), x = this.#x, { mode } = i, wrong = () => S.error(X.ERR_get_error(), auth ? 'Unsupported state or unable to authenticate data' : 'Unsupported state'); if ((mode === 'siv' || mode === 'gcm-siv' || i.cts || mode === 'xts' || mode === 'wrap') && !this.#once) { this.#x = null; throw wrong(); }
        if (!this.#on && i.chacha && this.#state !== 1) throw wrong(); let out = new Uint8Array(0), ok; if (!this.#on && mode === 'ccm') ok = this.#state === 1 && this.#once && !this.#failed;
        else ok = during((a) => { const n = a.cell(), to = a.room(i.block + 32); if (X.EVP_CipherFinal_ex(x.p, to, n) !== 1) return false; out = copyOf(to, word(n)); if (this.#on && auth) { if (this.#tagSize === NO_TAG) this.#tagSize = 16; const t = a.room(16); if (X.EVP_CIPHER_CTX_ctrl(x.p, CTRL.getTag, this.#tagSize, t) <= 0) return false; this.#tag = copyOf(t, this.#tagSize); this.#state = 2; } return true; });
        this.#x = null; if (!ok) throw wrong(); return buffer(out);
      });
    }
  }
  const getCipherInfo = (o, name, keyLength, ivLength) => S.clean((X) => {
    const c = typeof name === 'number' ? (() => { const sn = X.OBJ_nid2sn(name); return sn && X.EVP_get_cipherbyname(sn); })() : S.cipher(name); if (!c) return undefined; const i = about(c);
    if (keyLength !== undefined || ivLength !== undefined) { const x = own(X.EVP_CIPHER_CTX_new(), 'EVP_CIPHER_CTX_free'); X.EVP_CIPHER_CTX_set_flags(x.p, 1); if (X.EVP_CipherInit_ex(x.p, c, 0, 0, 0, 1) !== 1) return undefined; if (keyLength !== undefined) { if (!X.EVP_CIPHER_CTX_set_key_length(x.p, keyLength)) return undefined; i.key = keyLength; } if (ivLength !== undefined) { if (i.mode === 'ccm' ? ivLength < 7 || ivLength > 13 : i.mode === 'ocb' ? X.EVP_CIPHER_CTX_ctrl(x.p, CTRL.iv, ivLength, 0) <= 0 : i.mode !== 'gcm' && ivLength !== i.iv) return undefined; i.iv = ivLength; } }
    if (i.mode) o.mode = i.mode; o.name = i.nid ? textAt(X.OBJ_nid2ln(i.nid)) : i.name; if (/^(id-)?/.test(o.name)) o.name = o.name.toLowerCase() === o.name ? o.name : (i.nid ? o.name : o.name.toLowerCase()); if (i.nid) o.nid = i.nid; if (i.mode !== 'stream') o.blockSize = i.block; if (i.iv) o.ivLength = i.iv; o.keyLength = i.key; return o;
  });
  const runCipher = (name, on, key, iv, d, tagSize, aad) => { const c = new CipherBase(on, name, key, iv, tagSize ?? -1); if (aad?.length) c.setAAD(aad, d.length); let tag; if (tagSize !== undefined && !on) { if (d.length < tagSize) throw new Error('too short'); c.setAuthTag(S.part(d, d.length - tagSize)); d = S.part(d, 0, d.length - tagSize); } const a = c.update(d), b = c.final(); if (tagSize !== undefined && on) tag = c.getAuthTag(); const out = new Uint8Array(a.length + b.length + (tag?.length ?? 0)); out.set(a); out.set(b, a.length); if (tag) out.set(tag, a.length + b.length); return out.buffer; };
  const cipherJob = (name, configure, work) => jobClass(name, 'CIPHERREQUEST', configure, (p) => { try { return work(p); } catch { return jobFailed('Cipher job failed'); } });
  const VARIANTS = ['CTR', 'CBC', 'GCM', 'KW', 'OCB'].flatMap((m) => [128, 192, 256].map((n) => [`kKeyVariantAES_${m}_${n}`, m, n])), IV = new Uint8Array(8).fill(0xa6);
  const AESCipherJob = cipherJob('AESCipherJob', ([mode, handle, d, variant, iv, extra, aad]) => {
    const [, kind, bits] = VARIANTS.find(([n]) => V[n] === variant), p = { on: mode === V.kWebCryptoCipherEncrypt, key: handle, d: view(d), kind, name: `aes-${bits}-${kind.toLowerCase()}` }; if (kind === 'KW') return { ...p, name: `id-aes${bits}-wrap`, iv: IV }; p.iv = view(iv); const n = p.iv.length;
    if (kind === 'CTR' && (n !== 16 || !(extra > 0 && extra <= 128))) throw no('INVALID_COUNTER'); if (kind === 'CTR') p.bits = extra; if (kind === 'GCM' || kind === 'OCB') { if (!(extra <= 128)) throw no('INVALID_TAG_LENGTH'); p.tag = extra; p.aad = isBytes(aad) ? view(aad) : undefined; } if (kind === 'GCM' ? !n : kind === 'OCB' ? !n || n > 15 : n < 16) throw no('INVALID_IV'); return p;
  }, ({ on, key, d, kind, name, iv, bits, tag, aad }) => {
    if (kind === 'KW' && d.length < (on ? 16 : 24)) throw new Error('too short'); if (kind !== 'CTR') return runCipher(name, on, key, iv, d, tag, aad);
    // The counter has only its own bits, and starts over at nought without touching the others
    const blocks = BigInt(Math.ceil(d.length / 16)), all = 1n << BigInt(bits), full = iv.reduce((s, x) => s << 8n | BigInt(x), 0n), low = full & all - 1n; if (blocks > all) throw new Error('too long'); if (low + blocks <= all) return runCipher(name, on, key, iv, d);
    const first = Number(all - low) * 16, back = new Uint8Array(16); let x = full - low; for (let i = 15; i >= 0; i--) { back[i] = Number(x & 255n); x >>= 8n; } const a = new Uint8Array(runCipher(name, on, key, iv, S.part(d, 0, first))), b = new Uint8Array(runCipher(name, on, key, back, S.part(d, first))), out = new Uint8Array(d.length); out.set(a); out.set(b, a.length); return out.buffer;
  });
  const ChaCha20Poly1305CipherJob = cipherJob('ChaCha20Poly1305CipherJob', ([mode, handle, d, iv, aad]) => { if (view(iv).length !== 12) throw no('INVALID_IV'); return { on: mode === V.kWebCryptoCipherEncrypt, key: handle, d: view(d), iv: view(iv), aad: isBytes(aad) ? view(aad) : undefined }; }, ({ on, key, d, iv, aad }) => runCipher('chacha20-poly1305', on, key, iv, d, 16, aad));

  // ---- Hashes that aren't in values.js, and codes over a message
  const hashParams = (name, custom, a) => S.params({ ...(name && { 'function-name': { utf8: name } }), ...(custom && { customization: { utf8: custom } }) }, a);
  const startHash = (md, name, custom) => S.clean((X) => { const c = own(X.EVP_MD_CTX_new(), 'EVP_MD_CTX_free'); if (name || custom) { if (!during((a) => ['CSHAKE-128', 'CSHAKE-256'].some((n) => X.EVP_MD_is_a(md, a.text(n)))) || !during((a) => X.EVP_DigestInit_ex2(c.p, md, hashParams(name, custom, a)))) throw S.error(X.ERR_get_error(), 'Digest method not supported'); } else if (!X.EVP_DigestInit_ex(c.p, md, 0)) throw S.error(X.ERR_get_error(), 'Digest method not supported'); return c; });
  const usualSize = (md) => S.X.EVP_MD_get_size(md) || { SHAKE128: 16, SHAKE256: 32 }[textAt(S.X.OBJ_nid2sn(S.X.EVP_MD_get_type(md)))] || 0, isXof = (md) => (S.X.EVP_MD_get_flags(md) & 2) !== 0;
  const option = (x) => { if (x === undefined) return undefined; const b = view(x); if (b.includes(0)) throw invalid('Digest options must not contain null bytes'); return b; };
  const noXof = () => L.error(Error, 'ERR_OSSL_EVP_NOT_XOF_OR_INVALID_LENGTH', 'error:030000B2:digital envelope routines::not XOF or invalid length');
  class Hash {                                                 // the same shape as the one in values.js, for all others
    constructor(a, size, id, cache, name, custom) {
      if (a instanceof Hash) { this.md = a.md; this.c = S.clean((X) => { const c = own(X.EVP_MD_CTX_new(), 'EVP_MD_CTX_free'); X.EVP_MD_CTX_copy_ex(c.p, a.c.p); return c; }); } else { this.md = S.digest(a); if (!this.md) throw Object.assign(new Error('Digest method not supported')); this.c = startHash(this.md, option(name), option(custom)); }
      this.size = usualSize(this.md); if (size !== undefined && size !== this.size) { if (!isXof(this.md)) throw Object.assign(noXof(), { library: 'digital envelope routines', reason: 'not XOF or invalid length' }); this.size = size; } for (const k of ['md', 'c', 'size', 'out']) Object.defineProperty(this, k, { enumerable: false, writable: true });
    }
    update(d, encoding) { return !!this.c && updateHash(this.c.p, input(d, encoding)); }
    digest(encoding) { if (!this.out) { this.out = this.size ? finalHash(this.c.p, this.size, isXof(this.md)) : new Uint8Array(0); if (!this.out) throw S.error(S.X.ERR_get_error()); } return give(new Uint8Array(this.out), encoding); }
  }
  const hashOnce = (name, d, size, fn, custom) => { const md = S.digest(name); if (!md) throw new Error(`Digest method ${name} is not supported`); const xof = isXof(md), n = size ?? usualSize(md); if (!xof && size !== undefined && size !== usualSize(md)) throw new Error(`Output length ${size} is invalid for ${name}, which does not support XOF`); if (!n) return new Uint8Array(0); const c = startHash(md, option(fn), option(custom)); updateHash(c.p, d); return finalHash(c.p, n, xof); };
  const HashJob = jobClass('HashJob', 'HASHREQUEST', ([name, d, bits, fn, custom]) => ({ name, d: view(d), bits, fn, custom }), ({ name, d, bits, fn, custom }) => { const size = bits === undefined ? undefined : (bits + 7) >> 3, b = js.hash(name, d, size) ?? hashOnce(name, d, size, fn, custom); if (bits % 8) b[b.length - 1] &= 0xff << 8 - bits % 8; return arrayBuffer(b); });
  // TurboSHAKE and KangarooTwelve (RFC 9861), which OpenSSL doesn't have
  const turbo = (name, d, D, n) => (/128/.test(name) ? turboshake128 : turboshake256)(d, { D, dkLen: n });
  const TurboShakeJob = jobClass('TurboShakeJob', 'HASHREQUEST', ([name, D, n, d]) => ({ name, D, n, d: view(d) }), ({ name, D, n, d }) => n ? arrayBuffer(turbo(name, d, D, n)) : new ArrayBuffer(0));
  const lengthOf = (n) => { const l = []; for (let x = n; x > 0; x = Math.floor(x / 256)) l.unshift(x & 255); return Uint8Array.of(...l, l.length); }, joined = (...l) => { const r = new Uint8Array(l.reduce((n, b) => n + b.length, 0)); let at = 0; for (const b of l) { r.set(b, at); at += b.length; } return r; }, LEAF = 8192;
  const KangarooTwelveJob = jobClass('KangarooTwelveJob', 'HASHREQUEST', ([name, custom, n, d]) => ({ name, n, all: joined(view(d), custom === undefined ? new Uint8Array(0) : view(custom), lengthOf(custom === undefined ? 0 : view(custom).length)) }), ({ name, n, all }) => {
    if (!n) return new ArrayBuffer(0); if (all.length <= LEAF) return arrayBuffer(turbo(name, all, 7, n)); const leaves = []; for (let i = LEAF; i < all.length; i += LEAF) leaves.push(turbo(name, S.part(all, i, Math.min(all.length, i + LEAF)), 0x0b, /128/.test(name) ? 32 : 64));
    return arrayBuffer(turbo(name, joined(S.part(all, 0, LEAF), Uint8Array.of(3, 0, 0, 0, 0, 0, 0, 0), ...leaves, lengthOf(leaves.length), Uint8Array.of(255, 255)), 6, n));
  });
  const hmacOf = (name, key, d) => js.hmac(name, key, d) ?? mac('HMAC', key, d, { digest: name });
  // Every code goes through EVP_MAC
  function mac(name, key, d, params, size) { return S.clean((X) => during((a) => { const m = X.EVP_MAC_fetch(0, a.text(name), 0); if (!m) return undefined; const c = X.EVP_MAC_CTX_new(m); a.later(() => { X.EVP_MAC_CTX_free(c); X.EVP_MAC_free(m); }); if (X.EVP_MAC_init(c, a.bytes(key), key.length, S.params(params, a)) !== 1 || X.EVP_MAC_update(c, a.bytes(d), d.length) !== 1) return undefined; const n = size ?? X.EVP_MAC_CTX_get_mac_size(c), out = a.room(n), len = a.cell(); return X.EVP_MAC_final(c, out, len, n) === 1 ? copyOf(out, word(len)) : undefined; })); }
  class Hmac { init(name, key) { digestOf(name); const m = new Mac('hmac', -1, {}, key, name); L.hide(this, 'm', m); } update(d, e) { return this.m.update(d, e); } digest(e) { if (!this.m) return give(new Uint8Array(0), e); const { m } = this; this.m = null; return m.final(e); } }
  const HmacJob = jobClass('HmacJob', 'SIGNREQUEST', ([mode, name, handle, d, signature]) => { digestOf(name); return { mode, name, key: handle.key.bytes, d: view(d), signature: signature && view(signature) }; }, ({ mode, name, key, d, signature }) => { const m = hmacOf(name, key, d); if (!m) return jobFailed('Deriving bits failed'); return mode === V.kSignJobModeSign ? arrayBuffer(m) : m.length > 0 && same(m, signature); });
  const KmacJob = jobClass('KmacJob', 'SIGNREQUEST', ([mode, handle, name, custom, bits, d, signature]) => ({ mode, key: handle.key.bytes, name, custom: custom && view(custom), bits, d: view(d), signature: signature && view(signature) }), ({ mode, key, name, custom, bits, d, signature }) => { const m = bits % 8 ? undefined : mac(name, key, d, { size: { size: bits / 8 }, ...(custom?.length && { custom }) }, bits / 8); if (!m) return jobFailed('Deriving bits failed'); return mode === V.kSignJobModeSign ? arrayBuffer(m) : same(m, signature); });
  const macError = (text) => { const e = S.X.ERR_get_error(); return e ? S.error(e, text) : no('OPERATION_FAILED', text); };
  class Mac {
    #c = null; #size; #asked;
    constructor(name, id, cache, key, digest, cipher, iv, customization, salt, size) {
      S.clean((X) => during((a) => {
        const m = X.EVP_MAC_fetch(0, a.text(name), 0); X.ERR_clear_error(); if (!m) throw no('INVALID_MAC', `Invalid MAC: ${name}`); a.later(() => X.EVP_MAC_free(m)); const kind = name.toLowerCase(), need = (o) => invalid(`The property 'options.${o}' is required for ${kind.toUpperCase()}`); if (kind === 'hmac' && digest === undefined) throw need('digest'); if ((kind === 'cmac' || kind === 'gmac') && cipher === undefined) throw need('cipher'); if (kind === 'gmac' && !(iv && view(iv).length)) throw invalid("The property 'options.iv' must be non-empty for GMAC");
        const c = own(X.EVP_MAC_CTX_new(m), 'EVP_MAC_CTX_free'), can = X.EVP_MAC_CTX_settable_params(c.p), p = {}, put = (o, param, v, plain) => { if (v === undefined) return; const at = can && X.OSSL_PARAM_locate_const(can, a.text(param)); if (!at || word(at + 4) !== (plain ? 4 : 5)) throw invalid(`The property 'options.${o}' is not supported by MAC ${name}`); p[param] = plain ? v : view(v); };
        put('digest', 'digest', digest, true); put('cipher', 'cipher', cipher, true); put('iv', 'iv', iv); put('customization', 'custom', customization); put('salt', 'salt', salt); if (size !== undefined) { const at = can && X.OSSL_PARAM_locate_const(can, a.text('size')); if (at) p.size = { size }; else if (size !== undefined) p.size = undefined; }
        const k = secretOf(key); if (X.EVP_MAC_init(c.p, a.bytes(k), k.length, S.params(p, a)) !== 1) throw macError('Failed to initialize MAC'); this.#size = X.EVP_MAC_CTX_get_mac_size(c.p); this.#asked = size; if (size !== undefined && !('size' in p && p.size)) { if (size !== this.#size) throw invalid(`The property 'options.outputLength' is not supported by MAC ${name}`); } if (size !== undefined) this.#size = size; this.#c = c;
      }));
    }
    update(d, encoding) { d = input(d, encoding); if (!this.#c) return false; if (!d.length) return true; return S.clean((X) => { if (during((a) => X.EVP_MAC_update(this.#c.p, a.bytes(d), d.length)) === 1) return true; const e = X.ERR_get_error(); this.#c = null; if (e) throw S.error(e, 'Failed to update MAC'); return false; }); }
    final(encoding) { if (!this.#c) throw no('OPERATION_FAILED', 'MAC context is not initialized'); return S.clean((X) => { const c = this.#c; this.#c = null; const b = during((a) => { const out = a.room(this.#size), n = a.cell(); return X.EVP_MAC_final(c.p, out, n, this.#size) === 1 ? copyOf(out, word(n)) : undefined; }); if (!b) throw macError('Failed to finalize MAC'); if (this.#asked !== undefined && b.length !== this.#asked) throw no('OPERATION_FAILED', 'MAC returned an unexpected output length'); return give(b, encoding); }); }
  }

  // ---- Bits out of a password or a key
  const derive = (name, params, size) => S.clean((X) => during((a) => { const k = X.EVP_KDF_fetch(0, a.text(name), 0); if (!k) return undefined; const c = X.EVP_KDF_CTX_new(k); a.later(() => { X.EVP_KDF_CTX_free(c); X.EVP_KDF_free(k); }); const out = a.room(size); return X.EVP_KDF_derive(c, out, size, S.params(params, a)) > 0 ? copyOf(out, size) : undefined; }));
  const bits = (b) => b ? arrayBuffer(b) : jobFailed('Deriving bits failed');
  const PBKDF2Job = jobClass('PBKDF2Job', 'PBKDF2REQUEST', ([pass, salt, count, size, name]) => ({ pass: secretOf(pass), salt: view(salt), count, size, md: digestOf(name) }), ({ pass, salt, count, size, md }) => size ? bits(during((a) => { const out = a.room(size); return S.X.PKCS5_PBKDF2_HMAC(a.bytes(pass), pass.length, a.bytes(salt), salt.length, count, md, size, out) === 1 ? copyOf(out, size) : undefined; })) : new ArrayBuffer(0));
  const ScryptJob = jobClass('ScryptJob', 'SCRYPTREQUEST', ([pass, salt, N, r, p, most, size]) => { const big = [N, r, p, Math.trunc(most)].map((x) => BigInt.asIntN(64, BigInt(x))); S.X.ERR_clear_error(); if (S.X.EVP_PBE_scrypt(0, 0, 0, 0, ...big, 0, 0) !== 1) { const e = S.X.ERR_peek_last_error(); throw no('INVALID_SCRYPT_PARAMS', e ? `Invalid scrypt params: ${S.say(e)}` : undefined); } return { pass: secretOf(pass), salt: view(salt), big, size }; }, ({ pass, salt, big, size }) => size ? bits(during((a) => { const out = a.room(size); return S.X.EVP_PBE_scrypt(a.bytes(pass), pass.length, a.bytes(salt), salt.length, ...big, out, size) === 1 ? copyOf(out, size) : undefined; })) : new ArrayBuffer(0));
  const HKDFJob = jobClass('HKDFJob', 'DERIVEBITSREQUEST', ([name, key, salt, info, size]) => { const md = digestOf(name); if (size > 255 * S.X.EVP_MD_get_size(md)) throw no('INVALID_KEYLEN'); return { name, key: secretOf(key), salt: view(salt), info: view(info), size, n: S.X.EVP_MD_get_size(md) }; }, ({ name, key, salt, info, size, n }) => {
    if (!size) return new ArrayBuffer(0); const prk = hmacOf(name, salt.length ? salt : new Uint8Array(n), key), out = new Uint8Array(size); let last = new Uint8Array(0); if (!prk) return jobFailed('Deriving bits failed');
    for (let at = 0, i = 1; at < size; at += n, i++) { const b = new Uint8Array(last.length + info.length + 1); b.set(last); b.set(info, last.length); b[b.length - 1] = i; last = hmacOf(name, prk, b); out.set(S.part(last, 0, Math.min(last.length, size - at)), at); } return out.buffer;
  });
  const Argon2Job = jobClass('Argon2Job', 'ARGON2REQUEST', ([pass, salt, lanes, size, memcost, iter, secret, ad, type]) => ({ pass: secretOf(pass), salt: view(salt), lanes, size, memcost, iter, secret: view(secret), ad: view(ad), type }), ({ pass, salt, lanes, size, memcost, iter, secret, ad, type }) => size ? bits(derive({ [V.kTypeArgon2d]: 'ARGON2D', [V.kTypeArgon2i]: 'ARGON2I', [V.kTypeArgon2id]: 'ARGON2ID' }[type], { pass, salt, lanes, memcost, iter, ...(secret.length && { secret }), ...(ad.length && { ad }), threads: 1, version: 0x13 }, size)) : new ArrayBuffer(0));

  // ---- A secret that two have in common, and one that is packed for somebody
  const shared = (k, other) => context(k, (ctx, X) => { if (X.EVP_PKEY_derive_init(ctx) <= 0 || X.EVP_PKEY_derive_set_peer(ctx, other.p) <= 0) return undefined; return during((a) => { const n = a.cell(); if (X.EVP_PKEY_derive(ctx, 0, n) <= 0) return undefined; const size = word(n), out = a.room(size); if (X.EVP_PKEY_derive(ctx, out, n) <= 0) return undefined; const r = new Uint8Array(size); r.set(copyOf(out, word(n)), size - word(n)); return r; }); });
  const DHBitsJob = jobClass('DHBitsJob', 'DERIVEBITSREQUEST', (a, mode) => ({ open: anyFrom(a, 0).pkey, secret: privateFrom(a, 5).pkey, mode }), ({ open, secret, mode }) => { const r = shared(secret, open); if (r) return arrayBuffer(r); if (mode === V.kCryptoJobSync) { const e = S.X.ERR_get_error(); if (e) throw S.error(e, 'diffieHellman failed'); } return jobFailed('Deriving bits failed'); });
  const KEMEncapsulateJob = jobClass('KEMEncapsulateJob', 'DERIVEBITSREQUEST', (a, mode) => ({ k: anyFrom(a, 0).pkey, mode }), ({ k, mode }) => { const r = context(k, (ctx, X) => during((a) => { const n = a.cell(), m = a.cell(); if (X.EVP_PKEY_encapsulate_init(ctx, 0) <= 0 || X.EVP_PKEY_encapsulate(ctx, 0, n, 0, m) <= 0) return undefined; const box = a.room(word(n)), secret = a.room(word(m)); return X.EVP_PKEY_encapsulate(ctx, box, n, secret, m) > 0 ? [copyOf(secret, word(m)), copyOf(box, word(n))] : undefined; })); if (!r) { if (mode === V.kCryptoJobSync) throw no('OPERATION_FAILED', 'Failed to perform encapsulation'); S.X.ERR_clear_error(); return jobFailed('Deriving bits failed'); } return mode === V.kCryptoJobWebCrypto ? { sharedKey: r[0].buffer, ciphertext: r[1].buffer } : r.map(buffer); });
  const KEMDecapsulateJob = jobClass('KEMDecapsulateJob', 'DERIVEBITSREQUEST', (a, mode) => ({ k: privateFrom(a, 0).pkey, box: view(a[5]), mode }), ({ k, box, mode }) => { const r = context(k, (ctx, X) => X.EVP_PKEY_decapsulate_init(ctx, 0) > 0 ? twice('EVP_PKEY_decapsulate', ctx, box) : undefined); if (r) return buffer(r); if (mode === V.kCryptoJobSync) throw no('OPERATION_FAILED', 'Failed to perform decapsulation'); S.X.ERR_clear_error(); return jobFailed('Deriving bits failed'); });
  const point = (group, b, a) => { const { X } = S, p = X.EC_POINT_new(group); a.later(() => X.EC_POINT_free(p)); return X.EC_POINT_oct2point(group, p, a.bytes(b), b.length, 0) ? p : 0; };
  class ECDH {
    #k; constructor(curve) { S.clean((X) => { const nid = during((a) => X.OBJ_sn2nid(a.text(curve))); if (!nid) throw no('INVALID_CURVE'); const p = X.EC_KEY_new_by_curve_name(nid); if (!p) throw no('OPERATION_FAILED', 'Failed to create key using named curve'); this.#k = own(p, 'EC_KEY_free'); }); }
    get #group() { return S.X.EC_KEY_get0_group(this.#k.p); }
    generateKeys() { S.clean((X) => { if (!X.EC_KEY_generate_key(this.#k.p)) throw no('OPERATION_FAILED', 'Failed to generate key'); }); }
    computeSecret(b) { return S.clean((X) => during((a) => { if (!X.EC_KEY_check_key(this.#k.p)) throw no('INVALID_KEYPAIR'); const p = point(this.#group, view(b), a); if (!p) return 'ERR_CRYPTO_ECDH_INVALID_PUBLIC_KEY'; const n = (X.EC_GROUP_get_degree(this.#group) + 7) >> 3, out = a.room(n); if (X.ECDH_compute_key(out, n, p, this.#k.p, 0) <= 0) throw no('OPERATION_FAILED', 'Failed to compute ECDH key'); return buffer(copyOf(out, n)); })); }
    getPublicKey(form) { const p = S.X.EC_KEY_get0_public_key(this.#k.p); if (!p) throw no('OPERATION_FAILED', 'Failed to get ECDH public key'); return buffer(pointBytes(this.#group, p, form)); }
    getPrivateKey() { const d = S.X.EC_KEY_get0_private_key(this.#k.p); if (!d) throw no('OPERATION_FAILED', 'Failed to get ECDH private key'); return buffer(S.bytesOf(d)); }
    setPrivateKey(b) { S.clean((X) => during((a) => { const d = S.number(view(b), a), order = X.BN_new(); a.later(() => X.BN_free(order)); X.EC_GROUP_get_order(this.#group, order, 0); if (X.BN_is_zero(d) || X.BN_cmp(d, order) >= 0) throw no('INVALID_KEYTYPE', 'Private key is not valid for specified curve.'); const k = own(X.EC_KEY_dup(this.#k.p), 'EC_KEY_free'); if (!X.EC_KEY_set_private_key(k.p, d)) throw no('OPERATION_FAILED', 'Failed to convert BN to a private key'); const p = X.EC_POINT_new(this.#group); a.later(() => X.EC_POINT_free(p)); if (!X.EC_POINT_mul(this.#group, p, d, 0, 0, 0)) throw no('OPERATION_FAILED', 'Failed to generate ECDH public key'); if (!X.EC_KEY_set_public_key(k.p, p)) throw no('OPERATION_FAILED', 'Failed to set generated public key'); this.#k = k; })); }
    setPublicKey(b) { S.clean((X) => during((a) => { const p = point(this.#group, view(b), a); if (!p) throw no('OPERATION_FAILED', 'Failed to convert Buffer to EC_POINT'); if (!X.EC_KEY_set_public_key(this.#k.p, p)) throw no('OPERATION_FAILED', 'Failed to set EC_POINT as the public key'); })); }
  }
  const ECDHConvertKey = (b, curve, form) => S.clean((X) => during((a) => { b = view(b); if (!b.length) return ''; const nid = X.OBJ_sn2nid(a.text(curve)); if (!nid) throw no('INVALID_CURVE'); const g = X.EC_GROUP_new_by_curve_name(nid); if (!g) throw no('OPERATION_FAILED', 'Failed to get EC_GROUP'); a.later(() => X.EC_GROUP_free(g)); const p = point(g, b, a); if (!p) throw no('OPERATION_FAILED', 'Failed to convert Buffer to EC_POINT'); return buffer(pointBytes(g, p, form)); }));
  const raise = (lib, reason) => { S.X.ERR_new(); S.X.ERR_set_error(lib, reason, 0, 0); }, badGenerator = () => { raise(5, 101); return S.error(S.X.ERR_get_error(), 'Invalid generator'); };
  class DiffieHellman {
    #d; constructor(...a) { S.clean((X) => {
      if (a.length !== 2) throw L.error(TypeError, 'ERR_MISSING_ARGS', 'Constructor must have two arguments'); const [p, g] = a, dh = X.DH_new(), self = own(dh, 'DH_free'); this.#d = self;
      if (typeof p === 'number') { if (p < 2) { raise(5, 126); throw S.error(X.ERR_get_error(), 'Invalid prime length'); } if (typeof g !== 'number') throw L.error(TypeError, 'ERR_INVALID_ARG_TYPE', 'Second argument must be an int32'); if (g < 2) throw badGenerator(); if (!X.DH_generate_parameters_ex(dh, p, g, 0)) throw invalid('Invalid DH parameters'); return; }
      const bn = S.numberFor(view(p)); let gn; if (typeof g === 'number') { if (g < 2) throw badGenerator(); gn = X.BN_new(); X.BN_set_word(gn, g); } else { gn = S.numberFor(view(g)); if (X.BN_num_bits(gn) < 2) throw badGenerator(); } if (X.BN_num_bits(bn) >= 512 && X.BN_cmp(gn, bn) >= 0) throw badGenerator(); if (!X.DH_set0_pqg(dh, bn, 0, gn)) throw invalid('Invalid DH parameters');
    }); }
    #get(i) { const { X } = S, dh = this.#d.p; return i < 3 ? cells((a, b, c) => X.DH_get0_pqg(dh, a, b, c), 3)[i] : cells((a, b) => X.DH_get0_key(dh, a, b), 2)[i - 3]; }
    #say(i, missing) { const n = this.#get(i); if (!n) throw no('INVALID_STATE', missing); return buffer(S.bytesOf(n)); }
    generateKeys() { return S.clean((X) => { if (!X.DH_generate_key(this.#d.p)) throw no('OPERATION_FAILED', 'Key generation failed'); return this.getPublicKey(); }); }
    computeSecret(b) { return S.clean((X) => during((a) => { const key = S.number(view(b), a), codes = a.cell(); if (!X.DH_check_pub_key(this.#d.p, key, codes)) throw no('INVALID_KEYTYPE', 'Unspecified validation error'); const c = word(codes); if (c & 1) throw no('INVALID_KEYLEN', 'Supplied key is too small'); if (c & 2) throw no('INVALID_KEYLEN', 'Supplied key is too large'); if (c) throw no('INVALID_KEYTYPE', 'Supplied key is invalid'); const n = X.DH_size(this.#d.p), out = a.room(n); if (X.DH_compute_key_padded(out, key, this.#d.p) < 0) throw no('OPERATION_FAILED', 'Failed to compute shared secret'); return buffer(copyOf(out, n)); })); }
    getPrime() { return this.#say(0, 'p is null'); } getGenerator() { return this.#say(2, 'g is null'); } getPublicKey() { return this.#say(3, 'No public key - did you forget to generate one?'); } getPrivateKey() { return this.#say(4, 'No private key - did you forget to generate one?'); }
    setPublicKey(b) { S.clean((X) => { if (!X.DH_set0_key(this.#d.p, S.numberFor(view(b)), 0)) throw invalid('Invalid public key'); }); } setPrivateKey(b) { S.clean((X) => { if (!X.DH_set0_key(this.#d.p, 0, S.numberFor(view(b)))) throw invalid('Invalid private key'); }); }
    get verifyError() { return S.clean((X) => during((a) => { const c = a.cell(); if (!X.DH_check(this.#d.p, c)) throw no('OPERATION_FAILED', 'Checking DH parameters failed'); return word(c); })); }
  }
  class DiffieHellmanGroup extends DiffieHellman { constructor(name) { if (typeof name !== 'string') throw L.error(TypeError, 'ERR_INVALID_ARG_TYPE', 'Group name must be a string'); super(S.bytesOf(dhGroup(name)), 2); } }

  // ---- Primes
  const RandomPrimeJob = jobClass('RandomPrimeJob', 'RANDOMPRIMEREQUEST', ([size, safe, add, rem]) => { add &&= view(add); rem &&= view(rem); return during((a) => { const { X } = S, x = add && S.number(add, a), y = rem && S.number(rem, a); if ((add && !x) || (rem && !y)) throw no('OPERATION_FAILED', 'could not generate prime'); if (add) { if (X.BN_num_bits(x) > size) throw range('invalid options.add'); if (rem && X.BN_cmp(x, y) <= 0) throw range('invalid options.rem'); } return { size, safe, add, rem }; }); }, ({ size, safe, add, rem }) => during((a) => { const { X } = S, n = X.BN_new(), c = X.BN_CTX_new(); a.later(() => { X.BN_free(n); X.BN_CTX_free(c); }); return X.BN_generate_prime_ex2(n, size, safe ? 1 : 0, add ? S.number(add, a) : 0, rem ? S.number(rem, a) : 0, 0, c) ? arrayBuffer(S.bytesOf(n)) : jobFailed('Deriving bits failed'); }));
  const CheckPrimeJob = jobClass('CheckPrimeJob', 'CHECKPRIMEREQUEST', ([n, checks]) => { n = view(n); during((a) => { if (!S.number(n, a)) throw S.error(S.X.ERR_get_error(), 'BignumPointer'); }); return { n, checks }; }, ({ n }) => during((a) => { const { X } = S, c = X.BN_CTX_new(); a.later(() => X.BN_CTX_free(c)); const r = X.BN_check_prime(S.number(n, a), c, 0); return r < 0 ? jobFailed('Deriving bits failed') : r === 1; }));

  // ---- Certificates: crypto_x509.cc
  const derOf = (c) => written((bio) => S.X.i2d_X509_bio(bio, c.p) === 1), FLAGS = 0x1 | 0x2 | 0x10 | 4 << 16;       // ESC_2253, ESC_CTRL, UTF8_CONVERT and a line for each
  const parse = (b) => S.clean((X) => { let p = reading(b, (bio) => X.PEM_read_bio_X509_AUX(bio, 0, X.niat_pass(0), 0)); if (!p) { X.ERR_clear_error(); p = during((a) => X.d2i_X509(0, a.cell(a.bytes(b)), b.length)); if (!p) throw S.error(X.ERR_get_error()); } return own(p, 'X509_free'); });
  const line = (f) => { const b = written(f); return b && text(b); }, names = (get) => (x) => line((bio) => S.X.X509_NAME_print_ex(bio, S.X[get](x.p), 0, FLAGS) > 0), dates = (get) => (x) => line((bio) => S.X.ASN1_TIME_print(bio, S.X[get](x.p)) > 0), when = (get) => (x) => new Date(S.X.niat_time(S.X[get](x.p)) * 1000);
  const fingerprint = (name) => (x) => during((a) => { const out = a.room(64), n = a.cell(); return S.X.X509_digest(x.p, S.digest(name), out, n) ? Array.from(copyOf(out, word(n)), (c) => c.toString(16).padStart(2, '0').toUpperCase()).join(':') : undefined; });
  const alternatives = (x, legacy) => S.clean((X) => { let r; const b = written((bio) => { r = X.niat_alt_names(bio, x.p); }); if (r === 0) return undefined; if (r > 0) return text(b); if (legacy) return 'DNS:'; throw no('OPERATION_FAILED', 'Failed to format subject alternative name'); });
  const access = (x) => S.clean((X) => { let r; const b = written((bio) => { r = X.niat_info_access(bio, x.p); }); return r > 0 ? text(b) : undefined; }), usage = (x) => { let r; const b = written((bio) => { r = S.X.niat_usages(bio, x.p); }); return r ? text(b).split('\n').filter(Boolean) : undefined; };
  const serial = (x) => { const { X } = S, n = X.ASN1_INTEGER_to_BN(X.X509_get_serialNumber(x.p), 0); if (!n) return undefined; const s = X.BN_bn2hex(n), r = textAt(s); X.CRYPTO_free(s, 0, 0); X.BN_free(n); return r.toUpperCase(); };
  const nameObject = (name) => during((a) => { const o = { __proto__: null }, key = a.room(256), at = a.cell(); for (let i = 0; ; i++) { const n = S.X.niat_name_entry(name, i, key, 256, at); if (n === -1) return o; if (n === -2) throw no('OPERATION_FAILED', 'Failed to convert X509 name to UTF-8'); const k = textAt(key), v = text(copyOf(word(at), n)); S.X.CRYPTO_free(word(at), 0, 0); if (k in o) { if (Array.isArray(o[k])) o[k].push(v); else o[k] = [o[k], v]; } else o[k] = v; } });
  const matches = (f) => (x, name, flags, a) => S.X[f](x.p, a.text(name), new TextEncoder().encode(name).length, flags, ...(f === 'X509_check_host' ? [a.found = a.cell()] : []));
  const checker = (f) => function(name, flags) { const { cert } = certificates.get(this); return S.clean((X) => during((a) => { const r = matches(f)(cert, name, flags, a); if (r === 1) { const p = a.found && word(a.found); if (!p) return name; const s = textAt(p); X.CRYPTO_free(p, 0, 0); return s; } if (r === 0) return undefined; if (r === -2) throw invalid('Invalid name'); throw no('OPERATION_FAILED'); })); };
  const address = (s) => { if (/[\0%]/.test(s)) return undefined; const n = L.loaders.require('internal/net').isIP(s); if (n === 4) return Uint8Array.from(s.split('.'), Number); if (n !== 6) return undefined; s = s.replace(/(\d+)\.(\d+)\.(\d+)\.(\d+)$/, (_, a, b, c, d) => `${(a << 8 | b).toString(16)}:${(c << 8 | d).toString(16)}`); const [l, r] = s.split('::'), left = l ? l.split(':') : [], right = r ? r.split(':') : [], all = r === undefined ? left : [...left, ...Array(8 - left.length - right.length).fill('0'), ...right]; return Uint8Array.from(all.flatMap((h) => [parseInt(h, 16) >> 8, parseInt(h, 16) & 255])); };
  const legacy = (x) => {
    const { X } = S, o = { subject: nameObject(X.X509_get_subject_name(x.p)), issuer: nameObject(X.X509_get_issuer_name(x.p)), subjectaltname: alternatives(x, true), infoAccess: access(x), ca: X.X509_check_ca(x.p) === 1 }; const p = S.clean(() => X.X509_get0_pubkey(x.p)), type = p && kindOf(p)?.type; for (const k of ['modulus', 'exponent', 'pubkey', 'bits', 'valid_from', 'valid_to', 'fingerprint', 'fingerprint256', 'fingerprint512', 'ext_key_usage', 'serialNumber', 'raw', 'asn1Curve', 'nistCurve']) o[k] = undefined;
    if (type === 'rsa' || type === 'rsa-pss') { const rsa = X.EVP_PKEY_get0_RSA(p), [n, e] = cells((a, b, c) => X.RSA_get0_key(rsa, a, b, c), 3); o.modulus = line((bio) => X.BN_print(bio, n) === 1); o.exponent = `0x${line((bio) => X.BN_print(bio, e) === 1)}`; o.pubkey = buffer(written((bio) => { X.EVP_PKEY_up_ref(p); const k = own(p, 'EVP_PKEY_free'); void k; return X.i2d_PUBKEY_bio(bio, p) === 1; })); o.bits = X.BN_num_bits(n); }
    if (type === 'ec') { const ec = X.EVP_PKEY_get0_EC_KEY(p), g = X.EC_KEY_get0_group(ec), q = X.EC_KEY_get0_public_key(ec); if (q) o.pubkey = buffer(pointBytes(g, q, X.EC_KEY_get_conv_form(ec))); const n = X.EC_GROUP_order_bits(g); if (n > 0) o.bits = n; }
    Object.assign(o, { valid_from: dates('X509_get0_notBefore')(x), valid_to: dates('X509_get0_notAfter')(x), fingerprint: fingerprint('sha1')(x), fingerprint256: fingerprint('sha256')(x), fingerprint512: fingerprint('sha512')(x), ext_key_usage: usage(x), serialNumber: serial(x), raw: buffer(derOf(x)) });
    if (type === 'ec') { const nid = X.EC_GROUP_get_curve_name(X.EC_KEY_get0_group(X.EVP_PKEY_get0_EC_KEY(p))); if (nid) { o.asn1Curve = textAt(X.OBJ_nid2sn(nid)); o.nistCurve = textAt(X.EC_curve_nid2nist(nid)); } } return o;
  };
  const get = (f) => function() { return f(certificates.get(this).cert); };
  class NativeX509Certificate {
    constructor(x) { if (typeof x?.p === 'number') certificates.set(this, { cert: x }); else if (ArrayBuffer.isView(x)) certificates.set(this, { cert: parse(u8(x)) }); else if (certificates.has(x)) certificates.set(this, certificates.get(x)); else throw L.error(TypeError, 'ERR_INVALID_ARG_TYPE', 'value must be an X509CertificateHandle or BufferSource'); }
    checkIP(s, flags) { const b = address(s); if (!b) throw invalid('Invalid name'); const r = S.clean((X) => during((a) => X.X509_check_ip(certificates.get(this).cert.p, a.bytes(b), b.length, flags))); if (r === 1) return s; if (r === 0) return undefined; throw no('OPERATION_FAILED'); }
    checkIssued(o) { return S.clean((X) => X.X509_check_issued(certificates.get(o).cert.p, certificates.get(this).cert.p) === 0); }
    checkPrivateKey(h) { return S.clean((X) => X.X509_check_private_key(certificates.get(this).cert.p, h.key.pkey.p) === 1); } verify(h) { return S.clean((X) => X.X509_verify(certificates.get(this).cert.p, h.key.pkey.p) === 1); }
    publicKey() { return S.clean((X) => { const p = X.X509_get_pubkey(certificates.get(this).cert.p); if (!p) throw S.error(X.ERR_get_error()); return handleOf(new Key(PUBLIC, pkey(p))); }); } getIssuerCert() { return undefined; }
  }
  const signatureOf = (x, long) => { const { X } = S, o = X.niat_signature_object(x.p); if (!long) { const nid = X.OBJ_obj2nid(o); return nid ? textAt(X.OBJ_nid2ln(nid)) : undefined; } return during((a) => { const p = a.room(256); return X.OBJ_obj2txt(p, 256, o, 1) > 0 ? textAt(p) : undefined; }); };
  for (const [k, f] of Object.entries({ subject: names('X509_get_subject_name'), issuer: names('X509_get_issuer_name'), subjectAltName: (x) => alternatives(x), infoAccess: access, validFrom: dates('X509_get0_notBefore'), validTo: dates('X509_get0_notAfter'), validFromDate: when('X509_get0_notBefore'), validToDate: when('X509_get0_notAfter'), signatureAlgorithm: (x) => signatureOf(x, false), signatureAlgorithmOid: (x) => signatureOf(x, true), fingerprint: fingerprint('sha1'), fingerprint256: fingerprint('sha256'), fingerprint512: fingerprint('sha512'), keyUsage: usage, serialNumber: serial, pem: (x) => line((bio) => S.X.PEM_write_bio_X509(bio, x.p) === 1), raw: (x) => buffer(derOf(x)), checkCA: (x) => S.X.X509_check_ca(x.p) === 1, toLegacy: legacy })) NativeX509Certificate.prototype[k] = get(f);
  NativeX509Certificate.prototype.checkHost = checker('X509_check_host'); NativeX509Certificate.prototype.checkEmail = checker('X509_check_email');
  const createX509CertificateClass = (make) => { const r = make(NativeX509Certificate); InternalCertificate = r[1]; return r; };

  const parsePKCS12 = (b, pass) => S.clean((X) => during((a) => {
    if (pass !== undefined && view(pass).includes(0)) throw invalid('passphrase must not contain null bytes'); const [key, cert, ca] = [a.cell(), a.cell(), a.cell()], secret = pass === undefined ? 0 : a.text(text(view(pass)));
    const r = reading(typeof b === 'string' ? L.encode(b, 'utf8') : view(b), (bio) => X.niat_pkcs12(bio, secret, key, cert, ca)); if (r === 0) throw no('OPERATION_FAILED', 'Input is not a valid PKCS#12 structure');
    if (r < 0) { const e = X.ERR_get_error(), [lib, reason] = S.reasonOf(e); if (lib === 35 && reason === 112) throw no('OPERATION_FAILED', 'Input is not a valid PKCS#12 structure'); if (reason === 0x8010c || reason === 0xc010c) throw no('UNSUPPORTED_OPERATION', 'PKCS#12 bundle uses an unsupported algorithm; it may require the OpenSSL legacy provider'); throw S.error(e, 'Unable to parse PKCS#12 data'); }
    const more = []; for (let i = 0, x; word(ca) && (x = X.niat_certificate(word(ca), i)); i++) more.push(new NativeX509Certificate(own(x, 'X509_free'))); if (word(ca)) X.niat_certificates_free(word(ca)); return [word(key) ? handleOf(new Key(PRIVATE, pkey(word(key)))) : null, word(cert) ? new NativeX509Certificate(own(word(cert), 'X509_free')) : null, more];
  }));

  // ---- SPKAC, the form in which a browser once asked for a certificate
  const spkac = (b, f) => S.clean((X) => during((a) => { b = view(b); if (b.length > 0x7fffffff) throw range('spkac is too large'); const p = X.NETSCAPE_SPKI_b64_decode(a.bytes(b), b.length); if (!p) return undefined; try { return f(p, X, a); } finally { X.NETSCAPE_SPKI_free(p); } }));
  const certVerifySpkac = (b) => view(b).length ? spkac(b, (p, X) => { const k = X.NETSCAPE_SPKI_get_pubkey(p); if (!k) return false; const r = X.NETSCAPE_SPKI_verify(p, k) > 0; X.EVP_PKEY_free(k); return r; }) ?? false : '';
  const certExportPublicKey = (b) => view(b).length ? spkac(b, (p, X) => { const k = X.NETSCAPE_SPKI_get_pubkey(p); if (!k) return undefined; const r = written((bio) => X.PEM_write_bio_PUBKEY(bio, k) > 0); X.EVP_PKEY_free(k); return r && buffer(r); }) ?? '' : '', certExportChallenge = (b) => view(b).length ? spkac(b, (p, X, a) => { const at = a.cell(), n = X.ASN1_STRING_to_UTF8(at, X.niat_challenge(p)); if (n < 0) return undefined; const r = buffer(copyOf(word(at), n)); X.CRYPTO_free(word(at), 0, 0); return r; }) ?? '' : '';

  let fips = 0, turns = 0; Object.defineProperty(js, 'off', { get: () => fips === 1 });
  const setFipsCrypto = (on) => { if ((on ? 1 : 0) === fips) return; S.fips(on); fips = on ? 1 : 0; turns++; };
  return { secretOf, Hash, Hmac, hashOnce, all: {
    KeyObjectHandle, CipherBase, HashJob, HmacJob, KmacJob, TurboShakeJob, KangarooTwelveJob, parsePKCS12, Mac, AESCipherJob, ChaCha20Poly1305CipherJob, RSACipherJob, SignJob, Sign, Verify, RsaKeyPairGenJob, DsaKeyPairGenJob, EcKeyPairGenJob, NamedKeyPairGenJob, DhKeyPairGenJob, SecretKeyGenJob, RSAKeyExportJob: exportJob('RSAKeyExportJob'), ECKeyExportJob: exportJob('ECKeyExportJob', true), DHKeyExportJob: exportJob('DHKeyExportJob'),
    PBKDF2Job, ScryptJob, HKDFJob, Argon2Job, DHBitsJob, KEMEncapsulateJob, KEMDecapsulateJob, ECDH, ECDHConvertKey, DiffieHellman, DiffieHellmanGroup, RandomPrimeJob, CheckPrimeJob, getCipherInfo, publicEncrypt: publicCipher('EVP_PKEY_encrypt'), privateDecrypt: publicCipher('EVP_PKEY_decrypt', true), privateEncrypt: publicCipher('EVP_PKEY_sign', true), publicDecrypt: publicCipher('EVP_PKEY_verify_recover'),
    createNativeKeyObjectClass, createCryptoKeyClass, createX509CertificateClass, parseX509: (b) => new NativeX509Certificate(b), isKeyObject: (x) => keyObjects.has(x), isCryptoKey: (x) => cryptoKeys.has(x), isX509Certificate: (x) => certificates.has(x), isKeyAlgorithmAvailable: (name) => KINDS.some((k) => k.type === String(name).toLowerCase()),
    getKeyObjectSlots(x) { const k = keyObjects.get(x); if (!k) throw wrongThis('KeyObject'); return [k.type, handleOf(k)]; }, getCryptoKeySlots(x) { const l = cryptoKeys.get(x); if (!l) throw wrongThis('CryptoKey'); return [l[0], l[1], l[2], l[3], handleOf(l[4]), l[5] && handleOf(l[5]), l[6] && buffer(new Uint8Array(l[6]))]; },
    setFipsCrypto, getFipsCrypto: () => fips, getFipsCryptoGeneration: () => BigInt(turns), getCiphers: () => [...data.ciphers], getCurves: () => [...data.curves], getMacs: () => [...data.macs], certVerifySpkac, certExportPublicKey, certExportChallenge,
  } };
}
