#!/usr/bin/env node
// Server Security's safety delay for updates (docs/server-security.md, "Updates"). Run as root by
// scripts/server/scan.sh each hour, before unattended-upgrades' daily run. No dependencies.
//
//   node cooldown.mjs apply --days N --state FILE --pins FILE --out FILE   # Server Security on
//   node cooldown.mjs off --pins FILE --out FILE                           # off: no pins, updates as before
//
// Who signs and curates decides the delay. Ubuntu's security pocket (`<codename>-security`) goes in at once: Canonical
// builds and signs it, and there waiting is the bigger risk. Everything else unattended-upgrades would install (Ubuntu's
// -updates, Docker, Tailscale, GitHub CLI, Node, Chrome: the repos install-server.sh adds) waits until the version has
// been in its repository for N days (3 by default), the window in which hijacked releases are usually found and pulled.
//
// How: it asks apt what a full upgrade would install with our pins left out (`apt-get -s dist-upgrade` with an empty
// preferences.d), remembers when it first saw each new version (--state, root-only), and writes one apt pin per
// package that must still wait, holding it at the installed version (--pins, /etc/apt/preferences.d/). unattended-
// upgrades respects the pins. It never adds a package source and never installs anything itself.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DAY = 86_400_000;
const SYSTEM_PREFERENCES = '/etc/apt/preferences.d';
const OWN_PINS = '90-taskdesk-security-delay';
export const DAYS = [1, 3, 7];

/** `apt-get -s dist-upgrade` → [{pkg, from, to, origins: ['Ubuntu:24.04/noble-security', ...]}]. Pure. */
export function parseSimulate(text) {
  const out = [];
  for (const line of String(text || '').split('\n')) {
    const m = /^Inst (\S+) \[([^\]]+)\] \((\S+) ([^)[]*)(?:\[[^\]]*\])?\)/.exec(line.trim());
    if (!m) continue;
    out.push({ pkg: m[1], from: m[2], to: m[3], origins: m[4].split(',').map((s) => s.trim()).filter(Boolean) });
  }
  return out;
}

/** A security update from the distribution itself: no delay. Pure. */
export function isDistroSecurity(origins) {
  return origins.some((o) => /^(Ubuntu|Debian)(-Security)?:[^/]*\/[a-z]+-security$/i.test(o));
}

/**
 * The plan: which updates go in now, which wait and until when, and the new first-seen state. Pure.
 * state: {"pkg|version": firstSeenMs}; entries of versions no longer offered are dropped.
 */
export function plan(updates, state, days, now) {
  const delay = (DAYS.includes(days) ? days : 3) * DAY;
  const next = {};
  const now_ = [];
  const waiting = [];
  for (const u of updates) {
    if (isDistroSecurity(u.origins)) {
      now_.push({ ...u, why: 'security update of the distribution' });
      continue;
    }
    const key = `${u.pkg}|${u.to}`;
    const since = Number(state?.[key]) > 0 && Number(state[key]) <= now ? Number(state[key]) : now;
    next[key] = since;
    if (now - since >= delay) now_.push({ ...u, since, why: `out for ${Math.floor((now - since) / DAY)} days` });
    else waiting.push({ ...u, since, until: since + delay });
  }
  return { now: now_, waiting, state: next };
}

/**
 * The pin file for the waiting updates: each package held at its installed version. Priority 900: above a normal
 * candidate (500), so the update waits; below 1000, so apt never downgrades (after an emergency upgrade the old
 * version's pin simply stops mattering). Pure.
 */
export function pinsFile(waiting, days) {
  if (!waiting.length) return '';
  const head = `# Written by Taskdesk Server Security (scripts/server/cooldown.mjs) every hour; do not edit.\n# These updates wait until they have been out for ${days} days (docs/server-security.md, "Updates").\n`;
  return (
    head +
    waiting
      .map((w) => `\nExplanation: ${w.pkg} ${w.to} waits until ${new Date(w.until).toISOString().slice(0, 16)}Z\nPackage: ${w.pkg}\nPin: version ${w.from}\nPin-Priority: 900\n`)
      .join('')
  );
}

function writeAtomic(file, text, mode) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text, { mode });
  fs.chmodSync(tmp, mode);
  fs.renameSync(tmp, file);
}

function argsOf(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const m = /^--([a-z-]+)$/.exec(argv[i]);
    if (m) out[m[1]] = argv[++i] ?? '';
  }
  return out;
}

function simulate() {
  const preferences = fs.mkdtempSync(path.join(os.tmpdir(), 'td-cooldown-'));
  fs.chmodSync(preferences, 0o755);
  try {
    const dir = fs.existsSync(SYSTEM_PREFERENCES) ? fs.readdirSync(SYSTEM_PREFERENCES, { withFileTypes: true }) : [];
    for (const entry of dir) {
      if (entry.name === OWN_PINS || !(entry.isFile() || entry.isSymbolicLink())) continue;
      const source = path.join(SYSTEM_PREFERENCES, entry.name);
      const target = path.join(preferences, entry.name);
      fs.symlinkSync(source, target);
    }
    return execFileSync('apt-get', ['-s', '-o', `Dir::Etc::PreferencesParts=${preferences}`, '-o', 'Debug::NoLocking=1', 'dist-upgrade'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 120_000,
      env: { ...process.env, LC_ALL: 'C' },
    });
  } finally {
    fs.rmSync(preferences, { recursive: true, force: true });
  }
}

function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const args = argsOf(rest);
  if (!['apply', 'off'].includes(cmd) || !args.pins || !args.out) {
    console.error('usage: cooldown.mjs apply --days N --state FILE --pins FILE --out FILE | off --pins FILE --out FILE');
    process.exit(2);
  }
  const now = Date.now();
  if (cmd === 'off') {
    fs.rmSync(args.pins, { force: true });
    writeAtomic(args.out, `${JSON.stringify({ at: now, on: false, waiting: [], now: [] }, null, 1)}\n`, 0o644);
    console.log('safety delay off: updates go in as before');
    return;
  }
  const days = Number(args.days) || 3;
  let state = {};
  try {
    state = JSON.parse(fs.readFileSync(args.state, 'utf8'));
  } catch {}
  const updates = parseSimulate(args.sim ? fs.readFileSync(args.sim, 'utf8') : simulate());
  const p = plan(updates, state, days, now);
  writeAtomic(args.state, `${JSON.stringify(p.state)}\n`, 0o600);
  const pins = pinsFile(p.waiting, days);
  if (pins) writeAtomic(args.pins, pins, 0o644);
  else fs.rmSync(args.pins, { force: true });
  const brief = (u) => ({ pkg: u.pkg, from: u.from, to: u.to, origin: u.origins[0] ?? '', ...(u.since ? { since: u.since } : {}), ...(u.until ? { until: u.until } : {}) });
  writeAtomic(args.out, `${JSON.stringify({ at: now, on: true, days, now: p.now.slice(0, 300).map(brief), waiting: p.waiting.slice(0, 300).map(brief) }, null, 1)}\n`, 0o644);
  console.log(`updates: ${p.now.length} may go in, ${p.waiting.length} wait (${days} days)`);
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) main();
