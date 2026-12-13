// Free-text times for Remind (H), like Superhuman: "2 days", "in 3 hours", "tomorrow morning", "fri 3pm",
// "next week", "weekend", "dec 24", "24.12. 9". Pure, tested in when.test.ts.

export const DAY = 24 * 3600_000;
const HOUR = 3600_000;

export const at = (base: Date, h: number, m = 0) => {
  const d = new Date(base);
  d.setHours(h, m, 0, 0);
  return d;
};
/** The start of the day `n` calendar days on; callers set the time. Not n × 24 hours: a day the clocks change is
 * shorter or longer, and where they jump at 23:00 this time of day may not exist on the day after. */
const addDays = (base: Date, n: number) => new Date(base.getFullYear(), base.getMonth(), base.getDate() + n);
/** The start of the next such weekday (0 = Sunday), never today; callers set the time. */
export const nextWeekday = (now: Date, wd: number) => addDays(now, ((wd - now.getDay() + 7) % 7) || 7);
/** Tomorrow at h:m. */
export const tomorrowAt = (now: Date, h: number, m = 0) => at(addDays(now, 1), h, m);
/** `n` months on at the same time; a day the month lacks is its last day (Jan 31 + 1 month = Feb 28, not Mar 3). */
const addMonths = (base: Date, n: number) => {
  const last = new Date(Date.UTC(base.getFullYear(), base.getMonth() + n + 1, 0)).getUTCDate();
  const d = new Date(base);
  d.setMonth(base.getMonth() + n, Math.min(base.getDate(), last));
  return d;
};

const WEEKDAYS: [RegExp, number][] = [
  [/^(sun(day)?|so(nntag)?)$/, 0],
  [/^(mon(day)?|mo(ntag)?)$/, 1],
  [/^(tue(s(day)?)?|di(enstag)?)$/, 2],
  [/^(wed(nesday)?|mi(ttwoch)?)$/, 3],
  [/^(thu(rs?(day)?)?|do(nnerstag)?)$/, 4],
  [/^(fri(day)?|fr(eitag)?)$/, 5],
  [/^(sat(urday)?|sa(mstag)?)$/, 6],
];
const MONTHS: [RegExp, number][] = [
  [/^jan(uary|uar)?$/, 0],
  [/^feb(ruary|ruar)?$/, 1],
  [/^(mar(ch)?|mär(z)?|mrz)$/, 2],
  [/^apr(il)?$/, 3],
  [/^(may|mai)$/, 4],
  [/^jun[ei]?$/, 5],
  [/^jul[iy]?$/, 6],
  [/^aug(ust)?$/, 7],
  [/^sep(t(ember)?)?$/, 8],
  [/^(oct(ober)?|okt(ober)?)$/, 9],
  [/^nov(ember)?$/, 10],
  [/^(dec(ember)?|dez(ember)?)$/, 11],
];
const NUMBERS: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, couple: 2, few: 3 };
const PARTS: Record<string, [number, number]> = {
  morning: [9, 0], morgens: [9, 0], noon: [12, 0], mittag: [12, 0], lunch: [12, 0], afternoon: [14, 0], nachmittag: [14, 0],
  evening: [18, 0], eod: [18, 0], abend: [18, 0], abends: [18, 0], tonight: [18, 0], night: [20, 0],
};

const lookup = (table: [RegExp, number][], word: string) => table.find(([re]) => re.test(word))?.[1];

/** "9", "9:30", "9.30", "9am", "3 pm", "15:00", "15 uhr", "morning", "noon". Null when it is not a time. */
function parseTime(t: string): [number, number] | null {
  t = t.replace(/^(at|um|in the) /, '').trim();
  if (PARTS[t]) return PARTS[t];
  const m = t.match(/^(\d{1,2})(?:[:.](\d{2}))? ?(am|pm|a|p|uhr|h)?$/);
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2] ?? 0);
  const ap = m[3]?.[0];
  if (ap === 'p' && h < 12) h += 12;
  if (ap === 'a' && h === 12) h = 0;
  return h < 24 && min < 60 ? [h, min] : null;
}

