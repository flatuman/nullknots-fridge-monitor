// PWA API (session + CSRF). All inputs are validated with zod.

import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from './env';
import { attemptLogin, clientIp, createSession, hashPassword, loadSession, requireAdmin, requireUser, sameOrigin, sessionCookie } from './auth';
import { loadSettings, saveSettings, bumpConfigVersionStmt } from './settings';
import { pushToUser } from './alerts';
import { isAllowedPushEndpoint } from './webpush';
import { DEVICE_ID_RE, deriveDeviceKey } from './devicesig';
import { randomToken, sha256Hex, timingSafeEqualStr } from './util';
import { HW_MAX_CHANNELS, type FridgeStatus } from '../shared/types';
import { clearAcLog } from './aclog';
import { alertBody, alertTitle, isAlertCode, parseAlertParams } from '../shared/alertText';
import { isLocale, type Locale } from '../shared/locale';
import { checkUploadToken, publishFirmware } from './firmware';

export const api = new Hono<AppEnv>();

const emailSchema = z.string().trim().toLowerCase().email().max(120);
const passwordSchema = z.string().min(12, 'minimum 12 characters').max(200);
const nameSchema = z.string().trim().min(1).max(60);

async function body<T extends z.ZodTypeAny>(c: { req: { json: () => Promise<unknown> } }, schema: T): Promise<z.infer<T> | null> {
  let j: unknown;
  try {
    j = await c.req.json();
  } catch {
    return null;
  }
  const r = schema.safeParse(j);
  return r.success ? r.data : null;
}

const bad = { error: 'datos_invalidos' };

// ---------------------------------------------------------------- public
api.get('/health', (c) => c.json({ ok: true }));

function publicBrand(settings: Awaited<ReturnType<typeof loadSettings>>) {
  return {
    app_name: settings.app_name,
    app_short_name: settings.app_short_name,
    theme_color: settings.theme_color,
    theme_bg: settings.theme_bg,
    has_custom_logo: !!settings.has_custom_logo,
    logo_url: settings.has_custom_logo ? `/api/brand/logo?v=${settings.config_version}` : '/brand/logo-main.svg',
  };
}

api.get('/brand', async (c) => {
  const settings = await loadSettings(c.env);
  return c.json(publicBrand(settings), 200, { 'Cache-Control': 'no-store' });
});

api.get('/brand/logo', async (c) => {
  const obj = await c.env.PHOTOS.get('brand/logo');
  if (!obj) return c.redirect('/brand/logo-main.svg', 302);
  return new Response(obj.body, {
    headers: {
      'Content-Type': obj.httpMetadata?.contentType ?? 'image/png',
      'Cache-Control': 'public, max-age=3600',
    },
  });
});

api.get('/setup/status', async (c) => {
  const r = await c.env.DB.prepare('SELECT COUNT(*) AS n FROM users').first<{ n: number }>();
  return c.json({ needs_setup: (r?.n ?? 0) === 0, setup_enabled: !!c.env.SETUP_TOKEN });
});

// Creates the first administrator: only when there are no users and with SETUP_TOKEN (a Worker secret).
api.post('/setup', async (c) => {
  if (!sameOrigin(c)) return c.json({ error: 'origen_no_permitido' }, 403);
  const d = await body(c, z.object({ setup_token: z.string().min(16).max(200), email: emailSchema, name: nameSchema, password: passwordSchema }));
  if (!d) return c.json(bad, 400);
  if (!c.env.SETUP_TOKEN || !timingSafeEqualStr(d.setup_token, c.env.SETUP_TOKEN)) return c.json({ error: 'token_invalido' }, 403);
  const n = await c.env.DB.prepare('SELECT COUNT(*) AS n FROM users').first<{ n: number }>();
  if ((n?.n ?? 0) > 0) return c.json({ error: 'ya_configurado' }, 409);
  const h = await hashPassword(c.env.PASSWORD_PEPPER, d.password);
  const now = Date.now();
  await c.env.DB.prepare("INSERT INTO users (email, name, role, pw_hash, pw_salt, pw_iter, created_at, updated_at) VALUES (?, ?, 'admin', ?, ?, ?, ?, ?)")
    .bind(d.email, d.name, h.hash, h.salt, h.iter, now, now)
    .run();
  return c.json({ ok: true });
});

api.post('/auth/login', async (c) => {
  if (!sameOrigin(c)) return c.json({ error: 'origen_no_permitido' }, 403);
  const d = await body(c, z.object({ email: emailSchema, password: z.string().min(1).max(200) }));
  if (!d) return c.json(bad, 400);
  const now = Date.now();
  const r = await attemptLogin(c.env, clientIp(c), d.email, d.password, now);
  if (!r.ok) {
    const msg = r.reason === 'invalid' ? 'credenciales_incorrectas' : 'bloqueado_temporalmente';
    return c.json({ error: msg }, r.reason === 'invalid' ? 401 : 429);
  }
  const s = await createSession(c.env, r.user.id, c.req.header('User-Agent'), now);
  c.header('Set-Cookie', sessionCookie(s.token, 30 * 24 * 3600));
  return c.json({ ok: true, user: { id: r.user.id, name: r.user.name, email: r.user.email, role: r.user.role, locale: (r.user as { locale?: string }).locale === 'es' ? 'es' : 'en' }, csrf: s.csrf });
});

