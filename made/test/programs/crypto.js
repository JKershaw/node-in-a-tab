// Nearly everything in crypto once, with nothing in what it prints that is another each time. test/version5.cjs compares it with the real Node
const PEM=`-----BEGIN CERTIFICATE-----
MIID6DCCAtCgAwIBAgIUFH02wcL3Qgben6tfIibXitsApCYwDQYJKoZIhvcNAQEL
BQAwejELMAkGA1UEBhMCVVMxCzAJBgNVBAgMAkNBMQswCQYDVQQHDAJTRjEPMA0G
A1UECgwGSm95ZW50MRAwDgYDVQQLDAdOb2RlLmpzMQwwCgYDVQQDDANjYTExIDAe
BgkqhkiG9w0BCQEWEXJ5QHRpbnljbG91ZHMub3JnMCAXDTIyMDkwMzIxNDAzN1oY
DzIyOTYwNjE3MjE0MDM3WjB9MQswCQYDVQQGEwJVUzELMAkGA1UECAwCQ0ExCzAJ
BgNVBAcMAlNGMQ8wDQYDVQQKDAZKb3llbnQxEDAOBgNVBAsMB05vZGUuanMxDzAN
BgNVBAMMBmFnZW50MTEgMB4GCSqGSIb3DQEJARYRcnlAdGlueWNsb3Vkcy5vcmcw
ggEiMA0GCSqGSIb3DQEBAQUAA4IBDwAwggEKAoIBAQDUVjIK+yDTgnCT3CxChO0E
37q9VuHdrlKeKLeQzUJW2yczSfNzX/0zfHpjY+zKWie39z3HCJqWxtiG2wxiOI8c
3WqWOvzVmdWADlh6EfkIlg+E7VC6JaKDA+zabmhPvnuu3JzogBMnsWl68lCXzuPx
deQAmEwNtqjrh74DtM+Ud0ulb//Ixjxo1q3rYKu+aaexSramuee6qJta2rjrB4l8
B/bU+j1mDf9XQQfSjo9jRnp4hiTFdBl2k+lZzqE2L/rhu6EMjA2IhAq/7xA2MbLo
9cObVUin6lfoo5+JKRgT9Fp2xEgDOit+2EA/S6oUfPNeLSVUqmXOSWlXlwlb9Nxr
AgMBAAGjYTBfMF0GCCsGAQUFBwEBBFEwTzAjBggrBgEFBQcwAYYXaHR0cDovL29j
c3Aubm9kZWpzLm9yZy8wKAYIKwYBBQUHMAKGHGh0dHA6Ly9jYS5ub2RlanMub3Jn
L2NhLmNlcnQwDQYJKoZIhvcNAQELBQADggEBAMM0mBBjLMt9pYXePtUeNO0VTw9y
FWCM8nAcAO2kRNwkJwcsispNpkcsHZ5o8Xf5mpCotdvziEWG1hyxwU6nAWyNOLcN
G0a0KUfbMO3B6ZYe1GwPDjXaQnv75SkAdxgX5zOzca3xnhITcjUUGjQ0fbDfwFV5
ix8mnzvfXjDONdEznVa7PFcN6QliFUMwR/h8pCRHtE5+a10OSPeJSrGG+FtrGnRW
G1IJUv6oiGF/MvWCr84REVgc1j78xomGANJIu2hN7bnD1nEMON6em8IfnDOUtynV
9wfWTqiQYD5Zifj6WcGa0aAHMuetyFG4lIfMAHmd3gaKpks7j9l26LwRPvI=
-----END CERTIFICATE-----
`;
const c=require('crypto'),fs=require('fs');const T=(n,f)=>{try{const r=f();console.log(n,typeof r==='string'?r.slice(0,300):r)}catch(e){console.log(n,'ERR',e.code,e.message,e.name)}};
T('rsa',()=>{const {publicKey,privateKey}=c.generateKeyPairSync('rsa',{modulusLength:1024});const s=c.sign('sha256',Buffer.from('hi'),privateKey);const pem=privateKey.export({type:'pkcs8',format:'pem',cipher:'aes-256-cbc',passphrase:'x'});const k=c.createPrivateKey({key:pem,passphrase:'x'});return [publicKey.asymmetricKeyDetails,c.verify('sha256',Buffer.from('hi'),publicKey,s),c.privateDecrypt(k,c.publicEncrypt(publicKey,Buffer.from('secret'))).toString(),k.equals(privateKey),publicKey.export({format:'jwk'}).e]});
T('nopass',()=>{const {privateKey}=c.generateKeyPairSync('ec',{namedCurve:'P-256'});const pem=privateKey.export({type:'pkcs8',format:'pem',cipher:'aes-256-cbc',passphrase:'x'});return c.createPrivateKey(pem)});
T('wrongpass',()=>{const {privateKey}=c.generateKeyPairSync('ec',{namedCurve:'P-256'});const pem=privateKey.export({type:'pkcs8',format:'pem',cipher:'aes-256-cbc',passphrase:'x'});return c.createPrivateKey({key:pem,passphrase:'y'})});
T('bad pem',()=>c.createPublicKey('nonsense'));
for(const t of ['ed25519','ed448','x25519','x448','ml-dsa-44','ml-kem-768','slh-dsa-sha2-128f'])T(t,()=>{const k=c.generateKeyPairSync(t);const j=k.privateKey.export({format:'jwk'});const r=[k.publicKey.asymmetricKeyType,Object.keys(j).join(),k.privateKey.export({type:'pkcs8',format:'der'}).length,k.publicKey.export({type:'spki',format:'der'}).length,c.createPrivateKey({key:j,format:'jwk'}).equals(k.privateKey)];if(/^ed|dsa/.test(t)){const s=c.sign(null,Buffer.from('a'),k.privateKey);r.push(s.length,c.verify(null,Buffer.from('a'),k.publicKey,s))}return r});
T('ec',()=>{const k=c.generateKeyPairSync('ec',{namedCurve:'secp256k1'});const s=c.createSign('SHA256').update('a').sign({key:k.privateKey,dsaEncoding:'ieee-p1363'});return [k.publicKey.asymmetricKeyDetails,s.length,c.createVerify('SHA256').update('a').verify({key:k.publicKey,dsaEncoding:'ieee-p1363'},s)]});
T('pss',()=>{const k=c.generateKeyPairSync('rsa-pss',{modulusLength:1024,hashAlgorithm:'sha256',saltLength:20});return k.publicKey.asymmetricKeyDetails});T('pss2',()=>c.generateKeyPairSync('rsa-pss',{modulusLength:1024}).publicKey.asymmetricKeyDetails);
T('dsa',()=>c.generateKeyPairSync('dsa',{modulusLength:1024,divisorLength:160}).publicKey.asymmetricKeyDetails);
T('dh',()=>{const a=c.createDiffieHellman(256),b=c.createDiffieHellman(a.getPrime(),a.getGenerator());a.generateKeys();b.generateKeys();return [a.computeSecret(b.getPublicKey()).equals(b.computeSecret(a.getPublicKey())),a.verifyError]});
T('group',()=>{const g=c.getDiffieHellman('modp14');g.generateKeys();return [g.getPrime().length,g.verifyError,g.getGenerator('hex')]});
T('ecdh',()=>{const a=c.createECDH('secp256k1');a.setPrivateKey('01'.repeat(32),'hex');return a.getPublicKey('hex','compressed')});
T('dhs',()=>{const a=c.generateKeyPairSync('x25519'),b=c.generateKeyPairSync('x25519');return c.diffieHellman({privateKey:a.privateKey,publicKey:b.publicKey}).length});
T('scrypt',()=>c.scryptSync('a','b',32).toString('hex'));T('scryptbad',()=>c.scryptSync('a','b',32,{N:3}));T('pbkdf2',()=>c.pbkdf2Sync('a','b',1000,32,'sha512').toString('hex'));T('hkdf',()=>Buffer.from(c.hkdfSync('sha512','k','s','i',64)).toString('hex'));
T('argon',()=>c.argon2Sync('argon2id',{message:'p',nonce:Buffer.alloc(16),parallelism:2,tagLength:32,memory:64,passes:3}).toString('hex'));
for(const n of ['aes-256-gcm','aes-128-ccm','chacha20-poly1305','aes-128-ocb'])T(n,()=>{const o={authTagLength:16},k=Buffer.alloc(c.getCipherInfo(n).keyLength,1),iv=Buffer.alloc(12,2);const x=c.createCipheriv(n,k,iv,o);x.setAAD(Buffer.from('aad'),{plaintextLength:5});const e=Buffer.concat([x.update('hello'),x.final()]);const y=c.createDecipheriv(n,k,iv,o);y.setAAD(Buffer.from('aad'),{plaintextLength:5});y.setAuthTag(x.getAuthTag());return [e.toString('hex'),x.getAuthTag().toString('hex'),y.update(e).toString()+y.final()]});
for(const n of ['aes-128-cbc','des-ede3-cbc','aes-256-xts','camellia-128-cbc','aes-192-cfb8','id-aes128-wrap','aes-256-siv',418,'nope'])T('info '+n,()=>JSON.stringify(c.getCipherInfo(n)));
T('baddecrypt',()=>{const d=c.createDecipheriv('aes-128-cbc',Buffer.alloc(16),Buffer.alloc(16));d.update(Buffer.alloc(16));return d.final()});
for(const h of ['shake128','sha3-256','blake2b512','sha512-256','md4','SHA-256','RSA-SHA1'])T(h,()=>c.createHash(h).update('a').digest('hex'));T('xof',()=>c.createHash('shake256',{outputLength:8}).update('a').digest('hex'));T('hash',()=>c.hash('sha3-512','a','base64'));T('hmac3',()=>c.createHmac('sha3-256','k').update('a').digest('hex'));
T('prime',()=>[c.checkPrimeSync(97n),c.checkPrimeSync(98n),c.generatePrimeSync(64).byteLength,c.generatePrimeSync(32,{safe:true,bigint:true})>1n]);
T('x509',()=>{const x=new c.X509Certificate(PEM);return [x.subject,x.issuer,x.subjectAltName,x.infoAccess,x.validFrom,x.validToDate,x.fingerprint256,x.keyUsage,x.serialNumber,x.ca,x.publicKey.asymmetricKeyType,x.verify(x.publicKey),x.checkIssued(x),x.checkHost('agent1'),x.signatureAlgorithm,x.signatureAlgorithmOid,x.toLegacyObject()]});
T('lists',()=>[c.getHashes().length,c.getCiphers().length,c.getCurves().length]);
(async()=>{const s=c.webcrypto.subtle;const k=await s.generateKey({name:'ECDSA',namedCurve:'P-384'},true,['sign','verify']);const g=await s.sign({name:'ECDSA',hash:'SHA-256'},k.privateKey,Buffer.from('a'));console.log(g.byteLength,await s.verify({name:'ECDSA',hash:'SHA-256'},k.publicKey,g,Buffer.from('a')),(await s.exportKey('pkcs8',k.privateKey)).byteLength,k.privateKey);
const r=await s.generateKey({name:'RSA-OAEP',modulusLength:1024,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},false,['encrypt','decrypt']);console.log(Buffer.from(await s.decrypt({name:'RSA-OAEP'},r.privateKey,await s.encrypt({name:'RSA-OAEP'},r.publicKey,Buffer.from('x')))).toString());await s.exportKey('pkcs8',r.privateKey).catch(e=>console.log(e.name,e.message));
c.generateKeyPair('rsa',{modulusLength:1024,publicKeyEncoding:{type:'pkcs1',format:'pem'},privateKeyEncoding:{type:'pkcs1',format:'pem'}},(e,a,b)=>console.log(e,a.split('\n')[0],b.split('\n')[0]))})();
