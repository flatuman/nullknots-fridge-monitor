# Install guide

Everything below uses **your own** Cloudflare account, GitHub account and hardware. Nothing in this repository points at anyone else's resources. Allow about an hour for the first time.

## 0. Prerequisites

- A Cloudflare account (the free plan is enough) and Node.js 22+.
- Python 3.9+ and [PlatformIO Core](https://platformio.org/install/cli) (`pip install platformio`), plus `cryptography` (`pip install cryptography`).
- A GitHub account (private or public repository) if you want OTA releases.
- An ESP32-WROOM-32D DevKit and a data-capable USB cable. See [HARDWARE.md](HARDWARE.md) for the parts and wiring. You can start in simulation mode with only the board.

```bash
git clone <this repository> nullknots-fridge-monitor
cd nullknots-fridge-monitor
```

Use a throw-away shell so a token from another project cannot leak in. Every `wrangler` command below is written with this prefix:

```bash
W="env -u CLOUDFLARE_API_TOKEN -u CLOUDFLARE_ACCOUNT_ID npx wrangler"
cd worker && npm ci
$W login          # opens a browser; log in to YOUR account
$W whoami         # confirm it is the account you intend to use
```

## 1. Create the Cloudflare resources

```bash
$W d1 create fridge-monitor-db       # prints a database_id
$W r2 bucket create fridge-monitor-photos
cp wrangler.example.jsonc wrangler.jsonc   # gitignored
```

Edit `worker/wrangler.jsonc`:

- `d1_databases[0].database_id` → the id printed by `d1 create`.
- `vars.VAPID_SUBJECT` → `mailto:` an address you control (a public contact for push services, not a secret).
- `vars.OTA_PUBLIC_KEY` → filled in at step 4. Leave the placeholder for now.
- `account_id` is optional when you are logged in to one account.

If you rename the database or bucket, keep `database_name` / `bucket_name` in sync.

## 2. Migrate the database and set the secrets

```bash
$W d1 migrations apply fridge-monitor-db --remote
npx tsx tools/gen-secrets.ts ./secrets.env      # mode 600; prints no values
```

`secrets.env` now holds `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `DEVICE_KEY_MASTER` and `PASSWORD_PEPPER`. Add two more random values to it yourself:

```bash
echo "SETUP_TOKEN=$(openssl rand -hex 32)"           >> secrets.env
echo "FIRMWARE_UPLOAD_TOKEN=$(openssl rand -hex 32)" >> secrets.env
```

Upload each one (the command prompts for the value; copy it from `secrets.env`):

```bash
for k in VAPID_PUBLIC_KEY VAPID_PRIVATE_KEY DEVICE_KEY_MASTER PASSWORD_PEPPER SETUP_TOKEN FIRMWARE_UPLOAD_TOKEN; do
  $W secret put "$k"
done
```

> The Worker needs the secrets before the first deploy; `secret put` creates the Worker if it does not exist yet. Keep `secrets.env` in a password manager, never in git (`*.env` is gitignored). Losing `DEVICE_KEY_MASTER` invalidates every device key.

## 3. Build and deploy the Worker

```bash
npm run typecheck && npm test
npm run build            # builds the PWA into dist/client
$W deploy
```

Wrangler prints your URL, `https://fridge-monitor.<your-subdomain>.workers.dev`. Check that the cron trigger (`* * * * *`) is listed. To validate everything without deploying, use `$W deploy --dry-run`.

Create the first administrator: open `https://<your-worker>/`; the “Initial setup” form appears while no user exists. Enter `SETUP_TOKEN`, an email, a name and a password of at least 12 characters. Further users are created in Settings → Users. You may then delete `SETUP_TOKEN` (`$W secret delete SETUP_TOKEN`).

Open the app on your phone: it works in the browser right away, and “Add to Home Screen” installs it as a PWA. iPhone needs iOS 16.4+ and the installed app for notifications. Enable push in Settings → Notifications on each device.

Optional: Settings → Brand changes the app name, theme colour, background and logo. The default is the NullKnots theme. The “Developed by NullKnots” footer is fixed.

## 4. Generate the OTA signing key

```bash
cd ../firmware
python3 scripts/gen_ota_key.py ~/fridge-ota.pem
```

This writes the private key to `~/fridge-ota.pem` (mode 600), rewrites `firmware/include/ota_pubkey.h` with the public key, and prints `Worker OTA_PUBLIC_KEY = <64 hex chars>`. Put that value in `worker/wrangler.jsonc` → `vars.OTA_PUBLIC_KEY` and redeploy (`cd ../worker && npm run build && $W deploy`). Back up the PEM; never commit it.

## 5. Create a device in the app

Settings → Devices → add a device (for example id `fridge-monitor-01`). **Copy the API key now**; it is shown once and only a fingerprint is stored. Add your fridges in Settings and assign each to a channel (1–10).

## 6. Flash the board

```bash
cd firmware
cp include/secrets.h.template include/secrets.h     # gitignored
```

Edit `include/secrets.h` if you want to preset Wi-Fi, `API_BASE_URL` (your Worker URL), `DEVICE_ID` and `API_KEY`. Anything you leave as a placeholder is simply configured later in the portal. Then:

```bash
pio run -e esp32dev -t upload        # add --upload-port COM3 or /dev/ttyUSB0 if needed
pio device monitor -b 115200
```

The first OTA-capable image must go over USB. Probes are simulated until you switch to real mode in Settings → Hardware (do that only once the probes are wired; see [HARDWARE.md](HARDWARE.md)). Leave mains monitoring off until a ZMPT101B is wired and calibrated.

### SoftAP setup (Wi-Fi and device credentials)

If no Wi-Fi is stored, or if you hold the BOOT button (~5 s), the board opens a Wi-Fi access point:

1. On your phone join **`FridgeMonitor`**, password **`nullknots-setup`**.
2. The captive portal opens (or browse to `http://192.168.4.1`).
3. Choose your Wi-Fi, enter its password, then the Worker URL, device id and API key from step 5. Save.

The portal closes by itself after 5 minutes or on save. The password is public by design; see [SECURITY.md](SECURITY.md) and change `PORTAL_AP_PASSWORD` in `firmware/include/config.h` if you prefer. Within a minute the device should appear online in the app.

## 7. Set up OTA releases with GitHub Actions

1. Push this repository to your own GitHub repository.
2. Repository → Settings → Secrets and variables → Actions → add:
   - `OTA_SIGNING_KEY`: the entire contents of `~/fridge-ota.pem`
   - `FIRMWARE_UPLOAD_TOKEN`: the same value as the Worker secret
   - `WORKER_BASE_URL`: `https://<your-worker>.workers.dev` (no trailing slash)
3. Commit the regenerated `firmware/include/ota_pubkey.h`, **flash that build over USB once**, then publish a release:

   ```bash
   git tag v1.0.1 && git push origin v1.0.1
   ```

4. The workflow builds, signs and uploads the image. Settings → Hardware shows the available version; with auto-update on, the board installs it, reboots and confirms by contacting the Worker. Builds whose version ends in `-dev` never auto-update unless you type `ota allow-dev on` on the serial console.

Details and failure modes: [FIRMWARE.md](FIRMWARE.md#ota-updates), [TROUBLESHOOTING.md](TROUBLESHOOTING.md).

## 8. Verify

- App: the device is online, readings arrive about every minute, and the “simulation” banner is visible while in simulation mode.
- Serial: `status` prints the live table; `ota` prints running and available versions.
- Optional end-to-end check from your computer: `DEVICE_KEY=... npx tsx worker/tools/fake-esp32.ts --url https://<your-worker>.workers.dev send`.

## Uninstall

`$W delete`, `$W d1 delete fridge-monitor-db`, `$W r2 bucket delete fridge-monitor-photos` (empty it first).
