import { useEffect, useState } from 'preact/hooks';
import { api, errorText, getCsrf } from '../api';
import type { Me } from '../app';
import { AC_SENSE_GPIO, CHANNEL_GPIO, HW_MAX_CHANNELS, UPS_BATT_GPIO, type DeviceInfo, type FridgeStatus, type Settings, type UserInfo } from '../../../src/shared/types';
import { currentPushState, disablePush, enablePush } from '../push';
import { compressImage, brandAssets } from '../image';
import { dateTime, isIOS, isStandalone, pushSupported, timeAgo } from '../util';
import { LanguageSelect, useI18n } from '../i18n';
import { useBrand } from '../brand';
import { applyBrandVars } from '../brand';

function useMsg() {
  const { t } = useI18n();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const run = async (fn: () => Promise<unknown>, okText?: string) => {
    setMsg(null);
    try {
      await fn();
      setMsg({ ok: true, text: okText ?? t('settings.saved') });
      return true;
    } catch (e) {
      setMsg({ ok: false, text: errorText(e) });
      return false;
    }
  };
  const view = msg && <p class={msg.ok ? 'okmsg' : 'error'}>{msg.text}</p>;
  return { run, view };
}

const num = (v: string): number | null => {
  const t = v.trim().replace(',', '.');
  if (t === '') return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
};
const show = (v: number | null | undefined) => (v === null || v === undefined ? '' : String(v).replace('.', ','));

export function SettingsPage({ me, onLogout }: { me: Me; onLogout: () => void }) {
  const { t } = useI18n();
  const [section, setSection] = useState('notificaciones');
  const sections = [
    ['notificaciones', t('settings.push')],
    ['fridges', t('settings.fridges')],
    ['equipo', t('settings.hardware')],
    ['general', t('settings.general')],
    ['usuarios', t('settings.users')],
    ['dispositivos', t('settings.devices')],
    ['cuenta', t('settings.account')],
    ['marca', t('settings.brand')],
  ];
  return (
    <div class="settings">
      <div class="seg seg--wrap">
        {sections.map(([k, l]) => (
          <button key={k} class={section === k ? 'on' : ''} onClick={() => setSection(k)}>
            {l}
          </button>
        ))}
      </div>
      {section === 'notificaciones' && <PushSection />}
      {section === 'fridges' && <FridgesSection />}
      {section === 'equipo' && <HardwareSection />}
      {section === 'general' && <GeneralSection />}
      {section === 'usuarios' && <UsersSection me={me} />}
      {section === 'dispositivos' && <DevicesSection me={me} />}
      {section === 'cuenta' && <AccountSection me={me} onLogout={onLogout} />}
      {section === 'marca' && <BrandSection />}
    </div>
  );
}

function PushSection() {
  const { t } = useI18n();
  const [state, setState] = useState<string>('…');
  const { run, view } = useMsg();
  const refresh = async () => setState(await currentPushState());
  useEffect(() => {
    refresh();
  }, []);
  const ios = isIOS();
  const standalone = isStandalone();
  return (
    <section class="card">
      <h2>{t('push.title')}</h2>
      {ios && !standalone && <div class="callout">{t('push.ios')}</div>}
      {!ios && !standalone && <div class="callout">{t('push.android')}</div>}
      <p>
        {t('push.stateLine')}<b>{state === 'on' ? t('push.stateOn') : state === 'denied' ? t('push.stateDenied') : state === 'unsupported' ? t('push.stateUnsupported') : t('push.stateOff')}</b>
      </p>
      {state === 'denied' && <p class="muted small">{t('push.deniedHelp')}</p>}
      {!pushSupported() && ios && <p class="muted small">{t('push.iosMissing')}</p>}
      <div class="row">
        {state !== 'on' && pushSupported() && (
          <button
            class="btn btn--primary"
            onClick={() =>
              run(async () => {
                const r = await enablePush();
                if (r !== 'ok') throw new Error(r);
                await refresh();
              }, t('push.enabled'))
            }
          >
            {t('push.enable')}
          </button>
        )}
        {state === 'on' && (
          <>
            <button class="btn btn--primary" onClick={() => run(() => api('/api/push/test', { method: 'POST' }), t('push.testSent'))}>
              {t('push.test')}
            </button>
            <button class="btn" onClick={() => run(async () => { await disablePush(); await refresh(); }, t('push.disabled'))}>
              {t('push.disable')}
            </button>
          </>
        )}
      </div>
      {view}
      <p class="muted small">{t('push.resendNote')}</p>
    </section>
  );
}

