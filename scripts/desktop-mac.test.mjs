// The pure parts of the macOS app build (scripts/desktop-mac.mjs). The build itself needs a Mac (lipo, ditto, plutil).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { APP_ID, helperId, helperName, helperPlistEdits, infoPlistEdits, localizedNames, isMachO, mergePlan, outName, cpusOf, hostArch, ARCHS, LOGINS_BUNDLE, LOGINS_ID, loginsInfoPlist } from './desktop-mac.mjs';

const buf = (n) => {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
};

test('isMachO: thin and fat Mach-O in either byte order; not scripts or short files', () => {
  for (const n of [0xfeedfacf, 0xcffaedfe, 0xfeedface, 0xcefaedfe, 0xcafebabe, 0xbebafeca]) assert.equal(isMachO(buf(n)), true, n.toString(16));
  assert.equal(isMachO(Buffer.from('#!/b')), false);
  assert.equal(isMachO(Buffer.from([0xfe, 0xed])), false);
  assert.equal(isMachO(null), false);
});

test('mergePlan: equal files stay, two Mach-O files are joined, x64-only entries are added once', () => {
  const f = (hash, macho = false) => ({ kind: 'file', hash, macho });
  const arm = {
    'Contents/Info.plist': f('p'),
    'Contents/MacOS/Electron': f('a1', true),
    'Contents/Frameworks/E.framework/E': f('a2', true),
    'Contents/Resources/only-arm.txt': f('x'),
    'Contents/Frameworks/E.framework/Current': { kind: 'link', target: 'Versions/A' },
  };
  const x64 = {
    'Contents/Info.plist': f('p'),
    'Contents/MacOS/Electron': f('b1', true),
    'Contents/Frameworks/E.framework/E': f('b2', true),
    'Contents/Frameworks/E.framework/Current': { kind: 'link', target: 'Versions/A' },
    'Contents/Resources/x64': { kind: 'dir' },
    'Contents/Resources/x64/a.bin': f('z'),
    'Contents/Resources/x64/b.bin': f('y'),
    'Contents/Resources/only-x64.txt': f('w'),
  };
  assert.deepEqual(mergePlan(arm, x64), {
    lipo: ['Contents/Frameworks/E.framework/E', 'Contents/MacOS/Electron'],
    add: ['Contents/Resources/only-x64.txt', 'Contents/Resources/x64'],
    conflicts: [],
  });
});

test('mergePlan: differing plain files, links or kinds are conflicts', () => {
  const arm = { a: { kind: 'file', hash: '1', macho: false }, l: { kind: 'link', target: 'x' }, k: { kind: 'dir' }, m: { kind: 'file', hash: '1', macho: true } };
  const x64 = { a: { kind: 'file', hash: '2', macho: false }, l: { kind: 'link', target: 'y' }, k: { kind: 'file', hash: '1' }, m: { kind: 'file', hash: '2', macho: false } };
  assert.deepEqual(mergePlan(arm, x64).conflicts, ['a', 'k', 'l', 'm']);
});

test('helperName and helperId: Electron Helper apps become Taskdesk Helper apps', () => {
  assert.equal(helperName('Electron Helper.app'), 'Taskdesk Helper.app');
  assert.equal(helperName('Electron Helper (GPU).app'), 'Taskdesk Helper (GPU).app');
  assert.equal(helperName('Electron Helper (Renderer)'), 'Taskdesk Helper (Renderer)');
  assert.equal(helperName('Electron Framework.framework'), null);
  assert.equal(helperName('Squirrel.framework'), null);
  assert.equal(helperId('Taskdesk Helper.app'), `${APP_ID}.helper`);
  assert.equal(helperId('Taskdesk Helper (GPU).app'), `${APP_ID}.helper.GPU`);
  assert.equal(helperId('Taskdesk Helper (Plugin).app'), `${APP_ID}.helper.Plugin`);
  assert.equal(helperId('Taskdesk Helper (Renderer).app'), `${APP_ID}.helper.Renderer`);
});

