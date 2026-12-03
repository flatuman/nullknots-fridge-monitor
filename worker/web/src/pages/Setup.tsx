import { useState } from 'preact/hooks';
import { api, errorText } from '../api';
import { LanguageSelect, useI18n } from '../i18n';
import { useBrand } from '../brand';
import { SiteFooter } from '../components/Footer';

export function Setup({ onDone }: { onDone: () => void }) {
  const { t } = useI18n();
  const { brand } = useBrand();
  const [f, setF] = useState({ setup_token: '', name: '', email: '', password: '' });
  const [err, setErr] = useState('');
  const set = (k: keyof typeof f) => (e: Event) => setF({ ...f, [k]: (e.target as HTMLInputElement).value });
  const submit = async (e: Event) => {
    e.preventDefault();
    try {
      await api('/api/setup', { json: f });
      onDone();
    } catch (x) {
      setErr(errorText(x));
    }
  };
  return (
    <div class="auth">
      <form class="card auth__card" onSubmit={submit}>
        <span class="logo-badge logo-badge--lg auth__logo"><img src={brand.logo_url} alt="" /></span>
        <h1>{t('setup.title')}</h1>
        <p class="muted">{t('setup.lead')}</p>
        <label>{t('setup.token')}<input type="password" required value={f.setup_token} onInput={set('setup_token')} /></label>
        <label>{t('setup.name')}<input required value={f.name} onInput={set('name')} /></label>
        <label>{t('setup.email')}<input type="email" required autoComplete="username" value={f.email} onInput={set('email')} /></label>
        <label>{t('setup.password')}<input type="password" minLength={12} required autoComplete="new-password" value={f.password} onInput={set('password')} /></label>
        {err && <p class="error">{err}</p>}
        <button class="btn btn--primary btn--big">{t('setup.submit')}</button>
        <LanguageSelect />
      </form>
      <SiteFooter />
    </div>
  );
}
