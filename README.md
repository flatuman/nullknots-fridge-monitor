# NullKnots Fridge Monitor

Open-source temperature and mains monitoring for walk-in fridges, cold rooms and freezers. A cheap ESP32 reads up to ten DS18B20 probes (and optionally the AC mains voltage and frequency) and reports to a small Cloudflare Worker that you deploy to your own account. You watch it from an installable web app (PWA) that also works in any browser, and you get push notifications when something goes wrong.

Developed by [NullKnots](https://nullknots.com).

## Features

- 1–10 temperature channels, each with its own limits, calibration offset and hysteresis; alarms are decided server-side so a flaky device cannot hide a problem.
- Alerts for out-of-range temperature, probe faults, device not reporting, and mains outage / sag / surge / frequency drift (optional ZMPT101B).
- Web Push notifications on Android and on iPhone (installed PWA, iOS 16.4+).
- **Installable PWA** (add to the home screen) and **works in any modern browser** with no app store.
- Dashboard with gauges, history charts, alert list and a mains voltage / frequency log with peaks and faults.
- Simulation mode (no probes needed) to try everything before wiring hardware.
- Signed over-the-air firmware updates (Ed25519 + SHA-256, dual partitions, automatic rollback).
- HMAC-SHA256 device authentication, anti-replay, HTTPS with a CA bundle (never insecure mode).
- SoftAP captive portal for Wi-Fi setup, no reflashing to change Wi-Fi.
- White-label: app name, theme colour and logo are set from Settings. Default look is the NullKnots theme. English UI by default, Spanish included.
- Runs on Cloudflare's free tier for a handful of devices (D1 read budget is kept low on purpose).

## Architecture

```
                       HTTPS + HMAC-SHA256
   ┌───────────────┐   (outbound only)    ┌──────────────────────────────────────┐
   │ ESP32         │ ───────────────────▶ │ Cloudflare Worker (Hono, TypeScript) │
   │ DS18B20 x1-10 │ ◀─────────────────── │  ├─ D1   readings, alerts, users     │
   │ ZMPT101B (opt)│   config + signed    │  ├─ R2   photos, logo, firmware .bin │
   └───────────────┘   OTA image          │  ├─ Cron every minute (no-data,      │
          ▲                               │  │        push resend, housekeeping) │
          │ USB (first flash)             │  ├─ Web Push (VAPID)                 │
   ┌──────┴────────┐                      │  └─ serves the PWA                   │
   │ GitHub Actions│ build + sign + upload└───────────────┬──────────────────────┘
   │ (tag vX.Y.Z)  │ ────────────────────────────────────┘      │
   └───────────────┘                                            ▼
                                              Phone / PC: installable PWA or any browser
```

The ESP32 only makes outbound requests: no open ports, no VPN.

## Repository layout

| Path | Contents |
| --- | --- |
| [`firmware/`](firmware) | ESP32 firmware (PlatformIO, Arduino) |
| [`worker/`](worker) | Cloudflare Worker, D1 migrations and the PWA (Vite + Preact) |
| [`docs/`](docs) | Install guide, hardware, firmware, user guide, troubleshooting, security, API contract |

## Documentation

1. [Install guide (start here)](docs/INSTALL.md)
2. [Hardware: bill of materials, pin map, wiring, mains safety](docs/HARDWARE.md)
3. [Firmware: build, flash, serial console, OTA, SoftAP portal](docs/FIRMWARE.md)
4. [User guide](docs/USER_GUIDE.md)
5. [Troubleshooting](docs/TROUBLESHOOTING.md)
6. [Security notes](docs/SECURITY.md)
7. [Device API contract](docs/api-contract.md)

## Bill of materials (summary)

| Item | Qty | Rough price |
| --- | ---: | --- |
| ESP32-WROOM-32D DevKit (4 MB flash) | 1 | €8–15 |
| Waterproof DS18B20 probe | 1 per fridge | €2–5 each |
| 4.7 kΩ resistor | 1 per probe | cents |
| ZMPT101B AC voltage module (optional, mains monitoring) | 1 | €3–8 |
| Mini UPS for the ESP32 and the router (recommended) | 1 | €30–80 |
| Breadboard or screw-terminal breakout, jumper wires, USB data cable | – | €10–20 |

Full list, pin map and wiring: [docs/HARDWARE.md](docs/HARDWARE.md). **Mains wiring can kill; read the safety section first.**

## Quick start

```bash
git clone <this repository> && cd nullknots-fridge-monitor
# 1. Worker: see docs/INSTALL.md (Cloudflare account, D1, R2, secrets, deploy)
cd worker && cp wrangler.example.jsonc wrangler.jsonc && npm ci && npm run build
# 2. Firmware: copy firmware/include/secrets.h.template to secrets.h, build and flash
cd ../firmware && pio run -e esp32dev -t upload
```

The full walkthrough, including generating the VAPID and OTA keys, GitHub Actions secrets and the SoftAP password, is in [docs/INSTALL.md](docs/INSTALL.md).

## Status and scope

This is a monitoring aid, not a certified food-safety or electrical-safety device. Do not rely on it as your only control; see [docs/SECURITY.md](docs/SECURITY.md) and the mains warnings.

## License

[MIT](LICENSE) © NullKnots. The license can be changed by the copyright holder before wider distribution. Third-party code: [Monocypher](firmware/lib/monocypher/LICENSE.md) (BSD-2-Clause / CC0), plus the npm and PlatformIO dependencies under their own licenses.
