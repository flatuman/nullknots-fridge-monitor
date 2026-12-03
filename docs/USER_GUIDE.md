# User guide

The fridge monitor is a web app (PWA) you can install on Android or iPhone. This guide is for daily use. Default language is English; switch to Spanish in Settings. The change is remembered in the browser and, after you sign in, on the server for your user.

## Sign in and install

1. Open the Worker URL you were given and sign in with your email and password.
2. On Android, use the browser’s “Install app” / “Add to Home screen” prompt.
3. On iPhone, share → Add to Home Screen. Push notifications only work after the app is installed that way.
4. Enable notifications in Settings → Notifications on each phone that should receive alerts.

## Dashboard

- Each fridge shows its latest temperature, state (OK / pending / alarm / disconnected) and a photo if one was uploaded.
- The mains card shows voltage and frequency when the AC monitor is enabled and a fresh sample has arrived. If the last sample is stale, the large reading is hidden so a leftover value is not mistaken for a live one.
- A prominent banner appears when the device is in **simulation mode** (no real probes).
- Open a fridge for history and photos. Open the mains log (voltage and frequency, peaks, faults and how long each fault lasted) from the dashboard or from Settings → Device.

## Alerts

- Alerts stay open until someone acknowledges them (temperature, sensor fault, no data, power outage).
- Critical alerts can be re-sent until they are acknowledged, on the interval configured in Settings.
- You can choose to be notified when a condition recovers.
- Do not dismiss alerts you have not actually dealt with.

## Settings (overview)

What you can change depends on your role (admin vs user). Typical sections:

- **Notifications** — enable or disable push on this phone; recovery notifications.
- **Fridges** — names, type (chiller / freezer), assigned channel (1–10), thresholds, calibration offset, photo.
- **Device** — simulation vs real probes, mains monitor and its thresholds, firmware version and auto-update, link to the mains log.
- **General** — sample interval, alarm persistence, retention, display step, NTP server.
- **Users** — admin can add or remove users.
- **Devices** — admin can create an ESP32, rotate or revoke its key. The key is shown only once.
- **Account** — password, language.
- **Brand** — application name, colours, logo. The “Developed by NullKnots” footer cannot be changed.

## Simulation vs real mode

Use simulation to test the app and notifications without probes. In real mode the ESP32 reads the DS18B20 sensors; any assigned channel with no probe will go into a sensor-fault alert. Switch back only when you intend to. The device picks up the change on the next upload (about one minute).

## Mains log

The log lists voltage and frequency samples (raw for short ranges, hourly averages for longer ones), recorded peaks, and faults (outage, sag, surge, frequency out of range) with duration. A two-step confirmation is required to clear the log. Clearing is permanent.

## Firmware updates

Settings → Device shows the version the ESP32 last reported and any official version published by the maintainer. If automatic official updates are enabled, the device installs a newer signed image by itself, then keeps it only if it can talk to the Worker after reboot. Development builds (`-dev`) never update automatically until allowed from the serial console. The very first OTA-capable image must be flashed over USB.
