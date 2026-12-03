import { DEFAULT_SETTINGS, type Settings } from '../shared/types';
import type { Env } from './env';

export async function loadSettings(env: Env): Promise<Settings> {
  const { results } = await env.DB.prepare('SELECT key, value FROM settings').all<{ key: string; value: string }>();
  const s: Record<string, unknown> = { ...DEFAULT_SETTINGS };
  for (const r of results) {
    if (r.key in DEFAULT_SETTINGS) {
      try {
        s[r.key] = JSON.parse(r.value);
      } catch {
        /* ignora valores corruptos: se queda el defecto */
      }
    }
  }
  return s as unknown as Settings;
}

export async function saveSettings(env: Env, patch: Partial<Settings>, opts: { bumpConfig?: boolean } = {}): Promise<void> {
  const stmts = Object.entries(patch)
    .filter(([k, v]) => k in DEFAULT_SETTINGS && k !== 'config_version' && v !== undefined)
    .map(([k, v]) =>
      env.DB.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind(
        k,
        JSON.stringify(v),
      ),
    );
  if (!stmts.length) return;
  const bump = opts.bumpConfig !== false;
  await env.DB.batch(bump ? [...stmts, bumpConfigVersionStmt(env)] : stmts);
}

export function bumpConfigVersionStmt(env: Env) {
  return env.DB.prepare(
    "INSERT INTO settings (key, value) VALUES ('config_version', '2') ON CONFLICT(key) DO UPDATE SET value = CAST(CAST(value AS INTEGER) + 1 AS TEXT)",
  );
}
