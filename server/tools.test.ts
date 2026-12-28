import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';

const { tildePath, needsOptions } = await import('./tools.ts');

test('tildePath: only a real home-dir prefix becomes ~', () => {
  const home = path.join('/', 'home', 'deploy');
  assert.equal(tildePath(path.join(home, 'work'), home), `~${path.sep}work`);
  assert.equal(tildePath(home, home), '~');
  // The same text mid-path is not a home dir; String.replace would have rewritten it to /srv~/work.
  assert.equal(tildePath(path.join('/', 'srv', 'home', 'deploy', 'work'), home), path.join('/', 'srv', 'home', 'deploy', 'work'));
  assert.equal(tildePath(path.join('/srv', 'work'), home), path.join('/srv', 'work'));
  // /home/deployx shares the text but not the boundary.
  assert.equal(tildePath(`${home}x`, home), `${home}x`);
  assert.equal(tildePath(undefined, home), '');
});

test('needsOptions: more, multi and offer without options are refused with a reason; everything else goes up', () => {
  // A plain question, and a question with options, go up.
  assert.equal(needsOptions({}), null);
  assert.equal(needsOptions({ options: [{ label: 'Yes' }] }), null);
  assert.equal(needsOptions({ options: [{ label: 'A' }], more: [{}], multi: true }), null);
  assert.equal(needsOptions({ options: [{ label: 'Do it' }], offer: true }), null);
  // Without options they used to be dropped silently.
  assert.match(needsOptions({ more: [{}] }) ?? '', /^Not shown: `more` needs `options`.*leave it out/);
  assert.match(needsOptions({ multi: true }) ?? '', /`multi` needs `options`/);
  assert.match(needsOptions({ offer: true, options: [] }) ?? '', /`offer` needs `options`/);
  assert.match(needsOptions({ more: [{}], offer: true }) ?? '', /`more` and `offer` need `options`.*leave them out/);
  // An empty more list is no more.
  assert.equal(needsOptions({ more: [] }), null);
});
