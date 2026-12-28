// Where this computer's Dreamshift folders are by default, now that they move to the name Dreamshift
// (kit/lib/dreamshift-paths.cjs, docs/dreamshift-paths.md): ~/.dreamshift once moved (~/.taskdesk is then a link to
// it), else ~/.taskdesk. TASKDESK_DATA still overrides the data folder wherever it did.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { configDir, homeDataDir } from '../kit/lib/dreamshift-paths.cjs';

/** The data folder under a home: ~/.dreamshift once moved, else ~/.taskdesk. */
export const homeData = (home: string = os.homedir()): string => homeDataDir(home);
/** The kit's folder under a home: ~/.config/dreamshift once moved, else ~/.config/taskdesk. */
export const homeConfig = (home: string = os.homedir()): string => configDir(home);
/**
 * Every name a data folder goes by: as given, its real path, and the same with the other name of a moved folder
 * (~/.taskdesk and ~/.dreamshift, /srv/taskdesk and /srv/dreamshift). For checks that compare a path a process shows
 * (a Chrome's --user-data-dir, a real path) with the data folder: a process started before the move, or with the
 * old name the unit sets, still shows that one. Only ever widens such a check toward "Dreamshift's own folder".
 */
export function dataDirNames(dir: string): string[] {
  const names = new Set([path.resolve(dir)]);
  try {
    names.add(fs.realpathSync(dir));
  } catch {
    /* not there (yet) */
  }
  // Both separators: a Windows path is C:\Users\…\.taskdesk or C:\srv\taskdesk\…
  const other = (name: string) => (name === 'taskdesk' ? 'dreamshift' : 'taskdesk');
  const swap = (n: string) =>
    n
      .replace(/^(.*[\\/])\.(taskdesk|dreamshift)(?=[\\/]|$)/, (_m, pre: string, name: string) => `${pre}.${other(name)}`)
      .replace(/^(.*[\\/]srv)([\\/])(taskdesk|dreamshift)(?=[\\/]|$)/, (_m, pre: string, sep: string, name: string) => `${pre}${sep}${other(name)}`);
  for (const n of [...names]) names.add(swap(n));
  return [...names];
}
