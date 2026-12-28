// "Install local dictation" on a server (server mode): whisper.cpp and its model, built and set up by root. The service
// runs as the unprivileged user `taskdesk` and never gets root, and sudo does not work in agent sessions or the
// embedded terminal, so it works like the server updates (serverupdate.ts) and the security hardening
// (serversecurity.ts): the two sides talk through files only.
//
// - the request, written here into <data>/dictation/request (the service's own folder): one plain word, `install`.
//   A path unit (deploy/taskdesk-dictation.path) starts deploy/taskdesk-dictation.service, which runs
//   scripts/server/dictation.sh --from-request as root; it reads the word, checks it against its own list and deletes
//   the file. It builds whisper.cpp from a pinned release, downloads the model (both checked by SHA-256), sets
//   TASKDESK_DICTATION=1 in /etc/taskdesk/env and restarts Dreamshift only when that was 0 before (dictate.ts looks for
//   whisper-server at each use, so otherwise the mic shows without a restart).
// - the state, written by dictation.sh into /var/lib/taskdesk-dictation/status.json (root-owned, readable here).
//
// Who: an admin, by their own click. An agent that asks only puts a card up (`proposeDictation`, proposal kind
// `dictation`), which Dreamshift applies on an admin's click (routes/tasks.ts).
import fs from 'node:fs';
import path from 'node:path';
import { caps } from './mode.ts';
import { localDictation } from './dictate.ts';
import { DATA_DIR, addEvent, getEvents } from './store.ts';

export const DICTATION_STATUS = process.env.TASKDESK_DICTATION_STATUS ?? '/var/lib/taskdesk-dictation/status.json';
export const DICTATION_DIR = path.join(DATA_DIR, 'dictation');
/** The root unit's state folder: install-server.sh makes it with the units, so it says the root side is set up. */
const STATE_DIR = path.dirname(DICTATION_STATUS);

type RunState = 'running' | 'done' | 'failed';
const RUN_STATES: RunState[] = ['running', 'done', 'failed'];

export type ServerDictation = {
  /** The root side is set up on this server (install-server.sh has run since it existed). */
  installed: boolean;
  /** Local speech to text works now: whisper-server and its model are here and TASKDESK_DICTATION is not 0. */
  local?: boolean;
  /** The service runs with TASKDESK_DICTATION=0: an install turns it on (with a restart). */
  off?: boolean;
  /** The last install: running, done or failed, with its message and when (ms). */
  state?: RunState;
  message?: string;
  at?: number;
  /** A request waits to be picked up. */
  pending?: boolean;
};

/** The status file as dictation.sh writes it; anything odd in it is left out, never trusted as is. Pure. */
export function parseDictation(text: string | null): Pick<ServerDictation, 'state' | 'message' | 'at'> {
  if (text === null) return {};
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return {};
  }
  if (!raw || typeof raw !== 'object') return {};
  const out: Pick<ServerDictation, 'state' | 'message' | 'at'> = {};
  if (RUN_STATES.includes(raw.state as RunState)) out.state = raw.state as RunState;
  if (typeof raw.message === 'string' && raw.message) out.message = raw.message.slice(0, 400);
  if (typeof raw.at === 'number' && Number.isFinite(raw.at) && raw.at > 0) out.at = raw.at * (raw.at < 1e12 ? 1000 : 1);
  return out;
}

function readText(file: string): string | null {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

export function serverDictation(dir = DICTATION_DIR, status = DICTATION_STATUS, stateDir = STATE_DIR): ServerDictation {
  const s: ServerDictation = { installed: fs.existsSync(stateDir), ...parseDictation(readText(status)) };
  // The server's own whisper.cpp only: a cloud key also gives speech to text, but is not what this installs.
  s.local = localDictation();
  if (!caps.dictation) s.off = true;
  if (readText(path.join(dir, 'request'))?.trim() === 'install') s.pending = true;
  return s;
}

/** A request body → `install`, or an error text. Pure. */
export function dictationRequest(body: Record<string, unknown>): 'install' | string {
  return body.action === 'install' ? 'install' : 'action must be install';
}

/** Leaves the request for the root side (the path unit starts it at once). */
export function requestDictation(dir = DICTATION_DIR): void {
  fs.mkdirSync(dir, { recursive: true, mode: 0o750 });
  const tmp = path.join(dir, `.request.${process.pid}.tmp`);
  fs.writeFileSync(tmp, 'install\n', { mode: 0o640 });
  fs.renameSync(tmp, path.join(dir, 'request'));
}

/** An agent asked for the install: one card in its task, applied on an admin's click (routes/tasks.ts). */
export function proposeDictation(taskId: string): string {
  const open = getEvents(taskId).some((e) => e.kind === 'ask' && !e.answered && !e.closed && e.proposal?.kind === 'dictation');
  if (open) return 'Not asked again: a card about local speech to text is still open. Wait for the person.';
  addEvent(taskId, {
    kind: 'ask',
    question: 'Install local speech to text on this server?',
    context: 'Dreamshift builds whisper.cpp and downloads its model (about 600 MB, a few minutes) as root, then the mic works in every app without a key. If speech to text was turned off here, Dreamshift restarts once; working chats resume.',
    options: [
      { label: 'Install it', reply: 'dictation-yes' },
      { label: 'Not now', reply: 'dictation-no' },
    ],
    links: [],
    commands: [],
    proposal: { kind: 'dictation' },
  });
  return 'Only an admin decides this: Dreamshift put a card up for it in this chat. Do not ask again; Dreamshift tells you the answer.';
}
