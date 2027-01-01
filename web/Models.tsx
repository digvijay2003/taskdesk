// Models and providers for every picker (the picker itself is web/ModelPicker.tsx): the cached lists, labels and the
// default for new tasks.
import { Logo } from './Logo.tsx';
import { useEffect, useState } from 'react';
import { api, logoKey, type EngineCaps, type Model, type ProviderStatus, type SwitchMode, type Task } from './api.ts';
import {
  AUTO_PICK,
  formatModelName,
  isAutoPick,
  parseSavedDefault,
  serializeSavedDefault,
  type ModelPick,
  type SavedDefault,
} from './defaultModel.ts';
import { Button } from './ui.tsx';
import { accountLabel, accountOf, providerOf } from './provideraccount.ts';
import { getLang, translate, useT } from './i18n.ts';
import { onUndone } from './undo.ts';

export type Pick = ModelPick;
export { AUTO_PICK, isAutoPick };


/** "Opus 5.6", "qwen3-coder · OpenRouter": what a task runs on, short. */
export function modelName(models: Model[], providers: ProviderStatus[], p: Pick) {
  return formatModelName(models, providers, p);
}

// Models and providers, loaded once for NewSession, the chat, the panel and the footer (refresh() after a change).
const DEFAULT_KEY = 'default-model';
const readSaved = (): SavedDefault | null => {
  try {
    return parseSavedDefault(localStorage.getItem(DEFAULT_KEY));
  } catch {
    return null;
  }
};
const writeSaved = (s: SavedDefault) => {
  try {
    localStorage.setItem(DEFAULT_KEY, JSON.stringify(s));
  } catch {
    // storage blocked
  }
};

let saved: SavedDefault | null = readSaved();
/** `order` and `modes`: the person's one provider order and each provider's switch mode (GET /api/providers), for the limit banner's offers. */
let cache: { models: Model[]; providers: ProviderStatus[]; use: Pick | null; loaded: boolean; order?: string[]; modes?: Record<string, SwitchMode> } = {
  models: [],
  providers: [],
  use: saved?.use ?? null,
  loaded: false,
};
let useRev = 0;
let refreshSeq = 0;
let loading: Promise<void> | null = null;
const subs = new Set<() => void>();
const notify = () => subs.forEach((f) => f());

function persistUse(use: Pick) {
  saved = serializeSavedDefault(use, cache.models, cache.providers, saved);
  writeSaved(saved);
}

/** Update the cached default model immediately (when changed in ⇧A) so NewSession never flashes the old default. */
export function setCachedUse(use: Pick) {
  useRev++;
  cache = { ...cache, use };
  persistUse(use);
  notify();
}

/** Current revision of the cached default (for callers that fetch providers directly and want to seed the cache). */
export const modelsUseRev = () => useRev;

/** Share freshly loaded models/providers (e.g. from ModelsPage) into the global cache. */
export function seedModels(models: Model[], providers: ProviderStatus[], use?: Pick | null, rev?: number) {
  const nextUse = rev !== undefined && rev !== useRev ? cache.use : (use ?? cache.use);
  cache = { ...cache, models, providers, use: nextUse, loaded: true };
  if (nextUse) persistUse(nextUse);
  notify();
}

/** Fast check of the person's default model via /api/settings (~2 ms, no live provider subprocesses). */
export function syncDefaultModel() {
  const rev = useRev;
  return api
    .settings()
    .then((s) => {
      if (rev !== useRev) return;
      const next = s.use ?? AUTO_PICK;
      const changed = !cache.use || cache.use.provider !== next.provider || cache.use.model !== next.model;
      cache = { ...cache, use: next };
      persistUse(next);
      if (changed) notify();
      if (!isAutoPick(next) && cache.providers.length > 0 && !providerOf(next.provider, cache.providers)) {
        void refreshModels();
      }
    })
    .catch(() => {});
}

