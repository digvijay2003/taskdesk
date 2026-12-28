import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  personDownload,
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

test('a queued smoke job keeps the resolved build when beta moves (#2140)', { skip: process.platform === 'win32' }, (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'desktop-pin-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const releases = ['0.4.130', '0.5.163'].map((v) => makeRelease(`desktop-v${v}`, '', [...LINUX_X64, ...MAC_ARM]));
  writeFileSync(join(dir, 'gh'), `#!/bin/sh
case "$1" in
  api) echo '${JSON.stringify(releases)}' ;;
  release) echo "<!-- desktop: $BETA -->" ;;
  *) exit 1 ;;
esac
`, { mode: 0o755 });
  const script = fileURLToPath(new URL('./desktop-smoke.mjs', import.meta.url));
  const resolve = (beta, ...args) => JSON.parse(execFileSync(process.execPath, [script, '--resolve-only', ...args], {
    env: { PATH: dir, BETA: beta }, encoding: 'utf8',
  })).target.tag;
  const tag = resolve('desktop-v0.4.130', '--platform', 'linux', '--arch', 'x64');
  assert.equal(tag, 'desktop-v0.4.130');
  const mac = ['--platform', 'darwin', '--arch', 'arm64'];
  assert.equal(resolve('desktop-v0.5.163', ...mac), 'desktop-v0.5.163');
  assert.equal(resolve('desktop-v0.5.163', ...mac, '--tag', tag), tag);
});

test('releaseArch maps Node arches to release asset names', () => {
  assert.equal(releaseArch('darwin', 'arm64'), 'arm64');
  assert.equal(releaseArch('darwin', 'x64'), 'x64');
  assert.equal(releaseArch('linux', 'x64'), 'x86_64');
  assert.equal(releaseArch('linux', 'arm64'), 'aarch64');
  assert.equal(releaseArch('win32', 'x64'), 'x64');
});

test('parseReleaseInfo parses title version and build', () => {
  const info = parseReleaseInfo(makeRelease('desktop-v0.4.118', 'Dreamshift desktop 0.4.0 (build 118)', MAC_ARM));
  assert.deepEqual(info, {
    tag: 'desktop-v0.4.118',
    technical: '0.4.118',
    version: '0.4.0',
    build: 118,
    label: '0.4.0 (build 118)',
    assets: MAC_ARM,
    kind: 'legacy',
  });

  const legacy = parseReleaseInfo(makeRelease('desktop-v0.3.94', 'Dreamshift desktop 0.3.94', LINUX_X64));
  assert.equal(legacy.version, '0.3.94');
  assert.equal(legacy.build, null);
  assert.equal(legacy.label, '0.3.94');

  // A service release without a build line (from before) is no desktop source; a pre-release desktop-v neither.
  assert.equal(parseReleaseInfo(makeRelease('v0.4.0-beta.1', 'v0.4.0-beta.1', [])), null);
  assert.equal(parseReleaseInfo(makeRelease('desktop-v0.4.119', 'Dreamshift desktop 0.4.0 (build 119)', [], { prerelease: true })), null);
  assert.equal(parseReleaseInfo(makeRelease('desktop-beta', 'Dreamshift desktop beta', [], { body: '<!-- desktop: desktop-v0.4.118 -->' })), null);
});

const mark = (tag) => `Notes.\n\n<!-- desktop: ${tag} -->\n`;

test('parseReleaseInfo reads the new sources: desktop-edge and the v… releases name their build', () => {
  const edge = parseReleaseInfo(makeRelease('desktop-edge', 'Dreamshift edge 0.5.0 (build 210)', MAC_ARM, { prerelease: true, body: mark('desktop-v0.5.210') }));
  assert.deepEqual(edge, { tag: 'desktop-edge', technical: '0.5.210', version: '0.5.0', build: 210, label: '0.5.0 (build 210)', assets: MAC_ARM, kind: 'edge' });
  const beta = parseReleaseInfo(makeRelease('v0.5.0-beta.2', 'v0.5.0-beta.2', [], { prerelease: true, body: mark('desktop-v0.5.205') }));
  assert.equal(beta.kind, 'beta');
  assert.equal(beta.label, '0.5.0 (build 205)');
  const stable = parseReleaseInfo(makeRelease('v0.4.1', 'v0.4.1', [], { body: mark('desktop-v0.4.140') }));
  assert.deepEqual([stable.kind, stable.version, stable.build], ['stable', '0.4.1', 140]);
  assert.equal(parseReleaseInfo(makeRelease('desktop-edge', 'x', [], { prerelease: true })), null);
  assert.equal(parseReleaseInfo(makeRelease('v0.5.0', 'v0.5.0', [], { draft: true, body: mark('desktop-v0.5.1') })), null);
});

