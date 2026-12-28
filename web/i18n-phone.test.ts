// The phone apps' languages (ios/Dreamshift/I18n.swift, android/…/I18n.kt): complete, placeholders kept, and the same
// words as the web for the same English (web/i18n/<lang>.ts), so one word reads the same on every device. And every
// language of shared/i18n/languages.json in every app, as complete as German.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { DE } from './i18n/de.ts';
import { DE_SERVER } from './i18n/de/server.ts';
import { DICTS, LANGUAGES } from './i18n.ts';
import { SERVER_TEXTS } from './i18n/server.ts';
// @ts-ignore: plain .mjs script
import { scanApp, scanSource, keysUsed, dictFiles, dictOf, engineKeys } from '../scripts/i18n-phone-scan.mjs';

const APPS = ['ios', 'android'] as const;
/** Every language of the list but English (the keys). */
const LANGS = LANGUAGES.filter((l) => l.code !== 'en').map((l) => ({ code: l.code, name: l.name, web: DICTS[l.code] as Record<string, string> }));
const desktop = createRequire(import.meta.url)('../electron/i18n.cjs') as { DE: Record<string, string>; DICTS: Record<string, Record<string, string> | undefined> };

// A new language is one entry in shared/i18n/languages.json plus its dictionaries (.claude/rules/ui-languages.md):
// this names every app and dictionary it still lacks, measured against German, the language every other one follows.
test('every language of shared/i18n/languages.json is in every app, its dictionaries as complete as German', () => {
  const codes = LANGUAGES.map((l) => l.code);
  assert.equal(new Set(codes).size, codes.length, 'each language once');
  assert.ok(codes.includes('en') && codes.includes('de'), 'English (the keys) and German (the reference) are in the list');
  const reaches = (code: string, seen: string[] = []): boolean => {
    const l = LANGUAGES.find((x) => x.code === code);
    return !!l && (l.fallback === null ? code === 'en' : !seen.includes(code) && reaches(l.fallback, [...seen, code]));
  };
  const lacking: string[] = [];
  for (const l of LANGUAGES) {
    if (!reaches(l.code)) lacking.push(`${l.code}: its fallbacks do not end in English`);
    if (!l.name || !l.native || !l.switchTo || !l.locale || !l.script) lacking.push(`${l.code}: a field is empty`);
    if (l.code === 'en') continue;
    const gap = (where: string, dict: Record<string, string> | undefined, german: Record<string, string>) => {
      const missing = Object.keys(german).filter((k) => !dict || !Object.hasOwn(dict, k));
      if (missing.length) lacking.push(`${where} ${l.code}: ${dict ? `${missing.length} texts German has, e.g. "${missing[0]}"` : 'no dictionary'}`);
    };
    gap('web (web/i18n.ts)', DICTS[l.code], DE);
    gap('server texts (web/i18n/server.ts)', SERVER_TEXTS[l.code], DE_SERVER);
    gap('desktop (electron/i18n.cjs)', desktop.DICTS[l.code], desktop.DE);
    for (const app of APPS) gap(app, Object.keys(dictFiles(app, l.code)).length ? dictOf(app, l.code) : undefined, dictOf(app, 'de'));
  }
  assert.deepEqual(lacking, []);
});
const marks = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join(',');

