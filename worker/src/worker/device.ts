// ESP32 routes: GET /api/device/config and POST /api/readings, HMAC-signed.

import { Hono, type MiddlewareHandler } from 'hono';
import { z } from 'zod';
import type { AppEnv, Env } from './env';
import { DEVICE_ID_RE, NONCE_RE, SIG_RE, SIG_WINDOW_S, canonicalString, deriveDeviceKey } from './devicesig';
import { fromHex, hmacSha256, sha256Hex, timingSafeEqual, utf8 } from './util';
import { loadSettings } from './settings';
import { streamFirmware } from './firmware';
import { HW_MAX_CHANNELS } from '../shared/types';
import { evaluate, type EvalState } from './evaluate';
import { closeAlert, notifyAlert, notifyRecovery, openAlert } from './alerts';
import { alertBody, alertTitle } from '../shared/alertText';
import { recordAcSamples, type AcSampleIn } from './aclog';
import { clientIp } from './auth';

const MAX_BODY = 64 * 1024;

interface DeviceRow {
  id: string;
  enabled: number;
  revoked_at: number | null;
  key_salt: string | null;
  key_hash: string | null;
  prev_key_salt: string | null;
  prev_key_hash: string | null;
  prev_key_expires_at: number | null;
}

function reject(status: number, error: string) {
  return new Response(JSON.stringify({ ok: false, error }), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

/** Verifies X-Device-Id / X-Timestamp / X-Nonce / X-Signature per the firmware contract. */
export const deviceAuth: MiddlewareHandler<AppEnv> = async (c, next) => {
  const env = c.env;
  const deviceId = c.req.header('X-Device-Id') ?? '';
  const tsStr = c.req.header('X-Timestamp') ?? '';
  const nonce = c.req.header('X-Nonce') ?? '';
  const sig = c.req.header('X-Signature') ?? '';
  if (!DEVICE_ID_RE.test(deviceId) || !/^\d{9,11}$/.test(tsStr) || !NONCE_RE.test(nonce) || !SIG_RE.test(sig)) {
    return reject(401, 'cabeceras_invalidas');
  }
  const nowS = Math.floor(Date.now() / 1000);
  if (Math.abs(nowS - Number(tsStr)) > SIG_WINDOW_S) return reject(401, 'timestamp_fuera_de_ventana');

  const len = Number(c.req.header('Content-Length') ?? '0');
  if (len > MAX_BODY) return reject(413, 'cuerpo_demasiado_grande');
  const body = new Uint8Array(await c.req.arrayBuffer());
  if (body.length > MAX_BODY) return reject(413, 'cuerpo_demasiado_grande');

  const dev = await env.DB.prepare('SELECT id, enabled, revoked_at, key_salt, key_hash, prev_key_salt, prev_key_hash, prev_key_expires_at FROM devices WHERE id = ?')
    .bind(deviceId)
    .first<DeviceRow>();
  if (!dev || !dev.enabled || dev.revoked_at || !dev.key_salt || !dev.key_hash) return reject(401, 'dispositivo_desconocido');

  const path = new URL(c.req.url).pathname;
  const canon = utf8(canonicalString(c.req.method, path, tsStr, nonce, await sha256Hex(body)));
  const sigBytes = fromHex(sig);

  const candidates: Array<{ salt: string; hash: string }> = [{ salt: dev.key_salt, hash: dev.key_hash }];
  if (dev.prev_key_salt && dev.prev_key_hash && (dev.prev_key_expires_at ?? 0) > Date.now()) {
    candidates.push({ salt: dev.prev_key_salt, hash: dev.prev_key_hash });
  }
  let valid = false;
  for (const k of candidates) {
    const key = await deriveDeviceKey(env.DEVICE_KEY_MASTER, deviceId, k.salt);
    if ((await sha256Hex(key)) !== k.hash) continue; // la clave no corresponde al hash guardado
    if (timingSafeEqual(await hmacSha256(utf8(key), canon), sigBytes)) valid = true;
  }
  if (!valid) return reject(401, 'firma_invalida');

  // Anti-replay: a nonce is accepted only once (kept 15 min, > 2 × window).
  const ins = await env.DB.prepare('INSERT INTO device_nonces (device_id, nonce, seen_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING')
    .bind(deviceId, nonce, Date.now())
    .run();
  if (!ins.meta.changes) return reject(409, 'nonce_repetido');

  c.set('deviceId', deviceId);
  c.set('rawBody', body);
  await next();
};

const statusEnum = z.enum(['ok', 'pending', 'alarm', 'disconnected', 'fault']);
const readingsSchema = z.object({
  device_id: z.string().regex(DEVICE_ID_RE),
  batch: z
    .array(
      z.object({
        ts_ms: z.number().int().positive(),
        uptime_s: z.number().int().nonnegative().optional(),
        time_synced: z.boolean().optional(),
        ac_voltage_v: z.number().finite().min(0).max(400).nullable().optional(),
        ac_frequency_hz: z.number().finite().min(0).max(80).nullable().optional(),
        ac_ok: z.boolean().optional(),
        ups_batt_v: z.number().finite().min(0).max(60).nullable().optional(),
        readings: z
          .array(
            z.object({
              id: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,31}$/),
              temp_c: z.number().finite().min(-60).max(125).nullable(),
              status: statusEnum,
            }),
          )
          .max(16),
      }),
    )
    .min(1)
    .max(240),
  meta: z
    .object({
      fw: z.string().max(32).optional(),
      build_note: z.string().max(80).optional(),
      reset_reason: z.string().max(24).optional(),
      sim: z.boolean().optional(),
    })
    .optional(),
});

