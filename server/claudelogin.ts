// A full Claude login for one person's own account, so their tasks get the connectors of their claude.ai account
// (Microsoft 365, Google Drive, … as connected and approved on claude.ai). Claude Code loads those connectors only when
// its token carries the scope `user:mcp_servers`; a `claude setup-token` token has only `user:inference`.
//
// The sign-in is Claude Code's own: the same OAuth client, the claude.ai authorize page and the manual redirect page,
// which shows a code to paste (PKCE, S256). Dreamshift keeps the refresh token in the token store (tokenstore.ts
// `writeFullLogin`) and renews the access token itself, one renewal at a time per account, so parallel sessions never
// race on a rotating refresh token. A session gets only the access token (CLAUDE_CODE_OAUTH_TOKEN, a secret) and the
// scopes (CLAUDE_CODE_OAUTH_SCOPES, plain env); the connector calls go through Anthropic's MCP proxy, and the
// connectors' own sign-ins never leave Anthropic.
//
// The flow's view is the same SetupView as setup-token's (tokenstore.ts), so the app's sign-in steps work unchanged.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { SetupView } from './tokenstore.ts';
import { type FullLogin, readFullLogin, readToken, writeFullLogin } from './tokenstore.ts';

export const CLIENT_ID = '9d1c250a-e61b-44d9-88ed-5944d1962f5e';
const AUTHORIZE_URL = 'https://claude.com/cai/oauth/authorize';
const REDIRECT_URL = 'https://platform.claude.com/oauth/code/callback';
const tokenUrl = () => process.env.TASKDESK_CLAUDE_TOKEN_URL || 'https://platform.claude.com/v1/oauth/token';
/** What Dreamshift asks for, and no more: inference, the profile (email, usage) and the claude.ai connectors. */
export const FULL_SCOPES = ['user:profile', 'user:inference', 'user:mcp_servers'];
export const CONNECTOR_SCOPE = 'user:mcp_servers';
/** Renew when the access token ends within this time: a turn started now still has hours left. */
export const RENEW_BEFORE = 3 * 3600_000;
const FLOW_MS = 15 * 60_000;

let http: typeof fetch = (...a) => fetch(...a);
/** For tests: no request to Anthropic. */
export const _setLoginFetch = (f: typeof fetch | null) => void (http = f ?? ((...a) => fetch(...a)));

const b64url = (b: Buffer) => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** The authorize link of a new sign-in (pure apart from the random values passed in). */
export function authorizeUrl(challenge: string, state: string, loginHint?: string): string {
  const u = new URL(AUTHORIZE_URL);
  u.searchParams.append('code', 'true');
  u.searchParams.append('client_id', CLIENT_ID);
  u.searchParams.append('response_type', 'code');
  u.searchParams.append('redirect_uri', REDIRECT_URL);
  u.searchParams.append('scope', FULL_SCOPES.join(' '));
  u.searchParams.append('code_challenge', challenge);
  u.searchParams.append('code_challenge_method', 'S256');
  u.searchParams.append('state', state);
  if (loginHint) u.searchParams.append('login_hint', loginHint);
  return u.toString();
}

/** The code the callback page shows is `code#state`; a bare code is fine too. */
export function splitCode(pasted: string): { code: string; state: string | null } {
  const v = pasted.trim();
  const i = v.indexOf('#');
  return i < 0 ? { code: v, state: null } : { code: v.slice(0, i), state: v.slice(i + 1) };
}

type TokenAnswer = { access_token?: string; refresh_token?: string; expires_in?: number; refresh_token_expires_in?: number; scope?: string; account?: { email_address?: string } };

