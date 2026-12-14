export type HolidayKind = 'Regular holiday' | 'Special non-working day' | 'Special working day';

export interface Holiday {
  date: string; // YYYY-MM-DD
  name: string;
  kind: HolidayKind;
  proclamation: string;
  url: string;
}

const PROC_1006_URL = 'https://lawphil.net/executive/proc/proc2025/proc_1006_2025.html';
const PROC_1427_URL = 'https://www.lawphil.net/executive/proc/proc2026/proc_1427_2026.html';
const EID_FITR_2026_URL = 'https://lawphil.net/executive/proc/proc2026/proc_1189_2026.html';
const EID_ADHA_2026_URL = 'https://lawphil.net/executive/proc/proc2026/proc_1264_2026.html';

function h(date: string, name: string, kind: HolidayKind, proclamation: string, url: string): Holiday {
  return { date, name, kind, proclamation, url };
}

const REGULAR = 'Regular holiday' as const;
const SPECIAL = 'Special non-working day' as const;
const WORKING = 'Special working day' as const;

/**
 * Philippine holidays shipped with the app (no runtime calls).
 * 2026: Proclamation No. 1006 (3 Sep 2025), plus separately proclaimed
 * Eid'l Fitr No. 1189 (20 Mar 2026) and Eid'l Adha No. 1264 (27 May 2026).
 * 2027: Proclamation No. 1427 (8 Sep 2026); its Section 2 leaves Eid'l
 * Fitr/Adha to separate proclamations, none issued as at Dec 2026, so
 * no 2027 Eid dates are included (never guessed).
 */
export const HOLIDAYS: Holiday[] = [
  // 2026 — Proclamation No. 1006
  h('2026-01-01', "New Year's Day", REGULAR, 'Proclamation No. 1006', PROC_1006_URL),
  h('2026-02-17', 'Chinese New Year', SPECIAL, 'Proclamation No. 1006', PROC_1006_URL),
  h('2026-02-25', 'EDSA People Power Revolution Anniversary', WORKING, 'Proclamation No. 1006', PROC_1006_URL),
  h('2026-04-02', 'Maundy Thursday', REGULAR, 'Proclamation No. 1006', PROC_1006_URL),
  h('2026-04-03', 'Good Friday', REGULAR, 'Proclamation No. 1006', PROC_1006_URL),
  h('2026-04-04', 'Black Saturday', SPECIAL, 'Proclamation No. 1006', PROC_1006_URL),
  h('2026-04-09', 'Araw ng Kagitingan', REGULAR, 'Proclamation No. 1006', PROC_1006_URL),
  h('2026-05-01', 'Labor Day', REGULAR, 'Proclamation No. 1006', PROC_1006_URL),
  h('2026-06-12', 'Independence Day', REGULAR, 'Proclamation No. 1006', PROC_1006_URL),
  h('2026-08-21', 'Ninoy Aquino Day', SPECIAL, 'Proclamation No. 1006', PROC_1006_URL),
  h('2026-08-31', 'National Heroes Day', REGULAR, 'Proclamation No. 1006', PROC_1006_URL),
  h('2026-11-01', "All Saints' Day", SPECIAL, 'Proclamation No. 1006', PROC_1006_URL),
  h('2026-11-02', "All Souls' Day", SPECIAL, 'Proclamation No. 1006', PROC_1006_URL),
  h('2026-11-30', 'Bonifacio Day', REGULAR, 'Proclamation No. 1006', PROC_1006_URL),
  h('2026-12-08', 'Feast of the Immaculate Conception of Mary', SPECIAL, 'Proclamation No. 1006', PROC_1006_URL),
  h('2026-12-24', 'Christmas Eve', SPECIAL, 'Proclamation No. 1006', PROC_1006_URL),
  h('2026-12-25', 'Christmas Day', REGULAR, 'Proclamation No. 1006', PROC_1006_URL),
  h('2026-12-30', 'Rizal Day', REGULAR, 'Proclamation No. 1006', PROC_1006_URL),
  h('2026-12-31', 'Last Day of the Year', SPECIAL, 'Proclamation No. 1006', PROC_1006_URL),
  // 2026 Eid — separate proclamations
  h('2026-03-20', "Eid'l Fitr", REGULAR, 'Proclamation No. 1189', EID_FITR_2026_URL),
  h('2026-05-27', "Eid'l Adha", REGULAR, 'Proclamation No. 1264', EID_ADHA_2026_URL),
  // 2027 — Proclamation No. 1427 (Eid dates not yet proclaimed; excluded)
  h('2027-01-01', "New Year's Day", REGULAR, 'Proclamation No. 1427', PROC_1427_URL),
  h('2027-02-06', 'Chinese New Year', SPECIAL, 'Proclamation No. 1427', PROC_1427_URL),
  h('2027-02-25', 'EDSA People Power Revolution Anniversary', WORKING, 'Proclamation No. 1427', PROC_1427_URL),
  h('2027-03-25', 'Maundy Thursday', REGULAR, 'Proclamation No. 1427', PROC_1427_URL),
  h('2027-03-26', 'Good Friday', REGULAR, 'Proclamation No. 1427', PROC_1427_URL),
  h('2027-03-27', 'Black Saturday', SPECIAL, 'Proclamation No. 1427', PROC_1427_URL),
  h('2027-04-09', 'Araw ng Kagitingan', REGULAR, 'Proclamation No. 1427', PROC_1427_URL),
  h('2027-05-01', 'Labor Day', REGULAR, 'Proclamation No. 1427', PROC_1427_URL),
  h('2027-06-12', 'Independence Day', REGULAR, 'Proclamation No. 1427', PROC_1427_URL),
  h('2027-08-21', 'Ninoy Aquino Day', SPECIAL, 'Proclamation No. 1427', PROC_1427_URL),
  h('2027-08-30', 'National Heroes Day', REGULAR, 'Proclamation No. 1427', PROC_1427_URL),
  h('2027-11-01', "All Saints' Day", SPECIAL, 'Proclamation No. 1427', PROC_1427_URL),
  h('2027-11-02', "All Souls' Day", SPECIAL, 'Proclamation No. 1427', PROC_1427_URL),
  h('2027-11-30', 'Bonifacio Day', REGULAR, 'Proclamation No. 1427', PROC_1427_URL),
  h('2027-12-08', 'Feast of the Immaculate Conception of Mary', SPECIAL, 'Proclamation No. 1427', PROC_1427_URL),
  h('2027-12-24', 'Christmas Eve', SPECIAL, 'Proclamation No. 1427', PROC_1427_URL),
  h('2027-12-25', 'Christmas Day', REGULAR, 'Proclamation No. 1427', PROC_1427_URL),
  h('2027-12-30', 'Rizal Day', REGULAR, 'Proclamation No. 1427', PROC_1427_URL),
  h('2027-12-31', 'Last Day of the Year', SPECIAL, 'Proclamation No. 1427', PROC_1427_URL),
];

