// Website logins approved on the Mac (docs/logins.md, "On the Mac"), the server's part. Besides the iPhone (Face ID),
// the person can approve an on-request login on their Mac with Touch ID: the Mac has its own P-256 key in its Secure
// Enclave (native/loginskey.swift, every use needs Touch ID or the Mac's password), and each on-request token is also
// sealed to that key (`sealedMac`, sitelogins.ts). A request goes to both at once: the push and the sheet on the
// phone, and the dialog on the Mac (loginsmac.ts there, through the Mac channel). The first approval wins, a deny wins
// over a later approval, the other side's dialog closes. Either way the device sends the opened token(s) and they
// must hash to the setup's token (`approveLogin`), so neither this server nor an agent can approve without the
// person's finger on one of the two devices.
//
// Adding the Mac: no step of its own. Pairing the iPhone with the Mac (Mac guard, iPhone → Settings → Your Mac) shows
// one code on both that also covers the Mac's logins key (macguardsig.ts pairCode); right after it the iPhone signs that
// key with its Mac guard key and seals each on-request token to it on the phone itself (phone listener, `setMacKey`).
// So a key the server swapped in would show another code, and a Mac is never added without the iPhone.
import { type LoginGrant, type MacKey, approveLogin, computerByNode, computersOf, denyLogin, getLoginGrant, loginGrantsOf, macAskOf, onLoginGrantChange, openLoginGrants } from './sitelogins.ts';
import { guardNotify, macGuardOf, onMacReady, setLoginsEvent } from './macchannel.ts';
import { runOp, type OpRunner } from './onepass.ts';

/** The Mac channel names the single user null, the logins the single user "". */
const macPerson = (person: string) => person || null;
const asks = new Map<string, NodeJS.Timeout>();
let run: OpRunner = runOp;
/** Whether the person's Mac has the Mac guard on (its hello says so). Tests replace it. */
let guardOn = (person: string | null, macId?: string | null) => !!macGuardOf(person, macId)?.on;
export const _setGuardOn = (fn: typeof guardOn) => void (guardOn = fn);
/** Whether the computer's approvals count. A Mac (Touch ID): with the Computer guard on (no agent can swap the helper
 *  there), or with a key bound to Taskdesk's signed helper (no other program can use the key; docs/logins.md "Bound to
 *  the signed helper"). A Windows PC or a Linux desktop (the desktop app's key, electron/devicekey.cjs): always, since
 *  the app there enforces the same line itself: while it holds the key it runs no command of the server unasked, also
 *  when the server marks a job "without asking" (computeragent.cjs allowedHere; docs/logins.md "Windows and Linux"). */
export const computerTrusted = (person: string, m: MacKey | undefined): boolean => {
  if (!m) return false;
  if (m.platform === 'windows' || m.platform === 'linux') return true;
  return guardOn(macPerson(person), m.node ?? null) || m.bound === true;
};
/** Whether any of the person's computers' approvals count (each computer is asked on its own, `computerTrusted`). */
export const macTrusted = (person: string) => computersOf(person).some((m) => computerTrusted(person, m));
export const _setRun = (fn: OpRunner) => void (run = fn);

/** Shows the request on every computer of the person now (or again: a new revision replaces the dialog there), each
 *  with the boxes sealed to its own key; any one of them (or the phone) decides. */
export function askOnMac(g: LoginGrant): boolean {
  let any = false;
  for (const m of computersOf(g.person)) {
    // A Mac only while the Computer guard is on, or with a bound key: else any agent could run commands on the computer
    // and swap the helper there.
    if (!computerTrusted(g.person, m)) continue;
    const a = macAskOf(g, m.publicKey);
    if (a && guardNotify(macPerson(g.person), { t: 'logins-ask', ...a }, 'logins-ask', m.node ?? null)) any = true;
  }
  return any;
}
/** Closes a request's dialog on every computer. */
function dismissEverywhere(person: string, id: string) {
  const nodes = new Set(computersOf(person).map((m) => m.node ?? null));
  if (!nodes.size) nodes.add(null);
  for (const n of nodes) guardNotify(macPerson(person), { t: 'logins-dismiss', id }, 'logins-ask', n);
}

