// Sends a clip (clipboard.ts) to the device the person uses right now: a live message to the one window, the phone's
// next poll, or a push with Copy. Split from clipboard.ts so its rules stay pure.
import { type Clip, PHONE_GRACE, addClip, clipRow, getClip, maskClip, phoneOpenAt, pickTarget, windowsOf } from './clipboard.ts';
import { broadcast, getTask } from './store.ts';
import { activity } from './activity.ts';
import { notifyClipboard } from './push.ts';

/** The live message the windows get: only the picked window acts on it (`client`); the others ignore it. */
function toWindows(c: Clip) {
  const client = c.target.kind === 'window' ? c.target.client : undefined;
  broadcast({ type: 'clipboard', id: c.id, text: c.text, note: c.note ?? '', taskId: c.taskId, ...(client ? { client } : {}), ...(c.person ? { person: c.person } : {}) });
}

function push(c: Clip) {
  const title = getTask(c.taskId)?.title ?? 'Dreamshift';
  void notifyClipboard(c.person, `Copy: ${title}`.slice(0, 120), c.note?.trim() ? c.note.trim().slice(0, 160) : `Tap Copy to put the text into your clipboard. ${maskClip(c.text)}`, c.id).catch(() => 0);
}

export function deliverClip(input: { person: string | null; taskId: string; text: string; note?: string }, now = Date.now()): Clip {
  const target = pickTarget(windowsOf(input.person), phoneOpenAt(input.person), now);
  const clip = addClip({ ...input, target }, now);
  clip.row = activity(input.taskId, 'clipboard', clipRow(clip)).id;
  if (target.kind === 'window') toWindows(clip);
  else if (target.kind === 'push') push(clip);
  else
    setTimeout(() => {
      const c = getClip(clip.id, clip.person);
      if (c && !c.copied) push(c);
    }, PHONE_GRACE).unref?.();
  return clip;
}
