// Update now on a paired computer: the steps a computer reports, checked (computerupdate.ts), and the Mac's own end
// (macagent.ts updateHere): which update a Mac runs, and what it answers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { answerOf, cleanFeed, FEED_FRESH_MS, feedEnded, shownFeed } from './computerupdate.ts';
import { until } from './testuntil.ts';

const now = 1_800_000_000_000;

test('a step is checked: a known phase, numbers in range, short text, seconds become ms; old or odd ones are dropped', () => {
  assert.deepEqual(cleanFeed({ phase: 'downloading', percent: 40, at: now / 1000 }, now), { where: 'mac', phase: 'downloading', percent: 40, at: now });
  assert.deepEqual(cleanFeed({ where: 'windows', phase: 'downloading', received: 5, total: 10, version: '1.2.3', message: 'a\nb', at: now }, now), { where: 'windows', phase: 'downloading', received: 5, total: 10, version: '1.2.3', message: 'a b', at: now });
  assert.equal(cleanFeed({ phase: 'rm -rf', at: now }, now), null);
  assert.equal(cleanFeed({ phase: 'ready', at: now - FEED_FRESH_MS - 1 }, now), null, 'from an earlier update');
  assert.equal(cleanFeed(null, now), null);
  assert.equal(cleanFeed({ phase: 'starting', percent: 400, version: 'x y', at: now }, now)?.percent, undefined);
  assert.equal(cleanFeed({ phase: 'starting', version: 'x y', at: now }, now)?.version, undefined);
  assert.equal(cleanFeed({ phase: 'failed', message: 'x'.repeat(900), at: now }, now)?.message?.length, 300);
  // Cut at 300: a whole emoji, never half of one.
  assert.equal(cleanFeed({ phase: 'failed', message: `${'x'.repeat(299)}📅tail`, at: now }, now)?.message?.length, 299);
});

test('the apps show a running step; an ended one only for a moment (a failure a little longer)', () => {
  assert.equal(shownFeed({ where: 'mac', phase: 'building', at: now - 10 * 60_000 }, now), true);
  assert.equal(shownFeed({ where: 'mac', phase: 'ready', at: now - 30_000 }, now), true);
  assert.equal(shownFeed({ where: 'mac', phase: 'ready', at: now - 2 * 60_000 }, now), false);
  assert.equal(shownFeed({ where: 'mac', phase: 'failed', at: now - 2 * 60_000 }, now), true);
  assert.equal(shownFeed(null, now), false);
  assert.equal(feedEnded({ phase: 'latest' }), true);
  assert.equal(feedEnded({ phase: 'restarting' }), false);
});

test('the computer’s answer: started, nothing to do, or the package manager', () => {
  assert.equal(answerOf('{"state":"started"}'), 'started');
  assert.equal(answerOf('{"state":"latest"}'), 'latest');
  assert.equal(answerOf('{"state":"package"}'), 'package');
  assert.equal(answerOf('not json'), 'started');
});

test('a Mac updates the way it runs: its update copy (update-mac.sh --now), the Mac app that carries it, or a checkout by hand (never)', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'td-upd-'));
  const app = path.join(home, '.taskdesk', 'app');
  fs.mkdirSync(path.join(app, 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(app, 'scripts', 'update-mac.sh'), '#!/bin/bash\n');
  const { updateKind, updateHere, requestFile, progressHere, progressFile } = await import('./macagent.ts');
  assert.equal(updateKind({}, app, home), 'script');
  assert.equal(updateKind({ TASKDESK_DESKTOP: '1.0.0' }, app, home), 'app');
  assert.equal(updateKind({}, path.join(home, 'Source', 'taskdesk'), home), null);

  // The update copy: update-mac.sh --now, which hands the update to a launchd job and returns.
  const ran: string[] = [];
  const ok = await updateHere({ env: {}, repo: app, home, run: async (s) => (ran.push(s), { code: 0, out: '' }) });
  assert.equal(ok.exitCode, 0);
  assert.deepEqual(JSON.parse(ok.output), { state: 'started' });
  assert.deepEqual(ran, [path.join(app, 'scripts', 'update-mac.sh')]);
  const bad = await updateHere({ env: {}, repo: app, home, run: async () => ({ code: 1, out: 'locked' }) });
  assert.equal(bad.exitCode, 1);
  assert.match(bad.error ?? '', /did not start/);

  // A checkout by hand never updates itself.
  const hand = await updateHere({ env: {}, repo: path.join(home, 'x'), home, run: async () => assert.fail('nothing runs') });
  assert.match(hand.error ?? '', /checkout by hand/);

  // The Mac app: a request file the app takes (main.cjs); a closed app does not, and the request goes again.
  const taking = updateHere({ env: { TASKDESK_DESKTOP: '1.0.0' }, repo: app, home, waitMs: 3000 });
  await until('update request file created', () => fs.existsSync(requestFile(home)), 2000);
  fs.rmSync(requestFile(home));
  assert.equal((await taking).exitCode, 0);
  const closed = await updateHere({ env: { TASKDESK_DESKTOP: '1.0.0' }, repo: app, home, waitMs: 500 });
  assert.match(closed.error ?? '', /not open/);
  assert.equal(fs.existsSync(requestFile(home)), false);

  // Its steps: the progress file update-mac.sh (or the app) writes.
  assert.equal(progressHere(home), null);
  fs.writeFileSync(progressFile(home), JSON.stringify({ phase: 'building', percent: 20, at: Math.round(Date.now() / 1000) }));
  assert.equal(progressHere(home)?.phase, 'building');
  fs.writeFileSync(progressFile(home), JSON.stringify({ phase: 'ready', at: Math.round(Date.now() / 1000) - 3600 }));
  assert.equal(progressHere(home), null, 'an update from an hour ago');
});
