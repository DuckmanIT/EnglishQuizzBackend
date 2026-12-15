import { addDays, daysBetween, localDate, startOfWeek } from '../study/day.js';
import { activeShield, computeStreaks, resolveShields } from './streak.js';

describe('computeStreaks', () => {
  const today = '2026-10-11';

  it('is zero with no study days', () => {
    expect(computeStreaks([], today)).toEqual({ current: 0, longest: 0 });
  });

  it('counts consecutive days ending today', () => {
    expect(
      computeStreaks(['2026-10-09', '2026-10-10', '2026-10-11'], today),
    ).toEqual({
      current: 3,
      longest: 3,
    });
  });

  it('keeps the streak alive until the end of today if yesterday was studied', () => {
    expect(computeStreaks(['2026-10-09', '2026-10-10'], today).current).toBe(2);
  });

  it('breaks the current streak after a missed day but remembers the longest', () => {
    expect(
      computeStreaks(
        ['2026-09-01', '2026-09-02', '2026-09-03', '2026-09-04', '2026-10-08'],
        today,
      ),
    ).toEqual({ current: 0, longest: 4 });
  });

  it('crosses month and year boundaries', () => {
    expect(
      computeStreaks(['2025-12-31', '2026-01-01'], '2026-01-01').current,
    ).toBe(2);
  });
});

describe('computeStreaks with shielded days', () => {
  it('bridges a shielded day without counting it', () => {
    expect(
      computeStreaks(['2026-10-08', '2026-10-10', '2026-10-11'], '2026-10-11', [
        '2026-10-09',
      ]),
    ).toEqual({ current: 3, longest: 3 });
  });

  it('keeps the streak alive today when yesterday was shielded', () => {
    const days = ['2026-10-08', '2026-10-09'];
    expect(computeStreaks(days, '2026-10-11', ['2026-10-10']).current).toBe(2);
    expect(computeStreaks(days, '2026-10-12', ['2026-10-10']).current).toBe(0);
  });

  it('is no streak at all without study days', () => {
    expect(computeStreaks([], '2026-10-11', ['2026-10-10'])).toEqual({
      current: 0,
      longest: 0,
    });
  });
});

describe('resolveShields', () => {
  const bought = '2026-10-01';
  const studied = (from: number, to: number) =>
    Array.from({ length: to - from + 1 }, (_, i) =>
      addDays('2026-10-01', from - 1 + i),
    );

  it('covers the first missed day only', () => {
    const [shield] = resolveShields(
      [bought],
      ['2026-10-01', '2026-10-02', '2026-10-04'],
      '2026-10-07',
    );
    expect(shield).toEqual({
      startsOn: '2026-10-01',
      endsOn: '2026-10-14',
      usedOn: '2026-10-03',
    });
    expect(activeShield([shield], '2026-10-07')).toBeUndefined();
  });

  it('does not count today as missed, nor days before it was bought', () => {
    const shields = resolveShields([bought], ['2026-09-20'], bought);
    expect(shields[0].usedOn).toBeNull();
    expect(activeShield(shields, bought)).toBe(shields[0]);
  });

  it('can be used on the day it was bought', () => {
    expect(resolveShields([bought], [], '2026-10-02')[0].usedOn).toBe(bought);
  });

  it('lasts 14 days: the 14th is protected, the 15th is not', () => {
    const last = resolveShields([bought], studied(1, 13), '2026-10-15');
    expect(last[0].usedOn).toBe('2026-10-14');

    const unused = resolveShields([bought], studied(1, 14), '2026-10-16');
    expect(unused[0].usedOn).toBeNull();
    expect(activeShield(unused, '2026-10-14')).toBeDefined();
    expect(activeShield(unused, '2026-10-15')).toBeUndefined();
  });

  it('gives each shield its own missed day', () => {
    const shields = resolveShields(
      ['2026-10-01', '2026-10-03'],
      ['2026-10-01', '2026-10-03', '2026-10-05'],
      '2026-10-06',
    );
    expect(shields.map((s) => s.usedOn)).toEqual(['2026-10-02', '2026-10-04']);

    // Even when a change of time zone makes both look unused at first.
    const overlapping = resolveShields(
      ['2026-10-01', '2026-10-02'],
      ['2026-10-01'],
      '2026-10-06',
    );
    expect(overlapping.map((s) => s.usedOn)).toEqual([
      '2026-10-02',
      '2026-10-03',
    ]);
  });
});

describe('date helpers', () => {
  it('finds the Monday of a week', () => {
    expect(startOfWeek('2026-12-14')).toBe('2026-12-14'); // Monday
    expect(startOfWeek('2026-12-16')).toBe('2026-12-14');
    expect(startOfWeek('2026-12-20')).toBe('2026-12-14'); // Sunday
    expect(startOfWeek('2027-01-01')).toBe('2026-12-28');
  });

  it('gives the local calendar date in a time zone', () => {
    const instant = new Date('2026-10-10T18:30:00Z'); // 01:30 on the 11th in Vietnam
    expect(localDate(instant, 'Asia/Ho_Chi_Minh')).toBe('2026-10-11');
    expect(localDate(instant, 'Europe/Paris')).toBe('2026-10-10');
  });

  it('adds days and measures distances across month ends', () => {
    expect(addDays('2026-02-28', 1)).toBe('2026-03-01');
    expect(addDays('2026-01-01', -1)).toBe('2025-12-31');
    expect(daysBetween('2026-10-01', '2026-10-31')).toBe(30);
  });
});
