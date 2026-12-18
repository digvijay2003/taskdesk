// An invite link (taskdesk://join) pasted anywhere on the wizard's server screens (web/ServerWizard.tsx): the link, or null.
// The handler then always takes the paste over (preventDefault), also in the join field itself: the browser's own paste
// would put the code in a second time after the field took it from us (a doubled code, "no valid key").

import { canonicalLink } from './deeplink.ts';

/** Either name of the scheme (deeplink.ts); the link comes back in its taskdesk:// form. */
const JOIN_RE = /(?:taskdesk|dreamshift):\/\/join\?\S+/i;

/** The invite link in a paste on the part `part` of the server screens, or null (none, or the install is being watched). */
export function pastedJoin(text: string | null | undefined, part: string): string | null {
  if (part === 'watch') return null;
  const m = JOIN_RE.exec(text ?? '');
  if (!m) return null;
  // Punctuation of the sentence around the link is not part of it: a link copied out of a chat message often
  // ends with a full stop, a closing bracket or a quote ("...join?key=abc." / "(...join?key=abc)"), and a
  // Chinese full stop or bracket counts too. The link itself is percent-encoded, so none of these can end it.
  return canonicalLink(m[0].replace(/[.,;:!?"'‘’“”«»‹›)\]}>，。；：！？、）】》」』]+$/u, ''));
}
