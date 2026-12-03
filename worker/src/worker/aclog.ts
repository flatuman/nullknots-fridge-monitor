// AC mains voltage/frequency log: samples, open/close fault events, hourly
// aggregates and retention. All SQL filters by device_id so D1 uses the PK.

import type { AcFaultType, Settings } from '../shared/types';
import { classifyAc } from '../shared/ac';
import type { Env } from './env';

export interface AcSampleIn {
  ts: number;
  v: number | null;
  hz: number | null;
  ok: boolean;
}

interface Tracked {
  id: number | null; // null = not yet persisted
  type: AcFaultType;
  started_at: number;
  ended_at: number | null;
  min_v: number | null;
  max_v: number | null;
  min_hz: number | null;
  max_hz: number | null;
}

function bump(ev: Tracked, v: number | null, hz: number | null) {
  if (v !== null) {
    ev.min_v = ev.min_v === null ? v : Math.min(ev.min_v, v);
    ev.max_v = ev.max_v === null ? v : Math.max(ev.max_v, v);
  }
  if (hz !== null) {
    ev.min_hz = ev.min_hz === null ? hz : Math.min(ev.min_hz, hz);
    ev.max_hz = ev.max_hz === null ? hz : Math.max(ev.max_hz, hz);
  }
}

export async function recordAcSamples(env: Env, deviceId: string, settings: Settings, samples: AcSampleIn[]): Promise<void> {
  if (!settings.ac_monitor_enabled || samples.length === 0) return;
  const sorted = [...samples].sort((a, b) => a.ts - b.ts);

  const { results: openRows } = await env.DB.prepare(
    'SELECT id, type, started_at, min_v, max_v, min_hz, max_hz FROM ac_events WHERE device_id = ? AND ended_at IS NULL',
  )
    .bind(deviceId)
    .all<{ id: number; type: AcFaultType; started_at: number; min_v: number | null; max_v: number | null; min_hz: number | null; max_hz: number | null }>();

  const open = new Map<AcFaultType, Tracked>(
    openRows.map((r) => [
      r.type,
      { id: r.id, type: r.type, started_at: r.started_at, ended_at: null, min_v: r.min_v, max_v: r.max_v, min_hz: r.min_hz, max_hz: r.max_hz },
    ]),
  );
  const closed: Tracked[] = [];
  const touchedOpen = new Set<AcFaultType>();

  for (const s of sorted) {
    const present = new Set(classifyAc(s.v, s.hz, settings));
    for (const type of present) {
      const ev = open.get(type);
      if (ev) {
        bump(ev, s.v, s.hz);
        if (ev.id !== null) touchedOpen.add(type);
      } else {
        open.set(type, { id: null, type, started_at: s.ts, ended_at: null, min_v: s.v, max_v: s.v, min_hz: s.hz, max_hz: s.hz });
      }
    }
    for (const [type, ev] of [...open.entries()]) {
      if (present.has(type)) continue;
      ev.ended_at = s.ts;
      closed.push(ev);
      open.delete(type);
      touchedOpen.delete(type);
    }
  }

  const stmts: D1PreparedStatement[] = [
    env.DB.prepare(
      `INSERT OR IGNORE INTO ac_samples (device_id, ts, voltage_v, frequency_hz, ok)
       SELECT ?, json_extract(value, '$.ts'), json_extract(value, '$.v'), json_extract(value, '$.hz'), json_extract(value, '$.ok')
         FROM json_each(?)`,
    ).bind(
      deviceId,
      JSON.stringify(sorted.map((s) => ({ ts: s.ts, v: s.v, hz: s.hz, ok: s.ok ? 1 : 0 }))),
    ),
  ];

  for (const ev of closed) {
    if (ev.id !== null) {
      stmts.push(
        env.DB.prepare(
          `UPDATE ac_events SET ended_at = ?, duration_ms = ? - started_at, min_v = ?, max_v = ?, min_hz = ?, max_hz = ?
            WHERE id = ? AND device_id = ? AND ended_at IS NULL`,
        ).bind(ev.ended_at, ev.ended_at, ev.min_v, ev.max_v, ev.min_hz, ev.max_hz, ev.id, deviceId),
      );
    } else {
      stmts.push(
        env.DB.prepare(
          `INSERT INTO ac_events (device_id, type, started_at, ended_at, duration_ms, min_v, max_v, min_hz, max_hz)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).bind(deviceId, ev.type, ev.started_at, ev.ended_at, (ev.ended_at ?? ev.started_at) - ev.started_at, ev.min_v, ev.max_v, ev.min_hz, ev.max_hz),
      );
    }
  }

  for (const ev of open.values()) {
    if (ev.id === null) {
      stmts.push(
        env.DB.prepare(
          'INSERT INTO ac_events (device_id, type, started_at, min_v, max_v, min_hz, max_hz) VALUES (?, ?, ?, ?, ?, ?, ?)',
        ).bind(deviceId, ev.type, ev.started_at, ev.min_v, ev.max_v, ev.min_hz, ev.max_hz),
      );
    } else if (touchedOpen.has(ev.type)) {
      stmts.push(
        env.DB.prepare('UPDATE ac_events SET min_v = ?, max_v = ?, min_hz = ?, max_hz = ? WHERE id = ? AND device_id = ?').bind(
          ev.min_v,
          ev.max_v,
          ev.min_hz,
          ev.max_hz,
          ev.id,
          deviceId,
        ),
      );
    }
  }

  await env.DB.batch(stmts);
}

export function acHourlyStmt(env: Env, fromTs: number) {
  return env.DB.prepare(
    `INSERT OR REPLACE INTO ac_hourly (device_id, hour_ts, min_v, max_v, avg_v, min_hz, max_hz, avg_hz, n)
     SELECT device_id, (ts / 3600000) * 3600000 AS h,
            MIN(voltage_v), MAX(voltage_v), AVG(voltage_v),
            MIN(frequency_hz), MAX(frequency_hz), AVG(frequency_hz), COUNT(*)
       FROM ac_samples
      WHERE device_id IN (SELECT id FROM devices) AND ts >= ?
      GROUP BY device_id, h`,
  ).bind(fromTs);
}

export function acRetentionStmts(env: Env, settings: Settings, now: number) {
  const sampleCut = now - settings.ac_sample_retention_days * 86400000;
  const eventCut = now - settings.ac_event_retention_days * 86400000;
  const hourlyCut = now - settings.ac_event_retention_days * 86400000;
  return [
    env.DB.prepare('DELETE FROM ac_samples WHERE device_id IN (SELECT id FROM devices) AND ts < ?').bind(sampleCut),
    env.DB.prepare('DELETE FROM ac_hourly WHERE device_id IN (SELECT id FROM devices) AND hour_ts < ?').bind(hourlyCut),
    env.DB.prepare(
      'DELETE FROM ac_events WHERE device_id IN (SELECT id FROM devices) AND started_at < ? AND ended_at IS NOT NULL',
    ).bind(eventCut),
  ];
}

export async function clearAcLog(env: Env): Promise<void> {
  await env.DB.batch([
    env.DB.prepare('DELETE FROM ac_samples WHERE device_id IN (SELECT id FROM devices)'),
    env.DB.prepare('DELETE FROM ac_hourly WHERE device_id IN (SELECT id FROM devices)'),
    env.DB.prepare('DELETE FROM ac_events WHERE device_id IN (SELECT id FROM devices)'),
  ]);
}
