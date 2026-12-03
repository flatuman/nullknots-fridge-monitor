// Gauge SVG with an animated needle. The arc is coloured from the fridge thresholds:
// green = nominal band, amber = near the limits (between nominal and alarm), red = outside alarm.
import { useEffect, useState } from 'preact/hooks';

const GREEN = [30, 158, 90];
const AMBER = [227, 160, 8];
const RED = [215, 38, 61];
const SWEEP = 240;
const SEGMENTS = 96;

export interface GaugeProps {
  value: number | null;
  min: number;
  max: number;
  nominalMin: number | null;
  nominalMax: number | null;
  alarmMin: number | null;
  alarmMax: number | null;
  size?: number;
  dim?: boolean;
}

function baseColor(v: number, p: GaugeProps): number[] {
  if ((p.alarmMin !== null && v < p.alarmMin) || (p.alarmMax !== null && v > p.alarmMax)) return RED;
  const nMin = p.nominalMin ?? p.alarmMin;
  const nMax = p.nominalMax ?? p.alarmMax;
  if ((nMin === null || v >= nMin) && (nMax === null || v <= nMax)) return GREEN;
  return AMBER;
}

function colorAt(v: number, p: GaugeProps): string {
  // Smooths transitions by averaging around the point (gradient).
  const w = (p.max - p.min) * 0.025;
  const samples = [-2, -1, 0, 1, 2].map((k) => baseColor(v + k * w, p));
  const c = [0, 1, 2].map((i) => Math.round(samples.reduce((s, x) => s + x[i], 0) / samples.length));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}

function polar(cx: number, cy: number, r: number, deg: number) {
  const a = ((deg - 90) * Math.PI) / 180;
  return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
}

function arc(cx: number, cy: number, r: number, a0: number, a1: number) {
  const [x0, y0] = polar(cx, cy, r, a0);
  const [x1, y1] = polar(cx, cy, r, a1);
  return `M ${x0.toFixed(2)} ${y0.toFixed(2)} A ${r} ${r} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
}

export function Gauge(p: GaugeProps) {
  const size = p.size ?? 200;
  const cx = 100;
  const cy = 100;
  const r = 78;
  const span = p.max - p.min || 1;
  const toAngle = (v: number) => -SWEEP / 2 + (SWEEP * (Math.min(p.max, Math.max(p.min, v)) - p.min)) / span;

  // Starts at the minimum and animates up to the value (on-load effect).
  const [angle, setAngle] = useState(-SWEEP / 2);
  useEffect(() => {
    const id = requestAnimationFrame(() => setAngle(p.value === null ? -SWEEP / 2 : toAngle(p.value)));
    return () => cancelAnimationFrame(id);
  }, [p.value, p.min, p.max]);

  const segs = [];
  for (let i = 0; i < SEGMENTS; i++) {
    const a0 = -SWEEP / 2 + (SWEEP * i) / SEGMENTS;
    const a1 = -SWEEP / 2 + (SWEEP * (i + 1)) / SEGMENTS + 0.6; // overlap to avoid seams
    const v = p.min + (span * (i + 0.5)) / SEGMENTS;
    segs.push(<path key={i} d={arc(cx, cy, r, a0, Math.min(a1, SWEEP / 2))} stroke={colorAt(v, p)} stroke-width="14" fill="none" />);
  }

  const ticks: number[] = [p.min, p.max];
  for (const t of [p.alarmMin, p.alarmMax]) if (t !== null && t > p.min && t < p.max) ticks.push(t);
  const fmt = (v: number) => (Number.isInteger(v) ? String(v) : v.toLocaleString('es-ES', { maximumFractionDigits: 1 }));

  return (
    <svg class={`gauge ${p.dim ? 'gauge--dim' : ''}`} viewBox="0 0 200 170" width={size} height={size * 0.85} role="img" aria-label="Indicador de temperatura">
      <path d={arc(cx, cy, r, -SWEEP / 2, SWEEP / 2)} stroke="var(--gauge-track)" stroke-width="18" fill="none" stroke-linecap="round" />
      <g class="gauge__arc">{segs}</g>
      {ticks.map((t) => {
        const a = toAngle(t);
        const [x0, y0] = polar(cx, cy, r - 11, a);
        const [x1, y1] = polar(cx, cy, r + 9, a);
        const [tx, ty] = polar(cx, cy, r - 24, a);
        return (
          <g key={t}>
            <line x1={x0} y1={y0} x2={x1} y2={y1} class="gauge__tick" />
            <text x={tx} y={ty + 3.5} class="gauge__label" text-anchor="middle">
              {fmt(t)}
            </text>
          </g>
        );
      })}
      {p.value !== null && (
        <g class="gauge__needle" style={{ transform: `rotate(${angle}deg)`, transformOrigin: '100px 100px' }}>
          <path d="M 97 100 L 100 30 L 103 100 Z" class="gauge__needle-body" />
        </g>
      )}
      <circle cx={cx} cy={cy} r="9" class="gauge__hub" />
      <circle cx={cx} cy={cy} r="3.5" class="gauge__hub-dot" />
    </svg>
  );
}
