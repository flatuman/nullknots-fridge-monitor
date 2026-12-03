# Worker and PWA

Cloudflare Worker (Hono, TypeScript) + Preact PWA. Receives signed readings, evaluates alarms, stores history in D1, sends Web Push, serves the app and the signed firmware.

Start with the top-level [README](../README.md) and [docs/INSTALL.md](../docs/INSTALL.md).

```bash
cp wrangler.example.jsonc wrangler.jsonc   # gitignored; fill in your ids
npm ci
npm run typecheck && npm test
npm run build
npx wrangler deploy --dry-run              # validates the bundle without deploying
```

## D1 read-budget notes

Queries against `readings`, `ac_samples` and `ac_hourly` must always filter by `fridge_id` or `device_id` (and a time range) so SQLite uses the composite primary key. Housekeeping writes hourly aggregates and then deletes old raw rows. Do not add `SELECT`s that scan those tables unconstrained.

## Tools

- `tools/gen-secrets.ts` generates VAPID keys, the device-key master and the password pepper into a mode-600 file.
- `tools/user-sql.ts` creates users from the command line.
- `tools/fake-esp32.ts` signs real device requests for tests; `tools/e2e.ts` exercises the session API.
- `tools/brand/make_icons.py` regenerates the default PWA icons.
