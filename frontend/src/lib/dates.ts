export function isValidISODate(value: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1) return false;
  return day <= daysInMonth(year, month);
}

export function daysInMonth(year: number, month: number): number {
  if (month === 2) {
    const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
    return leap ? 29 : 28;
  }
  return [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1] ?? 31;
}

function toUtcDate(iso: string): Date {
  return new Date(`${iso}T12:00:00Z`);
}

export function addDaysISO(iso: string, days: number): string {
  const d = toUtcDate(iso);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function addMonthsISO(iso: string, months: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const total = (y ?? 2026) * 12 + ((m ?? 1) - 1) + months;
  const year = Math.floor(total / 12);
  const month = (total % 12) + 1;
  const day = Math.min(d ?? 1, daysInMonth(year, month));
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function monthRange(iso: string): { from: string; to: string } {
  const [y, m] = iso.split('-');
  const year = Number(y);
  const month = Number(m);
  const last = daysInMonth(year, month);
  return { from: `${y}-${m}-01`, to: `${y}-${m}-${String(last).padStart(2, '0')}` };
}

/** Inclusive day count between two ISO dates; negative when from > to. */
export function rangeDayCount(from: string, to: string): number {
  const a = toUtcDate(from).getTime();
  const b = toUtcDate(to).getTime();
  return Math.round((b - a) / 86_400_000) + 1;
}

function tzOffsetMs(at: Date, tz: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(at);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour') % 24, get('minute'), get('second'));
  // Round away sub-second noise from the probe instant.
  return Math.round((asUtc - Math.floor(at.getTime() / 1000) * 1000) / 1000) * 1000;
}

/**
 * Convert a wall-clock datetime ("YYYY-MM-DDTHH:mm") in `tz` to an RFC 3339
 * UTC instant. Times inside a DST gap resolve to the nearest valid instant
 * produced by the offset iteration (the browser will show the shifted time).
 */
export function zonedWallToUtc(wall: string, tz: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(wall);
  if (!m) throw new Error(`Invalid datetime: ${wall}`);
  const [, y, mo, d, h, mi, s] = m;
  if (!isValidISODate(`${y}-${mo}-${d}`) || Number(h) > 23 || Number(mi) > 59 || Number(s ?? 0) > 59) {
    throw new Error(`Invalid datetime: ${wall}`);
  }
  const wallAsUtc = Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s ?? 0));
  try {
    const first = wallAsUtc - tzOffsetMs(new Date(wallAsUtc), tz);
    const second = wallAsUtc - tzOffsetMs(new Date(first), tz);
    return new Date(second).toISOString();
  } catch {
    return new Date(wallAsUtc).toISOString();
  }
}

/** Convert an RFC 3339 instant to a wall-clock datetime string in `tz`. */
export function utcToZonedWall(instant: string, tz: string): string {
  const d = new Date(instant);
  if (Number.isNaN(d.getTime())) return instant.slice(0, 16);
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).formatToParts(d);
    const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
    const hour = get('hour') === '24' ? '00' : get('hour');
    return `${get('year')}-${get('month')}-${get('day')}T${hour}:${get('minute')}`;
  } catch {
    return d.toISOString().slice(0, 16);
  }
}