async function postToken(body: Record<string, string>): Promise<TokenAnswer> {
  const r = await http(tokenUrl(), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(30_000) });
  if (r.status !== 200) {
    let why = '';
    let code = '';
    try {
      const j = (await r.json()) as { error_description?: string; error?: string | { message?: string; type?: string } };
      code = typeof j.error === 'string' ? j.error : (j.error?.type ?? '');
      why = j.error_description || (typeof j.error === 'string' ? j.error : (j.error?.message ?? ''));
    } catch {
      // no JSON
    }
    const e = new Error(`Claude refused (${r.status}${why ? `: ${why}` : ''}).`);
    (e as Error & { status?: number; grant?: boolean }).status = r.status;
    (e as Error & { grant?: boolean }).grant = code.toLowerCase() === 'invalid_grant' || /invalid_grant/i.test(why);
    throw e;
  }
  return (await r.json()) as TokenAnswer;
}

/** A token answer as what the store keeps; throws when it is not a usable full login. */
export function loginOf(d: TokenAnswer, now: number, before?: FullLogin): { access: string; login: FullLogin; email: string | null } {
  if (!d.access_token || !Number.isFinite(d.expires_in)) throw new Error('Claude sent no usable login.');
  const refresh = d.refresh_token || before?.refreshToken;
  if (!refresh) throw new Error('Claude sent no refresh token.');
  const scopes = typeof d.scope === 'string' && d.scope.trim() ? d.scope.split(/\s+/).filter(Boolean) : (before?.scopes ?? []);
  return {
    access: d.access_token,
    login: { refreshToken: refresh, expiresAt: now + d.expires_in! * 1000, scopes, refreshTokenExpiresAt: typeof d.refresh_token_expires_in === 'number' ? now + d.refresh_token_expires_in * 1000 : (before?.refreshTokenExpiresAt ?? null) },
    email: typeof d.account?.email_address === 'string' ? d.account.email_address.trim().toLowerCase() : null,
  };
}

// ---- Renewal ----

const renewing = new Map<string, Promise<string | null>>();

/** Is the account's access token due for a renewal? */
export const renewDue = (l: FullLogin, now = Date.now()) => l.expiresAt - now < RENEW_BEFORE;

/**
 * The account's access token, renewed first when it ends soon (`force`: now). One renewal per account at a time; the
 * others wait for it. Returns null when the account has no full login. Throws when Claude refuses the renewal
 * (`grant`: the login has ended for good; the person must sign in again).
 */
export function freshToken(accountId: string, force = false, now = Date.now()): Promise<string | null> {
  const login = readFullLogin(accountId);
  if (!login) return Promise.resolve(null);
  const current = readToken(accountId);
  if (!force && current && !renewDue(login, now)) return Promise.resolve(current);
  const running = renewing.get(accountId);
  if (running) return running;
  const p = (async () => {
    const d = await postToken({ grant_type: 'refresh_token', refresh_token: login.refreshToken, client_id: CLIENT_ID, scope: login.scopes.join(' ') });
    const next = loginOf(d, Date.now(), login);
    // Removed during the renewal: its secrets do not come back.
    if (!readFullLogin(accountId)) throw new Error('The account was removed.');
    writeFullLogin(accountId, next.access, next.login);
    return next.access;
  })().finally(() => renewing.delete(accountId));
  renewing.set(accountId, p);
  return p;
}

/** The scopes a session of this account gets as CLAUDE_CODE_OAUTH_SCOPES, or null (not a full login). */
export function scopesOf(accountId: string): string | null {
  const l = readFullLogin(accountId);
  return l && l.scopes.length ? l.scopes.join(' ') : null;
}
export const hasConnectorScope = (accountId: string) => !!readFullLogin(accountId)?.scopes.includes(CONNECTOR_SCOPE);

// ---- The sign-in flow ----

type Flow = SetupView & { verifier: string; oauthState: string; email: string | null; timer: NodeJS.Timeout; onLogin: (access: string, login: FullLogin, email: string | null) => string };
const flows = new Map<string, Flow>();
const view = (f: Flow): SetupView => ({ id: f.id, state: f.state, url: f.url, message: f.message, startedBy: f.startedBy, accountId: f.accountId, startedAt: f.startedAt });

