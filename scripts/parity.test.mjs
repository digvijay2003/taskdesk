import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { check, controlChanges, inventory, reviewChanges } from './parity.mjs';

const id = 'interface.share';
const gap = { on: ['ios'], missing: ['web', 'android'], why: 'later' };
const base = new Map([[id, gap]]);
const approved = { ...gap, why: 'System share sheet', approved: true };
const entries = new Map([[id, approved]]);
const approval = { on: ['ios'], why: approved.why, decision: 'Review 1', watch: ['ShareLink'], reviewWhen: 'Sharing changes' };
const register = { [id]: approval };

test('the checked-in register matches all declarations and has review triggers', () => {
  const all = inventory();
  const exceptions = JSON.parse(readFileSync('design/parity-exceptions.json', 'utf8'));
  assert.deepEqual(check(all, exceptions).errors, []);
  assert.deepEqual(reviewChanges(exceptions, exceptions, '', all, all).errors, []);
  for (const prefix of ['interface', 'settings', 'section', 'setup', 'desktop'])
    assert.ok([...all.keys()].some(key => key.startsWith(prefix + '.')), prefix);
});

test('older gaps can shrink but cannot grow, reappear or spread to a different app', () => {
  const compare = (key, entry, old = base) => check(new Map([[key, entry]]), {}, old);
  assert.equal(compare(id, gap).open.length, 1);
  assert.equal(compare('new', gap).errors.length, 1);
  const smaller = { ...gap, on: ['web', 'ios'], missing: ['android'] };
  assert.deepEqual(compare(id, smaller).errors, []);
  assert.equal(compare(id, gap, new Map([[id, smaller]])).errors.length, 1);
  assert.equal(compare(id, { ...gap, missing: ['ios'] }).errors.length, 1);
  assert.equal(compare(id, { ...gap, unchecked: 'skip' }).errors.length, 1);
  assert.equal(check(base, {}, entries, register).errors.length, 1);
});

test('an exception must match both sources exactly and be retired with the gap', () => {
  assert.deepEqual(check(entries, register, base), { errors: [], open: [] });
  assert.match(check(entries, {}).errors.join(), /no matching approval/);
  assert.match(check(base, register).errors.join(), /not approved/);
  for (const change of [{ on: ['web'] }, { why: 'Different' }, { watch: [] }, { reviewWhen: '' }])
    assert.ok(check(entries, { [id]: { ...approval, ...change } }).errors.length);
  assert.match(check(new Map(), register).errors.join(), /obsolete/);
  assert.match(check(new Map([[id, { missing: [] }]]), register).errors.join(), /Retire/);
});

test('new scope needs a new individual decision from an authorized account', () => {
  const fresh = { [id]: { ...approval, on: ['android'] } };
  assert.match(reviewChanges({}, register, '', entries, base, false).errors.join(), /maintainer/);
  assert.match(reviewChanges(register, fresh, '', entries, entries).errors.join(), /fresh decision/);
  fresh[id].decision = 'Review 2';
  assert.deepEqual(reviewChanges(register, fresh, '', entries, entries).errors, []);
  assert.ok(reviewChanges(register, fresh, '', entries, entries, false).errors.length);
});

test('mechanism additions, removals and changed review conditions force a new finding', () => {
  const review = (diff, edits = {}) => reviewChanges(register, { [id]: { ...approval, ...edits } }, diff, entries, entries);
  assert.deepEqual(review('+++ b/ShareLink.swift\n ShareLink()\n+ unrelated').due, []);
  for (const diff of ['+ shareLink()', '- ShareLink()']) {
    assert.deepEqual(review(diff).due, [id]);
    assert.match(review(diff).errors.join(), /needs review/);
    assert.deepEqual(review(diff, { review: 'The other client still lacks a share target.' }).errors, []);
  }
  assert.ok(review('', { watch: ['other'] }).errors.length);
  assert.ok(review('', { reviewWhen: 'Later' }).errors.length);
  assert.deepEqual(reviewChanges(register, {}, '- ShareLink()', base, entries).errors, []);
});

test('new controls and deleted controls surface on every client, ignoring comments and tests', () => {
  const files = ['web/Menu.tsx', 'ios/Taskdesk/List.swift', 'android/app/src/main/java/Menu.kt', 'electron/start.html'];
  const changes = ['+ <button>', '- Button {', '+ Modifier.clickable {', '- <button>'];
  const diff = files.map((p, i) => '--- a/' + p + '\n+++ b/' + p + '\n' + changes[i]).join('\n');
  assert.deepEqual(controlChanges(diff + '\n+++ b/web/Other.tsx\n+ // <button>\n+++ b/ios/TaskdeskTests/Menu.swift\n+ Button {'), files);
});
