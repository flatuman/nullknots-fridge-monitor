#pragma once

#include <cstdint>

// Ed25519 public key used to verify OTA images (the signature is over the raw
// 32-byte SHA-256 of the firmware .bin).
//
// This is an all-zero PLACEHOLDER: with it, every OTA image is rejected.
// Generate your own key pair with `python3 scripts/gen_ota_key.py`, which
// rewrites this file. The private key never goes in the repository; it is
// stored as the GitHub Actions secret OTA_SIGNING_KEY.
static const uint8_t OTA_PUBLIC_KEY[32] = {
  0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
  0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00
};
