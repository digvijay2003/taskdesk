// The phone apps' German (ios/Taskdesk/I18n.swift, android/…/I18n.kt): complete, placeholders kept, and the same
// German as the web for the same English (web/i18n/de.ts), so one word reads the same on every device.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DE } from './i18n/de.ts';
// @ts-ignore: plain .mjs script
import { scanApp, keysUsed, dictFiles, german, engineKeys } from '../scripts/i18n-phone-scan.mjs';

const APPS = ['ios', 'android'] as const;
const marks = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join(',');

for (const app of APPS) {
  test(`${app}: German keeps every placeholder of its English key`, () => {
    const bad = Object.entries(german(app) as Record<string, string>).filter(([en, de]) => marks(en) !== marks(de)).map(([en]) => en);
    assert.deepEqual(bad, []);
  });

  test(`${app}: the same key has the same German in every area file`, () => {
    const seen = new Map<string, [string, string]>();
    const clash: string[] = [];
    for (const [file, dict] of Object.entries(dictFiles(app) as Record<string, Record<string, string>>)) {
      for (const [en, de] of Object.entries(dict)) {
        const was = seen.get(en);
        if (was && was[1] !== de) clash.push(`${en}: ${was[0]} "${was[1]}" vs ${file} "${de}"`);
        else seen.set(en, [file, de]);
      }
    }
    assert.deepEqual(clash, []);
  });

  test(`${app}: the same English as the web has the web's German`, () => {
    const diff = Object.entries(german(app) as Record<string, string>).filter(([en, de]) => en in DE && DE[en] !== de).map(([en, de]) => `${en}: web "${DE[en]}" vs ${app} "${de}"`);
    assert.deepEqual(diff, []);
  });

  test(`${app}: every UI text goes through tr() (node scripts/i18n-phone-scan.mjs ${app} lists the rest)`, () => {
    const hits = scanApp(app) as { file: string; line: number; text: string }[];
    assert.deepEqual(hits.map((h) => `${h.file}:${h.line} ${h.text}`), []);
  });

  test(`${app}: every busy and error key of Create my server's engine has German (createflow.cjs, cloudcreate.cjs)`, () => {
    const de = german(app) as Record<string, string>;
    const keys = engineKeys() as string[];
    assert.ok(keys.length > 30, `found the engine's keys (${keys.length})`);
    assert.ok(keys.includes('Reading your {provider} account…') && keys.includes('{provider} answered with an error ({status}).'));
    assert.deepEqual(keys.filter((k) => !(k in de)), []);
  });

  test(`${app}: every key passed to tr() has German`, () => {
    const de = german(app) as Record<string, string>;
    const missing = (keysUsed(app) as { file: string; key: string; interpolated?: boolean }[]).filter((k) => k.interpolated || !(k.key in de)).map((k) => `${k.file}: ${k.key}`);
    assert.deepEqual(missing, []);
  });
}