function FridgesSection() {
  const { t } = useI18n();
  const [fridges, setFridges] = useState<FridgeStatus[] | null>(null);
  const load = async () => setFridges((await api<{ fridges: FridgeStatus[] }>('/api/status')).fridges);
  useEffect(() => {
    load();
  }, []);
  const [nf, setNf] = useState({ name: '', type: 'chiller' as 'chiller' | 'freezer' });
  const { run, view } = useMsg();
  if (!fridges) return <div class="loading">{t('app.loading')}</div>;
  const full = fridges.length >= HW_MAX_CHANNELS;
  const add = (e: Event) => {
    e.preventDefault();
    run(async () => {
      await api('/api/fridges', { json: { name: nf.name.trim(), type: nf.type } });
      setNf({ name: '', type: nf.type });
      await load();
    }, t('fridges.addedPin'));
  };
  return (
    <>
      {fridges.map((f) => (
        <FridgeForm key={f.id} f={f} all={fridges} onSaved={load} />
      ))}
      <section class="card">
        <h2>{t('fridges.add', { n: fridges.length, max: HW_MAX_CHANNELS })}</h2>
        {full ? (
          <p class="muted">{t('fridges.max', { max: HW_MAX_CHANNELS })}</p>
        ) : (
          <form class="form" onSubmit={add}>
            <label class="field field--wide">
              {t('fridges.name')}
              <input value={nf.name} maxLength={60} required onInput={(e) => setNf({ ...nf, name: (e.target as HTMLInputElement).value })} />
            </label>
            <label class="field">
              Tipo
              <select value={nf.type} onChange={(e) => setNf({ ...nf, type: (e.target as HTMLSelectElement).value as 'chiller' | 'freezer' })}>
                <option value="chiller">{t('fridge.chiller')}</option>
                <option value="freezer">{t('fridge.freezer')}</option>
              </select>
            </label>
            <div class="field--wide">
              <button class="btn btn--primary">{t('fridges.addBtn')}</button>
              {view}
              <p class="muted small">{t('fridges.channelHelp')}</p>
            </div>
          </form>
        )}
      </section>
    </>
  );
}

const channelLabel = (n: number, t: (k: string, p?: Record<string, string | number>) => string) => t('fridges.channelN', { n, gpio: CHANNEL_GPIO[n - 1] });

