import { useEffect } from 'preact/hooks';
import { api } from '../api';
import { usePoll } from '../usePoll';
import { FridgeCard } from '../components/FridgeCard';
import { navigate } from '../app';
import type { AcStatus, FridgeStatus } from '../../../src/shared/types';
import { timeAgo } from '../util';
import { useI18n } from '../i18n';

interface StatusResp {
  server_time: number;
  settings: { display_step_c: number; simulation_mode: boolean; ac_monitor_enabled: boolean; ac_outage_alert_min: number };
  fridges: FridgeStatus[];
  devices: Array<{ id: string; name: string; last_seen_at: number | null; online: boolean; sim_mode: boolean | null }>;
  ac: AcStatus[];
  active_alerts: number;
}

export function Dashboard({ onAlertCount }: { onAlertCount: (n: number) => void }) {
  const { t } = useI18n();
  const { data, error } = usePoll(() => api<StatusResp>('/api/status'), 30000);
  useEffect(() => {
    if (data) onAlertCount(data.active_alerts);
  }, [data?.active_alerts]);
  if (!data) return <div class="loading">{error ? t('app.offline') : t('app.loading')}</div>;
  const now = Date.now();
  const fridges = data.fridges.filter((f) => f.enabled);
  const pendingMode = data.devices.some((d) => d.online && d.sim_mode !== null && d.sim_mode !== data.settings.simulation_mode);
  return (
    <div class="dash">
      {data.settings.simulation_mode && (
        <div class="banner banner--sim" role="status">
          {t('dash.simBanner')}
          {pendingMode ? t('dash.simApplying') : ''}
        </div>
      )}
      {data.active_alerts > 0 && (
        <a class="banner banner--alarm" href="#/alerts">
          <span class="pulse" /> {data.active_alerts === 1 ? t('dash.alertsOne') : t('dash.alertsMany', { n: data.active_alerts })} · {t('dash.alertsCta')}
        </a>
      )}
      <div class="devices">
        {data.devices.length === 0 && <span class="muted">{t('dash.noDevices')}</span>}
        {data.devices.map((d) => (
          <span key={d.id} class={`devpill ${d.online ? 'devpill--on' : 'devpill--off'}`}>
            <i /> {d.name} · {d.online ? t('dash.online') : t('dash.noData', { ago: timeAgo(d.last_seen_at, now) })}
          </span>
        ))}
        {!data.settings.simulation_mode && pendingMode && <span class="devpill devpill--sim">{t('dash.realApplying')}</span>}
      </div>
      {data.settings.ac_monitor_enabled && <AcCard ac={data.ac} now={now} />}
      <div class="grid">
        {fridges.length === 0 && <div class="card empty">{t('dash.noFridges')}</div>}
        {fridges.map((f, i) => (
          <div class="grid__item" style={{ animationDelay: `${i * 60}ms` }} key={f.id}>
            <FridgeCard f={f} step={data.settings.display_step_c} now={now} onOpen={() => navigate(`#/fridge/${encodeURIComponent(f.id)}`)} />
          </div>
        ))}
      </div>
    </div>
  );
}

function AcCard({ ac, now }: { ac: AcStatus[]; now: number }) {
  const { t, locale } = useI18n();
  return (
    <div class="aclist">
      {ac.length === 0 && <div class="card accard">{t('ac.noDevice')}</div>}
      {ac.map((a) => {
        const fresh = a.ac_seen_at !== null && now - a.ac_seen_at < 5 * 60000;
        const key = !fresh || a.ac_ok === null ? 'nodata' : a.ac_ok ? 'ok' : 'alarm';
        const label = key === 'nodata' ? t('ac.nodata') : key === 'ok' ? t('ac.ok') : t('ac.lost');
        const hz = !fresh || a.ac_frequency_hz === null ? '—' : a.ac_frequency_hz.toFixed(1).replace('.', locale === 'es' ? ',' : '.');
        return (
          <a key={a.device_id} class={`card accard accard--${key}`} href="#/mains" aria-label={t('ac.viewLog')}>
            <span class="accard__icon">⚡</span>
            <div class="accard__main">
              <b>{t('ac.title')}</b>
              <span class="muted small">
                {a.ac_lost_since && !a.ac_ok ? t('ac.lostFor', { n: Math.round((now - a.ac_lost_since) / 60000) }) : ''}
                {a.ups_batt_v !== null ? t('ac.ups', { v: a.ups_batt_v.toFixed(1) }) : ''}
                {fresh
                  ? timeAgo(a.ac_seen_at, now)
                  : a.ac_seen_at !== null && a.ac_voltage_v !== null
                    ? t('ac.lastReading', { v: Math.round(a.ac_voltage_v), ago: timeAgo(a.ac_seen_at, now) })
                    : t('ac.noReadings')}
              </span>
            </div>
            <div class="accard__readings">
              <div class="accard__value">
                <span class="num">{!fresh || a.ac_voltage_v === null ? '—' : Math.round(a.ac_voltage_v)}</span>
                <span class="unit">V</span>
              </div>
              <div class="accard__value accard__value--hz">
                <span class="num">{hz}</span>
                <span class="unit">Hz</span>
              </div>
            </div>
            <span class={`chip chip--${key}`}>{label}</span>
          </a>
        );
      })}
    </div>
  );
}

