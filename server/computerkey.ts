// This computer as a device of its own for the person's vaults (docs/logins.md "Devices"), the server's half.
//
// A device holds the keys of the person's vaults: the phone (Secure Enclave, Face ID) and the computer (a Mac: Secure
// Enclave, Touch ID, native/loginskey.swift; a Windows PC or a Linux desktop: the desktop app's key with the system's
// protected store, Windows Hello or the app's own dialog, electron/devicekey.cjs). One path here for all of them; each
// works alone; linking them (the pairing, whose one code covers both
// keys) gives each the other's vaults:
// - `setUpComputer`: the person's click (Settings › Passwords and keys › Your devices › Computers; never an agent): the computer's helper
//   makes its logins key, the server records it (sitelogins.ts registerComputerKey). New vaults that need an approval
//   are sealed to it from now on, also without a phone.
// - the phone's half of linking: right after the pairing it seals its own copies to the computer key itself
//   (setMacKey with `keep`, mobile.ts).
// - the computer's half (`shareToPhone`): the vaults only the computer holds go to the phone. The computer seals them to
//   the phone key it trusts (the pairing), after the person's yes there (Touch ID, Windows Hello or the dialog); the
//   server only stores the boxes.
import { computerPlatform, guardCall, macHasCap, onMacReady, resolveMac } from './macchannel.ts';
import { macShareNeeds, setKeepPhone } from './pwstore.ts';
import { type MacKey, computerByNode, computersOf, phoneKeyOf, registerComputerKey } from './sitelogins.ts';

/** The Mac channel names the single user null, the logins the single user "". */
const macPerson = (person: string) => person || null;

type Call = typeof guardCall;
let call: Call = guardCall;
let hasCap = macHasCap;
let platformOf = (person: string, macId?: string | null) => computerPlatform(macPerson(person), macId);
/** The computer channel's id of a computer (`macId` given, else the person's default computer); null when none is paired. */
let nodeOf = (person: string, macId?: string | null): string | null => {
  const r = resolveMac(macPerson(person), macId);
  return r.ok ? r.id : null;
};
export const _setCall = (fn: Call, cap: typeof macHasCap, platform?: typeof platformOf, node?: typeof nodeOf) => ((call = fn), (hasCap = cap), platform && (platformOf = platform), node && (nodeOf = node));

/** Sets up one of the person's computers (`macId`, the computer channel's id; none: the default computer) for their
 *  vaults: its logins key. Any number of computers can be set up, each its own device. `replace`: another key than the
 *  one that computer had (its copies go). */
export async function setUpComputer(person: string, replace = false, macId?: string | null) {
  const node = nodeOf(person, macId);
  if (macId && !node) throw new Error('That computer is not paired with Dreamshift.');
  if (!hasCap(macPerson(person), 'logins-key', node)) throw new Error('That computer is not connected, or Dreamshift there is too old for this: update it (the desktop app on Windows and Linux), then try again.');
  // `rebind`: with "Set up again" a signed helper swaps a key of before for one bound to it (an older computer ignores it).
  const r = await call(macPerson(person), { t: 'logins-key', rebind: replace }, 30_000, 'logins-key', node);
  if (!r.ok || !r.publicKey) throw new Error(r.error || 'The computer made no key.');
  // A Windows PC or a Linux desktop (the desktop app's key, electron/devicekey.cjs) says where it keeps the key and how
  // it asks; the platform comes from the computer's hello (macchannel.ts), as for its other texts.
  const platform = platformOf(person, node);
  const mac = registerComputerKey(person, { publicKey: r.publicKey, host: r.host, bound: r.bound, platform, store: r.store, presence: r.presence, ...(node ? { node } : {}) }, replace);
  // A phone that is linked already gets this computer's vaults at once (none yet on a new key; it costs nothing).
  void shareToPhone(person, false, node);
  return mac;
}

const busy = new Set<string>();
const lastAsk = new Map<string, { at: number; list: string }>();
/** At most one Touch ID dialog for the same list an hour (the person may say no; the next change asks again). */
const ASK_GAP = 60 * 60_000;

/**
 * Linking, the computer's half: the vaults only the computer holds go to the phone (one Touch ID there). Runs when the
 * computer connects, after the phone added the computer key, and after the computer was set up. Nothing to do: no ask.
 * `force`: the person asked now (ignores the hour between asks).
 */
export async function shareToPhone(person: string, force = false, macId?: string | null): Promise<{ shared: number; error?: string }> {
  // `macId`: that computer (it connected, or the person clicked on its row); none: every computer of the person.
  if (macId === undefined && computersOf(person).length > 1) {
    let shared = 0;
    let error: string | undefined;
    for (const m of computersOf(person)) {
      const r = await shareFrom(person, m, force);
      shared += r.shared;
      error ??= r.error;
    }
    return { shared, ...(error ? { error } : {}) };
  }
  const m = computerByNode(person, macId ?? null) ?? (macId === undefined ? computersOf(person)[0] : undefined);
  return m ? shareFrom(person, m, force) : { shared: 0 };
}

async function shareFrom(person: string, m: MacKey, force: boolean): Promise<{ shared: number; error?: string }> {
  const needs = macShareNeeds(person, m);
  const phone = phoneKeyOf(person);
  const node = m.node ?? null;
  const busyKey = `${person}\n${m.publicKey}`;
  if (!needs.length || !phone?.text || !phone.signature || !m.at) return { shared: 0 };
  if (!hasCap(macPerson(person), 'logins-share', node) || busy.has(busyKey)) return { shared: 0 };
  const list = needs.map((v) => v.slug).sort().join(',');
  const last = lastAsk.get(busyKey);
  if (!force && last && last.list === list && Date.now() - last.at < ASK_GAP) return { shared: 0 };
  lastAsk.set(busyKey, { at: Date.now(), list });
  busy.add(busyKey);
  try {
    // The phone's logins key with its signature: the computer takes it only when the phone it trusts signed it.
    const r = await call(macPerson(person), { t: 'logins-share', person, key: { publicKey: phone.publicKey, text: phone.text, signature: phone.signature }, vaults: needs }, 5 * 60_000, 'logins-share', node);
    if (!r.ok || !r.boxes) return { shared: 0, error: r.error || 'Not shared.' };
    const shared = setKeepPhone(person, r.boxes);
    console.log(`[passwords] ${person || 'single'}: ${m.host} gave the phone ${shared} vault(s)`);
    return { shared };
  } catch (e) {
    return { shared: 0, error: (e as Error).message };
  } finally {
    busy.delete(busyKey);
  }
}

let started = false;
/** Each time the person's computer connects: its vaults the phone has no copy of yet go over (once linked). */
export function startComputerKeys() {
  if (started) return;
  started = true;
  onMacReady((p, macId) => void shareToPhone(p ?? '', false, macId ?? null));
}
