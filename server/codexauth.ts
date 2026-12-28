// The shapes of Codex's external sign-in (app-server `account/login/start` type `chatgptAuthTokens` and its
// `account/chatgptAuthTokens/refresh` request, or type `apiKey`), shared by the app-server turn (codexturn.ts), its
// reattach and the short Codex calls (codexcontext.ts). Pure; the token broker that fills them is codextokens.ts.

/** What Codex's external sign-in takes (`account/login/start` and the answer to its refresh request). */
export type CodexTokens = { accessToken: string; chatgptAccountId: string; chatgptPlanType: string | null };
/** A shared sign-in for one turn or call: the current tokens, and new ones when Codex asks. */
export type CodexAuth = { tokens: (signal?: AbortSignal) => Promise<CodexTokens>; refresh: () => Promise<CodexTokens> };
/** What an app-server signs in with: a shared sign-in, or a provider's API key (the app-server reads no CODEX_API_KEY,
 *  so the key goes in on its stdin, never in argv). */
export type CodexLogin = CodexAuth | { apiKey: string };

type Rpc = { id?: number | string; method?: string; params?: unknown };

/** Codex asks for a new token (`account/chatgptAuthTokens/refresh`). */
export function isTokenRefresh(m: Rpc): boolean {
  return m.method === 'account/chatgptAuthTokens/refresh' && m.id !== undefined;
}

/** The answer to that request: new tokens, or an error Codex reports as a failed sign-in. */
export async function tokenRefreshAnswer(m: Rpc, auth: CodexAuth): Promise<{ id: number | string; result?: Partial<CodexTokens>; error?: { code: number; message: string } }> {
  try {
    const t = await auth.refresh();
    return { id: m.id!, result: { accessToken: t.accessToken, chatgptAccountId: t.chatgptAccountId, ...(t.chatgptPlanType ? { chatgptPlanType: t.chatgptPlanType } : {}) } };
  } catch (e) {
    return { id: m.id!, error: { code: -32000, message: (e as Error).message } };
  }
}

/** The params of `account/login/start` for these tokens. */
export function loginParams(t: CodexTokens) {
  return { type: 'chatgptAuthTokens', accessToken: t.accessToken, chatgptAccountId: t.chatgptAccountId, ...(t.chatgptPlanType ? { chatgptPlanType: t.chatgptPlanType } : {}) };
}

/** The params of `account/login/start` for a login: the key, or a shared sign-in's current tokens. */
export async function codexLoginParams(login: CodexLogin, signal?: AbortSignal) {
  return 'apiKey' in login ? { type: 'apiKey', apiKey: login.apiKey } : loginParams(await login.tokens(signal));
}
