// The app's UI languages for the web and the server: shared/i18n/languages.json, the one list every app reads
// (.claude/rules/ui-languages.md). The dictionaries stay with each app; this knows only the list.
import data from './languages.json' with { type: 'json' };

export type Language = { code: string; name: string; native: string; switchTo: string; locale: string; script: string; fallback: string | null };

export const LANGUAGES: readonly Language[] = data.languages;

/** The language of `code`, else English. */
export const languageOf = (code: unknown): Language => LANGUAGES.find((l) => l.code === code) ?? LANGUAGES.find((l) => l.code === 'en')!;

/** The languages a missing text of `code` is taken from, nearest first, before English (which is the keys). */
export function fallbacksOf(code: string): string[] {
  const out: string[] = [];
  let next = LANGUAGES.find((l) => l.code === code)?.fallback ?? null;
  while (next && next !== 'en' && !out.includes(next)) {
    out.push(next);
    const from = next;
    next = LANGUAGES.find((l) => l.code === from)?.fallback ?? null;
  }
  return out;
}

/** Each language's dictionary laid over its fallbacks' ones; one whose fallback is English stays the same object. */
export function withFallbacks<T extends Readonly<Record<string, string>>>(own: Readonly<Record<string, T>>): Record<string, T> {
  return Object.fromEntries(Object.entries(own).map(([code, dict]) => [code, fallbacksOf(code).reduce((acc, c) => ({ ...own[c], ...acc }) as T, dict)]));
}
