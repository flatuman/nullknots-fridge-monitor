// Alerts: open/close, Web Push delivery and cron tasks.

import type { AlertType, Settings } from '../shared/types';
import type { Env } from './env';
import { alertBody, alertTitle, isAlertCode, parseAlertParams, recoveryBody, recoveryTitle, type AlertCode, type AlertParams } from '../shared/alertText';
import { DEFAULT_LOCALE, isLocale, type Locale } from '../shared/locale';
import { loadSettings } from './settings';
import { acHourlyStmt, acRetentionStmts } from './aclog';
import { sendWebPush, type VapidKeys } from './webpush';

export interface OpenAlertInput {
  type: AlertType;
  subject: string;
  title: string;
  message: string;
  code?: AlertCode;
  params?: AlertParams;
  value_c?: number | null;
  ts: number;
}

interface AlertDb {
  id: number;
  type: AlertType;
  subject: string;
  tag: string;
  title: string;
  message: string;
  code: string | null;
  params: string | null;
  value_c: number | null;
  started_at: number;
  ended_at: number | null;
  acknowledged_at: number | null;
  last_notified_at: number | null;
  notify_count: number;
}

function vapid(env: Env): VapidKeys | null {
  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) return null;
  return { publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY, subject: env.VAPID_SUBJECT || 'mailto:admin@example.com' };
}

/** Abre una alerta si no hay ya una abierta (ended_at NULL) del mismo tipo y sujeto. Devuelve el id nuevo o null. */
export async function openAlert(env: Env, a: OpenAlertInput): Promise<number | null> {
  const existing = await env.DB.prepare('SELECT id FROM alerts WHERE type = ? AND subject = ? AND ended_at IS NULL').bind(a.type, a.subject).first();
  if (existing) return null;
  const r = await env.DB.prepare(
    "INSERT INTO alerts (type, subject, tag, title, message, value_c, started_at, code, params) VALUES (?, ?, 'pending', ?, ?, ?, ?, ?, ?) RETURNING id",
  )
    .bind(a.type, a.subject, a.title, a.message, a.value_c ?? null, a.ts, a.code ?? null, a.params ? JSON.stringify(a.params) : null)
    .first<{ id: number }>();
  if (!r) return null;
  // Stable, unique tag per alert: resends replace the same notification; a
  // new alert (the condition returns later) gets another tag.
  await env.DB.prepare('UPDATE alerts SET tag = ? WHERE id = ?').bind(`alerta-${r.id}`, r.id).run();
  return r.id;
}

/** Closes the open alert (condition resolved). Returns the closed row or null. */
export async function closeAlert(env: Env, type: AlertType, subject: string, ts: number): Promise<AlertDb | null> {
  const row = await env.DB.prepare('UPDATE alerts SET ended_at = ? WHERE type = ? AND subject = ? AND ended_at IS NULL RETURNING *')
    .bind(ts, type, subject)
    .first<AlertDb>();
  return row ?? null;
}

interface SubRow {
  id: number;
  endpoint: string;
  p256dh: string;
  auth: string;
}

export async function pushToAll(env: Env, data: Record<string, unknown>, opts: { ttl?: number; topic?: string; urgency?: 'high' | 'normal' } = {}) {
  const v = vapid(env);
  if (!v) return { sent: 0, failed: 0 };
  const { results } = await env.DB.prepare('SELECT id, endpoint, p256dh, auth FROM push_subscriptions').all<SubRow>();
  return pushToSubs(env, results, data, v, opts);
}

export async function pushToUser(env: Env, userId: number, data: Record<string, unknown>) {
  const v = vapid(env);
  if (!v) return { sent: 0, failed: 0, error: 'vapid_no_configurado' };
  const { results } = await env.DB.prepare('SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = ?').bind(userId).all<SubRow>();
  return pushToSubs(env, results, data, v, { ttl: 120 });
}