/** A day at the start of `s` and what is left after it. `time` is the day's own default time (tonight = 18:00). */
function parseDay(s: string, now: Date): { day: Date; rest: string; time?: [number, number]; calendar?: boolean; year?: boolean } | null {
  const words = s.split(' ');
  const take = (n: number) => words.slice(n).join(' ');
  const [w0, w1 = '', w2 = ''] = words;
  if (w0 === 'today' || w0 === 'heute') return { day: now, rest: take(1) };
  if (w0 === 'this' && PARTS[w1]) return { day: now, rest: take(2), time: PARTS[w1] };
  if (w0 === 'tonight') return { day: now, rest: take(1), time: [18, 0] };
  if (/^(tomorrow|tmrw|tmr|tom|morgen)$/.test(w0)) return { day: addDays(now, 1), rest: take(1) };
  if (w0 === 'übermorgen' || (w0 === 'day' && w1 === 'after' && w2 === 'tomorrow')) return { day: addDays(now, 2), rest: take(w0 === 'day' ? 3 : 1) };
  const isNext = w0 === 'next' || w0 === 'this' || w0 === 'nächsten' || w0 === 'nächste';
  const word = isNext ? w1 : w0;
  const used = isNext ? 2 : 1;
  if (word === 'week' || word === 'woche') return isNext ? { day: nextWeekday(now, 1), rest: take(used) } : null;
  if (word === 'weekend' || word === 'wochenende' || (word === 'the' && w1 === 'weekend'))
    return { day: nextWeekday(now, 6), rest: take(word === 'the' ? 2 : used) };
  if (word === 'month' || word === 'monat') {
    if (!isNext) return null;
    return { day: new Date(now.getFullYear(), now.getMonth() + 1, 1), rest: take(used) };
  }
  const wd = lookup(WEEKDAYS, word);
  if (wd !== undefined) return { day: nextWeekday(now, wd), rest: take(used) };
  // "dec 24", "december 24th 3pm", "24 dec", "24. dezember"
  const mA = lookup(MONTHS, w0);
  const dA = w1.match(/^(\d{1,2})(st|nd|rd|th|\.)?$/);
  if (mA !== undefined && dA) return dateRest(now, mA, Number(dA[1]), words.slice(2));
  const dB = w0.match(/^(\d{1,2})(st|nd|rd|th|\.)?$/);
  const mB = lookup(MONTHS, w1);
  if (dB && mB !== undefined) return dateRest(now, mB, Number(dB[1]), words.slice(2));
  // "24.12.", "24.12.26", "24.12.2026", "2026-12-24"
  const de = w0.match(/^(\d{1,2})\.(\d{1,2})\.(\d{2}|\d{4})?$/);
  if (de) {
    const y = de[3] ? Number(de[3].length === 2 ? `20${de[3]}` : de[3]) : undefined;
    return dateRest(now, Number(de[2]) - 1, Number(de[1]), words.slice(1), y);
  }
  const iso = w0.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (iso) return dateRest(now, Number(iso[2]) - 1, Number(iso[3]), words.slice(1), Number(iso[1]));
  return null;
}

function dateRest(now: Date, month: number, date: number, rest: string[], year?: number) {
  let y = year;
  // "2026 9": a year after the day
  if (y === undefined && /^\d{4}$/.test(rest[0] ?? '')) y = Number(rest.shift());
  if (month < 0 || month > 11 || date < 1 || date > 31) return null;
  const day = new Date(y ?? now.getFullYear(), month, date);
  if (day.getMonth() !== month) return null; // 31.2.
  return { day, rest: rest.join(' '), calendar: true, year: y !== undefined };
}

