// Shared temperature formatting. Raw values are stored; only display is rounded.

import { DEFAULT_LOCALE, localeTag, type Locale } from './locale';

export const ALLOWED_STEPS = [0.5, 0.1, 0.01] as const;

/** Round to the configured step (e.g. 0.5 °C) and always show 2 decimals. */
export function formatTemp(value: number | null | undefined, step = 0.5, locale: Locale = DEFAULT_LOCALE): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  const s = step > 0 ? step : 0.5;
  const rounded = Math.round(value / s) * s;
  const clean = Math.abs(rounded) < 1e-9 ? 0 : rounded;
  return clean.toLocaleString(localeTag(locale), { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false });
}