for (const app of APPS) {
  for (const { code, name, web } of LANGS) {
    test(`${app}: ${name} keeps every placeholder of its English key`, () => {
      const bad = Object.entries(dictOf(app, code) as Record<string, string>).filter(([en, tr]) => marks(en) !== marks(tr)).map(([en]) => en);
      assert.deepEqual(bad, []);
    });

    test(`${app}: the same key has the same ${name} in every area file`, () => {
      const seen = new Map<string, [string, string]>();
      const clash: string[] = [];
      for (const [file, dict] of Object.entries(dictFiles(app, code) as Record<string, Record<string, string>>)) {
        for (const [en, tr] of Object.entries(dict)) {
          const was = seen.get(en);
          if (was && was[1] !== tr) clash.push(`${en}: ${was[0]} "${was[1]}" vs ${file} "${tr}"`);
          else seen.set(en, [file, tr]);
        }
      }
      assert.deepEqual(clash, []);
    });

    test(`${app}: the same English as the web has the web's ${name}`, () => {
      const diff = Object.entries(dictOf(app, code) as Record<string, string>).filter(([en, tr]) => en in web && web[en] !== tr).map(([en, tr]) => `${en}: web "${web[en]}" vs ${app} "${tr}"`);
      assert.deepEqual(diff, []);
    });

    test(`${app}: every busy and error key of Create my server's engine has ${name} (createflow.cjs, cloudcreate.cjs)`, () => {
      const dict = dictOf(app, code) as Record<string, string>;
      const keys = engineKeys() as string[];
      assert.ok(keys.length > 30, `found the engine's keys (${keys.length})`);
      assert.ok(keys.includes('Reading your {provider} account…') && keys.includes('{provider} answered with an error ({status}).'));
      assert.deepEqual(keys.filter((k) => !(k in dict)), []);
    });

    test(`${app}: every key passed to tr() has ${name}`, () => {
      const dict = dictOf(app, code) as Record<string, string>;
      const missing = (keysUsed(app) as { file: string; key: string; interpolated?: boolean }[]).filter((k) => k.interpolated || !(k.key in dict)).map((k) => `${k.file}: ${k.key}`);
      assert.deepEqual(missing, []);
    });
  }

  test(`${app}: every UI text goes through tr() (node scripts/i18n-phone-scan.mjs ${app} lists the rest)`, () => {
    const hits = scanApp(app) as { file: string; line: number; text: string }[];
    assert.deepEqual(hits.map((h) => `${h.file}:${h.line} ${h.text}`), []);
  });
}

// A fallback after ?? / ?: and a done: argument reach the screen too (#1399).
test('the scan finds text in a fallback and in a done: argument', () => {
  const hits = (app: string, src: string) => (scanSource(app, 'x', src) as { text: string }[]).map((h) => h.text);
  assert.deepEqual(hits('ios', 'Label(t.warning ?? "Not on the channel.", systemImage: "x")'), ['Not on the channel.']);
  assert.deepEqual(hits('ios', 'await ask(["now": true], done: "Update started.")'), ['Update started.']);
  assert.deepEqual(hits('android', 'val label = hostName ?: "A computer"'), ['A computer']);
  assert.deepEqual(hits('android', 'ask(body, done = "Saved")'), ['Saved']);
  // Through tr(), empty, or a code: nothing.
  assert.deepEqual(hits('ios', 'let s = name ?? tr("A computer")'), []);
  assert.deepEqual(hits('ios', 'let s = name ?? ""'), []);
  assert.deepEqual(hits('android', 'val id = x ?: "default"'), []);
});

// The iPhone's permission prompts (camera, microphone, Face ID, …) are iOS's own dialogs: their English is
// INFOPLIST_KEY_NS…UsageDescription in ios/project.yml, their translations each target's
// <lang>.lproj/InfoPlist.strings (one per language of shared/i18n/languages.json), which iOS shows in the phone's language.
test('ios: every permission prompt has every language of the list', async () => {
  const { readFileSync } = await import('node:fs');
  const yml = readFileSync(new URL('../ios/project.yml', import.meta.url), 'utf8');
  const targets = yml.slice(yml.indexOf('\ntargets:')).split(/\n  (?=\w+:\n)/).slice(1);
  let seen = 0;
  for (const block of targets) {
    const name = block.slice(0, block.indexOf(':'));
    const keys = [...block.matchAll(/INFOPLIST_KEY_(NS\w+UsageDescription): (.+)/g)].map((m) => m[1]);
    if (!keys.length) continue;
    for (const { code: lang } of LANGS) {
      const file = new URL(`../ios/${name}/${lang}.lproj/InfoPlist.strings`, import.meta.url);
      const have = Object.fromEntries([...readFileSync(file, 'utf8').matchAll(/^"(\w+)" = "((?:[^"\\]|\\.)+)";$/gm)].map((m) => [m[1], m[2]]));
      assert.deepEqual(Object.keys(have).sort(), [...new Set(keys)].sort(), `${name} ${lang}`);
      seen += keys.length;
    }
  }
  assert.ok(seen >= LANGS.length * 7, `found the prompts (${seen})`);
});