async function pushToSubs(env: Env, subs: SubRow[], data: Record<string, unknown>, v: VapidKeys, opts: { ttl?: number; topic?: string; urgency?: 'high' | 'normal' }) {
  let sent = 0;
  let failed = 0;
  const now = Date.now();
  await Promise.all(
    subs.map(async (s) => {
      try {
        const r = await sendWebPush(s, data, v, { ttl: opts.ttl, topic: opts.topic, urgency: opts.urgency });
        if (r.ok) {
          sent++;
          await env.DB.prepare('UPDATE push_subscriptions SET last_ok_at = ?, fail_count = 0 WHERE id = ?').bind(now, s.id).run();
        } else if (r.gone) {
          failed++;
          await env.DB.prepare('DELETE FROM push_subscriptions WHERE id = ?').bind(s.id).run();
        } else {
          failed++;
          console.warn('push fallo', r.status, new URL(s.endpoint).hostname);
          await env.DB.prepare('UPDATE push_subscriptions SET fail_count = fail_count + 1 WHERE id = ?').bind(s.id).run();
        }
      } catch (e) {
        failed++;
        console.error('push error', String(e));
      }
    }),
  );
  return { sent, failed };
}

function alertVisuals(a: AlertDb, locale: Locale, kind: 'alert' | 'recovery') {
  const params = parseAlertParams(a.params);
  const code = isAlertCode(a.code) ? a.code : null;
  if (kind === 'alert') {
    return {
      title: `⚠️ ${code ? alertTitle(code, params, locale) : a.title}`,
      body: code ? alertBody(code, params, locale) : a.message,
    };
  }
  return {
    title: code ? recoveryTitle(code, params, locale) : `✅ ${locale === 'es' ? 'Resuelto' : 'Resolved'}: ${a.title}`,
    body: code
      ? recoveryBody(code, params, locale, !!a.acknowledged_at)
      : locale === 'es'
        ? a.acknowledged_at
          ? 'La condición ha vuelto a la normalidad.'
          : 'La condición ha vuelto a la normalidad. Revisa y descarta la alerta en la app.'
        : a.acknowledged_at
          ? 'The condition is back to normal.'
          : 'The condition is back to normal. Review and dismiss the alert in the app.',
  };
}

async function pushLocalized(env: Env, a: AlertDb, kind: 'alert' | 'recovery', opts: { ttl?: number; topic?: string; urgency?: 'high' | 'normal' }) {
  const v = vapid(env);
  if (!v) return;
  const { results } = await env.DB.prepare(
    `SELECT s.id, s.endpoint, s.p256dh, s.auth, u.locale
       FROM push_subscriptions s JOIN users u ON u.id = s.user_id`,
  ).all<SubRow & { locale: string }>();
  const groups = new Map<Locale, SubRow[]>();
  for (const s of results) {
    const loc: Locale = isLocale(s.locale) ? s.locale : DEFAULT_LOCALE;
    const list = groups.get(loc) ?? [];
    list.push(s);
    groups.set(loc, list);
  }
  for (const [locale, subs] of groups) {
    const vis = alertVisuals(a, locale, kind);
    await pushToSubs(
      env,
      subs,
      {
        kind,
        title: vis.title,
        body: vis.body,
        tag: a.tag,
        alert_id: a.id,
        url: `/#/alerts?id=${a.id}`,
        renotify: true,
        requireInteraction: kind === 'alert',
        ts: Date.now(),
      },
      v,
      opts,
    );
  }
}

export async function notifyAlert(env: Env, alertId: number) {
  const a = await env.DB.prepare('SELECT * FROM alerts WHERE id = ?').bind(alertId).first<AlertDb>();
  if (!a || a.ended_at || a.acknowledged_at) return;
  const now = Date.now();
  await env.DB.prepare('UPDATE alerts SET last_notified_at = ?, notify_count = notify_count + 1 WHERE id = ?').bind(now, a.id).run();
  await pushLocalized(env, a, 'alert', { ttl: 120, topic: a.tag, urgency: 'high' });
}

