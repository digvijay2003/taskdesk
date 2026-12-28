// Types a credit card into a payment form of a server-browser tab over CDP (docs/logins.md, "Credit cards"). Like
// loginfill.ts: Dreamshift's own mux client, an isolated world per frame (the page's scripts cannot see it), one function
// call with the values as its argument, and only the kinds of fields filled come back, never a value.
//
// Payment forms keep their fields in cross-origin iframes (Stripe Elements, Braintree hosted fields, Adyen, Recurly,
// Checkout.com, Square, Zuora, …). Chrome runs those as their own targets (out-of-process frames, target id = frame id), so
// each frame of the tab's frame tree is tried in the tab's session first and, when it lives in another process, in
// its own session. A frame takes part only when it is https and either on the requested site itself or on a known
// payment processor's host; and every frame checks again, inside the page, its own address and the top page's
// (`location.ancestorOrigins`): the top page must be https on the site the approval named.
//
// Fields that format themselves (a number typed as "4242 4242 …", "MM / YY") may not take a value set from script:
// the function says which ones did not end up with the right digits, and Dreamshift types those once more as text
// (focus in the frame, `Input.insertText` on the tab), the way a person's keyboard would. The number and the code are
// shown as dots afterwards (`-webkit-text-security`), so a screenshot of the form does not show them.
import { randomBytes } from 'node:crypto';
import type { CdpCaller } from './cdpmux.ts';
import { siteOf } from './sitelogins.ts';

export type CardValues = { name?: string; number: string; expMonth?: string; expYear?: string; cvc?: string; zip?: string; address?: string; city?: string; country?: string };
export type CardKind = 'name' | 'number' | 'exp' | 'expMonth' | 'expYear' | 'cvc' | 'zip' | 'address' | 'city' | 'country';
export type CardRequest = { values: CardValues; site: string; submit: boolean };
export type CardResult = { ok: boolean; host: string; filled: CardKind[]; frames: string[]; submitted: boolean; error?: 'host' | 'nofields' | 'incomplete'; missing?: CardKind[]; lacking?: CardKind[]; unfilled?: CardKind[] };
// lacking: fields the form has that the 1Password item has no value for (an expiry, a name, an address);
// unfilled: fields the item has a value for that did not take it (a combobox that threw the typed text away).

/** The exact hosts of payment processors' card-field iframes (never a whole parent domain: merchants have hosted
 *  pages on subdomains of some processors, e.g. <merchant>.chargebee.com). Adyen's are checkoutshopper-<region>. */
export const PROCESSORS = [
  'js.stripe.com',
  'assets.braintreegateway.com',
  'api.recurly.com',
  'js.checkout.com',
  'frames.checkout.com',
  'web.squarecdn.com',
  'pci-connect.squareup.com',
  'js.chargebee.com',
  'js.mollie.com',
  'core.spreedly.com',
  'secure.worldpay.com',
  'access.worldpay.com',
  'buy.paddle.com',
  'js.chargify.com',
  'accept.authorize.net',
  'flex.cybersource.com',
  'www.paypal.com',
  // Zuora's hosted payment page (GitHub's billing: PublicHostedPageLite.do).
  'www.zuora.com',
];
const ADYEN = /^checkoutshopper-[a-z0-9-]+\.adyen\.com$/;
export const isProcessor = (host: string) => {
  const h = host.toLowerCase().replace(/\.$/, '');
  return PROCESSORS.includes(h) || ADYEN.test(h);
};

/** May a frame at this URL take part? https, and the requested site itself or a payment processor. */
export function frameAllowed(url: string, site: string): boolean {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:') return false;
    return siteOf(u.hostname) === site || isProcessor(u.hostname);
  } catch {
    return false;
  }
}

/** Runs in each frame's isolated world. Exported for the tests (they run it on a fake document).
 *  req: { mode: 'fill' | 'check' | 'focus' | 'submit', values, site (registrable domain), processors, kind? } */
