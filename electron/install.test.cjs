const test = require('node:test');
const assert = require('node:assert/strict');
const i = require('./install.cjs');

const base = { mac: true, bundle: '/x/service', packaged: true, smoke: false, inApplications: false, declined: false };

test('offered only to a packaged Mac app outside Applications, never in the smoke test', () => {
  assert.equal(i.shouldOffer(base), true);
  assert.equal(i.shouldOffer({ ...base, inApplications: true }), false, 'dragged by hand: never seen');
  assert.equal(i.shouldOffer({ ...base, smoke: true }), false);
  assert.equal(i.shouldOffer({ ...base, packaged: false }), false);
  assert.equal(i.shouldOffer({ ...base, mac: false }), false);
  assert.equal(i.shouldOffer({ ...base, bundle: null }), false);
  assert.equal(i.shouldOffer({ ...base, declined: true }), false);
});

test('bundle of the executable', () => {
  assert.equal(i.bundleOf('/Volumes/Taskdesk/Taskdesk.app/Contents/MacOS/Taskdesk'), '/Volumes/Taskdesk/Taskdesk.app');
  assert.equal(i.bundleOf('/usr/bin/node'), null);
});

const INFO = [
  'framework       : 671',
  'driver          : 10.5v671',
  '================================================',
  'image-path      : /Users/alice/Downloads/Taskdesk-arm64.dmg',
  'image-type      : read-only disk image',
  'process ID      : 412',
  '/dev/disk4\tGUID_partition_scheme\t',
  '/dev/disk4s1\tApple_HFS\t/Volumes/Taskdesk',
  '================================================',
  'image-path      : /Users/alice/Downloads/Other.dmg',
  '/dev/disk5          \tGUID_partition_scheme          \t',
  '/dev/disk5s1        \tApple_HFS                      \t/Volumes/Other Thing',
].join('\n');

test('hdiutil info: images and their mount points', () => {
  assert.deepEqual(i.parseHdiutilInfo(INFO), [
    { image: '/Users/alice/Downloads/Taskdesk-arm64.dmg', mounts: ['/Volumes/Taskdesk'] },
    { image: '/Users/alice/Downloads/Other.dmg', mounts: ['/Volumes/Other Thing'] },
  ]);
  assert.deepEqual(i.parseHdiutilInfo(''), []);
});

test('the volume to eject: the image the app ran from, never anything else', () => {
  const images = i.parseHdiutilInfo(INFO);
  assert.equal(i.volumeToEject({ bundle: '/Volumes/Taskdesk/Taskdesk.app', images }), '/Volumes/Taskdesk');
  const second = [...images, { image: '/Users/alice/Downloads/Taskdesk (1).dmg', mounts: ['/Volumes/Taskdesk 1'] }];
  assert.equal(i.volumeToEject({ bundle: '/Volumes/Taskdesk 1/Taskdesk.app', images: second }), '/Volumes/Taskdesk 1');
  assert.equal(i.volumeToEject({ bundle: '/Volumes/Taskdesk/Taskdesk.app' }), null, 'not a mounted image: keep');
  assert.equal(i.volumeToEject({ bundle: '/Volumes/Backup/Taskdesk.app', images }), null, 'external disk: never ejected');
  assert.equal(i.volumeToEject({ bundle: '/Volumes/Other Thing/Taskdesk.app', images }), null, 'another image: never ejected');
  assert.equal(i.volumeToEject({ bundle: '/Users/alice/Downloads/Taskdesk.app' }), null, 'Downloads: nothing to eject');
  const translocated = '/private/var/folders/xy/T/AppTranslocation/1234-ABCD/d/Taskdesk.app';
  assert.equal(i.volumeToEject({ bundle: translocated, images, hasApp: (m) => m === '/Volumes/Taskdesk' }), '/Volumes/Taskdesk');
  assert.equal(i.volumeToEject({ bundle: translocated, images, hasApp: () => false }), null);
  const two = [...images, { image: '/Users/alice/Taskdesk-x64 (1).dmg', mounts: ['/Volumes/Taskdesk 1'] }];
  assert.equal(i.volumeToEject({ bundle: translocated, images: two, hasApp: () => true }), null, 'two candidates: eject none');
});

