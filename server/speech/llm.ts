// The AI clean-up of a transcript through a model the person already set up (any text model of their
// providers): Claude (a small call on their Claude login), or an Anthropic-compatible endpoint (OpenRouter, Ollama,
// LM Studio, a custom endpoint) asked directly. Codex, Antigravity and ACP agents are whole agents, not a quick call,
// so they are not offered.
import { KINDS, listProviders, readKeyFor, type Provider } from '../providers.ts';
import { defaultProvider } from '../modelready.ts';
import { openModel } from '../openmodels.ts';

const QUICK_KINDS = new Set(['claude', 'openrouter', 'ollama', 'lmstudio', 'anthropic']);

/** The providers (and their models) the clean-up can use. */
export function cleanupChoices(): { provider: string; name: string; kind: string; models: string[] }[] {
  return listProviders()
    .filter((p) => QUICK_KINDS.has(p.kind))
    .map((p) => ({ provider: p.id, name: p.name, kind: p.kind, models: p.kind === 'claude' ? ['haiku', 'sonnet'] : p.models.filter(Boolean) }));
}

async function anthropicCompatible(p: Provider, model: string, system: string, user: string, person: string | null | undefined, maxTokens: number): Promise<string> {
  const base = (p.baseUrl || KINDS[p.kind as keyof typeof KINDS]?.baseUrl || '').replace(/\/+$/, '').replace(/\/v1$/i, '');
  if (!base) throw new Error(`${p.name} has no address`);
  const key = p.key ? readKeyFor(p.key, person ?? null) : null;
  const res = await fetch(`${base}/v1/messages`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'anthropic-version': '2023-06-01', ...(key ? { authorization: `Bearer ${key}`, 'x-api-key': key } : {}) },
    // Claude models from 5 on think by default, and the thinking takes the whole short budget: no text comes back.
    body: JSON.stringify({ model, max_tokens: maxTokens, temperature: 0, ...(/claude/i.test(model) ? { thinking: { type: 'disabled' } } : {}), system, messages: [{ role: 'user', content: user }] }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`${p.name} ${res.status}: ${(await res.text()).slice(0, 160)}`);
  const body = (await res.json()) as { content?: { type: string; text?: string }[] };
  return (body.content ?? []).filter((c) => c.type === 'text').map((c) => c.text ?? '').join('');
}

/** The clean-up's model when the person picked none: a cheap model of their main provider (the default for new tasks,
 *  `defaultProvider`): Haiku on Claude, the cheap open model on OpenRouter, the chosen model of a local or custom
 *  endpoint. null: the main provider has no quick call (Codex, Antigravity), then the older automatic path runs. */
export function mainCleanupModel(person: string | null | undefined, providers: Provider[] = listProviders(), cheapOpen = () => openModel('cheap')): { provider: string; model: string } | null {
  const use = defaultProvider(person ?? null, providers);
  const p = providers.find((x) => x.id === use.provider);
  if (!p || !QUICK_KINDS.has(p.kind)) return null;
  if (p.kind === 'claude') return { provider: p.id, model: 'haiku' };
  if (p.kind === 'openrouter') return { provider: p.id, model: cheapOpen() };
  const model = use.model || p.models.find(Boolean);
  return model ? { provider: p.id, model } : null;
}

/** One clean-up through the chosen provider and model. `context`: what follows the transcript in the message (the box's
 *  text around the cursor, `boxContext` in dictate.ts). Throws when it cannot run (the caller keeps the raw text). */
export async function providerCleanup(choice: { provider: string; model: string }, system: string, text: string, person: string | null | undefined, context = ''): Promise<string> {
  const p = listProviders().find((x) => x.id === choice.provider);
  if (!p || !QUICK_KINDS.has(p.kind)) throw new Error('The clean-up model is not set up any more');
  const maxTokens = Math.min(4096, Math.round(text.length / 2) + 128);
  const user = `<transcript>\n${text}\n</transcript>${context ? `\n\n${context}` : ''}`;
  let out: string;
  if (p.kind === 'claude') {
    // Imported here: runner.ts imports this module's callers.
    const { askSmall } = await import('../runner.ts');
    out = await askSmall(system, user, undefined, { model: choice.model || 'haiku' });
  } else out = await anthropicCompatible(p, choice.model || p.models.find(Boolean) || '', system, user, person, maxTokens);
  return out.replace(/<\/?transcript>/g, '').trim();
}
