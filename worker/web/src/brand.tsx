import { createContext } from 'preact';
import { useContext, useEffect, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import { brandCssVars, DEFAULT_APP_NAME, DEFAULT_APP_SHORT_NAME, DEFAULT_THEME_BG, DEFAULT_THEME_COLOR, type BrandPublic } from '../../src/shared/brand';

export function applyBrandVars(color: string, bg: string) {
  const root = document.documentElement;
  const dark = root.dataset.theme === 'dark' || (root.dataset.theme !== 'light' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  const vars = brandCssVars(color, bg, dark);
  for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v);
  const theme = document.querySelector('meta[name="theme-color"]');
  if (theme) theme.setAttribute('content', color);
}

const FALLBACK: BrandPublic = {
  app_name: DEFAULT_APP_NAME,
  app_short_name: DEFAULT_APP_SHORT_NAME,
  theme_color: DEFAULT_THEME_COLOR,
  theme_bg: DEFAULT_THEME_BG,
  logo_url: '/brand/logo-main.svg',
  has_custom_logo: false,
};

const Ctx = createContext<{ brand: BrandPublic; reload: () => Promise<void> }>({ brand: FALLBACK, reload: async () => {} });

export function BrandProvider({ children }: { children: ComponentChildren }) {
  const [brand, setBrand] = useState<BrandPublic>(FALLBACK);
  const reload = async () => {
    try {
      const r = await fetch('/api/brand', { credentials: 'same-origin', cache: 'no-store' });
      if (!r.ok) return;
      const b = (await r.json()) as BrandPublic;
      setBrand(b);
      applyBrandVars(b.theme_color, b.theme_bg);
      document.title = b.app_name;
    } catch {
      /* keep defaults */
    }
  };
  useEffect(() => {
    reload();
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const on = () => applyBrandVars(brand.theme_color, brand.theme_bg);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return <Ctx.Provider value={{ brand, reload }}>{children}</Ctx.Provider>;
}

export function useBrand() {
  return useContext(Ctx);
}
