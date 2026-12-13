// Who sent a request. Single-user Taskdesk (no people.json): always the local person. Multiplayer: the person whose
// Tailscale login `tailscale serve` put into the Tailscale-User-Login header, else nobody ('forbidden').
// Server mode, single-user or not: a request through serve that started on this machine itself is nobody too
// (localRefused): serve names the node's owner for those, which would let any local Unix user act as that person.
//
// Only `tailscale serve` may set that header, so it is trusted only on requests that came in over the unix socket
// that serve forwards to (0600, owned by the service user: other local users cannot connect and forge it). On any
// other listener (a 127.0.0.1 TCP port is open to every local user) a multiplayer request is refused.
// serve drops client-sent Tailscale-* headers, but it passes `Tailscale_User_Login` (underscore) through; Node keeps
// that as its own header name, and it is never read here. Never map `_` to `-`.
import type http from 'node:http';
import os from 'node:os';
import type { Ctx } from './ctx.ts';
import { LOCAL_CTX } from './ctx.ts';
import { isServer } from './mode.ts';
import { isMultiplayer, personByLogin } from './people.ts';

export const LOGIN_HEADER = 'tailscale-user-login';

/** True when the request reached a server that listens on a unix socket (the one `tailscale serve` forwards to). */
export function viaUnixSocket(req: http.IncomingMessage): boolean {
  const server = (req.socket as { server?: { address?: () => unknown } } | undefined)?.server;
  return typeof server?.address?.() === 'string';
}

/** The value of exactly one Tailscale-User-Login header, or null (missing, sent twice, or empty). */
function loginHeader(req: http.IncomingMessage): string | null {
  let value: string | null = null;
  let count = 0;
  const raw = req.rawHeaders;
  for (let i = 0; i + 1 < raw.length; i += 2) {
    if (raw[i].toLowerCase() !== LOGIN_HEADER) continue;
    count++;
    value = raw[i + 1];
  }
  if (count !== 1 || !value) return null;
  return value.trim() || null;
}

/**
 * Server mode: a request on serve's socket that started on this machine itself acts as nobody. `tailscale serve`
 * names the node's owner as the Tailscale login of such a request, so without this every local Unix user (a service
 * user, a container, an npm postinstall, another person's agents) would be that person, often the admin. The
 * service's own scripts use TASKDESK_ADMIN_SOCKET (0600) instead, agents their task's /mcp token on 127.0.0.1.
 * `allowLocal`: only for /oauth/cb/ (a connector sign-in finished in the server browser; the sign-in's state,
 * checked by the person's kit, is the credential there). The Mac (TASKDESK_MODE unset) is unchanged.
 */
export function localRefused(req: http.IncomingMessage): boolean {
  return isServer() && viaUnixSocket(req) && fromThisMachine(req);
}

export function resolveCtx(req: http.IncomingMessage, opts: { allowLocal?: boolean } = {}): Ctx | 'forbidden' {
  if (!opts.allowLocal && localRefused(req)) return 'forbidden';
  if (!isMultiplayer()) return LOCAL_CTX;
  if (!viaUnixSocket(req)) return 'forbidden';
  const login = loginHeader(req);
  if (!login) return 'forbidden';
  const person = personByLogin(login);
  if (!person) return 'forbidden';
  return { person: person.id, actor: { kind: 'person', person: person.id } };
}

/**
 * Did this request come over Tailscale (a real tailnet, not the Taskdesk network)? `tailscale serve` named a login on
 * serve's socket that is not a Taskdesk network login (`<id>@taskdesk.invalid`, mesh.ts). For the banner of the release
 * before Tailscale goes (TAS-298, GET /api/me `tailscale`); remove with the Tailscale code.
 */
export function viaTailscale(req: http.IncomingMessage): boolean {
  if (!viaUnixSocket(req)) return false;
  const login = loginHeader(req);
  return !!login && !login.toLowerCase().endsWith('@taskdesk.invalid');
}

/** The host the browser used: over the unix socket Host is always `localhost`, so the real one is X-Forwarded-Host
 * (set by `tailscale serve`). On a TCP listener it is the Host header; X-Forwarded-Host is ignored there. */
export function forwardedHost(req: http.IncomingMessage): string | undefined {
  if (viaUnixSocket(req)) {
    const xfh = req.headers['x-forwarded-host'];
    const v = Array.isArray(xfh) ? xfh[0] : xfh;
    return v?.split(',')[0].trim() || undefined;
  }
  return req.headers.host;
}

/**
 * Did a request start on this machine itself? `tailscale serve` names the node's owner as the login for a request
 * that comes from this node, so on a shared server any local user (every person's agents) would count as that person.
 * serve puts the client's address last into X-Forwarded-For; a request without one, or from one of this machine's own
 * addresses, is treated as local. Only for the person-only routes that must never come from an agent.
 */
export function fromThisMachine(req: http.IncomingMessage, addrs = localAddrs()): boolean {
  if (!viaUnixSocket(req)) return false;
  const raw = req.headers['x-forwarded-for'];
  // The last entry is the one serve added (a client's own X-Forwarded-For comes before it).
  const list = (Array.isArray(raw) ? raw.join(',') : (raw ?? '')).split(',').map((x) => x.trim()).filter(Boolean);
  const last = list[list.length - 1]?.replace(/^::ffff:/, '');
  if (!last) return true;
  return last === '127.0.0.1' || last === '::1' || addrs.has(last);
}
const localAddrs = () => new Set(Object.values(os.networkInterfaces()).flatMap((l) => (l ?? []).map((i) => i.address.replace(/%.*$/, ''))));
