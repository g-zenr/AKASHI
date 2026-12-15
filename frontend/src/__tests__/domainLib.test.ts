import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildCsv, csvEscape } from '../lib/csv';
import { addDaysISO, addMonthsISO, isValidISODate, monthRange, rangeDayCount, utcToZonedWall, zonedWallToUtc } from '../lib/dates';
import { formatDate, formatDateTime, todayInTz } from '../lib/format';
import { computeStreaks } from '../lib/habits';
import { setCurrentLocale } from '../lib/locale';
import { currencyExponent, formatMinor, minorToDecimalString, parseAmountToMinor } from '../lib/money';
import { normalizeUrlForDuplicate, validateSafeUrl } from '../lib/urls';

afterEach(() => {
  vi.useRealTimers();
});

describe('money parsing (integer minor units, never floats)', () => {
  it('parses grouped and plain decimals into minor units', () => {
    expect(parseAmountToMinor('1,250.50', 'PHP')).toEqual({ minor: 125050 });
    expect(parseAmountToMinor('1250.5', 'PHP')).toEqual({ minor: 125050 });
    expect(parseAmountToMinor('0.01', 'PHP')).toEqual({ minor: 1 });
    expect(parseAmountToMinor('1000', 'PHP')).toEqual({ minor: 100000 });
    expect(parseAmountToMinor(' 42 ', 'USD')).toEqual({ minor: 4200 });
  });

  it('rejects more decimal places than the currency exponent allows', () => {
    expect(parseAmountToMinor('12.345', 'PHP')).toEqual({
      error: 'PHP amounts allow at most 2 decimal places.',
    });
    expect(parseAmountToMinor('1000.5', 'JPY')).toEqual({ error: 'JPY amounts have no decimal places.' });
    expect(parseAmountToMinor('1.234', 'KWD')).toEqual({ minor: 1234 });
    expect(parseAmountToMinor('1.2345', 'KWD')).toEqual({
      error: 'KWD amounts allow at most 3 decimal places.',
    });
  });

  it('rejects empty, negative, exponential, malformed, and overflowing amounts', () => {
    expect(parseAmountToMinor('', 'PHP')).toEqual({ error: 'Enter an amount.' });
    expect(parseAmountToMinor('-5.00', 'PHP')).toEqual({
      error: 'Enter a positive amount and choose income or expense.',
    });
    expect(parseAmountToMinor('1e3', 'PHP')).toEqual({
      error: 'Enter the amount as a plain number, for example 1250.50.',
    });
    expect(parseAmountToMinor('abc', 'PHP')).toEqual({
      error: 'Enter the amount as a plain number, for example 1,250.50.',
    });
    expect(parseAmountToMinor('1,00.00', 'PHP')).toEqual({
      error: 'Enter the amount as a plain number, for example 1,250.50.',
    });
    expect(parseAmountToMinor('99999999999999999999', 'PHP')).toEqual({ error: 'That amount is too large.' });
  });

  it('formats minor units and knows currency exponents', () => {
    expect(currencyExponent('JPY')).toBe(0);
    expect(currencyExponent('KWD')).toBe(3);
    expect(currencyExponent('PHP')).toBe(2);
    expect(formatMinor(125050, 'PHP')).toBe('1,250.50 PHP');
    expect(formatMinor(-2599, 'USD')).toBe('-25.99 USD');
    expect(formatMinor(1000, 'JPY')).toBe('1,000 JPY');
    expect(minorToDecimalString(1234, 'KWD')).toBe('1.234');
    expect(minorToDecimalString(5, 'PHP')).toBe('0.05');
  });

  it('formats dates, times and amounts with Intl in the requested locale', () => {
    const iso = '2026-12-14T15:04:00.000Z';
    expect(formatMinor(125050, 'PHP', 'de-DE')).toBe('1.250,50 PHP');
    expect(formatMinor(125050, 'PHP', 'en-US')).toBe('1,250.50 PHP');
    expect(minorToDecimalString(125050, 'PHP', 'de-DE')).toBe('1.250,50');
    // Canonical form (no locale) is unchanged for editing and CSV.
    expect(minorToDecimalString(125050, 'PHP')).toBe('1,250.50');
    const deDate = formatDate(iso, 'UTC', 'de-DE');
    const enDate = formatDate(iso, 'UTC', 'en-US');
    expect(deDate).not.toBe(enDate);
    expect(deDate).toContain('2026');
    expect(enDate).toContain('Dec');
    expect(formatDateTime(iso, 'UTC', 'en-GB')).toContain('15:04');
    expect(formatDateTime(iso, 'UTC', 'en-US')).toContain('3:04');
  });

  it('uses the account locale set for the app, and falls back for invalid tags', () => {
    try {
      setCurrentLocale('de-DE');
      expect(formatMinor(125050, 'PHP')).toBe('1.250,50 PHP');
      expect(formatDate('2026-12-14T15:04:00.000Z', 'UTC')).toBe(
        formatDate('2026-12-14T15:04:00.000Z', 'UTC', 'de-DE'),
      );
      expect(formatMinor(125050, 'PHP', 'not a locale!!')).toBe('1,250.50 PHP');
    } finally {
      setCurrentLocale(undefined);
    }
  });
});

