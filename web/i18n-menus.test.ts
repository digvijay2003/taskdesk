// A text that sends people to the desktop app's own menu ("File › Server › Add Server…") names it in the words that
// menu shows in their language (electron/i18n.cjs), on the web, in the phone apps and in the desktop app's own pages
// alike: a German, Spanish or French desktop app has no menu called "File".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { DE } from './i18n/de.ts';
import { ES } from './i18n/es.ts';
import { FR } from './i18n/fr.ts';
// @ts-ignore: plain .mjs script
import { dictOf } from '../scripts/i18n-phone-scan.mjs';

const desktop = createRequire(import.meta.url)('../electron/i18n.cjs') as { DICTS: Record<string, Record<string, string>> };

/** The desktop app's top menus (electron/main.cjs). */
const MENUS = ['File', 'Edit', 'Chat', 'Go', 'View', 'Window', 'Help'];
/** Every word of the desktop app, longest first, so "Add Server…" wins over "Server". */
const LABELS = Object.keys(desktop.DICTS.de).sort((a, b) => b.length - a.length);
const OPEN = /^["“„«]/;

type Item = { label: string; quoted: boolean };

/** The desktop menu paths an English text names: a top menu, then the items of ours that follow it. A path in another
 *  app's menu ("Open KeePass › File › Export") names no item of the desktop app and is left out. */
export function menuPaths(en: string): Item[][] {
  const out: Item[][] = [];
  for (const m of en.matchAll(new RegExp(`\\b(${MENUS.join('|')}) › `, 'g'))) {
    const path: Item[] = [{ label: m[1], quoted: false }];
    let rest = en.slice(m.index + m[0].length);
    for (;;) {
      const quoted = OPEN.test(rest);
      const body = quoted ? rest.slice(1) : rest;
      const label = LABELS.find((l) => body.startsWith(l));
      if (!label) break;
      path.push({ label, quoted });
      rest = body.slice(label.length).replace(/^["”“»]/, '');
      if (!rest.startsWith(' › ')) break;
      rest = rest.slice(3);
    }
    if (path.length > 1) out.push(path);
  }
  return out;
}

/** What a translated text must contain for one path: the plain part as the menu shows it, and each quoted item. */
function expected(path: Item[], lang: string): string[] {
  const say = (l: string) => desktop.DICTS[lang][l] ?? l;
  const plain = path.filter((i) => !i.quoted).map((i) => say(i.label)).join(' › ');
  return [plain, ...path.filter((i) => i.quoted).map((i) => say(i.label))];
}

test('menuPaths finds the desktop menu, with quoted items, and leaves other apps out', () => {
  assert.deepEqual(menuPaths('paste it (File › Server › Add Server…).').map((p) => p.map((i) => i.label)), [['File', 'Server', 'Add Server…']]);
  const dictation = menuPaths('then View › Dictation › "Hold fn to dictate: allow Input Monitoring…", and allow it');
  assert.deepEqual(dictation, [[{ label: 'View', quoted: false }, { label: 'Dictation', quoted: false }, { label: 'Hold fn to dictate: allow Input Monitoring…', quoted: true }]]);
  assert.deepEqual(menuPaths('Open KeePass › File › Export.'), []);
  assert.deepEqual(expected(dictation[0], 'es'), ['Ver › Dictado', 'Mantén fn para dictar: permite la monitorización de entrada…']);
});

const SOURCES: { where: string; lang: string; dict: Record<string, string> }[] = [
  { where: 'web', lang: 'de', dict: DE },
  { where: 'web', lang: 'es', dict: ES },
  { where: 'web', lang: 'fr', dict: FR },
  ...['ios', 'android'].flatMap((app) => ['de', 'es', 'fr'].map((lang) => ({ where: app, lang, dict: dictOf(app, lang) as Record<string, string> }))),
  ...['de', 'es', 'fr'].map((lang) => ({ where: 'desktop', lang, dict: desktop.DICTS[lang] })),
];

test('a text that names the desktop menu uses the words that menu shows, in every language and app', () => {
  let checked = 0;
  const wrong: string[] = [];
  for (const { where, lang, dict } of SOURCES) {
    for (const [en, text] of Object.entries(dict)) {
      for (const path of menuPaths(en)) {
        checked++;
        for (const want of expected(path, lang)) if (!text.includes(want)) wrong.push(`${where} ${lang}: "${en}" should say "${want}"`);
      }
    }
  }
  assert.ok(checked >= 20, `found only ${checked} menu paths: the scan is broken`);
  assert.deepEqual(wrong, []);
});
