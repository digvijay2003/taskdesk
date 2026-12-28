// Where the service runs, for texts: "this Mac" on the Mac, "this server" in server mode (TASKDESK_MODE=server).
// App sets it once /api/setup answers; components read it while they render.
import { useSyncExternalStore } from 'react';

let server = false;
let hub = 'This computer';

const subs = new Set<() => void>();

export function setMode(mode: string | undefined, name?: string) {
  const nextServer = mode === 'server';
  const nextHub = nextServer ? name || 'This server' : 'This computer';
  if (nextServer === server && nextHub === hub) return;
  server = nextServer;
  hub = nextHub;
  for (const fn of [...subs]) fn();
}
export const isServerMode = () => server;
/** Listens for setMode changes; returns the unsubscribe. */
export const subscribeMode = (fn: () => void) => {
  subs.add(fn);
  return () => {
    subs.delete(fn);
  };
};
/** isServerMode for a component inside a memo one (Chat.tsx): it draws again once /api/setup said where it runs. */
export const useServerMode = (): boolean => useSyncExternalStore(subscribeMode, isServerMode);
/** "this Mac" / "this server" */
export const here = () => (server ? 'this server' : 'this computer');
/** "the Mac" / "the server" */
export const theHub = () => (server ? 'the server' : 'the computer');
/** "This Mac" / the server's name */
export const hubLabel = () => hub;
/** Where links open: the person's default browser on a computer, the server browser on a server (links.ts). */
export const linkTarget = () => (server ? 'the server browser' : 'your browser');
