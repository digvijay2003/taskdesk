import { test } from 'node:test';
import assert from 'node:assert/strict';
import { artifactMeta, claudeSignInPage, collectArtifacts, isArtifact } from './artifacts.ts';

const w = (id: string, at: number, title: string, html = '<p>x</p>') => ({ id, at, kind: 'activity', act: 'widget', title, html });

test('one tile per widget title, with its versions, newest first', () => {
  const items = collectArtifacts([w('a', 1, 'Designs'), w('b', 2, 'Chart'), w('c', 3, 'Designs', '<p>v2</p>')]);
  assert.deepEqual(items.map((i) => i.key), ['w:Designs', 'w:Chart']);
  const page = items[0];
  assert.equal(page.kind, 'page');
  if (page.kind === 'page') {
    assert.deepEqual(page.versions.map((v) => v.id), ['a', 'c']);
    assert.equal(page.at, 3);
  }
  assert.equal(artifactMeta(page), 'v2 · Page');
  assert.equal(artifactMeta(items[1]), 'Page');
});

test('rewound widgets, non-media files and repeated links are left out', () => {
  const items = collectArtifacts([
    { ...w('a', 1, 'Gone'), hidden: true },
    { id: 'd', at: 2, kind: 'done', summary: 'Merged https://github.com/acme/app/pull/12.', links: [{ url: 'https://github.com/acme/app/pull/12', label: 'PR' }], media: ['/home/u/shot.png', '/home/u/notes.md', '/home/u/walk.mp4'] },
    { id: 't', at: 3, kind: 'assistant', text: 'See https://github.com/acme/app/pull/12 again' },
  ]);
  assert.deepEqual(items.map((i) => i.key).sort(), ['m:/home/u/shot.png', 'm:/home/u/walk.mp4', 'p:https://github.com/acme/app/pull/12']);
  const pr = items.find((i) => i.kind === 'pr');
  assert.equal(pr?.title, 'app #12');
  assert.equal(pr?.at, 2);
  const vid = items.find((i) => i.key.endsWith('mp4'));
  assert.ok(vid?.kind === 'media' && vid.video);
  assert.equal(artifactMeta(items.find((i) => i.key.endsWith('png'))!), 'PNG');
});

test('previews of the task join the tiles', () => {
  const items = collectArtifacts([w('a', 5, 'Designs')], [{ url: 'https://host.example.com:5173/', label: 'Dev server', at: 9 }]);
  assert.deepEqual(items.map((i) => [i.kind, i.title]), [['local-browser', 'Dev server'], ['page', 'Designs']]);
  assert.equal(artifactMeta(items[0]), 'Local browser');
});

test('the claude.ai sign-in hint shows only for claude.ai, not for another site\'s sign-in page', () => {
  const art = 'https://claude.ai/public/artifacts/0f1e2d3c-aaaa-bbbb-cccc-1234567890ab';
  assert.ok(isArtifact(art));
  assert.ok(!isArtifact('https://intranet.example.com/'));
  // A claude.ai artifact that lands on claude.ai's login or on the Google page it sends one to.
  assert.ok(claudeSignInPage('Log in - Claude', art, 'https://claude.ai/login'));
  // The sign-in page names itself in the UI's other languages too (the app is English, German, Spanish, French).
  assert.ok(claudeSignInPage('Iniciar sesión: cuentas de Google', art, 'https://accounts.google.com/v3/signin/identifier'));
  assert.ok(claudeSignInPage('Connexion - comptes Google', art, 'https://accounts.google.com/v3/signin/identifier'));
  assert.ok(!claudeSignInPage('Se déconnecter - Claude', art, 'https://claude.ai/logout'), 'a sign-out title is not a sign-in');
  assert.ok(claudeSignInPage('Anmelden – Google Konten', art, 'https://accounts.google.com/v3/signin/identifier'));
  // A claude.ai page opened in the local browser.
  assert.ok(claudeSignInPage('Sign in - Claude', 'https://claude.ai/new', 'https://claude.ai/login'));
  // Another site's sign-in in the local browser: no claude.ai hint.
  assert.ok(!claudeSignInPage('Anmeldung – Google Konten', 'https://intranet.example.com/', 'https://accounts.google.com/v3/signin/identifier'));
  assert.ok(!claudeSignInPage('Sign in', 'http://localhost:5173/', 'http://localhost:5173/login'));
  assert.ok(!claudeSignInPage('Sign in', 'https://intranet.example.com/', 'https://claude.ai.example.com/login'));
  // No sign-in title: no hint, also on claude.ai.
  assert.ok(!claudeSignInPage('My artifact', art, art));
});
