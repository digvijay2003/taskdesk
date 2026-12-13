// What `login_fill`, `login_otp` and `login_list` do (tools.ts), with the browser and 1Password as parameters so the
// tests run it with fakes. The texts go back to the agent: titles, hosts, tiers and item ids, never a secret.
import type { FillRequest, FillResult } from './loginfill.ts';
import type { CardRequest, CardResult } from './cardfill.ts';
import type { TaskTab } from './browser.ts';
import { type ItemMeta, type ItemSecrets, type OpRunner, parseTotp, runOp, totpCode, totpLeft } from './onepass.ts';
import { type ItemChange, cleanChange } from './itemlogins.ts';
import { syncItemVaultsNow } from './itemsonmac.ts';
import { agentChange, isOwnVault, overviewOf } from './pwstore.ts';
import { activity } from './activity.ts';
import {
  type LoginGrant,
  type Tier,
  activeCard,
  approvedItems,
  getLoginGrant,
  requestChange,
  cardSecretsOf,
  requestCard,
  useCard,
  fillAllowed,
  freeItems,
  freeSecrets,
  frameHostsFor,
  hostMatch,
  IDPS,
  idpOf,
  logFill,
  logFreeFill,
  requestLogin,
  secretsOf,
  siteOf,
  vaultsOf,
  pausedNote,
  waitForLogin,
} from './sitelogins.ts';

export type FlowDeps = {
  /** The task's tab: `where` "server" (the server browser), "computer" (the person's own Chrome, browser_mac), or
   *  neither (the one used last). May throw with a reason the agent reads. */
  tab: (person: string | null, taskId: string, hint?: string, where?: 'server' | 'computer') => Promise<TaskTab | null>;
  fill: (profile: string, targetId: string, req: FillRequest, tab?: TaskTab) => Promise<FillResult>;
  /** Types a card into the tab's payment form (cardfill.ts); only for card_fill. */
  fillCard?: (profile: string, targetId: string, req: CardRequest) => Promise<CardResult>;
  run?: OpRunner;
  /** How long a call waits for the phone (ms). */
  waitMs?: number;
  /** Told about every fill (activity rows); never a value. */
  onFill?: (taskId: string, line: string) => void;
  /** login_list's refresh: asks the Mac to read its item vaults' lists now (itemsonmac.ts syncItemVaultsNow). */
  resync?: (person: string, only?: string) => string[];
  /** How long login_list's refresh waits for the new lists (ms). */
  resyncMs?: number;
};
export type FlowCtx = { person: string; taskId: string; taskTitle: string; name: string };
export type FlowOut = { text: string; isError?: boolean; waiting?: string };

/** Requests a tool call is waiting on right now (its decision comes back as the call's result, no message). */
const waiting = new Set<string>();
export const loginWaited = (id: string) => waiting.has(id);

type Candidate = { tier: Tier; vault: string; vaultName: string; meta: ItemMeta; score: number; grant?: string };

const tierWord = (t: Tier) => (t === 'free' ? 'free' : 'on request');
const describe = (c: Candidate) => `- ${c.meta.title} (${c.meta.hosts.join(', ')}${c.meta.user ? `, ${c.meta.user}` : ''}) · ${c.vaultName} (vault ${c.vault}), ${c.meta.fill === false ? 'passkey only, nothing to fill' : `${tierWord(c.tier)}${c.grant ? ', approved' : ''}`} · item_id ${c.meta.id}`;

/** An item with nothing to type (no username, password or one-time code: a passkey or "Sign in with …" entry): the
 *  agent learns it up front, and nobody is asked to approve a fill that cannot happen. */
export function passkeyOnly(name: string, titles: string[], host: string): string {
  const what = titles.length === 1 ? `"${titles[0]}" holds` : `The logins for ${host} (${titles.map((t) => `"${t}"`).join(', ')}) hold`;
  return `${what} no username, password or one-time code in ${name}'s password manager (passkey only, or a "Sign in with …" entry), so there is nothing to fill and Taskdesk asks nobody. Sign in with the site's passkey instead (its "Sign in with a passkey" button; Taskdesk hands the passkey request to ${name}'s computer), or with its "Sign in with Google" (or Microsoft, Apple) button and then login_fill on the provider's page.`;
}

