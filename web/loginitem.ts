// The desktop app's start at sign-in for Settings › App › Start at sign-in (#5582, web/StartAtSignIn.tsx): the
// bridge (electron/preload.cjs, startatlogin.cjs) and its pure reads. Tested in loginitem.test.ts.

/** What the desktop app's preload offers for the switch (electron/preload.cjs). */
export type LoginItemBridge = {
  loginItem?: () => Promise<{ on: boolean } | null>;
  setLoginItem?: (on: boolean) => Promise<{ on: boolean } | null>;
};

/** The switch's state: on or off, or null for no row (no bridge, not possible here, or the app did not answer). Pure. */
export async function readLoginItem(app: LoginItemBridge | undefined): Promise<boolean | null> {
  if (!app?.loginItem || !app.setLoginItem) return null;
  try {
    const s = await app.loginItem();
    return s ? s.on === true : null;
  } catch {
    return null;
  }
}

/** Turn it on or off; answers what is true afterwards, null where this copy cannot start at sign-in (no row then).
 *  Throws when the app could not change it (a file it could not write). Pure. */
export async function switchLoginItem(app: LoginItemBridge | undefined, on: boolean): Promise<boolean | null> {
  if (!app?.setLoginItem) return null;
  const s = await app.setLoginItem(on);
  return s ? s.on === true : null;
}
