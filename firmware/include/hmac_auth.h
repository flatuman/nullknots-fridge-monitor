#pragma once

#include <Arduino.h>
#include <cstddef>
#include <cstdint>

// Signing per docs/api-contract.md
// canonical = METHOD\nPATH\nTIMESTAMP\nNONCE\nSHA256_HEX(body)\n
// X-Signature = hex(HMAC-SHA256(api_key, canonical))

bool sha256Hex(const char* data, size_t len, char out_hex[65]);
bool hmacSha256Hex(const char* key, const char* data, size_t data_len, char out_hex[65]);

// nonce_hex must be 33 bytes (32 hex chars + NUL). timestamp_s is UTC epoch seconds.
bool buildSignature(const char* api_key, const char* method, const char* path,
                    uint32_t timestamp_s, const char* nonce_hex, const char* body,
                    size_t body_len, char out_sig_hex[65]);

void randomNonceHex(char out_hex[33]);