export function holidaysInRange(from: string, to: string): Holiday[] {
  return HOLIDAYS.filter((x) => x.date >= from && x.date <= to);
}

/** Easter Sunday (Gregorian computus) as YYYY-MM-DD — used to verify the proclaimed Holy Week dates. */
export function easterSunday(year: number): string {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const hh = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - hh - k) % 7;
  const m = Math.floor((a + 11 * hh + 22 * l) / 451);
  const month = Math.floor((hh + l - 7 * m + 114) / 31);
  const day = ((hh + l - 7 * m + 114) % 31) + 1;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export interface HolidayYearNote {
  year: number;
  proclamation: string;
  url: string;
  note: string | null;
}

const YEAR_NOTES: Record<number, HolidayYearNote> = {
  2026: {
    year: 2026,
    proclamation: 'Proclamation No. 1006',
    url: PROC_1006_URL,
    note: "Eid'l Fitr (Proclamation No. 1189, 20 Mar 2026) and Eid'l Adha (Proclamation No. 1264, 27 May 2026) are included.",
  },
  2027: {
    year: 2027,
    proclamation: 'Proclamation No. 1427',
    url: PROC_1427_URL,
    note: "Eid'l Fitr and Eid'l Adha for 2027 had not been proclaimed as at Dec 2026, so they are not shown.",
  },
};

/** Source notes for every year overlapping [from,to] that has shipped data, plus uncovered years. */
export function holidayNotesForRange(from: string, to: string): HolidayYearNote[] {
  const y0 = Number(from.slice(0, 4));
  const y1 = Number(to.slice(0, 4));
  const out: HolidayYearNote[] = [];
  for (let y = y0; y <= y1; y++) {
    const note = YEAR_NOTES[y];
    if (note) out.push(note);
    else out.push({ year: y, proclamation: '', url: '', note: `No holiday list shipped for ${y} yet.` });
  }
  return out;
}
