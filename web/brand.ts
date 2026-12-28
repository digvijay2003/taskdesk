// v0.6.0 brand & rebrand reveal rules (shared with iOS BrandReveal.swift and Android BrandReveal.kt via brand.cases.json).
// Existing users updating from Taskdesk keep the Taskdesk icon and name until the one-time reveal finishes; fresh installs
// start directly as Dreamshift.

export type Brand = 'taskdesk' | 'dreamshift';
export type BrandOverride = 'reveal' | 'taskdesk' | 'dreamshift';

export type BrandInput = {
  /** True when this user/install had prior Taskdesk state before v0.6.0 (e.g. onboardedAt != null). */
  existingUser: boolean;
  /** True once the rebrand reveal has completed (server setting or local device flag). */
  revealed: boolean;
  /** Optional debug/preview override (?brand=reveal|taskdesk|dreamshift). */
  override?: BrandOverride | null;
};

export type BrandDecision = {
  brand: Brand;
  showReveal: boolean;
};

export const BRAND_STORAGE_KEY = 'taskdesk-brand';
export const DREAMSHIFT_FAVICON = '/brand/dreamshift-icon.svg';
export const DREAMSHIFT_TOUCH_ICON = '/brand/dreamshift-icon-square.png';
export const TASKDESK_FAVICON = '/brand/taskdesk-icon.svg';
export const TASKDESK_TOUCH_ICON = '/icon-512.png';

/** Pure state machine deciding active brand and whether to present the one-time reveal overlay. */
export function brandState(input: BrandInput): BrandDecision {
  if (input.override === 'reveal') return { brand: 'taskdesk', showReveal: true };
  if (input.override === 'taskdesk') return { brand: 'taskdesk', showReveal: false };
  if (input.override === 'dreamshift') return { brand: 'dreamshift', showReveal: false };
  if (input.revealed) return { brand: 'dreamshift', showReveal: false };
  if (!input.existingUser) return { brand: 'dreamshift', showReveal: false };
  return { brand: 'taskdesk', showReveal: true };
}

/**
 * The brand while the first settings read has not answered yet (whether this person is new). The brand this device
 * stored last wins (an existing user keeps Taskdesk until the reveal); with none stored the person is new, so
 * Dreamshift: a fresh install never shows the old name and icon while it loads.
 */
export function brandBeforeKnown(stored: Brand | null): Brand {
  return stored ?? 'dreamshift';
}

/** Reads `?brand=reveal|taskdesk|dreamshift` from a query string (null for anything else). */
export function parseBrandOverride(search: string): BrandOverride | null {
  try {
    const raw = new URLSearchParams(search).get('brand')?.trim().toLowerCase();
    if (raw === 'reveal' || raw === 'taskdesk' || raw === 'dreamshift') return raw;
  } catch {
    // ignore malformed query strings
  }
  return null;
}

export const brandAppName = (brand: Brand): string => (brand === 'taskdesk' ? 'Taskdesk' : 'Dreamshift');

export function brandTitle(brand: Brand, needingCount: number): string {
  const name = brandAppName(brand);
  return needingCount > 0 ? `(${needingCount}) ${name}` : name;
}

export function readLocalBrand(): Brand | null {
  try {
    const v = localStorage.getItem(BRAND_STORAGE_KEY);
    return v === 'taskdesk' || v === 'dreamshift' ? v : null;
  } catch {
    return null;
  }
}

export function writeLocalBrand(brand: Brand): void {
  try {
    localStorage.setItem(BRAND_STORAGE_KEY, brand);
  } catch {
    // private mode / restricted storage
  }
}

/** Updates favicon, apple-touch-icon, document title, and data-brand attribute live in the browser. */
export function applyWebBrand(brand: Brand, needingCount = 0): void {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.brand = brand;
  document.title = brandTitle(brand, needingCount);
  const iconHref = brand === 'taskdesk' ? TASKDESK_FAVICON : DREAMSHIFT_FAVICON;
  const touchHref = brand === 'taskdesk' ? TASKDESK_TOUCH_ICON : DREAMSHIFT_TOUCH_ICON;
  let icon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (!icon) {
    icon = document.createElement('link');
    icon.rel = 'icon';
    icon.type = 'image/svg+xml';
    document.head.appendChild(icon);
  }
  if (icon.getAttribute('href') !== iconHref) icon.setAttribute('href', iconHref);
  const touch = document.querySelector<HTMLLinkElement>('link[rel="apple-touch-icon"]');
  if (touch && touch.getAttribute('href') !== touchHref) touch.setAttribute('href', touchHref);
}