interface FridgeEvalRow extends EvalState {
  id: string;
  name: string;
  enabled: number;
  alarm_min_c: number | null;
  alarm_max_c: number | null;
  clear_min_c: number | null;
  clear_max_c: number | null;
  calib_offset_c: number;
  last_seen_at: number | null;
}

export async function ingest(env: Env, deviceId: string, data: z.infer<typeof readingsSchema>, ip: string, ctx: { waitUntil(p: Promise<unknown>): void }) {
  const now = Date.now();
  const settings = await loadSettings(env);
  const { results: fridges } = await env.DB.prepare('SELECT * FROM fridges').all<FridgeEvalRow>();
  const byId = new Map(fridges.map((f) => [f.id, { ...f }]));
  const touched = new Set<string>();
  const rows: Array<[string, number, number | null, number | null, string]> = [];
  const toNotify: number[] = [];
  const recoveries: Array<{ type: 'temp' | 'sensor' | 'power'; subject: string; ts: number }> = [];
  const opens: Array<Parameters<typeof openAlert>[1]> = [];
  let accepted = 0;
  let maxUptime: number | null = null;
  let ac: { ts: number; v: number | null; hz: number | null; ok: boolean; batt: number | null } | null = null;
  const acSamples: AcSampleIn[] = [];

  // Samples in chronological order; those from the future (> 5 min) or older than 7 days are ignored.
  const batch = [...data.batch].sort((a, b) => a.ts_ms - b.ts_ms);
  for (const sample of batch) {
    if (sample.ts_ms > now + SIG_WINDOW_S * 1000 || sample.ts_ms < now - 7 * 86400000) continue;
    if (sample.time_synced === false) continue;
    if (sample.uptime_s !== undefined) maxUptime = sample.uptime_s;
    if (sample.ac_ok !== undefined) {
      const point = { ts: sample.ts_ms, v: sample.ac_voltage_v ?? null, hz: sample.ac_frequency_hz ?? null, ok: sample.ac_ok, batt: sample.ups_batt_v ?? null };
      acSamples.push(point);
      if (!ac || sample.ts_ms >= ac.ts) ac = point;
    }
    for (const r of sample.readings) {
      const f = byId.get(r.id);
      if (!f) continue;
      const raw = r.temp_c;
      const temp = raw === null ? null : raw + (f.calib_offset_c || 0);
      rows.push([f.id, sample.ts_ms, raw, temp, r.status]);
      accepted++;
      // Only samples newer than the last processed one are evaluated (buffer retries).
      if (f.last_seen_at !== null && sample.ts_ms <= f.last_seen_at) continue;
      f.last_seen_at = sample.ts_ms;
      (f as FridgeEvalRow & { last_raw?: number | null; last_temp?: number | null; last_status?: string }).last_raw = raw;
      (f as FridgeEvalRow & { last_temp?: number | null }).last_temp = temp;
      (f as FridgeEvalRow & { last_status?: string }).last_status = r.status;
      touched.add(f.id);
      if (!f.enabled) continue;
      const { state, events } = evaluate(
        {
          alarm_min_c: f.alarm_min_c,
          alarm_max_c: f.alarm_max_c,
          clear_min_c: f.clear_min_c,
          clear_max_c: f.clear_max_c,
          persist_samples: settings.alarm_persist_samples,
          persist_ms: settings.alarm_persist_ms,
          clear_samples: settings.alarm_clear_samples,
        },
        f,
        { ts: sample.ts_ms, temp_c: temp, status: r.status },
      );
      Object.assign(f, state);
      for (const ev of events) {
        if (ev.kind === 'temp_alarm_start') {
          const params = { name: f.name, value: ev.value, step: settings.display_step_c, min: f.alarm_min_c, max: f.alarm_max_c };
          opens.push({
            type: 'temp',
            subject: f.id,
            code: 'temp_alarm',
            params,
            title: alertTitle('temp_alarm', params),
            message: alertBody('temp_alarm', params),
            value_c: ev.value,
            ts: ev.ts,
          });
        } else if (ev.kind === 'sensor_fault_start') {
          const params = { name: f.name, status: ev.status };
          opens.push({
            type: 'sensor',
            subject: f.id,
            code: 'sensor_fault',
            params,
            title: alertTitle('sensor_fault', params),
            message: alertBody('sensor_fault', params),
            ts: ev.ts,
          });
        } else if (ev.kind === 'temp_alarm_end') recoveries.push({ type: 'temp', subject: f.id, ts: ev.ts });
        else recoveries.push({ type: 'sensor', subject: f.id, ts: ev.ts });
      }
    }
  }

  const updateStmts = [...touched].map((id) => {
    const f = byId.get(id) as FridgeEvalRow & { last_raw: number | null; last_temp: number | null; last_status: string };
    return env.DB.prepare(
      `UPDATE fridges SET temp_state = ?, out_count = ?, out_since = ?, in_count = ?, sensor_state = ?, fault_count = ?, fault_since = ?,
         last_temp_c = ?, last_raw_c = ?, last_status = ?, last_seen_at = ?, last_device_id = ? WHERE id = ?`,
    ).bind(f.temp_state, f.out_count, f.out_since, f.in_count, f.sensor_state, f.fault_count, f.fault_since, f.last_temp, f.last_raw, f.last_status, f.last_seen_at, deviceId, id);
  });
  const meta = data.meta ?? {};
  const devStmt = env.DB.prepare(
    `UPDATE devices SET last_seen_at = ?, last_ip = ?, last_uptime_s = COALESCE(?, last_uptime_s),
       fw_version = COALESCE(?, fw_version), fw_build_note = COALESCE(?, fw_build_note), reset_reason = COALESCE(?, reset_reason), sim_mode = COALESCE(?, sim_mode) WHERE id = ?`,
  ).bind(now, ip, maxUptime, meta.fw ?? null, meta.build_note ?? null, meta.reset_reason ?? null, meta.sim === undefined ? null : meta.sim ? 1 : 0, deviceId);
  // AC mains: remember when power was lost; the cron raises the alert after ac_outage_alert_min.
  const acStmts = [];
  if (ac && settings.ac_monitor_enabled) {
    acStmts.push(
      env.DB.prepare(
        `UPDATE devices SET ac_voltage_v = ?, ac_frequency_hz = ?, ac_ok = ?, ac_seen_at = ?, ups_batt_v = ?,
           ac_lost_since = CASE WHEN ? = 1 THEN NULL ELSE COALESCE(ac_lost_since, ?) END WHERE id = ?`,
      ).bind(ac.v, ac.hz, ac.ok ? 1 : 0, ac.ts, ac.batt, ac.ok ? 1 : 0, ac.ts, deviceId),
    );
    if (ac.ok) recoveries.push({ type: 'power', subject: `device:${deviceId}`, ts: ac.ts });
  }
  // One statement for the whole batch (json_each): few queries per invocation.
  const insertStmt = env.DB.prepare(
    `INSERT OR IGNORE INTO readings (fridge_id, ts, raw_c, temp_c, status)
     SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]'), json_extract(value, '$[3]'), json_extract(value, '$[4]')
       FROM json_each(?)`,
  ).bind(JSON.stringify(rows));
  await env.DB.batch([...(rows.length ? [insertStmt] : []), ...updateStmts, devStmt, ...acStmts]);
  if (acSamples.length) await recordAcSamples(env, deviceId, settings, acSamples);

  for (const o of opens) {
    const id = await openAlert(env, o);
    if (id) toNotify.push(id);
  }
  const closed = [];
  for (const r of recoveries) {
    const a = await closeAlert(env, r.type, r.subject, r.ts);
    if (a) closed.push(a);
  }
  // Notifications go out in the background so the ESP32 gets a fast reply.
  ctx.waitUntil(
    (async () => {
      for (const id of toNotify) await notifyAlert(env, id);
      for (const a of closed) await notifyRecovery(env, a, settings);
    })(),
  );
  // config_version lets the firmware re-fetch GET /api/device/config right away after a change.
  return { accepted, alerts_opened: toNotify.length, alerts_closed: closed.length, config_version: settings.config_version };
}

