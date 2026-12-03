import { useEffect, useState } from 'preact/hooks';
import { api, errorText } from '../api';
import { usePoll } from '../usePoll';
import type { AlertRow } from '../../../src/shared/types';
import { dateTime } from '../util';
import { useI18n } from '../i18n';

export function Alerts({ focusId, onCount }: { focusId: number | null; onCount: (n: number) => void }) {
  const { t } = useI18n();
  const { data, reload } = usePoll(() => api<{ alerts: AlertRow[] }>('/api/alerts?limit=100'), 30000);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState<number | null>(null);
  const [bulk, setBulk] = useState<'ack' | 'clear' | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const pending = (data?.alerts ?? []).filter((a) => !a.acknowledged_at);
  const done = (data?.alerts ?? []).filter((a) => a.acknowledged_at);
  useEffect(() => onCount(pending.length), [pending.length]);
  const typeLabel = (type: string) => t(`alerts.type.${type}`);

  const ack = async (a: AlertRow) => {
    setBusy(a.id);
    setErr('');
    try {
      await api(`/api/alerts/${a.id}/ack`, { method: 'POST' });
      const reg = await navigator.serviceWorker?.getRegistration();
      (await reg?.getNotifications({ tag: a.tag }))?.forEach((n) => n.close());
      await reload();
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy(null);
    }
  };

  const ackAll = async () => {
    setBulk('ack');
    setErr('');
    try {
      await api('/api/alerts/ack-all', { method: 'POST' });
      const reg = await navigator.serviceWorker?.getRegistration();
      (await reg?.getNotifications())?.forEach((n) => n.close());
      await reload();
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBulk(null);
    }
  };

  const clearHistory = async () => {
    if (!confirmClear) {
      setConfirmClear(true);
      setTimeout(() => setConfirmClear(false), 4000);
      return;
    }
    setConfirmClear(false);
    setBulk('clear');
    setErr('');
    try {
      await api('/api/alerts/clear-history', { method: 'POST' });
      await reload();
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBulk(null);
    }
  };

  if (!data) return <div class="loading">{t('app.loading')}</div>;
  return (
    <div class="alerts">
      <h2>{t('alerts.title')}</h2>
      {err && <p class="error">{err}</p>}
      {pending.length === 0 && <div class="card empty">{t('alerts.empty')}</div>}
      {pending.length > 0 && (
        <button class="btn btn--danger btn--huge alerts__bulk" disabled={bulk !== null} onClick={ackAll}>
          {bulk === 'ack' ? t('alerts.dismissing') : t('alerts.dismissAll', { n: pending.length })}
        </button>
      )}
      {pending.map((a) => (
        <article key={a.id} class={`card alert ${a.ended_at ? 'alert--resolved' : 'alert--active'} ${focusId === a.id ? 'alert--focus' : ''}`}>
          <div class="alert__head">
            <span class={`chip chip--${a.ended_at ? 'ok' : 'alarm'}`}>{a.ended_at ? t('alerts.resolved') : typeLabel(a.type)}</span>
            <span class="muted small">{dateTime(a.started_at)}</span>
          </div>
          <h3>{a.title}</h3>
          <p>{a.message}</p>
          <p class="muted small">
            {t('alerts.sent', { n: a.notify_count })}
            {a.ended_at ? t('alerts.resolvedAt', { when: dateTime(a.ended_at) }) : t('alerts.resend')}
          </p>
          <button class="btn btn--danger btn--huge" disabled={busy === a.id} onClick={() => ack(a)}>
            {busy === a.id ? t('alerts.dismissing') : t('alerts.dismiss')}
          </button>
        </article>
      ))}
      <div class="alerts__histhead">
        <h2>{t('alerts.history')}</h2>
        {done.length > 0 && (
          <button class={`btn btn--small ${confirmClear ? 'btn--danger' : 'btn--ghost'}`} disabled={bulk !== null} onClick={clearHistory}>
            {bulk === 'clear' ? t('alerts.clearing') : confirmClear ? t('alerts.clearConfirm', { n: done.length }) : t('alerts.clear')}
          </button>
        )}
      </div>
      {done.length === 0 && <p class="muted">{t('alerts.noHistory')}</p>}
      {done.map((a) => (
        <article key={a.id} class="card alert alert--done">
          <div class="alert__head">
            <span class="chip chip--off">{typeLabel(a.type)}</span>
            <span class="muted small">{dateTime(a.started_at)}</span>
          </div>
          <h3>{a.title}</h3>
          <p class="small">{a.message}</p>
          <p class="muted small">
            {t('alerts.dismissedBy', { name: a.acknowledged_by_name ?? '—', when: dateTime(a.acknowledged_at) })}
            {a.ended_at ? t('alerts.resolvedAt', { when: dateTime(a.ended_at) }) : t('alerts.stillActive')}
          </p>
        </article>
      ))}
    </div>
  );
}
