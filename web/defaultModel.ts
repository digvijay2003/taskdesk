// Pure helpers for the default model cache and NewSession's model resolution (tested in defaultModel.test.ts).
import type { Model, ProviderKind, ProviderStatus } from './api.ts';
import { t } from './i18n.ts';

export type ModelPick = { provider: string; model: string };

/** "Automatic" (server/modelroute.ts): Taskdesk picks a subscription and its strong or fast model per task. */
export const AUTO_PICK: ModelPick = { provider: 'auto', model: 'auto' };
export const isAutoPick = (p: ModelPick | null | undefined): boolean => !!p && (p.provider === 'auto' || p.model === 'auto');

/** Tiny localStorage snapshot of the person's last known default model, so cold loads never flash "Automatic". */
export type SavedDefault = {
  use: ModelPick;
  modelLabel?: string;
  providerName?: string;
  providerKind?: ProviderKind;
};

const KINDS: ReadonlySet<string> = new Set<ProviderKind>(['claude', 'openrouter', 'codex', 'antigravity', 'acp', 'ollama', 'lmstudio', 'anthropic']);

export function parseSavedDefault(raw: string | null): SavedDefault | null {
  if (!raw) return null;
  try {
    const o = JSON.parse(raw) as Record<string, unknown>;
    if (!o || typeof o !== 'object') return null;
    const u = o.use as Record<string, unknown> | undefined;
    if (!u || typeof u !== 'object' || typeof u.provider !== 'string' || typeof u.model !== 'string' || !u.provider) return null;
    return {
      use: { provider: u.provider, model: u.model },
      ...(typeof o.modelLabel === 'string' && o.modelLabel ? { modelLabel: o.modelLabel } : {}),
      ...(typeof o.providerName === 'string' && o.providerName ? { providerName: o.providerName } : {}),
      ...(typeof o.providerKind === 'string' && KINDS.has(o.providerKind) ? { providerKind: o.providerKind as ProviderKind } : {}),
    };
  } catch {
    return null;
  }
}

export function serializeSavedDefault(
  use: ModelPick,
  models: Model[],
  providers: Pick<ProviderStatus, 'id' | 'name' | 'kind'>[],
  prev?: SavedDefault | null,
): SavedDefault {
  if (isAutoPick(use)) return { use: AUTO_PICK };
  const pid = use.provider || 'claude';
  const m = models.find((x) => x.provider === pid && x.id === use.model);
  const prov = providers.find((x) => x.id === pid);
  const sameModel = prev && prev.use.provider === use.provider && prev.use.model === use.model;
  const sameProv = prev && prev.use.provider === use.provider;
  const modelLabel = m?.label ?? (sameModel ? prev.modelLabel : undefined);
  const providerName = prov?.name ?? (sameProv ? prev.providerName : undefined);
  const providerKind = prov?.kind ?? (sameProv ? prev.providerKind : undefined);
  return {
    use: { provider: use.provider, model: use.model },
    ...(modelLabel ? { modelLabel } : {}),
    ...(providerName ? { providerName } : {}),
    ...(providerKind ? { providerKind } : {}),
  };
}

/** "Opus 5.5", "qwen3-coder · OpenRouter": what a task runs on, short. Falls back to `saved` before lists load. */
export function formatModelName(
  models: Model[],
  providers: Pick<ProviderStatus, 'id' | 'name'>[],
  p: ModelPick,
  saved?: SavedDefault | null,
): string {
  if (isAutoPick(p)) return t('Automatic');
  const pid = p.provider || 'claude';
  const m = models.find((x) => x.provider === pid && x.id === p.model);
  const prov = providers.find((x) => x.id === pid);
  const savedLabel = !m && saved && saved.use.provider === pid && saved.use.model === p.model ? saved.modelLabel : undefined;
  const savedProv = !prov && saved && saved.use.provider === pid ? saved.providerName : undefined;
  const raw = m?.label ?? savedLabel ?? (p.model || t('Default model'));
  const name = raw.includes('/') ? raw.split('/').slice(1).join('/') : raw;
  return !p.provider || p.provider === 'claude' ? name : `${name} · ${prov?.name ?? savedProv ?? p.provider}`;
}

/** Effective model for NewSession: explicit pick wins, else default; incognito constrains to providers with a box
 *  (`incognitoOk`, the provider's caps.incognito; Claude by default). Null while unknown. */
export function resolveSessionModel(picked: ModelPick | null, defaultModel: ModelPick | null, incognito: boolean, incognitoOk: (provider: string) => boolean = (p) => p === 'claude'): ModelPick | null {
  const base = picked ?? defaultModel;
  if (!base) return null;
  if (incognito && base.provider !== 'claude' && !isAutoPick(base) && !incognitoOk(base.provider)) return { provider: 'claude', model: 'opus' };
  return base;
}

/** Fields for POST /api/tasks: when neither picked nor loaded yet, omit provider/model so the server uses getSettings().use. */
export function createModelFields(picked: ModelPick | null, defaultModel: ModelPick | null, incognito: boolean, incognitoOk?: (provider: string) => boolean): { model: string; provider?: string } {
  const m = resolveSessionModel(picked, defaultModel, incognito, incognitoOk);
  if (!m) return { model: '' };
  if (incognito) return { model: m.model, provider: isAutoPick(m) ? 'auto' : m.provider || 'claude' };
  return { model: m.model, provider: m.provider };
}

type FallbackProvider = Pick<ProviderStatus, 'id' | 'kind' | 'name' | 'ready' | 'status' | 'baseUrl' | 'limitedUntil' | 'usage'>;

const providerExhausted = (p: FallbackProvider, now: number) =>
  (!!p.limitedUntil && p.limitedUntil > now) || !!p.usage?.some((u) => u.pct >= 100 && (!u.resetsAt || u.resetsAt > now));

const isCreditProvider = (p: FallbackProvider) =>
  p.kind === 'openrouter' || p.kind === 'anthropic' || (p.kind === 'codex' && (!!p.baseUrl || /^OpenAI API key\b/i.test(p.status)));

/** Ready, non-exhausted resetting/flat-rate providers other than Claude and `current` (Codex plan, Antigravity, local). */
export function freeFallbacks(providers: FallbackProvider[], current: string | undefined, now = Date.now()): FallbackProvider[] {
  const cur = current || 'claude';
  const rank = (k: ProviderKind) => (k === 'codex' ? 0 : k === 'antigravity' ? 1 : 2);
  return providers
    .filter((p) => p.id !== cur && p.kind !== 'claude' && p.ready && !providerExhausted(p, now) && !isCreditProvider(p))
    .sort((a, b) => rank(a.kind) - rank(b.kind));
}

/** Ready, non-limited pay-per-use providers the person can click to continue a limited task.
 * Only offered once no resetting/flat-rate fallback (Codex plan, Antigravity, local) is available. */
export function creditFallbacks(providers: FallbackProvider[], current: string | undefined, now = Date.now()): FallbackProvider[] {
  if (freeFallbacks(providers, current, now).length > 0) return [];
  const cur = current || 'claude';
  const rank = (k: ProviderKind) => (k === 'openrouter' ? 0 : k === 'anthropic' ? 1 : 2);
  return providers
    .filter((p) => p.id !== cur && p.ready && !providerExhausted(p, now) && isCreditProvider(p))
    .sort((a, b) => rank(a.kind) - rank(b.kind));
}

/** Short credit balance from a provider status string ("Key works · $49.76 left" → "$49.76 left"). */
export function creditBalance(status: string): string | null {
  return status.match(/\$\d[\d,.]*\s+left\b/i)?.[0] ?? null;
}
