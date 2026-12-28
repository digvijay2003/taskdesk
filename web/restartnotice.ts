// The service restarts (an update installs, or someone restarted it): what the app shows while it is away. Right before
// it stops, a server tells every open app (`server-restart` on the live socket, server/serverupdate.ts restartNotice);
// a proxy in front of it answers 502/503/504 meanwhile. For a few minutes the connection bar then says calmly
// "Updating your server…" or "Dreamshift is restarting…" (with the shimmer of things that wait), and a read waits for
// the service instead of failing with "HTTP 502" (api.ts). Down longer than CALM_MS: the normal "Can't reach" bar.
// Pure but for the remembered notice; tested in restartnotice.test.ts.

/** How long an outage reads as a restart; after that the bar says what really fails. */
export const CALM_MS = 3 * 60_000;
/** The service drains its sessions before it stops (up to 30 s and a few more): an outage that starts within this time
 *  of the notice is that restart. */
export const NOTICE_MS = 2 * 60_000;
/** How long a read waits for the service behind a proxy that answers 502/503/504 (api.ts), and how often it asks. */
export const GATEWAY_WAIT_MS = 60_000;
export const GATEWAY_GAP_MS = 2_000;

export type RestartNotice = { at: number; update: boolean };
export type Calm = 'update' | 'restart' | null;

let last: RestartNotice | null = null;
/** The `server-restart` message of the live socket. */
export function noteRestart(msg: { update?: unknown }, at = Date.now()): void {
  last = { at, update: msg.update === true };
}
export const lastRestart = (): RestartNotice | null => last;

/** A proxy's answer while the service behind it is away: 502/503/504 without the service's own JSON error. */
export function gatewayDown(status: number, body?: unknown): boolean {
  if (status !== 502 && status !== 503 && status !== 504) return false;
  return !(body && typeof body === 'object' && typeof (body as { error?: unknown }).error === 'string');
}

/**
 * What the connection bar shows for an outage that began at `since`: 'update' or 'restart' (calm) or null (the normal
 * bar). `status`: the server's last answer to the bar's own check (a number), if any; `offline`: this device has no
 * network (that is said as it is).
 */
export function calmState(o: { notice: RestartNotice | null; since: number; now: number; status?: number | null; offline?: boolean }): Calm {
  if (o.offline || o.now - o.since >= CALM_MS) return null;
  const n = o.notice;
  if (n && o.since >= n.at - 1000 && o.since - n.at <= NOTICE_MS) return n.update ? 'update' : 'restart';
  if (typeof o.status === 'number' && gatewayDown(o.status)) return 'restart';
  return null;
}
