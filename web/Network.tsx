// Settings › Devices › Taskdesk network (server/mesh.ts, docs/mesh.md): the server's own network, no Tailscale account.
// My devices on it, and a one-time code to add one: the phone apps (iPhone and Android) scan it as a QR code, the
// desktop app gets it as text to paste on its start page (no QR: it is on a computer, not a camera). The phone apps
// have the same page (Settings › Places: ios DevicesView.swift, android DevicesScreen.kt). Next to a phone's code the
// phone app's download shows as a QR code too (GetPhoneApp.tsx), so nothing has to be copied to the phone.
// C adds a computer, P a phone; the code is valid for 30 minutes and is never shown again.
import { keyAway } from "./surface.tsx";
import { useCallback, useEffect, useState } from "react";
import QRCode from "qrcode";
import { api, type MeshDevice, type MeshShare } from "./api.ts";
import { SetGroup, SetRow, SetTitle } from "./Settings.tsx";
import { isTyping } from "./typing.ts";
import { Button, Notice, SkeletonRows } from "./ui.tsx";
import { GetAppTile, QrTile } from "./GetPhoneApp.tsx";
import { uiLocale, useT } from "./i18n.ts";

type Join = { kind: "desktop" | "phone"; code: string; expires: string; qr?: string };
type MeshSsh = { addr: string; host: string; command: string };

const desktopMeshSsh = () => (window as Window & { taskdeskApp?: { meshSsh?: () => Promise<MeshSsh | null> } }).taskdeskApp?.meshSsh;

