// Taskdesk memory (docs/memory.md): one memory per person that every engine shares. The store and its rules are in the
// kit (kit/lib/memstore.mjs), because it lives in the person's home and only the person may read it: on a shared server
// every operation runs as them (`taskdesk memory <op> --json` through the wrapper), elsewhere in this process.
//   - Claude Code uses the store natively: its sessions get autoMemoryDirectory = the store (claudeMemorySettings).
//   - Codex, Antigravity and Claude Code on another place get the index at the start of each turn (memoryNote) and the
//     taskdesk tools memory_search, memory_read, memory_save, memory_forget (tools.ts).
//   - Claude Code's own memory folders are imported at start and every 6 hours, and Claude Code outside Taskdesk is
//     pointed at the store too (adoptClaude), so one store holds everything.
// The person picks the mode in Settings › Memory (settings.memory): taskdesk (default), native, off.
import os from 'node:os';
import { runOp, STORE_SETTING, type Brief, type Hit, type Lint, type Note, type NoteMeta, type SaveInput } from '../kit/lib/memstore.mjs';
import { kitJson } from './kit.ts';
import { isMultiplayer, testInstance } from './mode.ts';
import { getPerson, listPeople } from './people.ts';
import { privateMemoryDir, privateMode } from './private.ts';
import { getSettings, type MemoryMode } from './settings.ts';

/** Whose memory: a person on a shared server (null: the one user of this computer); priv: the private side's folder. */
export type MemoryWho = { person: string | null; priv: boolean };

/** TASKDESK_MEMORY=off|native turns Taskdesk's memory off or to native for everyone of this service. */
export function memoryMode(person: string | null, env: NodeJS.ProcessEnv = process.env): MemoryMode {
  const forced = env.TASKDESK_MEMORY;
  if (forced === 'off' || forced === 'native') return forced;
  return getSettings(person).memory;
}

/** The memory of a task's owner. Private sessions (the Mac's private side) keep their own folder. */
export const whoOf = (task: { owner?: string | null; incognito?: boolean }): MemoryWho => ({
  person: isMultiplayer() ? (task.owner ?? null) : null,
  priv: !isMultiplayer() && privateMode(),
});

export type MemoryList = { dir: string; notes: NoteMeta[]; lint: Lint; trash: { name: string; at: number }[] };

/** One store operation as the person (see the file head). Errors carry the store's own words. */
export async function memoryOp(who: MemoryWho, op: 'list', input?: Record<string, unknown>): Promise<MemoryList>;
export async function memoryOp(who: MemoryWho, op: 'get', input: { name: string }): Promise<(Note & { text: string }) | null>;
export async function memoryOp(who: MemoryWho, op: 'search', input: { query: string; limit?: number; project?: string | null }): Promise<Hit[]>;
export async function memoryOp(who: MemoryWho, op: 'brief', input: { project?: string | null; budget?: number }): Promise<Brief>;
export async function memoryOp(who: MemoryWho, op: 'save', input: SaveInput): Promise<{ name: string; created: boolean; updated: boolean }>;
export async function memoryOp(who: MemoryWho, op: 'forget' | 'restore', input: { name: string }): Promise<{ name: string }>;
export async function memoryOp(who: MemoryWho, op: 'lint' | 'reindex' | 'import' | 'adopt' | 'unadopt', input?: Record<string, unknown>): Promise<unknown>;
export async function memoryOp(who: MemoryWho, op: string, input: Record<string, unknown> = {}): Promise<unknown> {
  if (isMultiplayer()) {
    const p = who.person ? getPerson(who.person) : undefined;
    if (!p) throw new Error('This memory has no person on this server.');
    return kitJson(p, ['memory', op], { stdin: JSON.stringify(input), timeoutMs: op === 'import' ? 120_000 : 30_000 });
  }
  return runOp(op, input, { home: os.homedir(), dir: who.priv ? privateMemoryDir() : null });
}

/** What a Claude Code session of the task gets in its settings: the store as its auto memory (taskdesk mode). */
export function claudeMemorySettings(who: MemoryWho): { autoMemoryDirectory: string } | null {
  if (who.priv || memoryMode(who.person) !== 'taskdesk') return null;
  return { autoMemoryDirectory: isMultiplayer() ? STORE_SETTING : (process.env.TASKDESK_MEMORY_DIR || STORE_SETTING) };
}

/** Env of a Claude Code session: off turns Claude Code's own auto memory off too. */
export const claudeMemoryEnv = (who: MemoryWho): Record<string, string> => (!who.priv && memoryMode(who.person) === 'off' ? { CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1' } : {});

/** The index for a turn's prompt (engines without the native memory), cached 30 s per person and folder. */
const briefs = new Map<string, { at: number; brief: Brief }>();
export async function memoryBrief(who: MemoryWho, project: string | null): Promise<Brief | null> {
  if (memoryMode(who.person) !== 'taskdesk') return null;
  const key = `${who.person ?? ''}|${who.priv}|${project ?? ''}`;
  const hit = briefs.get(key);
  if (hit && Date.now() - hit.at < 30_000) return hit.brief;
  try {
    const brief = await memoryOp(who, 'brief', { project });
    briefs.set(key, { at: Date.now(), brief });
    return brief;
  } catch (e) {
    console.error(`memory brief: ${(e as Error).message}`);
    return null;
  }
}
/** A save or forget shows in the next turn's index at once. */
export const memoryChanged = (who: MemoryWho) => {
  for (const k of briefs.keys()) if (k.startsWith(`${who.person ?? ''}|${who.priv}|`)) briefs.delete(k);
};

/**
 * Imports Claude Code's memory folders into the store of every person in taskdesk mode and points Claude Code at it; in
 * the other modes Claude Code gets its own folder back (unadopt). Never on the private side (its own folder, no store).
 */
export async function importAll(): Promise<void> {
  if (!isMultiplayer() && privateMode()) return;
  const people: (string | null)[] = isMultiplayer() ? listPeople().map((p) => p.id) : [null];
  for (const person of people) await applyMode(person);
}

/** One person's mode on disk: taskdesk imports and adopts, native and off only give Claude Code its folder back. */
export async function applyMode(person: string | null): Promise<void> {
  if (!isMultiplayer() && privateMode()) return;
  const who: MemoryWho = { person, priv: false };
  try {
    // A test instance shares the developer's ~/.claude: it imports, but never points Claude Code anywhere (#2964).
    const own = !testInstance();
    if (memoryMode(person) !== 'taskdesk') {
      if (own) await memoryOp(who, 'unadopt');
      return;
    }
    const r = (await memoryOp(who, 'import', { adopt: own })) as { imported: string[]; updated: string[]; secrets?: string[] };
    if (r.imported.length || r.updated.length) console.log(`memory ${person ?? 'me'}: imported ${r.imported.length}, updated ${r.updated.length} from Claude Code`);
    if (r.secrets?.length) console.log(`memory ${person ?? 'me'}: ${r.secrets.length} note(s) with a secret left out of the import`);
    memoryChanged(who);
  } catch (e) {
    console.error(`memory ${person ?? 'me'}: ${(e as Error).message}`);
  }
}

/** At start (after a minute) and every 6 hours. TASKDESK_MEMORY_IMPORT=off skips it. */
export function startMemoryImport() {
  if (process.env.TASKDESK_MEMORY_IMPORT === 'off') return;
  setTimeout(() => void importAll(), 60_000).unref();
  setInterval(() => void importAll(), 6 * 3600_000).unref();
}
