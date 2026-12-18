// What `sms_code` does (tools.ts), with the browser as a parameter so the tests run it with fakes. The agent never sees
// the code: the text back says only what was filled.
import type { FillRequest, FillResult } from './loginfill.ts';
import type { TaskTab } from './browser.ts';
import { hostMatch, siteOf } from './sitelogins.ts';
import { type SmsRequest, approvedSms, requestSms, returnCode, takeCode, waitForSms } from './smscode.ts';

export type SmsDeps = {
  tab: (person: string | null, taskId: string, hint?: string) => Promise<TaskTab | null>;
  fill: (profile: string, targetId: string, req: FillRequest) => Promise<FillResult>;
  waitMs?: number;
  onFill?: (taskId: string, line: string) => void;
};
export type SmsCtx = { person: string; taskId: string; taskTitle: string; name: string };
export type SmsOut = { text: string; isError?: boolean; waiting?: string };

/** Requests a tool call is waiting on right now (its decision comes back as the call's result, no message). */
const waiting = new Set<string>();
export const smsWaited = (id: string) => waiting.has(id);

async function tabHost(ctx: SmsCtx, url: string | undefined, deps: SmsDeps): Promise<{ tab: TaskTab; host: string } | SmsOut> {
  const tab = await deps.tab(ctx.person || null, ctx.taskId, url);
  if (!tab) return { text: `This chat has no open tab in the server browser${url ? ` whose address contains "${url}"` : ''}. Open the page that asks for the SMS code first, then call again.`, isError: true };
  try {
    const u = new URL(tab.url);
    if (u.protocol !== 'https:') return { text: `The tab is not on https (${u.protocol}//${u.hostname}): no code is typed there.`, isError: true };
    const host = u.hostname.toLowerCase();
    if (hostMatch(host, host) === 0) return { text: `No code is typed on ${host} (localhost, an IP address or a public suffix).`, isError: true };
    return { tab, host };
  } catch {
    return { text: 'The tab has no web address.', isError: true };
  }
}

async function doFill(ctx: SmsCtx, r: SmsRequest, tab: TaskTab, submit: boolean, deps: SmsDeps): Promise<SmsOut> {
  let host = '';
  try {
    host = new URL(tab.url).hostname.toLowerCase();
  } catch {
    // below
  }
  if (siteOf(host) !== r.site) return { text: `The tab is on ${host || 'no site'} now, not ${r.site} (the site ${ctx.name} approved the code for). Go back to the code page and call again; the code waits a few minutes.`, isError: true };
  // Taken now: one approval, one fill, whatever the page does next.
  const code = takeCode(r.id);
  if (!code) return { text: 'The approved code ran out or was used already. Ask for a new one (call sms_code again).', isError: true };
  let res: FillResult;
  try {
    // The site's own frames count too: a code box in a dialog's iframe on another subdomain of the same site
    // (Google's verification in a payments.google.com frame on chrome.google.com). Other sites' frames fill nothing.
    res = await deps.fill(tab.profile, tab.targetId, { hosts: [r.site], otp: code, submit });
  } catch (e) {
    return { text: `The fill failed: ${(e as Error).message}. The code is used up; ask for a new one if the site sends another.`, isError: true };
  }
  if (!res.ok) {
    // Nothing was typed anywhere: the code is not spent; it waits for the next call (keep the code page open).
    const kept = res.filled.length === 0 && returnCode(r.id, code);
    if (res.error === 'host') return { text: `The page moved to ${res.host} meanwhile. Nothing was filled; ${kept ? 'the code still waits a few minutes: go back to the code page and call sms_code again' : 'the code is used up'}.`, isError: true };
    return { text: kept
      ? `No code field found on ${host} (${tab.title}) or in its frames. Nothing was typed and the code still waits a few minutes: show the code field (open the code form, wait for it to load) and call sms_code again. Do not ask for a new SMS.`
      : `No code field found on ${host} (${tab.title}). The code is used up: open the code form, let the site send a new SMS and call sms_code again.`, isError: true };
  }
  const where = res.host && res.host !== host ? `${res.host} (a frame on ${host})` : host;
  deps.onFill?.(ctx.taskId, `Typed the SMS code${r.sender ? ` from ${r.sender}` : ''} on ${where}${res.submitted ? ' and sent the form' : ''}`);
  return { text: `Typed the SMS code into the code field on ${where}${res.submitted ? ' and sent the form' : ''}. Check the page now.` };
}

/** `sms_code`: asks the person's iPhone for the code of an SMS (Face ID there), then types it into the tab. */
export async function smsCode(ctx: SmsCtx, args: { reason?: string; url?: string; from?: string; submit?: boolean }, deps: SmsDeps): Promise<SmsOut> {
  const t = await tabHost(ctx, args.url, deps);
  if ('text' in t) return t;
  const site = siteOf(t.host);
  const submit = args.submit !== false;
  const ready = approvedSms(ctx.taskId, site);
  if (ready) return doFill(ctx, ready, t.tab, submit, deps);
  if (!args.reason || args.reason.trim().length < 3) return { text: `The SMS code needs ${ctx.name}'s approval on the phone. Call again with a reason: one short sentence (what the code is for).`, isError: true };
  let req: SmsRequest;
  try {
    ({ req } = requestSms({ person: ctx.person, taskId: ctx.taskId, taskTitle: ctx.taskTitle, reason: args.reason, site, host: t.host, ...(args.from ? { from: args.from } : {}) }));
  } catch (e) {
    return { text: (e as Error).message, isError: true };
  }
  waiting.add(req.id);
  let after: SmsRequest | undefined;
  try {
    after = await waitForSms(req.id, deps.waitMs ?? 90_000);
  } finally {
    waiting.delete(req.id);
  }
  if (after?.state === 'approved') {
    const now = (await deps.tab(ctx.person || null, ctx.taskId, t.tab.url.split('#')[0])) ?? (await deps.tab(ctx.person || null, ctx.taskId)) ?? t.tab;
    return doFill(ctx, after, now, submit, deps);
  }
  if (after?.state === 'denied') return { text: `${ctx.name} denied the SMS code for ${site}. Accept it; do not try another way to get it.` };
  if (after && after.state !== 'pending') return { text: `The request ended without a code (${after.state}).`, isError: true };
  return { text: `Waiting for ${ctx.name} to send the SMS code from the phone (fingerprint or face) for ${site}. End your turn now with one short line saying so; Dreamshift sends you a message when ${ctx.name} decides, then call sms_code again (keep the code page open).`, waiting: req.id };
}