/** When the person means, as ms; null when it is not a time or it lies in the past. */
export function parseWhen(text: string, nowMs = Date.now()): number | null {
  const s = text.trim().toLowerCase().replace(/[,]/g, ' ').replace(/\s+/g, ' ').replace(/^(in|on|am|at|um) /, '');
  if (!s) return null;
  const now = new Date(nowMs);

  // Relative: "2h", "30 min", "2 days", "a week", "3 months", "2 days 9am" (that day at 9), "in a couple of days".
  const rel = s.match(/^(?:in )?(?:a (?=couple |few ))?(\d+(?:\.\d+)?|a|an|one|two|three|four|five|six|seven|eight|nine|ten|couple|few)(?: of)? ?(m|mins?|minutes?|minuten?|h|hrs?|hours?|stunden?|std|d|days?|tage?n?|w|wks?|weeks?|wochen?|mo|mos|months?|monate?n?)(?: (.+))?$/);
  if (rel) {
    const n = NUMBERS[rel[1]] ?? Number(rel[1]);
    const u = rel[2];
    const unit = /^(m|min|mins|minute|minutes|minute|minuten)$/.test(u) ? 'min' : /^(mo|mos|month|months|monat|monate|monaten)$/.test(u) ? 'mo' : u[0];
    let d: Date;
    if (unit === 'min') d = new Date(nowMs + n * 60_000);
    else if (unit === 'h' || unit === 's') d = new Date(nowMs + n * HOUR);
    else if (unit === 'mo') d = addMonths(now, Math.round(n));
    else d = new Date(nowMs + n * (unit === 'w' ? 7 : 1) * DAY);
    if (rel[3]) {
      // A time after a day count: "2 days 9am", "1 week morning".
      if (unit === 'min' || unit === 'h' || unit === 's') return null;
      const t = parseTime(rel[3]);
      if (!t) return null;
      // That calendar day, as with "tomorrow 9am". Not n × 24 hours on: across a night the clocks change, that can
      // end on the day after, or still on today. A fraction of a day keeps the elapsed time.
      if (unit !== 'mo' && Number.isInteger(n)) d = addDays(now, n * (unit === 'w' ? 7 : 1));
      d = at(d, ...t);
    }
    return d.getTime() > nowMs ? d.getTime() : null;
  }

  const day = parseDay(s, now);
  if (day) {
    const t = day.rest ? parseTime(day.rest) : (day.time ?? [9, 0]);
    if (!t) return null;
    let d = at(day.day, ...t);
    // A date without a year that has passed means next year ("24.12." in January is fine either way).
    if (d.getTime() <= nowMs && day.calendar && !day.year) {
      d = new Date(d);
      d.setFullYear(d.getFullYear() + 1);
    }
    return d.getTime() > nowMs ? d.getTime() : null;
  }

  // Only a time: today, or tomorrow when it has passed ("14:00", "3pm", "morning").
  const t = parseTime(s);
  if (t) {
    const d = at(now, ...t).getTime();
    return d > nowMs ? d : tomorrowAt(now, ...t).getTime();
  }
  return null;
}

/** Translates a text for the web (web/i18n.ts useT); the default gives the English text, as the server needs it. */
export type Tr = (key: string, vars?: Record<string, string | number>) => string;
const plain: Tr = (k, v) => (v ? k.replace(/\{(\w+)\}/g, (m, x: string) => (x in v ? String(v[x]) : m)) : k);

/** `locale`: the UI language's locale for weekday and month names (undefined: the system's, as the server needs). */
export const whenText = (ms: number, nowMs = Date.now(), tr: Tr = plain, locale?: string) => {
  const d = new Date(ms);
  const now = new Date(nowMs);
  const timeStr = new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' }).format(d);
  const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();
  if (sameDay(d, now)) return tr('today {time}', { time: timeStr });
  if (sameDay(d, addDays(now, 1))) return tr('tomorrow {time}', { time: timeStr });
  if (ms - nowMs < 6 * DAY) return `${new Intl.DateTimeFormat(locale, { weekday: 'short' }).format(d)} ${timeStr}`;
  return new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(d);
};

// ── Autocomplete (like Superhuman): "2d" → "In 2 days"; "2" → in 2 hours, 2 days, 2 weeks, … and 2 PM / 2 AM;
// "tom" → tomorrow, tomorrow morning, …; "fri 3" → Friday 3 PM and Friday 3 AM. Every row has its exact time.

export type Suggestion = { label: string; at: number };

const REL_UNITS: { one: string; many: string; ms?: number; months?: number; aliases: string[] }[] = [
  { one: 'hour', many: 'hours', ms: HOUR, aliases: ['h', 'hr', 'hrs', 'hour', 'hours', 'std', 'stunde', 'stunden'] },
  { one: 'day', many: 'days', ms: DAY, aliases: ['d', 'day', 'days', 'tag', 'tage', 'tagen'] },
  { one: 'week', many: 'weeks', ms: 7 * DAY, aliases: ['w', 'wk', 'wks', 'week', 'weeks', 'woche', 'wochen'] },
  { one: 'month', many: 'months', months: 1, aliases: ['mo', 'mos', 'month', 'months', 'monat', 'monate', 'monaten'] },
  { one: 'minute', many: 'minutes', ms: 60_000, aliases: ['m', 'min', 'mins', 'minute', 'minutes', 'minuten'] },
];

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const PART_NAMES = ['morning', 'afternoon', 'evening'];