/** Every item of the person's vaults that fits the host, best fit only (free vaults' lists are read when stale). */
async function candidates(ctx: FlowCtx, host: string, run: OpRunner): Promise<{ list: Candidate[]; all: Candidate[]; notes: string[] }> {
  const notes: string[] = [];
  const site = siteOf(host);
  const all: Candidate[] = [];
  const score = (m: ItemMeta) => Math.max(0, ...m.hosts.map((h) => hostMatch(h, host)));
  for (const f of await freeItems(ctx.person, run)) {
    if (f.error) notes.push(`${f.vault.name}: ${f.error}`);
    for (const m of listMatch(f.items, host)) all.push({ tier: 'free', vault: f.vault.slug, vaultName: f.vault.name, meta: m, score: score(m) });
  }
  const approved = approvedItems(ctx.taskId, site).filter((a) => a.meta.hosts.some((h) => hostMatch(h, host) > 0));
  const vaults = vaultsOf(ctx.person);
  for (const a of approved) all.push({ tier: 'request', vault: a.vault, vaultName: vaults.find((v) => v.slug === a.vault)?.name ?? a.vault, meta: a.meta, score: score(a.meta), grant: a.grant });
  for (const v of vaults.filter((x) => x.tier !== 'free'))
    for (const m of listMatch(v.index ?? [], host)) if (!all.some((c) => c.vault === v.slug && c.meta.id === m.id)) all.push({ tier: 'request', vault: v.slug, vaultName: v.name, meta: m, score: score(m) });
  const best = Math.max(0, ...all.map((c) => c.score));
  // `list`: the best fit (what fills by itself); `all`: every item that fits the site at all, best first, so an item
  // saved for the parent domain (google.com) stays pickable by item_id next to ones for the exact host.
  return { list: all.filter((c) => c.score === best), all: all.filter((c) => c.score > 0).sort((a, b) => b.score - a.score), notes };
}

/** login_list's search: every item that fits the site at all (the same host, a parent, or the same registrable
 *  domain), best fit first; not only the best tier like a fill. */
export function listMatch<T extends { hosts: string[] }>(items: T[], want: string): T[] {
  const score = (m: T) => Math.max(0, ...m.hosts.map((h) => hostMatch(h, want)));
  return items.filter((m) => score(m) > 0).sort((a, b) => score(b) - score(a));
}

