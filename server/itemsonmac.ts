// Website logins one item per approval (itemlogins.ts, docs/logins.md "One item per approval"), the server's half of
// the work with the person's Mac. The Mac (macitemlogins.ts there) is the only reader and writer of item vaults:
// - items-hello (Mac → here, at connect): the answer is items-config, the phone's logins key with its Mac guard
//   signature (the Mac checks it and seals the snapshots to it); approved changes that waited for the Mac go out.
// - items-sync (Mac → here): the vaults' lists and new snapshots (syncItemVaults).
// - items-read / items-change (here → Mac, answered by items-result): after Face ID on the phone, with the text the
//   phone signed; the Mac checks the signature itself, then reads the items live or makes the change.
// - items-ask (here → Mac): the request shown on the Mac too; Touch ID there, then the Mac reads or changes itself and
//   answers with items-local. First answer wins (phone or Mac), deny wins, the other side's dialog closes
//   (logins-dismiss, the same as loginsonmac.ts).
import { type LoginGrant, approveLogin, approvingChange, changeDone, changesWaiting, denyLogin, getLoginGrant, markSent, failChange, pauseVaults, onLoginGrantChange, openLoginGrants, unmarkSent, phoneKeyOf, removedVaults, setMacVaults, syncItemVaults, vaultsOf, phoneNeeds, setPhoneToken } from './sitelogins.ts';
import { guardNotify, itemsCall, macDoesItems, macGuardOf, setItemsEvent } from './macchannel.ts';
import { changeLines, changeSecretsOf } from './itemlogins.ts';

const macPerson = (person: string) => person || null;
/** Live reads may take this long before the phone's snapshots are used alone. */
export const LIVE_MS = 8_000;
let guardOf = (person: string | null): { on: boolean; paired: boolean } | null => macGuardOf(person);
export const _setMacGuard = (fn: typeof guardOf) => void (guardOf = fn);
let guardOn = (person: string | null) => !!guardOf(person)?.on;
export const _setGuardOn = (fn: typeof guardOn) => void (guardOn = fn);

/** Whether the Mac can show and answer the request alone: a login or card whose vaults are all item vaults, or a
 *  change (its vault, and a move's target, item or free: the Mac holds their tokens; on-request vaults never). */
const macAnswers = (g: LoginGrant) => {
  const tier = (s: string) => vaultsOf(g.person).find((v) => v.slug === s)?.tier;
  if (g.kind === 'change') {
    const vs = g.change ? [g.change.vault, ...(g.change.op === 'move' ? [g.change.to] : [])] : [];
    return vs.length > 0 && vs.every((s) => tier(s) === 'item' || tier(s) === 'free');
  }
  return g.vaults.length > 0 && g.vaults.every((s) => tier(s) === 'item');
};

/** The phone approved (Face ID). With its own tokens (`itemTokens`) it read the items live itself (`items`) or made the
 *  change itself (`result`); the Mac is not involved. Without a token for a vault it sends its signed text
 *  (`text` + `signature`) and the paired Mac reads or changes (the Mac checks the signature). */
let notifyMac = guardNotify;
/** For tests: what goes to the Mac. */
export const _setNotify = (fn: typeof guardNotify) => void (notifyMac = fn);

/** Asks the person's Mac to read its item vaults' lists now (all of them, or the one named by slug or name), instead
 *  of at its next round (a personal or family 1Password account syncs only once an hour). For an item just added in
 *  1Password: login_list with refresh, or POST /api/site-logins/sync. Returns the slugs the Mac was asked for; empty when
 *  no Mac that reads item vaults is connected. */
export function syncItemVaultsNow(person: string, only?: string): string[] {
  const vs = vaultsOf(person).filter((v) => v.tier === 'item' && (!only || v.slug === only || v.name === only));
  return vs.map((v) => v.slug).filter((slug) => notifyMac(macPerson(person), { t: 'items-sync-now', vault: slug }, 'items'));
}

