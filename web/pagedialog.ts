// A question of a page in the server browser (server/browser.ts `dialogView`): Chrome's "Leave site?" on unsaved
// changes, or the page's own alert, confirm or prompt. It holds the page until someone answers; the live view asks
// the person (web/PageDialog.tsx; the phone apps: LiveBrowserView.swift, LiveBrowserScreen.kt, the same words).
export type PageDialog = {
  id: string;
  type: 'alert' | 'confirm' | 'prompt' | 'beforeunload';
  /** The page's own text (empty for "Leave site?": Chrome's own words are shown instead). Plain text, never markup. */
  message: string;
  /** The site that asks (host), empty when unknown. */
  origin: string;
  /** A prompt's suggested answer. */
  defaultPrompt: string;
};

/** What the box says: English keys (translated by the caller) and the page's own text, which stays as it is. */
export type PageDialogText = {
  title: string;
  titleVars?: Record<string, string>;
  /** A key to translate (Chrome's words), else null and `message` is the page's own text. */
  bodyKey: string | null;
  message: string;
  accept: string;
  /** null: only one button (an alert). */
  cancel: string | null;
  /** The answer drops what the person typed on the page: the red button. */
  danger: boolean;
  /** A prompt: a text field with this first value. */
  field: string | null;
};

/** Every key `pageDialogText` gives (each has German, Spanish and French: pagedialog.test.ts). */
export const PAGE_DIALOG_KEYS = ['Leave this page?', 'Changes you made may not be saved.', 'Leave', 'Stay', '{site} says', 'This page says', 'OK', 'Cancel']; // i18n-ignore: translated by the caller

export function pageDialogText(d: PageDialog): PageDialogText {
  // i18n-ignore: keys, translated by the caller (PageDialog.tsx, tr)
  if (d.type === 'beforeunload') return { title: 'Leave this page?', bodyKey: 'Changes you made may not be saved.', message: '', accept: 'Leave', cancel: 'Stay', danger: true, field: null };
  // i18n-ignore: keys, translated by the caller
  const head = d.origin ? { title: '{site} says', titleVars: { site: d.origin } } : { title: 'This page says' };
  return { ...head, bodyKey: null, message: d.message, accept: 'OK', cancel: d.type === 'alert' ? null : 'Cancel', danger: false, field: d.type === 'prompt' ? d.defaultPrompt : null };
}
