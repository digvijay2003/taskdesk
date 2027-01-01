// Small JSON files of the service (settings of a person, channel state, the tour): written whole (kit/lib/writeatomic.cjs),
// so a crash mid-write never leaves a cut-off file.
import fs from 'node:fs';
import { writeFileAtomic } from '../kit/lib/writeatomic.cjs';
import { setAside } from './setaside.ts';

/** Writes `value` as JSON to `file` whole (owner-only, folder made as needed). */
export function writeJson(file: string, value: unknown) {
  writeFileAtomic(file, JSON.stringify(value, null, 2), { mode: 0o600, dirMode: 0o700 });
}

/** The JSON in `file`, or `fallback` when it is missing or broken (a broken one is set aside, never written over). */
export function readJson<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
  } catch (e) {
    if (e instanceof SyntaxError) setAside(file, e);
    return fallback;
  }
}
