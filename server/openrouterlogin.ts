import { createHash, randomBytes } from 'node:crypto';

const LIFETIME_MS = 10 * 60_000;
export const OPENROUTER_CALLBACK = '/oauth/cb/openrouter';

type Pending = { state: string; verifier: string; provider: string; origin: string; expires: number };
const pending = new Map<string | null, Pending>();

export function openRouterLogin(person: string | null, provider: string, origin: string, now = Date.now()): string {
  for (const [owner, flow] of pending) {
    if (flow.expires <= now) pending.delete(owner);
  }
  const state = randomBytes(24).toString('base64url');
  const verifier = randomBytes(32).toString('base64url');
  const callback = new URL(OPENROUTER_CALLBACK, origin);
  callback.searchParams.set('state', state);
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const authorize = new URL('https://openrouter.ai/auth');
  authorize.search = new URLSearchParams({
    callback_url: callback.href,
    code_challenge: challenge,
    code_challenge_method: 'S256',
  }).toString();
  pending.set(person, { state, verifier, provider, origin: callback.origin, expires: now + LIFETIME_MS });
  return authorize.href;
}

export function takeOpenRouterLogin(person: string | null, host: string, state: string | null, now = Date.now()) {
  const flow = pending.get(person);
  if (!flow || flow.expires <= now || flow.state !== state || new URL(flow.origin).host !== host) return null;
  pending.delete(person);
  return flow;
}

/**
 * The flow a callback on the server's own sign-in address answers (signinreturn.ts): that listener knows no person, so
 * the flow is found by its state (random, single use, 10 min) and must have been started for that address.
 */
export function takeOpenRouterByState(host: string, state: string | null, now = Date.now()): { person: string | null; flow: Pending } | null {
  if (!state) return null;
  for (const [person, flow] of pending) {
    if (flow.state !== state) continue;
    pending.delete(person);
    return flow.expires > now && new URL(flow.origin).host === host ? { person, flow } : null;
  }
  return null;
}

export async function exchangeOpenRouterCode(code: string, verifier: string, send = fetch): Promise<string> {
  const response = await send('https://openrouter.ai/api/v1/auth/keys', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code, code_verifier: verifier, code_challenge_method: 'S256' }),
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error('OpenRouter did not authorize the connection.');
  const result = await response.json() as { key?: unknown };
  if (typeof result.key !== 'string' || !result.key.trim()) throw new Error('OpenRouter did not return a key.');
  return result.key;
}
