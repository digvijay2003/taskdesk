// Settings › People (admins of a shared server): who is on this server, and adding a person. The service cannot create
// Linux users (it never gets root), so the click leaves a request that a root unit carries out (server/addperson.ts,
// scripts/server/people-request.sh): the Linux user, the connector gateway, then the service restarts once. On a
// Taskdesk network server the page then shows the new person's first invite link (valid 30 minutes), which you send them.
import { useCallback, useEffect, useRef, useState } from "react";
import { api, type PeopleAdmin } from "./api.ts";
import { SetGroup, SetRow, SetSwitch, SetTitle } from "./Settings.tsx";
import { Avatar } from "./Team.tsx";
import { Button, Notice, SkeletonRows } from "./ui.tsx";
import { Input } from "./components/ui/input.tsx";
import { useT } from "./i18n.ts";

export function PeoplePage({ flash }: { flash: (text: string) => void }) {
  const tr = useT();
  const [data, setData] = useState<PeopleAdmin | null>(null);
  const [error, setError] = useState("");
  const [name, setName] = useState("");
  const [login, setLogin] = useState("");
  const [admin, setAdmin] = useState(false);
  const [busy, setBusy] = useState(false);
  // The person added in this session: its invite link stays on the page until it is closed.
  const [shown, setShown] = useState<{ id: string; name: string; code?: string } | null>(null);
  const waiting = useRef<string | null>(null);

  const load = useCallback(() => {
    api
      .peopleAdmin()
      .then((r) => {
        setData(r);
        setError("");
        const st = r.status;
        if (waiting.current && st.rid === waiting.current && st.state === "done") {
          waiting.current = null;
          setBusy(false);
          setShown({ id: st.id ?? "", name: st.name ?? "", code: st.code });
          flash(tr("{name} added", { name: st.name ?? "" }));
        } else if (waiting.current && st.rid === waiting.current && st.state === "failed") {
          waiting.current = null;
          setBusy(false);
        }
      })
      // The service restarts once while the new person is set up: keep waiting, the next try gets through.
      .catch((e) => !waiting.current && setError((e as Error).message));
  }, [flash, tr]);
  useEffect(load, [load]);
  useEffect(() => {
    if (!busy) return;
    const t = setInterval(load, 2500);
    return () => clearInterval(t);
  }, [busy, load]);

  const add = async () => {
    setError("");
    setShown(null);
    setBusy(true);
    try {
      const r = await api.addPerson({ name, ...(data?.mesh ? {} : { login }), admin });
      waiting.current = r.rid;
      setName("");
      setLogin("");
      setAdmin(false);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  const st = data?.status;
  const failed = st?.state === "failed" && !busy ? st : null;
  const canAdd = !!data && st?.installed !== false && name.trim() !== "" && (data.mesh || login.trim() !== "") && !busy;
  const copy = async (text: string) => {
    await navigator.clipboard.writeText(text);
    flash(tr("Code copied"));
  };

  return (
    <>
      <SetTitle title={tr("People")} sub={tr("Everyone who can sign in to this server. Each person has their own tasks, keys and connectors.")} />
      {error && <Notice tone="danger" inline className="mrow">{error}</Notice>}
      {data && st?.installed === false && (
        <Notice tone="warn" inline className="mrow">
          {tr("This server cannot add people from the app yet. An admin runs scripts/install-server.sh once, with TASKDESK_MULTIPLAYER=1.")}
        </Notice>
      )}
      {shown && (
        <SetGroup
          title={tr("{name} is on this server", { name: shown.name })}
        >
          {shown.code ? (
            <>
            <div className="mrow set-row muted">
              {tr("Send this invite link to {name} (valid once, for 30 minutes). They paste it into the Taskdesk desktop app on their computer. Keep it private: whoever uses it acts as {name}.", { name: shown.name })}
            </div>
            <div className="mrow join-code one-line">
              <code className="mono" title={shown.code}>{shown.code}</code>
              <Button size="sm" onClick={() => void copy(shown.code!)}>
                {tr("Copy")}
              </Button>
            </div>
            </>
          ) : (
            <div className="mrow set-row muted">{tr("They open this server with their Tailscale login and see their own Taskdesk.")}</div>
          )}
        </SetGroup>
      )}
      {failed && (
        <Notice tone="danger" inline className="mrow">
          <strong>{tr("{name} could not be added.", { name: failed.name ?? "" })}</strong>
          <pre className="set-log">{failed.message}</pre>
        </Notice>
      )}
      <SetGroup title={tr("People on this server")}>
        {data === null && <SkeletonRows rows={2} label={tr("Loading…")} className="set-skel" />}
        {data?.people.map((p) => (
          <SetRow key={p.id} label={<span className="row-person"><Avatar person={p.id} size={20} /> {p.name}</span>} status={data.mesh ? undefined : p.login}>
            {p.admin && <span className="muted">{tr("admin")}</span>}
          </SetRow>
        ))}
      </SetGroup>
      <SetGroup
        title={tr("Add a person")}
        note={data?.mesh ? tr("They connect with a one-time invite link. No account of theirs is needed.") : tr("They sign in with their own Tailscale login.")}
      >
        <SetRow label={tr("Name")}>
          <Input className="set-input" value={name} onChange={(e) => setName(e.target.value)} disabled={busy} spellCheck={false} maxLength={40} aria-label={tr("Name")} onKeyDown={(e) => e.key === "Enter" && canAdd && void add()} />
        </SetRow>
        {data && !data.mesh && (
          <SetRow label={tr("Tailscale login")}>
            <Input className="set-input" value={login} onChange={(e) => setLogin(e.target.value)} disabled={busy} spellCheck={false} placeholder="name@example.com" /* i18n-ignore */ aria-label={tr("Tailscale login")} onKeyDown={(e) => e.key === "Enter" && canAdd && void add()} />
          </SetRow>
        )}
        <SetSwitch label={tr("Admin")} tip={tr("May add people, manage accounts and see other people's tasks")} on={admin} onChange={setAdmin} disabled={busy} />
        <div className="mrow set-row">
          <span className="mrow-fill" />
          {busy && <span className="muted">{tr("Setting up {name}… this takes a minute, and Taskdesk restarts once.", { name: st?.name ?? tr("the person") })}</span>}
          <Button variant="primary" size="sm" disabled={!canAdd} onClick={() => void add()}>
            {tr("Add person")}
          </Button>
        </div>
      </SetGroup>
    </>
  );
}
