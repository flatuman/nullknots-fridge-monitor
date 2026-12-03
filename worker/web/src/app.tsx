import { useEffect, useState } from 'preact/hooks';
import { api, setCsrf } from './api';
import { Login } from './pages/Login';
import { Setup } from './pages/Setup';
import { Dashboard } from './pages/Dashboard';
import { FridgeDetail } from './pages/FridgeDetail';
import { Alerts } from './pages/Alerts';
import { SettingsPage } from './pages/Settings';
import { MainsLog } from './pages/MainsLog';
import { syncPush } from './push';
import { LocaleProvider, loadLocale, saveLocale, useI18n, type Locale } from './i18n';
import { isLocale } from '../../src/shared/locale';
import { SiteFooter } from './components/Footer';
import { BrandProvider, useBrand } from './brand';

export interface Me {
  id: number;
  name: string;
  email: string;
  role: 'admin' | 'user';
  locale?: Locale;
}

function useHash() {
  const [hash, setHash] = useState(location.hash || '#/');
  useEffect(() => {
    const on = () => setHash(location.hash || '#/');
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return hash;
}

export function navigate(h: string) {
  location.hash = h;
}

function persistLocale(locale: Locale, signedIn: boolean) {
  saveLocale(locale);
  if (signedIn) api('/api/auth/locale', { method: 'PUT', json: { locale } }).catch(() => {});
}

export function App() {
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  return (
    <BrandProvider>
      <LocaleProvider initial={loadLocale()} onChange={(l) => persistLocale(l, !!me)}>
        <AppInner me={me} setMe={setMe} />
      </LocaleProvider>
    </BrandProvider>
  );
}

function AppInner({ me, setMe }: { me: Me | null | undefined; setMe: (m: Me | null | undefined) => void }) {
  const { t, setLocale } = useI18n();
  const [needsSetup, setNeedsSetup] = useState(false);
  const [alertCount, setAlertCount] = useState(0);
  const hash = useHash();

  const loadMe = async () => {
    try {
      const r = await api<{ user: Me; csrf: string }>('/api/auth/me');
      setCsrf(r.csrf);
      const stored = loadLocale();
      if (isLocale(localStorage.getItem('mn-locale'))) {
        if (r.user.locale !== stored) persistLocale(stored, true);
      } else if (isLocale(r.user.locale)) {
        setLocale(r.user.locale);
      }
      setMe({ ...r.user, locale: loadLocale() });
      syncPush();
    } catch {
      setMe(null);
      try {
        const s = await api<{ needs_setup: boolean }>('/api/setup/status');
        setNeedsSetup(s.needs_setup);
      } catch {
        /* offline */
      }
    }
  };

  useEffect(() => {
    loadMe();
    const out = () => setMe(null);
    window.addEventListener('mn-logout', out);
    const onMsg = (e: MessageEvent) => {
      if (e.data?.type === 'navigate' && typeof e.data.url === 'string' && e.data.url.startsWith('#/')) navigate(e.data.url);
    };
    navigator.serviceWorker?.addEventListener('message', onMsg);
    return () => {
      window.removeEventListener('mn-logout', out);
      navigator.serviceWorker?.removeEventListener('message', onMsg);
    };
  }, []);

  const { brand } = useBrand();
  const logo = brand.logo_url;
  if (me === undefined) return <div class="splash"><span class="logo-badge logo-badge--xl"><img src={logo} alt="" /></span></div>;
  if (!me) return needsSetup ? <Setup onDone={() => setNeedsSetup(false)} /> : <Login onLogin={loadMe} />;

  const [route, query] = hash.slice(1).split('?');
  const params = new URLSearchParams(query ?? '');
  let page;
  let tab = 'panel';
  if (route.startsWith('/fridge/')) {
    page = <FridgeDetail id={decodeURIComponent(route.slice(8))} />;
  } else if (route === '/mains' || route === '/corriente') {
    page = <MainsLog />;
  } else if (route === '/alerts') {
    page = <Alerts focusId={Number(params.get('id')) || null} onCount={setAlertCount} />;
    tab = 'alerts';
  } else if (route.startsWith('/settings')) {
    page = <SettingsPage me={me} onLogout={() => setMe(null)} />;
    tab = 'settings';
  } else {
    page = <Dashboard onAlertCount={setAlertCount} />;
  }

  return (
    <div class="shell">
      <header class="topbar">
        <a href="#/" class="topbar__brand" aria-label={t('app.home')}>
          <span class="logo-badge logo-badge--sm"><img src={logo} alt="" /></span>
          <div>
            <div class="topbar__title">{brand.app_name}</div>
            <div class="topbar__sub">{t('app.hello', { name: me.name })}</div>
          </div>
        </a>
      </header>
      <main class="content">{page}</main>
      <SiteFooter />
      <nav class="tabbar">
        <a href="#/" class={tab === 'panel' ? 'active' : ''}>
          <span class="ico">🌡️</span>{t('nav.dash')}
        </a>
        <a href="#/alerts" class={tab === 'alerts' ? 'active' : ''}>
          <span class="ico">🔔{alertCount > 0 && <b class="badge">{alertCount}</b>}</span>{t('nav.alerts')}
        </a>
        <a href="#/settings" class={tab === 'settings' ? 'active' : ''}>
          <span class="ico">⚙️</span>{t('nav.settings')}
        </a>
      </nav>
    </div>
  );
}