/** The phrases autocomplete knows, in the order they are offered. */
function vocabulary(now: Date): string[] {
  const out = [...PART_NAMES.map((p) => `Tomorrow ${p}`), 'Tomorrow', 'Tonight', ...PART_NAMES.map((p) => `This ${p}`), 'Next week', 'Next month', 'This weekend', 'Day after tomorrow'];
  // Weekdays from tomorrow on, so "s" offers Saturday before Sunday on a Friday.
  for (let i = 1; i <= 7; i++) {
    const name = DAY_NAMES[(now.getDay() + i) % 7];
    out.push(...PART_NAMES.map((p) => `${name} ${p}`), name);
  }
  for (let i = 1; i <= 7; i++) out.push(`Next ${DAY_NAMES[(now.getDay() + i) % 7]}`);
  return out;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const hourLabel = (h: number, ap: 'am' | 'pm') => `${h} ${ap.toUpperCase()}`;

/** What the person may mean, best first; empty when nothing fits. */
export function suggestWhen(text: string, nowMs = Date.now(), max = 8): Suggestion[] {
  const s = text.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!s) return [];
  const now = new Date(nowMs);
  const out: Suggestion[] = [];
  const add = (label: string, at: number | null) => {
    if (at === null || at <= nowMs || out.some((o) => o.at === at)) return;
    out.push({ label, at });
  };
  const exact = parseWhen(s, nowMs);

  // 1. A number and maybe the start of a unit: "2", "2d", "2 da", "in 3 w", "a w".
  const rel = s.match(/^(?:in )?(\d+(?:[.,]\d+)?|an?|one|two|three|four|five|six|seven|eight|nine|ten) ?([a-z]*)$/);
  if (rel) {
    const n = NUMBERS[rel[1]] ?? Number(rel[1].replace(',', '.'));
    const prefix = rel[2];
    const word = /^\d/.test(rel[1]) ? String(n) : rel[1] === 'an' || rel[1] === 'a' ? (n === 1 ? 'a' : rel[1]) : rel[1];
    // A unit typed in full or as its short form comes first: "2 m" → minutes, then months.
    const units = [...REL_UNITS].sort((a, b) => Number(b.aliases.includes(prefix)) - Number(a.aliases.includes(prefix)));
    for (const u of units) {
      if (prefix && !u.aliases.some((a) => a.startsWith(prefix))) continue;
      let at: number;
      if (u.months) at = addMonths(now, Math.round(n)).getTime();
      else at = nowMs + n * u.ms!;
      const article = word === 'a' ? (u.one === 'hour' ? 'an' : 'a') : word;
      add(`In ${article} ${n === 1 ? u.one : u.many}`, at);
    }
    // A bare whole number can also be a time of day: "2" → 2 PM, 2 AM; "14" → 14:00.
    if (!prefix && /^\d{1,2}$/.test(rel[1])) timeVariants('', n).forEach(([l, t]) => add(l, t));
    if (out.length) return out.slice(0, max);
  }

  // 2. A day (written out or started) and maybe a time: "fri 3" → Friday 3 PM / 3 AM.
  const m = s.match(/^(.*?) ?(\d{1,2})$/);
  if (m && m[1] && Number(m[2]) <= 12) {
    const words = m[1].split(' ');
    const days = vocabulary(now).filter((v) => !/ (morning|afternoon|evening)$/.test(v) && matches(words, v));
    for (const d of days.length ? days : []) timeVariants(d, Number(m[2])).forEach(([l, t]) => add(l, t));
  }

  // 3. Phrases that start like the text: "tom" → Tomorrow, Tomorrow morning, …
  const words = s.split(' ');
  // "Next Friday" only after a second word: "next" alone means next week or next month.
  for (const v of vocabulary(now)) if (matches(words, v) && !(words.length < 2 && /^Next [A-Z]/.test(v) && !/week|month/i.test(v))) add(v, parseWhen(v, nowMs));

  // 4. The exact reading (when no phrase above has the same time).
  if (exact !== null) add(labelFor(s, exact, now), exact);

  return out.slice(0, max);

  function timeVariants(day: string, h: number): [string, number | null][] {
    const base = day ? `${day} ` : '';
    const q = (t: string) => parseWhen(`${day.toLowerCase()} ${t}`.trim(), nowMs);
    if (h > 23) return [];
    if (h === 0 || h > 12) return [[`${base}${h}:00`.trim(), q(`${h}:00`)]];
    // Daytime first: 1–7 most likely PM, 8–11 AM, 12 noon.
    const pmFirst = h <= 7 || h === 12;
    const am: [string, number | null] = [`${base}${hourLabel(h, 'am')}`, q(`${h}am`)];
    const pm: [string, number | null] = [`${base}${hourLabel(h, 'pm')}`, q(`${h}pm`)];
    return pmFirst ? [pm, am] : [am, pm];
  }
}

