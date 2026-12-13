// Places: where an agent runs. This computer, another machine over SSH (same account, connectors and logins), or Auto (⇧P).
// A Taskdesk server is not a place: a computer joins it with its invite link (electron/connect.cjs, docs/deploy.md).
import { useEffect, useId, useRef, useState } from 'react';
import { ariaKeys } from "./keys.ts";
import { record } from './undo.ts';
import { api, type Place, type Task } from './api.ts';
import { I } from './icons.tsx';
import { amAdmin } from './team.ts';
import { here, hubLabel, isServerMode, theHub } from './mode.ts';
import { CloseButton, Surface } from './surface.tsx';
import { RowMenu, type Item } from './RowMenu.tsx';
import { Notice, Badge, Button, Kbd, SkeletonRows } from "./ui.tsx";
import { Input } from "./components/ui/input.tsx";
import { Label } from "./components/ui/label.tsx";
import { inOverlay } from "./typing.ts";
import { serverText, t, useT } from './i18n.ts';

const gb = (mb?: number) => (mb == null ? '?' : (mb / 1024).toFixed(1));

export const AUTO = 'auto';

/** "Same account and connectors as this Mac · 11.2 of 15.6 GB free · 4 CPUs" */
export function placeSub(p: Place): string {
  if (p.id === AUTO)
    return isServerMode() ? t('Taskdesk picks per task: this server when it has room, else another place') : t('Taskdesk picks per task: this computer when it needs your screen, browser or local files, else another place');
  const s = p.status;
  if (!s.ok) return s.error ?? t('Not reachable');
  const parts = [p.id === 'mac' ? t('Runs here') : p.mac ? t('Your computer: its files, apps, Chrome and Claude setup') : t('Same account and connectors as {where}', { where: t(here()) }), t('{free} of {total} GB free', { free: gb(s.memAvailableMb), total: gb(s.memTotalMb) })];
  if (s.cpus) parts.push(t('{n} CPUs', { n: s.cpus }));
  return parts.join(' · ');
}

/** The last list, so a screen that opens again (New task) shows its place pill at once, then refreshes. */
let lastPlaces: Place[] | null = null;
export function usePlaces(open = true) {
  const [places, setPlacesState] = useState<Place[] | null>(lastPlaces);
  const setPlaces = (next: Place[] | null | ((l: Place[] | null) => Place[] | null)) =>
    setPlacesState((l) => (lastPlaces = typeof next === 'function' ? next(l) : next));
  const load = (fresh = false) =>
    api
      .places(fresh)
      .then(setPlaces)
      .catch(() => setPlacesState((p) => p ?? []));
  useEffect(() => {
    if (open) void load();
  }, [open]);
  return { places, reload: load, setPlaces };
}

export const placeName = (places: Place[] | null, id?: string | null) => places?.find((p) => p.id === (id || 'mac'))?.name ?? (id && id !== 'mac' ? id : t(hubLabel()));