api.get('/auth/me', async (c) => {
  const u = await loadSession(c);
  if (!u) return c.json({ error: 'no_autenticado' }, 401);
  return c.json({ user: { id: u.id, name: u.name, email: u.email, role: u.role, locale: u.locale }, csrf: u.csrf });
});


// Official firmware upload (CI). Bearer token = FIRMWARE_UPLOAD_TOKEN. Multipart: file, version, sha256, signature.
api.post('/firmware/release', async (c) => {
  if (!checkUploadToken(c.env, c.req.header('Authorization'))) return c.json({ error: 'no_autorizado' }, 401);
  const ct = c.req.header('Content-Type') || '';
  if (!ct.includes('multipart/form-data')) return c.json({ error: 'datos_invalidos' }, 400);
  const fd = await c.req.formData();
  const file = fd.get('file');
  const version = String(fd.get('version') ?? '');
  const sha256 = String(fd.get('sha256') ?? '');
  const signature = String(fd.get('signature') ?? '');
  if (!(file instanceof File) || file.size === 0) return c.json({ error: 'datos_invalidos' }, 400);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const result = await publishFirmware(c.env, { version, sha256, signature, bytes });
  if ('error' in result) return c.json({ error: result.error }, result.status as 400);
  return c.json({ ok: true, ...result });
});

// ---------------------------------------------------------------- session required
api.use('/*', async (c, next) => {
  const p = new URL(c.req.url).pathname;
  if (p === '/api/device/config' || p === '/api/readings' || p === '/api/device/firmware' || p === '/api/firmware/release') return next();
  return requireUser(c, next);
});

api.put('/auth/locale', async (c) => {
  const d = await body(c, z.object({ locale: z.enum(['en', 'es']) }));
  if (!d) return c.json(bad, 400);
  await c.env.DB.prepare('UPDATE users SET locale = ? WHERE id = ?').bind(d.locale, c.get('user').id).run();
  return c.json({ ok: true, locale: d.locale });
});

api.post('/auth/logout', async (c) => {
  await c.env.DB.prepare('DELETE FROM sessions WHERE id_hash = ?').bind(c.get('user').sessionHash).run();
  c.header('Set-Cookie', sessionCookie('', 0));
  return c.json({ ok: true });
});

api.post('/auth/password', async (c) => {
  const d = await body(c, z.object({ current: z.string().min(1).max(200), new_password: passwordSchema }));
  if (!d) return c.json(bad, 400);
  const u = c.get('user');
  const r = await attemptLogin(c.env, clientIp(c), u.email, d.current, Date.now());
  if (!r.ok) return c.json({ error: 'contraseña_actual_incorrecta' }, 403);
  const h = await hashPassword(c.env.PASSWORD_PEPPER, d.new_password);
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE users SET pw_hash = ?, pw_salt = ?, pw_iter = ?, updated_at = ? WHERE id = ?').bind(h.hash, h.salt, h.iter, Date.now(), u.id),
    c.env.DB.prepare('DELETE FROM sessions WHERE user_id = ? AND id_hash != ?').bind(u.id, u.sessionHash),
  ]);
  return c.json({ ok: true });
});

// ---- Estado y panel
api.get('/status', async (c) => {
  const env = c.env;
  const now = Date.now();
  const settings = await loadSettings(env);
  const [fr, al, dv] = await env.DB.batch([
    env.DB.prepare('SELECT * FROM fridges ORDER BY sort_order, id'),
    env.DB.prepare('SELECT id, type, subject, ended_at, acknowledged_at FROM alerts WHERE ended_at IS NULL OR acknowledged_at IS NULL'),
    env.DB.prepare('SELECT id, name, last_seen_at, enabled, revoked_at, fw_version, fw_build_note, reset_reason, sim_mode, ac_voltage_v, ac_frequency_hz, ac_ok, ac_seen_at, ac_lost_since, ups_batt_v FROM devices'),
  ]);
  const alerts = al.results as Array<{ id: number; type: string; subject: string; ended_at: number | null; acknowledged_at: number | null }>;
  const timeoutMs = settings.no_data_timeout_s * 1000;
  const fridges: FridgeStatus[] = (fr.results as Array<Record<string, any>>).map((f) => ({
    id: f.id,
    name: f.name,
    type: f.type,
    sort_order: f.sort_order,
    enabled: !!f.enabled,
    channel: f.channel ?? null,
    nominal_min_c: f.nominal_min_c,
    nominal_max_c: f.nominal_max_c,
    alarm_min_c: f.alarm_min_c,
    alarm_max_c: f.alarm_max_c,
    clear_min_c: f.clear_min_c,
    clear_max_c: f.clear_max_c,
    calib_offset_c: f.calib_offset_c,
    gauge_min_c: f.gauge_min_c,
    gauge_max_c: f.gauge_max_c,
    temp_state: f.temp_state,
    sensor_state: f.sensor_state,
    last_temp_c: f.last_temp_c,
    last_raw_c: f.last_raw_c,
    last_status: f.last_status,
    last_seen_at: f.last_seen_at,
    stale: !f.last_seen_at || now - f.last_seen_at > timeoutMs,
    photo_url: f.photo_key ? `/api/fridges/${encodeURIComponent(f.id)}/photo?v=${f.photo_updated_at}` : null,
    open_alert_id: alerts.find((a) => a.subject === f.id && a.ended_at === null)?.id ?? null,
  }));
  return c.json({
    server_time: now,
    settings: {
      display_step_c: settings.display_step_c,
      no_data_timeout_s: settings.no_data_timeout_s,
      simulation_mode: settings.simulation_mode,
      ac_monitor_enabled: settings.ac_monitor_enabled,
      ac_outage_alert_min: settings.ac_outage_alert_min,
    },
    hw_max_channels: HW_MAX_CHANNELS,
    fridges,
    devices: (dv.results as Array<Record<string, any>>).map((d) => ({
      id: d.id,
      name: d.name,
      last_seen_at: d.last_seen_at,
      online: !!d.last_seen_at && now - d.last_seen_at <= timeoutMs && !!d.enabled && !d.revoked_at,
      fw_version: d.fw_version ?? null,
      fw_build_note: d.fw_build_note ?? null,
      reset_reason: d.reset_reason ?? null,
      sim_mode: d.sim_mode === null || d.sim_mode === undefined ? null : !!d.sim_mode,
    })),
    ac: settings.ac_monitor_enabled
      ? (dv.results as Array<Record<string, any>>)
          .filter((d) => d.enabled && !d.revoked_at)
          .map((d) => ({
            device_id: d.id,
            ac_voltage_v: d.ac_voltage_v ?? null,
            ac_frequency_hz: d.ac_frequency_hz ?? null,
            ac_ok: d.ac_ok === null || d.ac_ok === undefined ? null : !!d.ac_ok,
            ac_seen_at: d.ac_seen_at ?? null,
            ac_lost_since: d.ac_lost_since ?? null,
            ups_batt_v: d.ups_batt_v ?? null,
          }))
      : [],
    active_alerts: alerts.filter((a) => a.acknowledged_at === null).length,
  });
});

