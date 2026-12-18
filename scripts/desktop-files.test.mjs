import { test } from 'node:test';
import assert from 'node:assert/strict';
import { versionOf, newestTag, tagMessage, parseInfo, withBuildLine, feedsFor, uploadOrder, missing, LEGACY_UNTIL, WINDOWS, LINUX, MAC } from './desktop-files.mjs';
import updater from '../electron/updater.cjs';

test('versionOf and newestTag read build tags as numbers', () => {
  assert.equal(versionOf('desktop-v0.5.200'), '0.5.200');
  assert.equal(versionOf('desktop-edge'), null);
  const tags = ['desktop-v0.5.98', 'desktop-v0.5.200', 'desktop-v0.4.215', 'desktop-edge', 'desktop-v0.10.1'];
  assert.equal(newestTag(tags), 'desktop-v0.10.1');
  assert.equal(newestTag(tags, '0.4'), 'desktop-v0.4.215');
  assert.equal(newestTag(tags, '0.5'), 'desktop-v0.5.200');
  assert.equal(newestTag([], '0.5'), null);
});

test('a build tag says its run, fingerprint and macOS files; a build from before says it through its release', () => {
  const message = tagMessage({ shown: '0.5.0 (build 200)', commit: 'abc', run: 123, fingerprint: 'f00', mac: true, branch: 'release/0.4' });
  assert.deepEqual(parseInfo('desktop-v0.5.200', { message }), { tag: 'desktop-v0.5.200', version: '0.5.200', shown: '0.5.0 (build 200)', commit: 'abc', run: 123, fingerprint: 'f00', mac: true, branch: 'release/0.4', release: false });
  assert.equal(parseInfo('desktop-v0.5.200', { message: tagMessage({ shown: 'x', commit: 'a', run: 1, fingerprint: 'f', mac: false }) }).mac, false);
  const release = { name: 'Dreamshift desktop 0.5.0 (build 198)', body: 'Version: 0.5.0\nCommit: def\nFingerprint: `beef`\n', assets: [{ name: 'Taskdesk-arm64.dmg' }] };
  assert.deepEqual(parseInfo('desktop-v0.5.198', { message: '', release }), { tag: 'desktop-v0.5.198', version: '0.5.198', shown: '0.5.0 (build 198)', commit: 'def', run: null, fingerprint: 'beef', mac: true, branch: null, release: true });
  assert.equal(parseInfo('desktop-v0.5.198', {}), null);
});

test('withBuildLine sets the one build line the apps read (electron/updater.cjs pointerTag)', () => {
  const once = withBuildLine('Notes of the beta.\n', 'desktop-v0.5.200');
  assert.equal(once, 'Notes of the beta.\n\n<!-- desktop: desktop-v0.5.200 -->\n');
  const twice = withBuildLine(once, 'desktop-v0.5.201');
  assert.equal(twice.match(/<!-- desktop:/g).length, 1);
  assert.equal(updater.pointerTag({ body: twice }), 'desktop-v0.5.201');
  assert.deepEqual(updater.buildOf({ tag_name: 'v0.5.0-beta.2', prerelease: true, body: twice }), { version: '0.5.201', tag: 'desktop-v0.5.201' });
});

test('feedsFor makes each Mac zip a feed that points into the release it goes to', () => {
  const date = new Date('2026-12-13T12:00:00Z');
  const feeds = feedsFor(['Taskdesk-darwin-arm64.zip', 'Taskdesk-darwin-x64.zip', 'TaskdeskSetup.exe'], { base: 'https://github.com/o/r/releases/download/v0.5.0-beta.2/', version: '0.5.200', date });
  assert.deepEqual(Object.keys(feeds), ['RELEASES-darwin-arm64.json', 'RELEASES-darwin-x64.json']);
  const arm = JSON.parse(feeds['RELEASES-darwin-arm64.json']);
  assert.equal(arm.currentRelease, '0.5.200');
  assert.equal(arm.releases[0].updateTo.url, 'https://github.com/o/r/releases/download/v0.5.0-beta.2/Taskdesk-darwin-arm64.zip');
  assert.deepEqual(Object.keys(feedsFor(['Taskdesk-darwin-universal.zip'], { base: 'b', version: '1.0.0' })), ['RELEASES.json']);
  assert.deepEqual(feedsFor(['TaskdeskSetup.exe'], { base: 'b', version: '1.0.0' }), {});
});

test('uploadOrder: big files first, then the checksums and RELEASES, the macOS feeds last', () => {
  const order = uploadOrder(['RELEASES-darwin-arm64.json', 'RELEASES', 'SHA256SUMS', 'taskdesk-0.5.200-full.nupkg', 'TaskdeskSetup.exe', 'SHA256SUMS.asc', 'Taskdesk-darwin-arm64.zip']);
  assert.deepEqual(order, ['Taskdesk-darwin-arm64.zip', 'TaskdeskSetup.exe', 'taskdesk-0.5.200-full.nupkg', 'SHA256SUMS', 'SHA256SUMS.asc', 'RELEASES', 'RELEASES-darwin-arm64.json']);
});

test('missing names what a build lacks', () => {
  const all = [...WINDOWS, ...LINUX, ...MAC, 'SHA256SUMS', 'taskdesk-0.5.200-full.nupkg'];
  assert.deepEqual(missing(all, { mac: true }), []);
  assert.deepEqual(missing(all.filter((f) => !MAC.includes(f)), { mac: false }), []);
  assert.deepEqual(missing(all.filter((f) => f !== 'Taskdesk-x64.dmg'), { mac: true }), ['Taskdesk-x64.dmg']);
  assert.deepEqual(missing(all.filter((f) => !/nupkg/.test(f)), { mac: false }), ['taskdesk-<version>-full.nupkg']);
});

test('the bridge for apps from before stays at least three months, the same date in the app and here', () => {
  assert.equal(LEGACY_UNTIL, updater.LEGACY_UNTIL);
  assert.ok(LEGACY_UNTIL >= '2027-03-13');
});

test('stale: a rolling release keeps only the new build, and the logins helper zips', async () => {
  const { stale } = await import('./desktop-files.mjs');
  const have = ['Taskdesk-darwin-arm64.zip', 'RELEASES-darwin-arm64.json', 'TaskdeskSetup.exe', 'taskdesk-0.5.199-full.nupkg', 'taskdesk-0.5.200-full.nupkg', 'TaskdeskLogins-abc-darwin-arm64.zip', 'RELEASES.json'];
  const now = new Set(['TaskdeskSetup.exe', 'taskdesk-0.5.200-full.nupkg', 'SHA256SUMS']);
  assert.deepEqual(stale(have, now), ['Taskdesk-darwin-arm64.zip', 'RELEASES-darwin-arm64.json', 'taskdesk-0.5.199-full.nupkg', 'RELEASES.json']);
});