export function NetworkPage({ flash }: { flash: (text: string) => void }) {
  const tr = useT();
  const [devices, setDevices] = useState<MeshDevice[] | null>(null);
  const [shares, setShares] = useState<MeshShare[] | null>(null);
  const [join, setJoin] = useState<Join | null>(null);
  const [ssh, setSsh] = useState<MeshSsh | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(() => {
    api
      .mesh()
      .then((r) => setDevices(r.devices))
      .catch((e) => setError((e as Error).message));
    api
      .meshShares()
      .then((r) => setShares(r.shares))
      .catch(() => {});
  }, []);
  useEffect(load, [load]);

  useEffect(() => {
    const fn = desktopMeshSsh();
    if (!fn) return;
    fn()
      .then((r) => setSsh(r))
      .catch(() => {});
  }, []);

  const add = useCallback(async (kind: Join["kind"]) => {
    setError("");
    try {
      const r = await api.meshJoin(kind);
      const qr = kind === "phone" ? await QRCode.toDataURL(r.code, { errorCorrectionLevel: "M", margin: 2, width: 240 }) : undefined;
      setJoin({ kind, code: r.code, expires: r.expires, qr });
      // A computer's code goes to the clipboard at once (the browser may refuse without a fresh click: then Copy).
      if (kind === "desktop") navigator.clipboard.writeText(r.code).then(() => flash(tr("Code copied")), () => {});
    } catch (e) {
      setError((e as Error).message);
    }
  }, [flash, tr]);

  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (keyAway()) return;
      if (e.metaKey || e.ctrlKey || e.altKey || isTyping(e)) return;
      if (e.key === "c") (e.preventDefault(), void add("desktop"));
      if (e.key === "p") (e.preventDefault(), void add("phone"));
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [add]);

  // A new device shows up here once it joined.
  useEffect(() => {
    if (!join) return;
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
  }, [join, load]);

  const remove = async (d: MeshDevice) => {
    if (!confirm(tr("Remove {name} from the Taskdesk network? It can no longer reach this server until you add it again.", { name: d.name }))) return;
    try {
      await api.meshRemove(d.id);
      flash(tr("{name} removed", { name: d.name }));
      load();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const stopShare = async (s: MeshShare) => {
    try {
      await api.deleteMeshShare(s.id);
      flash(tr("Stopped sharing {label}", { label: s.label }));
      load();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const openShare = (s: MeshShare) => {
    const h = window.location.hostname.toLowerCase();
    const target =
      h === "127.0.0.1" || h === "localhost" || h === "taskdesk.localhost"
        ? `http://${s.id}.share.localhost${window.location.port ? `:${window.location.port}` : ""}/`
        : s.path;
    window.open(target, "_blank", "noopener,noreferrer");
  };

  const copyShare = async (s: MeshShare) => {
    await navigator.clipboard.writeText(s.link);
    flash(tr("Link copied"));
  };

  const copy = async () => {
    if (!join) return;
    await navigator.clipboard.writeText(join.code);
    flash(tr("Code copied"));
  };

  const copySsh = async () => {
    if (!ssh) return;
    await navigator.clipboard.writeText(ssh.command);
    flash(tr("SSH command copied"));
  };

  return (
    <>
      <SetTitle title={tr("Taskdesk network")}>
        <Button size="sm" onClick={() => void add("phone")} tip={tr("A QR code for the phone app on another phone · P")}>
          {tr("Add a phone")}
        </Button>
        <Button variant="primary" size="sm" onClick={() => void add("desktop")} tip={tr("An invite link for the desktop app on another computer · C")}>
          {tr("Add a computer")}
        </Button>
      </SetTitle>
      {error && <Notice tone="danger" inline className="mrow">{error}</Notice>}
      {join && (
        <SetGroup
          title={join.kind === "phone" ? tr("Add a phone") : tr("Paste it into the desktop app on the other computer")}
          tip={tr("The device connects to this server's own network with it; no account needed")}
          note={tr("Valid once, until {time}. Keep it private: whoever uses it acts as you.", { time: new Date(join.expires).toLocaleTimeString(uiLocale(), { hour: "2-digit", minute: "2-digit" }) })}
        >
          {join.qr ? (
            <div className="mrow qr-tiles">
              <GetAppTile step={tr("1. Get the phone app")} />
              <QrTile step={tr("2. Scan this in the app")} img={join.qr} alt={tr("Invite link for the Taskdesk network")}>
                <span>{tr("On the app's start screen: one scan connects and pairs.")}</span>
              </QrTile>
            </div>
          ) : (
            <div className="mrow join-code">
              <code className="mono">{join.code}</code>
              <Button size="sm" onClick={() => void copy()} tip={tr("Paste it on the desktop app's start page, or in its menu: File › Server › Add Server…")}>
                {tr("Copy")}
              </Button>
            </div>
          )}
        </SetGroup>
      )}
      <SetGroup title={tr("My devices")} tip={tr("Your devices on this server's network. Each one reaches only this server, never another person's devices")}>
        {devices === null && <SkeletonRows rows={2} label={tr("Loading…")} className="set-skel" />}
        {devices?.length === 0 && <div className="mrow set-row muted">{tr("No device yet. Add your computer or your phone.")}</div>}
        {devices?.map((d) => (
          <SetRow key={d.id} label={<>{d.name}</>} tip={d.ip ?? undefined}>
            <span className={d.online ? "ok" : "muted"}>{d.online ? tr("Online") : d.lastSeen ? tr("Seen {date}", { date: new Date(d.lastSeen).toLocaleDateString(uiLocale()) }) : tr("Offline")}</span>
            <Button variant="ghost" size="sm" onClick={() => void remove(d)} tip={tr("It can no longer reach this server")}>
              {tr("Remove")}
            </Button>
          </SetRow>
        ))}
      </SetGroup>
      {ssh && (
        <SetGroup
          title={tr("SSH over the Taskdesk network")}
          tip={tr("Reaches this server's SSH port through the desktop app while it is open; your SSH key still decides access")}
          note={tr("Once this works, you can close public port 22 with harden.sh --lockdown.")}
        >
          <div className="mrow join-code">
            <code className="mono">{ssh.command}</code>
            <Button size="sm" onClick={() => void copySsh()} tip={tr("Copy the SSH command for this computer")}>
              {tr("Copy")}
            </Button>
          </div>
        </SetGroup>
      )}
      <SetGroup title={tr("Shared links")} tip={tr("Local ports shared only on this server's network. They do not work outside the network.")}>
        {shares === null && <span className="skel-line w40" />}
        {shares?.length === 0 && <div className="mrow set-row muted">{tr("No shared links open.")}</div>}
        {shares?.map((s) => (
          <SetRow
            key={s.id}
            label={<>{s.label}</>}
            status={s.people.length ? tr("Port {port} · {people}", { port: s.port, people: s.people.join(", ") }) : tr("Port {port} · Only you", { port: s.port })}
            tip={s.link}
          >
            <Button size="sm" onClick={() => openShare(s)}>
              {tr("Open")}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => void copyShare(s)}>
              {tr("Copy link")}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => void stopShare(s)}>
              {tr("Stop")}
            </Button>
          </SetRow>
        ))}
      </SetGroup>
    </>
  );
}
