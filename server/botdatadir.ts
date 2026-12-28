// Where a new Bot's folder goes (docs/bots.md "Folder", docs/dreamshift-paths.md): under ~/.dreamshift once the home
// it lands in has moved to the name Dreamshift, else under ~/.taskdesk. The old name is right in every state (before
// the move a folder, after it the link), so whenever this is not sure it gives that one: a Bot folder made by hand under
// a ~/.dreamshift that is not there yet would make that folder first and stop the move (the engine never moves over
// a folder of the new name).
import os from 'node:os';
import path from 'node:path';
import type { BotDataDir } from '../web/botdir.ts';
import { personHome } from './authz.ts';
import { homeData } from './datahome.ts';
import { getPerson, isMultiplayer } from './people.ts';
import type { Task } from './store.ts';

/** The data folder name for a new Bot of this task. Only a task that runs on this machine is looked at (makeBotDir
 *  makes its folder here: in the owner's home on a shared server, else in this user's); on another place the agent
 *  makes the folder there, in a home this machine cannot see, so it gets the old name. `home` is for tests. */
export function botDataDirFor(task: Pick<Task, 'owner' | 'place'>, home?: string): BotDataDir {
  if (task.place && task.place !== 'mac') return '.taskdesk';
  const owner = !home && isMultiplayer() && task.owner ? getPerson(task.owner) : null;
  const h = home ?? (owner ? personHome(owner) : os.homedir());
  return path.basename(homeData(h)) === '.dreamshift' ? '.dreamshift' : '.taskdesk';
}
