// Which Taskdesk for Chrome version people can get from the Chrome Web Store right now, and which bridge features need
// a newer one. The rule (.claude/rules/chrome-extension-compat.md): Taskdesk only hands the store extension what the
// version live in the store understands. A feature that needs a newer extension stays off for the store extension until
// the store has made that version live; an extension that is already connected and newer (a developer install, or a
// store update that came early) gets it at once.
//
// The live version comes from the Chrome Web Store's public update check (the same request Chrome makes to update an
// extension; no account, only the extension id), checked at most every 6 hours. TASKDESK_CHROME_STORE_VERSION sets it
// instead and turns the check off (offline servers, forks, tests).

/** The extension version each gated bridge feature needs. Everything older is live in the store and needs no gate. */
export const EXT_NEEDS = {
  /** The desktop app's loopback relay on the Taskdesk network (ws://127.0.0.1:<port>/chromebridge/v2, HMAC challenge). */
  relayV2: '1.2.0',
} as const;
export type ExtFeature = keyof typeof EXT_NEEDS;

/** The newest version known to be live in the store (the newest chrome-v<version> tag). Used until the check answered. */
export const STORE_BASELINE = '1.1.1';

const CHECK_MS = 6 * 60 * 60_000;
const FAIL_RETRY_MS = 10 * 60_000;
const TIMEOUT_MS = 4000;

let live: string | null = null;
let checkedAt = 0;
let pending: Promise<void> | null = null;

/** -1, 0 or 1 for dotted versions ("1.2.0" vs "1.10"); anything not a number counts as 0. */
export function cmpVersion(a: string, b: string): number {
  const pa = String(a).split('.').map((x) => Number.parseInt(x, 10) || 0);
  const pb = String(b).split('.').map((x) => Number.parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d < 0 ? -1 : 1;
  }
  return 0;
}

/** The version in the store's update-check answer (gupdate XML), or null. */
export function parseUpdateCheck(xml: string): string | null {
  const m = /<updatecheck\b[^>]*\bversion="(\d+(?:\.\d+){0,3})"/.exec(xml);
  return m ? m[1] : null;
}

function override(): string | null {
  const v = (process.env.TASKDESK_CHROME_STORE_VERSION ?? '').trim();
  return /^\d+(\.\d+){0,3}$/.test(v) ? v : null;
}

/** The version live in the store as far as Taskdesk knows (never older than STORE_BASELINE). */
export function storeVersion(): string {
  const v = override() ?? live;
  return v && cmpVersion(v, STORE_BASELINE) > 0 ? v : STORE_BASELINE;
}

/** Asks the store again when the last answer is older than 6 hours (10 minutes after a failure). Never throws. */
export async function refreshStoreVersion(storeId: string, now = Date.now(), fetchImpl: typeof fetch = fetch): Promise<string> {
  if (override() || !/^[a-p]{32}$/.test(storeId)) return storeVersion();
  if (now - checkedAt < (live ? CHECK_MS : FAIL_RETRY_MS) && checkedAt) return storeVersion();
  if (!pending) {
    pending = (async () => {
      try {
        const url = `https://clients2.google.com/service/update2/crx?response=updatecheck&acceptformat=crx3&prodversion=140.0&x=${encodeURIComponent(`id=${storeId}&uc`)}`;
        const res = await fetchImpl(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
        const v = res.ok ? parseUpdateCheck(await res.text()) : null;
        if (v) live = v;
      } catch {
        // Offline or blocked: keep the last answer (or the baseline).
      } finally {
        checkedAt = now;
        pending = null;
      }
    })();
  }
  await pending;
  return storeVersion();
}

/**
 * Whether Taskdesk may use `feature` with the person's extension: the store has a version live that has it, or the
 * connected extension (`installed`, from its hello) is new enough itself.
 */
export function extFeatureOn(feature: ExtFeature, installed = ''): boolean {
  const need = EXT_NEEDS[feature];
  return cmpVersion(storeVersion(), need) >= 0 || (!!installed && cmpVersion(installed, need) >= 0);
}

/** What the person reads when the store extension cannot do `feature` yet. */
export function notInStoreText(feature: ExtFeature): string {
  const need = EXT_NEEDS[feature];
  const what = feature === 'relayV2' ? 'Connecting Chrome over the Taskdesk network' : 'This';
  return `${what} needs Taskdesk for Chrome ${need}. The Chrome Web Store still has ${storeVersion()}; ${need} comes as an update once the store has approved it. Until then, use Developer install on your computer (⋯ in the Your Chrome row).`;
}

/** Forgets the store's answer (tests only). */
export function _resetStoreVersion() {
  live = null;
  checkedAt = 0;
  pending = null;
}