export const CARD_FN = `function (req) {
  // On the requested site: the site itself (its registrable domain, from the server) or a subdomain of it.
  const onSite = (h) => { h = String(h || '').toLowerCase().replace(/\\.$/, ''); return h === req.site || h.endsWith('.' + req.site); };
  const isProc = (h) => req.processors.includes(h) || /^checkoutshopper-[a-z0-9-]+\\.adyen\\.com$/.test(h);
  const out = { ok: false, host: location.hostname, filled: [], retype: [], submitted: false, top: window === window.top };
  // This frame: https, the requested site or a processor. The top page: https on the requested site.
  const host = String(location.hostname || '').toLowerCase();
  const inProc = isProc(host);
  if (location.protocol !== 'https:' || !(onSite(host) || isProc(host))) return Object.assign(out, { error: 'host' });
  if (window === window.top) {
    if (!onSite(host)) return Object.assign(out, { error: 'host' });
  } else {
    const anc = location.ancestorOrigins ? [...location.ancestorOrigins] : [];
    if (!anc.length) return Object.assign(out, { error: 'host' });
    const top = new URL(anc[anc.length - 1]);
    if (top.protocol !== 'https:' || !onSite(top.hostname)) return Object.assign(out, { error: 'host' });
    // Every frame between this one and the top too: a third-party frame on the shop's page (an ad, a widget) that
    // mounts its own processor field must never get the card.
    for (const a of anc) if (!a.startsWith('https://') || !(onSite(new URL(a).hostname) || isProc(new URL(a).hostname))) return Object.assign(out, { error: 'host' });
  }
  const vis = (e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && !e.disabled && !e.readOnly; };
  const fields = [...document.querySelectorAll('input, select')].filter(vis).filter((e) => !['hidden', 'submit', 'button', 'checkbox', 'radio', 'email', 'file'].includes(e.type));
  // A password input is only ever a security code (AWS's "Security code" box), never a login password.
  const text = (e) => [e.name, e.id, e.getAttribute('aria-label'), e.placeholder, e.getAttribute('data-fieldtype'), e.getAttribute('data-elements-stable-field-name'), e.getAttribute('data-braintree-name'), e.getAttribute('data-recurly'), e.getAttribute('data-cy'), e.getAttribute('data-testid'), e.labels && e.labels[0] ? e.labels[0].textContent : ''].join(' ').toLowerCase();
  const ac = (e) => String(e.getAttribute('autocomplete') || '').toLowerCase();
  const kindOf = (e) => {
    const a = ac(e);
    const map = { 'cc-name': 'name', 'cc-number': 'number', 'cc-exp': 'exp', 'cc-exp-month': 'expMonth', 'cc-exp-year': 'expYear', 'cc-csc': 'cvc', 'postal-code': 'zip', 'address-line1': 'address', 'street-address': 'address', 'address-level2': 'city', 'country': 'country', 'country-name': 'country' };
    const words = a.split(/\\s+/);
    for (const k of Object.keys(map)) if (words.includes(k)) return map[k];
    // A billing address block's full name (Stripe's Address Element: "billing name").
    if (words.includes('billing') && words.includes('name')) return 'name';
    // Any other autocomplete that names what the field is (address-line2, address-level1, tel, email, organization,
    // one-time-code, username, …) is not a card field: the field said what it is, so no guess from its words.
    if (a && a !== 'off' && a !== 'on' && !/^(section-\\S+\\s+)?(billing\\s+)?(cc-[a-z-]+|postal-code|address-line1|street-address|country|country-name)$/.test(a)) return null;
    const t = text(e);
    // A bare "number" only inside a processor's own frame (Recurly, Braintree): on the merchant's page it may be a
    // phone, VAT or order number, and in a processor's address block an apartment or house number.
    if (/encryptedcardnumber|card.?number|cardnumber|cc.?num|credit.?card.?number|kartennummer/.test(t) || (inProc && /\\bnumber\\b/.test(t) && !/phone|tel|vat|order|account|tax|address|line|apt|apartment|suite|unit|house|building|street|floor|flat|box|postal|zip/.test(t))) return 'number';
    if (/encryptedsecuritycode|\\bcvc\\b|\\bcvv\\b|\\bcsc\\b|security.?code|card.?code|card.?verification|prüfnummer|cvc2|cvv2/.test(t) && !/e-?mail|sms|one.?time/.test(t)) return 'cvc';
    if (/encryptedexpirymonth|exp.{0,12}month|\\bmonth\\b|\\bmonat\\b|^mm$/.test(t)) return 'expMonth';
    if (/encryptedexpiryyear|exp.{0,12}year|\\byear\\b|\\bjahr\\b|^yy(yy)?$/.test(t)) return 'expYear';
    if (/encryptedexpirydate|exp(iry|iration)?.?date|\\bexp(iry|iration)?\\b|mm.?\\/.?yy|valid.?thru|ablauf|gültig/.test(t)) return 'exp';
    if (/card.?holder|name.?on.?card|cc.?name|holder.?name|karteninhaber/.test(t)) return 'name';
    if (/\\bzip\\b|postal|post.?code|\\bplz\\b/.test(t)) return 'zip';
    if (/address.?(line)?.?1|street|billing.?address|stra(ss|ß)e/.test(t)) return 'address';
    if (/\\bcity\\b|\\btown\\b|\\bstadt\\b/.test(t)) return 'city';
    if (/\\bcountry\\b|\\bland\\b/.test(t) && e instanceof HTMLSelectElement) return 'country';
    return null;
  };
  const found = {};
  // A password input that reads like a sign-in or 2FA code is never the card's code.
  const pwOk = (e, k) => e.type !== 'password' || (k === 'cvc' && !/otp|authenticator|\\b2fa\\b|verification.?code|passcode|\\bpin\\b/.test(text(e)));
  // The number and the code only go into a field that can hold them: a text-like input (never a select), long enough.
  const fits = (e, k) => (k !== 'number' && k !== 'cvc') || (e instanceof HTMLInputElement && ['text', 'tel', 'number', 'password', 'search', ''].includes(e.type) && !(e.maxLength > 0 && e.maxLength < (k === 'number' ? 12 : 3)));
  for (const e of fields) { const k = kindOf(e); if (k && pwOk(e, k) && fits(e, k) && !found[k]) found[k] = e; }
  const v = req.values || {};
  const digits = (s) => String(s || '').replace(/\\D/g, '');
  const yy = String(v.expYear || '').slice(-2);
  const expText = (e) => {
    const ph = String(e.placeholder || '') + ' ' + String(e.getAttribute('aria-label') || '');
    const long = /yyyy|jjjj/i.test(ph) || (e.maxLength >= 7 && e.maxLength < 100 && !/yy\\b/i.test(ph));
    const sep = / \\/ /.test(ph) ? ' / ' : '/';
    return v.expMonth + sep + (long ? v.expYear : yy);
  };
  const want = { name: v.name, number: v.number, exp: v.expMonth && v.expYear ? null : undefined, expMonth: v.expMonth, expYear: v.expYear, cvc: v.cvc, zip: v.zip, address: v.address, city: v.city, country: v.country };
  if (req.mode === 'focus') {
    const e = found[req.kind];
    if (!e) return out;
    e.focus();
    // Selected, so the text typed next replaces the value instead of going in front of or after it.
    if (e.select) e.select();
    out.ok = document.activeElement === e && document.hasFocus();
    return out;
  }
  if (req.mode === 'check') {
    for (const k of Object.keys(found)) {
      const e = found[k];
      if (k === 'number' && digits(e.value) !== digits(v.number)) out.retype.push(k);
      else if (k === 'cvc' && v.cvc && digits(e.value) !== v.cvc) out.retype.push(k);
      else if (k === 'exp' && v.expMonth && ![v.expMonth + yy, v.expMonth + v.expYear].includes(digits(e.value))) out.retype.push(k);
      else if ((k === 'zip' || k === 'address' || k === 'city' || k === 'name') && !(e instanceof HTMLSelectElement) && want[k] && String(e.value).trim().toLowerCase() !== String(want[k]).trim().toLowerCase()) out.retype.push(k);
    }
    for (const k of ['number', 'cvc']) if (found[k]) found[k].style.setProperty('-webkit-text-security', 'disc', 'important');
    out.ok = true;
    return out;
  }
  if (req.mode === 'submit') {
    const btns = [...document.querySelectorAll('button, input[type=submit]')].filter(vis);
    const re = /\\b(pay|submit|confirm|purchase|buy|upgrade|add (card|payment)|save( card)?|place order|subscribe|continue|bezahlen|zahlen|kaufen|bestätigen)\\b/i;
    const b = btns.find((x) => x.type === 'submit' && re.test(x.textContent || x.value || '')) || btns.find((x) => re.test(x.textContent || x.value || '')) || btns.find((x) => x.type === 'submit');
    if (b) { b.click(); out.submitted = true; out.ok = true; }
    return out;
  }
  const setter = (e) => Object.getOwnPropertyDescriptor(e instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype, 'value').set;
  const put = (e, val, k) => {
    // Dots before the value is there: no screenshot ever shows the number or the code.
    if (k === 'number' || k === 'cvc') e.style.setProperty('-webkit-text-security', 'disc', 'important');
    e.focus();
    setter(e).call(e, val);
    e.dispatchEvent(new Event('input', { bubbles: true }));
    e.dispatchEvent(new Event('change', { bubbles: true }));
    e.dispatchEvent(new Event('blur', { bubbles: true }));
  };
  const pickOption = (e, cands) => {
    const opts = [...e.options];
    const o = opts.find((x) => cands.includes(String(x.value).trim())) || opts.find((x) => cands.includes(String(x.textContent).trim()));
    return o ? o.value : null;
  };
  // A country as 1Password keeps it ("de", "DE", "Germany", "Deutschland") against the select's codes or names.
  const pickCountry = (e, c) => {
    const want = String(c || '').trim().toLowerCase();
    if (!want) return null;
    const opts = [...e.options].filter((x) => String(x.value).trim());
    const o = opts.find((x) => String(x.value).trim().toLowerCase() === want) || opts.find((x) => String(x.textContent).trim().toLowerCase() === want);
    return o ? o.value : null;
  };
  // The fields this form asks for that the item has no value for: said plainly to the agent.
  out.lacking = [];
  for (const k of Object.keys(found)) {
    const e = found[k];
    const has = k === 'exp' || k === 'expMonth' || k === 'expYear' ? !!(v.expMonth && v.expYear) : !!want[k];
    if (!has) { out.lacking.push(k); continue; }
    let val;
    if (k === 'country') val = e instanceof HTMLSelectElement ? pickCountry(e, v.country) : v.country;
    else if (k === 'exp') val = v.expMonth && v.expYear ? expText(e) : undefined;
    else if (k === 'expMonth' && e instanceof HTMLSelectElement) val = pickOption(e, [v.expMonth, String(Number(v.expMonth))]);
    else if (k === 'expYear' && e instanceof HTMLSelectElement) val = pickOption(e, [v.expYear, yy]);
    else if (k === 'expYear') val = e.maxLength === 2 || /^yy$/i.test(String(e.placeholder || '').trim()) ? yy : v.expYear;
    else val = want[k];
    if (!val) continue;
    if (e instanceof HTMLSelectElement && k !== 'expMonth' && k !== 'expYear' && k !== 'country') {
      const o = pickOption(e, [val]);
      if (!o) continue;
      val = o;
    }
    put(e, val, k);
    out.filled.push(k);
  }
  out.ok = out.filled.length > 0;
  if (!out.ok) out.error = 'nofields';
  return out;
}`;