/** Tells the person's computer to forget its tokens for vaults the person removed (all of them, or those of `only`
 *  that are removed): it deletes them from its Keychain and stops reading them. Without this a removed vault kept
 *  being read there every few minutes (a Keychain prompt each time the helper changed) and came back with its next
 *  list. Returns the slugs sent. */
export function forgetOnMac(person: string, only?: unknown[]): string[] {
  const removed = removedVaults(person);
  const slugs = Object.keys(removed).filter((s) => !only || only.includes(s));
  return slugs.filter((slug) => notifyMac(macPerson(person), { t: 'items-forget', vault: slug, before: removed[slug] }, 'items'));
}

export async function approveOnPhone(person: string, grantId: string, body: Record<string, unknown>): Promise<LoginGrant> {
  const g = getLoginGrant(grantId);
  if (!g || g.person !== person) throw new Error('No such request.');
  const signed = typeof body.text === 'string' && typeof body.signature === 'string' ? { text: body.text, signature: body.signature } : undefined;
  if (g.kind === 'change' && body.result && typeof body.result === 'object') {
    // Made on the phone itself (its token, the SDK): only the outcome comes here.
    const after = approvingChange(person, grantId, body.rev, 'phone');
    const r = body.result as { ok?: unknown; item?: unknown; error?: unknown };
    // The lists come from the Mac: it reads the changed vault(s) now, so the next step sees the change at once.
    if (r.ok === true && g.change) for (const v of g.change.op === 'move' ? [g.change.vault, g.change.to] : [g.change.vault]) notifyMac(macPerson(person), { t: 'items-sync-now', vault: v }, 'items');
    return changeDone(person, grantId, { ok: r.ok === true, ...(typeof r.item === 'string' ? { item: r.item } : {}), ...(typeof r.error === 'string' ? { error: r.error } : {}) }) ?? after;
  }
  if (g.kind === 'change') {
    // COMPAT-UNTIL 2027-07-05: iPhone builds before login_change (no signature)
    // iPhone builds before login_change send no signature (they try to open vault tokens instead).
    if (!signed) throw new Error('This phone sent no signed change. Update Dreamshift on the phone (TestFlight) and approve again; the Computer guard must be paired (Settings › Your computer).');
    // The Mac checks the phone's signature with the key of the iPhone it is paired with: a Mac without one (a new Mac,
    // or paired with another iPhone) refuses every phone-signed change. Say so now and keep the request open, so the
    // person can still approve it on the Mac with Touch ID.
    const unpaired = macNotPaired(person, signed);
    if (unpaired) throw new Error(unpaired);
    const after = approvingChange(person, grantId, body.rev, 'phone', signed);
    void runChange(after);
    return after;
  }
  let items = (body.items && typeof body.items === 'object' ? { ...(body.items as Record<string, unknown>) } : {}) as Record<string, unknown>;
  // Read on the phone itself: nothing more to fetch. Otherwise the paired Mac reads what the phone signed.
  if (!Object.keys(items).length && signed && macAnswers(g) && macDoesItems(macPerson(person)) && !macNotPaired(person, signed)) {
    const live = await itemsCall(macPerson(person), { t: 'items-read', grant: grantId, ...signed }, LIVE_MS);
    if (live.ok === true && live.items && typeof live.items === 'object') items = { ...items, ...(live.items as Record<string, unknown>) };
    else console.log(`[logins] ${grantId}: read on the computer failed (${String(live.error ?? 'no answer').slice(0, 120)})`);
  }
  // A sealed connector's sign-in: the access token the phone minted after its claim (sitelogins.ts claimLogin).
  return approveLogin(person, grantId, body.tokens, body.rev, undefined, 'phone', items, g.mint ? body.mint : undefined, 'phone');
}

/** Why the person's Mac cannot take a phone-signed text, or null. From the Mac's own hello: it has no iPhone key
 *  (a new Mac, or the pairing was forgotten). Unknown (an older Mac, offline) is not refused here. */
