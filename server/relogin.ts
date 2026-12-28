// Helpers kept for historical "Codex re-login" tasks already in a user's task store.
// Automatic agent-driven re-login tasks and prompts were retired in favour of central token refresh,
// proactive expiry warnings, and one-click browser "Sign in again" (login rework, phase 6).
import { getTask, rawEvents, type Task } from './store.ts';
import { isMultiplayer } from './people.ts';
import { accountOf, engineOf, listProviders, type Provider } from './providers.ts';
import { can } from './engines.ts';
import { looksReady, subscriptionsFor } from './modelready.ts';

function repairsCodexAccount(targets: readonly string[], p: Pick<Provider, 'id' | 'kind'>): boolean {
  return p.kind === 'codex' && targets.includes(accountOf(p) ?? 'codex');
}

export function codexReloginTargets(task: Task): readonly string[] {
  const saved = getTask(task.id)?.codexReloginTargets ?? task.codexReloginTargets;
  if (saved) return saved;
  if (!task.prompt.startsWith('Codex re-login for ')) return [];
  return rawEvents(task.id).flatMap((e) => {
    const id = e.kind === 'user' && e.by === 'system'
      ? /^Sign .* \(Codex, provider `([^`]+)`\) in again with ChatGPT, by yourself\./.exec(e.text)?.[1]
      : undefined;
    return id ? [accountOf({ id, kind: 'codex' }) ?? 'codex'] : [];
  });
}

export const blocksReloginProvider = (task: Task, p: Pick<Provider, 'id' | 'kind'>): boolean =>
  p.kind === 'codex' && repairsCodexAccount(codexReloginTargets(task), p);

/** Prefer Claude, then another configured provider. When none fits, Claude can still wait for a usable subscription. */
export function reloginRunner(targets: readonly string[], person: string | null | undefined): { provider: string; model: string } {
  const who = person ?? null;
  const providers = listProviders();
  const ready = (p: Provider) => (!isMultiplayer() || can(engineOf(p), 'sharedServer')) && looksReady(p, who);
  const claude = providers.find((p) => p.kind === 'claude' && ready(p));
  if (claude) return { provider: claude.id, model: 'sonnet' };
  const other = providers.find((p) => p.kind !== 'claude' && p.kind !== 'codex' && ready(p))
    ?? subscriptionsFor(who, providers).find((p) => p.kind === 'codex' && !repairsCodexAccount(targets, p) && ready(p));
  return other ? { provider: other.id, model: '' } : { provider: 'claude', model: 'sonnet' };
}
