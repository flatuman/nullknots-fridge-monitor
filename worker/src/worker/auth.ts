// User authentication: PBKDF2-SHA256 + pepper (secret), sessions in D1 with a cookie
// __Host- HttpOnly Secure SameSite=Strict, a CSRF token per session and attempt rate limiting.

import type { Context, MiddlewareHandler } from 'hono';
import { getCookie } from 'hono/cookie';
import type { AppEnv, Env, SessionUser } from './env';
import { b64urlDecode, b64urlEncode, randomToken, sha256Hex, timingSafeEqualStr } from './util';
import { hashPassword, verifyPassword } from './password';
export { hashPassword, verifyPassword, PBKDF2_ITER } from './password';

export const SESSION_COOKIE = '__Host-mn_session';
export const SESSION_TTL_MS = 30 * 24 * 3600 * 1000;
const ACCOUNT_MAX_FAILS = 5;
const ACCOUNT_LOCK_MS = 15 * 60 * 1000;
const IP_MAX_FAILS = 10;
const IP_WINDOW_MS = 15 * 60 * 1000;
const IP_LOCK_MS = 30 * 60 * 1000;

export function clientIp(c: Context): string {
  return c.req.header('CF-Connecting-IP') ?? '0.0.0.0';
}

export async function ipLocked(env: Env, ip: string, now: number): Promise<boolean> {
  const r = await env.DB.prepare('SELECT locked_until FROM login_attempts WHERE ip = ?').bind(ip).first<{ locked_until: number }>();
  return !!r && r.locked_until > now;
}

export async function recordIpFailure(env: Env, ip: string, now: number) {
  await env.DB.prepare(
    `INSERT INTO login_attempts (ip, count, window_start, locked_until) VALUES (?1, 1, ?2, 0)
     ON CONFLICT(ip) DO UPDATE SET
       count = CASE WHEN window_start < ?2 - ?3 THEN 1 ELSE count + 1 END,
       window_start = CASE WHEN window_start < ?2 - ?3 THEN ?2 ELSE window_start END,
       locked_until = CASE WHEN (CASE WHEN window_start < ?2 - ?3 THEN 1 ELSE count + 1 END) >= ?4 THEN ?2 + ?5 ELSE locked_until END`,
  )
    .bind(ip, now, IP_WINDOW_MS, IP_MAX_FAILS, IP_LOCK_MS)
    .run();
}

export interface UserRow {
  id: number;
  email: string;
  name: string;
  role: 'admin' | 'user';
  pw_hash: string;
  pw_salt: string;
  pw_iter: number;
  failed_count: number;
  locked_until: number;
}

export type LoginResult = { ok: true; user: UserRow } | { ok: false; reason: 'invalid' | 'locked' | 'ip_locked' };

const DUMMY_SALT = b64urlEncode(new Uint8Array(16));

export async function attemptLogin(env: Env, ip: string, email: string, password: string, now: number): Promise<LoginResult> {
  if (await ipLocked(env, ip, now)) return { ok: false, reason: 'ip_locked' };
  const user = await env.DB.prepare('SELECT * FROM users WHERE email = ?').bind(email.trim()).first<UserRow>();
  if (!user) {
    await hashPassword(env.PASSWORD_PEPPER, password, b64urlDecode(DUMMY_SALT)); // tiempo similar
    await recordIpFailure(env, ip, now);
    return { ok: false, reason: 'invalid' };
  }
  if (user.locked_until > now) {
    await recordIpFailure(env, ip, now);
    return { ok: false, reason: 'locked' };
  }
  const ok = await verifyPassword(env.PASSWORD_PEPPER, password, user.pw_hash, user.pw_salt, user.pw_iter);
  if (!ok) {
    const fails = user.failed_count + 1;
    const lock = fails >= ACCOUNT_MAX_FAILS ? now + ACCOUNT_LOCK_MS : 0;
    await env.DB.prepare('UPDATE users SET failed_count = ?, locked_until = ? WHERE id = ?')
      .bind(lock ? 0 : fails, lock, user.id)
      .run();
    await recordIpFailure(env, ip, now);
    return { ok: false, reason: lock ? 'locked' : 'invalid' };
  }
  await env.DB.prepare('UPDATE users SET failed_count = 0, locked_until = 0 WHERE id = ?').bind(user.id).run();
  return { ok: true, user };
}

export async function createSession(env: Env, userId: number, userAgent: string | undefined, now: number) {
  const token = randomToken(32);
  const csrf = randomToken(24);
  await env.DB.prepare(
    'INSERT INTO sessions (id_hash, user_id, csrf_token, created_at, expires_at, last_seen_at, user_agent) VALUES (?, ?, ?, ?, ?, ?, ?)',
  )
    .bind(await sha256Hex(token), userId, csrf, now, now + SESSION_TTL_MS, now, (userAgent ?? '').slice(0, 200))
    .run();
  return { token, csrf };
}

export function sessionCookie(token: string, maxAgeS: number): string {
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAgeS}`;
}

export async function loadSession(c: Context<AppEnv>): Promise<SessionUser | null> {
  const token = getCookie(c, SESSION_COOKIE);
  if (!token || token.length > 100) return null;
  const now = Date.now();
  const idHash = await sha256Hex(token);
  const row = await c.env.DB.prepare(
    `SELECT s.id_hash, s.csrf_token, s.expires_at, s.last_seen_at, u.id, u.email, u.name, u.role, u.locale
       FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id_hash = ?`,
  )
    .bind(idHash)
    .first<{ id_hash: string; csrf_token: string; expires_at: number; last_seen_at: number; id: number; email: string; name: string; role: 'admin' | 'user'; locale: string }>();
  if (!row || row.expires_at <= now) return null;
  if (now - row.last_seen_at > 6 * 3600 * 1000) {
    // Sliding session: renewed at most every 6 h
    c.executionCtx.waitUntil(
      c.env.DB.prepare('UPDATE sessions SET last_seen_at = ?, expires_at = ? WHERE id_hash = ?').bind(now, now + SESSION_TTL_MS, idHash).run(),
    );
  }
  return { id: row.id, email: row.email, name: row.name, role: row.role, locale: row.locale === 'es' ? 'es' : 'en', csrf: row.csrf_token, sessionHash: idHash };
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** Requires a valid session and, on mutating methods, an X-CSRF-Token header + same origin. */
export const requireUser: MiddlewareHandler<AppEnv> = async (c, next) => {
  const user = await loadSession(c);
  if (!user) return c.json({ error: 'no_autenticado' }, 401);
  if (!SAFE_METHODS.has(c.req.method)) {
    if (!sameOrigin(c)) return c.json({ error: 'origen_no_permitido' }, 403);
    const sent = c.req.header('X-CSRF-Token') ?? '';
    if (!sent || !timingSafeEqualStr(sent, user.csrf)) return c.json({ error: 'csrf' }, 403);
  }
  c.set('user', user);
  await next();
};

export const requireAdmin: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (c.get('user')?.role !== 'admin') return c.json({ error: 'solo_admin' }, 403);
  await next();
};

/** Comprueba Origin / Sec-Fetch-Site para peticiones de navegador que modifican estado. */
export function sameOrigin(c: Context): boolean {
  const reqOrigin = new URL(c.req.url).origin;
  const origin = c.req.header('Origin');
  if (origin) return origin === reqOrigin;
  const sfs = c.req.header('Sec-Fetch-Site');
  if (sfs) return sfs === 'same-origin';
  return false;
}