function macNotPaired(person: string, _signed: { text: string; signature: string }): string | null {
  if (guardOf(macPerson(person))?.paired !== false) return null;
  return 'Your computer is not paired with this phone, so it cannot make what you approve here. Approve it on the computer instead: the Dreamshift app on the computer shows the request with "Approve with Touch ID". To approve on the phone again, pair it: iPhone → Settings › Your computer.';
}

/** Shows an open request in the Mac's Touch ID dialog (again): a change, or a login or card of item vaults. False when
 *  the Mac cannot answer it (guard off, a vault the Mac holds no token for, the Mac offline). */
/** Why the Mac could not show a request (items-cannot), per request id: the app's card shows it. */
const macNotes = new Map<string, string>();
const noteListeners = new Set<(person: string) => void>();
export const macNoteOf = (id: string) => macNotes.get(id);
export const onMacNote = (fn: (person: string) => void) => void noteListeners.add(fn);
onLoginGrantChange((g) => {
  if (g.state !== 'pending') macNotes.delete(g.id);
});

export function askItemsOnMac(g: LoginGrant): boolean {
  if (g.state !== 'pending' || !macAnswers(g) || !guardOn(macPerson(g.person))) return false;
  macNotes.delete(g.id);
  return guardNotify(macPerson(g.person), itemsAskOf(g), 'items');
}
/** Whether the Mac's Touch ID dialog can approve this request (for the app's card). */
export const macCanAnswer = (g: LoginGrant) => g.state === 'pending' && macAnswers(g) && guardOn(macPerson(g.person)) && macDoesItems(macPerson(g.person));

const running = new Set<string>();
/** Sends an approved change to the Mac; a Mac that is away gets it when it is back (items-hello). One at a time per
 *  change (the Mac runs each request id once anyway). Phone approvals send the signed text (and the agent's password,
 *  which the Mac checks against the signed hash); a Touch ID approval on the Mac sends only `items-run`: the Mac runs
 *  the change it showed and kept. */
async function runChange(g: LoginGrant) {
  if (g.state !== 'approving' || (!g.signed && g.by !== 'mac') || running.has(g.id)) return;
  running.add(g.id);
  try {
    const msg = g.by === 'mac' && !g.signed ? { t: 'items-run', grant: g.id } : { t: 'items-change', grant: g.id, ...g.signed, secrets: g.change ? changeSecretsOf(g.change) : {} };
    // From the moment the Mac may have it, a deny can no longer stop it (sitelogins.ts denyLogin).
    if (macDoesItems(macPerson(g.person))) markSent(g.id);
    const r = await itemsCall(macPerson(g.person), msg, 90_000);
    if (r.offline === true) {
      // Never reached the Mac: it only waits, and a deny can still stop it.
      if (r.sent !== true) unmarkSent(g.id);
      return console.log(`[logins] ${g.id}: the change waits for the computer (${String(r.error ?? '')})`);
    }
    const done = changeDone(g.person, g.id, { ok: r.ok === true, ...(typeof r.item === 'string' ? { item: r.item } : {}), ...(typeof r.error === 'string' ? { error: r.error } : {}) });
    console.log(`[logins] ${g.id}: change on the computer ${done?.result?.ok ? 'done' : `failed (${done?.result?.error ?? ''})`}`);
  } finally {
    running.delete(g.id);
  }
}

