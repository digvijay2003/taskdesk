import os from 'node:os';
import path from 'node:path';
import { chatPathOf } from '../web/chatpath.ts';
import { personHome } from './authz.ts';
import { getPerson } from './people.ts';
import { addLocalBrowserPage, getTask, updateTask, type LocalBrowserPage, type Task } from './store.ts';
import { fileLocalBrowserUrl, sourcePath } from './tools.ts';

/** Why a path did not open: the HTTP status and a sentence (the clients show their own short hint). */
export class OpenPathError extends Error {
  code: number;
  constructor(code: number, message: string) {
    super(message);
    this.code = code;
  }
}

/**
 * A file path the person clicked or tapped in the chat's text (`POST /api/tasks/<id>/open-path`): the same file the
 * agent's `ui` open_local_browser `path` would show, with the same checks (localbrowser.ts `localBrowserUrlFor`: no
 * hidden or secret-looking names, no links out of the folder, no home or / as a whole, in multiplayer only the owner's
 * own files; a chat on another computer copies its one file here first). A relative path is from the chat's folder,
 * `~/…` from the owner's home, `:line` is taken off (web/chatpath.ts). The page goes into the chat's page list
 * (`Task.localBrowserPages`) marked `byPerson`, so another device does not open it by itself as an agent's new page.
 */
export async function openPath(task: Task, text: unknown): Promise<LocalBrowserPage> {
  if (task.incognito) throw new OpenPathError(400, 'Not for an incognito chat: it has no folder on this server.');
  const hit = typeof text === 'string' ? chatPathOf(text) : null;
  if (!hit) throw new OpenPathError(400, 'Not a file path.');
  let url: string;
  try {
    url = await fileLocalBrowserUrl(task.id, hit.path);
  } catch (e) {
    throw new OpenPathError(404, (e as Error).message || 'File not found on this server.');
  }
  const owner = task.owner ? getPerson(task.owner) : undefined;
  const home = owner ? personHome(owner) : os.homedir();
  const file = sourcePath(hit.path.replace(/^~(?=\/)/, home), task.cwd);
  const label = path.basename(file.replace(/\/$/, '')) || file;
  const latest = getTask(task.id) ?? task;
  const next = addLocalBrowserPage(latest.localBrowserPages, url, label, Date.now(), file);
  next[0] = { ...next[0], byPerson: true };
  updateTask(task.id, { localBrowserPages: next });
  return next[0];
}
