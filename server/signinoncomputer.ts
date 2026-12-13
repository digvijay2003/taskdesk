// "Sign in on <computer>" (the AI-account screen of the first-start tour on a server, web/TourModel.tsx): ChatGPT
// (Codex), Google Gemini (Antigravity) and OpenRouter sign in the normal way on this server, and only their sign-in page
// opens in the default browser of the person's paired computer, through the computer channel (macchannel.ts). The
// person is usually signed in to ChatGPT, Google or OpenRouter in that browser already, so it is one click there.
//
// Nothing is copied from the computer. Unlike Claude (claudefromcomputer.ts: `claude setup-token` makes a key that
// never rotates), these logins rotate (Codex's and Antigravity's refresh tokens) or are a pay-per-use key (OpenRouter):
// a copy would sign one side out or spend from a key the person did not make for this server. So the server's own
// sign-in runs as before and only its page opens there:
//   - Codex: `codex login --device-auth` in the login terminal (providers.ts); its page and the one-time code come from
//     that terminal's output. The code shows on the server's screen too; the person types it on the page.
//   - Google Antigravity: its login in the login terminal; the page shows a code at the end that the person pastes on
//     the server's screen (web/TourSignIn.tsx).
//   - OpenRouter: the PKCE sign-in (openrouterlogin.ts) through the server's own sign-in address when there is one
//     (signinreturn.ts: its start link binds the sign-in to the browser that opens it, so the computer's browser
//     finishes it), else back to the web app's own https address.
// The page is never a link the app sends: the server reads it from its own flow and opens it only when it is the
// provider's sign-in page (`signInLink`). Only on the person's own click (routes/computerimport.ts refuses agents),
// only while the computer is online, and the computer asks once before it opens anything (purpose `signin-*`; on a
// Mac the Mac guard). The same on a Mac, Windows and Linux: `open`, `Start-Process` and `xdg-open`.
import { tourSignIn } from '../web/tourSignIn.ts';
import type { ComputerPlatform } from '../web/device.ts';
import type { MacPurpose } from './macchannel.ts';

export type SignInProvider = 'codex' | 'antigravity' | 'openrouter';
export const SIGNIN_PROVIDERS: readonly SignInProvider[] = ['codex', 'antigravity', 'openrouter'];
export const isSignInProvider = (p: unknown): p is SignInProvider => typeof p === 'string' && (SIGNIN_PROVIDERS as readonly string[]).includes(p);

/** What the computer's question says (electron/computeragent.cjs `PURPOSES`: fixed words, never the server's). */
export const SIGNIN_PURPOSE: Record<SignInProvider, MacPurpose> = { codex: 'signin-chatgpt', antigravity: 'signin-google', openrouter: 'signin-openrouter' };

/** Characters a sign-in link may have: no quote, backtick, backslash, space or control character, so it stays one
 *  argument inside single quotes in sh and PowerShell. */
const SAFE = /^https:\/\/[A-Za-z0-9\-._~:/?#[\]@!$&()*+,;=%]+$/;

/** The link, when it is the provider's sign-in page: https, no user, no port (but the server's own sign-in address),
 *  the provider's host. `own`: the server's own sign-in address (signinreturn.ts), for OpenRouter's start link. Pure. */
export function signInLink(provider: SignInProvider, link: string, own: string | null = null): string | null {
  if (link.length > 4000 || !SAFE.test(link)) return null;
  let u: URL;
  try {
    u = new URL(link);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || u.username || u.password) return null;
  if (provider === 'openrouter') {
    if (own && u.origin === new URL(own).origin && u.pathname.startsWith('/oauth/start/')) return link;
    return !u.port && u.hostname === 'openrouter.ai' && u.pathname === '/auth' ? link : null;
  }
  if (u.port) return null;
  if (provider === 'codex') return u.hostname === 'auth.openai.com' || u.hostname === 'chatgpt.com' ? link : null;
  return u.hostname === 'accounts.google.com' ? link : null;
}

/** OpenRouter's link from the web app's own address (no server sign-in address): the callback goes back there. */
export function originLink(link: string, origin: string): string | null {
  const ok = signInLink('openrouter', link);
  if (!ok) return null;
  try {
    const cb = new URL(new URL(link).searchParams.get('callback_url') ?? '');
    return cb.origin === new URL(origin).origin ? ok : null;
  } catch {
    return null;
  }
}

/** Codex's or Antigravity's page (and Codex's one-time code) from the login terminal's output, as the tour reads it. */
export function linkFromTerminal(provider: 'codex' | 'antigravity', output: string): { url: string; code: string | null } | null {
  const found = tourSignIn(output, provider);
  const url = found ? signInLink(provider, found.url) : null;
  return url ? { url, code: found?.code ?? null } : null;
}

/** The command that opens `url` in the computer's default browser. `url` must have passed `signInLink`. Pure. */
export function openCommand(platform: ComputerPlatform, url: string): string {
  if (!SAFE.test(url)) throw new Error('Not a sign-in link.');
  if (platform === 'windows') return `Start-Process '${url}'`;
  if (platform === 'linux') return `command -v xdg-open >/dev/null 2>&1 || { echo td-noopen; exit 9; }\nnohup xdg-open '${url}' >/dev/null 2>&1 &`;
  return `open '${url}'`;
}

/** Why it did not open, in plain words (`computer`: its name). null: it opened. Pure. */
export function openFailure(r: { exitCode: number | null; output: string; error?: string; offline?: boolean }, computer: string): string | null {
  if (r.offline) return `${computer} is offline. Open the sign-in page here instead.`;
  if (/(^|\n)td-noopen\r?(\n|$)/.test(r.output)) return `${computer} has no default browser set (xdg-open is missing). Open the sign-in page here instead.`;
  if (r.error) return `${computer} did not open it: ${r.error.slice(0, 200)}`;
  if (r.exitCode) return `${computer} did not open it (exit ${r.exitCode}). Open the sign-in page here instead.`;
  return null;
}