/** The request as the Mac shows it (no secrets): for its dialog and its own checks. */
export function itemsAskOf(g: LoginGrant) {
  const vs = vaultsOf(g.person);
  const name = (s: string) => vs.find((v) => v.slug === s)?.name ?? s;
  const before = g.kind === 'change' && g.change && 'item' in g.change ? vs.find((v) => v.slug === g.change!.vault)?.index?.find((m) => m.id === (g.change as { item: string }).item) : undefined;
  return {
    t: 'items-ask',
    grant: g.id,
    rev: g.rev,
    person: g.person,
    taskTitle: g.taskTitle,
    reason: g.reason,
    sites: [...g.sites],
    minutes: g.minutes,
    kind: g.kind ?? 'login',
    items: g.kind === 'card' && g.card ? [{ vault: g.card.vault, id: g.card.id, title: g.card.title, host: g.items[0]?.host ?? '', last4: g.card.last4, vaultName: name(g.card.vault) }] : g.items.filter((i) => i.id || g.kind === 'change').map((i) => ({ vault: i.vault, id: i.id ?? '', title: i.title, host: i.host, vaultName: name(i.vault) })),
    ...(g.kind === 'change' && g.change ? { change: g.change, lines: changeLines(g.change, before ? { title: before.title, url: before.hosts[0], username: before.user } : undefined, name) } : {}),
    ...(g.kind === 'card' ? { amount: g.amount ?? null, submit: g.submit === true } : {}),
  };
}

const asks = new Map<string, NodeJS.Timeout>();
onLoginGrantChange((g, change) => {
  if (!macAnswers(g)) return;
  if (change === 'requested' || change === 'added') {
    clearTimeout(asks.get(g.id));
    const t = setTimeout(() => {
      asks.delete(g.id);
      const now = getLoginGrant(g.id);
      // Only while the Mac guard is on (like loginsonmac.ts): without it any agent could fake the Mac's answer.
      if (now?.state === 'pending' && guardOn(macPerson(now.person))) guardNotify(macPerson(now.person), itemsAskOf(now), 'items');
    }, 2_000);
    t.unref?.();
    asks.set(g.id, t);
  } else if (change === 'decided') {
    clearTimeout(asks.get(g.id));
    asks.delete(g.id);
    guardNotify(macPerson(g.person), { t: 'logins-dismiss', id: g.id }, 'items');
  }
});

/** items-config: whose vaults these are, the iPhone's logins key with its signature (the Mac seals only to a key the
 *  iPhone it trusts signed) and the vaults the iPhone has no token copy of yet (`phoneNeeds`). */
function sendConfig(person: string | null, p: string) {
  const key = phoneKeyOf(p);
  guardNotify(person, { t: 'items-config', person: p, key: key ? { publicKey: key.publicKey, text: key.text ?? null, signature: key.signature ?? null } : null, phoneNeeds: phoneNeeds(p) }, 'items');
}

