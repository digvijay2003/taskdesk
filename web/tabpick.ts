// Which tab of the server browser shows an address (a card's sign-in page, ui open_browser, ⇧B on a task). Shared by
// the live view in the web app and the server (server/browser.ts). Opening the browser never piles up tabs: it shows
// the task's own tab for that site (the agent's tab with the captcha, not a fresh sign-up page), else a tab already on
// that address, else reuses an empty tab, and only then opens a new one.

/** The last tab list stays visible during reconnect. Only act on a list from the current open socket. */
export function browserTabsReady(socket: Pick<WebSocket, 'readyState'> | null, tabsFrom: Pick<WebSocket, 'readyState'> | null): boolean {
  return socket !== null && socket.readyState === WebSocket.OPEN && tabsFrom === socket;
}

/**
 * An empty tab: about:blank, Chrome's new tab page, or Google's start page with no search (the address a new tab of
 * the live view opens). Such a tab holds nothing: it is reused for the next new tab, never opened again after a
 * restart, and closes soon when no task owns it.
 */
export function blankTab(url: string | undefined): boolean {
  if (!url || url === 'about:blank' || url.startsWith('chrome://newtab')) return true;
  try {
    const u = new URL(url);
    return (u.hostname === 'www.google.com' || u.hostname === 'google.com') && (u.pathname === '/' || u.pathname === '/webhp') && !u.searchParams.get('q');
  } catch {
    return false;
  }
}

export type PickTab = { id: string; url: string; task?: string; at?: number };
/** show: switch to that tab (claim: it has no task yet, it becomes the task's); nav: load the address in that tab; open: a new tab. */
export type TabPick = { show: string; claim?: boolean } | { nav: string; claim?: boolean } | { open: true };

const bare = (u: string) => u.split('#')[0].replace(/\/$/, '');
const hostOf = (u: string) => {
  try {
    return new URL(u).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
};

export function tabForUrl(tabs: PickTab[], task: string | null | undefined, url: string | null | undefined, active?: string | null): TabPick {
  const own = tabs.filter((t) => !!task && t.task === task).sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
  const free = tabs.filter((t) => !t.task);
  // An empty tab nobody owns: the active one first.
  const empty = free.filter((t) => blankTab(t.url)).sort((a, b) => Number(b.id === active) - Number(a.id === active))[0];
  if (!url) {
    if (own[0]) return { show: own[0].id };
    if (empty) return { show: empty.id, claim: !!task };
    return { open: true };
  }
  const want = bare(url);
  const host = hostOf(url);
  const same = (t: PickTab) => bare(t.url) === want;
  const site = (t: PickTab) => !!host && hostOf(t.url) === host;
  const mine = own.find(same) ?? own.find(site);
  if (mine) return { show: mine.id };
  // Without a task: any tab on that address (the person's or an agent's).
  const there = (task ? free : tabs).find(same);
  if (there) return { show: there.id, claim: !!task && !there.task };
  if (empty) return { nav: empty.id, claim: !!task };
  return { open: true };
}