api.get('/fridges/:id/history', async (c) => {
  const id = c.req.param('id');
  const q = z.object({ hours: z.coerce.number().int().min(1).max(24 * 90).default(24) }).safeParse(c.req.query());
  if (!q.success) return c.json(bad, 400);
  const hours = q.data.hours;
  const from = Date.now() - hours * 3600000;
  if (hours <= 72) {
    // Groups into buckets so no more than ~720 points go to the phone (min/avg/max per bucket).
    const bucket = Math.max(15000, Math.ceil((hours * 3600000) / 720));
    const { results } = await c.env.DB.prepare(
      `SELECT (ts / ?1) * ?1 AS t, AVG(temp_c) AS avg, MIN(temp_c) AS min, MAX(temp_c) AS max
         FROM readings WHERE fridge_id = ?2 AND ts >= ?3 GROUP BY t ORDER BY t`,
    )
      .bind(bucket, id, from)
      .all();
    return c.json({ resolution_ms: bucket, points: results });
  }
  const { results } = await c.env.DB.prepare(
    'SELECT hour_ts AS t, avg_c AS avg, min_c AS min, max_c AS max FROM readings_hourly WHERE fridge_id = ? AND hour_ts >= ? ORDER BY hour_ts',
  )
    .bind(id, from)
    .all();
  return c.json({ resolution_ms: 3600000, points: results });
});

// ---- Alertas
api.get('/alerts', async (c) => {
  const q = z.object({ limit: z.coerce.number().int().min(1).max(200).default(50) }).safeParse(c.req.query());
  if (!q.success) return c.json(bad, 400);
  const { results } = await c.env.DB.prepare(
    `SELECT a.id, a.type, a.subject, a.tag, a.title, a.message, a.code, a.params, a.value_c, a.started_at, a.ended_at, a.acknowledged_by,
            u.name AS acknowledged_by_name, a.acknowledged_at, a.notify_count
       FROM alerts a LEFT JOIN users u ON u.id = a.acknowledged_by
      ORDER BY (a.acknowledged_at IS NULL) DESC, a.started_at DESC LIMIT ?`,
  )
    .bind(q.data.limit)
    .all<Record<string, any>>();
  const locale: Locale = c.get('user').locale;
  const alerts = results.map((a) => {
    if (isAlertCode(a.code)) {
      const params = parseAlertParams(a.params);
      return { ...a, title: alertTitle(a.code, params, locale), message: alertBody(a.code, params, locale) };
    }
    return a;
  });
  return c.json({ alerts });
});

// Acknowledges all pending alerts at once (they stop being resent for every user).
api.post('/alerts/ack-all', async (c) => {
  const u = c.get('user');
  const { results } = await c.env.DB.prepare(
    'UPDATE alerts SET acknowledged_by = ?, acknowledged_at = ? WHERE acknowledged_at IS NULL RETURNING id, tag',
  )
    .bind(u.id, Date.now())
    .all<{ id: number; tag: string }>();
  return c.json({ ok: true, count: results.length, tags: results.map((r) => r.tag) });
});

// Deletes already-acknowledged alerts from the history.
api.post('/alerts/clear-history', async (c) => {
  const r = await c.env.DB.prepare('DELETE FROM alerts WHERE acknowledged_at IS NOT NULL').run();
  return c.json({ ok: true, deleted: r.meta.changes ?? 0 });
});

api.post('/alerts/:id/ack', async (c) => {
  const id = z.coerce.number().int().positive().safeParse(c.req.param('id'));
  if (!id.success) return c.json(bad, 400);
  const u = c.get('user');
  const row = await c.env.DB.prepare(
    'UPDATE alerts SET acknowledged_by = ?, acknowledged_at = ? WHERE id = ? AND acknowledged_at IS NULL RETURNING id, tag',
  )
    .bind(u.id, Date.now(), id.data)
    .first<{ id: number; tag: string }>();
  if (!row) return c.json({ error: 'no_encontrada_o_ya_descartada' }, 409);
  return c.json({ ok: true, tag: row.tag });
});

