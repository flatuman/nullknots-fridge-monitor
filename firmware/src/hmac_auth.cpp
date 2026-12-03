#include "hmac_auth.h"

#include <esp_system.h>
#include <mbedtls/md.h>
#include <mbedtls/sha256.h>
#include <cstring>

static void toHex(const uint8_t* in, size_t n, char* out) {
  static const char kHex[] = "0123456789abcdef";
  for (size_t i = 0; i < n; ++i) {
    out[i * 2] = kHex[(in[i] >> 4) & 0x0F];
    out[i * 2 + 1] = kHex[in[i] & 0x0F];
  }
  out[n * 2] = '\0';
}

bool sha256Hex(const char* data, size_t len, char out_hex[65]) {
  if (out_hex == nullptr) {
    return false;
  }
  uint8_t hash[32];
  const unsigned char* ptr = reinterpret_cast<const unsigned char*>(data ? data : "");
  if (mbedtls_sha256(ptr, len, hash, 0) != 0) {
    return false;
  }
  toHex(hash, 32, out_hex);
  return true;
}

bool hmacSha256Hex(const char* key, const char* data, size_t data_len, char out_hex[65]) {
  if (key == nullptr || out_hex == nullptr) {
    return false;
  }
  const mbedtls_md_info_t* info = mbedtls_md_info_from_type(MBEDTLS_MD_SHA256);
  if (info == nullptr) {
    return false;
  }
  uint8_t hmac[32];
  const unsigned char* ptr = reinterpret_cast<const unsigned char*>(data ? data : "");
  if (mbedtls_md_hmac(info, reinterpret_cast<const unsigned char*>(key), strlen(key), ptr,
                      data_len, hmac) != 0) {
    return false;
  }
  toHex(hmac, 32, out_hex);
  return true;
}

bool buildSignature(const char* api_key, const char* method, const char* path,
                    uint32_t timestamp_s, const char* nonce_hex, const char* body,
                    size_t body_len, char out_sig_hex[65]) {
  if (api_key == nullptr || method == nullptr || path == nullptr || nonce_hex == nullptr) {
    return false;
  }
  char body_hash[65];
  if (!sha256Hex(body, body_len, body_hash)) {
    return false;
  }
  char canonical[320];
  const int n = snprintf(canonical, sizeof(canonical), "%s\n%s\n%lu\n%s\n%s\n", method, path,
                         (unsigned long)timestamp_s, nonce_hex, body_hash);
  if (n <= 0 || static_cast<size_t>(n) >= sizeof(canonical)) {
    return false;
  }
  return hmacSha256Hex(api_key, canonical, static_cast<size_t>(n), out_sig_hex);
}

void randomNonceHex(char out_hex[33]) {
  uint8_t bytes[16];
  for (size_t i = 0; i < sizeof(bytes); i += 4) {
    const uint32_t r = esp_random();
    memcpy(bytes + i, &r, 4);
  }
  toHex(bytes, sizeof(bytes), out_hex);
}
