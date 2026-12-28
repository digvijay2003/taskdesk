// The welcome tour's "About you" (web/Onboarding.tsx): the name Dreamshift guessed (the computer's account, the git or
// GitHub login) is offered only when it looks like a person's first name.
/** A name that only came from the computer's account ("admin", "Managed via Tart"): not offered as the person's name. */
const GENERIC_NAME = /^(admin|administrator|user|root|guest|managed|ubuntu|owner|taskdesk)$/i;
export const nameGuess = (name: string | undefined): string => {
  let first = (name || '').trim().split(/\s+/)[0] ?? '';
  // A person's own Linux user on a Dreamshift server ("td-alice", read back as "Td-alice"): the part after "td-".
  const td = first.match(/^td-([a-z][a-z0-9]*)$/i);
  if (td) first = td[1].charAt(0).toUpperCase() + td[1].slice(1).toLowerCase();
  // A login name ("alice-example", "j.doe"): its first part, written as a name.
  if (/^[a-z0-9]+([._-][a-z0-9]+)+$/.test(first)) first = first.split(/[._-]/)[0].replace(/^./, (c) => c.toUpperCase());
  return GENERIC_NAME.test(first) || /\d/.test(first) ? '' : first;
};
