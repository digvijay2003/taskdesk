// The kit's command line: where the kit is (`taskdesk`) and how a shell here runs it. A POSIX shell runs the script
// through its shebang; Windows has no shebang and its shell is cmd.exe (server/terminal.ts), which takes one command
// line of double-quoted words and no single quotes, so there the kit runs through node.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isServer } from './mode.ts';

/** The kit's command, `dreamshift` (its old name `taskdesk` is a shim until 2027-06-30, kit/lib/cliname.mjs). */
export const KIT_COMMAND = 'dreamshift';

/** Where the kit is (its `dreamshift` command): on a server the copy every person can run, else this checkout's. */
export const kitDir = () => (isServer() ? '/opt/taskdesk/kit' : path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'kit'));

/** The kit's command file in this kit. */
export const kitBin = (): string => path.join(kitDir(), 'bin', KIT_COMMAND);

/** The kit on its own, as a shell here runs it (`'…/bin/dreamshift'` on POSIX, `node …\bin\dreamshift` on Windows). */
const kitPart = (): string => (process.platform === 'win32' ? `"${process.execPath}" "${kitBin()}"` : `'${kitDir()}/bin/${KIT_COMMAND}'`);

// COMPAT-UNTIL 2027-07-01: installs from before the rename with only the taskdesk link (CLI_COMPAT_UNTIL)
/** The kit's command on this user's PATH as install.sh links it: ~/.local/bin/dreamshift, else the old name's link
 *  (an install from before the rename), else null. */
export function kitLink(home = os.homedir(), exists = fs.existsSync): string | null {
  for (const name of [KIT_COMMAND, 'taskdesk']) {
    const p = path.join(home, '.local', 'bin', name);
    if (exists(p)) return p;
  }
  return null;
}

/** A kit command line for a shell to run (`taskdesk …`): the script itself on POSIX, through node on Windows. `args`
 *  is the kit's own command line (`github login`, `login <name>`), its words already plain and safe unquoted; without
 *  any, the kit on its own (a command that adds its own words, providers.ts `keyCommand`). */
export const kitCommandLine = (args = ''): string => [kitPart(), args].filter(Boolean).join(' ');
