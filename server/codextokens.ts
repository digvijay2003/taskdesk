// The Codex token broker: a teammate's Codex runs on the owner's shared ChatGPT sign-in without a copy of it.
//
// A ChatGPT refresh token can be used once. A copy of the owner's auth.json (deploy/taskdesk-as --shared-from) that
// renews itself leaves the owner's original with a used refresh token, and both are signed out. So a teammate's
// app-server turn and Codex calls run in their own Codex home with no auth.json in it, and Dreamshift hands Codex the
// owner's access token through Codex's external sign-in (`account/login/start` type `chatgptAuthTokens`, which needs
// `experimentalApi`). When the token is about to expire, or Codex asks for a new one
// (`account/chatgptAuthTokens/refresh`), the broker renews the owner's own login as the owner (codexfresh.ts
// `renewNow`: Codex's own refresh, one at a time per login) and reads the new token. The owner's auth.json stays the only
// holder of the refresh token. Only `codex exec` (the fallback transport) still runs on a copy; codexfresh.ts keeps
// that copy young.
import type { Provider } from './providers.ts';
import { accountOf, readCodexTokens } from './providers.ts';
import { personOf, renewNow } from './codexfresh.ts';
export type { CodexAuth, CodexTokens } from './codexauth.ts';

import type { CodexAuth, CodexTokens } from './codexauth.ts';

type Read = CodexTokens & { exp: number | null };
export type TokenDeps = {
  read: (person: string, account?: string) => Promise<Read | null>;
  renew: (p: Pick<Provider, 'id' | 'kind'>, person: string) => Promise<boolean>;
  now: () => number;
  /** How long Codex's refresh request may wait for an answer (Codex gives up after about 10 s). */
  answerWithinMs?: number;
  /** Live check that the sharing grant still holds (when revoked mid-session, no more owner tokens go out). */
  allowed?: () => boolean;
};

/** A token this close to its expiry is renewed before it goes to Codex: well before, so Codex rarely has to ask. */
export const EXPIRY_MARGIN_MS = 30 * 60_000;
/** A read token is used again for at most this long (the owner's own Codex may renew the file meanwhile). */
const CACHE_MS = 10 * 60_000;
/** After a renewal (that worked or failed), a request within this time only reads the file again (several turns asking
 *  at once must not renew the same login over and over). */
const TRIED_RECENTLY_MS = 60_000;
/** Codex drops its refresh request after about 10 s and ignores a late answer: answer within this, let the renewal go on. */
export const ANSWER_WITHIN_MS = 8_000;
/** Two requests in the same turn can both get 401 on the old token and ask for a refresh right after each other; the
 *  second one within this window gets the token the first just renewed to. */
const CONCURRENT_401_MS = 10_000;

const cache = new Map<string, { tokens: Read; at: number }>();
/** The last renewal of each login (`<person>/<provider>`): when it ended and whether it worked. */
const tried = new Map<string, { at: number; ok: boolean }>();
const renewing = new Map<string, Promise<boolean>>();

const liveDeps: TokenDeps = { read: readCodexTokens, renew: renewNow, now: Date.now };

function fresh(r: Read | null, now: number): r is Read {
  return !!r && (r.exp === null || r.exp - now > EXPIRY_MARGIN_MS);
}
/** Still accepted by ChatGPT (a minute to spare), though due for a renewal. */
function usable(r: Read | null, now: number): r is Read {
  return !!r && (r.exp === null || r.exp - now > 60_000);
}

const strip = (r: Read): CodexTokens => ({ accessToken: r.accessToken, chatgptAccountId: r.chatgptAccountId, chatgptPlanType: r.chatgptPlanType });

const LATE = Symbol('late');
function withinOrLate<T>(job: Promise<T>, ms: number, signal?: AbortSignal): Promise<T | typeof LATE> {
  if (signal?.aborted) return Promise.resolve(LATE);
  let timer: NodeJS.Timeout | undefined;
  let onAbort: (() => void) | undefined;
  const late = new Promise<typeof LATE>((resolve) => {
    timer = setTimeout(() => resolve(LATE), ms);
    if (signal) signal.addEventListener('abort', (onAbort = () => resolve(LATE)), { once: true });
  });
  return Promise.race([job, late]).finally(() => {
    clearTimeout(timer);
    if (onAbort) signal?.removeEventListener('abort', onAbort);
  });
}

