import assert from 'node:assert/strict';
import test from 'node:test';
import {
  compareVersions,
  hasPlatformAssets,
  parsePointerTag,
  parseReleaseInfo,
  parseSmokeOutput,
  parseVersionTuple,
  releaseArch,
  selectReleasePair,
  verifyPackageVersion,
  verifySmokeResult,
} from './desktop-smoke-lib.mjs';

const makeRelease = (tag, name, assets, extra = {}) => ({
  tag_name: tag,
  name,
  draft: false,
  prerelease: false,
  assets: assets.map((n) => ({ name: n })),
  ...extra,
});

const MAC_ARM = ['Taskdesk-arm64.dmg', 'Taskdesk-darwin-arm64.zip', 'RELEASES-darwin-arm64.json'];
const WIN_X64 = (v) => ['TaskdeskSetup.exe', 'RELEASES', `taskdesk-${v}-full.nupkg`];
const LINUX_X64 = ['Taskdesk-x86_64.AppImage', 'SHA256SUMS'];

test('parseVersionTuple and compareVersions order numerically', () => {
  assert.deepEqual(parseVersionTuple('0.4.118'), [0, 4, 118]);
  assert.equal(parseVersionTuple('0.4.118-beta.1'), null);
  assert.ok(compareVersions('0.4.99', '0.4.100') < 0);
  assert.ok(compareVersions('0.4.118', '0.4.118') === 0);
  assert.ok(compareVersions('0.5.1', '0.4.999') > 0);
});

test('parsePointerTag extracts desktop-vX.Y.Z comment', () => {
  assert.equal(parsePointerTag('Notes\n\n<!-- desktop: desktop-v0.4.118 -->\n'), 'desktop-v0.4.118');
  assert.equal(parsePointerTag('No marker here'), null);
});

test('releaseArch maps Node arches to release asset names', () => {
  assert.equal(releaseArch('darwin', 'arm64'), 'arm64');
  assert.equal(releaseArch('darwin', 'x64'), 'x64');
  assert.equal(releaseArch('linux', 'x64'), 'x86_64');
  assert.equal(releaseArch('linux', 'arm64'), 'aarch64');
  assert.equal(releaseArch('win32', 'x64'), 'x64');
});

test('parseReleaseInfo parses title version and build', () => {
  const info = parseReleaseInfo(makeRelease('desktop-v0.4.118', 'Taskdesk desktop 0.4.0 (build 118)', MAC_ARM));
  assert.deepEqual(info, {
    tag: 'desktop-v0.4.118',
    technical: '0.4.118',
    version: '0.4.0',
    build: 118,
    label: '0.4.0 (build 118)',
    assets: MAC_ARM,
  });

  const legacy = parseReleaseInfo(makeRelease('desktop-v0.3.94', 'Taskdesk desktop 0.3.94', LINUX_X64));
  assert.equal(legacy.version, '0.3.94');
  assert.equal(legacy.build, null);
  assert.equal(legacy.label, '0.3.94');

  assert.equal(parseReleaseInfo(makeRelease('v0.4.0-beta.1', 'v0.4.0-beta.1', [])), null);
});

test('hasPlatformAssets checks required files per OS and arch', () => {
  const r = makeRelease('desktop-v0.4.118', 'Taskdesk desktop 0.4.0 (build 118)', [...MAC_ARM, ...WIN_X64('0.4.118'), ...LINUX_X64]);
  assert.equal(hasPlatformAssets(r, 'darwin', 'arm64'), true);
  assert.equal(hasPlatformAssets(r, 'darwin', 'x64'), false);
  assert.equal(hasPlatformAssets(r, 'win32', 'x64'), true);
  assert.equal(hasPlatformAssets(r, 'linux', 'x64'), true);
  assert.equal(hasPlatformAssets(r, 'linux', 'arm64'), false);
});

