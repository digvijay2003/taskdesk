#!/usr/bin/env node
// `node heavycheck.mjs <command> [cwd]`: exit 0 when the command is a heavy one (heavymatch.mjs), else 1. Run by
// kit/bin/heavy-env inside the shell of a Codex or ACP agent turn, as the person whose shell it is: it reads only
// what that person may read anyway, a plain file (no link), small, inside the repo's folders.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HOOK_MAX, heavyGitHook, isHeavy } from './heavymatch.mjs';

const inside = (f, roots) => !roots || roots.some((r) => f === r || f.startsWith(r + path.sep));

/** A reader for the repo files of `dir`: plain files only, at most HOOK_MAX bytes, inside `roots` when given. */
export function plainReader() {
  return (file, roots) => {
    try {
      const st = fs.lstatSync(file);
      if (!st.isFile() || st.size > HOOK_MAX) return null;
      if (!inside(fs.realpathSync(file), roots)) return null;
      return fs.readFileSync(file, 'utf8');
    } catch {
      return null;
    }
  };
}

export const heavyCommand = (command, cwd) => isHeavy(command) || heavyGitHook(command, cwd, () => plainReader());

if (process.argv[1] && (fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url) || process.argv[1].endsWith('heavycheck.mjs'))) {
  const [command = '', cwd = process.cwd()] = process.argv.slice(2);
  process.exit(heavyCommand(command, cwd) ? 0 : 1);
}