/** The shared sign-in of `p` from `person` (the owner) for a teammate's Codex (one turn or call). Never copies a file. */
export function sharedCodexAuth(p: Pick<Provider, 'id' | 'kind'>, person: string, deps: TokenDeps = liveDeps): CodexAuth {
  const key = `${person}/${p.id}`;
  const account = accountOf(p as Provider);
  const answerWithin = deps.answerWithinMs ?? ANSWER_WITHIN_MS;
  const name = p.id === 'codex' ? 'Codex' : p.id;
  const signedOut = () => new Error(`The shared ${name} sign-in has no valid login: its owner needs to sign in to ChatGPT again.`);
  const notRenewed = () => new Error(`The shared ${name} sign-in could not be renewed just now; Codex can ask again in a moment.`);
  const checkAllowed = () => {
    if (deps.allowed && !deps.allowed()) throw new Error(`The shared ${name} sign-in is no longer shared with you.`);
  };
  /** The access token this turn handed to Codex last: a refresh request means Codex no longer takes it. */
  let given: string | null = null;
  let refreshed: { to: string; at: number } | null = null;
  const give = (r: Read, store = true) => {
    given = r.accessToken;
    if (store) cache.set(key, { tokens: r, at: deps.now() });
    return strip(r);
  };
  const read = async (): Promise<Read | null> => {
    const r = await deps.read(person, account);
    if (!r) cache.delete(key);
    return r;
  };
  /** One renewal of the owner's login at a time; none again within TRIED_RECENTLY_MS of the last one. Never throws. */
  const renew = (): Promise<boolean> => {
    const running = renewing.get(key);
    if (running) return running;
    const last = tried.get(key);
    if (last && deps.now() - last.at < TRIED_RECENTLY_MS) return Promise.resolve(last.ok);
    const job = Promise.resolve()
      .then(() => deps.renew(p, person))
      .catch(() => false)
      .then((ok) => {
        // Always invalidate cache once a renewal settles (also after a LATE background renewal wrote a new token).
        cache.delete(key);
        tried.set(key, { at: deps.now(), ok });
        return ok;
      })
      .finally(() => renewing.delete(key));
    renewing.set(key, job);
    return job;
  };
  return {
    async tokens(signal?: AbortSignal) {
      checkAllowed();
      if (signal?.aborted) throw new Error('stopped');
      const hit = cache.get(key);
      if (hit && deps.now() - hit.at < CACHE_MS && fresh(hit.tokens, deps.now())) return give(hit.tokens, false);
      const r = await read();
      if (fresh(r, deps.now())) return give(r);
      if (!r) throw signedOut();
      // Due: renew first, but a token that still works goes out when the renewal takes long or fails.
      const ok = await withinOrLate(renew(), answerWithin, signal);
      if (signal?.aborted) throw new Error('stopped');
      const after = ok === LATE ? r : await read();
      if (usable(after, deps.now())) return give(after);
      throw ok === true || !after ? signedOut() : notRenewed();
    },
    async refresh() {
      checkAllowed();
      const deadline = deps.now() + answerWithin;
      cache.delete(key);
      // Capture what Codex rejected before any concurrent refresh in this turn updates `given`.
      const stale = given;
      // A second in-flight HTTP call in the same turn can get 401 on the old token right after the first refresh won.
      if (refreshed && refreshed.to === stale && deps.now() - refreshed.at < CONCURRENT_401_MS) {
        const cur = await read();
        if (cur && cur.accessToken === refreshed.to && usable(cur, deps.now())) return give(cur);
      }
      // The owner's file may hold a newer token already (their own Codex renewed it, or another turn did).
      // On reattach (`stale === null`) we do not know which token Codex holds, so we cannot assume the file is newer.
      const now = await read();
      if (!now) throw signedOut();
      if (stale !== null && now.accessToken !== stale && usable(now, deps.now())) {
        refreshed = { to: now.accessToken, at: deps.now() };
        return give(now);
      }
      const rejected = stale ?? now.accessToken;
      const ok = await withinOrLate(renew(), Math.max(1, deadline - deps.now()));
      if (ok === LATE) throw notRenewed();
      const r = await read();
      if (!r) throw signedOut();
      // Never the token Codex just gave back: it would only ask again.
      if (r.accessToken === rejected || !usable(r, deps.now())) throw ok && !usable(r, deps.now()) ? signedOut() : notRenewed();
      refreshed = { to: r.accessToken, at: deps.now() };
      return give(r);
    },
  };
}

/** The broker for a turn whose sign-in is shared from the Linux user `sourceLinuxUser`; null when that is nobody here. */
export function sharedCodexAuthFrom(p: Pick<Provider, 'id' | 'kind'>, sourceLinuxUser: string, allowed?: () => boolean): CodexAuth | null {
  const person = personOf(sourceLinuxUser);
  return person ? sharedCodexAuth(p, person, allowed ? { ...liveDeps, allowed } : liveDeps) : null;
}

/** Test hook. */
export function resetCodexTokens() {
  cache.clear();
  tried.clear();
  renewing.clear();
}
