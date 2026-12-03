// API client: HttpOnly session cookie + X-CSRF-Token on mutating methods.

import { translate } from './i18n';

let csrf = '';
export function setCsrf(t: string) {
  csrf = t;
}
export function getCsrf() {
  return csrf;
}

export class ApiError extends Error {
  constructor(public status: number, public code: string) {
    super(code);
  }
}

export async function api<T = any>(path: string, opts: { method?: string; json?: unknown; body?: BodyInit; headers?: Record<string, string> } = {}): Promise<T> {
  const method = opts.method ?? (opts.json !== undefined || opts.body ? 'POST' : 'GET');
  const headers: Record<string, string> = { Accept: 'application/json', ...(opts.headers ?? {}) };
  if (method !== 'GET') headers['X-CSRF-Token'] = csrf;
  let body = opts.body;
  if (opts.json !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(opts.json);
  }
  const res = await fetch(path, { method, headers, body, credentials: 'same-origin', cache: 'no-store' });
  let data: any = null;
  try {
    data = await res.json();
  } catch {
    /* sin cuerpo */
  }
  if (!res.ok) {
    if (res.status === 401 && path !== '/api/auth/me' && path !== '/api/auth/login') window.dispatchEvent(new Event('mn-logout'));
    throw new ApiError(res.status, data?.error ?? `http_${res.status}`);
  }
  return data as T;
}

export function errorText(e: unknown): string {
  if (e instanceof ApiError) {
    const key = `err.${e.code}`;
    const text = translate(key, { code: e.code });
    return text === key ? translate('err.generic', { code: e.code }) : text;
  }
  return translate('err.offline');
}
