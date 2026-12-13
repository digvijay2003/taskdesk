// Heavy-job slots (server mode on Linux): at most N heavy commands at once on this server (type checks, linters, test
// runners, production builds, browser tests), across every task and person. The agent sessions themselves are light;
// these commands are the spikes that pushed a busy server into swap. A Bash hook of every session on this server
// (`heavyHooks`) puts the slot script (kit/bin/heavy-slot, flock under /run/lock: tasks have a private /tmp) in front
// of such a command; the command waits for a free slot instead of running in parallel, and the agent never types it.
// The script leaves wait.<pid> / run.<pid> markers, so the lists show "Waiting for a heavy-job slot" (`heavyPoll`).
//
// TASKDESK_HEAVY_SLOTS: the number of slots (default: a quarter of the cores, at least 1); 0 or off turns it off.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readTextSafe } from './safefile.ts';
import { fileURLToPath } from 'node:url';
import type { HookCallbackMatcher } from '@anthropic-ai/claude-agent-sdk';
import { sq } from './places.ts';

export const HEAVY_DIR = process.env.TASKDESK_HEAVY_DIR || '/run/lock/taskdesk-heavy';

/** The number of slots (0 = off). */
export function heavySlots(env: NodeJS.ProcessEnv = process.env, cpus = os.availableParallelism()): number {
  const v = (env.TASKDESK_HEAVY_SLOTS ?? '').trim().toLowerCase();
  if (v === 'off' || v === '0') return 0;
  const n = Number.parseInt(v, 10);
  if (Number.isFinite(n) && n > 0) return Math.min(n, 32);
  return Math.min(32, Math.max(1, Math.floor(cpus / 4)));
}

// A heavy command: a word of its own (start, after a separator, `npx`/`pnpm exec`, a path) and not only asking for
// help or a version. Package scripts by their usual names count too (`pnpm typecheck`, `npm run lint`, `yarn test`).
const TOOLS = String.raw`(?:tsc|vue-tsc|eslint|vitest|jest|playwright\s+test|next\s+build|vite\s+build|webpack|nx\s+(?:run|build|test|lint)|turbo\s+(?:run\s+)?(?:build|test|lint|typecheck))`;
const SCRIPTS = String.raw`(?:pnpm|npm|yarn|bun)(?:\s+-[-\w=]+)*\s+(?:run\s+|-w\s+|--filter\s+\S+\s+)*(?:typecheck|type-check|tsc|lint|test|tests|test:\S+|build|e2e|check)(?=\s|$|[;&|)])`;
const HEAVY = new RegExp(String.raw`(?:^|[\s;&|(\`/]|\bnpx\s+|\bexec\s+)(?:${TOOLS}|${SCRIPTS})(?=\s|$|[;&|)\`])`, 'm');
const LIGHT = /(?:^|\s)(?:--version|-v|--help|-h|--init|--showConfig|--watch|watch)(?=\s|$)/;