/** What the Mac sends by itself. */
export async function onItemsEvent(person: string | null, m: Record<string, unknown>): Promise<void> {
  const p = person ?? '';
  // Which vaults the Mac holds a token for (Macs before this send none: then nothing is refused early).
  if (m.t === 'items-hello' || m.t === 'items-sync') {
    setMacVaults(p, m.changeable);
    // A vault the person removed that the computer still holds a token for (it was offline then, or ran an older
    // build): it forgets it now, unless it was set up there again since (the computer checks `before`).
    forgetOnMac(p, Array.isArray(m.changeable) ? m.changeable : []);
  }
  if (m.t === 'items-hello') {
    sendConfig(person, p);
    for (const g of changesWaiting(p)) void runChange(g);
    // Open requests never run out: the Mac shows them again (after its own restart it lost its dialogs).
    for (const g of openLoginGrants(p)) askItemsOnMac(g);
    return;
  }
  if (m.t === 'items-sync') {
    syncItemVaults(p, m.vaults);
    // Companion mode: a vault the iPhone has no token copy of yet (set up on the Mac since, a new iPhone key) is
    // asked for again with each round, until the Mac sent it.
    if (phoneNeeds(p).length) sendConfig(person, p);
    return;
  }
  if (m.t === 'items-share') {
    // The Mac sealed its own tokens to the iPhone key it checked (signed by the iPhone it trusts): the iPhone then
    // reads, changes and lists these vaults on its own, also while the Mac is offline. Only boxes for the phone key
    // the server has are taken (setPhoneToken checks).
    for (const raw of Array.isArray(m.vaults) ? m.vaults.slice(0, 50) : []) {
      const v = raw as { name?: unknown; account?: unknown; sealed?: unknown };
      try {
        setPhoneToken(p, { name: v.name, account: v.account, sealed: v.sealed, addedAt: (raw as { addedAt?: unknown }).addedAt }, true);
        console.log(`[logins] ${p || 'single'}: the computer shared ${String(v.name).slice(0, 60)} with the phone`);
      } catch (e) {
        console.log(`[logins] ${p || 'single'}: the computer's copy of ${String(v.name).slice(0, 60)} for the phone was refused (${(e as Error).message})`);
      }
    }
    return;
  }
  if (m.t === 'items-cannot' && typeof m.grant === 'string') {
    const g = getLoginGrant(m.grant);
    if (!g || g.person !== p || g.state !== 'pending' || !macAnswers(g)) return;
    // The Mac could not read what a login or card names (most often a 1Password rate limit): no dialog there. Keep why,
    // so the app's card says it instead of "the Touch ID dialog is open".
    if (m.gone !== true) {
      const error = String(m.error ?? '').slice(0, 300);
      // The vault is paused for everyone (the iPhone reads it with the same service account): new requests for it
      // are refused at once with the time, instead of asking a device that would only fail.
      if (m.limited === true) pauseVaults(p, g.kind === 'change' && g.change ? [g.change.vault] : g.vaults);
      macNotes.set(g.id, m.limited === true ? `1Password limits reads of this vault for about an hour, so your computer could not show the Touch ID dialog. Try again later, or use an item from another vault. (${error.slice(0, 160)})` : `Your computer could not read it from 1Password, so it showed no Touch ID dialog: ${error}`);
      for (const fn of noteListeners) fn(p);
      console.log(`[logins] ${g.id}: the computer could not show it (${error.slice(0, 160)})`);
      return;
    }
    // The item it names is gone from 1Password (archived or deleted already). Then neither device can make the
    // change: end it with that reason, so the agent learns it at once.
    if (g.kind !== 'change') return;
    const error = `1Password: the item is archived or deleted already (${String(m.error ?? '').slice(0, 160)}). Nothing was changed.`;
    if (failChange(p, g.id, error)) console.log(`[logins] ${g.id}: ended, the item is gone`);
    return;
  }
  if (m.t !== 'items-local' || typeof m.grant !== 'string') return;
  const g = getLoginGrant(m.grant);
  if (!g || g.person !== p || !macAnswers(g)) return;
  if (m.ok !== true) {
    if (g.state === 'pending' || g.state === 'approving') denyLogin(p, g.id, 'mac');
    return;
  }
  if (g.state !== 'pending' || !guardOn(person)) return;
  try {
    if (g.kind === 'change') {
      // Touch ID on the Mac: the Mac claims the request and runs it only when this (single, synchronous) step says it
      // won: a deny or the phone's approval that came first leaves it pending no more, and the Mac runs nothing.
      const after = approvingChange(p, g.id, m.rev, 'mac');
      if (m.claim === true) void runChange(after);
      else {
        // A Mac before the claim step ran the change right after Touch ID and sends its result.
        const r = (m.result ?? {}) as { ok?: unknown; item?: unknown; error?: unknown };
        changeDone(p, g.id, { ok: r.ok === true, ...(typeof r.item === 'string' ? { item: r.item } : {}), ...(typeof r.error === 'string' ? { error: r.error } : {}) });
      }
    } else await approveLogin(p, g.id, {}, m.rev, undefined, 'mac', m.items);
    console.log(`[logins] ${g.id}: approved on the computer`);
  } catch (e) {
    console.log(`[logins] ${g.id}: the computer's approval was refused (${(e as Error).message})`);
  }
}
setItemsEvent((person, m) => void onItemsEvent(person, m));
