#!/usr/bin/env node
// Server Security's settings (docs/server-security.md, "Settings"), as the root side reads them. The service writes
// <data>/security/settings.json (server/serversecurity.ts, an admin's choice); that folder belongs to the unprivileged
// service, so root never trusts what is in it: every value is checked and clamped here, and anything odd means the
// safe default. The one shape both sides share: `normalize` (server/serversecurity.ts uses the same rules, tested).
//
//   node securitysettings.mjs shell FILE   # KEY=value lines for scan.sh (values are checked, safe to source)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const MODES = ['off', 'basic', 'full'];
export const DELAYS = [1, 3, 7];
export const DEFAULTS = { mode: 'off', delayDays: 3, rebootWindow: '03:00-05:00', emergency: true, pausedUntil: 0 };

const hhmm = (s) => /^([01]\d|2[0-3]):[0-5]\d$/.test(s);

/** Any value → valid settings. `mode` decides everything: off unless it says basic or full. Pure. */
export function normalize(raw, now = Date.now()) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const out = { ...DEFAULTS };
  if (MODES.includes(r.mode)) out.mode = r.mode;
  if (DELAYS.includes(r.delayDays)) out.delayDays = r.delayDays;
  if (typeof r.rebootWindow === 'string') {
    const [a, b] = r.rebootWindow.split('-');
    if (hhmm(a ?? '') && hhmm(b ?? '') && a !== b) out.rebootWindow = `${a}-${b}`;
  }
  if (typeof r.emergency === 'boolean') out.emergency = r.emergency;
  // A pause ends by itself, at most 7 days from now.
  if (Number.isFinite(r.pausedUntil) && r.pausedUntil > now) out.pausedUntil = Math.min(r.pausedUntil, now + 7 * 86_400_000);
  if (typeof r.chosenAt === 'number' && r.chosenAt > 0) out.chosenAt = r.chosenAt;
  if (typeof r.chosenBy === 'string' && /^[a-z0-9._-]{1,64}$/i.test(r.chosenBy)) out.chosenBy = r.chosenBy;
  return out;
}

/** Reads the file without following a link; missing or broken = the defaults (off). */
export function readSettings(file, now = Date.now()) {
  try {
    const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    try {
      if (!fs.fstatSync(fd).isFile()) return normalize(null, now);
      const bytes = Buffer.alloc(4097);
      const size = fs.readSync(fd, bytes);
      if (size === bytes.length) return normalize(null, now);
      return normalize(JSON.parse(bytes.subarray(0, size).toString('utf8')), now);
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return normalize(null, now);
  }
}

function main() {
  const [cmd, file] = process.argv.slice(2);
  if (cmd !== 'shell' || !file) {
    console.error('usage: securitysettings.mjs shell FILE');
    process.exit(2);
  }
  const s = readSettings(file);
  const paused = s.pausedUntil > Date.now();
  // Only checked words and numbers: safe for the shell to read.
  console.log(`SEC_MODE=${s.mode}\nSEC_DELAY_DAYS=${s.delayDays}\nSEC_REBOOT_WINDOW=${s.rebootWindow}\nSEC_EMERGENCY=${s.emergency ? 1 : 0}\nSEC_PAUSED=${paused ? 1 : 0}`);
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) main();
