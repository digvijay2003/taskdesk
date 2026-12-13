// One rule for every key handler of the app: a key typed into a field is text, never a Taskdesk shortcut.
// A field is a text input, a text area, a select, anything editable, the terminal, and an embedded page (the preview's
// iframe or the desktop app's <webview>, a widget's frame): its keys are its own. The desktop app passes keys the
// preview's page did not handle on to Taskdesk's page with `document.body` as the target and the <webview> as the
// focused element, so the check looks at the focus too, not only at the event's target.

const FIELD = "input, textarea, select, [contenteditable]:not([contenteditable='false']), .term, .xterm, iframe, webview";

// An open overlay part (web/components/ui/: Select, DropdownMenu, ContextMenu, Popover; Radix puts them in a portal
// at the end of <body>) and the older pickers (DatePick's `.select.open`) handle their own keys: arrows, Enter, typing
// a letter, Esc closes only them. A page's key handler (most listen on the window in the capture phase, so they run
// before Radix) leaves such a key alone: isTyping() says yes, and inOverlay() says so for Esc and the like.
export const OVERLAY = ".select.open, [data-radix-popper-content-wrapper], [data-slot=select-content], [data-slot=dropdown-menu-content], [data-slot=context-menu-content], [data-slot=popover-content]";

/** Whether `el` is (or is inside) a field or an embedded page. */
export function inField(el: EventTarget | null | undefined): boolean {
  return typeof Element !== "undefined" && el instanceof Element && !!el.closest(FIELD);
}

// A focused button that opens a list (a Select's trigger, a menu button) takes the keys that open it.
const OPENER = "[role=combobox], [aria-haspopup]:not([aria-haspopup=false])";
const OPEN_KEYS = new Set(["Enter", " ", "ArrowDown", "ArrowUp"]);

/** Whether a key belongs to an overlay part: it comes from inside an open one (a dropdown, a menu, a popover), or it
 *  is Enter, Space, ↑ or ↓ on the focused button that opens one. Letters (J/K) still reach the page then. */
export function inOverlay(e?: Event | null): boolean {
  const inside = (el: EventTarget | null | undefined, sel: string) => typeof Element !== "undefined" && el instanceof Element && !!el.closest(sel);
  if (inside(e?.target, OVERLAY) || (typeof document !== "undefined" && inside(document.activeElement, OVERLAY))) return true;
  const key = (e as KeyboardEvent | null | undefined)?.key;
  return !!key && OPEN_KEYS.has(key) && (inside(e?.target, OPENER) || (typeof document !== "undefined" && inside(document.activeElement, OPENER)));
}

/** Whether a key now is typing: the event's target or the focused element is a field or an embedded page. */
export function isTyping(e?: Event | null): boolean {
  return inField(e?.target) || (typeof document !== "undefined" && inField(document.activeElement)) || inOverlay(e);
}

