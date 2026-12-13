import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const cs = await import('./chromestore.ts');

const xml = (v: string) =>
  `<?xml version="1.0" encoding="UTF-8"?><gupdate xmlns="http://www.google.com/update2/response" protocol="2.0"><app appid="${'a'.repeat(32)}" status="ok"><updatecheck codebase="https://example.com/x.crx" status="ok" version="${v}"/></app></gupdate>`;
const fakeFetch = (body: string, ok = true) => (async () => ({ ok, text: async () => body })) as unknown as typeof fetch;
const ID = 'a'.repeat(32);

test.beforeEach(() => {
  delete process.env.TASKDESK_CHROME_STORE_VERSION;
  cs._resetStoreVersion();
});

test('cmpVersion and parseUpdateCheck', () => {
  assert.equal(cs.cmpVersion('1.2.0', '1.1.1'), 1);
  assert.equal(cs.cmpVersion('1.10', '1.9.9'), 1);
  assert.equal(cs.cmpVersion('1.2', '1.2.0'), 0);
  assert.equal(cs.cmpVersion('1.1.1', '1.2.0'), -1);
  assert.equal(cs.parseUpdateCheck(xml('1.2.0')), '1.2.0');
  assert.equal(cs.parseUpdateCheck('<gupdate><app status="error-unknownApplication"/></gupdate>'), null);
});

test('a gated feature stays off until the store has its version, unless the connected extension has it', async () => {
  assert.equal(await cs.refreshStoreVersion(ID, 1_000, fakeFetch(xml('1.1.1'))), '1.1.1');
  assert.equal(cs.extFeatureOn('relayV2'), false);
  assert.equal(cs.extFeatureOn('relayV2', '1.1.1'), false);
  assert.equal(cs.extFeatureOn('relayV2', '1.2.0'), true); // a developer install, or an update that came early
  assert.match(cs.notInStoreText('relayV2'), /needs Taskdesk for Chrome 1\.2\.0.*still has 1\.1\.1/);
  // Within 6 hours the answer is reused; after that the store is asked again.
  assert.equal(await cs.refreshStoreVersion(ID, 2_000, fakeFetch(xml('1.2.0'))), '1.1.1');
  assert.equal(await cs.refreshStoreVersion(ID, 1_000 + 6 * 3600_000, fakeFetch(xml('1.2.0'))), '1.2.0');
  assert.equal(cs.extFeatureOn('relayV2'), true);
});

test('offline or a bad answer keeps the baseline; the env override wins and skips the check', async () => {
  const boom = (async () => { throw new Error('offline'); }) as unknown as typeof fetch;
  assert.equal(await cs.refreshStoreVersion(ID, 1_000, boom), cs.STORE_BASELINE);
  cs._resetStoreVersion();
  assert.equal(await cs.refreshStoreVersion(ID, 1_000, fakeFetch(xml('0.9.0'))), cs.STORE_BASELINE); // never older
  process.env.TASKDESK_CHROME_STORE_VERSION = '1.2.0';
  let asked = false;
  await cs.refreshStoreVersion(ID, 1_000, (async () => { asked = true; return { ok: true, text: async () => '' }; }) as unknown as typeof fetch);
  assert.equal(asked, false);
  assert.equal(cs.extFeatureOn('relayV2'), true);
});

test('the extension in the repo has every gated feature, and the baseline is a released tag', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '../chrome-extension/extension/manifest.json'), 'utf8')) as { version: string };
  for (const [f, need] of Object.entries(cs.EXT_NEEDS)) assert.ok(cs.cmpVersion(manifest.version, need) >= 0, `${f} needs ${need}, manifest has ${manifest.version}`);
  assert.ok(cs.cmpVersion(manifest.version, cs.STORE_BASELINE) >= 0);
});