export function refreshModels() {
  const rev = useRev;
  const seq = ++refreshSeq;
  // Fast path on cold start: GET /api/settings returns `use` right away while GET /api/providers checks live status.
  void api
    .settings()
    .then((s) => {
      if (rev !== useRev) return;
      const next = s.use ?? AUTO_PICK;
      const changed = !cache.use || cache.use.provider !== next.provider || cache.use.model !== next.model;
      cache = { ...cache, use: next };
      persistUse(next);
      if (changed) notify();
    })
    .catch(() => {});
  loading = Promise.all([api.models(), api.providers()])
    .then(async ([models, r]) => {
      if (seq !== refreshSeq) return;
      // On a fresh server start, providerStatus() populates Antigravity's model list and invalidates modelCache,
      // so the parallel api.models() call may have missed its model labels. Re-fetch once if needed.
      const needAgyModels = r.providers.some((p) => p.kind === 'antigravity' && p.ready && !models.some((m) => m.provider === p.id && m.id));
      const finalModels = needAgyModels ? await api.models().catch(() => models) : models;
      if (seq !== refreshSeq) return;
      const nextUse = rev === useRev ? (r.use ?? AUTO_PICK) : cache.use;
      cache = { models: finalModels, providers: r.providers, use: nextUse, loaded: true, order: r.subscriptions ?? cache.order, modes: r.switchModes ?? cache.modes };
      if (nextUse) persistUse(nextUse);
      notify();
    })
    .catch(() => {
      if (seq !== refreshSeq) return;
      loading = null;
      // A failed load ends the shimmer too (docs/ui.md, "Loading and motion"): the pickers show what they have.
      if (!cache.loaded) { cache = { ...cache, loaded: true }; notify(); }
    });
  return loading;
}

// Z of a provider added (undoapi.ts addProvider): the service has no provider event, so the pickers' cache reloads here.
onUndone('providers', () => void refreshModels());

/** Can the task's provider do this (its engine's caps, server/engines.ts)? Before the list loads, or from an older
 *  server: Claude can, others cannot. Not a hook: reads the cache the hook keeps fresh. */
export function providerCan(id: string | undefined, cap: Exclude<keyof EngineCaps, 'label'>): boolean {
  const p = providerOf(id, cache.providers);
  if (!p) return (id || 'claude') === 'claude';
  return p.caps ? p.caps[cap] : p.engine === 'claude';
}

/** The cached models, providers, label helpers, and the default for new tasks (null only before first load). */
export function useModels() {
  const [, tick] = useState(0);
  useEffect(() => {
    const f = () => tick((n) => n + 1);
    subs.add(f);
    if (!loading) void refreshModels();
    return () => void subs.delete(f);
  }, []);
  return {
    models: cache.models,
    providers: cache.providers,
    use: cache.use,
    loaded: cache.loaded,
    /** The person's one provider order and each provider's switch mode (server/fallback.ts), when known. */
    order: cache.order,
    modes: cache.modes,
    /** The provider's logo key (api.ts logoKey: its kind, an ACP agent's own id). */
    providerKind: (id?: string): string | undefined => {
      const p = providerOf(id, cache.providers);
      return p ? logoKey(p) : saved && saved.use.provider === (id || 'claude') ? saved.providerKind : undefined;
    },
    label: (p: Pick) => formatModelName(cache.models, cache.providers, p, saved),
    taskLabel: (t: { provider?: string; model: string; route?: { pick: string } | null }) => {
      const name = formatModelName(cache.models, cache.providers, { provider: t.provider || 'claude', model: t.model }, saved);
      // Automatic: the model it runs on now, always ("Sonnet 5.6 · Auto"); "Automatic · picking…" for the 2 s before.
      if (!t.route) return name;
      return t.route.pick === 'pending' ? translate(getLang(), 'Automatic · picking…') : `${name} · Auto`;
    },
  };
}

/** What the task runs on; a click opens "Model of this chat" (⌘K → Model). */
export function ModelLabel({ task, button }: { task: Task; button?: boolean }) {
  const tr = useT();
  const { taskLabel, providerKind, providers } = useModels();
  const text = taskLabel(task);
  // A task on one of an agent's accounts names that account in the tooltip (provideraccount.ts).
  const account = accountOf(task.provider, providers);
  // The provider's small logo in front of the name, so Claude, Codex, Gemini … tell apart at a glance.
  const logo = <Logo kind={providerKind(task.provider) ?? (task.provider || 'claude')} size={12} />;
  if (!button) return <span className="model-label">{logo}<span className="model-text">{text}</span></span>;
  return (
    <Button variant="ghost" size="sm" className="link-btn model-btn" data-tip={`${text}${account ? ` · ${accountLabel(account)}` : ''} · ${tr('Change the model of this chat · ⌘K → Model')}`} onClick={() => window.dispatchEvent(new CustomEvent('taskdesk:cmd', { detail: 'model' }))}>
      {logo}
      <span className="model-text">{text}</span>
    </Button>
  );
}
