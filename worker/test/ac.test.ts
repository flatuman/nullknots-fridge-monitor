import { describe, expect, it } from 'vitest';
import { classifyAc, formatDuration } from '../src/shared/ac';

const s = { ac_outage_v: 80, ac_sag_v: 207, ac_surge_v: 253, ac_freq_min: 49, ac_freq_max: 51 };

describe('classifyAc', () => {
  it('treats null / very low voltage as an outage, not a sag', () => {
    expect(classifyAc(null, 50, s)).toEqual(['outage']);
    expect(classifyAc(20, 50, s)).toEqual(['outage']);
  });
  it('flags sag, surge and frequency independently', () => {
    expect(classifyAc(200, 50, s)).toEqual(['sag']);
    expect(classifyAc(260, 50, s)).toEqual(['surge']);
    expect(classifyAc(230, 48.2, s)).toEqual(['freq_low']);
    expect(classifyAc(230, 51.4, s)).toEqual(['freq_high']);
    expect(classifyAc(200, 48, s)).toEqual(['sag', 'freq_low']);
  });
  it('returns nothing when voltage and frequency are in range', () => {
    expect(classifyAc(230, 50, s)).toEqual([]);
  });
});

describe('formatDuration', () => {
  it('formats seconds, minutes and hours', () => {
    expect(formatDuration(4000)).toBe('4 s');
    expect(formatDuration(180000)).toBe('3 min');
    expect(formatDuration(2 * 3600000)).toBe('2 h');
    expect(formatDuration(null)).toBe('—');
  });
});
