import { describe, expect, it } from 'vitest';
import { formatTemp } from '../src/shared/format';

describe('formatTemp', () => {
  it('rounds to 0.5 and shows 2 decimals (English default uses a dot)', () => {
    expect(formatTemp(3)).toBe('3.00');
    expect(formatTemp(3.26)).toBe('3.50');
    expect(formatTemp(3.2)).toBe('3.00');
    expect(formatTemp(-18.4)).toBe('-18.50');
    expect(formatTemp(-0.1)).toBe('0.00');
    expect(formatTemp(2.4375)).toBe('2.50');
  });
  it('uses a comma in Spanish', () => {
    expect(formatTemp(3.26, 0.5, 'es')).toBe('3,50');
    expect(formatTemp(-18.4, 0.5, 'es')).toBe('-18,50');
  });
  it('respects other steps', () => {
    expect(formatTemp(2.4375, 0.1)).toBe('2.40');
    expect(formatTemp(2.4375, 0.01)).toBe('2.44');
  });
  it('handles null values', () => {
    expect(formatTemp(null)).toBe('—');
  });
});
