import { useEffect, useRef, useState } from 'preact/hooks';
import uPlot from 'uplot';
import { api } from '../api';
import { usePoll } from '../usePoll';
import type { FridgeStatus } from '../../../src/shared/types';
import { FridgeCard, fridgeStatus } from '../components/FridgeCard';
import { formatTemp } from '../util';
import { useI18n } from '../i18n';
import { localeTag } from '../../../src/shared/locale';

interface Point {
  t: number;
  avg: number | null;
  min: number | null;
  max: number | null;
}


export function FridgeDetail({ id }: { id: string }) {
  const { t, locale } = useI18n();
  const [hours, setHours] = useState(24);
  const RANGES = [
    { h: 6, label: t('mains.range6') },
    { h: 24, label: t('mains.range24') },
    { h: 72, label: t('mains.range72') },
    { h: 168, label: t('mains.range168') },
    { h: 720, label: t('mains.range720') },
  ];
  const status = usePoll(() => api<{ fridges: FridgeStatus[]; settings: { display_step_c: number } }>('/api/status'), 60000);
  const hist = usePoll(() => api<{ points: Point[] }>(`/api/fridges/${encodeURIComponent(id)}/history?hours=${hours}`), hours <= 6 ? 120000 : 600000, [id, hours]);
  const f = status.data?.fridges.find((x) => x.id === id);
  const step = status.data?.settings.display_step_c ?? 0.5;
  const el = useRef<HTMLDivElement>(null);
  const plot = useRef<uPlot | null>(null);

  useEffect(() => {
    if (!el.current || !hist.data || !f) return;
    const pts = hist.data.points;
    const xs = pts.map((p) => p.t / 1000);
    const data: uPlot.AlignedData = [xs, pts.map((p) => p.avg), pts.map((p) => p.min), pts.map((p) => p.max)];
    const css = getComputedStyle(document.documentElement);
    const ink = css.getPropertyValue('--ink').trim() || '#0A0A0A';
    const grid = css.getPropertyValue('--line').trim() || '#D9D0C5';
    const band = (y: number | null, color: string) => (y === null ? [] : [{ y, color }]);
    const lines = [...band(f.alarm_min_c, '#D7263D'), ...band(f.alarm_max_c, '#D7263D')];
    const opts: uPlot.Options = {
      width: el.current.clientWidth,
      height: 260,
      tzDate: (ts) => uPlot.tzDate(new Date(ts * 1000), 'Europe/Lisbon'),
      legend: { show: false },
      cursor: { drag: { x: true, y: false } },
      scales: { x: { time: true } },
      axes: [
        {
          stroke: ink,
          grid: { stroke: grid, width: 1 },
          ticks: { stroke: grid },
          values: (_u, splits) =>
            splits.map((s) =>
              new Date(s * 1000).toLocaleString(localeTag(locale), hours > 48 ? { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Lisbon' } : { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Lisbon' }),
            ),
        },
        { stroke: ink, grid: { stroke: grid, width: 1 }, ticks: { stroke: grid }, values: (_u, v) => v.map((x) => formatTemp(x, 0.01).replace(/,00$/, '')) },
      ],
      series: [
        {},
        { label: t('detail.avg'), stroke: ink, width: 2, spanGaps: false },
        { label: t('detail.min'), stroke: 'rgba(16,132,116,0.55)', width: 1, dash: [4, 4] },
        { label: t('detail.max'), stroke: 'rgba(215,38,61,0.55)', width: 1, dash: [4, 4] },
      ],
      hooks: {
        draw: [
          (u) => {
            const ctx = u.ctx;
            for (const l of lines) {
              const y = u.valToPos(l.y, 'y', true);
              if (y < u.bbox.top || y > u.bbox.top + u.bbox.height) continue;
              ctx.save();
              ctx.strokeStyle = l.color;
              ctx.setLineDash([6, 6]);
              ctx.lineWidth = 1.5 * devicePixelRatio;
              ctx.beginPath();
              ctx.moveTo(u.bbox.left, y);
              ctx.lineTo(u.bbox.left + u.bbox.width, y);
              ctx.stroke();
              ctx.restore();
            }
          },
        ],
      },
    };
    plot.current?.destroy();
    plot.current = new uPlot(opts, data, el.current);
    const ro = new ResizeObserver(() => el.current && plot.current?.setSize({ width: el.current.clientWidth, height: 260 }));
    ro.observe(el.current);
    return () => {
      ro.disconnect();
      plot.current?.destroy();
      plot.current = null;
    };
  }, [hist.data, f?.alarm_min_c, f?.alarm_max_c]);

  if (!f) return <div class="loading">{t('app.loading')}</div>;
  const vals = (hist.data?.points ?? []).flatMap((p) => [p.min, p.max]).filter((v): v is number => v !== null);
  const st = fridgeStatus(f, t);
  return (
    <div class="detail">
      <a href="#/" class="back">{t('detail.back')}</a>
      <div class="detail__top">
        <FridgeCard f={f} step={step} now={Date.now()} onOpen={() => {}} />
      </div>
      <section class="card">
        <div class="section-head">
          <h2>{t('detail.history')}</h2>
          <div class="seg">
            {RANGES.map((r) => (
              <button key={r.h} class={hours === r.h ? 'on' : ''} onClick={() => setHours(r.h)}>
                {r.label}
              </button>
            ))}
          </div>
        </div>
        <div ref={el} class="chart" />
        {hist.data && hist.data.points.length === 0 && <p class="muted">{t('detail.noReadings')}</p>}
        <div class="stats">
          <div><span>{t('detail.min')}</span><b>{vals.length ? formatTemp(Math.min(...vals), step) : '—'} °C</b></div>
          <div><span>{t('detail.max')}</span><b>{vals.length ? formatTemp(Math.max(...vals), step) : '—'} °C</b></div>
          <div><span>{t('detail.status')}</span><b>{st.label}</b></div>
        </div>
        <p class="muted small">
          {t('detail.raw', {
            raw: f.last_raw_c === null ? '—' : f.last_raw_c.toLocaleString(localeTag(locale), { maximumFractionDigits: 4 }),
            cal: f.calib_offset_c.toLocaleString(localeTag(locale), { signDisplay: 'always', maximumFractionDigits: 2 }),
          })}
        </p>
      </section>
    </div>
  );
}
