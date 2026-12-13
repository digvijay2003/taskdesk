import type { ChildProcess } from 'node:child_process';
import { createInterface } from 'node:readline';

export type ContextUsage = { used: number; capacity: number };

export function codexUsage(params: Record<string, unknown> | undefined, threadId: string): ContextUsage | undefined {
  if (params?.threadId !== threadId) return;
  const usage = params.tokenUsage as { last?: { totalTokens?: unknown }; modelContextWindow?: unknown } | undefined;
  const used = usage?.last?.totalTokens;
  const capacity = usage?.modelContextWindow;
  if (typeof used === 'number' && Number.isSafeInteger(used) && used >= 0
    && typeof capacity === 'number' && Number.isSafeInteger(capacity) && capacity > 0) return { used, capacity };
}

/** A manual compaction the person asked for: `/compact`, alone or with instructions after it (what to keep). null: a
 *  plain message ("/compacting is slow" is not a command). */
export function compactRequest(message: string): { instructions: string } | null {
  const m = message.trim().match(/^\/compact(?:\s+([\s\S]*))?$/);
  return m ? { instructions: (m[1] ?? '').trim() } : null;
}

/** Where a Codex rewind to a message cuts the thread: before that message's own turn, on the thread the task runs now.
 *  The first message's turn too (the thread is then empty), the last one's too (only that turn goes). A position on
 *  another thread (an older session of the task) would cut a thread the task no longer runs, so it is no rewind point. */
export function codexRewindPoint(position: { threadId: string; parentId?: string; turnId?: string } | undefined, current: string | null | undefined): { threadId: string; beforeTurnId: string } | null {
  if (!position?.turnId || !current || position.threadId !== current) return null;
  return { threadId: position.threadId, beforeTurnId: position.turnId };
}

type Operation =
  | { kind: 'context' }
  | { kind: 'compact'; signal: AbortSignal }
  | { kind: 'lastTurn' }
  | { kind: 'fork'; lastTurnId: string }
  | { kind: 'revert'; beforeTurnId: string };

type Result = { usage?: ContextUsage; id?: string; rollout?: string };

export async function readCodexContext(child: ChildProcess, threadId: string) {
  return (await threadOperation(child, threadId, { kind: 'context' }))?.usage;
}

export async function compactCodexThread(child: ChildProcess, threadId: string, signal: AbortSignal) {
  return threadOperation(child, threadId, { kind: 'compact', signal });
}

export async function lastCodexTurn(child: ChildProcess, threadId: string) {
  const result = await threadOperation(child, threadId, { kind: 'lastTurn' });
  return result?.id ? { id: result.id, rollout: result.rollout } : undefined;
}

export async function forkCodexThread(child: ChildProcess, threadId: string, lastTurnId: string) {
  return (await threadOperation(child, threadId, { kind: 'fork', lastTurnId }))?.id;
}

export async function revertCodexThread(child: ChildProcess, threadId: string, beforeTurnId: string) {
  return !!await threadOperation(child, threadId, { kind: 'revert', beforeTurnId });
}

async function threadOperation(child: ChildProcess, threadId: string, operation: Operation): Promise<Result | undefined> {
  const compact = operation.kind === 'compact' ? operation.signal : undefined;
  const { stdin, stdout, stderr } = child;
  if (!stdin || !stdout) {
    child.kill();
    return;
  }
  const lines = createInterface({ input: stdout, crlfDelay: Infinity });
  stderr?.resume();
  return new Promise((resolve) => {
    let finished = false;
    let usage: ContextUsage | undefined;
    let compactTurn: string | undefined;
    let rollout: string | undefined;
    const abort = () => finish();
    const finish = (result?: Result) => {
      if (finished) return;
      finished = true;
      compact?.removeEventListener('abort', abort);
      clearTimeout(timer);
      lines.close();
      child.kill();
      resolve(result);
    };
    // Revert rewrites Codex's stored history, and a turn lookup decides a rewind point: give them time to answer (a
    // slow start through the run-as wrapper), so we never give up after Codex already changed the thread.
    const timer = setTimeout(finish, compact ? 180_000 : operation.kind === 'context' ? 6000 : 30_000);
    child.once('error', () => finish());
    child.once('exit', () => finish());
    stdin.on('error', () => finish());
    const send = (message: object) => stdin.write(JSON.stringify(message) + '\n');
    lines.on('line', (line) => {
      try {
        const m = JSON.parse(line);
        if (m.id === 1 && m.result) {
          send({ method: 'initialized' });
          if (operation.kind === 'fork') {
            send({ id: 3, method: 'thread/fork', params: { threadId, lastTurnId: operation.lastTurnId, excludeTurns: true } });
          } else {
            send({ id: 2, method: 'thread/resume', params: { threadId, excludeTurns: true } });
          }
        } else if (m.id === 2 && m.result && compact) {
          send({ id: 3, method: 'thread/compact/start', params: { threadId } });
        } else if (m.id === 2 && m.result && operation.kind === 'lastTurn') {
          if (m.result.thread?.id === threadId && typeof m.result.thread.path === 'string') rollout = m.result.thread.path;
          send({ id: 3, method: 'thread/turns/list', params: { threadId, limit: 1 } });
        } else if (m.id === 2 && m.result && operation.kind === 'revert') {
          send({ id: 3, method: 'thread/revert', params: { threadId, beforeTurnId: operation.beforeTurnId } });
        } else if (m.id === 3 && m.result && operation.kind === 'revert') {
          finish(m.result.thread?.id === threadId ? {} : undefined);
        } else if (m.id === 3 && m.result && (operation.kind === 'lastTurn' || operation.kind === 'fork')) {
          const turn = m.result.data?.[0];
          const id = operation.kind === 'fork' ? m.result.thread?.id : turn?.status === 'completed' ? turn.id : null;
          finish(typeof id === 'string' && id && id !== threadId ? { id, ...(rollout && { rollout }) } : undefined);
        } else if (m.error && (m.id === 1 || m.id === 2 || m.id === 3)) {
          finish();
        } else if (m.method === 'thread/tokenUsage/updated') {
          const report = codexUsage(m.params, threadId);
          if (report) {
            usage = report;
            if (operation.kind === 'context') finish({ usage });
          }
        } else if (compact && m.params?.threadId === threadId) {
          if (m.method === 'turn/started') {
            compactTurn = m.params.turn?.id;
            usage = undefined;
          } else if (m.method === 'turn/completed' && compactTurn && m.params.turn?.id === compactTurn) {
            finish(m.params.turn.status === 'completed' ? { usage } : undefined);
          }
        }
      } catch {
        // Ignore stray CLI output.
      }
    });
    compact?.addEventListener('abort', abort, { once: true });
    if (compact?.aborted) return finish();
    send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'taskdesk', version: '1' }, capabilities: null } });
  });
}
