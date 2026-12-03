import { useState } from 'preact/hooks';
import { api, errorText, setCsrf } from '../api';
import { LanguageSelect, useI18n } from '../i18n';
import { useBrand } from '../brand';
import { SiteFooter } from '../components/Footer';

export function Login({ onLogin }: { onLogin: () => void }) {
  const { t } = useI18n();
  const { brand } = useBrand();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: Event) => {
    e.preventDefault();
    setBusy(true);
    setErr('');
    try {
      const r = await api<{ csrf: string }>('/api/auth/login', { json: { email, password } });
      setCsrf(r.csrf);
      onLogin();
    } catch (x) {
      setErr(errorText(x));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div class="auth">
      <form class="card auth__card" onSubmit={submit}>
        <span class="logo-badge logo-badge--lg auth__logo"><img src={brand.logo_url} alt="" /></span>
        <h1>{brand.app_name}</h1>
        <label>
          {t('login.email')}
          <input type="email" autoComplete="username" required value={email} onInput={(e) => setEmail((e.target as HTMLInputElement).value)} />
        </label>
        <label>
          {t('login.password')}
          <input type="password" autoComplete="current-password" required value={password} onInput={(e) => setPassword((e.target as HTMLInputElement).value)} />
        </label>
        {err && <p class="error">{err}</p>}
        <button class="btn btn--primary btn--big" disabled={busy}>
          {busy ? t('login.busy') : t('login.submit')}
        </button>
        <LanguageSelect />
      </form>
      <SiteFooter />
    </div>
  );
}
