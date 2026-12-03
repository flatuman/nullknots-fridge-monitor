# Firmware (ESP32)

PlatformIO / Arduino firmware for an ESP32-WROOM-32D: DS18B20 probes, optional ZMPT101B mains monitor, HTTPS + HMAC uploads, SoftAP setup portal and signed OTA updates.

Start with the top-level [README](../README.md) and [docs/INSTALL.md](../docs/INSTALL.md). Details: [docs/FIRMWARE.md](../docs/FIRMWARE.md), [docs/HARDWARE.md](../docs/HARDWARE.md), [docs/api-contract.md](../docs/api-contract.md).

```bash
cp include/secrets.h.template include/secrets.h   # gitignored; edit it
pio run -e esp32dev                                # build
pio run -e esp32dev -t upload                      # flash over USB
pio device monitor -b 115200
```

Third-party: [Monocypher](lib/monocypher/LICENSE.md) (BSD-2-Clause / CC0) for Ed25519 verification.