describe('date handling', () => {
  it('validates real calendar dates including leap years', () => {
    expect(isValidISODate('2024-02-29')).toBe(true);
    expect(isValidISODate('2026-02-29')).toBe(false);
    expect(isValidISODate('2026-13-01')).toBe(false);
    expect(isValidISODate('2026-04-31')).toBe(false);
    expect(isValidISODate('2026-2-9')).toBe(false);
  });

  it('adds days and months across boundaries with clamping', () => {
    expect(addDaysISO('2026-01-31', 1)).toBe('2026-02-01');
    expect(addDaysISO('2026-12-31', 1)).toBe('2027-01-01');
    expect(addMonthsISO('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonthsISO('2024-01-31', 1)).toBe('2024-02-29');
    expect(monthRange('2026-02-15')).toEqual({ from: '2026-02-01', to: '2026-02-28' });
    expect(rangeDayCount('2026-01-01', '2026-01-31')).toBe(31);
  });

  it('converts wall time in a workspace timezone to UTC, including DST', () => {
    expect(zonedWallToUtc('2026-12-14T10:00', 'Asia/Manila')).toBe('2026-12-14T02:00:00.000Z');
    expect(zonedWallToUtc('2026-01-15T09:00', 'America/New_York')).toBe('2026-01-15T14:00:00.000Z');
    expect(zonedWallToUtc('2026-07-15T09:00', 'America/New_York')).toBe('2026-07-15T13:00:00.000Z');
    expect(zonedWallToUtc('2026-03-08T09:00', 'America/New_York')).toBe('2026-03-08T13:00:00.000Z');
    expect(utcToZonedWall('2026-07-15T13:00:00.000Z', 'America/New_York')).toBe('2026-07-15T09:00');
    expect(utcToZonedWall('2026-12-14T02:00:00.000Z', 'Asia/Manila')).toBe('2026-12-14T10:00');
  });

  it('computes today in the workspace timezone at the midnight boundary', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-14T17:30:00.000Z'));
    // 17:30Z is already Dec 15 in Manila (UTC+8), still Dec 14 in UTC.
    expect(todayInTz('Asia/Manila')).toBe('2026-12-15');
    expect(todayInTz('UTC')).toBe('2026-12-14');
    vi.setSystemTime(new Date('2026-12-14T04:30:00.000Z'));
    // 04:30Z is still Dec 13 in Honolulu (UTC-10), Dec 14 in Manila.
    expect(todayInTz('Pacific/Honolulu')).toBe('2026-12-13');
    expect(todayInTz('Asia/Manila')).toBe('2026-12-14');
  });

  it('rejects invalid wall-clock datetimes', () => {
    expect(() => zonedWallToUtc('2026-02-30T09:00', 'UTC')).toThrow();
    expect(() => zonedWallToUtc('2026-01-01T25:00', 'UTC')).toThrow();
  });
});

describe('safe bookmark URLs', () => {
  it('allows only http(s) and adds https to bare hosts', () => {
    expect(validateSafeUrl('https://example.com/a?x=1')).toEqual({ url: 'https://example.com/a?x=1', host: 'example.com' });
    expect(validateSafeUrl('example.com/recipes')).toEqual({ url: 'https://example.com/recipes', host: 'example.com' });
    expect(validateSafeUrl('http://localhost:5173/x')).toMatchObject({ host: 'localhost' });
  });

  it('rejects scriptable, local-scheme, protocol-relative, and credential URLs', () => {
    expect(validateSafeUrl('javascript:alert(1)')).toEqual({ error: 'Only http:// and https:// links can be saved.' });
    expect(validateSafeUrl('data:text/html,<script>x</script>')).toEqual({ error: 'Only http:// and https:// links can be saved.' });
    expect(validateSafeUrl('file:///etc/passwd')).toEqual({ error: 'Only http:// and https:// links can be saved.' });
    expect(validateSafeUrl('//example.com/x')).toEqual({ error: 'Enter a full URL starting with https://.' });
    expect(validateSafeUrl('https://user:pass@example.com/')).toEqual({
      error: 'URLs with embedded credentials cannot be saved.',
    });
    expect(validateSafeUrl('https://exam ple.com/')).toEqual({ error: 'URLs cannot contain spaces.' });
  });

  it('normalizes duplicates ignoring case, default port, trailing slash, and fragment', () => {
    expect(normalizeUrlForDuplicate('https://EXAMPLE.com:443/a/#frag')).toBe(
      normalizeUrlForDuplicate('https://example.com/a'),
    );
    expect(normalizeUrlForDuplicate('https://example.com/a/?x=1')).not.toBe(
      normalizeUrlForDuplicate('https://example.com/a'),
    );
  });
});

describe('csv', () => {
  it('quotes fields containing commas, quotes, and newlines', () => {
    expect(csvEscape('plain')).toBe('plain');
    expect(csvEscape('a,b')).toBe('"a,b"');
    expect(csvEscape('say "hi"')).toBe('"say ""hi"""');
    expect(buildCsv(['a', 'b'], [[1, 'x\ny']])).toBe('a,b\n1,"x\ny"\n');
  });
});

describe('habit streaks (skip neither breaks nor extends)', () => {
  it('counts consecutive done days across a month boundary', () => {
    const logs = [
      { date: '2026-01-30', state: 'done' as const },
      { date: '2026-01-31', state: 'done' as const },
      { date: '2026-02-01', state: 'done' as const },
    ];
    expect(computeStreaks(logs, '2026-02-01')).toEqual({ streak: 3, longestStreak: 3 });
  });

  it('passes through a skip without breaking the run', () => {
    const logs = [
      { date: '2026-12-12', state: 'done' as const },
      { date: '2026-12-13', state: 'skip' as const },
      { date: '2026-12-14', state: 'done' as const },
    ];
    expect(computeStreaks(logs, '2026-12-14')).toEqual({ streak: 2, longestStreak: 2 });
  });

  it('keeps yesterday’s run alive before today is logged, and a missing day breaks', () => {
    const alive = [
      { date: '2026-12-12', state: 'done' as const },
      { date: '2026-12-13', state: 'done' as const },
    ];
    expect(computeStreaks(alive, '2026-12-14').streak).toBe(2);
    const broken = [
      { date: '2026-12-11', state: 'done' as const },
      { date: '2026-12-14', state: 'done' as const },
    ];
    expect(computeStreaks(broken, '2026-12-14')).toEqual({ streak: 1, longestStreak: 1 });
  });
});
