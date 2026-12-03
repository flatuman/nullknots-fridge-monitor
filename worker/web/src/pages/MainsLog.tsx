import { useEffect, useRef, useState } from 'preact/hooks';
import uPlot from 'uplot';
import { api, errorText } from '../api';
import { usePoll } from '../usePoll';
import type { AcEventRow, AcPeaks, AcSampleRow } from '../../../src/shared/types';
import { formatDuration } from '../../../src/shared/ac';
import { useI18n } from '../i18n';
import { localeTag } from '../../../src/shared/locale';

const RANGE_HOURS = [6, 24, 72, 168, 720] as const;

interface LogResp {
  from: number;
  to: number;
  resolution: 'samples' | 'hourly';
  samples: AcSampleRow[];
  events: AcEventRow[];
  peaks: AcPeaks;
}

function fmtV(v: number | null | undefined) {
  return v === null || v === undefined ? '—' : `${Math.round(v)} V`;
}
function fmtHz(v: number | null | undefined, locale: string = 'en') {
  return v === null || v === undefined ? '—' : `${v.toFixed(2).replace('.', locale === 'es' ? ',' : '.')} Hz`;
}

export function MainsLog() {
  const { t, locale } = useI18n();
  const [hours, setHours] = useState(24);
  const [confirm, setConfirm] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const log = usePoll(() => {
    const to = Date.now();
    const from = to - hours * 3600000;
    return api<LogResp>(`/api/ac/log?from=${from}&to=${to}`);
  }, hours <= 6 ? 60000 : 120000, [hours]);
  const el = useRef<HTMLDivElement>(null);
  const plot = useRef<uPlot | null>(null);

  useEffect(() => {
    if (!el.current || !log.data) return;
    const pts = log.data.samples;
    const xs = pts.map((p) => p.ts / 1000);
    const volts = pts.map((p) => p.voltage_v);
    const hz = pts.map((p) => p.frequency_hz);
    const css = getComputedStyle(document.documentElement);
    const ink = css.getPropertyValue('--ink').trim() || '#0A0A0A';
    const grid = css.getPropertyValue('--line').trim() || '#D9D0C5';
    const accent = css.getPropertyValue('--brand-accent').trim() || '#108474';
    plot.current?.destroy();
    if (!pts.length) {
      plot.current = null;
      el.current.replaceChildren();
      return;
    }
    const opts: uPlot.Options = {
      width: el.current.clientWidth,
      height: 280,
      tzDate: (ts) => uPlot.tzDate(new Date(ts * 1000), 'Europe/Lisbon'),
      legend: { show: true },
      cursor: { drag: { x: true, y: false } },
      scales: { x: { time: true }, v: { auto: true }, hz: { auto: true } },
      axes: [
        {
          stroke: ink,
          grid: { stroke: grid, width: 1 },
          ticks: { stroke: grid },
          values: (_u, splits) =>
            splits.map((s) =>
              new Date(s * 1000).toLocaleString(localeTag(locale), hours > 48
                ? { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Lisbon' }
                : { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Lisbon' }),
            ),
        },
        { scale: 'v', stroke: ink, grid: { stroke: grid, width: 1 }, ticks: { stroke: grid }, values: (_u, v) => v.map((x) => `${Math.round(x)} V`) },
        { scale: 'hz', side: 1, stroke: accent, grid: { show: false }, ticks: { stroke: grid }, values: (_u, v) => v.map((x) => `${x.toFixed(1)} Hz`) },
      ],
      series: [
        {},
        { label: t('mains.voltage'), scale: 'v', stroke: ink, width: 2, spanGaps: false },
        { label: t('mains.frequency'), scale: 'hz', stroke: accent, width: 2, spanGaps: false },
      ],
    };
    plot.current = new uPlot(opts, [xs, volts, hz], el.current);
    return () => {
      plot.current?.destroy();
      plot.current = null;
    };
  }, [log.data, hours]);

  const clear = async () => {
    if (!confirm) {
      setConfirm(true);
      return;
    }
    try {
      await api('/api/ac/log/clear', { method: 'POST', json: {} });
      setMsg(t('mains.cleared'));
      setConfirm(false);
      log.reload?.();
    } catch (e) {
      setMsg(errorText(e));
      setConfirm(false);
    }
  };

  if (!log.data) return <div class="loading">{log.error ? t('app.offline') : t('app.loading')}</div>;
  const { peaks, events, resolution } = log.data;

  return (
    <div class="mains">
      <p class="crumb"><a href="#/">{t('mains.back')}</a></p>
      <h2>{t('mains.title')}</h2>
      <div class="seg">
        {RANGE_HOURS.map((h) => (
          <button key={h} class={hours === h ? 'on' : ''} onClick={() => setHours(h)}>
            {t('mains.range' + h)}
          </button>
        ))}
      </div>
      <div class="peaks">
        <div><b>{t('mains.minV')}</b> {fmtV(peaks.min_v)}</div>
        <div><b>{t('mains.maxV')}</b> {fmtV(peaks.max_v)}</div>
        <div><b>{t('mains.minHz')}</b> {fmtHz(peaks.min_hz, locale)}</div>
        <div><b>{t('mains.maxHz')}</b> {fmtHz(peaks.max_hz, locale)}</div>
      </div>
      <p class="muted small">{resolution === 'hourly' ? t('mains.hourly') : t('mains.samples')}</p>
      <div class="card" ref={el} style={{ minHeight: log.data.samples.length ? 280 : 0 }}>
        {!log.data.samples.length && <p class="muted">{t('mains.noSamples')}</p>}
      </div>
      <h3>{t('mains.faults')}</h3>
      {events.length === 0 && <p class="muted">{t('mains.noFaults')}</p>}
      <ul class="ac-events">
        {events.map((e) => (
          <li key={e.id} class={`ac-event ac-event--${e.type}`}>
            <b>{t('mains.' + e.type)}</b>
            <span>
              {new Date(e.started_at).toLocaleString(localeTag(locale), { timeZone: 'Europe/Lisbon' })}
              {' · '}
              {e.ended_at ? t('mains.duration', { d: formatDuration(e.duration_ms ?? e.ended_at - e.started_at) }) : t('mains.ongoing')}
            </span>
            <span class="muted small">
              {fmtV(e.min_v)} – {fmtV(e.max_v)}
              {e.min_hz !== null || e.max_hz !== null ? ` · ${fmtHz(e.min_hz)} – ${fmtHz(e.max_hz)}` : ''}
            </span>
          </li>
        ))}
      </ul>
      <div class="danger-row">
        <button class={confirm ? 'btn btn--danger' : 'btn'} onClick={clear}>
          {confirm ? t('mains.clearConfirm') : t('mains.clear')}
        </button>
        {confirm && <button class="btn" onClick={() => setConfirm(false)}>{t('mains.cancel')}</button>}
        {msg && <span class="muted small">{msg}</span>}
      </div>
    </div>
  );
}
