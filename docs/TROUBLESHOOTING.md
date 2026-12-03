# Troubleshooting

## The PWA shows no devices or no temperatures

- Confirm you created a device in Settings → Devices and that it is not revoked.
- On the ESP32 serial console (115200 baud), check `net` is on, Wi-Fi is up, NTP has synced, and the API key and Worker URL are set. The key is never printed.
- A `401` on `/api/readings` usually means a bad key, a clock more than five minutes off, or a reused nonce. A `409` is a repeated nonce (retry is fine).
- The dashboard only shows fridges that exist in Settings. Assign a channel (1–10) and enable the fridge.

## Fridges still show simulated temperatures after I switched to real mode

The Worker stores the mode immediately, but the ESP32 only notices on the next POST (about one minute) and then refetches the config. Wait one or two minutes and refresh. If nothing changes, watch the serial log for `Config updated` and `mode=real`. Unconnected probes in real mode should appear as disconnected / sensor fault, not as a live temperature.

## The mains card shows a leftover voltage or “lost”

Leave mains monitoring off until the ZMPT101B is wired. A floating GPIO34 is not a real voltage. After wiring, trim the module and compare with a meter. The dashboard hides stale voltages (older than a few minutes) so a previous simulation reading is not shown as current.

## Alerts fire and I did not expect them

- Real mode with no probes → sensor-fault alerts (expected).
- Simulation still injects occasional door-open events (about two every two hours) unless you clear them with `fault <id> none`.
- “No data” means the Worker has not received a batch for longer than the configured timeout (device or fridge). Check Wi-Fi, power and the serial log.
- Power-outage alerts need the AC monitor enabled, a wired ZMPT101B, and usually a UPS so the device can still upload.

## Push notifications do not arrive

- Android: the PWA must have been allowed to notify; battery savers can pause the site.
- iPhone: the app must be on the Home Screen; Safari alone is not enough.
- Check Settings → Notifications for that phone, and that your user still exists.
- VAPID keys must match the ones used when the subscription was created; rotating VAPID keys requires users to enable push again.
- The cron trigger must be running (`* * * * *`) or resends and “no data” checks will not run.

## I cannot sign in / I forgot the only admin password

If you still have Wrangler access to the same D1 database, an administrator with CLI access can reset a password hash using the project’s password helper (`tools/user-sql.ts`) and a new password entered locally. Do not write passwords into the repository or into tickets. If `SETUP_TOKEN` is still set and there are zero users, `/setup` can create the first admin again.

## The logo or theme looks wrong after a deploy

Code defaults are the generic NullKnots brand. A live deployment must have its custom name, colours and logo seeded in D1 / R2 (Settings → Brand, or a one-time R2 + settings write). The NullKnots footer is supposed to stay visible.

## OTA did not install

- The first OTA-capable image must be flashed over USB. Older images have no updater.
- `-dev` builds ignore official updates until `ota allow-dev on`.
- Auto-update may be disabled in Settings → Device.
- The image must verify SHA-256 and the Ed25519 signature; a bad upload or the wrong public key will be rejected.
- After reboot the new image must reach the Worker within three minutes or it rolls back. Check Wi-Fi, DNS and the Worker URL.
- Watch the serial log for `[ota]` lines. The watchdog stays armed; a hung download should reset the board rather than brick it.

## D1 reports a high `rows_read` budget

Do not add queries that scan `readings` or `ac_samples` without `fridge_id` / `device_id` and a time range. Use the existing helpers and the hourly aggregate tables for long ranges.

## Wrangler talks to the wrong Cloudflare account

Unset `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` before every command, and confirm `wrangler whoami` shows the account you intend to use.

## I cannot reach the SoftAP portal

- It only exists after a long press of BOOT (~5 s), after typing `portal` on the serial console, or when the board has no stored Wi-Fi. It closes after 5 minutes.
- SSID `FridgeMonitor`, password `nullknots-setup` (see [FIRMWARE.md](FIRMWARE.md#softap-setup-portal)). Some phones drop a Wi-Fi network that has no internet; accept “stay connected” and open `http://192.168.4.1`.

## The build fails with `secrets.h: No such file`

Copy `firmware/include/secrets.h.template` to `firmware/include/secrets.h`. The placeholder values are fine for a compile-only test.

## The Worker rejects `wrangler deploy`

`wrangler.jsonc` is not in the repository (it holds your own ids). Copy `worker/wrangler.example.jsonc` to `worker/wrangler.jsonc` and replace every `<PLACEHOLDER>`. Run `npm run build` first so `dist/client` exists.
