# Monocypher 4.0.2 (vendored)

Audited cryptographic library used only to verify Ed25519 signatures on OTA
firmware images. Standard Ed25519 (SHA-512) lives in the optional
`monocypher-ed25519` module (`crypto_ed25519_check`). Do not use
`crypto_eddsa_check` here: that variant hashes with BLAKE2b and will reject
signatures produced by OpenSSL, Python cryptography, or Web Crypto. Source: https://github.com/LoupVaillant/Monocypher
(tag 4.0.2). Dual-licensed: CC-0 or BSD-2-Clause (see LICENSE.md).
