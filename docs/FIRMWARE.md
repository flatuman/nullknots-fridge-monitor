# Firmware: build, flash, serial console and OTA

## Build and first flash

You need [PlatformIO](https://platformio.org/) (CLI or the VS Code / Cursor extension) and a USB data cable.

1. Clone this repository.
2. Copy `include/secrets.h.template` to `include/secrets.h` (the file is gitignored). Fill in optional Wi-Fi and, if you already know them, the Worker URL and device id. **Never commit `secrets.h`.**
3. Build: `pio run -e esp32dev`.
4. Connect the board and flash: `pio run -e esp32dev -t upload --upload-port <port>`.
5. Open the serial monitor at 115200 baud: `pio device monitor -b 115200`.
6. Long-press BOOT (~5 s). Join the SoftAP `FridgeMonitor` (password `nullknots-setup` unless you changed it), and enter:
   - Wi-Fi SSID and password
   - Worker base URL, for example `https://<your-worker>.workers.dev`
   - Device id (must match the device created in the PWA)
   - Device API key (shown only once when you create or rotate the key in Settings → Devices)

The compiled default API URL is empty so a fresh clone does not point at someone else's Worker. Existing devices keep their URL and key in NVS.

Settings live in the NVS namespace `fridge`. Do not rename it once devices are in the field, or they would forget their configuration on the next boot.

### Partition table

`board_build.partitions = min_spiffs.csv` (4 MB flash): two app slots of about 1.9 MB and 128 KB SPIFFS. Flashing a *new* partition table can erase NVS. Ordinary firmware uploads do not.

## Serial commands

| Command | Meaning |
| --- | --- |
| `help` | List commands |
| `status` | Print the live table now |
| `fault <id\|all> <none\|warm\|disc>` | Inject a simulated fault (simulation mode only) |
| `reset` | Clear injected faults and local alarms |
| `net on` / `net off` | Enable or disable the network stack (NVS) |
| `portal` | Open the SoftAP now |
| `ota` | Show running / available firmware and flags |
| `ota check` | Try an update now (including `-dev` builds) |
| `ota allow-dev on\|off` | Allow automatic updates while running a `-dev` build (NVS) |

## OTA updates

1. Flash an OTA-capable image **once over USB**. After that, official releases are installed over the air.
2. Generate your own Ed25519 key pair: `python3 firmware/scripts/gen_ota_key.py ~/fridge-ota.pem`. It rewrites `firmware/include/ota_pubkey.h`, prints the public key (put it in the Worker variable `OTA_PUBLIC_KEY`) and writes the private key to the file you name. The private key is only ever stored as the GitHub Actions secret `OTA_SIGNING_KEY` (plus your own safe backup).
3. Set the GitHub Actions secrets `OTA_SIGNING_KEY`, `FIRMWARE_UPLOAD_TOKEN` (same value as the Worker secret of that name) and `WORKER_BASE_URL` (your Worker origin, no trailing slash).
4. Commit the new `ota_pubkey.h`, **flash that build over USB**, then tag a release: `git tag v1.0.1 && git push origin v1.0.1`. The workflow `.github/workflows/firmware-release.yml` builds with `FW_VERSION` taken from the tag, computes the SHA-256, signs the digest and uploads the `.bin` to `POST /api/firmware/release`.
5. The Worker advertises the version on `GET /api/device/config`. The device downloads `GET /api/device/firmware` (HMAC-authenticated), verifies the SHA-256 and the Ed25519 signature, writes the other app slot, reboots, and only marks the image valid after it has talked to the Worker again. If that does not happen within three minutes it rolls back.
6. Settings → Hardware in the app shows the installed and available versions, the optional build note and a switch for automatic updates.

The signature is Ed25519 over the **raw 32-byte SHA-256** of the `.bin`, not its hex encoding. Local helper: `firmware/scripts/sign_and_upload.py` (reads the private key from the environment and never prints it).

Builds whose version ends in `-dev` never auto-update unless you run `ota allow-dev on` on the serial console.

The Worker derives each device key from `DEVICE_KEY_MASTER` with the context string `nullknots-fridge/device-key/v1` (`worker/src/worker/devicesig.ts`). Do not change it after devices exist; every device key would become invalid.

## SoftAP setup portal

The portal is only for first-time setup or changing Wi-Fi. It opens automatically when no Wi-Fi credentials are stored, or when you hold BOOT (GPIO0) for about 5 s, or when you type `portal` on the serial console. It closes by itself after 5 minutes (`PORTAL_TIMEOUT_S`) or as soon as you save.

- SSID: `FridgeMonitor` (`PORTAL_AP_SSID` in `include/config.h`)
- Password: `nullknots-setup` (`PORTAL_AP_PASSWORD`, WPA2)

This password is public (it is in this repository). It only protects a short, deliberate setup window, but if you care, change it in `include/config.h` before flashing. Anyone within radio range during that window who knows it can read the Wi-Fi password you type, so do the setup somewhere private.
