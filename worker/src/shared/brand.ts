export const NULLKNOTS_URL = 'https://nullknots.com';
export const NULLKNOTS_NAME = 'NullKnots';

export const DEFAULT_APP_NAME = 'Fridge Monitor';
export const DEFAULT_APP_SHORT_NAME = 'Fridges';
export const DEFAULT_THEME_COLOR = '#0A0A0A';
export const DEFAULT_THEME_BG = '#F4F4F2';

export const HEX_COLOR_RE = /^#[0-9A-Fa-f]{6}$/;

export interface BrandPublic {
  app_name: string;
  app_short_name: string;
  theme_color: string;
  theme_bg: string;
  logo_url: string;
  has_custom_logo: boolean;
}

function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

function rgbToHex(r: number, g: number, b: number): string {
  const c = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  return `#${c(r)}${c(g)}${c(b)}`;
}

function mix(a: string, b: string, t: number): string {
  const [r1, g1, b1] = hexToRgb(a);
  const [r2, g2, b2] = hexToRgb(b);
  return rgbToHex(r1 + (r2 - r1) * t, g1 + (g2 - g1) * t, b1 + (b2 - b1) * t);
}

function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** CSS custom properties derived from the chosen theme colour and background. */
export function brandCssVars(color: string, bg: string, dark: boolean): Record<string, string> {
  const primary = HEX_COLOR_RE.test(color) ? color : DEFAULT_THEME_COLOR;
  const background = HEX_COLOR_RE.test(bg) ? bg : DEFAULT_THEME_BG;
  const onPrimary = luminance(primary) > 0.45 ? '#0A0A0A' : '#FFFFFF';
  if (!dark) {
    const ink = luminance(background) > 0.5 ? primary : '#0A0A0A';
    return {
      '--brand': primary,
      '--brand-blue': primary,
      '--brand-cream': background,
      '--brand-beige': mix(background, primary, 0.18),
      '--brand-accent': primary,
      '--bg': background,
      '--surface': mix(background, '#FFFFFF', 0.55),
      '--ink': ink,
      '--ink-soft': mix(ink, background, 0.35),
      '--line': mix(background, primary, 0.2),
      '--primary': primary,
      '--on-primary': onPrimary,
      '--gauge-track': mix(background, primary, 0.12),
    };
  }
  const darkBg = mix('#0A0A0A', primary, 0.18);
  const darkSurface = mix(darkBg, '#FFFFFF', 0.08);
  const ink = luminance(darkBg) > 0.45 ? '#0A0A0A' : '#F4F4F2';
  return {
    '--brand': primary,
    '--brand-blue': primary,
    '--brand-cream': background,
    '--brand-beige': mix(darkBg, '#FFFFFF', 0.16),
    '--brand-accent': mix(primary, '#FFFFFF', 0.25),
    '--bg': darkBg,
    '--surface': darkSurface,
    '--ink': ink,
    '--ink-soft': mix(ink, darkBg, 0.35),
    '--line': mix(darkBg, '#FFFFFF', 0.16),
    '--primary': mix(primary, '#FFFFFF', 0.2),
    '--on-primary': '#0A0A0A',
    '--gauge-track': mix(darkBg, '#FFFFFF', 0.1),
  };
}

