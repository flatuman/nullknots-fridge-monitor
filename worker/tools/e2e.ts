/**
 * End-to-end tests of the PWA API (login, CSRF, settings, photos, devices, alerts).
 * Usage: npx tsx tools/e2e.ts --url <base> --creds <users.json> <action> [args]
 *   login-check            login, /me, CSRF and security headers
 *   create-device <id> <key-file>   creates the device and saves the key (mode 600) without printing it
 *   status | alerts        prints status / alerts
 *   set-settings '<json>'  changes settings (e.g. '{"no_data_timeout_s":60}')
 *   ack-all                acknowledges all pending alerts
 *   photo <fridge-id>      uploads, reads and deletes a test photo
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { formatTemp } from '../src/shared/format';

const args = process.argv.slice(2);
const opt = (n: string) => {
  const i = args.indexOf(`--${n}`);
  return i >= 0 ? args.splice(i, 2)[1] : undefined;
};
const BASE = (opt('url') ?? 'http://localhost:8787').replace(/\/$/, '');
const creds = JSON.parse(readFileSync(opt('creds')!, 'utf8')) as Array<{ email: string; password: string; name: string }>;
const who = Number(opt('user') ?? '0');
const [action, ...rest] = args;

let cookie = '';
let csrf = '';
async function call(path: string, init: { method?: string; json?: unknown; body?: BodyInit; headers?: Record<string, string>; noCsrf?: boolean; origin?: string } = {}) {
  const method = init.method ?? (init.json !== undefined || init.body ? 'POST' : 'GET');
  const headers: Record<string, string> = { Origin: init.origin ?? BASE, ...(init.headers ?? {}) };
  if (cookie) headers.Cookie = cookie;
  if (method !== 'GET' && csrf && !init.noCsrf) headers['X-CSRF-Token'] = csrf;
  let body = init.body;
  if (init.json !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(init.json);
  }
  const res = await fetch(BASE + path, { method, headers, body, redirect: 'manual' });
  const sc = res.headers.get('set-cookie');
  if (sc) cookie = sc.split(';')[0];
  const ct = res.headers.get('content-type') ?? '';
  const data = ct.includes('json') ? await res.json() : await res.arrayBuffer();
  return { status: res.status, data: data as any, headers: res.headers };
}

async function login() {
  const c = creds[who];
  const r = await call('/api/auth/login', { json: { email: c.email, password: c.password } });
  if (r.status !== 200) throw new Error(`login ${r.status} ${JSON.stringify(r.data)}`);
  csrf = r.data.csrf;
  return r;
}

const check = (name: string, ok: boolean, extra = '') => {
  console.log(`${ok ? 'OK  ' : 'FALLO'} ${name}${extra ? ` (${extra})` : ''}`);
  if (!ok) process.exitCode = 1;
};

async function main() {
  if (action === 'login-check') {
    const r0 = await call('/api/status');
    check('no session → 401', r0.status === 401, String(r0.status));
    const bad = await call('/api/auth/login', { json: { email: creds[who].email, password: 'not-the-password' } });
    check('wrong password → 401', bad.status === 401, String(bad.status));
    const cross = await call('/api/auth/login', { json: { email: creds[who].email, password: creds[who].password }, origin: 'https://evil.example' });
    check('login desde otro origen → 403', cross.status === 403, String(cross.status));
    const r = await login();
    const sc = r.headers.get('set-cookie') ?? '';
    check('cookie __Host- HttpOnly Secure SameSite=Strict', /^__Host-mn_session=/.test(sc) && /HttpOnly/.test(sc) && /Secure/.test(sc) && /SameSite=Strict/.test(sc));
    const me = await call('/api/auth/me');
    check('/api/auth/me with session', me.status === 200 && me.data.user.email === creds[who].email);
    const noCsrf = await call('/api/settings', { method: 'PUT', json: { push_resend_interval_s: 60 }, noCsrf: true });
    check('PUT sin CSRF → 403', noCsrf.status === 403, String(noCsrf.status));
    const badOrigin = await call('/api/settings', { method: 'PUT', json: { push_resend_interval_s: 60 }, origin: 'https://evil.example' });
    check('PUT desde otro origen → 403', badOrigin.status === 403, String(badOrigin.status));
    const invalid = await call('/api/settings', { method: 'PUT', json: { push_resend_interval_s: 'x' } });
    check('zod validation → 400', invalid.status === 400, String(invalid.status));
    const ok = await call('/api/settings', { method: 'PUT', json: { push_resend_interval_s: 60 } });
    check('PUT ajustes con CSRF → 200', ok.status === 200, String(ok.status));
    const h = (await call('/')).headers;
    check('HSTS', /max-age=\d+/.test(h.get('strict-transport-security') ?? ''));
    check('CSP', (h.get('content-security-policy') ?? '').includes("script-src 'self'"));
    check('X-Frame-Options DENY', h.get('x-frame-options') === 'DENY');
    check('nosniff', h.get('x-content-type-options') === 'nosniff');
    return;
  }
  await login();
  if (action === 'create-device') {
    const [id, file] = rest;
    const r = await call('/api/devices', { json: { id, name: 'ESP32' } });
    if (r.status !== 200) throw new Error(`crear dispositivo ${r.status} ${JSON.stringify(r.data)}`);
    writeFileSync(file, r.data.api_key + '\n', { mode: 0o600 });
    console.log(`Dispositivo ${id} creado; clave guardada en ${file}`);
  } else if (action === 'status') {
    const r = await call('/api/status');
    for (const f of r.data.fridges) {
      console.log(
        `${f.id.padEnd(10)} ${f.name.padEnd(16)} ${formatTemp(f.last_temp_c, r.data.settings.display_step_c).padStart(7)} °C  raw=${f.last_raw_c}  temp=${f.temp_state} sonda=${f.sensor_state} stale=${f.stale}`,
      );
    }
    console.log('dispositivos:', JSON.stringify(r.data.devices), 'alertas activas:', r.data.active_alerts);
  } else if (action === 'alerts') {
    const r = await call('/api/alerts?limit=20');
    for (const a of r.data.alerts)
      console.log(`#${a.id} ${a.type} ${a.subject} tag=${a.tag} avisos=${a.notify_count} inicio=${new Date(a.started_at).toISOString()} fin=${a.ended_at ? new Date(a.ended_at).toISOString() : '-'} ack=${a.acknowledged_by_name ?? '-'} — ${a.message}`);
  } else if (action === 'set-settings') {
    const r = await call('/api/settings', { method: 'PUT', json: JSON.parse(rest[0]) });
    console.log('ajustes:', r.status, JSON.stringify(r.data.settings ?? r.data));
  } else if (action === 'ack-all') {
    const r = await call('/api/alerts?limit=100');
    for (const a of r.data.alerts.filter((x: any) => !x.acknowledged_at)) {
      const k = await call(`/api/alerts/${a.id}/ack`, { method: 'POST' });
      console.log(`descartar #${a.id}:`, k.status);
    }
  } else if (action === 'photo') {
    const id = rest[0];
    // Minimal valid JPEG (1×1) to test validation and storage
    const jpeg = Buffer.from(
      '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=',
      'base64',
    );
    const bad = await call(`/api/fridges/${id}/photo`, { method: 'PUT', body: new TextEncoder().encode('<svg></svg>'), headers: { 'Content-Type': 'image/jpeg' } });
    check('foto falsa (no es JPEG) → 415', bad.status === 415, String(bad.status));
    const up = await call(`/api/fridges/${id}/photo`, { method: 'PUT', body: jpeg, headers: { 'Content-Type': 'image/jpeg' } });
    check('subir foto JPEG → 200', up.status === 200, String(up.status));
    const get = await call(up.data.photo_url);
    check('read photo with session', get.status === 200 && get.headers.get('content-type') === 'image/jpeg');
    const saved = cookie;
    cookie = '';
    const anon = await call(up.data.photo_url);
    check('read photo without session → 401', anon.status === 401, String(anon.status));
    cookie = saved;
    if (rest[1] !== 'keep') {
      const del = await call(`/api/fridges/${id}/photo`, { method: 'DELETE' });
      check('borrar foto → 200', del.status === 200);
    }
  } else {
    throw new Error(`unknown action ${action}`);
  }
}
main().catch((e) => {
  console.error(String(e));
  process.exit(1);
});
