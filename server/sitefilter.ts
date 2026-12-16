// "Send login to server": which cookies and storage belong to one site. Chrome's Storage.getCookies returns every cookie
// of the profile (httpOnly ones too), so this filter is the only thing that keeps other sites' sessions on the Mac.
// Used on the Mac (what to send) and again on the server (what to accept).

/** Second-level labels under a country code that are themselves public suffixes (co.uk, com.au, ...). Not the whole
 * Public Suffix List, but it keeps "example.co.uk" from turning into "co.uk". */
const TWO_LEVEL = new Set(['co', 'com', 'net', 'org', 'gov', 'edu', 'ac', 'or', 'ne', 'go', 'gv', 'ltd', 'plc', 'me', 'nom', 'mil']);
/** Hosting suffixes where every subdomain is a different owner: the site is one label below them. */
const SHARED_SUFFIXES = ['github.io', 'vercel.app', 'netlify.app', 'pages.dev', 'workers.dev', 'herokuapp.com', 'web.app', 'firebaseapp.com', 'azurewebsites.net', 'cloudfront.net', 'appspot.com', 'ts.net', 'onrender.com', 'fly.dev'];

/** Sessions that never leave the Mac by handoff (security rule 8): Google and Apple accounts, email providers. */
const NEVER = ['google.com', 'gmail.com', 'youtube.com', 'googleusercontent.com', 'apple.com', 'icloud.com', 'live.com', 'outlook.com', 'microsoftonline.com', 'microsoft.com', 'office.com', 'yahoo.com', 'proton.me', 'protonmail.com', 'gmx.de', 'gmx.net', 'web.de', 'fastmail.com'];

/** The host of a cookie domain (".www.example.com" → "www.example.com"), lower case, without a port. The last
 * group of an IPv6 address without brackets is not a port. */
export const bareHost = (domain: string) => domain.trim().toLowerCase().replace(/^\./, '').replace(/^([^:]*|\[.*\]):\d+$/, '$1').replace(/\.$/, '');

/** The registrable site of a host: "app.stripe.com" → "stripe.com", "a.b.example.co.uk" → "example.co.uk". */
export function siteOf(domain: string): string {
  const host = bareHost(domain);
  if (!host || /^[\d.]+$/.test(host) || host.includes(':') || !host.includes('.')) return host; // IP, IPv6, localhost
  for (const s of SHARED_SUFFIXES) if (host === s || host.endsWith(`.${s}`)) {
    if (host === s) return host;
    const rest = host.slice(0, -(s.length + 1)).split('.');
    return `${rest[rest.length - 1]}.${s}`;
  }
  const parts = host.split('.');
  if (parts.length >= 3 && parts[parts.length - 1].length === 2 && TWO_LEVEL.has(parts[parts.length - 2])) return parts.slice(-3).join('.');
  return parts.slice(-2).join('.');
}

/** A site the person may type: "https://Stripe.com/login" → "stripe.com". Null when it is not a usable site. */
export function normSite(input: string): string | null {
  let s = input.trim().toLowerCase();
  if (!s) return null;
  try {
    if (/^[a-z][a-z0-9+.-]*:\/\//.test(s)) s = new URL(s).hostname;
  } catch {
    return null;
  }
  s = bareHost(s.split('/')[0]);
  if (!/^[a-z0-9.-]+$/.test(s) || !s.includes('.') || s.startsWith('.') || s.includes('..')) return null;
  return siteOf(s);
}

/** True when a cookie/storage host belongs to the site (the site itself or a subdomain of it). */
export function onSite(domain: string, site: string): boolean {
  const h = bareHost(domain);
  const s = bareHost(site);
  return !!h && !!s && (h === s || h.endsWith(`.${s}`));
}

/** Why a site may not be handed off, or null when it may. */
export function blockedSite(site: string): string | null {
  const s = bareHost(site);
  if (NEVER.some((n) => onSite(s, n))) return `${s} is an account or email login: sign in to it on the server directly (live view), never by handoff.`;
  return null;
}

export type Cookie = {
  name: string;
  value: string;
  domain: string;
  path?: string;
  expires?: number;
  httpOnly?: boolean;
  secure?: boolean;
  session?: boolean;
  sameSite?: string;
  priority?: string;
  sourceScheme?: string;
  sourcePort?: number;
  partitionKey?: unknown;
};

/** The cookies of one site, cut down to what Storage.setCookies takes. */
export function cookiesForSite(all: Cookie[], site: string): Cookie[] {
  const out: Cookie[] = [];
  for (const c of all) {
    if (!c || typeof c.name !== 'string' || typeof c.value !== 'string' || typeof c.domain !== 'string') continue;
    if (!onSite(c.domain, site)) continue;
    // A partitioned cookie set under another top-level site belongs to that site too.
    const pk = c.partitionKey as { topLevelSite?: string } | string | undefined;
    const top = typeof pk === 'string' ? pk : pk?.topLevelSite;
    if (top && !onSite(top.replace(/^https?:\/\//, ''), site)) continue;
    out.push({
      name: c.name,
      value: c.value,
      domain: c.domain,
      path: c.path || '/',
      ...(c.session || !c.expires || c.expires < 0 ? {} : { expires: c.expires }),
      httpOnly: !!c.httpOnly,
      secure: !!c.secure,
      ...(c.sameSite ? { sameSite: c.sameSite } : {}),
      ...(c.priority ? { priority: c.priority } : {}),
      ...(c.sourceScheme ? { sourceScheme: c.sourceScheme } : {}),
      ...(typeof c.sourcePort === 'number' ? { sourcePort: c.sourcePort } : {}),
      ...(pk ? { partitionKey: pk } : {}),
    });
  }
  return out;
}

/** Sites in a cookie jar with their cookie counts, most cookies first (names only, never values). */
export function sitesOf(all: Cookie[]): { site: string; cookies: number; blocked: string | null }[] {
  const m = new Map<string, number>();
  for (const c of all) {
    if (!c?.domain) continue;
    const s = siteOf(c.domain);
    if (s) m.set(s, (m.get(s) ?? 0) + 1);
  }
  return [...m.entries()].map(([site, cookies]) => ({ site, cookies, blocked: blockedSite(site) })).sort((a, b) => b.cookies - a.cookies || a.site.localeCompare(b.site));
}

export type StorageEntry = { origin: string; items: [string, string][] };

/** Local storage entries of the site's own https origins only. */
export function storageForSite(all: StorageEntry[], site: string): StorageEntry[] {
  return all.filter((e) => {
    try {
      const u = new URL(e.origin);
      return u.protocol === 'https:' && u.origin === e.origin && onSite(u.hostname, site) && Array.isArray(e.items);
    } catch {
      return false;
    }
  }).map((e) => ({ origin: e.origin, items: e.items.filter((p) => Array.isArray(p) && typeof p[0] === 'string' && typeof p[1] === 'string') }));
}
