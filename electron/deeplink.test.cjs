// The app's deep links under both names (deeplink.cjs): the shared cases (web/deeplink.cases.json, also run by the web
// and the phone apps), and every place a link comes into the desktop app reading the new name too.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { LINK_SCHEME, SCHEMES, canonicalLink, isAppLink } = require('./deeplink.cjs');
const linux = require('./linux.cjs');
const mesh = require('./mesh.cjs');
const platform = require('./platform.cjs');

const CASES = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'web', 'deeplink.cases.json'), 'utf8')).cases;

test('canonicalLink: the shared cases', () => {
  for (const c of CASES) assert.equal(canonicalLink(c.url), c.want, c.name);
});

test('both schemes are registered; links Dreamshift makes stay taskdesk:// for now', () => {
  assert.deepEqual(SCHEMES, ['taskdesk', 'dreamshift']);
  assert.equal(LINK_SCHEME, 'taskdesk');
  assert.ok(isAppLink('DREAMSHIFT://join?x') && isAppLink('taskdesk://x') && !isAppLink('https://x'));
  const main = fs.readFileSync(path.join(__dirname, 'main.cjs'), 'utf8');
  assert.match(main, /for \(const scheme of deeplink\.SCHEMES\) app\.setAsDefaultProtocolClient\(scheme\)/);
  assert.match(main, /async function openProtocol\(url\) \{\n  if \(!url\) return;\n[^\n]*\n  url = deeplink\.canonicalLink\(url\);/);
  assert.match(linux.desktopEntry({ exec: '/x' }), /^MimeType=x-scheme-handler\/taskdesk;x-scheme-handler\/dreamshift;$/m);
});

test('Windows and Linux: a dreamshift:// argument is the link, in its taskdesk:// form; a restart drops it', () => {
  assert.equal(linux.protocolUrl(['/opt/Taskdesk/taskdesk', 'dreamshift://netshare/0123456789abcdef']), 'taskdesk://netshare/0123456789abcdef');
  assert.equal(linux.protocolUrl(['x', 'taskdesk://join?key=k']), 'taskdesk://join?key=k');
  assert.equal(linux.protocolUrl(['x', 'taskdesk://join/?key=k']), 'taskdesk://join?key=k');
  assert.equal(linux.protocolUrl(['x', '--flag']), null);
  assert.deepEqual(platform.restartArgs(['--a', 'dreamshift://join?key=k', 'taskdesk://join?key=k', '--server=x']), ['--a']);
});

test('a pasted invite or share link under the new name works like the old one', () => {
  const join = 'dreamshift://join?control=https%3A%2F%2Fmesh.example.com&target=taskdesk.mesh.internal%3A80&key=key-0123456789'; // gitleaks:allow (made-up test values)
  assert.equal(mesh.looksLikeJoin(join), true);
  assert.deepEqual(mesh.parseJoin(join), mesh.parseJoin(canonicalLink(join)));
  assert.equal(mesh.parseShareUrl('dreamshift://netshare/0123456789ABCDEF', 'http://127.0.0.1:5270'), '0123456789abcdef');
});
