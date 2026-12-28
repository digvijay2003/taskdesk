// One channel for the server and every paired computer (Settings › Maintenance › Updates): the server's channel is
// the one channel there is. When an admin switches it, every connected computer of every person switches with it;
// a computer that was offline (or whose own channel drifted) is moved over the moment it is ready again. The
// computer writes its channel itself (macchannel.ts `setChannelOn`), so nothing runs there and no guard is asked.
import { isServer } from './mode.ts';
import { onMacReady, readyComputers, setChannelOn } from './macchannel.ts';
import { serverUpdate, type Channel } from './serverupdate.ts';

/** The channel paired computers follow: the server's, once its updater is set up. */
export function serverChannel(): Channel | undefined {
  if (!isServer()) return undefined;
  const s = serverUpdate();
  return s.installed ? s.channel : undefined;
}

/** Which ready computers are not on `channel` and can be switched from here. */
export function offChannel(channel: Channel, list = readyComputers()) {
  return list.filter((c) => c.caps.includes('update-channel') && (c.channel ?? 'edge') !== channel);
}

/** Moves every ready computer that is not on `channel` over; returns how many were asked. */
export function followChannel(channel: Channel | undefined = serverChannel(), only?: { person: string | null; macId: string }): number {
  if (!channel) return 0;
  const todo = offChannel(channel).filter((c) => !only || (c.person === only.person && c.macId === only.macId));
  for (const c of todo) {
    void setChannelOn(c.person, c.macId, channel).then(
      (r) => void (!r.ok && console.error(`[channel] ${c.macId}: ${r.error}`)),
      (e) => console.error(`[channel] ${c.macId}: ${String(e)}`),
    );
  }
  return todo.length;
}

// A computer that comes back follows the server's channel. A short delay: its hello (with its channel) is read first.
onMacReady((person, macId) => {
  if (!macId || !serverChannel()) return;
  setTimeout(() => void followChannel(undefined, { person, macId }), 2_000).unref();
});
