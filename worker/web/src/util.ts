import { formatTemp as formatTempShared } from '../../src/shared/format';
import { localeTag, type Locale } from '../../src/shared/locale';
import { loadLocale, translate } from './i18n';

export function formatTemp(value: number | null | undefined, step = 0.5): string {
  return formatTempShared(value, step, loadLocale());
}

export function timeAgo(ts: number | null | undefined, now = Date.now(), locale?: Locale): string {
  const loc = locale ?? loadLocale();
  const t = (k: string, n?: number) => translate(k, n === undefined ? undefined : { n }, loc);
  if (!ts) return t('time.never');
  const s = Math.max(0, Math.round((now - ts) / 1000));
  if (s < 60) return t('time.s', s);
  const m = Math.round(s / 60);
  if (m < 60) return t('time.m', m);
  const h = Math.round(m / 60);
  if (h < 48) return t('time.h', h);
  return t('time.d', Math.round(h / 24));
}

export function dateTime(ts: number | null | undefined, locale?: Locale): string {
  if (!ts) return '—';
  return new Date(ts).toLocaleString(localeTag(locale ?? loadLocale()), { dateStyle: 'short', timeStyle: 'short' });
}

export const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || (navigator as any).standalone === true;
export const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
