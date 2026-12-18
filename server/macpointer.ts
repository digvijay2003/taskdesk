// Cua Driver on the person's computer (`cua_mac` on a Mac, `cua_pc` on a Windows PC or a Linux desktop) must never take
// their mouse, keyboard focus or windows while they work.
// The rule lives in kit/lib/cuabackground.mjs, shared with the kit hook `cua-background` that guards sessions
// on the Mac itself. The proxy refuses these calls before they reach the Mac (tested in macpointer.test.ts).
import { realPointerUse as rule, refusalText, frontingCommand as fronting } from '../kit/lib/cuabackground.mjs';

/** Why this cua_mac tool call would take the person's real pointer, focus or windows, or null when it stays in the background. */
export function realPointerUse(tool: string, args: unknown): string | null {
  return rule(tool, args);
}

/** The tool result the agent gets instead (`mac`: the computer is a Mac, which has `browser_mac`). */
export function realPointerRefusal(why: string, who: string, mac = true) {
  const text = `${refusalText(why, who, mac ? 'the Mac' : 'their computer')} For a web page use the server browser (\`browser\`)${mac ? ' or \`browser_mac\`' : ''}; ask with ask_user.`;
  return { isError: true, content: [{ type: 'text', text: text.replace(/^Refused:/, 'Refused by Dreamshift:') }] };
}

/** Why a run_on_mac command would bring a browser or app to the front on the person's Mac, or null (cuabackground.mjs). */
export function frontingCommand(command: string): string | null {
  return fronting(command);
}

/** What the agent reads instead when run_on_mac refuses such a command. */
export function frontingRefusal(why: string, n: string): string {
  return (
    `Refused by Dreamshift: ${why} would take ${n}'s screen while they work. Open a page in the background instead: ` +
    'cua_mac `launch_app` with `bundle_id` "com.google.Chrome" and `urls` ["https://…"] (Chrome stays behind the app in front); ' +
    'a Chrome with its own profile: `launch_app` with `creates_new_application_instance: true` and `additional_arguments` ' +
    '["--user-data-dir=…", "--new-window", "https://…"]. Then work in it through cua_mac (element tokens, browser_* tools). ' +
    `Only when ${n} asked to see it on their screen right now, call run_on_mac again with front: true.`
  );
}

/**
 * How agents get through macOS Open and Save panels (file pickers) in the background. Tested on macOS 26 with Cua Driver
 * 0.73 in Chrome and 1Password: selecting a row of the list (a plain AX click on its AXRow) and pressing
 * the panel's Open button works there, for folders (it goes in) and files (it picks). AXOpen on a row works only
 * in some apps (the Dreamshift app; not Chrome or 1Password) and the driver reports it as failed (-25205) either way.
 * Pixel clicks, Cmd+Shift+G and typed paths never reach a panel that is not in front. Sent with the cua_mac server's
 * instructions and after such a result.
 */
export const PANEL_NOTE =
  'Open and Save panels (file pickers) work in the background through accessibility actions by element_token only. ' +
  'First switch the panel to list view if it is not: press its view menu button (AXMenuButton, help "…Symbole, Liste oder Spalten…" / "icons, list or columns"), then its "Liste"/"List" item. The panel keeps list view for the next time. ' +
  'Sidebar place (AXCell, e.g. the home folder): click with action "open"; it reports "AXOpen returned -25205" but goes there. ' +
  'Folder or file in the list: click its AXRow by element_token (a plain click, it selects the row), then press the panel\'s default button ("Öffnen"/"Open"/"OK"): a folder opens, a file is picked and the panel closes. ' +
  'Tested in Chrome and 1Password. Action "open" on a row did nothing there (it worked only in the Dreamshift app), so use select + Open everywhere. ' +
  'Rows below the visible part are in the tree too: act on them by token, no scroll. Re-read the window after each step (or list_windows: the panel is gone). ' +
  'Pixel clicks on rows, Cmd+Shift+G (Go to folder) and typed paths do not reach a panel in the background. ' +
  'A Save panel: set_value on its name field, then press its Save button. ' +
  'No panel at all is better: a web page\'s <input type=file> in Chrome takes browser_set_input_files; a password export on the computer goes in with the api call passwordImportFromComputer.';

const AXOPEN_FAILED = /AXOpen\)? returned -25205/;

/** The call's result with the panel note added when Cua Driver reports AXOpen's -25205 (the action ran anyway). */
export function withPanelNote<R>(tool: string, result: R): R {
  if (!['click', 'double_click', 'run_steps', 'run_script'].includes(tool)) return result;
  const r = result as { content?: { type: string; text?: string }[] } | null;
  if (!r || !Array.isArray(r.content) || !r.content.some((c) => c?.type === 'text' && AXOPEN_FAILED.test(c.text ?? ''))) return result;
  const note = 'Dreamshift: AXOpen may have run despite -25205 (Open/Save panels, Finder-like lists). Re-read the window before you retry. ' + PANEL_NOTE;
  return { ...r, content: [...r.content, { type: 'text', text: note }] } as R;
}
