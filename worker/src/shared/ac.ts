import type { AcFaultType, Settings } from './types';

/** Classify one AC sample against the configured thresholds. Outage excludes sag. */
export function classifyAc(voltage: number | null, hz: number | null, s: Pick<Settings, 'ac_outage_v' | 'ac_sag_v' | 'ac_surge_v' | 'ac_freq_min' | 'ac_freq_max'>): AcFaultType[] {
  const faults: AcFaultType[] = [];
  if (voltage === null || voltage < s.ac_outage_v) {
    faults.push('outage');
  } else {
    if (voltage < s.ac_sag_v) faults.push('sag');
    if (voltage > s.ac_surge_v) faults.push('surge');
  }
  if (hz !== null && Number.isFinite(hz)) {
    if (hz < s.ac_freq_min) faults.push('freq_low');
    if (hz > s.ac_freq_max) faults.push('freq_high');
  }
  return faults;
}

export function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || ms < 0) return '—';
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  const m = Math.round(s / 60);
  if (m < 120) return `${m} min`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} h`;
  return `${Math.round(h / 24)} d`;
}