export const deviceRoutes = new Hono<AppEnv>();

deviceRoutes.get('/device/config', deviceAuth, async (c) => {
  const settings = await loadSettings(c.env);
  const { results } = await c.env.DB.prepare('SELECT * FROM fridges ORDER BY sort_order, id').all<Record<string, unknown>>();
  return c.json(
    {
      device_id: c.get('deviceId'),
      config_version: settings.config_version,
      simulation_mode: settings.simulation_mode,
      ac_monitor_enabled: settings.ac_monitor_enabled,
      hw_max_channels: HW_MAX_CHANNELS,
      sample_interval_ms: settings.sample_interval_ms,
      ntp_server: settings.ntp_server,
      alarm_persist_samples: settings.alarm_persist_samples,
      alarm_persist_ms: settings.alarm_persist_ms,
      alarm_clear_samples: settings.alarm_clear_samples,
      firmware: {
        version: settings.fw_latest_version || null,
        sha256: settings.fw_sha256 || null,
        size: settings.fw_size || 0,
        signature: settings.fw_signature || null,
        auto_update: settings.fw_auto_update !== false,
      },
      // Only enabled fridges with a probe channel are read by the firmware.
      fridges: results.filter((f) => f.enabled && f.channel).map((f) => ({
        id: f.id,
        name: f.name,
        type: f.type,
        channel: f.channel,
        nominal_min_c: f.nominal_min_c,
        nominal_max_c: f.nominal_max_c,
        alarm_min_c: f.alarm_min_c,
        alarm_max_c: f.alarm_max_c,
        clear_min_c: f.clear_min_c,
        clear_max_c: f.clear_max_c,
      })),
    },
    200,
    { 'Cache-Control': 'no-store' },
  );
});

deviceRoutes.post('/readings', deviceAuth, async (c) => {
  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder().decode(c.get('rawBody')));
  } catch {
    return reject(400, 'json_invalido');
  }
  const parsed = readingsSchema.safeParse(json);
  if (!parsed.success) return reject(400, 'payload_invalido');
  if (parsed.data.device_id !== c.get('deviceId')) return reject(400, 'device_id_no_coincide');
  const r = await ingest(c.env, c.get('deviceId'), parsed.data, clientIp(c), c.executionCtx);
  return c.json({ ok: true, ...r }, 200, { 'Cache-Control': 'no-store' });
});


deviceRoutes.get('/device/firmware', deviceAuth, async (c) => {
  const version = c.req.query('version') || undefined;
  return streamFirmware(c.env, version);
});
