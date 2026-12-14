import { addDaysISO, rangeDayCount } from './dates';

export interface HabitLogDay {
  date: string;
  state: 'done' | 'skip';
}

/**
 * Streak rules: a skip neither breaks nor extends a streak. A missing day
 * breaks it. The current streak may end today (done or skipped) or, when
 * today has no log yet, yesterday.
 */
export function computeStreaks(logs: HabitLogDay[], today: string): { streak: number; longestStreak: number } {
  const byDate = new Map(logs.map((l) => [l.date, l.state] as const));
  const dates = Array.from(byDate.keys()).sort();
  if (dates.length === 0) return { streak: 0, longestStreak: 0 };

  let longest = 0;
  let run = 0;
  let prev: string | null = null;
  for (const date of dates) {
    // rangeDayCount is inclusive, so a gap of one missing day counts as 3.
    if (prev !== null && rangeDayCount(prev, date) > 2) run = 0;
    if (byDate.get(date) === 'done') {
      run += 1;
      longest = Math.max(longest, run);
    }
    prev = date;
  }

  let streak = 0;
  let cursor = today;
  // Today may legitimately have no log yet; yesterday's run is still current.
  if (!byDate.has(cursor)) cursor = addDaysISO(cursor, -1);
  for (;;) {
    const state = byDate.get(cursor);
    if (state === 'done') streak += 1;
    else if (state === 'skip') {
      // Neither breaks nor extends: keep walking back.
    } else break;
    const next = addDaysISO(cursor, -1);
    if (next < dates[0]) break;
    cursor = next;
  }
  return { streak, longestStreak: longest };
}
