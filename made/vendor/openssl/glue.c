// What can't be called from outside: macros, callbacks, and going through OpenSSL's own structures. The rest of openssl.wasm is OpenSSL
// as it is. The printing of names follows ncrypto, Node's own layer over OpenSSL.
#include <string.h>
#include <openssl/asn1.h>
#include <openssl/bio.h>
#include <openssl/err.h>
#include <openssl/pem.h>
#include <openssl/pkcs12.h>
#include <openssl/provider.h>
#include <openssl/rsa.h>
#include <openssl/x509v3.h>
#define OUT(name) __attribute__((export_name(#name))) name

typedef struct { const char *data; int len; } Pass;
static int with_pass(char *buf, int size, int rw, void *u) { const Pass *p = u; if (!p || size < p->len) return -1; memcpy(buf, p->data, p->len); return p->len; }
static int no_pass(char *buf, int size, int rw, void *u) { return 0; }
pem_password_cb *OUT(niat_pass)(int has) { return has ? with_pass : no_pass; }

// Seconds since 1970, or NaN
double OUT(niat_time)(const ASN1_TIME *t) { ASN1_TIME *zero = ASN1_TIME_set(NULL, 0); int days, secs; double r = __builtin_nan(""); if (zero && t && ASN1_TIME_diff(&days, &secs, zero, t)) r = days * 86400.0 + secs; ASN1_TIME_free(zero); return r; }