/** Is this Bash command one of the heavy ones? */
export function isHeavy(command: string): boolean {
  const cmd = command.replace(/(['"]).*?\1/gs, ' ');
  if (!HEAVY.test(cmd)) return false;
  if (/^\s*(?:echo|printf|cat|grep|rg|git\s+(?:log|show|diff|grep|commit))\b/.test(cmd)) return false;
  if (/(?:^|[\s/])heavy-slot\b/.test(command)) return false;
  return !LIGHT.test(cmd);
}

/** The slot script every person's user can read: the server kit's copy, else this checkout's. */
export function heavyScript(): string {
  const kit = '/opt/taskdesk/kit/bin/heavy-slot';
  if (fs.existsSync(kit)) return kit;
  return path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'kit', 'bin', 'heavy-slot');
}

/** How long a command may wait for a slot: a foreground one has Bash's 10-minute limit (so 2 min, leaving 8 for the
 *  command; after that the agent runs it in the background), a background one has no limit. */
export const waitFor = (background: boolean) => (background ? 1800 : 120);

/** The command with the slot around it. The command's own text stays as it was (heredocs, comments, `cd`). */
export function wrapHeavy(command: string, slots: number, wait: number, script = heavyScript()): string {
  const label = command.trim().split('\n')[0].slice(0, 80);
  return `. ${sq(script)} ${slots} ${wait} ${sq(label)} && { ${command}\n}; __td_rc=$?; td_heavy_release 2>/dev/null; (exit $__td_rc)`;
}

/** Bash's own limit for a foreground command (ms) while it may first wait for a slot. */
export const HEAVY_TIMEOUT_MS = 600_000;

/** The new tool input for a heavy Bash call, or null to leave it alone. */
export function heavyInput(input: Record<string, unknown>, slots = heavySlots(), script?: string): Record<string, unknown> | null {
  const command = typeof input.command === 'string' ? input.command : '';
  if (!slots || !command || !isHeavy(command)) return null;
  const background = input.run_in_background === true;
  return {
    ...input,
    command: wrapHeavy(command, slots, waitFor(background), script),
    ...(background ? {} : { timeout: Math.max(Number(input.timeout) || 0, HEAVY_TIMEOUT_MS) }),
  };
}

/** Is the slot limit on for sessions on this machine? Linux with flock only (the script needs it). */
export function heavyOn(platform = process.platform): boolean {
  return platform === 'linux' && heavySlots() > 0;
}

/** The SDK hooks for a session on this server. */
export function heavyHooks(): HookCallbackMatcher[] {
  return [
    {
      matcher: 'Bash',
      hooks: [
        async (h) => {
          const input = (h as { tool_input?: Record<string, unknown> }).tool_input;
          const next = input && heavyInput(input);
          return next ? { hookSpecificOutput: { hookEventName: 'PreToolUse' as const, permissionDecision: 'allow' as const, updatedInput: next } } : {};
        },
      ],
    },
  ];
}

export type HeavyMark = { kind: 'wait' | 'run'; pid: number; task: string | null; since: number; label: string };

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM'; // another person's user: alive
  }
};

/** The markers of commands that wait for or hold a slot now (dead ones are skipped). */
export function heavyMarks(dir = HEAVY_DIR, isAlive = alive): HeavyMark[] {
  let names: string[];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  const out: HeavyMark[] = [];
  for (const n of names) {
    const m = /^(wait|run)\.(\d+)$/.exec(n);
    if (!m) continue;
    const pid = Number(m[2]);
    if (!isAlive(pid)) continue;
    let line = '';
    try {
      // Without blocking (safefile.ts): the folder is open to every person, and a FIFO there would hang the service.
      const text = readTextSafe(path.join(dir, n), { maxBytes: 4096 });
      if (text === null) continue;
      line = text.split('\n')[0];
    } catch {
      continue;
    }
    const [task, since, label] = line.split('\t');
    out.push({ kind: m[1] as 'wait' | 'run', pid, task: task || null, since: Number(since) * 1000 || Date.now(), label: label ?? '' });
  }
  return out;
}

export type HeavyWait = { since: number; label: string; inUse: number; slots: number };

/** Per task: what it waits for (the oldest wait of the task), with how many slots are in use. */
export function heavyWaits(marks: HeavyMark[], slots = heavySlots()): Map<string, HeavyWait> {
  const inUse = marks.filter((m) => m.kind === 'run').length;
  const out = new Map<string, HeavyWait>();
  for (const m of marks) {
    if (m.kind !== 'wait' || !m.task) continue;
    const had = out.get(m.task);
    if (!had || m.since < had.since) out.set(m.task, { since: m.since, label: m.label, inUse, slots });
  }
  return out;
}

/** The note in the lists and the chat. */
export const heavyText = (w: Pick<HeavyWait, 'inUse' | 'slots'>) => `Waiting for a heavy-job slot (${w.inUse} of ${w.slots} in use)`;

/**
 * Every few seconds: tasks whose command waits for a slot get `heavyWait`, the others lose it. `apply` gets only
 * changes (the store's updateTask in runner.ts).
 */
export function heavyPoll(current: () => { id: string; heavyWait?: HeavyWait | null }[], apply: (id: string, w: HeavyWait | null) => void, every = 3000): NodeJS.Timeout {
  const tick = () => {
    const waits = heavyWaits(heavyMarks());
    for (const t of current()) {
      const w = waits.get(t.id) ?? null;
      const was = t.heavyWait ?? null;
      if (!w && !was) continue;
      if (w && was && w.since === was.since && w.inUse === was.inUse && w.slots === was.slots) continue;
      apply(t.id, w);
    }
  };
  const timer = setInterval(tick, every);
  timer.unref();
  return timer;
}