test('hasPlatformAssets checks required files per OS and arch', () => {
  const r = makeRelease('desktop-v0.4.118', 'Dreamshift desktop 0.4.0 (build 118)', [...MAC_ARM, ...WIN_X64('0.4.118'), ...LINUX_X64]);
  assert.equal(hasPlatformAssets(r, 'darwin', 'arm64'), true);
  assert.equal(hasPlatformAssets(r, 'darwin', 'x64'), false);
  assert.equal(hasPlatformAssets(r, 'win32', 'x64'), true);
  assert.equal(hasPlatformAssets(r, 'linux', 'x64'), true);
  assert.equal(hasPlatformAssets(r, 'linux', 'arm64'), false);
});

test('selectReleasePair skips releases missing platform assets and picks previous', () => {
  const releases = [
    makeRelease('desktop-v0.4.122', 'Dreamshift desktop 0.4.0 (build 122)', [...WIN_X64('0.4.122'), ...LINUX_X64]),
    makeRelease('desktop-v0.4.118', 'Dreamshift desktop 0.4.0 (build 118)', [...MAC_ARM, ...WIN_X64('0.4.118'), ...LINUX_X64]),
    makeRelease('desktop-v0.4.112', 'Dreamshift desktop 0.4.0 (build 112)', [...MAC_ARM, ...WIN_X64('0.4.112'), ...LINUX_X64]),
    makeRelease('desktop-v0.4.120', 'Dreamshift desktop 0.4.0 (build 120)', [...MAC_ARM], { draft: true }),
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

test('selectReleasePair takes each channel from its new release and the build before from the channel first', () => {
  const all = (v) => [...MAC_ARM, ...WIN_X64(v), ...LINUX_X64];
  const releases = [
    makeRelease('desktop-edge', 'Dreamshift edge 0.5.0 (build 212)', all('0.5.212'), { prerelease: true, body: mark('desktop-v0.5.212') }),
    makeRelease('v0.5.0-beta.3', 'v0.5.0-beta.3', all('0.5.208'), { prerelease: true, body: mark('desktop-v0.5.208') }),
    makeRelease('v0.5.0-beta.2', 'v0.5.0-beta.2', all('0.5.204'), { prerelease: true, body: mark('desktop-v0.5.204') }),
    makeRelease('v0.4.1', 'v0.4.1', all('0.4.140'), { body: mark('desktop-v0.4.140') }),
    makeRelease('desktop-v0.5.206', 'Dreamshift desktop bridge (0.5.206)', all('0.5.206')),
    makeRelease('desktop-v0.4.130', 'Dreamshift desktop 0.4.0 (build 130)', all('0.4.130')),
    makeRelease('v0.4.0', 'v0.4.0', []),
  ];
  const pick = (channel, extra = {}) => {
    const { target, previous } = selectReleasePair(releases, { platform: 'win32', arch: 'x64', channel, ...extra });
    return [target.tag, previous?.tag ?? null];
  };
  // edge: the rolling release; before it the newest older one of any kind (here the bridge from before).
  assert.deepEqual(pick('edge'), ['desktop-edge', 'v0.5.0-beta.3']);
  // beta: the newest beta or stable; before it the channel's own (beta.2), not the bridge in between.
  assert.deepEqual(pick('beta'), ['v0.5.0-beta.3', 'v0.5.0-beta.2']);
  // stable: the newest vX.Y.Z naming a build; no older stable, so one from before.
  assert.deepEqual(pick('stable'), ['v0.4.1', 'desktop-v0.4.130']);
  // An explicit build without a release of its own: the release that carries it.
  assert.deepEqual(pick('beta', { targetTag: 'desktop-v0.5.204' }), ['v0.5.0-beta.2', 'v0.4.1']);
  assert.deepEqual(pick('beta', { targetTag: 'v0.4.1' }), ['v0.4.1', 'desktop-v0.4.130']);
  // The same build also on a release from before (the bridge): never its own "previous".
  const twin = [...releases, makeRelease('desktop-v0.5.212', 'Dreamshift desktop bridge (0.5.212)', all('0.5.212'))];
  const e = selectReleasePair(twin, { platform: 'linux', arch: 'x64', channel: 'edge' });
  assert.deepEqual([e.target.tag, e.previous.tag], ['desktop-edge', 'v0.5.0-beta.3']);
});

test('selectReleasePair before the first new release: the old pointer, for edge the newest desktop-v', () => {
  const old = [
    makeRelease('desktop-v0.5.199', 'Dreamshift desktop 0.5.0 (build 199)', LINUX_X64),
    makeRelease('desktop-v0.5.163', 'Dreamshift desktop 0.5.0 (build 163)', LINUX_X64),
    makeRelease('desktop-v0.5.158', 'Dreamshift desktop 0.5.0 (build 158)', LINUX_X64),
    makeRelease('v0.5.0-beta.1', 'v0.5.0-beta.1', ['chrome-extension-1.2.0.zip'], { prerelease: true }),
  ];
  const edge = selectReleasePair(old, { platform: 'linux', arch: 'x64', channel: 'edge' });
  assert.deepEqual([edge.target.tag, edge.previous.tag], ['desktop-v0.5.199', 'desktop-v0.5.163']);
  const beta = selectReleasePair(old, { platform: 'linux', arch: 'x64', channel: 'beta', pointerTag: 'desktop-v0.5.163' });
  assert.deepEqual([beta.target.tag, beta.previous.tag], ['desktop-v0.5.163', 'desktop-v0.5.158']);
  assert.throws(() => selectReleasePair(old, { platform: 'linux', arch: 'x64', channel: 'stable' }), /No stable build/);
});

test('parseSmokeOutput and verifySmokeResult handle both legacy and versioned smoke lines', () => {
  const legacy = parseSmokeOutput('noise\n[smoke] ok: linux, 0.4.118, page drawn (1420 chars, service, "Dreamshift")\n');
  assert.deepEqual(legacy, {
    platform: 'linux',
    technical: '0.4.118',
    chars: 1420,
    mode: 'service',
    title: 'Dreamshift',
    shown: null,
  });
  assert.deepEqual(verifySmokeResult(legacy, { platform: 'linux', technical: '0.4.118', label: '0.4.0 (build 118)' }), []);

  const versioned = parseSmokeOutput('[smoke] ok: darwin, 0.4.118, page drawn (980 chars, service, "Dreamshift"), version "0.4.0 (build 118)"');
  assert.equal(versioned.shown, '0.4.0 (build 118)');
  assert.deepEqual(verifySmokeResult(versioned, { platform: 'darwin', technical: '0.4.118', label: '0.4.0 (build 118)' }), []);

  const badVersion = verifySmokeResult(versioned, { platform: 'darwin', technical: '0.4.118', label: '0.4.0 (build 999)' });
  assert.equal(badVersion.length, 1);
  assert.match(badVersion[0], /shown version/);

  const startPage = parseSmokeOutput('[smoke] ok: win32, 0.4.118, page drawn (200 chars, start page, "Dreamshift")');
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

test('a bridge release is its own kind: its app follows the v… releases', async () => {
  const { parseReleaseInfo } = await import('./desktop-smoke-lib.mjs');
  const bridge = parseReleaseInfo({ tag_name: 'desktop-v0.5.230', name: 'Dreamshift desktop bridge (0.5.230)', body: 'For apps from before.\n\n<!-- bridge -->\n', assets: [] });
  assert.equal(bridge.kind, 'bridge');
  // Its title names no shown version, so the app's "0.5.0 (build 230)" is not compared against it.
  assert.equal(bridge.label, null);
  const { verifySmokeResult } = await import('./desktop-smoke-lib.mjs');
  const shown = { platform: 'linux', technical: '0.5.230', chars: 10, mode: 'service', title: 'Dreamshift', shown: '0.5.0 (build 230)' };
  assert.deepEqual(verifySmokeResult(shown, { platform: 'linux', technical: bridge.technical, label: bridge.label }), []);
  assert.equal(parseReleaseInfo({ tag_name: 'desktop-v0.5.198', name: 'Dreamshift desktop 0.5.0 (build 198)', body: 'Notes', assets: [] }).kind, 'legacy');
});

test('personDownload: the Dreamshift-named download the website links, next to the name the updaters use', () => {
  assert.deepEqual(personDownload('win32', 'x64'), { old: 'TaskdeskSetup.exe', name: 'DreamshiftSetup.exe' });
  assert.deepEqual(personDownload('linux', 'x64'), { old: 'Taskdesk-x86_64.AppImage', name: 'Dreamshift-x86_64.AppImage' });
  assert.deepEqual(personDownload('linux', 'arm64'), { old: 'Taskdesk-aarch64.AppImage', name: 'Dreamshift-aarch64.AppImage' });
  assert.deepEqual(personDownload('darwin', 'arm64'), { old: 'Taskdesk-arm64.dmg', name: 'Dreamshift-arm64.dmg' });
  assert.deepEqual(personDownload('darwin', 'x64'), { old: 'Taskdesk-x64.dmg', name: 'Dreamshift-x64.dmg' });
  assert.equal(personDownload('freebsd', 'x64'), null);
});