// ---- Ajustes
const tempN = z.number().finite().min(-60).max(60).nullable();
const settingsPatch = z
  .object({
    no_data_timeout_s: z.number().int().min(60).max(86400),
    push_resend_interval_s: z.number().int().min(30).max(3600),
    notify_recovery: z.boolean(),
    raw_retention_days: z.number().int().min(7).max(90),
    hourly_retention_days: z.number().int().min(30).max(3650),
    display_step_c: z.union([z.literal(0.5), z.literal(0.1), z.literal(0.01)]),
    sample_interval_ms: z.number().int().min(5000).max(600000),
    ntp_server: z.string().trim().regex(/^[a-zA-Z0-9.-]{3,100}$/),
    alarm_persist_samples: z.number().int().min(1).max(60),
    alarm_persist_ms: z.number().int().min(15000).max(3600000),
    alarm_clear_samples: z.number().int().min(1).max(60),
    simulation_mode: z.boolean(),
    ac_monitor_enabled: z.boolean(),
    ac_outage_alert_min: z.number().int().min(1).max(240),
    ac_nominal_v: z.number().finite().min(100).max(250),
    ac_outage_v: z.number().finite().min(0).max(200),
    ac_sag_v: z.number().finite().min(50).max(250),
    ac_surge_v: z.number().finite().min(200).max(300),
    ac_freq_min: z.number().finite().min(40).max(60),
    ac_freq_max: z.number().finite().min(40).max(70),
    ac_sample_retention_days: z.number().int().min(3).max(90),
    ac_event_retention_days: z.number().int().min(30).max(3650),
    app_name: z.string().trim().min(1).max(60),
    app_short_name: z.string().trim().min(1).max(20),
    theme_color: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
    theme_bg: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
    fw_auto_update: z.boolean(),
  })
  .partial()
  .strict();


api.get('/ac/log', async (c) => {
  const now = Date.now();
  const from = Number(c.req.query('from') ?? now - 24 * 3600000);
  const to = Number(c.req.query('to') ?? now);
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from || to - from > 366 * 86400000) {
    return c.json({ error: 'datos_invalidos' }, 400);
  }
  const devices = (await c.env.DB.prepare('SELECT id FROM devices WHERE enabled = 1 AND revoked_at IS NULL').all<{ id: string }>()).results;
  const ids = devices.map((d) => d.id);
  if (!ids.length) return c.json({ from, to, resolution: 'samples', samples: [], events: [], peaks: { min_v: null, max_v: null, min_hz: null, max_hz: null } });
  // Bind each id so the PK (device_id, ts) is used. Use hourly aggregates over 6 h to keep rows_read low.
  const useHourly = to - from > 6 * 3600000;
  const placeholders = ids.map(() => '?').join(',');
  const seriesSql = useHourly
    ? `SELECT hour_ts AS ts, avg_v AS voltage_v, avg_hz AS frequency_hz, min_v, max_v, min_hz, max_hz
         FROM ac_hourly WHERE device_id IN (${placeholders}) AND hour_ts >= ? AND hour_ts <= ? ORDER BY hour_ts`
    : `SELECT ts, voltage_v, frequency_hz FROM ac_samples WHERE device_id IN (${placeholders}) AND ts >= ? AND ts <= ? ORDER BY ts`;
  const eventsSql = `SELECT id, device_id, type, started_at, ended_at, duration_ms, min_v, max_v, min_hz, max_hz
       FROM ac_events WHERE device_id IN (${placeholders}) AND started_at <= ? AND (ended_at IS NULL OR ended_at >= ?)
       ORDER BY started_at DESC LIMIT 500`;
  const peakSql = useHourly
    ? `SELECT MIN(min_v) AS min_v, MAX(max_v) AS max_v, MIN(min_hz) AS min_hz, MAX(max_hz) AS max_hz
         FROM ac_hourly WHERE device_id IN (${placeholders}) AND hour_ts >= ? AND hour_ts <= ?`
    : `SELECT MIN(voltage_v) AS min_v, MAX(voltage_v) AS max_v, MIN(frequency_hz) AS min_hz, MAX(frequency_hz) AS max_hz
         FROM ac_samples WHERE device_id IN (${placeholders}) AND ts >= ? AND ts <= ?`;
  const [series, events, peaks] = await c.env.DB.batch([
    c.env.DB.prepare(seriesSql).bind(...ids, from, to),
    c.env.DB.prepare(eventsSql).bind(...ids, to, from),
    c.env.DB.prepare(peakSql).bind(...ids, from, to),
  ]);
  return c.json({
    from,
    to,
    resolution: useHourly ? 'hourly' : 'samples',
    samples: series.results,
    events: events.results,
    peaks: peaks.results[0] ?? { min_v: null, max_v: null, min_hz: null, max_hz: null },
  });
});

api.post('/ac/log/clear', async (c) => {
  await clearAcLog(c.env);
  return c.json({ ok: true });
});

api.get('/settings', async (c) => c.json({ settings: await loadSettings(c.env) }));


api.put('/settings', async (c) => {
  const d = await body(c, settingsPatch);
  if (!d) return c.json(bad, 400);
  const brandOnly = Object.keys(d).every((k) => ['app_name', 'app_short_name', 'theme_color', 'theme_bg'].includes(k));
  await saveSettings(c.env, d, { bumpConfig: !brandOnly });
  return c.json({ ok: true, settings: await loadSettings(c.env) });
});