/** `login_list`: the items for a site (or all), without secrets. */
export async function loginList(ctx: FlowCtx, site: string | undefined, deps: FlowDeps, query?: string, refresh?: boolean): Promise<FlowOut> {
  const run = deps.run ?? runOp;
  let vaults = vaultsOf(ctx.person);
  if (!vaults.length) return { text: `${ctx.name} has no password-manager vaults set up for website logins.`, isError: true };
  const refreshNotes: string[] = [];
  if (refresh) {
    const items = vaults.filter((v) => v.tier === 'item');
    const before = new Map(items.map((v) => [v.slug, v.indexedAt ?? 0]));
    const asked = (deps.resync ?? syncItemVaultsNow)(ctx.person);
    if (!items.length) refreshNotes.push('refresh: no vault here is read by the Mac (free vaults are read again by the server itself)');
    else if (!asked.length) refreshNotes.push(`refresh: ${ctx.name}'s Mac is not connected, so the lists are as of its last sync`);
    else {
      // The Mac reads each vault (a few seconds) and sends its list (items-sync); wait for those.
      const until = Date.now() + (deps.resyncMs ?? 25_000);
      const fresh = () => asked.every((s) => (vaultsOf(ctx.person).find((v) => v.slug === s)?.indexedAt ?? 0) > (before.get(s) ?? 0));
      while (!fresh() && Date.now() < until) await new Promise((r) => setTimeout(r, 500));
      const late = asked.filter((s) => (vaultsOf(ctx.person).find((v) => v.slug === s)?.indexedAt ?? 0) <= (before.get(s) ?? 0));
      if (late.length) refreshNotes.push(`refresh: no new list yet from the Mac for ${late.join(', ')} (1Password slow or not reachable there); call again in a minute`);
    }
    vaults = vaultsOf(ctx.person);
  }
  const want = site?.trim().toLowerCase().replace(/^https?:\/\//, '').split('/')[0];
  const q = query?.trim().toLowerCase();
  const hit = (m: ItemMeta) => !q || `${m.title} ${m.hosts.join(' ')} ${m.user ?? ''}`.toLowerCase().includes(q);
  const rows: string[] = [];
  const notes: string[] = [...refreshNotes];
  for (const f of await freeItems(ctx.person, run)) {
    if (f.error) notes.push(`${f.vault.name}: ${f.error}`);
    for (const m of (want ? listMatch(f.items, want) : f.items).filter(hit)) rows.push(describe({ tier: 'free', vault: f.vault.slug, vaultName: f.vault.name, meta: m, score: 0 }));
  }
  for (const v of vaults.filter((x) => x.tier !== 'free')) {
    if (!v.index) notes.push(`${v.name} (on request): its list is not known yet; a fill on a site asks the phone anyway`);
    for (const m of (want ? listMatch(v.index ?? [], want) : (v.index ?? [])).filter(hit)) rows.push(describe({ tier: 'request', vault: v.slug, vaultName: v.name, meta: m, score: 0 }));
  }
  const own = overviewOf(ctx.person);
  if (own.length) notes.push(`Taskdesk vaults to save logins in with login_change (made at once): ${own.map((v) => `${v.slug} (${v.level === 'free' ? 'fills at once' : v.level === 'approval' ? 'asks first' : 'never for agents'})`).join(', ')}`);
  const head = rows.length ? `Logins${want ? ` for ${want}` : ''}${q ? ` matching "${q}"` : ''} (${rows.length}):\n${rows.slice(0, 200).join('\n')}` : `No login${want ? ` for ${want}` : ''} in ${ctx.name}'s vaults.${want ? ` ${noItemHint(ctx.name, want)}` : ''}`;
  return { text: `${head}${notes.length ? `\nNotes: ${notes.join('; ')}` : ''}\nFree ones fill at once; passkey-only ones have nothing to fill (use the site's passkey or its "Sign in with …" button, no approval); on-request ones need ${ctx.name}'s approval on the phone or the Mac (Touch ID) (one approval covers this task and that site for a while; items of vaults ${ctx.name}'s Mac keeps are handed over one by one). Propose a new login, a change, a move or a delete with login_change.` };
}

/** What to try when no item fits a site: the site may sign in through Google, Microsoft or Apple, whose account login
 *  is the one to use (on the provider's own page). On that page itself: the account chooser, or the provider login. */
export function noItemHint(name: string, host: string): string {
  const idp = idpOf(host);
  if (idp) return `This is ${idp.name}'s sign-in page: if it shows an account chooser with ${name}'s account, click it (no password needed). Else ${name}'s ${idp.name} login is not in the vaults.`;
  return `Many sites sign in through Google, Microsoft or Apple instead of a password: look for a "Sign in with Google" (or Microsoft, Apple) button and click it. On the provider's page call login_fill again there (it fills ${name}'s ${IDPS.map((p) => p.name).join(' / ')} login), or, when the account is already signed in in this browser, just pick it in the account chooser.`;
}

/** The current code of an item's TOTP secret. */
function codeOf(s: ItemSecrets): string | undefined {
  if (!s.otp) return undefined;
  try {
    const t = parseTotp(s.otp);
    // A code about to run out: the next one (the site checks it a moment later).
    return totpLeft(t) < 4 ? totpCode(t, Date.now() + 5_000) : totpCode(t);
  } catch {
    return undefined;
  }
}

async function doFill(ctx: FlowCtx, tab: TaskTab, c: Candidate, s: ItemSecrets, kind: 'login' | 'otp', submit: boolean, deps: FlowDeps): Promise<FlowOut> {
  const host = new URL(tab.url).hostname.toLowerCase();
  const site = siteOf(host);
  const log = (status: 'ok' | 'refused' | 'error', detail?: string) => {
    const f = { item: c.meta.title, site, kind, status, ...(detail ? { detail } : {}) };
    if (c.grant) logFill(c.grant, f);
    else logFreeFill(ctx.person, ctx.taskId, ctx.taskTitle, c.vault, f);
    console.log(`[logins] ${ctx.taskId}: ${kind} "${c.meta.title}" (${tierWord(c.tier)}, ${c.vaultName}) on ${host}: ${status}`);
  };
  const allowed = fillAllowed(tab.url, c.meta.hosts);
  if (!allowed.ok) {
    log('refused', 'host');
    return { text: allowed.why, isError: true };
  }
  if (kind === 'login' && !s.username && !s.password && !s.otp) return { text: passkeyOnly(ctx.name, [c.meta.title], host), isError: true };
  const code = codeOf(s);
  if (kind === 'otp' && !code) {
    log('error', 'no otp');
    return { text: `"${c.meta.title}" has no one-time-password field in the password manager, so Taskdesk cannot make a code. Ask ${ctx.name} for the code with ask_user.`, isError: true };
  }
  const tabHost = allowed.host;
  // The form may send to the tab's own site (its registrable domain) or the item's hosts, nowhere else (loginfill.ts).
  const sites = [siteOf(tabHost)];
  // A sign-in widget the site embeds from another host (FRAME_LOGINS, a fixed list): its frame may get the login too.
  const frameHosts = frameHostsFor(tabHost);
  const req: FillRequest = kind === 'otp' ? { hosts: c.meta.hosts, tabHost, sites, frameHosts, otp: code, submit } : { hosts: c.meta.hosts, tabHost, sites, frameHosts, username: s.username, password: s.password, otp: code, submit };
  let r: FillResult;
  try {
    r = await deps.fill(tab.profile, tab.targetId, req, tab);
  } catch (e) {
    log('error', (e as Error).message);
    return { text: `The fill failed: ${(e as Error).message}`, isError: true };
  }
  if (!r.ok) {
    log(r.error === 'host' ? 'refused' : 'error', r.error);
    if (r.error === 'host') return { text: `The tab moved to ${r.host} meanwhile, which is not ${c.meta.title}'s site. Nothing was filled.`, isError: true };
    const want = kind === 'otp' ? 'a one-time-code field' : 'a username or password field';
    if (r.blocked) return { text: `The sign-in form on ${host} is in a frame of ${r.blocked}, which is not allowed for "${c.meta.title}". Nothing was filled. Ask ${ctx.name} to sign in there by hand (ask_user).`, isError: true };
    return { text: `No ${want} found on ${host} (${tab.title}). Open the sign-in form (click "Sign in", accept cookies) and call again.`, isError: true };
  }
  log('ok');
  deps.onFill?.(ctx.taskId, `Filled ${r.filled.join(' + ')} of “${c.meta.title}” on ${host} (${c.vaultName}, ${tierWord(c.tier)})`);
  if (r.notSent) return { text: `Filled ${r.filled.join(' and ')} of "${c.meta.title}" on ${host}, but did not send the form: it sends to ${r.notSent}, which is not ${host}'s site over https. Check the page; do not send it unless it is really the site's own sign-in.` };
  const more = r.filled.includes('otp') ? '' : r.filled.includes('password') ? ' If the site asks for a one-time code next, call login_otp.' : ' The site asks for the password on a next page: call login_fill again there.';
  return { text: `Filled ${r.filled.join(' and ')} of "${c.meta.title}" on ${host}${r.submitted ? ' and sent the form' : ''}. Check the page now.${more}` };
}

/** `login_fill` (kind login) and `login_otp` (kind otp). */
/** The text when the task has no tab to fill (`where` as asked). */
function noTabText(url: string | undefined, where: 'server' | 'computer' | undefined, what: string): string {
  const addr = url ? ` whose address contains "${url}"` : '';
  if (where === 'computer') return `This task has no tab${addr} in your browser_mac connection (Chrome on the computer). Open the site's ${what} there first (browser_mac navigate_page, or share the person's tab), then call again.`;
  if (where === 'server') return `This task has no open tab in the server browser${addr}. Open the site's ${what} there first (navigate_page), then call again.`;
  return `This task has no open tab${addr} in the server browser or in browser_mac. Open the site's ${what} in one of them first (navigate_page), then call again.`;
}

export async function loginFill(ctx: FlowCtx, args: { reason?: string; url?: string; item_id?: string; submit?: boolean; search?: boolean; vault?: string; browser?: 'server' | 'computer' }, kind: 'login' | 'otp', deps: FlowDeps): Promise<FlowOut> {
  const run = deps.run ?? runOp;
  if (!vaultsOf(ctx.person).length) return { text: `${ctx.name} has no password-manager vaults set up for website logins. Ask ${ctx.name} to sign in (ask_user with browser).`, isError: true };
  let tab: TaskTab | null;
  try {
    tab = await deps.tab(ctx.person || null, ctx.taskId, args.url, args.browser);
  } catch (e) {
    return { text: (e as Error).message, isError: true };
  }
  if (!tab) return { text: noTabText(args.url, args.browser, 'sign-in page'), isError: true };
  let host: string;
  try {
    host = new URL(tab.url).hostname.toLowerCase();
  } catch {
    return { text: 'The tab has no web address.', isError: true };
  }
  if (!host || !/^https?:$/.test(new URL(tab.url).protocol)) return { text: `The tab is on ${tab.url.slice(0, 80)}, not a web page.`, isError: true };
  const site = siteOf(host);
  const submit = args.submit !== false;
  const { list, all, notes } = await candidates(ctx, host, run);
  let pick = args.item_id ? all.find((c) => c.meta.id === args.item_id) : undefined;
  if (args.item_id && !pick) return { text: `No login with item_id ${args.item_id} fits ${host}.${all.length ? `\nThese do:\n${all.map(describe).join('\n')}` : ''}`, isError: true };
  // Items with nothing to type never fill and are never asked for: say so before anyone is asked.
  if (pick?.meta.fill === false) return { text: passkeyOnly(ctx.name, [pick.meta.title], host), isError: true };
  const typable = list.filter((c) => c.meta.fill !== false);
  if (!pick && list.length && !typable.length) return { text: passkeyOnly(ctx.name, [...new Set(list.map((c) => c.meta.title))], host), isError: true };
  if (!pick && typable.length > 1) {
    // The same item twice (approved and from the index) is one; else the agent picks.
    const ids = new Set(typable.map((c) => `${c.vault}/${c.meta.id}`));
    if (ids.size > 1) return { text: `Several logins fit ${host}. Call again with the item_id of the right one:\n${all.map(describe).join('\n')}` };
  }
  pick ??= typable.find((c) => c.grant) ?? typable[0];
  const requestVaults = vaultsOf(ctx.person).filter((v) => v.tier !== 'free');
  if (!pick) {
    // No known item. An on-request vault whose list is not known (or `search`) may still have one: ask the phone.
    let unknown = requestVaults.filter((v) => args.search || !v.index);
    // One vault per request: an approval opens only the vault it names.
    if (args.vault) unknown = unknown.filter((v) => v.name === args.vault || v.slug === args.vault);
    if (unknown.length > 1) return { text: `No known login fits ${host}. Say which on-request vault to ask for (vault): ${unknown.map((v) => `"${v.name}"`).join(', ')}.`, isError: true };
    if (!unknown.length) return { text: `No login for ${host} in ${ctx.name}'s vaults.${notes.length ? ` (${notes.join('; ')})` : ''} ${noItemHint(ctx.name, host)} If it should be in an on-request vault that changed lately, call again with search: true. Else ask ${ctx.name} to sign in (ask_user with browser).`, isError: true };
    return ask(ctx, args.reason, { site, host, vaults: unknown.map((v) => v.slug) }, tab, kind, submit, deps);
  }
  if (pick.tier === 'free') {
    let got: { meta: ItemMeta; s: ItemSecrets };
    try {
      got = await freeSecrets(ctx.person, pick.vault, pick.meta.id, run);
    } catch (e) {
      return { text: `Password manager: ${(e as Error).message}`, isError: true };
    }
    // The item's own URLs from 1Password decide, not the cached list.
    return doFill(ctx, tab, { ...pick, meta: { ...pick.meta, hosts: got.meta.hosts } }, got.s, kind, submit, deps);
  }
  if (pick.grant) {
    const s = secretsOf(pick.grant, `${pick.vault}/${pick.meta.id}`);
    if (s) return doFill(ctx, tab, pick, s, kind, submit, deps);
  }
  return ask(ctx, args.reason, { site, host, vaults: [pick.vault], item: { vault: pick.vault, id: pick.meta.id, title: pick.meta.title } }, tab, kind, submit, deps);
}

async function ask(ctx: FlowCtx, reason: string | undefined, what: { site: string; host: string; vaults: string[]; item?: { vault: string; id: string; title: string } }, tab: TaskTab, kind: 'login' | 'otp', submit: boolean, deps: FlowDeps): Promise<FlowOut> {
  if (!reason || reason.trim().length < 3) return { text: `The login for ${what.host} needs ${ctx.name}'s approval on the phone or the Mac (Touch ID). Call again with a reason: one short sentence for ${ctx.name}'s lock screen (what you sign in for).`, isError: true };
  // A vault 1Password limits right now: asking a device would only fail (and keep the limit going).
  const paused = pausedNote(ctx.person, what.vaults);
  if (paused) return { text: `${paused} Nobody was asked. Call login_fill again after that time, or ask ${ctx.name} to sign in another way (ask_user with browser).`, isError: true };
  let g: LoginGrant;
  try {
    g = requestLogin({ person: ctx.person, taskId: ctx.taskId, taskTitle: ctx.taskTitle, reason, site: what.site, host: what.host, vaults: what.vaults, ...(what.item ? { item: what.item } : {}) }).grant;
  } catch (e) {
    return { text: (e as Error).message, isError: true };
  }
  waiting.add(g.id);
  let after: LoginGrant | undefined;
  try {
    after = await waitForLogin(g.id, deps.waitMs ?? 90_000);
  } finally {
    waiting.delete(g.id);
  }
  if (after?.state === 'active') {
    const items = approvedItems(ctx.taskId, what.site).filter((a) => a.grant === g.id && a.meta.hosts.some((h) => hostMatch(h, what.host) > 0));
    const hit = (what.item ? items.find((a) => a.meta.id === what.item!.id) : undefined) ?? (items.length === 1 ? items[0] : undefined);
    if (!hit) {
      if (!items.length) return { text: `${ctx.name} approved, but no login of the approved vault(s) fits ${what.host}.`, isError: true };
      return { text: `Approved. Several logins fit ${what.host}; call login_fill again with the item_id of the right one:\n${items.map((a) => `- ${a.meta.title} (${a.meta.hosts.join(', ')}) · item_id ${a.meta.id}`).join('\n')}` };
    }
    const s = secretsOf(g.id, hit.key);
    const vaults = vaultsOf(ctx.person);
    if (!s) return { text: 'The approval ended already.', isError: true };
    // The tab again: the agent may have moved on while the phone decided.
    // In the same browser (server or computer) as the tab the approval was asked for.
    const again = (hint?: string) => deps.tab(ctx.person || null, ctx.taskId, hint, tab.where).catch(() => null);
    const now = (await again(tab.url.split('#')[0])) ?? (await again()) ?? tab;
    return doFill(ctx, now, { tier: 'request', vault: hit.vault, vaultName: vaults.find((v) => v.slug === hit.vault)?.name ?? hit.vault, meta: hit.meta, score: 2, grant: g.id }, s, kind, submit, deps);
  }
  if (after?.state === 'denied') return { text: `${ctx.name} denied the login for ${what.host}. Accept it; do not try another way to sign in there.` };
  if (after && after.state !== 'pending') return { text: endedText(ctx, after, kind === 'otp' ? 'login_otp' : 'login_fill'), isError: true };
  return { text: `Waiting for ${ctx.name}'s approval on the phone or the Mac (Touch ID) (login for ${what.site}). End your turn now with one short line saying so; Taskdesk sends you a message when ${ctx.name} decides, then call ${kind === 'otp' ? 'login_otp' : 'login_fill'} again.`, waiting: g.id };
}

/** What the agent learns when a request ended without a decision: a failed approval is not a denial. */
export function endedText(ctx: { name: string }, g: LoginGrant, tool: string): string {
  const what = g.kind === 'card' ? 'card' : 'login';
  if (g.failedOn) {
    const where = g.failedOn === 'phone' ? 'phone' : 'computer';
    return `${ctx.name} approved on the ${where}, but the ${where} could not fetch the ${what}: ${(g.error ?? 'unknown error').replace(/\.$/, '')}. This is not a denial.${g.retry === false ? ` Do not ask again before the time it names (or the fix it names); tell ${ctx.name} if you are stuck.` : ` You may call ${tool} again (Taskdesk asks ${ctx.name} again).`}`;
  }
  return `The request ended without a ${what}${g.error ? ` (${g.error})` : ''}.`;
}

// ---------- credit cards (card_list, card_fill) ----------

/** The person's cards (title, last 4, expiry; never the number or the code), every vault. */
function allCards(person: string) {
  return vaultsOf(person).flatMap((v) => (v.cards ?? []).map((c) => ({ vault: v, card: c })));
}

/** `card_list`: the cards agents may ask for (on-request vaults only fill). */
export function cardList(ctx: FlowCtx): FlowOut {
  const all = allCards(ctx.person);
  if (!all.length) return { text: `No credit cards in ${ctx.name}'s vaults for Taskdesk (or their list is not known yet: ${ctx.name} runs the logins setup again with --reindex on the Mac).` };
  const rows = all.map(({ vault, card }) => `- ${card.title} •••• ${card.last4}${card.exp ? `, expires ${card.exp}` : `, no expiry date in the password manager${card.expHint ? ` (fields that could hold it: ${card.expHint})` : ''}`} · ${vault.name}${vault.tier === 'free' ? ' (free vault: cards fill only from on-request vaults)' : ''} · item_id ${card.id}`);
  return { text: `Cards (${rows.length}):\n${rows.join('\n')}\nEvery card fill needs ${ctx.name}'s approval on the phone or the Mac (Touch ID) for one payment on one site.` };
}

/** `card_fill`: types a card into the payment form of the task's tab, after an approval for exactly this payment. */
export async function cardFill(ctx: FlowCtx, args: { reason?: string; item_id?: string; url?: string; amount?: string; submit?: boolean }, deps: FlowDeps): Promise<FlowOut> {
  if (!deps.fillCard) return { text: 'Card fills are not available here.', isError: true };
  // Cards fill only in the server browser: their fields sit in payment iframes of another site (Stripe, Adyen, …),
  // which the extension on the computer does not reach as targets of their own (docs/logins.md "Credit cards").
  const tab = await deps.tab(ctx.person || null, ctx.taskId, args.url, 'server').catch(() => null);
  if (!tab) return { text: `${noTabText(args.url, 'server', 'payment page')} Cards fill only in the server browser, not in browser_mac.`, isError: true };
  let host: string;
  try {
    const u = new URL(tab.url);
    if (u.protocol !== 'https:') return { text: `The tab is not on https (${u.protocol}//${u.hostname}): no card is filled there.`, isError: true };
    host = u.hostname.toLowerCase();
  } catch {
    return { text: 'The tab has no web address.', isError: true };
  }
  if (hostMatch(host, host) === 0) return { text: `No card is filled on ${host} (localhost, an IP address or a public suffix).`, isError: true };
  const site = siteOf(host);
  const all = allCards(ctx.person);
  const usable = all.filter((c) => c.vault.tier !== 'free');
  let pick = args.item_id ? all.find((c) => c.card.id === args.item_id) : usable.length === 1 ? usable[0] : undefined;
  if (args.item_id && !pick) return { text: `No card with item_id ${args.item_id}. ${cardList(ctx).text}`, isError: true };
  if (!pick) return { text: usable.length ? `Several cards: call card_fill again with the item_id of the right one.\n${cardList(ctx).text}` : cardList(ctx).text, isError: true };
  if (pick.vault.tier === 'free') return { text: `${pick.card.title} is in ${pick.vault.name}, a free vault: cards fill only from on-request vaults (one approval per payment). Ask ${ctx.name} to move it.`, isError: true };
  const submit = args.submit === true;
  const card = { vault: pick.vault.slug, id: pick.card.id, title: pick.card.title, last4: pick.card.last4 };
  const ready = activeCard(ctx.taskId, site, card.id, submit, args.amount);
  if (ready) return doCard(ctx, tab, ready, site, submit, deps);
  if (!args.reason || args.reason.trim().length < 3) return { text: `A card fill needs ${ctx.name}'s approval. Call again with a reason: one short sentence for ${ctx.name}'s lock screen (what you pay for), and the amount if you know it.`, isError: true };
  const paused = pausedNote(ctx.person, [card.vault]);
  if (paused) return { text: `${paused} Nobody was asked. Call card_fill again after that time.`, isError: true };
  let g: LoginGrant;
  try {
    g = requestCard({ person: ctx.person, taskId: ctx.taskId, taskTitle: ctx.taskTitle, reason: args.reason, site, host, card, ...(args.amount ? { amount: args.amount } : {}), submit });
  } catch (e) {
    return { text: (e as Error).message, isError: true };
  }
  waiting.add(g.id);
  let after: LoginGrant | undefined;
  try {
    after = await waitForLogin(g.id, deps.waitMs ?? 90_000);
  } finally {
    waiting.delete(g.id);
  }
  if (after?.state === 'active') {
    const now = (await deps.tab(ctx.person || null, ctx.taskId, tab.url.split('#')[0], 'server')) ?? (await deps.tab(ctx.person || null, ctx.taskId, undefined, 'server')) ?? tab;
    return doCard(ctx, now, after, site, submit, deps);
  }
  if (after?.state === 'denied') return { text: `${ctx.name} denied this payment. Accept it; do not try another way to pay.` };
  if (after && after.state !== 'pending') return { text: endedText(ctx, after, 'card_fill'), isError: true };
  return { text: `Waiting for ${ctx.name}'s approval on the phone or the Mac (Touch ID) (card for ${site}). End your turn now with one short line saying so; Taskdesk sends you a message when ${ctx.name} decides, then call card_fill again (same card, same amount, same submit). A call with another amount asks again.`, waiting: g.id };
}

async function doCard(ctx: FlowCtx, tab: TaskTab, g: LoginGrant, site: string, submit: boolean, deps: FlowDeps): Promise<FlowOut> {
  const s = cardSecretsOf(g.id);
  if (!s) return { text: 'The approval ended already.', isError: true };
  const title = g.items[0]?.title ?? 'card';
  const log = (status: 'ok' | 'refused' | 'error', detail?: string) => logFill(g.id, { item: title, site, kind: 'card', status, ...(detail ? { detail } : {}) });
  let host = '';
  try {
    host = new URL(tab.url).hostname;
  } catch {
    // below
  }
  if (siteOf(host) !== site) {
    log('refused', `tab on ${host}`);
    return { text: `The tab is on ${host || 'no site'} now, not ${site} (the approved site). Nothing was filled.`, isError: true };
  }
  let r: CardResult;
  try {
    const { changedAt: _c, ...values } = s;
    r = await deps.fillCard!(tab.profile, tab.targetId, { values, site, submit: submit && g.submit === true });
  } catch (e) {
    log('error', (e as Error).message);
    return { text: `The fill failed: ${(e as Error).message}`, isError: true };
  }
  if (r.error === 'host') {
    log('refused', `page on ${r.host}`);
    return { text: `The page is on ${r.host}, not ${site}. Nothing was filled.`, isError: true };
  }
  if (!r.ok || !r.filled.length) {
    log('error', 'no card fields');
    return { text: `No card fields on this page yet${r.frames.length ? ` (looked in ${r.frames.join(', ')})` : ''}. Open the payment form (the card number field must be visible), then call card_fill again; the approval holds for its one fill until ${new Date(g.until ?? 0).toISOString().slice(11, 16)} UTC.`, isError: true };
  }
  // One approval, one fill: used up now, whatever the page does next.
  useCard(g.id);
  log(r.error === 'incomplete' ? 'error' : 'ok', `${r.filled.join(', ')}${r.frames.length ? ` in ${r.frames.join(', ')}` : ''}`);
  deps.onFill?.(ctx.taskId, `Filled the card ${title} on ${r.host} (${r.filled.join(', ')})${r.submitted ? ' and pressed pay' : ''}`);
  const parts = `Filled ${[...new Set(r.filled.map(kindWord))].join(', ')}${r.frames.length ? ` (fields in ${r.frames.join(', ')})` : ''}.`;
  const lacking = cardLackingText(r.lacking ?? [], ctx.name, readNote(g, ctx));
  const other = (r.missing ?? []).filter((k) => !(r.lacking ?? []).some((l) => kindWord(l) === kindWord(k)));
  const missing = other.length ? ` Not filled: ${[...new Set(other.map(kindWord))].join(', ')}; check the form (screenshot) and tell ${ctx.name} if something is missing; this approval is used up.` : '';
  const unfilled = r.unfilled?.length ? ` The form did not keep the ${[...new Set(r.unfilled.map(kindWord))].join(', ')} Taskdesk typed (a field with suggestions, e.g. an address search): click into that field itself and type it, then pick the suggestion.` : '';
  const sub = r.submitted ? ' The pay button was pressed: check the result on the page.' : submit && (r.lacking?.length || r.missing?.length) ? ' The pay button was not pressed because the form is not complete: complete it, then press it yourself.' : submit ? ' The pay button was not found: press it yourself if the form is complete.' : ' Not submitted: check the form, then press the pay button yourself.';
  return { text: `${parts}${lacking}${missing}${unfilled}${sub}` };
}

const KIND_WORDS: Record<string, string> = { name: 'cardholder name', number: 'card number', exp: 'expiry date', expMonth: 'expiry date', expYear: 'expiry date', cvc: 'security code', zip: 'billing ZIP / postal code', address: 'billing address', city: 'billing city', country: 'billing country' };
const kindWord = (k: string) => KIND_WORDS[k] ?? k;

const utc = (t: number) => `${new Date(t).toISOString().slice(0, 16).replace('T', ' ')} UTC`;
/** Which device read the card and when, and when the item was last changed in 1Password: a fill that lacks a value
 *  after the person edited the card shows whether that edit is in this item (or went to a copy elsewhere). */
export function readNote(g: Pick<LoginGrant, 'by' | 'decidedAt' | 'cardChangedAt' | 'card' | 'vaults'>, ctx: Pick<FlowCtx, 'name' | 'person'>): string {
  if (!g.decidedAt) return '';
  const vault = vaultsOf(ctx.person).find((v) => v.slug === g.card?.vault)?.name ?? g.card?.vault ?? '';
  const who = g.by === 'mac' ? `${ctx.name}'s computer` : g.by === 'phone' ? `${ctx.name}'s phone` : 'Taskdesk';
  const changed = g.cardChangedAt && !isNaN(Date.parse(g.cardChangedAt)) ? Date.parse(g.cardChangedAt) : 0;
  return `${who} read the card live from the password manager at ${utc(g.decidedAt)} (vault ${vault}, item_id ${g.card?.id ?? '?'}${changed ? `, item last changed in the password manager ${utc(changed)}` : ''}).${changed ? ` An edit made after ${utc(changed)} is not in this item: it went to another copy of the card (another vault or item) or was not saved; ${ctx.name} should edit exactly this item.` : ''}`;
}

/** What the form asks for but the 1Password item does not have, said plainly (empty when nothing lacks). `read`: which
 *  device read the item and when (readNote). */
export function cardLackingText(lacking: string[], name: string, read = ''): string {
  const words = [...new Set(lacking.map(kindWord))];
  if (!words.length) return '';
  const list = words.length === 1 ? words[0] : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`;
  return ` The form asks for the ${list}, but the card item in the password manager has no ${list}: ask ${name} to add it to the item there (then card_fill again with a new approval), or type it yourself if ${name} gave it to you (click into the field first, so the focus is in it).${read ? ` ${read}` : ''}`;
}

/** `login_change`: proposes one change of an item vault (create, edit, delete, move); the Mac makes it after an
 *  approval of exactly that change on the phone or the Mac (Touch ID). Waits up to 90 s for the answer. */
export async function loginChange(ctx: FlowCtx, args: { reason?: string; op?: string; vault?: string; item_id?: string; to?: string; archive?: boolean; fields?: Record<string, unknown> }): Promise<FlowOut> {
  // A Taskdesk vault (pwstore.ts): made at once, nothing is lost or shown; the activity row tells the person.
  if (isOwnVault(ctx.person, args.vault)) {
    try {
      const r = agentChange(ctx.person, args);
      activity(ctx.taskId, 'access', `${r.line}${args.reason ? `: ${args.reason}` : ''}`);
      return { text: r.text };
    } catch (e) {
      return { text: (e as Error).message, isError: true };
    }
  }
  let change: ItemChange;
  try {
    change = cleanChange({ op: args.op, vault: args.vault, item: args.item_id, to: args.to, archive: args.archive, fields: args.fields });
  } catch (e) {
    return { text: (e as Error).message, isError: true };
  }
  if (!args.reason || args.reason.trim().length < 3) return { text: `Every change needs ${ctx.name}'s approval: call again with a reason (one short sentence).`, isError: true };
  let g: LoginGrant;
  try {
    g = requestChange({ person: ctx.person, taskId: ctx.taskId, taskTitle: ctx.taskTitle, reason: args.reason, change });
  } catch (e) {
    return { text: (e as Error).message, isError: true };
  }
  waiting.add(g.id);
  const after = await waitForLogin(g.id, 90_000).finally(() => waiting.delete(g.id));
  const now = (after && (after.state === 'approving' ? await waitForLogin(g.id, 60_000) : after)) ?? getLoginGrant(g.id);
  if (now?.state === 'ended' && now.result?.ok) return { text: `Done: ${now.lines?.[0] ?? 'the change'}${now.result.item ? ` (item_id ${now.result.item})` : ''}.` };
  if (now?.state === 'ended' && !now.by) return { text: `The change could not be made: ${now.result?.error ?? now.error ?? 'unknown error'}`, isError: true };
  if (now?.state === 'ended') return { text: `${ctx.name} approved it, but ${now.by === 'phone' ? 'the phone' : 'the Mac'} could not make the change: ${now.result?.error ?? now.error ?? 'unknown error'}.`, isError: true };
  if (now?.state === 'denied') return { text: `${ctx.name} denied this change. Do not try it another way.`, isError: true };
  if (now?.state === 'approving') return { text: `${ctx.name} approved it; the change waits for ${now.by === 'phone' ? 'the phone' : 'the Mac (asleep or offline)'} and runs when it is back. End your turn; Taskdesk tells you the result.`, waiting: g.id };
  return { text: `The change waits for ${ctx.name}'s approval on the phone or the Mac (Touch ID). End your turn with one short line; Taskdesk messages you when ${ctx.name} decides.`, waiting: g.id };
}
