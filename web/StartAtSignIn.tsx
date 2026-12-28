// Settings › App › Start at sign-in (#5582): the desktop app's own switch for starting at sign-in
// (electron/startatlogin.cjs, through window.dreamshiftApp). A browser, the phone apps and a copy that cannot start
// at sign-in show no row; neither does an older desktop app without the bridge.
import { useEffect, useState } from "react";
import { useT } from "./i18n.ts";
import { SetSwitch } from "./Settings.tsx";
import { readLoginItem, switchLoginItem, type LoginItemBridge } from "./loginitem.ts";

const bridge = (): LoginItemBridge | undefined => (window as Window & { dreamshiftApp?: LoginItemBridge }).dreamshiftApp;

export function StartAtSignIn() {
  const tr = useT();
  const [on, setOn] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  useEffect(() => {
    let live = true;
    void readLoginItem(bridge()).then((v) => live && setOn(v));
    return () => {
      live = false;
    };
  }, []);
  if (on === null) return null;
  const change = (next: boolean) => {
    setBusy(true);
    setErr("");
    switchLoginItem(bridge(), next)
      .then(setOn)
      .catch(() => {
        setErr(tr("Could not change it. Try again."));
        void readLoginItem(bridge()).then(setOn);
      })
      .finally(() => setBusy(false));
  };
  return (
    <SetSwitch
      label={tr("Start at sign-in")}
      tip={tr("Dreamshift opens by itself when you sign in to this computer, so your agents keep working; this computer")}
      on={on}
      disabled={busy}
      status={err ? <span className="bad">{err}</span> : undefined}
      onChange={change}
    />
  );
}
