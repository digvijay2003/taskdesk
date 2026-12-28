// The catalog's first page (no search, no filter: the connected entries first, then the most used) for the places that
// only need names, titles and icons: the connected rows' titles and logos (Logins.tsx, Keys in Secrets.tsx), Settings
// search and ⌘K ("linear" finds Linear). One read a minute at most, shared by every caller; the Connectors page's own
// first page replaces it (ConnectorCatalog.tsx `takeCatalogPage`). Rules: web/connectorBrowse.ts `looksOf`.
import { useEffect, useSyncExternalStore } from "react";
import { api } from "./api.ts";
import { NO_FILTERS, catalogUrl, looksOf, type CatalogItem, type Look } from "./connectorBrowse.ts";

type Page = { entries: CatalogItem[]; looks: Map<string, Look> };
let page: Page = { entries: [], looks: new Map() };
let readAt = 0;
let busy = false;
const subs = new Set<() => void>();

/** A first page of the catalog without search or filter, from wherever it was read. */
export function takeCatalogPage(entries: CatalogItem[]) {
  page = { entries, looks: looksOf(entries) };
  readAt = Date.now();
  for (const f of subs) f();
}

function read() {
  if (busy || Date.now() - readAt < 60_000) return;
  busy = true;
  readAt = Date.now();
  api
    .connectorCatalog(catalogUrl("", NO_FILTERS))
    .then((a) => takeCatalogPage(a.entries))
    .catch(() => {}) // the rows keep their connector names and letters
    .finally(() => (busy = false));
}

const subscribe = (f: () => void) => (subs.add(f), () => void subs.delete(f));
const current = () => page;

/** The shared first page; `on` false: only what was read already (nothing is fetched). */
export function useCatalogPage(on = true): Page {
  const p = useSyncExternalStore(subscribe, current, current);
  useEffect(() => {
    if (on) read();
  }, [on]);
  return p;
}