test('the volume to eject: an image downloaded under the name Dreamshift is ours too (#5182)', () => {
  const images = [{ image: '/Users/alice/Downloads/Dreamshift-arm64.dmg', mounts: ['/Volumes/Dreamshift'] }];
  assert.equal(i.volumeToEject({ bundle: '/Volumes/Dreamshift/Taskdesk.app', images }), '/Volumes/Dreamshift');
  const again = [{ image: '/Users/alice/Downloads/Dreamshift-x64 (1).dmg', mounts: ['/Volumes/Dreamshift 1'] }];
  assert.equal(i.volumeToEject({ bundle: '/Volumes/Dreamshift 1/Taskdesk.app', images: again }), '/Volumes/Dreamshift 1');
  const other = [{ image: '/Users/alice/Downloads/DreamshiftNotes.dmg', mounts: ['/Volumes/Dreamshift'] }];
  assert.equal(i.volumeToEject({ bundle: '/Volumes/Dreamshift/Taskdesk.app', images: other }), null, 'another app\'s image: never ejected');
});

test('safe volume paths only', () => {
  assert.equal(i.safeVolume('/Volumes/Taskdesk'), '/Volumes/Taskdesk');
  for (const bad of ['/', '/Volumes', '/Volumes/', '/Volumes/a/b', '/Volumes/..', '/Users/x', 7, null]) assert.equal(i.safeVolume(bad), null, String(bad));
});

test('conflict: a running Dreamshift is asked about, an old copy is replaced', () => {
  assert.equal(i.conflictQuestion('exists'), true);
  const q = i.conflictQuestion('existsAndRunning');
  assert.equal(q.detail, 'Quit it and install the new one?');
  assert.equal(q.buttons[0], 'Quit and install');
});

test('window words per phase', () => {
  const ask = i.installState();
  assert.equal(ask.title, 'Install Dreamshift');
  assert.equal(ask.body, 'Dreamshift goes into your Applications folder, starts at login and updates itself.');
  assert.equal(ask.button, 'Install and open');
  assert.equal(i.installState({ phase: 'installing' }).button, null);
  assert.match(i.installState({ phase: 'failed', error: 'No room.' }).body, /^No room\. Drag Dreamshift into your Applications folder/);
});

test('install page: a data URL that goes to the install and later addresses', () => {
  const url = i.installPage(i.installState());
  assert.ok(url.startsWith('data:text/html;charset=utf-8,'));
  const html = decodeURIComponent(url.slice(url.indexOf(',') + 1));
  assert.ok(html.includes(JSON.stringify(i.INSTALL_URL)));
  assert.ok(html.includes(JSON.stringify(i.LATER_URL)));
  assert.ok(html.includes('Your Mac may ask for your password.'));
  // The state goes in as JSON with < escaped, so no text can end the script.
  const evil = decodeURIComponent(i.installPage({ ...i.installState(), title: '</script><b>' }));
  assert.ok(!evil.includes('</script><b>'));
});

test('"Not now" is never remembered for a disk image or a translocated copy, else per path and version', () => {
  assert.equal(i.laterKey({ bundle: '/Volumes/Taskdesk/Taskdesk.app', version: '1.2.0' }), null);
  assert.equal(i.laterKey({ bundle: '/private/var/folders/xy/T/AppTranslocation/1234/d/Taskdesk.app', version: '1.2.0' }), null);
  assert.equal(i.laterKey({ bundle: null, version: '1.2.0' }), null);
  const a = i.laterKey({ bundle: '/Users/alice/Downloads/Taskdesk.app', version: '1.2.0' });
  assert.equal(a, '/Users/alice/Downloads/Taskdesk.app@1.2.0');
  assert.notEqual(i.laterKey({ bundle: '/Users/alice/Downloads/Taskdesk.app', version: '1.3.0' }), a, 'a newer version asks again');
});
