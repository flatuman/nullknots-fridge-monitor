export const LOCALES = ['en', 'es'] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = 'en';

export function isLocale(v: unknown): v is Locale {
  return v === 'en' || v === 'es';
}

export function localeTag(locale: Locale): string {
  return locale === 'es' ? 'es-ES' : 'en-GB';
}