test('selectReleasePair skips releases missing platform assets and picks previous', () => {
  const releases = [
    makeRelease('desktop-v0.4.122', 'Taskdesk desktop 0.4.0 (build 122)', [...WIN_X64('0.4.122'), ...LINUX_X64]),
    makeRelease('desktop-v0.4.118', 'Taskdesk desktop 0.4.0 (build 118)', [...MAC_ARM, ...WIN_X64('0.4.118'), ...LINUX_X64]),
    makeRelease('desktop-v0.4.112', 'Taskdesk desktop 0.4.0 (build 112)', [...MAC_ARM, ...WIN_X64('0.4.112'), ...LINUX_X64]),
    makeRelease('desktop-v0.4.120', 'Taskdesk desktop 0.4.0 (build 120)', [...MAC_ARM], { draft: true }),
    makeRelease('v0.4.0-beta.1', 'v0.4.0-beta.1', [], { prerelease: true }),
  ];

  // On edge for macOS arm64, 0.4.122 lacks Mac assets so 0.4.118 is target and 0.4.112 is previous.
  const macEdge = selectReleasePair(releases, { platform: 'darwin', arch: 'arm64', channel: 'edge' });
  assert.equal(macEdge.target.tag, 'desktop-v0.4.118');
  assert.equal(macEdge.previous.tag, 'desktop-v0.4.112');

  // On edge for Windows, 0.4.122 has Windows assets so 0.4.122 is target and 0.4.118 is previous.
  const winEdge = selectReleasePair(releases, { platform: 'win32', arch: 'x64', channel: 'edge' });
  assert.equal(winEdge.target.tag, 'desktop-v0.4.122');
  assert.equal(winEdge.previous.tag, 'desktop-v0.4.118');

  // On beta pointing to 0.4.118 for Linux, target is 0.4.118 and previous is 0.4.112 (not 0.4.122).
  const linuxBeta = selectReleasePair(releases, { platform: 'linux', arch: 'x64', channel: 'beta', pointerTag: 'desktop-v0.4.118' });
  assert.equal(linuxBeta.target.tag, 'desktop-v0.4.118');
  assert.equal(linuxBeta.previous.tag, 'desktop-v0.4.112');

  // Explicit target without platform assets throws.
  assert.throws(
    () => selectReleasePair(releases, { platform: 'darwin', arch: 'arm64', targetTag: 'desktop-v0.4.122' }),
    /has no darwin\/arm64 assets/,
  );
});

test('parseSmokeOutput and verifySmokeResult handle both legacy and versioned smoke lines', () => {
  const legacy = parseSmokeOutput('noise\n[smoke] ok: linux, 0.4.118, page drawn (1420 chars, service, "Taskdesk")\n');
  assert.deepEqual(legacy, {
    platform: 'linux',
    technical: '0.4.118',
    chars: 1420,
    mode: 'service',
    title: 'Taskdesk',
    shown: null,
  });
  assert.deepEqual(verifySmokeResult(legacy, { platform: 'linux', technical: '0.4.118', label: '0.4.0 (build 118)' }), []);

  const versioned = parseSmokeOutput('[smoke] ok: darwin, 0.4.118, page drawn (980 chars, service, "Taskdesk"), version "0.4.0 (build 118)"');
  assert.equal(versioned.shown, '0.4.0 (build 118)');
  assert.deepEqual(verifySmokeResult(versioned, { platform: 'darwin', technical: '0.4.118', label: '0.4.0 (build 118)' }), []);

  const badVersion = verifySmokeResult(versioned, { platform: 'darwin', technical: '0.4.118', label: '0.4.0 (build 999)' });
  assert.equal(badVersion.length, 1);
  assert.match(badVersion[0], /shown version/);

  const startPage = parseSmokeOutput('[smoke] ok: win32, 0.4.118, page drawn (200 chars, start page, "Taskdesk")');
  const badMode = verifySmokeResult(startPage, { platform: 'win32', technical: '0.4.118', label: '0.4.0 (build 118)' });
  assert.equal(badMode.length, 1);
  assert.match(badMode[0], /expected service page/);
});

test('verifyPackageVersion validates technical version and taskdesk metadata', () => {
  assert.deepEqual(
    verifyPackageVersion({ version: '0.4.118', taskdesk: { version: '0.4.0', build: 118 } }, { technical: '0.4.118', version: '0.4.0', build: 118 }),
    [],
  );
  const errs = verifyPackageVersion({ version: '0.4.117', taskdesk: { version: '0.3.3', build: 117 } }, { technical: '0.4.118', version: '0.4.0', build: 118 });
  assert.equal(errs.length, 3);
});
