// Taskdesk is being renamed to Dreamshift: every TASKDESK_* variable is also read as DREAMSHIFT_* (the rule "Renames
// keep the old name working", CLAUDE.md). The code keeps reading TASKDESK_*; this mirror runs once at the start of each
// of Dreamshift's processes (server/index.ts, kit/bin/dreamshift, electron/main.cjs; scripts/envalias.sh for the shell
// scripts) and makes both names hold the same value, so children see both. TASKDESK_* stays readable forever (no end
// date): people have it in /etc/taskdesk/env, cloud-init files and their own scripts.
//
// Which value wins when both names are set and differ: DREAMSHIFT_* (the new name), with one exception that keeps
// overrides of a child working. Every mirror records a short hash of the value it gave each pair (_DREAMSHIFT_ENV_MIRROR,
// inherited by children). When only one of the two names changed since that record, the changed one wins; when only one
// is left and it still has the recorded value, its partner was removed on purpose and it goes too. So
// `TASKDESK_DATA=/tmp/td-test node server/index.ts` from a session that inherited DREAMSHIFT_DATA, `env -u TASKDESK_SOCKET`,
// and code that sets `process.env.TASKDESK_X` before it starts a child all keep doing what they did before.
//
// electron/envalias.cjs is a byte-identical copy (the desktop app packs only electron/; kit/test/envalias.test.mjs
// checks they match); scripts/envalias.sh does the same in bash (same cases).
'use strict';
const crypto = require('node:crypto');

const OLD = 'TASKDESK_';
const NEW = 'DREAMSHIFT_';
/** The record of the last mirror: `SUFFIX:hash,…` (no prefix of its own, so it is never mirrored itself). */
const MARK = '_DREAMSHIFT_ENV_MIRROR';

/** 8 hex characters of the value's SHA-256: enough to notice a change, too short to stand for a secret. */
const tag = (v) => crypto.createHash('sha256').update(String(v)).digest('hex').slice(0, 8);

function recorded(text) {
  const out = new Map();
  for (const part of String(text || '').split(',')) {
    const i = part.lastIndexOf(':');
    if (i > 0) out.set(part.slice(0, i), part.slice(i + 1));
  }
  return out;
}

/**
 * Makes TASKDESK_X and DREAMSHIFT_X hold the same value in `env` (process.env by default; any env object a child gets).
 * Returns the suffixes where both names were set on purpose to different values (DREAMSHIFT_* won), for a warning.
 */
function mirrorEnv(env = process.env) {
  const seen = recorded(env[MARK]);
  const suffixes = new Set();
  for (const k of Object.keys(env)) {
    if (k.startsWith(OLD) && k.length > OLD.length) suffixes.add(k.slice(OLD.length));
    else if (k.startsWith(NEW) && k.length > NEW.length) suffixes.add(k.slice(NEW.length));
  }
  const conflicts = [];
  const mark = [];
  for (const s of [...suffixes].sort()) {
    const o = env[OLD + s];
    const n = env[NEW + s];
    const t = seen.get(s);
    let v;
    if (o !== undefined && n !== undefined) {
      const oChanged = t === undefined || tag(o) !== t;
      const nChanged = t === undefined || tag(n) !== t;
      v = o !== n && oChanged && !nChanged ? o : n;
      if (o !== n && oChanged && nChanged) conflicts.push(s);
    } else if (n !== undefined) {
      if (t !== undefined && tag(n) === t) {
        delete env[NEW + s];
        continue;
      }
      v = n;
    } else if (o !== undefined) {
      if (t !== undefined && tag(o) === t) {
        delete env[OLD + s];
        continue;
      }
      v = o;
    } else continue;
    env[OLD + s] = v;
    env[NEW + s] = v;
    mark.push(`${s}:${tag(v)}`);
  }
  if (mark.length) env[MARK] = mark.join(',');
  else delete env[MARK];
  return conflicts;
}

/** The new name of a TASKDESK_* variable (for messages and docs). */
const newName = (name) => (String(name).startsWith(OLD) ? NEW + String(name).slice(OLD.length) : String(name));

module.exports = { MARK, NEW, OLD, mirrorEnv, newName, tag };