/** Every typed word starts the matching word of the phrase: "tom eve" → "Tomorrow evening". */
function matches(words: string[], phrase: string) {
  const ps = phrase.toLowerCase().split(' ');
  return words.length <= ps.length && words.every((w, i) => ps[i].startsWith(w));
}

/** A readable name for an exact reading: the phrase it completes when that phrase means the same time, else the text with a capital. */
function labelFor(s: string, at: number, now: Date) {
  const words = s.split(' ');
  const full = vocabulary(now).find(
    (v) => v.toLowerCase() === s || (matches(words, v) && v.split(' ').length === words.length && parseWhen(v.toLowerCase(), now.getTime()) === at),
  );
  return full ?? cap(s.replace(/(\d) ?(am|pm)\b/g, (_, d, ap) => `${d} ${ap.toUpperCase()}`));
}

// ── An agent's suggested reminder time (a "remind" next step or option on a card): "+2h", "+30m", "+3d", "+1w", an
// ISO 8601 time ("2026-11-24T09:00:00+01:00"), or anything parseWhen reads ("tomorrow 9:00", "mon 9am"). Relative
// values count from `nowMs` (the click), so a card that waited a day still means "2 hours from now". Shared by the
// server (resolves the time when the person picks it) and the app (shows it). Null when it is not a future time.
export function remindAtOf(at: string, nowMs = Date.now()): number | null {
  const s = at.trim();
  const rel = s.match(/^\+\s*(\d+(?:\.\d+)?)\s*(m|min|h|d|w)$/i);
  if (rel) {
    const n = Number(rel[1]);
    const unit = rel[2].toLowerCase();
    const ms = unit === 'w' ? 7 * DAY : unit === 'd' ? DAY : unit === 'h' ? HOUR : 60_000;
    if (!(n > 0)) return null;
    // Whole days or weeks land at 9:00 that day, not at the clock time of the click (+1w at 17:49 is a week from now
    // at 9:00); minutes and hours count from the click.
    if ((unit === 'd' || unit === 'w') && Number.isInteger(n)) {
      const d = new Date(nowMs + n * ms);
      d.setHours(9, 0, 0, 0);
      return d.getTime();
    }
    return nowMs + Math.round(n * ms);
  }
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s)) {
    const t = Date.parse(s);
    return Number.isFinite(t) && t > nowMs ? t : null;
  }
  return parseWhen(s, nowMs);
}

/** Four quick reminder picks (in 1 h, in 3 h, tomorrow 9:00, Monday 9:00), as the remind route accepts them. */
export function cardPresets(nowMs = Date.now()): { label: string; at: number }[] {
  const now = new Date(nowMs);
  return [
    { label: 'In 1 h', at: nowMs + HOUR }, // i18n-ignore: translated where shown
    { label: 'In 3 h', at: nowMs + 3 * HOUR }, // i18n-ignore: translated where shown
    { label: 'Tomorrow 9:00', at: tomorrowAt(now, 9).getTime() }, // i18n-ignore: translated where shown
    { label: 'Monday 9:00', at: at(nextWeekday(now, 1), 9).getTime() }, // i18n-ignore: translated where shown
  ];
}
