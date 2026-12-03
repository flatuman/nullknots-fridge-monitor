import { describe, expect, it } from 'vitest';
import { evaluate, type EvalConfig, type EvalState } from '../src/worker/evaluate';

const cfg: EvalConfig = { alarm_min_c: -1, alarm_max_c: 5, clear_min_c: -0.5, clear_max_c: 4.5, persist_samples: 4, persist_ms: 60000, clear_samples: 2 };
const init: EvalState = { temp_state: 'unknown', out_count: 0, out_since: null, in_count: 0, sensor_state: 'ok', fault_count: 0, fault_since: null };

function run(samples: Array<[number | null, string?]>, step = 15000) {
  let st = init;
  const events: string[] = [];
  samples.forEach(([t, status], i) => {
    const r = evaluate(cfg, st, { ts: i * step, temp_c: t, status: status ?? 'ok' });
    st = r.state;
    events.push(...r.events.map((e) => e.kind));
  });
  return { st, events };
}

describe('evaluate', () => {
  it('un pico (puerta abierta) no dispara alarma', () => {
    const { st, events } = run([[2], [6], [7], [3], [2]]);
    expect(events).toEqual([]);
    expect(st.temp_state).toBe('ok');
  });
  it('4 muestras fuera de rango → alarma', () => {
    const { st, events } = run([[2], [6], [6.5], [7], [7.2]]);
    expect(events).toEqual(['temp_alarm_start']);
    expect(st.temp_state).toBe('alarm');
  });
  it('alarma por tiempo aunque haya pocas muestras', () => {
    const { events } = run([[6], [6]], 60000);
    expect(events).toEqual(['temp_alarm_start']);
  });
  it('hysteresis: 4.8 is not enough, 2 samples inside the band are needed', () => {
    const { st, events } = run([[6], [6], [6], [6], [4.8], [4.4], [4.8], [4.4], [4.0]]);
    expect(events).toEqual(['temp_alarm_start', 'temp_alarm_end']);
    expect(st.temp_state).toBe('ok');
  });
  it('an invalid reading does not heal the alarm', () => {
    const { st, events } = run([[6], [6], [6], [6], [null, 'disconnected'], [6]]);
    expect(events).toEqual(['temp_alarm_start']);
    expect(st.temp_state).toBe('alarm');
  });
  it('persistent probe fault and recovery', () => {
    const { st, events } = run([[2], [null, 'disconnected'], [null, 'disconnected'], [null, 'disconnected'], [null, 'disconnected'], [2], [2]]);
    expect(events).toEqual(['sensor_fault_start', 'sensor_fault_end']);
    expect(st.sensor_state).toBe('ok');
  });
  it('freezer: upper limit only', () => {
    const fcfg = { ...cfg, alarm_min_c: null, alarm_max_c: -15, clear_min_c: null, clear_max_c: -16 };
    let st = init;
    const ev: string[] = [];
    for (let i = 0; i < 5; i++) {
      const r = evaluate(fcfg, st, { ts: i * 15000, temp_c: -12, status: 'ok' });
      st = r.state;
      ev.push(...r.events.map((e) => e.kind));
    }
    expect(ev).toEqual(['temp_alarm_start']);
  });
});
