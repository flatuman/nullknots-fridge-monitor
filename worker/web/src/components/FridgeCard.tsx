import type { FridgeStatus } from '../../../src/shared/types';
import { SENSOR_ACCURACY_C } from '../../../src/shared/types';
import { Gauge } from './Gauge';
import { formatTemp, timeAgo } from '../util';
import { useI18n } from '../i18n';

export function fridgeStatus(f: FridgeStatus, t: (k: string) => string): { key: string; label: string } {
  if (!f.enabled) return { key: 'off', label: t('fridge.off') };
  if (f.stale) return { key: 'nodata', label: f.last_seen_at ? t('fridge.nodata') : t('fridge.waiting') };
  if (f.sensor_state === 'fault') return { key: 'fault', label: t('fridge.fault') };
  if (f.temp_state === 'alarm') return { key: 'alarm', label: t('fridge.alarm') };
  if (f.temp_state === 'pending' || f.sensor_state === 'pending') return { key: 'pending', label: t('fridge.pending') };
  return { key: 'ok', label: t('fridge.ok') };
}

export function FridgeCard({ f, step, now, onOpen }: { f: FridgeStatus; step: number; now: number; onOpen: () => void }) {
  const { t } = useI18n();
  const st = fridgeStatus(f, t);
  return (
    <button class={`card fridge fridge--${st.key}`} onClick={onOpen} aria-label={`${f.name}: ${st.label}`}>
      <div class={`fridge__bg ${f.photo_url ? 'fridge__bg--photo' : `fridge__bg--${f.type}`}`} aria-hidden="true">
        {f.photo_url && <img src={f.photo_url} alt="" loading="lazy" />}
      </div>
      <div class="fridge__body">
        <div class="fridge__head">
          <div class="fridge__title">
            <h3>{f.name}</h3>
            <span class="fridge__type">{f.type === 'freezer' ? t('fridge.freezer') : t('fridge.chiller')}</span>
          </div>
          <span class={`chip chip--${st.key}`}>{st.label}</span>
        </div>
        <Gauge
          value={f.last_temp_c}
          min={f.gauge_min_c}
          max={f.gauge_max_c}
          nominalMin={f.nominal_min_c}
          nominalMax={f.nominal_max_c}
          alarmMin={f.alarm_min_c}
          alarmMax={f.alarm_max_c}
          dim={st.key === 'nodata' || st.key === 'off'}
        />
        <div class="fridge__value">
          <span class="num">{formatTemp(f.last_temp_c, step)}</span>
          <span class="unit">°C</span>
        </div>
        <div class="fridge__meta">
          <span>{timeAgo(f.last_seen_at, now)}</span>
          <span class="hint" title={t('fridge.accuracy')}>±{formatTemp(SENSOR_ACCURACY_C, 0.01).replace(/0$/, '')} °C</span>
        </div>
      </div>
    </button>
  );
}