/** Empties the focused field with trusted key events: select all (the editing command, the same on every platform),
 *  then Backspace. */
async function clearField(cdp: CdpCaller, sessionId: string): Promise<void> {
  const key = (p: Record<string, unknown>) => cdp.call('Input.dispatchKeyEvent', p, sessionId).catch(() => {});
  await key({ type: 'rawKeyDown', key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, commands: ['selectAll'] });
  await key({ type: 'keyUp', key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65 });
  await key({ type: 'rawKeyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 });
  await key({ type: 'keyUp', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 });
}

type Frame = { id: string; url: string };
function framesOf(tree: { frame: { id: string; url: string; urlFragment?: string }; childFrames?: unknown[] }): Frame[] {
  const out: Frame[] = [{ id: tree.frame.id, url: tree.frame.url }];
  for (const c of (tree.childFrames ?? []) as (typeof tree)[]) out.push(...framesOf(c));
  return out;
}

type World = { frame: Frame; sessionId: string; ctx: number; own?: string };
type FnOut = { ok: boolean; host: string; filled: CardKind[]; retype: CardKind[]; submitted: boolean; top: boolean; error?: string; lacking?: CardKind[] };

/** Fills the card into the tab's payment form: every allowed frame, then a second look, then the submit if asked. */
export async function fillCardTab(cdp: CdpCaller, targetId: string, req: CardRequest): Promise<CardResult> {
  const none: CardResult = { ok: false, host: '', filled: [], frames: [], submitted: false };
  const { sessionId } = await cdp.call<{ sessionId: string }>('Target.attachToTarget', { targetId, flatten: true });
  const extra: string[] = [];
  // A tab in the background (another tab in front, a busy machine) has no focus: typing would then go nowhere. Focus
  // emulation lasts only as long as these sessions, so it ends with the fill.
  const focusOn = (s: string) => cdp.call('Emulation.setFocusEmulationEnabled', { enabled: true }, s).catch(() => {});
  await focusOn(sessionId);
  try {
    const { frameTree } = await cdp.call<{ frameTree: Parameters<typeof framesOf>[0] }>('Page.getFrameTree', {}, sessionId);
    const frames = framesOf(frameTree);
    // Out-of-process frames (cross-origin iframes) are their own targets: the tab's and its frames' children.
    try {
      const { targetInfos } = await cdp.call<{ targetInfos: { targetId: string; type: string; url: string; parentId?: string }[] }>('Target.getTargets');
      const mine = new Set([targetId]);
      for (let grew = true; grew; ) {
        grew = false;
        for (const t of targetInfos) if (t.type === 'iframe' && t.parentId && mine.has(t.parentId) && !mine.has(t.targetId)) (mine.add(t.targetId), (grew = true));
      }
      for (const t of targetInfos) if (t.type === 'iframe' && mine.has(t.targetId) && !frames.some((f) => f.id === t.targetId)) frames.push({ id: t.targetId, url: t.url });
    } catch {
      // the frame tree alone
    }
    // The top page: https on the site the approval named (checked inside the page again).
    if (!frames.length || !frameAllowed(frames[0].url, req.site) || siteOf(new URL(frames[0].url).hostname) !== req.site) return { ...none, error: 'host', host: (() => { try { return new URL(frames[0].url).hostname; } catch { return ''; } })() };
    const worlds: World[] = [];
    for (const f of frames.slice(0, 40)) {
      if (!frameAllowed(f.url, req.site)) continue;
      const name = `w${randomBytes(6).toString('hex')}`;
      try {
        const { executionContextId } = await cdp.call<{ executionContextId: number }>('Page.createIsolatedWorld', { frameId: f.id, worldName: name, grantUniveralAccess: false }, sessionId);
        worlds.push({ frame: f, sessionId, ctx: executionContextId });
        continue;
      } catch {
        // another process: its own target below
      }
      try {
        const own = await cdp.call<{ sessionId: string }>('Target.attachToTarget', { targetId: f.id, flatten: true });
        extra.push(own.sessionId);
        await focusOn(own.sessionId);
        const t = await cdp.call<{ frameTree: Parameters<typeof framesOf>[0] }>('Page.getFrameTree', {}, own.sessionId);
        const { executionContextId } = await cdp.call<{ executionContextId: number }>('Page.createIsolatedWorld', { frameId: t.frameTree.frame.id, worldName: name, grantUniveralAccess: false }, own.sessionId);
        worlds.push({ frame: f, sessionId: own.sessionId, ctx: executionContextId, own: own.sessionId });
      } catch {
        // a frame that went away meanwhile
      }
    }
    const base = { values: req.values, site: req.site, processors: PROCESSORS };
    const call = async (w: World, extraReq: Record<string, unknown>): Promise<FnOut | null> => {
      try {
        const r = await cdp.call<{ result: { value?: FnOut }; exceptionDetails?: unknown }>('Runtime.callFunctionOn', { functionDeclaration: CARD_FN, executionContextId: w.ctx, arguments: [{ value: { ...base, ...extraReq } }], returnByValue: true, userGesture: true }, w.sessionId);
        // Never pass on exception details: they could quote the argument.
        return r.exceptionDetails ? null : (r.result?.value ?? null);
      } catch {
        return null;
      }
    };
    const filled = new Set<CardKind>();
    const lacking = new Set<CardKind>();
    const unfilled = new Set<CardKind>();
    const used: World[] = [];
    let hostRefused = false;
    // The top page first: when it refuses (moved to another site meanwhile), no frame gets anything.
    worlds.sort((a, b) => (a.frame.id === frames[0].id ? -1 : b.frame.id === frames[0].id ? 1 : 0));
    for (const w of worlds) {
      const r = await call(w, { mode: 'fill' });
      if (r?.error === 'host' && r.top) {
        hostRefused = true;
        break;
      }
      for (const k of r?.lacking ?? []) lacking.add(k);
      if (r?.ok && r.filled.length) {
        used.push(w);
        for (const k of r.filled) filled.add(k);
      }
    }
    if (hostRefused) return { ...none, error: 'host', host: new URL(frames[0].url).hostname };
    if (!filled.size) return { ...none, error: 'nofields', host: new URL(frames[0].url).hostname, frames: worlds.map((w) => new URL(w.frame.url).hostname) };
    // A second look: fields that formatted the value away get it typed as text, checked after typing, and typed once
    // more when they still do not hold it (a busy page that re-rendered the field or moved the caret meanwhile).
    for (const w of used) {
      let r = await call(w, { mode: 'check' });
      for (let attempt = 0; attempt < 2 && r?.retype?.length; attempt++) {
        for (const k of r.retype) {
          const v = req.values;
          const text = k === 'number' ? v.number : k === 'cvc' ? (v.cvc ?? '') : k === 'exp' ? `${v.expMonth ?? ''}${(v.expYear ?? '').slice(-2)}` : ((v as Record<string, string | undefined>)[k] ?? '');
          if (!text) continue;
          const f = await call(w, { mode: 'focus', kind: k });
          if (!f?.ok) continue;
          // The retry lets the page settle first: a field that moves the caret after the focus has done so by then.
          if (attempt) await new Promise((res) => setTimeout(res, 150));
          // Typed in the field's own frame (its session), right after the frame said the field has the focus.
          // The focus moved into the field itself (not a click on a combobox that left it on the page), so a site's
          // keyboard shortcuts (x.com) never see these keys.
          // Select all and delete with trusted keys first: a field that moves the caret on focus (a re-render) has lost
          // the selection by now, and typed text would go in front of the old value ("Ann ExampleExample GmbH").
          await clearField(cdp, w.sessionId);
          await cdp.call('Input.insertText', { text }, w.sessionId).catch(() => {});
        }
        r = await call(w, { mode: 'check' });
      }
      for (const k of r?.retype ?? []) if (k !== 'number' && k !== 'cvc' && k !== 'exp') unfilled.add(k);
    }
    // A kind one frame lacks but another filled (a name on the page and in the iframe) is not lacking.
    for (const k of filled) lacking.delete(k);
    if (filled.has('exp') || (filled.has('expMonth') && filled.has('expYear'))) for (const k of ['exp', 'expMonth', 'expYear'] as CardKind[]) lacking.delete(k);
    for (const k of unfilled) filled.delete(k);
    const missing = (['number', 'cvc'] as CardKind[]).filter((k) => (k !== 'cvc' || req.values.cvc) && !filled.has(k));
    if (!filled.has('exp') && !(filled.has('expMonth') && filled.has('expYear')) && (req.values.expMonth || lacking.has('exp') || lacking.has('expMonth') || lacking.has('expYear'))) missing.push('exp');
    let submitted = false;
    // Never press pay on a form the item cannot complete (no expiry, no ZIP, …): the agent finishes it first.
    if (req.submit && !missing.length && !lacking.size) {
      const top = worlds.find((w) => w.frame.id === frames[0].id);
      if (top) submitted = !!(await call(top, { mode: 'submit' }))?.submitted;
    }
    return { ok: true, host: new URL(frames[0].url).hostname, filled: [...filled], frames: [...new Set(used.map((w) => new URL(w.frame.url).hostname))], submitted, ...(missing.length ? { error: 'incomplete' as const, missing } : {}), ...(lacking.size ? { lacking: [...lacking] } : {}), ...(unfilled.size ? { unfilled: [...unfilled] } : {}) };
  } finally {
    for (const s of extra) await cdp.call('Target.detachFromTarget', { sessionId: s }).catch(() => {});
    await cdp.call('Target.detachFromTarget', { sessionId }).catch(() => {});
  }
}
