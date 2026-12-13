const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { fileFor, isAppPage, typeOf, WHERE_URL } = require('./apppage.cjs');

const web = path.resolve('/opt/app/resources/web');
const yes = () => true;

test('fileFor: files of the web folder only', () => {
  assert.equal(fileFor(web, WHERE_URL, yes), path.join(web, 'where.html'));
  assert.equal(fileFor(web, 'taskdesk-app://local/assets/where-abc.js', yes), path.join(web, 'assets', 'where-abc.js'));
  assert.equal(fileFor(web, 'taskdesk-app://local/assets/a%20b.css', yes), path.join(web, 'assets', 'a b.css'));
});

test('fileFor: never out of the folder, another host or scheme, or a missing file', () => {
  assert.equal(fileFor(web, 'taskdesk-app://local/../../etc/passwd', yes), path.join(web, 'etc', 'passwd'));
  assert.equal(fileFor(web, 'taskdesk-app://local/%2e%2e/%2e%2e/secret', yes), path.join(web, 'secret'));
  assert.equal(fileFor(web, 'taskdesk-app://local/a%00b', yes), null);
  assert.equal(fileFor(web, 'taskdesk-app://other/where.html', yes), null);
  assert.equal(fileFor(web, 'https://local/where.html', yes), null);
  assert.equal(fileFor(web, 'not a url', yes), null);
  assert.equal(fileFor(web, WHERE_URL, () => false), null);
});

test('isAppPage: the scheme of the app page only', () => {
  assert.equal(isAppPage(WHERE_URL), true);
  assert.equal(isAppPage('taskdesk-app://local/'), true);
  assert.equal(isAppPage('https://local/where.html'), false);
  assert.equal(isAppPage('data:text/html,x'), false);
  assert.equal(isAppPage(''), false);
});

test('typeOf: what the page loads', () => {
  assert.match(typeOf('a.html'), /^text\/html/);
  assert.match(typeOf('a.JS'), /^text\/javascript/);
  assert.equal(typeOf('a.woff2'), 'font/woff2');
  assert.equal(typeOf('a.bin'), 'application/octet-stream');
});
