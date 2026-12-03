# API contract — ESP32 ↔ Worker (Fridge monitor)

The base URL is configured on the ESP32 (SoftAP portal / NVS), for example
`https://fridge-monitor.example.workers.dev`. No trailing slash.

All device routes live under `/api/...` and **require an HMAC-SHA256 signature**.
The firmware talks HTTPS with a CA bundle (ISRG Root X1/X2/YE and GTS Root R1–R4, no pinning)
and **never** calls `setInsecure()`.

The ESP32 network flag (`net_enabled` in NVS) is **on** by default (compiled
default, seeded into NVS on the first boot after flashing). It can be switched
with `net on` / `net off` on the serial port or the portal field.

Samples are taken every `sample_interval_ms` (15 s) and sent as one batch about
every 60 s (sooner if the offline queue holds 8 samples; retried every 15 s
after a failure).

The microcontroller's alarm evaluator is **debug-only** (serial table and the
payload `status` field). Authoritative alerts (push, confirmed persistence,
missing data) are decided by the Worker.

## HMAC-SHA256 authentication

Headers on every device request:

| Header | Description |
| --- | --- |
| `X-Device-Id` | Stable device identifier |
| `X-Timestamp` | Unix time in seconds (UTC, from NTP) |
| `X-Nonce` | 32 hex characters (16 random bytes), unique per request |
| `X-Signature` | HMAC-SHA256 as lowercase hex (64 characters) |

The server **must** reject the request if:

- `|now - X-Timestamp| > 300` seconds
- the nonce was reused in a recent window
- the `X-Device-Id` is unknown
- the signature does not match

### Canonical string

UTF-8, exactly five lines joined with `\n`, **including a trailing `\n`**:

```
{METHOD}\n{PATH}\n{X-Timestamp}\n{X-Nonce}\n{SHA256_HEX(body)}\n
```

- `METHOD`: `GET` or `POST` in uppercase
- `PATH`: absolute path **without** a query string (e.g. `/api/device/config`, `/api/readings`)
- If the body is empty (GET), `SHA256_HEX` is the SHA-256 of zero bytes:
  `e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855`
- `SHA256_HEX` and the signature are **lowercase** hex
- `X-Signature = hex(HMAC-SHA256(api_key, canonical_string))`

The API key (HMAC secret) is set in the SoftAP portal and stored in NVS.
It is never logged on the serial monitor.

## GET /api/device/config

The device calls this periodically once the network is enabled and the clock
has been synchronised with NTP. The response is **cached in NVS** and applied
live. If the GET fails or the network is off, the cache is used; if there is
no cache, the compiled defaults apply.

`200` response:

```json
{
  "device_id": "fridge-monitor-01",
  "config_version": 3,
  "sample_interval_ms": 15000,
  "ntp_server": "pool.ntp.org",
  "alarm_persist_samples": 4,
  "alarm_persist_ms": 60000,
  "alarm_clear_samples": 2,
  "fridges": [
    {
      "id": "chiller-1",
      "name": "Chiller 1",
      "type": "chiller",
      "nominal_min_c": 0,
      "nominal_max_c": 4,
      "alarm_min_c": -1,
      "alarm_max_c": 5,
      "clear_min_c": -0.5,
      "clear_max_c": 4.5
    }
  ]
}
```

- `type`: `"chiller"` or `"freezer"`.
- All five known chambers must be present (`chiller-1..3`, `freezer-1..2`). The
  device updates the entry whose `id` matches; unknown ids are ignored, and a
  missing chamber keeps its default.

Since firmware 1.1 the response also carries:

- `simulation_mode` (bool): `true` = simulated temperatures, `false` = real DS18B20 probes.
- `ac_monitor_enabled` (bool): sample the ZMPT101B and send `ac_voltage_v` / `ac_frequency_hz` / `ac_ok`.
- `hw_max_channels` (10) and, per fridge, `channel` (1–10, probe GPIO slot).
  Only enabled fridges are listed; the list **replaces** the device's channel list.
  Threshold fields may be `null` (= no limit).

## POST /api/readings

The device groups one or more samples in a `batch` (local ring buffer if Wi-Fi
is down or the POST fails). It does not send until NTP time is available.

Body:

```json
{
  "device_id": "fridge-monitor-01",
  "batch": [
    {
      "ts_ms": 1732470000123,
      "uptime_s": 123,
      "time_synced": true,
      "readings": [
        { "id": "chiller-1", "temp_c": 2.4375, "status": "ok" },
        { "id": "freezer-1", "temp_c": null, "status": "disconnected" }
      ]
    }
  ]
}
```

- `ts_ms`: UTC epoch in milliseconds.
- Optional per sample (only when the AC monitor is enabled): `ac_voltage_v`
  (RMS volts or `null`), `ac_frequency_hz` (hertz or `null`, from zero-crossings; ~50 Hz in simulation mode), `ac_ok` (bool), `ups_batt_v` (volts, if fitted).
- Optional top-level `meta`: `{ "fw": "1.1.0", "reset_reason": "POWERON", "sim": true }`.
- The `200` response includes the Worker's `config_version`; when it differs from
  the cached one the device fetches `GET /api/device/config` immediately.
- `temp_c`: full sensor precision (DS18B20 12-bit = 0.0625 °C steps, up to 4
  decimals, e.g. `2.4375`), or `null` if the reading is invalid (never `NaN` or `Inf`).
- `status` (local evaluator, debug only): `"ok"` | `"pending"` | `"alarm"` |
  `"disconnected"` | `"fault"`.
- `readings` order: the configuration table order (chiller-1..3, freezer-1..2).

`200` response: `{"ok":true}`. On 4xx/5xx or a network error, samples stay in
the ring buffer (the oldest is dropped if it is full) and are retried.

## Provisioning (summary)

SSID, Wi-Fi password, `device_id`, Worker URL and API key are set in a
password-protected SoftAP captive portal and stored in NVS (`Preferences`).
The portal shuts down once the device has connected, and reopens only on a
long press (~5 s) of BOOT/GPIO0, or — if the optional flag is on — after N
minutes without associating to the saved Wi-Fi.


## OTA firmware

`GET /api/device/config` includes a `firmware` object when a release has been published:

```json
"firmware": {
  "version": "1.2.0",
  "sha256": "<64 hex chars>",
  "size": 1245096,
  "signature": "<128 hex chars>",
  "auto_update": true
}
```

The signature is Ed25519 over the raw 32-byte SHA-256 of the `.bin` (not the hex string). Verify it with the public key compiled into the firmware.

`GET /api/device/firmware` (device HMAC, empty body) streams the image from R2. Path used in the canonical string is `/api/device/firmware` (no query string).

The readings `meta` object may include `build_note`, a short string shown in the PWA next to the firmware version.
