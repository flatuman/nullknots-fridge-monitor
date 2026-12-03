// Server-side alarm evaluator (authoritative). Pure: no network, no D1.
// Persistence: N consecutive out-of-range samples or T ms (whichever comes first).
// Hysteresis: to leave an alarm the reading must return to [clear_min, clear_max] for M samples.
// An invalid reading does not “heal” a temperature alarm, and a valid one does not clear a
// probe fault without M consecutive valid samples.

import type { SensorState, TempState } from '../shared/types';

export interface EvalConfig {
  alarm_min_c: number | null;
  alarm_max_c: number | null;
  clear_min_c: number | null;
  clear_max_c: number | null;
  persist_samples: number;
  persist_ms: number;
  clear_samples: number;
}

export interface EvalState {
  temp_state: TempState;
  out_count: number;
  out_since: number | null;
  in_count: number;
  sensor_state: SensorState;
  fault_count: number;
  fault_since: number | null;
}

export interface Sample {
  ts: number;
  temp_c: number | null; // already corrected with the calibration offset
  status: string;
}

export type EvalEvent =
  | { kind: 'temp_alarm_start'; ts: number; value: number }
  | { kind: 'temp_alarm_end'; ts: number; value: number }
  | { kind: 'sensor_fault_start'; ts: number; status: string }
  | { kind: 'sensor_fault_end'; ts: number };

export function isValidSample(s: Sample): boolean {
  return s.temp_c !== null && Number.isFinite(s.temp_c) && s.status !== 'disconnected' && s.status !== 'fault';
}

export function isOutOfRange(cfg: EvalConfig, t: number): boolean {
  return (cfg.alarm_min_c !== null && t < cfg.alarm_min_c) || (cfg.alarm_max_c !== null && t > cfg.alarm_max_c);
}

export function isInClearBand(cfg: EvalConfig, t: number): boolean {
  const lo = cfg.clear_min_c ?? cfg.alarm_min_c;
  const hi = cfg.clear_max_c ?? cfg.alarm_max_c;
  return (lo === null || t > lo) && (hi === null || t < hi);
}

export function evaluate(cfg: EvalConfig, prev: EvalState, s: Sample): { state: EvalState; events: EvalEvent[] } {
  const st: EvalState = { ...prev };
  const events: EvalEvent[] = [];
  const persistSamples = Math.max(1, cfg.persist_samples);
  const clearSamples = Math.max(1, cfg.clear_samples);

  if (isValidSample(s)) {
    const t = s.temp_c as number;

    // Probe: recovery with persistence
    if (st.sensor_state === 'pending') {
      st.sensor_state = 'ok';
      st.fault_count = 0;
      st.fault_since = null;
    } else if (st.sensor_state === 'fault') {
      st.fault_count += 1; // in fault state, counts consecutive valid samples
      if (st.fault_count >= clearSamples) {
        st.sensor_state = 'ok';
        st.fault_count = 0;
        st.fault_since = null;
        events.push({ kind: 'sensor_fault_end', ts: s.ts });
      }
    }

    // Temperatura
    if (st.temp_state === 'alarm') {
      if (isInClearBand(cfg, t)) {
        st.in_count += 1;
        if (st.in_count >= clearSamples) {
          st.temp_state = 'ok';
          st.in_count = 0;
          st.out_count = 0;
          st.out_since = null;
          events.push({ kind: 'temp_alarm_end', ts: s.ts, value: t });
        }
      } else {
        st.in_count = 0;
      }
    } else if (isOutOfRange(cfg, t)) {
      st.out_count += 1;
      if (st.out_since === null) st.out_since = s.ts;
      if (st.out_count >= persistSamples || s.ts - st.out_since >= cfg.persist_ms) {
        st.temp_state = 'alarm';
        st.in_count = 0;
        events.push({ kind: 'temp_alarm_start', ts: s.ts, value: t });
      } else {
        st.temp_state = 'pending';
      }
    } else {
      st.temp_state = 'ok';
      st.out_count = 0;
      st.out_since = null;
    }
  } else {
    // Invalid reading: does not touch the temperature state.
    if (st.sensor_state === 'ok') {
      st.sensor_state = 'pending';
      st.fault_count = 1;
      st.fault_since = s.ts;
    } else if (st.sensor_state === 'pending') {
      st.fault_count += 1;
    } else {
      st.fault_count = 0; // in fault: resets the recovery streak
    }
    if (
      st.sensor_state === 'pending' &&
      (st.fault_count >= persistSamples || s.ts - (st.fault_since ?? s.ts) >= cfg.persist_ms)
    ) {
      st.sensor_state = 'fault';
      st.fault_count = 0;
      events.push({ kind: 'sensor_fault_start', ts: s.ts, status: s.status });
    }
  }
  return { state: st, events };
}
