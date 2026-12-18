// Server Security's safety delay for updates (scripts/server/cooldown.mjs) and its settings as root reads them
// (scripts/server/securitysettings.mjs): the pure parts.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { isDistroSecurity, parseSimulate, pinsFile, plan } from './server/cooldown.mjs';
import { normalize } from './server/securitysettings.mjs';

const SIM = `NOTE: This is only a simulation!
Inst python3.12 [3.12.3-1ubuntu0.18] (3.12.3-1ubuntu0.19 Ubuntu:24.04/noble-security [amd64]) []
Inst libssl3t64 [3.0.13-0ubuntu3.6] (3.0.13-0ubuntu3.7 Ubuntu:24.04/noble-updates, Ubuntu:24.04/noble-security [amd64])
Inst docker-ce [5:29.1.2-1~ubuntu.24.04~noble] (5:29.1.3-1~ubuntu.24.04~noble Docker CE:noble [amd64])
Inst gh [2.79.0] (2.80.0 GitHub CLI:stable [amd64])
Inst vim [2:9.1.0016-1ubuntu7.9] (2:9.1.0016-1ubuntu7.10 Ubuntu:24.04/noble-updates [amd64])
Conf docker-ce (5:29.1.3-1~ubuntu.24.04~noble Docker CE:noble [amd64])`;

const DAY = 86_400_000;

test('parseSimulate reads package, versions and origins', () => {
  const u = parseSimulate(SIM);
  assert.equal(u.length, 5);
  assert.deepEqual(u[1], { pkg: 'libssl3t64', from: '3.0.13-0ubuntu3.6', to: '3.0.13-0ubuntu3.7', origins: ['Ubuntu:24.04/noble-updates', 'Ubuntu:24.04/noble-security'] });
  assert.deepEqual(u[2].origins, ['Docker CE:noble']);
});

test('distribution security updates go in at once; the rest waits the delay from first seen', () => {
  const u = parseSimulate(SIM);
  assert.ok(isDistroSecurity(u[0].origins));
  assert.ok(isDistroSecurity(u[1].origins), 'also in -updates: still a security update');
  assert.ok(!isDistroSecurity(u[2].origins));
  assert.ok(!isDistroSecurity(['Evil:1/noble-security-ish']));
  const t0 = 1_800_000_000_000;
  const first = plan(u, {}, 3, t0);
  assert.deepEqual(first.now.map((x) => x.pkg), ['python3.12', 'libssl3t64']);
  assert.deepEqual(first.waiting.map((x) => x.pkg), ['docker-ce', 'gh', 'vim']);
  assert.equal(first.waiting[0].until, t0 + 3 * DAY);
  const later = plan(u, first.state, 3, t0 + 3 * DAY + 1);
  assert.deepEqual(later.waiting, []);
  assert.equal(later.now.length, 5);
  // A new version starts its own wait; an unknown delay means 3 days; a first-seen time in the future is not trusted.
  const newer = plan([{ ...u[2], to: '5:29.1.4' }], first.state, 9, t0 + 4 * DAY);
  assert.equal(newer.waiting[0].until, t0 + 7 * DAY);
  assert.equal(Object.keys(newer.state).length, 1, 'versions no longer offered are dropped');
  assert.equal(plan([u[3]], { 'gh|2.80.0': t0 + 99 * DAY }, 1, t0).waiting[0].since, t0);
});

test('pins hold each waiting package at its installed version', () => {
  const p = plan(parseSimulate(SIM), {}, 3, 1_800_000_000_000);
  const f = pinsFile(p.waiting, 3);
  assert.match(f, /Package: docker-ce\nPin: version 5:29\.1\.2-1~ubuntu\.24\.04~noble\nPin-Priority: 900/);
  assert.doesNotMatch(f, /python3\.12|libssl3t64/);
  assert.equal(pinsFile([], 3), '');
});

test('settings: anything odd is the safe default; a pause ends within 7 days', () => {
  const now = 1_800_000_000_000;
  assert.deepEqual(normalize(null, now), { mode: 'off', delayDays: 3, rebootWindow: '03:00-05:00', emergency: true, pausedUntil: 0 });
  const s = normalize({ mode: 'full', delayDays: 7, rebootWindow: '23:30-01:00', emergency: false, pausedUntil: now + 30 * DAY, chosenBy: 'alice' }, now);
  assert.equal(s.mode, 'full');
  assert.equal(s.delayDays, 7);
  assert.equal(s.rebootWindow, '23:30-01:00');
  assert.equal(s.emergency, false);
  assert.equal(s.pausedUntil, now + 7 * DAY);
  const bad = normalize({ mode: 'root', delayDays: 0, rebootWindow: '$(reboot)', emergency: 'yes', chosenBy: 'a b;c' }, now);
  assert.equal(bad.mode, 'off');
  assert.equal(bad.delayDays, 3);
  assert.equal(bad.rebootWindow, '03:00-05:00');
  assert.equal(bad.emergency, true);
  assert.equal(bad.chosenBy, undefined);
});

test('scan.sh: the delay and the reboot window follow the settings; off removes the pins', () => {
  const sh = fs.readFileSync(new URL('./server/scan.sh', import.meta.url), 'utf8');
  assert.match(sh, /securitysettings\.mjs" shell/);
  const pins = fs.readFileSync(new URL('./server/update-pins.sh', import.meta.url), 'utf8');
  const unit = fs.readFileSync(new URL('../deploy/taskdesk-security-apt.conf', import.meta.url), 'utf8');
  assert.match(sh, /update-pins\.sh" "\$DATA"/);
  assert.match(unit, /ExecStartPre=.*update-pins\.sh @DATA@/);
  assert.match(pins, /cooldown\.mjs" off --pins/);
  assert.match(pins, /cooldown\.mjs" apply --days "\$SEC_DELAY_DAYS"/);
  assert.match(sh, /REBOOT_AUTO=\$auto/);
});