function HardwareSection() {
  const { t, locale } = useI18n();
  const [s, setS] = useState<Settings | null>(null);
  const [devices, setDevices] = useState<DeviceInfo[]>([]);
  const { run, view } = useMsg();
  useEffect(() => {
    api<{ settings: Settings }>('/api/settings').then((r) => setS(r.settings));
    api<{ devices: DeviceInfo[] }>('/api/devices').then((r) => setDevices(r.devices || [])).catch(() => setDevices([]));
  }, []);
  if (!s) return <div class="loading">{t('app.loading')}</div>;
  const save = (patch: Partial<Settings>, ok: string) =>
    run(async () => setS((await api<{ settings: Settings }>('/api/settings', { method: 'PUT', json: patch })).settings), ok);
  const currentFw = devices.map((d) => d.fw_version).filter(Boolean) as string[];
  const uniqueFw = [...new Set(currentFw)];
  return (
    <section class="card">
      <h2>{t('hw.title')}</h2>
      <h4>{t('hw.firmware')}</h4>
      <dl class="kv">
        <dt>{t('hw.fwCurrent')}</dt>
        <dd>{uniqueFw.length ? uniqueFw.join(', ') : t('hw.fwUnknown')}</dd>
        <dt>{t('hw.fwNote')}</dt>
        <dd>{[...new Set(devices.map((d) => d.fw_build_note).filter(Boolean))].join(', ') || '—'}</dd>
        <dt>{t('hw.fwAvailable')}</dt>
        <dd>
          {s.fw_latest_version ? s.fw_latest_version : t('hw.fwNone')}
          {s.fw_latest_version && uniqueFw.some((v) => v !== s.fw_latest_version) ? ` · ${t('hw.fwUpdateReady', { v: s.fw_latest_version })}` : ''}
          {s.fw_uploaded_at ? ` · ${t('hw.fwUploaded', { when: dateTime(s.fw_uploaded_at, locale) })}` : ''}
        </dd>
      </dl>
      <label class="field field--check field--wide">
        <input
          type="checkbox"
          checked={s.fw_auto_update}
          onChange={(e) => {
            const on = (e.target as HTMLInputElement).checked;
            setS({ ...s, fw_auto_update: on });
            save({ fw_auto_update: on }, on ? t('hw.fwAutoOn') : t('hw.fwAutoOff'));
          }}
        />{' '}
        {t('hw.fwAuto')}
      </label>
      <p class="muted small">{t('hw.fwAutoHelp')}</p>
      <h4>{t('hw.origin')}</h4>
      <div class="seg">
        <button class={s.simulation_mode ? 'on' : ''} onClick={() => !s.simulation_mode && save({ simulation_mode: true }, t('hw.simOn'))}>
          {t('hw.sim')}
        </button>
        <button
          class={!s.simulation_mode ? 'on' : ''}
          onClick={() => s.simulation_mode && confirm(t('hw.realConfirm')) && save({ simulation_mode: false }, t('hw.realOn'))}
        >
          {t('hw.real')}
        </button>
      </div>
      <p class="muted small">
        {s.simulation_mode ? t('hw.simHelp') : t('hw.realHelp')}{' '}{t('hw.changeHelp')}
      </p>
      <h4>{t('hw.mains')}</h4>
      <form class="form" onSubmit={(e) => { e.preventDefault(); save({ ac_monitor_enabled: s.ac_monitor_enabled, ac_outage_alert_min: s.ac_outage_alert_min, ac_nominal_v: s.ac_nominal_v, ac_outage_v: s.ac_outage_v, ac_sag_v: s.ac_sag_v, ac_surge_v: s.ac_surge_v, ac_freq_min: s.ac_freq_min, ac_freq_max: s.ac_freq_max }, 'Saved'); }}>
        <label class="field field--check field--wide">
          <input type="checkbox" checked={s.ac_monitor_enabled} onChange={(e) => setS({ ...s, ac_monitor_enabled: (e.target as HTMLInputElement).checked })} /> {t('hw.watch', { gpio: AC_SENSE_GPIO })}
        </label>
        <label class="field">
          {t('hw.outageMin')}
          <input type="number" min={1} max={240} value={s.ac_outage_alert_min} onInput={(e) => setS({ ...s, ac_outage_alert_min: Math.round(Number((e.target as HTMLInputElement).value)) })} />
        </label>
        <label class="field">
          {t('hw.nominalV')}
          <input type="number" min={100} max={250} step={1} value={s.ac_nominal_v} onInput={(e) => setS({ ...s, ac_nominal_v: Number((e.target as HTMLInputElement).value) })} />
        </label>
        <label class="field">
          {t('hw.outageV')}
          <input type="number" min={0} max={200} step={1} value={s.ac_outage_v} onInput={(e) => setS({ ...s, ac_outage_v: Number((e.target as HTMLInputElement).value) })} />
        </label>
        <label class="field">
          {t('hw.sagV')}
          <input type="number" min={50} max={250} step={1} value={s.ac_sag_v} onInput={(e) => setS({ ...s, ac_sag_v: Number((e.target as HTMLInputElement).value) })} />
        </label>
        <label class="field">
          {t('hw.surgeV')}
          <input type="number" min={200} max={300} step={1} value={s.ac_surge_v} onInput={(e) => setS({ ...s, ac_surge_v: Number((e.target as HTMLInputElement).value) })} />
        </label>
        <label class="field">
          {t('hw.freqMin')}
          <input type="number" min={40} max={60} step={0.1} value={s.ac_freq_min} onInput={(e) => setS({ ...s, ac_freq_min: Number((e.target as HTMLInputElement).value) })} />
        </label>
        <label class="field">
          {t('hw.freqMax')}
          <input type="number" min={40} max={70} step={0.1} value={s.ac_freq_max} onInput={(e) => setS({ ...s, ac_freq_max: Number((e.target as HTMLInputElement).value) })} />
        </label>
        <div class="field--wide">
          <button class="btn btn--primary">{t('fridges.save')}</button>
          {view}
          <p class="muted small">
            {t('hw.upsHelp', { gpio: UPS_BATT_GPIO })}
            {s.simulation_mode && s.ac_monitor_enabled ? t('hw.simAc') : ''}
            {' '}<a href="#/mains">{t('hw.viewLog')}</a>
          </p>
        </div>
      </form>
    </section>
  );
}