export async function notifyRecovery(env: Env, a: AlertDb, settings: Settings) {
  if (!settings.notify_recovery) return;
  await env.DB.prepare('UPDATE alerts SET recovery_notified = 1 WHERE id = ?').bind(a.id).run();
  await pushLocalized(env, a, 'recovery', { ttl: 3600, topic: a.tag, urgency: 'normal' });
}

// ---------------------------------------------------------------------------
// Cron (every minute)

export async function runCron(env: Env, scheduledTime: number) {
  const now = scheduledTime || Date.now();
  const settings = await loadSettings(env);
  await checkNoData(env, settings, now);
  await checkPower(env, settings, now);
  await resendActive(env, settings, now);
  await housekeeping(env, settings, now);
}

async function checkNoData(env: Env, settings: Settings, now: number) {
  const timeoutMs = Math.max(60, settings.no_data_timeout_s) * 1000;
  const fmtAgo = (t: number) => `${Math.round((now - t) / 60000)} min`;

  // 1) Per device
  const { results: devices } = await env.DB.prepare(
    'SELECT id, name, last_seen_at FROM devices WHERE enabled = 1 AND revoked_at IS NULL AND last_seen_at IS NOT NULL',
  ).all<{ id: string; name: string; last_seen_at: number }>();
  const freshDevices = new Set<string>();
  for (const d of devices) {
    const subject = `device:${d.id}`;
    if (now - d.last_seen_at > timeoutMs) {
      const params = { name: d.name, ago: fmtAgo(d.last_seen_at) };
      const id = await openAlert(env, {
        type: 'no_data',
        subject,
        code: 'no_data_device',
        params,
        title: alertTitle('no_data_device', params),
        message: alertBody('no_data_device', params),
        ts: now,
      });
      if (id) await notifyAlert(env, id);
    } else {
      freshDevices.add(d.id);
      const closed = await closeAlert(env, 'no_data', subject, now);
      if (closed) await notifyRecovery(env, closed, settings);
    }
  }

  // 2) Per fridge (the device reports, but a channel is missing)
  const { results: fridges } = await env.DB.prepare(
    'SELECT id, name, enabled, last_seen_at, last_device_id FROM fridges WHERE last_seen_at IS NOT NULL',
  ).all<{ id: string; name: string; enabled: number; last_seen_at: number; last_device_id: string | null }>();
  for (const f of fridges) {
    const stale = now - f.last_seen_at > timeoutMs;
    if (f.enabled && stale && f.last_device_id && freshDevices.has(f.last_device_id)) {
      const params = { name: f.name, ago: fmtAgo(f.last_seen_at) };
      const id = await openAlert(env, {
        type: 'no_data',
        subject: f.id,
        code: 'no_data_fridge',
        params,
        title: alertTitle('no_data_fridge', params),
        message: alertBody('no_data_fridge', params),
        ts: now,
      });
      if (id) await notifyAlert(env, id);
    } else if (!stale || !f.enabled) {
      const closed = await closeAlert(env, 'no_data', f.id, now);
      if (closed) await notifyRecovery(env, closed, settings);
    }
  }
}