/** Small list under the composer's place pill (new task). */
export function PlacePicker({ places, current, onPick, onClose }: { places: Place[]; current: string; onPick: (id: string) => void; onClose: () => void }) {
  const tr = useT();
  const [active, setActive] = useState(Math.max(0, places.findIndex((p) => p.id === current)));
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <div
      className="pick right place-pick"
      role="group"
      aria-label={tr("Where the agent runs")}
      tabIndex={-1}
      ref={ref}
      onKeyDown={(e) => {
        if (e.key === 'ArrowDown') setActive((a) => Math.min(places.length - 1, a + 1));
        else if (e.key === 'ArrowUp') setActive((a) => Math.max(0, a - 1));
        else if (e.key === 'Enter' && places[active]) onPick(places[active].id);
        else if (/^[1-9]$/.test(e.key) && places[Number(e.key) - 1]) onPick(places[Number(e.key) - 1].id);
        else if (e.key === 'Escape') {
          e.stopPropagation();
          onClose();
        } else return;
        e.preventDefault();
      }}
    >
      <div className="pick-section">{tr("Runs on")}</div>
      <div className="pick-list">
        {places.map((p, i) => (
          <button type="button" key={p.id} className={`pick-row place-row ${i === active ? 'on' : ''}`} onMouseEnter={() => setActive(i)} onClick={() => onPick(p.id)} aria-keyshortcuts={ariaKeys(i + 1)}>
            {p.id === AUTO ? <span className="svc auto" /> : <span className={`svc ${p.status.ok ? '' : 'bad'}`} />}
            <span className="place-text">
              <span className="pick-name">{serverText(p.name)}</span>
              <span className="pick-path">{placeSub(p)}</span>
            </span>
            {p.id === current ? (
              <span className="pick-check">
                <I.check />
              </span>
            ) : (
              <Kbd hint>{i + 1}</Kbd>
            )}
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * ⇧P: where this task runs (with a task), or the places and the default for new tasks (without one).
 * Also adds and removes places.
 */
export function PlacesDialog({ task, onClose, onDone }: { task?: Task | null; onClose: () => void; onDone: (message: string) => void }) {
  const tr = useT();
  const { places: all, reload, setPlaces } = usePlaces();
  // A task runs on one place; Auto is for new tasks only.
  const places = task && all ? all.filter((p) => p.id !== AUTO) : all;
  const [active, setActive] = useState(0);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [ssh, setSsh] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const uid = useId();
  const boxRef = useRef<HTMLDivElement>(null);
  const current = task ? task.place || 'mac' : places?.find((p) => p.default)?.id ?? 'mac';
  const list = places ?? [];
  // Multiplayer: places are the server's settings, the admin's (single-user: always).
  const admin = amAdmin();

  useEffect(() => {
    if (places) setActive(Math.max(0, places.findIndex((p) => p.id === current)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [places === null]);
  useEffect(() => {
    if (!adding) boxRef.current?.focus();
  }, [adding, places === null]);

  // Instant: the dialog closes and says so at once; the call runs in the background, a failure is flashed.
  const pick = (p: Place) => {
    if (!task && !admin) return setError(tr('Only an admin can change where new tasks run.'));
    const fail = (e: Error) => onDone(tr('Could not change the place: {error}', { error: e.message }));
    if (task) {
      onDone(p.id === current ? tr('Already on {name}.', { name: p.name }) : tr('This task runs on {name} from the next message.', { name: p.name }));
      if (p.id !== current) api.setPlace(task.id, p.id).catch(fail);
    } else {
      onDone(tr('New tasks run on {name}.', { name: p.name }));
      if (p.id !== current) record(tr('New tasks run on {name}', { name: p.name }), () => api.defaultPlace(current));
      api.defaultPlace(p.id).catch(fail);
    }
  };
  // Instant: the list shows the change at once; a failure takes it back (reload) and shows the error.
  const makeDefault = (p: Place) => {
    setError(null);
    const was = places?.find((x) => x.default)?.id ?? 'mac';
    if (was !== p.id) record(tr('New tasks run on {name}', { name: p.name }), () => api.defaultPlace(was).then(() => reload()));
    setPlaces((l) => l?.map((x) => ({ ...x, default: x.id === p.id })) ?? l);
    api
      .defaultPlace(p.id)
      .catch((e) => (setError((e as Error).message), reload()));
  };
  const remove = (p: Place) => {
    setError(null);
    setPlaces((l) => l?.filter((x) => x.id !== p.id) ?? l);
    api
      .removePlace(p.id)
      .catch((e) => (setError((e as Error).message), reload()));
  };
  const add = async () => {
    if (!name.trim() || !ssh.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      const p = await api.addPlace({ name: name.trim(), ssh: ssh.trim() });
      await reload();
      setAdding(false);
      setName('');
      setSsh('');
      if (!p.status.ok) setError(`${p.name}: ${p.status.error}`);
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  };

  return (
      <Surface onClose={onClose}
        className="acct-dialog places-dialog"
        ref={boxRef}
        tabIndex={-1}
        onKeyDown={(e) => {
          // Keys inside an open menu of a row (a portal, but React passes its keys up here) are the menu's own.
          if (inOverlay(e.nativeEvent)) return;
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            if (adding) setAdding(false);
            else onClose();
            return;
          }
          if (adding) {
            if (e.key === 'Enter') {
              e.preventDefault();
              void add();
            }
            return;
          }
          const p = list[active];
          if (e.key === 'ArrowDown') setActive((a) => Math.min(list.length - 1, a + 1));
          else if (e.key === 'ArrowUp') setActive((a) => Math.max(0, a - 1));
          else if (e.key === 'Enter' && p) void pick(p);
          else if (/^[1-9]$/.test(e.key) && list[Number(e.key) - 1]) void pick(list[Number(e.key) - 1]);
          else if (e.key.toLowerCase() === 'a' && admin) setAdding(true);
          else if (e.key.toLowerCase() === 'd' && p && !p.mac && task && admin) void makeDefault(p);
          else if (e.key.toLowerCase() === 'r') void reload(true);
          else return;
          e.preventDefault();
        }}
      >
        <div className="mpage-head">
          <h2>{task ? tr('Where this task runs') : tr('Places')}</h2>
          <span className="mrow-fill" />
          <Button variant="ghost" size="sm" onClick={() => void reload(true)} tip={tr("Check the places again · R")}>
            <I.refresh /> {tr("Refresh")}
          </Button>
          {admin && !adding && (
            <Button variant="primary" size="sm" onClick={() => setAdding(true)} tip={tr("A machine you reach with SSH (key login), with an AI CLI installed and signed in · A")}>
              <I.plus /> {tr("Add")}
            </Button>
          )}
        </div>
        <div className="mgroup places-list" data-tip={task ? undefined : tr("Where new tasks run")}>
          {task && (
            <div className="mgroup-head" data-tip={tr("A move starts a new session there with a handover of the chat; only pushed work is there")}>
              {tr("A move starts a new session with a handover of the chat")}
            </div>
          )}
          {places === null && <SkeletonRows rows={2} label={tr("Checking the places…")} className="set-skel" />}
          {list.map((p, i) => {
            const items: Item[] = [
              ...(task && !p.default && !p.mac && admin ? [{ label: tr('Default for new tasks'), keys: 'D', run: () => void makeDefault(p) }] : []),
              ...(p.ssh && p.tasks === 0 && admin ? [{ label: tr('Remove'), danger: true, confirm: tr('Click again to remove'), run: () => void remove(p) }] : []),
            ];
            const sub = p.ssh ? `ssh ${p.ssh}` : p.mac ? tr('Your computer') : '';
            return (
              <div
                key={p.id}
                role="button"
                tabIndex={-1}
                className={`mrow place-item ${i === active ? 'on' : ''}`}
                onMouseEnter={() => setActive(i)}
                onClick={() => void pick(p)}
                data-tip={`${placeSub(p)}${sub ? ` · ${sub}` : ''} · ${i + 1}`}
              >
                <div className="mrow-main">
                  {p.id === AUTO ? <span className="svc auto" /> : <span className={`svc ${p.status.ok ? '' : 'bad'}`} />}
                  <span className="mrow-name">{serverText(p.name)}</span>
                  {p.id === current && <Badge tone="now">{task ? tr('This task') : tr('New tasks')}</Badge>}
                  {task && p.default && p.id !== current && <Badge>{tr("New tasks")}</Badge>}
                  {!p.status.ok && <Badge tone="bad">{tr("Not reachable")}</Badge>}
                  <span className="mrow-fill" />
                  <span className="mrow-usage">{p.id === AUTO ? tr('Picks per task') : p.status.ok ? `${tr('{n} GB free', { n: gb(p.status.memAvailableMb) })} · ${p.tasks === 1 ? tr('1 task') : tr('{n} tasks', { n: p.tasks })}` : ''}</span>
                  <span onClick={(e) => e.stopPropagation()}>
                    <RowMenu label={p.name} items={items} />
                  </span>
                </div>
                {!p.status.ok && p.status.error && <div className="mrow-note bad">{p.status.error}</div>}
              </div>
            );
          })}
          {adding && (
            <div className="mrow">
              <div className="mrow-form models-edit place-add">
                <Label htmlFor={`${uid}-name`}>
                  {tr("Name")}
                  <Input id={`${uid}-name`} autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder={tr("Agent host")} spellCheck={false} />
                </Label>
                {!isServerMode() && (
                  <p className="muted">{tr("A place is one more machine for agents. A Taskdesk server is not added here: connect to it with the invite link its setup gave you (File › Server › Add Server…).")}</p>
                )}
                <Label htmlFor={`${uid}-ssh`}>
                  {tr("SSH host (alias from ~/.ssh/config or user@host)")}
                  <Input id={`${uid}-ssh`} value={ssh} onChange={(e) => setSsh(e.target.value)} placeholder="my-server" spellCheck={false} />
                </Label>
                <div className="mrow-actions">
                  <Button variant="ghost" size="sm" onClick={() => setAdding(false)} kbd="esc">
                    {tr("Cancel")}
                  </Button>
                  <Button variant="primary" size="sm" busy={busy} disabled={!busy && (!name.trim() || !ssh.trim())} onClick={() => void add()} kbd="↵">
                    {busy ? tr('Checking…') : tr('Add and check')}
                  </Button>
                </div>
              </div>
            </div>
          )}
        </div>
        {error && <Notice tone="danger" inline>{error}</Notice>}
        <div className="dialog-bar">
          <span className="composer-hint">
            <span className="hint-item"><Kbd>1</Kbd>–<Kbd>9</Kbd> {task ? tr('move') : tr('pick')}</span>
            {task && admin && <span className="hint-item"><Kbd>D</Kbd> {tr('default')}</span>}
            {admin && <span className="hint-item"><Kbd>A</Kbd> {tr('add')}</span>}
            <span className="hint-item"><Kbd>R</Kbd> {tr('check again')}</span>
          </span>
          <CloseButton onClose={onClose} />
        </div>
    </Surface>
  );
}
