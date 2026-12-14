// The logo tile of a password manager in Settings › Passwords and keys › Import (the list itself: pwapps.data.ts).
import type { ReactNode } from "react";
import { PW_APPS, type PwApp } from "./pwapps.data.ts";

export { PW_APPS, type PwApp };

/** The app's logo on its colour, as a small rounded tile. "Other" shows a file. */
export function PwAppLogo({ app, size = 28 }: { app: PwApp; size?: number }): ReactNode {
  return (
    <span className="pw-app-logo" style={{ width: size, height: size, background: app.bg, color: app.fg }} aria-hidden>
      {app.glyph ? (
        <svg viewBox="0 0 24 24" width={size * 0.6} height={size * 0.6} fill="currentColor">
          <path d={app.glyph} />
        </svg>
      ) : app.mono ? (
        <span style={{ fontSize: size * 0.55 }}>{app.mono}</span>
      ) : (
        <svg viewBox="0 0 24 24" width={size * 0.6} height={size * 0.6} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
          <path d="M14 3v5h5M9 13h6M9 17h6" />
        </svg>
      )}
    </span>
  );
}