function end(f: Flow, state: SetupView['state'], message: string) {
  if (f.state === 'done' || f.state === 'failed' || f.state === 'cancelled') return;
  f.state = state;
  f.message = message;
  f.verifier = '';
  clearTimeout(f.timer);
  setTimeout(() => flows.delete(f.id), 10 * 60_000).unref?.();
}

/**
 * Starts a full sign-in. `email`: the account the person means (the page is told, and the login must be that one).
 * `onLogin` stores it and returns the account id; it may throw (the flow fails with that message).
 */
export function startFullLogin(opts: { startedBy: string; email?: string | null; onLogin: Flow['onLogin'] }): SetupView {
  for (const f of flows.values()) if (f.startedBy === opts.startedBy && (f.state === 'url' || f.state === 'code-sent')) end(f, 'cancelled', 'A new sign-in started.');
  const verifier = b64url(randomBytes(32));
  const challenge = b64url(createHash('sha256').update(verifier).digest());
  const oauthState = b64url(randomBytes(32));
  const f: Flow = {
    id: `full-${randomUUID()}`,
    state: 'url',
    url: authorizeUrl(challenge, oauthState, opts.email ?? undefined),
    message: 'Open the link, sign in with your Claude account, then paste the code the page shows.',
    startedBy: opts.startedBy,
    accountId: null,
    startedAt: Date.now(),
    verifier,
    oauthState,
    email: opts.email?.toLowerCase() ?? null,
    onLogin: opts.onLogin,
    timer: setTimeout(() => end(f, 'failed', 'The sign-in took too long. Start it again.'), FLOW_MS),
  };
  f.timer.unref?.();
  flows.set(f.id, f);
  return view(f);
}

export const isFullFlow = (id: string) => flows.has(id);
export const getFullFlow = (id: string): SetupView | undefined => {
  const f = flows.get(id);
  return f ? view(f) : undefined;
};
export function cancelFullFlow(id: string): SetupView | undefined {
  const f = flows.get(id);
  if (f) end(f, 'cancelled', 'Cancelled.');
  return f ? view(f) : undefined;
}

/** The code from the sign-in page: exchanged for the login, which `onLogin` stores. Answers once it is done. */
export async function submitFullCode(id: string, pasted: string): Promise<SetupView> {
  const f = flows.get(id);
  if (!f) throw new Error('No such sign-in.');
  if (f.state !== 'url') throw new Error(f.state === 'code-sent' ? 'The code is being checked.' : 'This sign-in has ended.');
  const { code, state } = splitCode(pasted);
  if (!/^[A-Za-z0-9_.~-]{8,1024}$/.test(code)) throw new Error('That does not look like the code from the sign-in page.');
  if (state !== null && state !== f.oauthState) throw new Error('That code is from another sign-in. Use the link of this one.');
  f.state = 'code-sent';
  f.message = 'Checking the code…';
  try {
    const d = await postToken({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT_URL, client_id: CLIENT_ID, code_verifier: f.verifier, state: f.oauthState });
    const got = loginOf(d, Date.now());
    if (!got.login.scopes.includes(CONNECTOR_SCOPE)) throw new Error('Claude gave this login no access to your claude.ai connectors. Sign in with a claude.ai account (Pro, Max, Team or Enterprise).');
    if (f.email && !got.email) throw new Error('Claude did not say which account signed in. Start again.');
    if (f.email && got.email && got.email !== f.email) throw new Error(`You signed in as ${got.email}, not ${f.email}. Start again and pick ${f.email} on Claude's page.`);
    f.accountId = f.onLogin(got.access, got.login, got.email);
    end(f, 'done', 'Saved. Your chats now get your claude.ai connectors.');
  } catch (e) {
    end(f, 'failed', (e as Error).message);
  }
  return view(f);
}
