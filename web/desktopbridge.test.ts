import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { aliasDesktopBridge } from './desktopbridge.ts';

test('a desktop app from before the rename (only taskdeskApp) still reaches the page as dreamshiftApp', () => {
  const calls = { appVersion: () => '0.5.0' };
  const old: { dreamshiftApp?: unknown; taskdeskApp?: unknown } = { taskdeskApp: calls };
  aliasDesktopBridge(old);
  assert.equal(old.dreamshiftApp, calls);
  const now = { dreamshiftApp: { a: 1 }, taskdeskApp: { b: 2 } };
  aliasDesktopBridge(now);
  assert.deepEqual(now.dreamshiftApp, { a: 1 }, 'the new name wins');
  const browser: { dreamshiftApp?: unknown } = {};
  aliasDesktopBridge(browser);
  assert.equal(browser.dreamshiftApp, undefined, 'a plain browser has neither');
});

test('every page entry imports the alias first, and the page reads only the new name', () => {
  for (const entry of ['main.tsx', 'where.tsx', 'demo.tsx']) {
    const src = fs.readFileSync(new URL(entry, import.meta.url), 'utf8');
    const first = src.split('\n').find((l) => l.startsWith('import '));
    assert.equal(first, "import './desktopbridge.ts';", entry);
  }
  for (const f of fs.readdirSync(new URL('.', import.meta.url))) {
    if (!/\.tsx?$/.test(f) || f.startsWith('desktopbridge')) continue;
    assert.doesNotMatch(fs.readFileSync(new URL(f, import.meta.url), 'utf8'), /\btaskdeskApp\b/, f);
  }
});