function FridgeForm({ f, all, onSaved }: { f: FridgeStatus; all: FridgeStatus[]; onSaved: () => void }) {
  const { t } = useI18n();
  const [v, setV] = useState({
    name: f.name,
    type: f.type,
    enabled: f.enabled,
    channel: f.channel ? String(f.channel) : '',
    nominal_min_c: show(f.nominal_min_c),
    nominal_max_c: show(f.nominal_max_c),
    alarm_min_c: show(f.alarm_min_c),
    alarm_max_c: show(f.alarm_max_c),
    clear_min_c: show(f.clear_min_c),
    clear_max_c: show(f.clear_max_c),
    calib_offset_c: show(f.calib_offset_c),
    gauge_min_c: show(f.gauge_min_c),
    gauge_max_c: show(f.gauge_max_c),
  });
  const [open, setOpen] = useState(false);
  const { run, view } = useMsg();
  const photo = useMsg();
  const set = (k: string) => (e: Event) => {
    const t = e.target as HTMLInputElement;
    setV({ ...v, [k]: t.type === 'checkbox' ? t.checked : t.value });
  };
  const save = (e: Event) => {
    e.preventDefault();
    run(async () => {
      await api(`/api/fridges/${encodeURIComponent(f.id)}`, {
        method: 'PUT',
        json: {
          name: v.name,
          type: v.type,
          enabled: v.enabled,
          ...(v.channel ? { channel: Number(v.channel) } : {}),
          nominal_min_c: num(v.nominal_min_c),
          nominal_max_c: num(v.nominal_max_c),
          alarm_min_c: num(v.alarm_min_c),
          alarm_max_c: num(v.alarm_max_c),
          clear_min_c: num(v.clear_min_c),
          clear_max_c: num(v.clear_max_c),
          calib_offset_c: num(v.calib_offset_c) ?? 0,
          gauge_min_c: num(v.gauge_min_c) ?? (v.type === 'freezer' ? -35 : -5),
          gauge_max_c: num(v.gauge_max_c) ?? (v.type === 'freezer' ? 0 : 12),
        },
      });
      onSaved();
    });
  };
  const upload = (e: Event) => {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    photo.run(async () => {
      const blob = await compressImage(file);
      await api(`/api/fridges/${encodeURIComponent(f.id)}/photo`, { method: 'PUT', body: blob, headers: { 'Content-Type': blob.type } });
      input.value = '';
      onSaved();
    }, t('fridges.photoOk'));
  };
  const field = (k: keyof typeof v, label: string) => (
    <label class="field">
      {label}
      <input inputMode="decimal" value={v[k] as string} onInput={set(k)} />
    </label>
  );
  return (
    <section class="card">
      <button class="collapse" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span class="collapse__thumb">{f.photo_url ? <img src={f.photo_url} alt="" /> : f.type === 'freezer' ? '❄️' : '🥩'}</span>
        <span>
          <b>{f.name}</b>
          <span class="muted small"> · {f.channel ? channelLabel(f.channel, t) : t('fridges.noChannel')}{f.enabled ? '' : t('fridges.disabledHint')}</span>
        </span>
        <span class="collapse__chev">{open ? '▴' : '▾'}</span>
      </button>
      {open && (
        <form onSubmit={save} class="form">
          <label class="field field--wide">
            {t('fridges.name')}
            <input value={v.name} maxLength={60} onInput={set('name')} required />
          </label>
          <label class="field">
            Tipo
            <select value={v.type} onChange={set('type')}>
              <option value="chiller">{t('fridge.chiller')}</option>
              <option value="freezer">{t('fridge.freezer')}</option>
            </select>
          </label>
          <label class="field">
            Sonda (pin del ESP32)
            <select value={v.channel} onChange={set('channel')}>
              {!v.channel && <option value="">— sin canal —</option>}
              {Array.from({ length: HW_MAX_CHANNELS }, (_, i) => i + 1).map((n) => {
                const other = all.find((o) => o.id !== f.id && o.channel === n);
                return (
                  <option key={n} value={String(n)} disabled={!!other}>
                    {channelLabel(n, t)}{other ? ` (${other.name})` : ''}
                  </option>
                );
              })}
            </select>
          </label>
          <label class="field field--check">
            <input type="checkbox" checked={v.enabled} onChange={set('enabled')} /> {t('fridges.enabledHelp')}
          </label>
          <h4>Rango nominal (verde)</h4>
          {field('nominal_min_c', t('fridges.minC'))}
          {field('nominal_max_c', t('fridges.maxC'))}
          <h4>{t('fridges.alarmHead')}</h4>
          {field('alarm_min_c', t('fridges.alarmMinEmpty'))}
          {field('alarm_max_c', t('fridges.alarmMaxEmpty'))}
          <h4>{t('fridges.clearHead')}</h4>
          {field('clear_min_c', 'Por encima de °C')}
          {field('clear_max_c', 'Por debajo de °C')}
          <h4>{t('fridges.probeScale')}</h4>
          {field('calib_offset_c', t('fridges.calib'))}
          <span />
          {field('gauge_min_c', t('fridges.gaugeMin'))}
          {field('gauge_max_c', t('fridges.gaugeMax'))}
          <div class="field--wide">
            <button class="btn btn--primary">{t('fridges.save')}</button>
            {view}
          </div>
          <h4>{t('fridges.photo')}</h4>
          <div class="field--wide photo-row">
            {f.photo_url && <img class="photo-preview" src={f.photo_url} alt={`Foto de ${f.name}`} />}
            <label class="btn">
              {f.photo_url ? t('fridges.photoChange') : t('fridges.photoAdd')}
              <input type="file" accept="image/*" class="visually-hidden" onChange={upload} />
            </label>
            {f.photo_url && (
              <button
                type="button"
                class="btn btn--ghost"
                onClick={() => photo.run(async () => { await api(`/api/fridges/${encodeURIComponent(f.id)}/photo`, { method: 'DELETE' }); onSaved(); }, t('fridges.photoRemoved'))}
              >
                {t('fridges.photoDel')}
              </button>
            )}
            {photo.view}
          </div>
          <div class="field--wide">
            <button
              type="button"
              class="btn btn--ghost btn--small"
              onClick={() =>
                confirm(t('fridges.deleteNamed', { name: f.name })) &&
                run(async () => { await api(`/api/fridges/${encodeURIComponent(f.id)}`, { method: 'DELETE' }); onSaved(); }, t('fridges.deleted'))
              }
            >
              🗑️ {t('fridges.delete')}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}

function GeneralSection() {
  const { t } = useI18n();
  const [s, setS] = useState<Settings | null>(null);
  const { run, view } = useMsg();
  useEffect(() => {
    api<{ settings: Settings }>('/api/settings').then((r) => setS(r.settings));
  }, []);
  if (!s) return <div class="loading">{t('app.loading')}</div>;
  const setN = (k: keyof Settings, mul = 1) => (e: Event) => setS({ ...s, [k]: Math.round(Number((e.target as HTMLInputElement).value) * mul) });
  const save = (e: Event) => {
    e.preventDefault();
    const { config_version, ...patch } = s;
    void config_version;
    run(async () => setS((await api<{ settings: Settings }>('/api/settings', { method: 'PUT', json: patch })).settings));
  };
  return (
    <section class="card">
      <h2>{t('gen.title')}</h2>
      <form class="form" onSubmit={save}>
        <label class="field">
          {t('gen.noDataMin')}
          <input type="number" min={1} max={1440} value={s.no_data_timeout_s / 60} onInput={setN('no_data_timeout_s', 60)} />
        </label>
        <label class="field">
          Reenviar push cada (s)
          <input type="number" min={30} max={3600} value={s.push_resend_interval_s} onInput={setN('push_resend_interval_s')} />
        </label>
        <label class="field">
          Persistencia: muestras seguidas
          <input type="number" min={1} max={60} value={s.alarm_persist_samples} onInput={setN('alarm_persist_samples')} />
        </label>
        <label class="field">
          Persistencia: o durante (s)
          <input type="number" min={15} max={3600} value={s.alarm_persist_ms / 1000} onInput={setN('alarm_persist_ms', 1000)} />
        </label>
        <label class="field">
          {t('gen.hysteresis')}
          <input type="number" min={1} max={60} value={s.alarm_clear_samples} onInput={setN('alarm_clear_samples')} />
        </label>
        <label class="field">
          Muestreo del ESP32 (s)
          <input type="number" min={5} max={600} value={s.sample_interval_ms / 1000} onInput={setN('sample_interval_ms', 1000)} />
        </label>
        <label class="field">
          Mostrar temperaturas con paso de
          <select value={String(s.display_step_c)} onChange={(e) => setS({ ...s, display_step_c: Number((e.target as HTMLSelectElement).value) })}>
            <option value="0.5">0,5 °C (3,00 · 3,50)</option>
            <option value="0.1">0,1 °C</option>
            <option value="0.01">0,01 °C</option>
          </select>
        </label>
        <label class="field field--check">
          <input type="checkbox" checked={s.notify_recovery} onChange={(e) => setS({ ...s, notify_recovery: (e.target as HTMLInputElement).checked })} /> {t('gen.notifyResolved')}
        </label>
        <label class="field">
          {t('gen.keepRaw')}
          <input type="number" min={7} max={90} value={s.raw_retention_days} onInput={setN('raw_retention_days')} />
        </label>
        <label class="field">
          {t('gen.keepHourly')}
          <input type="number" min={30} max={3650} value={s.hourly_retention_days} onInput={setN('hourly_retention_days')} />
        </label>
        <label class="field">
          Servidor NTP del ESP32
          <input value={s.ntp_server} onInput={(e) => setS({ ...s, ntp_server: (e.target as HTMLInputElement).value })} />
        </label>
        <div class="field--wide">
          <button class="btn btn--primary">{t('fridges.save')}</button>
          {view}
          <p class="muted small">{t('gen.rawNote', { v: s.config_version })}</p>
        </div>
      </form>
      <ThemeToggle />
    </section>
  );
}

function ThemeToggle() {
  const { t: tr } = useI18n();
  const [t, setT] = useState(localStorage.getItem('mn-theme') ?? 'auto');
  const apply = (v: string) => {
    setT(v);
    if (v === 'auto') {
      localStorage.removeItem('mn-theme');
      delete document.documentElement.dataset.theme;
    } else {
      localStorage.setItem('mn-theme', v);
      document.documentElement.dataset.theme = v;
    }
  };
  return (
    <div class="theme">
      <span>{tr('gen.theme')}</span>
      <div class="seg">
        {[['light', tr('gen.themeLight')], ['dark', tr('gen.themeDark')], ['auto', tr('gen.themeAutoLong')]].map(([k, l]) => (
          <button key={k} class={t === k ? 'on' : ''} onClick={() => apply(k)}>
            {l}
          </button>
        ))}
      </div>
    </div>
  );
}

function UsersSection({ me }: { me: Me }) {
  const { t } = useI18n();
  const [users, setUsers] = useState<UserInfo[] | null>(null);
  const [nu, setNu] = useState({ name: '', email: '', password: '' });
  const { run, view } = useMsg();
  const load = async () => setUsers((await api<{ users: UserInfo[] }>('/api/users')).users);
  useEffect(() => {
    load();
  }, []);
  if (!users) return <div class="loading">{t('app.loading')}</div>;
  const admin = me.role === 'admin';
  return (
    <section class="card">
      <h2>{t('users.title')}</h2>
      <ul class="list">
        {users.map((u) => (
          <li key={u.id}>
            <div>
              <b>{u.name}</b> {u.id === me.id && <span class="chip chip--ok">{t('users.you')}</span>}
              <div class="muted small">
                {u.email} · {u.role === 'admin' ? t('users.admin') : t('users.user')} · {t('users.mobiles', { n: u.push_devices })}
              </div>
            </div>
            {admin && (
              <div class="row">
                <button
                  class="btn btn--small"
                  onClick={() => {
                    const e = prompt(`Email de acceso de ${u.name}:`, u.email);
                    if (e && e !== u.email) run(async () => { await api(`/api/users/${u.id}`, { method: 'PATCH', json: { email: e } }); await load(); }, 'Email cambiado');
                  }}
                >
                  Cambiar email
                </button>
              </div>
            )}
            {admin && u.id !== me.id && (
              <div class="row">
                <button
                  class="btn btn--small"
                  onClick={() => {
                    const p = prompt(t('users.newPwPrompt', { name: u.name }));
                    if (p) run(() => api(`/api/users/${u.id}`, { method: 'PATCH', json: { password: p } }), t('users.pwChanged'));
                  }}
                >
                  {t('account.changePw')}
                </button>
                <button class="btn btn--small btn--ghost" onClick={() => confirm(t('users.deleteNamed', { name: u.name })) && run(async () => { await api(`/api/users/${u.id}`, { method: 'DELETE' }); await load(); }, t('users.deletedNamed'))}>
                  Borrar
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>
      {admin && (
        <form
          class="form"
          onSubmit={(e) => {
            e.preventDefault();
            run(async () => {
              await api('/api/users', { json: { ...nu, role: 'admin' } });
              setNu({ name: '', email: '', password: '' });
              await load();
            }, t('users.created'));
          }}
        >
          <h4>{t('users.add')}</h4>
          <label class="field">{t('fridges.name')}<input required value={nu.name} onInput={(e) => setNu({ ...nu, name: (e.target as HTMLInputElement).value })} /></label>
          <label class="field">Email<input type="email" required value={nu.email} onInput={(e) => setNu({ ...nu, email: (e.target as HTMLInputElement).value })} /></label>
          <label class="field field--wide">{t('users.initialPw')}<input type="password" minLength={12} required autoComplete="new-password" value={nu.password} onInput={(e) => setNu({ ...nu, password: (e.target as HTMLInputElement).value })} /></label>
          <div class="field--wide"><button class="btn btn--primary">Crear</button></div>
        </form>
      )}
      {view}
    </section>
  );
}

function DevicesSection({ me }: { me: Me }) {
  const { t } = useI18n();
  const [devices, setDevices] = useState<DeviceInfo[] | null>(null);
  const [nd, setNd] = useState({ id: 'fridge-monitor-01', name: 'ESP32' });
  const [shown, setShown] = useState<{ id: string; key: string } | null>(null);
  const { run, view } = useMsg();
  const load = async () => setDevices((await api<{ devices: DeviceInfo[] }>('/api/devices')).devices);
  useEffect(() => {
    load();
  }, []);
  if (!devices) return <div class="loading">{t('app.loading')}</div>;
  const admin = me.role === 'admin';
  const showKey = (r: { device_id: string; api_key: string }) => setShown({ id: r.device_id, key: r.api_key });
  return (
    <section class="card">
      <h2>{t('devices.title')}</h2>
      {shown && (
        <div class="callout callout--key">
          {t('devices.keyOnce', { id: shown.id })}
          <code class="key">{shown.key}</code>
          <div class="row">
            <button class="btn btn--small" onClick={() => navigator.clipboard?.writeText(shown.key)}>Copiar</button>
            <button class="btn btn--small btn--ghost" onClick={() => setShown(null)}>Ya la he guardado</button>
          </div>
        </div>
      )}
      <ul class="list">
        {devices.map((d) => (
          <li key={d.id}>
            <div>
              <b>{d.name}</b> <span class="muted small">({d.id})</span>
              <div class="muted small">
                {d.revoked_at ? t('devices.revokedAt', { when: dateTime(d.revoked_at) }) : t('devices.keySince', { hint: d.key_hint ?? '????', when: dateTime(d.key_created_at) })}
                {d.prev_key_expires_at && d.prev_key_expires_at > Date.now() ? t('devices.prevKey', { when: dateTime(d.prev_key_expires_at) }) : ''}
                <br />
                {t('devices.lastData', { ago: timeAgo(d.last_seen_at) })} {d.last_uptime_s !== null ? t('devices.uptime', { h: Math.round(d.last_uptime_s / 3600) }) : ''}
                {d.fw_version ? ` · FW ${d.fw_version}` : ''}{d.fw_build_note ? ` · ${d.fw_build_note}` : ''}
                {d.sim_mode !== null ? (d.sim_mode ? t('devices.modeSim') : t('devices.modeReal')) : ''}
                {d.reset_reason ? t('devices.reset', { r: d.reset_reason }) : ''}
              </div>
            </div>
            {admin && (
              <div class="row">
                <button
                  class="btn btn--small"
                  onClick={() => {
                    const g = prompt(t('devices.gracePrompt'), '0');
                    if (g === null) return;
                    run(async () => showKey(await api(`/api/devices/${d.id}/rotate`, { json: { grace_hours: Math.max(0, Math.min(72, Number(g) || 0)) } })), t('devices.newKey'));
                  }}
                >
                  {d.revoked_at ? t('devices.create') : t('devices.rotate')}
                </button>
                {!d.revoked_at && (
                  <button class="btn btn--small btn--ghost" onClick={() => confirm(t('devices.revokeConfirmKey')) && run(async () => { await api(`/api/devices/${d.id}/revoke`, { method: 'POST' }); await load(); }, t('devices.revokedKey'))}>
                    Revocar
                  </button>
                )}
                <button class="btn btn--small btn--ghost" onClick={() => confirm(`Delete ${d.id}?`) && run(async () => { await api(`/api/devices/${d.id}`, { method: 'DELETE' }); await load(); }, 'Deleted')}>
                  Borrar
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>
      {admin && (
        <form
          class="form"
          onSubmit={(e) => {
            e.preventDefault();
            run(async () => {
              showKey(await api('/api/devices', { json: nd }));
              await load();
            }, t('devices.created'));
          }}
        >
          <h4>{t('devices.add')}</h4>
          <label class="field">Id (igual que en el ESP32)<input required pattern="[a-z0-9][a-z0-9_-]{2,47}" value={nd.id} onInput={(e) => setNd({ ...nd, id: (e.target as HTMLInputElement).value })} /></label>
          <label class="field">{t('fridges.name')}<input required value={nd.name} onInput={(e) => setNd({ ...nd, name: (e.target as HTMLInputElement).value })} /></label>
          <div class="field--wide"><button class="btn btn--primary">{t('devices.create')}</button></div>
        </form>
      )}
      {view}
      <p class="muted small">{t('devices.fingerprint')}</p>
    </section>
  );
}

function AccountSection({ me, onLogout }: { me: Me; onLogout: () => void }) {
  const { t } = useI18n();
  const [p, setP] = useState({ current: '', new_password: '' });
  const { run, view } = useMsg();
  return (
    <section class="card">
      <h2>{t('account.title')}</h2>
        <LanguageSelect />
      <p>
        {me.name} · {me.email}
      </p>
      <form
        class="form"
        onSubmit={(e) => {
          e.preventDefault();
          run(async () => {
            await api('/api/auth/password', { json: p });
            setP({ current: '', new_password: '' });
          }, t('account.pwChangedSessions'));
        }}
      >
        <label class="field">{t('account.currentPw')}<input type="password" autoComplete="current-password" required value={p.current} onInput={(e) => setP({ ...p, current: (e.target as HTMLInputElement).value })} /></label>
        <label class="field">{t('account.newShort')}<input type="password" autoComplete="new-password" minLength={12} required value={p.new_password} onInput={(e) => setP({ ...p, new_password: (e.target as HTMLInputElement).value })} /></label>
        <div class="field--wide"><button class="btn btn--primary">{t('account.changePw')}</button></div>
      </form>
      {view}
      <button class="btn btn--ghost btn--big" onClick={async () => { try { await api('/api/auth/logout', { method: 'POST' }); } finally { onLogout(); } }}>
        {t('account.logout')}
      </button>
    </section>
  );
}

function BrandSection() {
  const { t } = useI18n();
  const { brand, reload } = useBrand();
  const [s, setS] = useState({ app_name: brand.app_name, app_short_name: brand.app_short_name, theme_color: brand.theme_color, theme_bg: brand.theme_bg });
  const { run, view } = useMsg();
  useEffect(() => {
    api<{ settings: Settings }>('/api/settings').then((r) =>
      setS({ app_name: r.settings.app_name, app_short_name: r.settings.app_short_name, theme_color: r.settings.theme_color, theme_bg: r.settings.theme_bg }),
    );
  }, []);
  const save = (e: Event) => {
    e.preventDefault();
    run(async () => {
      await api('/api/settings', { method: 'PUT', json: s });
      await reload();
    }, t('brand.saved'));
  };
  const upload = async (file: File) => {
    await run(async () => {
      const assets = await brandAssets(file);
      const fd = new FormData();
      for (const [slot, blob] of Object.entries(assets)) {
        fd.append(slot, new File([blob], slot, { type: blob.type || 'image/png' }));
      }
      const res = await fetch('/api/brand/logo', { method: 'PUT', body: fd, credentials: 'same-origin', headers: { 'X-CSRF-Token': getCsrf(), Accept: 'application/json' } });
      if (!res.ok) {
        let code = `http_${res.status}`;
        try { code = (await res.json()).error ?? code; } catch { /* ignore */ }
        throw new Error(code);
      }
      await reload();
    }, t('brand.logoOk'));
  };
  return (
    <section class="card">
      <h2>{t('brand.title')}</h2>
      <form class="form" onSubmit={save}>
        <label class="field field--wide">{t('brand.name')}<input required maxLength={60} value={s.app_name} onInput={(e) => setS({ ...s, app_name: (e.target as HTMLInputElement).value })} /></label>
        <label class="field">{t('brand.short')}<input required maxLength={20} value={s.app_short_name} onInput={(e) => setS({ ...s, app_short_name: (e.target as HTMLInputElement).value })} /></label>
        <label class="field">{t('brand.color')}<input type="color" value={s.theme_color} onInput={(e) => setS({ ...s, theme_color: (e.target as HTMLInputElement).value })} /></label>
        <label class="field">{t('brand.bg')}<input type="color" value={s.theme_bg} onInput={(e) => setS({ ...s, theme_bg: (e.target as HTMLInputElement).value })} /></label>
        <div class="field--wide"><button class="btn btn--primary">{t('fridges.save')}</button></div>
      </form>
      <h4>{t('brand.logo')}</h4>
      <img class="photo-preview" src={brand.logo_url} alt="" />
      <p class="muted small">{t('brand.logoHelp')}</p>
      <label class="btn">
        {t('brand.upload')}
        <input class="visually-hidden" type="file" accept="image/*" onChange={(e) => { const f = (e.target as HTMLInputElement).files?.[0]; if (f) upload(f); (e.target as HTMLInputElement).value = ''; }} />
      </label>
      {brand.has_custom_logo && (
        <button class="btn" onClick={() => run(async () => { await api('/api/brand/logo', { method: 'DELETE' }); await reload(); }, t('brand.logoRemoved'))}>{t('brand.remove')}</button>
      )}
      {view}
    </section>
  );
}
