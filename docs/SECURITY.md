# Security notes

## Secrets: where each one lives

| Secret | Where | Never |
| --- | --- | --- |
| `VAPID_PRIVATE_KEY`, `DEVICE_KEY_MASTER`, `PASSWORD_PEPPER`, `SETUP_TOKEN`, `FIRMWARE_UPLOAD_TOKEN` | Worker secrets (`wrangler secret put`) and your password manager | in git, chat, tickets or `wrangler.jsonc` |
| `OTA_SIGNING_KEY` (Ed25519 private key) | GitHub Actions secret + offline backup | in git; losing it means re-flashing devices by USB |
| Per-device API key | shown once in Settings → Devices; stored on the device (NVS) | in git or logs; only a fingerprint is stored in D1 |
| Wi-Fi password, API key in `firmware/include/secrets.h` | local, gitignored file | committed |

`wrangler.jsonc`, `secrets.h`, `*.env` and `*.pem` are gitignored. Public values (VAPID public key, `OTA_PUBLIC_KEY`) are not secret.

## What protects what

- **Device → Worker:** every request is signed with HMAC-SHA256 over method, path, timestamp, nonce and body hash. Timestamps outside ±5 minutes and reused nonces are rejected. The device key is derived per device from `DEVICE_KEY_MASTER`; revoking a device invalidates it.
- **Transport:** HTTPS validated against a CA bundle in the firmware (no pinning); `setInsecure()` is never used.
- **Users:** PBKDF2-SHA256 over an HMAC with a secret pepper, minimum 12-character passwords, `__Host-` HttpOnly Secure SameSite=Strict session cookie, per-session CSRF token, login rate limiting.
- **OTA:** images are accepted only if the SHA-256 and the Ed25519 signature (public key compiled in) match. A new image must contact the Worker within three minutes or the board rolls back. The upload endpoint needs `FIRMWARE_UPLOAD_TOKEN`.
- **First admin:** `/setup` only works while no user exists and requires `SETUP_TOKEN`. Delete that secret afterwards if you like.

## SoftAP password

The setup portal password `nullknots-setup` is public by design (it is in this repository). The portal is open only for a deliberate window (no Wi-Fi stored, long-press BOOT, or serial `portal`) and closes after 5 minutes. Set up the device somewhere private, or change `PORTAL_AP_PASSWORD` in `firmware/include/config.h` before flashing.

## Physical and operational

- Anyone with USB access to the board can read its NVS (Wi-Fi and device key). Keep it in an enclosure.
- Mains wiring must be done by a qualified person. See [HARDWARE.md](HARDWARE.md).
- Back up your secrets file and the OTA private key; rotate the device key from Settings → Devices if a board is lost.

## Reporting a vulnerability

Please open a private security advisory on the repository (or contact the maintainers via https://nullknots.com) instead of a public issue.