const BRAND_ICON_SLOTS = ['logo', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'apple-touch-icon.png', 'favicon-32.png'] as const;

api.put('/brand/logo', async (c) => {
  const fd = await c.req.formData();
  const files: Array<{ slot: string; file: File }> = [];
  for (const slot of BRAND_ICON_SLOTS) {
    const f = fd.get(slot);
    if (f instanceof File && f.size > 0) files.push({ slot, file: f });
  }
  if (!files.some((f) => f.slot === 'logo')) return c.json({ error: 'datos_invalidos' }, 400);
  for (const { slot, file } of files) {
    const buf = new Uint8Array(await file.arrayBuffer());
    if (buf.length > 2_000_000) return c.json({ error: 'demasiado_grande' }, 413);
    const declared = file.type || 'application/octet-stream';
    const looksSvg = declared === 'image/svg+xml' || (buf[0] === 0x3c && buf.length > 4);
    const real = sniffImage(buf);
    if (!real && !looksSvg) return c.json({ error: 'tipo_no_permitido' }, 415);
    const type = real ?? 'image/svg+xml';
    await c.env.PHOTOS.put(`brand/${slot}`, buf, { httpMetadata: { contentType: type } });
  }
  await saveSettings(c.env, { has_custom_logo: true }, { bumpConfig: false });
  const settings = await loadSettings(c.env);
  return c.json({ ok: true, brand: publicBrand(settings) });
});

api.delete('/brand/logo', async (c) => {
  await Promise.all(BRAND_ICON_SLOTS.map((slot) => c.env.PHOTOS.delete(`brand/${slot}`)));
  await saveSettings(c.env, { has_custom_logo: false }, { bumpConfig: false });
  return c.json({ ok: true });
});

const fridgePatch = z
  .object({
    name: nameSchema,
    type: z.enum(['chiller', 'freezer']),
    enabled: z.boolean(),
    channel: z.number().int().min(1).max(HW_MAX_CHANNELS),
    sort_order: z.number().int().min(0).max(100),
    nominal_min_c: tempN,
    nominal_max_c: tempN,
    alarm_min_c: tempN,
    alarm_max_c: tempN,
    clear_min_c: tempN,
    clear_max_c: tempN,
    calib_offset_c: z.number().finite().min(-5).max(5),
    gauge_min_c: z.number().finite().min(-60).max(60),
    gauge_max_c: z.number().finite().min(-60).max(60),
  })
  .partial()
  .strict();

