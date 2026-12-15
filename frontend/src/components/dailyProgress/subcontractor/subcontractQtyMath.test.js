import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  addScaled,
  diffDaysUtc,
  formatScaledQty,
  getMonthRange,
  getTodayIstDateString,
  isFutureIstDate,
  isValidCalendarDate,
  subScaled,
  toScaledInt,
  validateQtyInput
} from './subcontractQtyMath';

describe('subcontractQtyMath', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('computes today in Asia/Kolkata accurately across UTC midnight boundaries', () => {
    // 2026-12-14 20:00:00 UTC === 2026-12-15 01:30:00 IST
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-14T20:00:00Z'));

    expect(getTodayIstDateString()).toBe('2026-12-15');
    expect(isFutureIstDate('2026-12-16')).toBe(true);
    expect(isFutureIstDate('2026-12-15')).toBe(false);
    expect(isFutureIstDate('2026-12-14')).toBe(false);
  });

  it('validates real calendar dates and computes full month ranges', () => {
    expect(isValidCalendarDate('2024-02-29')).toBe(true);
    expect(isValidCalendarDate('2025-02-29')).toBe(false);
    expect(isValidCalendarDate('2026-13-01')).toBe(false);

    expect(getMonthRange('2024-02-15')).toEqual({
      dateFrom: '2024-02-01',
      dateTo: '2024-02-29'
    });
    expect(getMonthRange('2026-12-14')).toEqual({
      dateFrom: '2026-12-01',
      dateTo: '2026-12-31'
    });
    expect(diffDaysUtc('2026-01-01', '2027-01-02')).toBe(366);
  });

  it('enforces numeric(18,4) limits (up to 14 integer digits + 4 decimal places)', () => {
    expect(validateQtyInput('99999999999999.9999')).toEqual({
      valid: true,
      emptySaved: false,
      error: ''
    });
    expect(validateQtyInput('0')).toEqual({ valid: true, emptySaved: false, error: '' });

    const tooManyInt = validateQtyInput('123456789012345');
    expect(tooManyInt.valid).toBe(false);
    expect(tooManyInt.error).toMatch(/14 digits/i);

    const tooManyFrac = validateQtyInput('1.12345');
    expect(tooManyFrac.valid).toBe(false);
    expect(tooManyFrac.error).toMatch(/4 decimal/i);

    const negative = validateQtyInput('-5');
    expect(negative.valid).toBe(false);

    const clearedSaved = validateQtyInput('', { hadSavedValue: true });
    expect(clearedSaved.valid).toBe(false);
    expect(clearedSaved.emptySaved).toBe(true);
  });

  it('performs exact BigInt 10^4 arithmetic with zero float precision loss', () => {
    const approved = toScaledInt('99999999999999.0000');
    const before = toScaledInt('99999999999998.1234');
    const today = toScaledInt('0.8767');

    const total = addScaled(before, today);
    const remaining = subScaled(approved, total);

    expect(formatScaledQty(total)).toBe('99999999999999.0001');
    expect(formatScaledQty(remaining)).toBe('-0.0001');
  });
});