onLoginGrantChange((g, change) => {
  if (change === 'requested' || change === 'added') {
    // A burst of one task's requests becomes one dialog (like the push).
    clearTimeout(asks.get(g.id));
    const t = setTimeout(() => {
      asks.delete(g.id);
      const now = getLoginGrant(g.id);
      if (now?.state === 'pending') askOnMac(now);
    }, 2_000);
    t.unref?.();
    asks.set(g.id, t);
  } else if (change === 'decided') {
    clearTimeout(asks.get(g.id));
    asks.delete(g.id);
    // Answered on the phone or another computer, denied, ran out: the dialogs close.
    dismissEverywhere(g.person, g.id);
  }
});

/** The Mac's answer (Touch ID there): the opened tokens, or no. Tokens never go into a log. */
export async function onMacLoginsEvent(person: string | null, m: Record<string, unknown>, macId?: string | null): Promise<void> {
  if (m.t !== 'logins-local' || typeof m.id !== 'string') return;
  const p = person ?? '';
  const g = getLoginGrant(m.id);
  if (!g || g.person !== p) return;
  // Deny wins: also over the iPhone's approval that is still fetching.
  // The computer that answers: the one with this channel id (a key from before several computers: the default one).
  const from = computerByNode(p, macId);
  if (m.ok !== true) {
    if (g.state !== 'pending' && g.state !== 'approving') return;
    // A computer that is not set up says no to nothing (its old dialog).
    if (!from) return;
    denyLogin(p, g.id, 'mac');
    console.log(`[logins] ${g.id}: denied on the Mac`);
    return;
  }
  if (g.state !== 'pending') return;
  // A computer that was removed (or whose guard is off, without a bound key) approves nothing, also from a dialog shown
  // before.
  if (!from || !computerTrusted(p, from)) {
    console.log(`[logins] ${g.id}: an approval from the computer was refused (no computer set up, or neither the Computer guard nor a bound key)`);
    return;
  }
  try {
    const after = await approveLogin(p, g.id, m.tokens, m.rev, run, 'mac');
    console.log(`[logins] ${g.id}: approved on the Mac (${after.state})`);
  } catch (e) {
    // A newer revision (an item joined): the Mac gets it again.
    console.log(`[logins] ${g.id}: the Mac's approval was refused: ${(e as Error).message}`);
    const now = getLoginGrant(g.id);
    if (now?.state === 'pending') askOnMac(now);
  }
}
setLoginsEvent((person, m, macId) => void onMacLoginsEvent(person, m, macId));

/** The Mac connected (again, or after a restart of either side): the open requests show there again. An open request
 *  never runs out, so one the Mac lost with its own restart comes back; the Mac skips one it shows already. */
export function reaskAllOnMac(person: string): number {
  let n = 0;
  for (const g of openLoginGrants(person)) if (g.kind !== 'change' && askOnMac(g)) n++;
  return n;
}
onMacReady((person) => void reaskAllOnMac(person ?? ''));

/** A computer was removed or unpaired (`node`, its channel id; `null` with no `publicKey`: every computer): its open
 *  dialogs close; the other computers keep theirs. */
export function dismissAllOnMac(person: string, node?: string | null, publicKey?: string | null) {
  const m = publicKey ? computersOf(person).find((x) => x.publicKey === publicKey) : undefined;
  const target = node ?? m?.node ?? null;
  for (const g of loginGrantsOf(person)) {
    if (g.state !== 'pending') continue;
    if (target || publicKey) guardNotify(macPerson(person), { t: 'logins-dismiss', id: g.id }, 'logins-ask', target);
    else dismissEverywhere(person, g.id);
  }
}