api.put('/fridges/:id', async (c) => {
  const id = c.req.param('id');
  const d = await body(c, fridgePatch);
  if (!d) return c.json(bad, 400);
  const cur = await c.env.DB.prepare('SELECT * FROM fridges WHERE id = ?').bind(id).first<Record<string, any>>();
  if (!cur) return c.json({ error: 'no_encontrada' }, 404);
  const m: Record<string, any> = { ...cur, ...d };
  const lt = (a: number | null, b: number | null) => a === null || b === null || a < b;
  if (!lt(m.alarm_min_c, m.alarm_max_c) || !lt(m.clear_min_c, m.clear_max_c) || !lt(m.nominal_min_c, m.nominal_max_c) || !(m.gauge_min_c < m.gauge_max_c)) {
    return c.json({ error: 'rangos_incoherentes' }, 400);
  }
  if ((m.alarm_min_c !== null && m.clear_min_c !== null && m.clear_min_c < m.alarm_min_c) || (m.alarm_max_c !== null && m.clear_max_c !== null && m.clear_max_c > m.alarm_max_c)) {
    return c.json({ error: 'histeresis_fuera_de_alarma' }, 400);
  }
  if (d.channel !== undefined && d.channel !== cur.channel) {
    const taken = await c.env.DB.prepare('SELECT id FROM fridges WHERE channel = ? AND id != ?').bind(d.channel, id).first();
    if (taken) return c.json({ error: 'canal_ocupado' }, 409);
  }
  const keys = Object.keys(d);
  if (!keys.length) return c.json({ ok: true });
  const sets = keys.map((k) => `${k} = ?`).join(', ');
  const vals = keys.map((k) => {
    const v = (d as Record<string, unknown>)[k];
    return typeof v === 'boolean' ? (v ? 1 : 0) : v;
  });
  await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE fridges SET ${sets}, updated_at = ? WHERE id = ?`).bind(...vals, Date.now(), id),
    bumpConfigVersionStmt(c.env),
  ]);
  return c.json({ ok: true });
});

// Add and remove fridges (1..HW_MAX_CHANNELS probes).
const FRIDGE_DEFAULTS = {
  chiller: { nominal_min_c: 0, nominal_max_c: 4, alarm_min_c: -1, alarm_max_c: 5, clear_min_c: -0.5, clear_max_c: 4.5, gauge_min_c: -5, gauge_max_c: 12 },
  freezer: { nominal_min_c: -22, nominal_max_c: -18, alarm_min_c: -30, alarm_max_c: -15, clear_min_c: -29, clear_max_c: -16, gauge_min_c: -35, gauge_max_c: 0 },
} as const;
const fridgeCreate = z
  .object({ name: nameSchema, type: z.enum(['chiller', 'freezer']), channel: z.number().int().min(1).max(HW_MAX_CHANNELS).optional() })
  .strict();

api.post('/fridges', async (c) => {
  const d = await body(c, fridgeCreate);
  if (!d) return c.json(bad, 400);
  const { results } = await c.env.DB.prepare('SELECT id, channel, sort_order FROM fridges').all<{ id: string; channel: number | null; sort_order: number }>();
  if (results.length >= HW_MAX_CHANNELS) return c.json({ error: 'maximo_de_sondas' }, 409);
  const used = new Set(results.map((r) => r.channel));
  const channel = d.channel ?? Array.from({ length: HW_MAX_CHANNELS }, (_, i) => i + 1).find((n) => !used.has(n));
  if (!channel || used.has(channel)) return c.json({ error: 'canal_ocupado' }, 409);
  const ids = new Set(results.map((r) => r.id));
  let n = 1;
  while (ids.has(`${d.type}-${n}`)) n++;
  const id = `${d.type}-${n}`;
  const t = FRIDGE_DEFAULTS[d.type];
  const order = Math.max(0, ...results.map((r) => r.sort_order)) + 1;
  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO fridges (id, name, type, sort_order, enabled, channel, nominal_min_c, nominal_max_c, alarm_min_c, alarm_max_c, clear_min_c, clear_max_c, gauge_min_c, gauge_max_c, updated_at)
       VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(id, d.name, d.type, Math.min(order, 100), channel, t.nominal_min_c, t.nominal_max_c, t.alarm_min_c, t.alarm_max_c, t.clear_min_c, t.clear_max_c, t.gauge_min_c, t.gauge_max_c, Date.now()),
    bumpConfigVersionStmt(c.env),
  ]);
  return c.json({ ok: true, id, channel });
});

api.delete('/fridges/:id', async (c) => {
  const id = c.req.param('id');
  const cur = await c.env.DB.prepare('SELECT photo_key FROM fridges WHERE id = ?').bind(id).first<{ photo_key: string | null }>();
  if (!cur) return c.json({ error: 'no_encontrada' }, 404);
  const n = await c.env.DB.prepare('SELECT COUNT(*) AS n FROM fridges').first<{ n: number }>();
  if ((n?.n ?? 0) <= 1) return c.json({ error: 'minimo_una_nevera' }, 409);
  const now = Date.now();
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE alerts SET ended_at = COALESCE(ended_at, ?), acknowledged_at = COALESCE(acknowledged_at, ?) WHERE subject = ?').bind(now, now, id),
    c.env.DB.prepare('DELETE FROM readings WHERE fridge_id = ?').bind(id),
    c.env.DB.prepare('DELETE FROM readings_hourly WHERE fridge_id = ?').bind(id),
    c.env.DB.prepare('DELETE FROM fridges WHERE id = ?').bind(id),
    bumpConfigVersionStmt(c.env),
  ]);
  if (cur.photo_key) c.executionCtx.waitUntil(c.env.PHOTOS.delete(cur.photo_key));
  return c.json({ ok: true });
});

// ---- Photos (private R2; only served to signed-in users)
const PHOTO_MAX = 1.5 * 1024 * 1024;
function sniffImage(b: Uint8Array): 'image/jpeg' | 'image/webp' | 'image/png' | null {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length > 12 && String.fromCharCode(...b.slice(0, 4)) === 'RIFF' && String.fromCharCode(...b.slice(8, 12)) === 'WEBP') return 'image/webp';
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  return null;
}

api.put('/fridges/:id/photo', async (c) => {
  const id = c.req.param('id');
  const cur = await c.env.DB.prepare('SELECT photo_key FROM fridges WHERE id = ?').bind(id).first<{ photo_key: string | null }>();
  if (!cur) return c.json({ error: 'no_encontrada' }, 404);
  const declared = (c.req.header('Content-Type') ?? '').split(';')[0].trim();
  if (!['image/jpeg', 'image/webp', 'image/png'].includes(declared)) return c.json({ error: 'tipo_no_permitido' }, 415);
  if (Number(c.req.header('Content-Length') ?? '0') > PHOTO_MAX) return c.json({ error: 'demasiado_grande' }, 413);
  const bytes = new Uint8Array(await c.req.arrayBuffer());
  if (bytes.length === 0 || bytes.length > PHOTO_MAX) return c.json({ error: 'demasiado_grande' }, 413);
  const real = sniffImage(bytes);
  if (!real || real !== declared) return c.json({ error: 'imagen_invalida' }, 415);
  const ext = real.split('/')[1];
  const key = `fridges/${id}/${randomToken(12)}.${ext}`;
  await c.env.PHOTOS.put(key, bytes, { httpMetadata: { contentType: real } });
  const now = Date.now();
  await c.env.DB.prepare('UPDATE fridges SET photo_key = ?, photo_type = ?, photo_updated_at = ? WHERE id = ?').bind(key, real, now, id).run();
  if (cur.photo_key) c.executionCtx.waitUntil(c.env.PHOTOS.delete(cur.photo_key));
  return c.json({ ok: true, photo_url: `/api/fridges/${encodeURIComponent(id)}/photo?v=${now}` });
});

api.get('/fridges/:id/photo', async (c) => {
  const cur = await c.env.DB.prepare('SELECT photo_key, photo_type FROM fridges WHERE id = ?').bind(c.req.param('id')).first<{ photo_key: string | null; photo_type: string | null }>();
  if (!cur?.photo_key) return c.json({ error: 'sin_foto' }, 404);
  const obj = await c.env.PHOTOS.get(cur.photo_key);
  if (!obj) return c.json({ error: 'sin_foto' }, 404);
  return new Response(obj.body, {
    headers: {
      'Content-Type': cur.photo_type ?? 'application/octet-stream',
      'Cache-Control': 'private, max-age=604800, immutable',
      'Content-Disposition': 'inline',
      'X-Content-Type-Options': 'nosniff',
    },
  });
});

api.delete('/fridges/:id/photo', async (c) => {
  const id = c.req.param('id');
  const cur = await c.env.DB.prepare('SELECT photo_key FROM fridges WHERE id = ?').bind(id).first<{ photo_key: string | null }>();
  if (!cur) return c.json({ error: 'no_encontrada' }, 404);
  if (cur.photo_key) await c.env.PHOTOS.delete(cur.photo_key);
  await c.env.DB.prepare('UPDATE fridges SET photo_key = NULL, photo_type = NULL, photo_updated_at = ? WHERE id = ?').bind(Date.now(), id).run();
  return c.json({ ok: true });
});

// ---- Push
api.get('/push/vapid-public-key', (c) => c.json({ key: c.env.VAPID_PUBLIC_KEY ?? null }));

const subSchema = z.object({
  endpoint: z.string().url().max(1000),
  keys: z.object({ p256dh: z.string().regex(/^[A-Za-z0-9_-]{80,100}$/), auth: z.string().regex(/^[A-Za-z0-9_-]{16,30}$/) }),
});

api.post('/push/subscribe', async (c) => {
  const d = await body(c, subSchema);
  if (!d || !isAllowedPushEndpoint(d.endpoint)) return c.json(bad, 400);
  const u = c.get('user');
  await c.env.DB.prepare(
    `INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, user_agent, created_at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, user_agent = excluded.user_agent, fail_count = 0`,
  )
    .bind(u.id, d.endpoint, d.keys.p256dh, d.keys.auth, (c.req.header('User-Agent') ?? '').slice(0, 200), Date.now())
    .run();
  return c.json({ ok: true });
});

api.post('/push/unsubscribe', async (c) => {
  const d = await body(c, z.object({ endpoint: z.string().url().max(1000) }));
  if (!d) return c.json(bad, 400);
  await c.env.DB.prepare('DELETE FROM push_subscriptions WHERE endpoint = ? AND user_id = ?').bind(d.endpoint, c.get('user').id).run();
  return c.json({ ok: true });
});

api.post('/push/test', async (c) => {
  const u = c.get('user');
  const r = await pushToUser(c.env, u.id, {
    kind: 'test',
    title: '🔔 Test notification',
    body: `Hi ${u.name}: fridge alerts will look like this.`,
    tag: `test-${u.id}`,
    url: '/#/settings',
    renotify: true,
    requireInteraction: false,
    ts: Date.now(),
  });
  return c.json({ ok: true, ...r });
});

// ---- Usuarios (admin)
api.get('/users', async (c) => {
  const { results } = await c.env.DB.prepare(
    'SELECT u.id, u.email, u.name, u.role, u.created_at, (SELECT COUNT(*) FROM push_subscriptions p WHERE p.user_id = u.id) AS push_devices FROM users u ORDER BY u.id',
  ).all();
  return c.json({ users: results });
});

api.post('/users', requireAdmin, async (c) => {
  const d = await body(c, z.object({ email: emailSchema, name: nameSchema, password: passwordSchema, role: z.enum(['admin', 'user']).default('admin') }));
  if (!d) return c.json(bad, 400);
  const n = await c.env.DB.prepare('SELECT COUNT(*) AS n FROM users').first<{ n: number }>();
  if ((n?.n ?? 0) >= 10) return c.json({ error: 'demasiados_usuarios' }, 400);
  const h = await hashPassword(c.env.PASSWORD_PEPPER, d.password);
  const now = Date.now();
  try {
    await c.env.DB.prepare('INSERT INTO users (email, name, role, pw_hash, pw_salt, pw_iter, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(d.email, d.name, d.role, h.hash, h.salt, h.iter, now, now)
      .run();
  } catch {
    return c.json({ error: 'email_duplicado' }, 409);
  }
  return c.json({ ok: true });
});

api.patch('/users/:id', requireAdmin, async (c) => {
  const id = z.coerce.number().int().positive().safeParse(c.req.param('id'));
  const d = await body(c, z.object({ name: nameSchema.optional(), email: emailSchema.optional(), password: passwordSchema.optional(), role: z.enum(['admin', 'user']).optional() }).strict());
  if (!id.success || !d) return c.json(bad, 400);
  const me = c.get('user');
  if (d.role && id.data === me.id && d.role !== 'admin') return c.json({ error: 'no_puedes_quitarte_admin' }, 400);
  const stmts = [];
  if (d.name) stmts.push(c.env.DB.prepare('UPDATE users SET name = ?, updated_at = ? WHERE id = ?').bind(d.name, Date.now(), id.data));
  if (d.role) stmts.push(c.env.DB.prepare('UPDATE users SET role = ?, updated_at = ? WHERE id = ?').bind(d.role, Date.now(), id.data));
  if (d.email) stmts.push(c.env.DB.prepare('UPDATE users SET email = ?, updated_at = ? WHERE id = ?').bind(d.email, Date.now(), id.data));
  if (d.password) {
    const h = await hashPassword(c.env.PASSWORD_PEPPER, d.password);
    stmts.push(
      c.env.DB.prepare('UPDATE users SET pw_hash = ?, pw_salt = ?, pw_iter = ?, failed_count = 0, locked_until = 0, updated_at = ? WHERE id = ?').bind(h.hash, h.salt, h.iter, Date.now(), id.data),
      c.env.DB.prepare('DELETE FROM sessions WHERE user_id = ? AND id_hash != ?').bind(id.data, me.sessionHash),
    );
  }
  if (stmts.length) {
    try {
      await c.env.DB.batch(stmts);
    } catch {
      return c.json({ error: 'email_duplicado' }, 409);
    }
  }
  return c.json({ ok: true });
});

api.delete('/users/:id', requireAdmin, async (c) => {
  const id = z.coerce.number().int().positive().safeParse(c.req.param('id'));
  if (!id.success) return c.json(bad, 400);
  if (id.data === c.get('user').id) return c.json({ error: 'no_puedes_borrarte' }, 400);
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE alerts SET acknowledged_by = NULL WHERE acknowledged_by = ?').bind(id.data),
    c.env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(id.data),
    c.env.DB.prepare('DELETE FROM push_subscriptions WHERE user_id = ?').bind(id.data),
    c.env.DB.prepare('DELETE FROM users WHERE id = ?').bind(id.data),
  ]);
  return c.json({ ok: true });
});

// ---- Devices (admin). The key is shown only ONCE.
api.get('/devices', async (c) => {
  const { results } = await c.env.DB.prepare(
    'SELECT id, name, enabled, revoked_at, key_hint, key_created_at, prev_key_expires_at, last_seen_at, last_ip, last_uptime_s, fw_version, fw_build_note, reset_reason, sim_mode, created_at FROM devices ORDER BY created_at',
  ).all<Record<string, any>>();
  return c.json({ devices: results.map((d) => ({ ...d, sim_mode: d.sim_mode === null ? null : !!d.sim_mode })) });
});

async function newKey(c: { env: AppEnv['Bindings'] }, id: string) {
  const salt = randomToken(16);
  const key = await deriveDeviceKey(c.env.DEVICE_KEY_MASTER, id, salt);
  return { salt, key, hash: await sha256Hex(key), hint: key.slice(-4) };
}

api.post('/devices', requireAdmin, async (c) => {
  const d = await body(c, z.object({ id: z.string().regex(DEVICE_ID_RE), name: nameSchema }));
  if (!d) return c.json(bad, 400);
  const k = await newKey(c, d.id);
  try {
    await c.env.DB.prepare('INSERT INTO devices (id, name, key_salt, key_hash, key_hint, key_created_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(d.id, d.name, k.salt, k.hash, k.hint, Date.now(), Date.now())
      .run();
  } catch {
    return c.json({ error: 'ya_existe' }, 409);
  }
  return c.json({ ok: true, device_id: d.id, api_key: k.key }, 200, { 'Cache-Control': 'no-store' });
});

api.post('/devices/:id/rotate', requireAdmin, async (c) => {
  const id = c.req.param('id');
  const d = await body(c, z.object({ grace_hours: z.number().int().min(0).max(72).default(0) }));
  if (!d) return c.json(bad, 400);
  const cur = await c.env.DB.prepare('SELECT key_salt, key_hash FROM devices WHERE id = ?').bind(id).first<{ key_salt: string | null; key_hash: string | null }>();
  if (!cur) return c.json({ error: 'no_encontrado' }, 404);
  const k = await newKey(c, id);
  const now = Date.now();
  await c.env.DB.prepare(
    `UPDATE devices SET key_salt = ?, key_hash = ?, key_hint = ?, key_created_at = ?, revoked_at = NULL,
       prev_key_salt = ?, prev_key_hash = ?, prev_key_expires_at = ? WHERE id = ?`,
  )
    .bind(k.salt, k.hash, k.hint, now, d.grace_hours ? cur.key_salt : null, d.grace_hours ? cur.key_hash : null, d.grace_hours ? now + d.grace_hours * 3600000 : null, id)
    .run();
  return c.json({ ok: true, device_id: id, api_key: k.key }, 200, { 'Cache-Control': 'no-store' });
});

api.post('/devices/:id/revoke', requireAdmin, async (c) => {
  await c.env.DB.prepare('UPDATE devices SET revoked_at = ?, key_salt = NULL, key_hash = NULL, prev_key_salt = NULL, prev_key_hash = NULL WHERE id = ?')
    .bind(Date.now(), c.req.param('id'))
    .run();
  return c.json({ ok: true });
});

api.patch('/devices/:id', requireAdmin, async (c) => {
  const d = await body(c, z.object({ name: nameSchema.optional(), enabled: z.boolean().optional() }).strict());
  if (!d) return c.json(bad, 400);
  if (d.name !== undefined) await c.env.DB.prepare('UPDATE devices SET name = ? WHERE id = ?').bind(d.name, c.req.param('id')).run();
  if (d.enabled !== undefined) await c.env.DB.prepare('UPDATE devices SET enabled = ? WHERE id = ?').bind(d.enabled ? 1 : 0, c.req.param('id')).run();
  return c.json({ ok: true });
});

api.delete('/devices/:id', requireAdmin, async (c) => {
  const id = c.req.param('id');
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM device_nonces WHERE device_id = ?').bind(id),
    c.env.DB.prepare('DELETE FROM devices WHERE id = ?').bind(id),
  ]);
  return c.json({ ok: true });
});
