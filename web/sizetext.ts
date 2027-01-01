// A file's size for people, one rule for the whole web app (attachments, downloads, memory notes, the side pane, mail
// and Slack files): "512 B", "12 KB", "1.5 MB", "2.3 GB". The number follows the app's language ("1,5 MB" in German,
// uiLocale), and a size that rounds to 1024 of a unit reads as the next one ("1.0 MB", not "1024 KB"). Tested in
// sizetext.test.ts.
import { uiLocale, type Lang } from './i18n.ts';

const UNITS = ['KB', 'MB', 'GB', 'TB'];

export function sizeText(n: number, lang?: Lang): string {
  const locale = lang ? uiLocale(lang) : uiLocale();
  if (n < 1024) return `${Math.max(0, Math.round(n))} B`;
  let v = n / 1024;
  let u = 0;
  while (u < UNITS.length - 1 && (u === 0 ? Math.round(v) : Math.round(v * 10) / 10) >= 1024) {
    v /= 1024;
    u++;
  }
  const digits = u === 0 ? 0 : 1;
  return `${new Intl.NumberFormat(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: false }).format(v)} ${UNITS[u]}`;
}
