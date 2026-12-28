// The ⋯ menu of a top bar: a chat's header (the rare actions: terminal, Claude Code, server browser, tiling, rename)
// and the local browser's bar (the buttons that no longer fit when the pane is narrow, Artifact.tsx). Each row has its
// icon and key, so a folded button stays one click (or its key) away.
import { useState, type ReactNode } from "react";
import { useT } from "./i18n.ts";
import { ariaKeys } from "./keys.ts";
import { I } from "./icons.tsx";
import { IconButton, Kbd } from "./ui.tsx";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "./components/ui/dropdown-menu.tsx";

export type HeadMenuItem = { icon?: () => ReactNode; label: string; keys?: string; hint?: string; off?: boolean; run: () => void };

export function HeadMenu({ items, className = "" }: { items: HeadMenuItem[]; className?: string }) {
  const tr = useT();
  const [open, setOpen] = useState(false);
  return (
    <span className={`rowmenu head-menu${className ? ` ${className}` : ""}`}>
      <DropdownMenu open={open} onOpenChange={setOpen}>
        <DropdownMenuTrigger asChild>
          <IconButton className={open ? "on" : undefined} label={tr("More actions")} tip={open ? "" : tr("More")}>
            <I.more />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent className="head-menu-list">
          {items.map((it) => (
            <DropdownMenuItem key={it.label} disabled={it.off} title={it.hint} onSelect={() => it.run()} aria-keyshortcuts={ariaKeys(it.keys)}>
              {it.icon && (
                <span className="head-menu-ico" aria-hidden>
                  <it.icon />
                </span>
              )}
              <span className="head-menu-label">{it.label}</span>
              {it.keys && <Kbd hint>{it.keys}</Kbd>}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </span>
  );
}