static int is_safe(const char *s, size_t n, int utf8) {
  for (size_t i = 0; i < n; i++) { char c = s[i]; if (c == '"' || c == '\\' || c == ',' || c == '\'') return 0; if (utf8) { if ((unsigned char)c < ' ' || c == '\x7f') return 0; } else if (c < ' ' || c > '~') return 0; }
  return 1;
}
static void print_alt(BIO *out, const char *s, size_t n, int utf8, const char *prefix) {
  if (is_safe(s, n, utf8)) { if (prefix) BIO_printf(out, "%s:", prefix); BIO_write(out, s, n); return; }
  BIO_puts(out, "\""); if (prefix) BIO_printf(out, "%s:", prefix);
  for (size_t j = 0; j < n; j++) {
    char c = s[j];
    if (c == '\\') BIO_puts(out, "\\\\"); else if (c == '"') BIO_puts(out, "\\\"");
    else if ((c >= ' ' && c != ',' && c <= '~') || (utf8 && (c & 0x80))) BIO_write(out, &c, 1);
    else { static const char hex[] = "0123456789abcdef"; char u[] = { '\\', 'u', '0', '0', hex[(c & 0xf0) >> 4], hex[c & 0x0f] }; BIO_write(out, u, sizeof(u)); }
  }
  BIO_puts(out, "\"");
}
static void print_latin1(BIO *out, const ASN1_IA5STRING *n) { print_alt(out, (const char *)n->data, n->length, 0, NULL); }
static int print_general(BIO *out, const GENERAL_NAME *gen) {
  switch (gen->type) {
    case GEN_DNS: BIO_puts(out, "DNS:"); print_latin1(out, gen->d.dNSName); return 1;
    case GEN_EMAIL: BIO_puts(out, "email:"); print_latin1(out, gen->d.rfc822Name); return 1;
    case GEN_URI: BIO_puts(out, "URI:"); print_latin1(out, gen->d.uniformResourceIdentifier); return 1;
    case GEN_DIRNAME: {
      BIO *tmp = BIO_new(BIO_s_mem()); char *p; if (X509_NAME_print_ex(tmp, gen->d.dirn, 0, XN_FLAG_ONELINE & ~ASN1_STRFLGS_ESC_MSB & ~XN_FLAG_SPC_EQ) < 0) { BIO_free(tmp); return 0; }
      long n = BIO_get_mem_data(tmp, &p); BIO_puts(out, "DirName:"); print_alt(out, p, n, 1, NULL); BIO_free(tmp); return 1; }
    case GEN_IPADD: {
      BIO_puts(out, "IP Address:"); const ASN1_OCTET_STRING *ip = gen->d.ip; const unsigned char *b = ip->data;
      if (ip->length == 4) BIO_printf(out, "%d.%d.%d.%d", b[0], b[1], b[2], b[3]); else if (ip->length == 16) for (int j = 0; j < 8; j++) BIO_printf(out, j ? ":%X" : "%X", b[2 * j] << 8 | b[2 * j + 1]); else BIO_printf(out, "<invalid length=%d>", ip->length);
      return 1; }
    case GEN_RID: { char oid[256]; OBJ_obj2txt(oid, sizeof(oid), gen->d.rid, 1); BIO_printf(out, "Registered ID:%s", oid); return 1; }
    case GEN_OTHERNAME: {
      int utf8 = 1; const char *prefix = NULL; int nid = OBJ_obj2nid(gen->d.otherName->type_id);
      switch (nid) { case NID_id_on_SmtpUTF8Mailbox: prefix = "SmtpUTF8Mailbox"; break; case NID_XmppAddr: prefix = "XmppAddr"; break; case NID_SRVName: prefix = "SRVName"; utf8 = 0; break; case NID_ms_upn: prefix = "UPN"; break; case NID_NAIRealm: prefix = "NAIRealm"; break; }
      int type = gen->d.otherName->value->type; if (!prefix || (utf8 && type != V_ASN1_UTF8STRING) || (!utf8 && type != V_ASN1_IA5STRING)) { BIO_puts(out, "othername:<unsupported>"); return 1; }
      BIO_puts(out, "othername:"); const ASN1_STRING *v = gen->d.otherName->value->value.asn1_string; print_alt(out, (const char *)v->data, v->length, utf8, prefix); return 1; }
    case GEN_X400: BIO_puts(out, "X400Name:<unsupported>"); return 1;
    case GEN_EDIPARTY: BIO_puts(out, "EdiPartyName:<unsupported>"); return 1;
  }
  return 0;
}
// 1: printed, 0: there is none, -1: it can't be read
int OUT(niat_alt_names)(BIO *out, X509 *cert) {
  int at = X509_get_ext_by_NID(cert, NID_subject_alt_name, -1); if (at < 0) return 0;
  GENERAL_NAMES *names = X509V3_EXT_d2i(X509_get_ext(cert, at)); if (!names) return -1; int ok = 1;
  for (int i = 0; i < sk_GENERAL_NAME_num(names) && ok; i++) { if (i) BIO_puts(out, ", "); if (!print_general(out, sk_GENERAL_NAME_value(names, i))) ok = -1; }
  sk_GENERAL_NAME_pop_free(names, GENERAL_NAME_free); return ok;
}
int OUT(niat_info_access)(BIO *out, X509 *cert) {
  int at = X509_get_ext_by_NID(cert, NID_info_access, -1); if (at < 0) return 0;
  AUTHORITY_INFO_ACCESS *l = X509V3_EXT_d2i(X509_get_ext(cert, at)); if (!l) return -1; int ok = 1;
  for (int i = 0; i < sk_ACCESS_DESCRIPTION_num(l) && ok > 0; i++) { ACCESS_DESCRIPTION *d = sk_ACCESS_DESCRIPTION_value(l, i); if (i) BIO_puts(out, "\n"); char name[80]; i2t_ASN1_OBJECT(name, sizeof(name), d->method); BIO_printf(out, "%s - ", name); if (!print_general(out, d->location)) ok = -1; }
  sk_ACCESS_DESCRIPTION_pop_free(l, ACCESS_DESCRIPTION_free); return ok;
}
// What a key may be used for, as numbers with a new line after each
int OUT(niat_usages)(BIO *out, X509 *cert) {
  EXTENDED_KEY_USAGE *l = X509_get_ext_d2i(cert, NID_ext_key_usage, NULL, NULL); if (!l) return 0; char b[256];
  for (int i = 0; i < sk_ASN1_OBJECT_num(l); i++) if (OBJ_obj2txt(b, sizeof(b), sk_ASN1_OBJECT_value(l, i), 1) >= 0) BIO_printf(out, "%s\n", b);
  sk_ASN1_OBJECT_pop_free(l, ASN1_OBJECT_free); return 1;
}
// One entry of a name: its short name goes into `out`, and its text comes back as UTF-8. -1 at the end, -2 if it isn't text
int OUT(niat_name_entry)(X509_NAME *name, int i, char *key, int size, unsigned char **text) {
  if (i >= X509_NAME_entry_count(name)) return -1; X509_NAME_ENTRY *e = X509_NAME_get_entry(name, i); const ASN1_OBJECT *o = X509_NAME_ENTRY_get_object(e); int nid = OBJ_obj2nid(o);
  if (nid != NID_undef) strncpy(key, OBJ_nid2sn(nid), size); else OBJ_obj2txt(key, size, o, 1); int n = ASN1_STRING_to_UTF8(text, X509_NAME_ENTRY_get_data(e)); return n < 0 ? -2 : n;
}
const ASN1_OBJECT *OUT(niat_signature_object)(X509 *cert) { const X509_ALGOR *a; const ASN1_OBJECT *o; X509_get0_signature(NULL, &a, cert); X509_ALGOR_get0(&o, NULL, NULL, a); return o; }
ASN1_IA5STRING *OUT(niat_challenge)(NETSCAPE_SPKI *s) { return s->spkac->challenge; }
// What a key for RSA-PSS allows: the hash, the hash of its mask, and the length of the salt. 0 if it allows everything
int OUT(niat_pss)(const RSA *rsa, int *out) {
  const RSA_PSS_PARAMS *p = RSA_get0_pss_params(rsa); if (!p) return 0; const ASN1_OBJECT *o; out[0] = out[1] = 0; out[2] = 20;
  if (p->hashAlgorithm) { X509_ALGOR_get0(&o, NULL, NULL, p->hashAlgorithm); out[0] = OBJ_obj2nid(o); } if (p->maskHash) { X509_ALGOR_get0(&o, NULL, NULL, p->maskHash); out[1] = OBJ_obj2nid(o); } if (p->saltLength) out[2] = ASN1_INTEGER_get(p->saltLength); return 1;
}
// 1: opened, 0: it is something else, -1: it doesn't open
int OUT(niat_pkcs12)(BIO *in, const char *pass, EVP_PKEY **key, X509 **cert, STACK_OF(X509) **ca) { PKCS12 *p = d2i_PKCS12_bio(in, NULL); if (!p) return 0; int ok = PKCS12_parse(p, pass, key, cert, ca); PKCS12_free(p); return ok ? 1 : -1; }
X509 *OUT(niat_certificate)(STACK_OF(X509) *l, int i) { X509 *x = i < sk_X509_num(l) ? sk_X509_value(l, i) : NULL; if (x) X509_up_ref(x); return x; }
void OUT(niat_certificates_free)(STACK_OF(X509) *l) { sk_X509_pop_free(l, X509_free); }