// Mains outage: the device keeps reporting (UPS) but the ZMPT101B sees no AC for N minutes.
async function checkPower(env: Env, settings: Settings, now: number) {
  if (!settings.ac_monitor_enabled) {
    const { results } = await env.DB.prepare("SELECT subject FROM alerts WHERE type = 'power' AND ended_at IS NULL").all<{ subject: string }>();
    for (const r of results) await closeAlert(env, 'power', r.subject, now);
    return;
  }
  const delayMs = Math.max(1, settings.ac_outage_alert_min) * 60000;
  const { results } = await env.DB.prepare(
    'SELECT id, name, ac_lost_since, ac_voltage_v FROM devices WHERE enabled = 1 AND revoked_at IS NULL AND ac_lost_since IS NOT NULL',
  ).all<{ id: string; name: string; ac_lost_since: number; ac_voltage_v: number | null }>();
  for (const d of results) {
    if (now - d.ac_lost_since < delayMs) continue;
    const mins = Math.round((now - d.ac_lost_since) / 60000);
    const params = { name: d.name, ago: `${mins} min`, voltage_v: d.ac_voltage_v };
    const id = await openAlert(env, {
      type: 'power',
      subject: `device:${d.id}`,
      code: 'power_outage',
      params,
      title: alertTitle('power_outage', params),
      message: alertBody('power_outage', params),
      ts: now,
    });
    if (id) await notifyAlert(env, id);
  }
}

async function resendActive(env: Env, settings: Settings, now: number) {
  const intervalMs = Math.max(30, settings.push_resend_interval_s) * 1000;
  // 10 s margin so cron drift does not skip a minute.
  const { results } = await env.DB.prepare(
    'SELECT id FROM alerts WHERE ended_at IS NULL AND acknowledged_at IS NULL AND (last_notified_at IS NULL OR last_notified_at <= ?)',
  )
    .bind(now - intervalMs + 10_000)
    .all<{ id: number }>();
  for (const r of results) await notifyAlert(env, r.id);
}

async function housekeeping(env: Env, settings: Settings, now: number) {
  // rows_read budget (D1 free tier: 5M/day). readings has PRIMARY KEY (fridge_id, ts):
  // every readings query MUST filter by fridge_id (here via IN (SELECT id FROM fridges))
  // so SQLite does a PK range search instead of scanning the whole table.
  // A plain "WHERE ts >= ?" scanned all rows (~50k, growing to ~860k) on each run.
  const d = new Date(now);
  const stmts = [
    // Uses idx_nonces_seen: reads only the expired nonces.
    env.DB.prepare('DELETE FROM device_nonces WHERE seen_at < ?').bind(now - 15 * 60 * 1000),
  ];
  if (d.getUTCMinutes() % 30 === 7) {
    // Hourly aggregates of the previous and current hour, twice an hour so a skipped cron tick
    // does not lose an hour (idempotent): ~2 h x 240 rows per fridge.
    const from = Math.floor(now / 3600000) * 3600000 - 3600000;
    stmts.push(
      env.DB.prepare(
        `INSERT OR REPLACE INTO readings_hourly (fridge_id, hour_ts, min_c, max_c, avg_c, n)
         SELECT fridge_id, (ts / 3600000) * 3600000 AS h, MIN(temp_c), MAX(temp_c), AVG(temp_c), COUNT(*)
           FROM readings WHERE fridge_id IN (SELECT id FROM fridges) AND ts >= ? GROUP BY fridge_id, h`,
      ).bind(from),
      acHourlyStmt(env, from),
    );
  }
  if (d.getUTCHours() === 3 && d.getUTCMinutes() === 17) {
    // Daily retention (reads only the rows it deletes, via the PK / indexes).
    stmts.push(
      env.DB.prepare('DELETE FROM readings WHERE fridge_id IN (SELECT id FROM fridges) AND ts < ?').bind(now - settings.raw_retention_days * 86400000),
      env.DB.prepare('DELETE FROM readings_hourly WHERE fridge_id IN (SELECT id FROM fridges) AND hour_ts < ?').bind(now - settings.hourly_retention_days * 86400000),
      env.DB.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(now),
      env.DB.prepare('DELETE FROM login_attempts WHERE locked_until < ? AND window_start < ?').bind(now, now - 86400000),
      // Acknowledged + resolved alerts older than 30 days.
      env.DB.prepare('DELETE FROM alerts WHERE acknowledged_at < ? AND ended_at IS NOT NULL').bind(now - 30 * 86400000),
      ...acRetentionStmts(env, settings, now),
    );
  }
  await env.DB.batch(stmts);
}