test('infoPlistEdits: the main executable is Taskdesk (the release checks it with lipo), id, version, links, usage texts', () => {
  const e = Object.fromEntries(infoPlistEdits('1.2.3').map(([k, t, v]) => [k, { t, v }]));
  assert.equal(e.CFBundleExecutable.v, 'Taskdesk');
  assert.equal(e.CFBundleIdentifier.v, 'dev.taskdesk.app');
  assert.equal(e.CFBundleShortVersionString.v, '1.2.3');
  assert.equal(e.CFBundleVersion.v, '1.2.3');
  assert.equal(e.CFBundleIconFile.v, 'Taskdesk.icns');
  assert.deepEqual(JSON.parse(e.CFBundleURLTypes.v), [{ CFBundleURLName: 'Taskdesk', CFBundleURLSchemes: ['taskdesk', 'dreamshift'] }]);
  assert.equal(e.CFBundleURLTypes.t, 'json');
  assert.ok(e.NSMicrophoneUsageDescription.v.length > 10);
  assert.ok(e.NSAppleEventsUsageDescription.v.length > 10);
  // The local network alert says why (#1283).
  assert.match(e.NSLocalNetworkUsageDescription.v, /local network/);
  for (const [, t] of infoPlistEdits('1.2.3')) assert.ok(['string', 'json', 'bool'].includes(t));
  // Shown as Dreamshift; CFBundleName stays Taskdesk: Electron finds its helpers by it (unlocalized).
  assert.equal(e.CFBundleName.v, 'Taskdesk');
  assert.equal(e.CFBundleDisplayName.v, 'Dreamshift');
  assert.equal(e.LSHasLocalizedDisplayName.v, 'YES');
  assert.equal(localizedNames(), '"CFBundleName" = "Dreamshift";\n"CFBundleDisplayName" = "Dreamshift";\n');
});

test('helperPlistEdits: each helper is named after its bundle', () => {
  const e = Object.fromEntries(helperPlistEdits('Taskdesk Helper (GPU).app', '1.2.3').map(([k, , v]) => [k, v]));
  assert.equal(e.CFBundleExecutable, 'Taskdesk Helper (GPU)');
  assert.equal(e.CFBundleName, 'Taskdesk Helper (GPU)');
  assert.equal(e.CFBundleIdentifier, 'dev.taskdesk.app.helper.GPU');
  assert.equal(e.CFBundleShortVersionString, '1.2.3');
});

test('outName: the app sits at depth 2 of the output, not under a folder named mac (scripts/mac-sign.mjs finds it)', () => {
  assert.deepEqual(ARCHS.map(outName), ['Taskdesk-darwin-arm64', 'Taskdesk-darwin-x64', 'Taskdesk-darwin-universal']);
  for (const a of ARCHS) assert.notEqual(outName(a), 'mac');
  assert.throws(() => outName('ppc'), /Unknown Mac architecture/);
});

test('cpusOf: one arch builds only that arch, universal both (arm64 first: it is the lipo base)', () => {
  assert.deepEqual(cpusOf('arm64'), ['arm64']);
  assert.deepEqual(cpusOf('x64'), ['x64']);
  assert.deepEqual(cpusOf('universal'), ['arm64', 'x64']);
});

test('hostArch: this Mac\'s own CPU', () => {
  assert.equal(hostArch('arm64'), 'arm64');
  assert.equal(hostArch('x64'), 'x64');
});

test('the logins helper bundle: its own id, its executable, no Dock icon', () => {
  assert.equal(LOGINS_BUNDLE, 'TaskdeskLogins.app');
  const p = loginsInfoPlist('1.2.3');
  assert.match(p, new RegExp(`<key>CFBundleIdentifier</key><string>${LOGINS_ID.replace(/\./g, '\\.')}</string>`));
  assert.match(p, /<key>CFBundleExecutable<\/key><string>taskdesk-logins<\/string>/);
  assert.match(p, /<key>LSUIElement<\/key><true\/>/);
  assert.match(loginsInfoPlist('1.2.3<x>'), /<string>1\.2\.3x<\/string>/);
});
