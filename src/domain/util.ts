/**
 * Small value helpers shared by the browser and the server.
 *
 * `isNumber`, `trimmed` and `round` reproduce the helpers of the MSM QC
 * prototype (R5) exactly, because every tolerance decision is built on them.
 */

/** String form of a value with surrounding white space removed; null and undefined become ''. */
export const trimmed = (value: unknown): string => String(value ?? '').trim();

/** True when the value holds a finite number (a blank string is not a number). */
export const isNumber = (value: unknown): boolean =>
  trimmed(value) !== '' && Number.isFinite(Number(value));

/** Rounds away binary noise without hiding real precision (6 decimal places). */
export const round = (n: number): number => Number(n.toFixed(6));

/** Lower-cased, trimmed key used for traceability comparisons (heat, bloom, plan, piece). */
export const traceKey = (value: unknown): string => trimmed(value).toLowerCase();

/** Whole number greater than zero. */
export const isPositiveCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

/** Number or null (blank, missing and non-numeric values become null). */
export const toNumberOrNull = (value: unknown): number | null =>
  isNumber(value) ? Number(value) : null;

/** The plant works on Gulf Standard Time (UTC+4, no daylight saving). */
export const PLANT_TIME_ZONE = 'Asia/Muscat';

/** Today's date (YYYY-MM-DD) in the plant time zone. */
export function plantToday(now: Date = new Date(), timeZone: string = PLANT_TIME_ZONE): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/** Current time (HH:MM, 24 h) in the plant time zone. */
export function plantTimeNow(now: Date = new Date(), timeZone: string = PLANT_TIME_ZONE): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '00';
  const hour = get('hour') === '24' ? '00' : get('hour');
  return `${hour}:${get('minute')}`;
}

/** Date and time for display, in the plant time zone: 2026-12-07 06:13. */
export function plantDateTime(iso: string | Date | null | undefined, timeZone: string = PLANT_TIME_ZONE): string {
  if (!iso) return '';
  const date = typeof iso === 'string' ? new Date(iso) : iso;
  if (Number.isNaN(date.getTime())) return '';
  return `${plantToday(date, timeZone)} ${plantTimeNow(date, timeZone)}`;
}

export const isIsoDate = (value: unknown): value is string =>
  typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));

export const isClockTime = (value: unknown): value is string =>
  typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);

/** Adds days to an ISO date (YYYY-MM-DD) without time-zone drift. */
export function addDays(isoDate: string, days: number): string {
  const date = new Date(`${isoDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** Unique values in first-seen order. */
export const unique = <T>(items: Iterable<T>): T[] => [...new Set(items)];

/** Displays a blank as an em dash, like the prototype's report cells. */
export const dash = (value: unknown): string =>
  value === '' || value === null || value === undefined ? '—' : String(value);

/** Minutes the plant's clock is ahead of UTC at a given instant. */
export function zoneOffsetMinutes(at: Date, timeZone: string = PLANT_TIME_ZONE): number {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(at);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const local = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  return Math.round((local - at.getTime()) / 60_000);
}

/** The instant of a date and clock time at the plant, e.g. ("2026-12-10", "14:30"). */
export function plantInstant(date: string, time: string = '00:00', timeZone: string = PLANT_TIME_ZONE): Date {
  const guess = new Date(`${date}T${time}:00Z`);
  return new Date(guess.getTime() - zoneOffsetMinutes(guess, timeZone) * 60_000);
}
