/**
 * Resume dates are stored as "YYYY" or "YYYY-MM" (JSON Resume convention).
 * Normalizing never adds precision the resume didn't give: "2019" stays a
 * year, "Summer 2019" becomes "2019", and an ambiguous "03/04/2019" keeps
 * only the year.
 */

export type ResumeDate =
  | { kind: "date"; value: string; note?: string }
  | { kind: "present" }
  | { kind: "empty" }
  | { kind: "invalid"; reason: string };

const MONTHS: Record<string, number> = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
};

const PRESENT = /^(?:present|current|currently|now|today|to date|till date|ongoing)$/;
const SEASON = /^(?:spring|summer|fall|autumn|winter|q[1-4]|h[12])$/;

export const RESUME_DATE_PATTERN = /^\d{4}(?:-(?:0[1-9]|1[0-2]))?$/;

function maxYear(now: Date): number {
  return now.getUTCFullYear() + 1;
}

function yearFrom(raw: string, now: Date): { year: number; note?: string } | null {
  if (/^\d{4}$/.test(raw)) return { year: Number(raw) };
  const short = /^'(\d{2})$/.exec(raw);
  if (short) {
    const twoDigit = Number(short[1]);
    const year = 2000 + twoDigit <= maxYear(now) ? 2000 + twoDigit : 1900 + twoDigit;
    return { year, note: `read the two-digit year '${short[1]} as ${year}` };
  }
  return null;
}

function format(year: number, month?: number): string {
  return month ? `${year}-${String(month).padStart(2, "0")}` : String(year);
}

function checked(year: number, now: Date, month?: number, note?: string): ResumeDate {
  if (year < 1950 || year > maxYear(now)) return { kind: "invalid", reason: `year ${year} is out of range` };
  if (month !== undefined && (month < 1 || month > 12)) return { kind: "invalid", reason: `month ${month} is out of range` };
  return note ? { kind: "date", value: format(year, month), note } : { kind: "date", value: format(year, month) };
}

/** Parses one date as written on a resume ("Jan 2019", "2019", "01/2019", "Present"). */
export function normalizeResumeDate(input: string | null | undefined, now: Date = new Date()): ResumeDate {
  const raw = (input ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/\s+/g, " ")
    .replace(/[.,;:]+$/, "")
    .trim();
  if (!raw) return { kind: "empty" };
  if (PRESENT.test(raw)) return { kind: "present" };

  const year = yearFrom(raw, now);
  if (year) return checked(year.year, now, undefined, year.note);

  // "Jan 2019", "January, 2019", "Sept. '19", "Summer 2019"
  const named = /^([a-z][a-z0-9]*)\.?,? ('\d{2}|\d{4}|\d{2})$/.exec(raw);
  if (named) {
    if (/^\d{2}$/.test(named[2])) return { kind: "invalid", reason: `“${input}” could name a day, not a year` };
    const yearPart = yearFrom(named[2], now);
    const month = MONTHS[named[1]];
    if (month && yearPart) return checked(yearPart.year, now, month, yearPart.note);
    if (SEASON.test(named[1]) && yearPart) {
      return checked(yearPart.year, now, undefined, `“${input}” names no month; kept the year only`);
    }
    return { kind: "invalid", reason: `couldn't read “${input}” as a date` };
  }

  // "01/2019", "1-2019", "2019-01", "2019/1"
  const monthYear = /^(\d{1,2})[/.-](\d{4})$/.exec(raw);
  if (monthYear) return checked(Number(monthYear[2]), now, Number(monthYear[1]));
  const yearMonth = /^(\d{4})[/.-](\d{1,2})$/.exec(raw);
  if (yearMonth) return checked(Number(yearMonth[1]), now, Number(yearMonth[2]));

  // "2019-01-15": the day is dropped, the month kept.
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (iso) return checked(Number(iso[1]), now, Number(iso[2]));

  // "03/04/2019": month/day order is ambiguous unless one part is over 12.
  const full = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(raw);
  if (full) {
    const first = Number(full[1]);
    const second = Number(full[2]);
    const year = Number(full[3]);
    if (first > 12 && second <= 12) return checked(year, now, second);
    if (second > 12 && first <= 12) return checked(year, now, first);
    if (first === second) return checked(year, now, first);
    return checked(year, now, undefined, `“${input}” could be month/day or day/month; kept the year only`);
  }

  // "01/19" (MM/YY)
  const shortMonthYear = /^(\d{1,2})[/.-](\d{2})$/.exec(raw);
  if (shortMonthYear) {
    const yearPart = yearFrom(`'${shortMonthYear[2]}`, now)!;
    return checked(yearPart.year, now, Number(shortMonthYear[1]), yearPart.note);
  }

  return { kind: "invalid", reason: `couldn't read “${input}” as a date` };
}

/**
 * Splits "Jan 2019 – Present" or "2019–2021" into its two halves. Returns
 * null when the value isn't a range.
 */
export function splitDateRange(input: string): [string, string] | null {
  const trimmed = input.trim();
  const spaced = trimmed.split(/\s+(?:[-–—]|to|until)\s+/i);
  if (spaced.length === 2 && spaced[0] && spaced[1]) return [spaced[0], spaced[1]];
  const tight = trimmed.split(/\s*[–—]\s*/);
  if (tight.length === 2 && tight[0] && tight[1]) return [tight[0], tight[1]];
  const years = /^(\d{4})-(\d{4})$/.exec(trimmed);
  return years ? [years[1], years[2]] : null;
}

/** True for a stored "YYYY" / "YYYY-MM" value. */
export function isResumeDate(value: string): boolean {
  return RESUME_DATE_PATTERN.test(value);
}

/**
 * True when `start` is after `end`. A year-only date is compared at year
 * precision, so "2019" vs "2019-03" is not out of order.
 */
export function isAfter(start: string, end: string): boolean {
  const [startYear, startMonth] = start.split("-").map(Number);
  const [endYear, endMonth] = end.split("-").map(Number);
  if (startYear !== endYear) return startYear > endYear;
  return Boolean(startMonth && endMonth && startMonth > endMonth);
}

/** "2019-03" -> "Mar 2019", "2019" -> "2019", null -> "Present". */
export function formatResumeDate(value: string | null): string {
  if (!value) return "Present";
  const [year, month] = value.split("-");
  if (!month) return year;
  const name = new Date(Date.UTC(Number(year), Number(month) - 1, 1)).toLocaleString("en-US", {
    month: "short",
    timeZone: "UTC",
  });
  return `${name} ${year}`;
}
