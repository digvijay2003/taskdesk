// Every day and date a person reads, one rule for the web and the phone apps (DateText.swift, DateText.kt): the day
// and month ("24 Dec", German "24. Dez."), the short weekday, the clock time, and the stamp for a time that may lie
// weeks back or ahead. "A day in another year names its year" (#4467, #4984, #5130), so "5 Jan" seen on 3 Jan 2027
// never reads as two days ago, and a yearly job's next run never reads as a past day. No dependencies, so the
// server's copy of the reminder texts (when.ts) can use it too. The cases in datetext.cases.json hold the three apps
// to it (dayyear.test.ts, DateTextTests.swift, DateTextTest.kt). The web passes `langLocale()` (en-GB in English), the
// locale the phones write in, so the three read the same in every language.

type Locale = string | string[] | undefined;

/** Whether `at` falls in another calendar year than `now`, in `timeZone` (local time when none). */
export const otherYear = (at: number, now: number, timeZone?: string): boolean =>
  calendarDay(at, timeZone).year !== calendarDay(now, timeZone).year;

/** Calendar days from `from` to `to` in `timeZone` (local time when none): 0 the same day, 1 the next, -1 the day
 *  before, also across a day the clocks change (23 or 25 hours long). The one day count of the web: to-do due days, the
 *  session pick's groups, the date field's Today/Tomorrow, the stamps (`stampText`, with a Bot's own zone). */
export function calendarDays(from: number, to: number, timeZone?: string): number {
  return dayNumber(to, timeZone) - dayNumber(from, timeZone);
}

/** `at` written with `opts`, and with its year when that is not `now`'s ("Fri, 17 Dec 2027"; "Fri, 17 Dec" this year). */
export function dateText(at: number, now: number, opts: Intl.DateTimeFormatOptions, locale?: Locale): string {
  return new Intl.DateTimeFormat(locale, otherYear(at, now, opts.timeZone) ? { ...opts, year: 'numeric' } : opts).format(at);
}

/** The day and month ("24 Dec", "24. Dez.", "24 déc.", "24 dic"), with the year when `year`. */
export function dayText(at: number, year = false, locale?: Locale, timeZone?: string): string {
  return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', ...(year ? { year: 'numeric' } : {}), timeZone }).format(at);
}

/** The short weekday ("Thu", "Do", "jeu.", "jue"). */
export function weekdayText(at: number, locale?: Locale, timeZone?: string): string {
  return new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone }).format(at);
}

/** The time on the 24-hour clock ("09:30"), as the phone apps write it in every language. */
export function clockText(at: number, timeZone?: string): string {
  return new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone }).format(at);
}

/** One formatter per named zone: `calendarDays` runs for every row of a list (to-dos, the session pick). */
const dayFormats = new Map<string, Intl.DateTimeFormat>();

/** The year, month and day of `at` in `timeZone`, read from the formatter's parts, so no locale's punctuation or digits
 *  matter; local time (no zone) from the Date itself, which follows a change of the computer's zone. */
function calendarDay(at: number, timeZone?: string): { year: number; month: number; day: number } {
  if (!timeZone) {
    const d = new Date(at);
    return { year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate() };
  }
  let f = dayFormats.get(timeZone);
  if (!f) dayFormats.set(timeZone, (f = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: 'numeric', day: 'numeric', timeZone })));
  const p = f.formatToParts(at);
  const v = (k: Intl.DateTimeFormatPartTypes) => Number(p.find((x) => x.type === k)?.value);
  return { year: v('year'), month: v('month'), day: v('day') };
}

/** The calendar day of `at` in `timeZone`, as a day number for counting days between two. */
function dayNumber(at: number, timeZone?: string): number {
  const { year, month, day } = calendarDay(at, timeZone);
  return Date.UTC(year, month - 1, day) / 86_400_000;
}

/** "09:30" today, "Tue 09:30" within six days before or after, else the day and time ("24 Dec 09:30", "3 Jan 2027
 *  09:30" in another year). For a time that may be weeks away (a Bot's next run, a first check), where "Tue 09:30"
 *  would read as this week's. `timeZone`: the days and time of that zone (a Bot's own), else this computer's. */
export function stampText(at: number, now: number, locale?: Locale, timeZone?: string): string {
  const days = Math.abs(calendarDays(now, at, timeZone));
  const time = clockText(at, timeZone);
  if (days === 0) return time;
  if (days < 7) return `${weekdayText(at, locale, timeZone)} ${time}`;
  return `${dayText(at, otherYear(at, now, timeZone), locale, timeZone)} ${time}`;
}
