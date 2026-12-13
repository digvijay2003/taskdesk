// The sidebar's filter (three lines, next to Needs you / Working / Archive): whose tasks it lists (multiplayer) and how
// it sorts them: one list (default), by group (Personal and the companies) or by the person's own folders, which they
// add and remove right in the menu. A task goes into a folder with a right click on its row (FolderPick) or by dragging
// it onto a folder's heading. Rules in web/sidesort.ts.
import { useState } from 'react';
import type { Sidebar } from './api.ts';
import { I } from './icons.tsx';
import { useT } from './i18n.ts';
import { NO_FOLDER, addFolder, removeFolder } from './sidesort.ts';
import { IconButton } from './ui.tsx';
import { Input } from './components/ui/input.tsx';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger } from './components/ui/dropdown-menu.tsx';
import { PointMenu } from './SessionMenu.tsx';

type Who = 'mine' | 'all';

/** `groups`: how many groups the person has; Groups is offered only with two or more. */
export function SideSort({ sidebar, onChange, who, onWho, showWho, groups }: { sidebar: Sidebar; onChange: (s: Sidebar) => void; who: Who; onWho: (w: Who) => void; showWho: boolean; groups: number }) {
  const tr = useT();
  const [name, setName] = useState('');
  const sort = sidebar.sort === 'groups' && groups < 2 ? 'list' : sidebar.sort;
  const active = sort !== 'list' || who === 'all';
  const sorts: { id: Sidebar['sort']; label: string; tip: string }[] = [
    { id: 'list', label: tr('One list'), tip: tr('All tasks in one list') },
    ...(groups >= 2 ? [{ id: 'groups' as const, label: tr('Groups'), tip: tr('Personal and your companies, as on the To-dos page') }] : []),
    { id: 'folders', label: tr('Custom folders'), tip: tr('Your own folders; right-click a task or drag it onto a folder') },
  ];
  const add = () => {
    const next = addFolder(sidebar, name);
    if (next !== sidebar) onChange({ ...next, sort: 'folders' });
    setName('');
  };
  // A pick keeps the menu open (it filters the list behind it, as before); Esc or a click outside closes it.
  const keep = (e: Event) => e.preventDefault();
  return (
    <div className="side-sort">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton size="sm" className={`side-sort-btn ${active ? 'on' : ''}`} label={tr("Sort and filter tasks")}>
            <I.filter />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="side-sort-menu" aria-label={tr("Sort and filter tasks")}>
          {showWho && (
            <>
              <DropdownMenuLabel>{tr("Show")}</DropdownMenuLabel>
              <DropdownMenuRadioGroup value={who} onValueChange={(w) => onWho(w as Who)}>
                {(['mine', 'all'] as const).map((w) => (
                  <DropdownMenuRadioItem key={w} value={w} onSelect={keep}>
                    {w === 'all' ? <I.people /> : <I.user />}
                    <span>{w === 'all' ? tr('Everyone') : tr('Only mine')}</span>
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
              <DropdownMenuSeparator />
            </>
          )}
          <DropdownMenuLabel>{tr("Sort into")}</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={sort} onValueChange={(v) => onChange({ ...sidebar, sort: v as Sidebar['sort'] })}>
            {sorts.map((s) => (
              <DropdownMenuRadioItem key={s.id} value={s.id} data-tip={s.tip} onSelect={keep}>
                {s.id === 'folders' ? <I.folder /> : s.id === 'groups' ? <I.people /> : <I.filter />}
                <span>{s.label}</span>
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
          {sidebar.sort === 'folders' && (
            <div className="side-sort-folders">
              {sidebar.folders.map((f) => (
                <div className="side-sort-folder" key={f}>
                  <span>{f}</span>
                  <DropdownMenuItem className="side-sort-x" aria-label={tr("Remove folder {name}", { name: f })} data-tip={tr("Remove the folder (its tasks stay)")} onSelect={(e) => (e.preventDefault(), onChange(removeFolder(sidebar, f)))}>
                    <I.close />
                  </DropdownMenuItem>
                </div>
              ))}
              <Input
                className="side-sort-input"
                value={name}
                placeholder={tr("New folder… ↵")}
                aria-label={tr("New folder")}
                maxLength={40}
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => {
                  // The field's keys stay in it: the menu's typeahead and Tab trap must not take them (Esc still closes).
                  if (e.key !== 'Escape') e.stopPropagation();
                  if (e.key === 'Enter') (e.preventDefault(), add());
                }}
              />
            </div>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

/** A right click on a sidebar row while the list shows folders: which folder the task goes into. */
export function FolderPick({ at, sidebar, taskId, onMove, onClose }: { at: { x: number; y: number }; sidebar: Sidebar; taskId: string; onMove: (folder: string | null) => void; onClose: () => void }) {
  const tr = useT();
  const cur = sidebar.taskFolders[taskId] ?? null;
  // Radix's radio values are strings: the "no folder" choice travels as "".
  return (
    <PointMenu at={at} label={tr("Move to folder")} className="side-sort-menu" onClose={onClose}>
      <DropdownMenuLabel>{tr("Move to folder")}</DropdownMenuLabel>
      <DropdownMenuRadioGroup value={cur ?? ''} onValueChange={(v) => onMove(v || null)}>
        {[...sidebar.folders, null].map((f) => (
          <DropdownMenuRadioItem key={f ?? ''} value={f ?? ''}>
            <I.folder />
            <span>{f ?? tr(NO_FOLDER)}</span>
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
    </PointMenu>
  );
}
