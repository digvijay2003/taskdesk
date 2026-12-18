// The Inbox's Slack view on its way to the browser (docs/inbox.md, "Reading Slack"; pure, tested in slackview.test.ts):
// avatars, app icons and custom emoji are public addresses on Slack's CDN; the page loads them only through the image
// proxy (mailimg.ts), signed for the person, so Slack's CDN never sees the person's browser and the page's CSP stays
// "images from Dreamshift only". An address that is not https is dropped.
import type { SlackView } from '../kit/lib/slackview.mjs';

export function slackForView(v: SlackView, sign: (address: string) => string): SlackView {
  if (!v.ok) return v;
  const img = (a: string | undefined) => (typeof a === 'string' && /^https:\/\/[^\s]+$/.test(a) && a.length <= 2000 ? sign(a) : undefined);
  const people: NonNullable<SlackView['people']> = {};
  for (const [id, p] of Object.entries(v.people ?? {})) {
    const { avatar, ...rest } = p;
    const a = img(avatar);
    people[id] = a ? { ...rest, avatar: a } : rest;
  }
  const emoji: Record<string, string> = {};
  for (const [n, a] of Object.entries(v.emoji ?? {})) {
    const s = img(a);
    if (s) emoji[n] = s;
  }
  const messages = (v.messages ?? []).map((m) => {
    const { icon, ...rest } = m;
    const i = img(icon);
    // A file's image is a data: address read with the token; anything else is not shown.
    const files = m.files.map((f) => (f.image && !/^data:image\/(png|jpe?g|gif|webp);base64,[A-Za-z0-9+/=]+$/.test(f.image) ? { ...f, image: undefined } : f));
    return { ...rest, ...(i ? { icon: i } : {}), files };
  });
  const members = v.members?.map((m) => {
    const { avatar, ...rest } = m;
    const a = img(avatar);
    return a ? { ...rest, avatar: a } : rest;
  });
  return { ...v, people, emoji, messages, ...(members ? { members } : {}) };
}
