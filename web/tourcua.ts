// The tour's computer-use screens (web/Onboarding.tsx): 'computer' asks whether agents may use apps on this computer,
// 'access' turns on Cua Driver's two macOS permissions. The permissions screen shows only where it can do something:
// after a yes, and only when this computer's Dreamshift service can set Cua Driver up (not the desktop app on a server:
// 'none', the server is not a Mac and GET /api/mac-permissions has no answer there), so the screen could only say
// "Cua Driver is not on this computer yet"; it is left out and the setup checklist's computer-use item does it later.
import type { CuaPermissions } from './api.ts';

/** `cu`: the answer of the 'computer' screen (null: not picked yet). `cua`: 'none' on a server (its service has no
 *  Cua Driver for this computer), else null or this Mac's state. A Cua Driver that is not installed yet still shows the screen on a Mac: its Install (or
 *  Next) installs it; the yes before it installs nothing, and its Skip leaves computer use off (#1373). */
export function accessShown(cu: boolean | null, cua: CuaPermissions | 'none' | null): boolean {
  return cu !== false && cua !== 'none';
}
