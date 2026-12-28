// chromeinstalled.ts: where "Google Chrome is installed" looks, per platform. The lookups are injected, so the test
// needs no Chrome on the machine it runs on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromeInstalled } from './chromeinstalled.ts';

const has = (...files: string[]) => (f: string) => files.includes(f);

test('Chrome is found on Mac, Windows and Linux (packages, snap, flatpak, PATH), Chromium never', () => {
  const mac = { platform: 'darwin' as const, home: '/Users/alice' };
  assert.equal(chromeInstalled({ ...mac, exists: has('/Users/alice/Applications/Google Chrome.app') }), true);
  assert.equal(chromeInstalled({ ...mac, exists: has('/usr/bin/google-chrome') }), false);
  const win = { platform: 'win32' as const, env: { ProgramFiles: 'C:\\Program Files', 'ProgramFiles(x86)': 'C:\\Program Files (x86)', LOCALAPPDATA: 'C:\\Users\\alice\\AppData\\Local' } };
  for (const dir of Object.values(win.env)) assert.equal(chromeInstalled({ ...win, exists: has(`${dir}\\Google\\Chrome\\Application\\chrome.exe`) }), true, dir);
  assert.equal(chromeInstalled({ ...win, exists: has('/Applications/Google Chrome.app') }), false);
  const linux = { platform: 'linux' as const, home: '/home/alice', env: { PATH: '/usr/bin:/snap/bin:/opt/tools' } };
  for (const bin of ['/usr/bin/google-chrome-stable', '/opt/google/chrome/chrome', '/snap/bin/google-chrome', '/var/lib/flatpak/exports/bin/com.google.Chrome', '/home/alice/.local/share/flatpak/exports/bin/com.google.Chrome', '/opt/tools/google-chrome'])
    assert.equal(chromeInstalled({ ...linux, exists: has(bin) }), true, bin);
  assert.equal(chromeInstalled({ ...linux, exists: has('/usr/bin/chromium', '/snap/bin/chromium', '/var/lib/flatpak/exports/bin/org.chromium.Chromium') }), false);
});
