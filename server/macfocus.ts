// The Mac's Dreamshift Chrome (`browser_mac`) is the person's own screen: agents may drive its tabs over CDP (no real
// pointer), but must never bring its window to the front and take the person's focus while they work.
// Page.bringToFront and Target.activateTarget are answered here without reaching Chrome (a tab still gets selected
// for the agent: chrome-devtools-mcp tracks the selected page itself), and new tabs open in the background.
// Pure, tested in macfocus.test.ts.

type Msg = { id?: unknown; method?: unknown; params?: Record<string, unknown>; sessionId?: unknown };

const RAISES = new Set(['Page.bringToFront', 'Target.activateTarget']);

/** What to do with one client→Chrome message: send `forward` on to Chrome, or answer the client with `reply`. */
export function macFocusFilter(raw: string): { forward?: string; reply?: string } {
  let m: Msg;
  try {
    m = JSON.parse(raw) as Msg;
  } catch {
    return { forward: raw };
  }
  if (typeof m?.method !== 'string') return { forward: raw };
  if (RAISES.has(m.method)) {
    if (m.id === undefined) return {};
    return { reply: JSON.stringify({ id: m.id, result: {}, ...(m.sessionId !== undefined ? { sessionId: m.sessionId } : {}) }) };
  }
  if (m.method === 'Target.createTarget') {
    return { forward: JSON.stringify({ ...m, params: { ...(m.params ?? {}), background: true, focus: false } }) };
  }
  return { forward: raw };
}
